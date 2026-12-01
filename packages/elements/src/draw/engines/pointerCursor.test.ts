// @vitest-environment happy-dom

import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { Map as MapLibreMap } from "maplibre-gl";
import { describe, expect, it } from "vite-plus/test";

import {
  describeWaypointSvg,
  SVG_NAMESPACE,
  type WaypointSvgNode,
} from "../../editing/rules/waypointCursor.js";
import { MountayaElementsError } from "../../errors/rules/errors.js";
import { lucideIconProvider } from "../../icons/rules/lucideMarkers.gen.js";
import type { IconProvider } from "../../icons/rules/provider.js";
import { PointerWaypointCursor } from "./pointerCursor.js";

/**
 * WAYPOINT_CURSOR_SIZE is the canvas size this suite draws at.
 *
 * A test constant rather than an import, because the size is not this package's to know: it
 * has to equal the marker sprite's own size for the cursor to be a preview rather than an
 * approximation, and only the host rendering that sprite has that number. 48 is what
 * Mountaya's studio passes, so the geometry asserted below is the geometry it gets.
 */
const WAYPOINT_CURSOR_SIZE = 48;

/**
 * fakeCanvasMap builds a minimal MapLibre map double exposing only the
 * `getCanvasContainer` method the cursor reaches for: every test wires its
 * own container element so the attach/dispose assertions are scoped.
 */
const fakeCanvasMap = (container: HTMLElement): MapLibreMap =>
  ({
    getCanvasContainer: () => container,
  }) as unknown as MapLibreMap;

/**
 * buildCursor constructs the subject with the glyph set and canvas size every test shares.
 *
 * Both are constructor options rather than module constants because both belong to the host:
 * the markup is licensed by whoever licensed it, and the size is the sprite's. Threading them
 * through one helper keeps that shape visible without restating it eleven times.
 */
const buildCursor = (container: HTMLElement, style = { color: "#228be6", icon: "camping" }) =>
  new PointerWaypointCursor(fakeCanvasMap(container), style, {
    provider: lucideIconProvider,
    size: WAYPOINT_CURSOR_SIZE,
  });

describe("PointerWaypointCursor", () => {
  it("appends a child to the canvas container on attach and removes it on dispose", () => {
    const container = document.createElement("div");
    const cursor = buildCursor(container);

    expect(container.children).toHaveLength(0);

    cursor.attach();
    expect(container.children).toHaveLength(1);

    cursor.dispose();
    expect(container.children).toHaveLength(0);
  });

  it("repeated attach calls do not stack siblings", () => {
    const container = document.createElement("div");
    const cursor = buildCursor(container);

    cursor.attach();
    cursor.attach();
    cursor.attach();

    expect(container.children).toHaveLength(1);
  });

  it("repeated dispose calls do not throw and leave the DOM untouched", () => {
    const container = document.createElement("div");
    const cursor = buildCursor(container);

    cursor.attach();
    cursor.dispose();
    expect(() => cursor.dispose()).not.toThrow();
    expect(container.children).toHaveLength(0);
  });

  it("paints the requested icon and color into the element on construct", () => {
    const container = document.createElement("div");
    const cursor = buildCursor(container);
    cursor.attach();

    const node = container.firstElementChild as HTMLElement;
    expect(node.innerHTML).toContain('fill="#228be6"');
    expect(node.innerHTML).toContain('width="48"');
  });

  it("setStyle re-paints the element with the new icon and color", () => {
    const container = document.createElement("div");
    const cursor = buildCursor(container);
    cursor.attach();

    const node = container.firstElementChild as HTMLElement;
    expect(node.innerHTML).toContain('fill="#228be6"');

    cursor.setStyle({ color: "#fa5252", icon: "hut" });

    expect(node.innerHTML).toContain('fill="#fa5252"');
    expect(node.innerHTML).not.toContain('fill="#228be6"');
  });

  it("setPosition writes a translate3d transform centred on the requested pixel", () => {
    const container = document.createElement("div");
    const cursor = buildCursor(container);
    cursor.attach();

    const node = container.firstElementChild as HTMLElement;
    const half = WAYPOINT_CURSOR_SIZE / 2;
    cursor.setPosition({ x: 200, y: 150 });

    expect(node.style.transform).toBe(`translate3d(${200 - half}px, ${150 - half}px, 0)`);
  });

  it("setVisible toggles the element's visibility css property", () => {
    const container = document.createElement("div");
    const cursor = buildCursor(container);
    cursor.attach();

    const node = container.firstElementChild as HTMLElement;

    cursor.setVisible(false);
    expect(node.style.visibility).toBe("hidden");

    cursor.setVisible(true);
    expect(node.style.visibility).toBe("visible");
  });

  it("the element starts off-screen so a mount before the first setPosition does not flash the cursor at (0,0)", () => {
    const container = document.createElement("div");
    const cursor = buildCursor(container);
    cursor.attach();

    const node = container.firstElementChild as HTMLElement;
    // The constructor sets transform to translate3d(-9999px, -9999px, 0) so
    // the element is mounted but not visible until the engine drives its
    // first pointer-move frame.
    expect(node.style.transform).toContain("-9999");
  });

  it("uses pointer-events: none so the cursor never intercepts the click MapLibre is about to dispatch", () => {
    const container = document.createElement("div");
    const cursor = buildCursor(container);
    cursor.attach();

    const node = container.firstElementChild as HTMLElement;
    expect(node.style.pointerEvents).toBe("none");
  });

  it("uses position: absolute so the cursor sits over the canvas regardless of the host's CSS", () => {
    const container = document.createElement("div");
    const cursor = buildCursor(container);
    cursor.attach();

    const node = container.firstElementChild as HTMLElement;
    expect(node.style.position).toBe("absolute");
  });

  it("sets the draft's colour as an attribute value, so a colour that holds markup becomes no element", () => {
    const container = document.createElement("div");
    const cursor = buildCursor(container);
    cursor.attach();
    const hostile = '"/><img src=x onerror=alert(1)>';

    cursor.setStyle({ color: hostile, icon: "hut" });

    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("circle")?.getAttribute("fill")).toBe(hostile);
  });

  it("builds a provider's markup through the glyph allowlist, so only its shapes reach the page", () => {
    // A provider can be built from a source its host does not control: a theme download, a
    // field of a content system. What it answers is read as shapes and geometry, and an element
    // or a handler it carries is dropped before a node is made.
    const container = document.createElement("div");
    const provider: IconProvider = {
      ...lucideIconProvider,
      markup: () =>
        '<path d="M0 0h24"/><img src="x" onerror="alert(1)"><script>alert(1)</script><circle cx="1" cy="2" r="3" onclick="alert(1)"/>',
    };
    const cursor = new PointerWaypointCursor(
      fakeCanvasMap(container),
      { color: "#228be6", icon: "camping" },
      { provider, size: WAYPOINT_CURSOR_SIZE },
    );
    cursor.attach();

    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("path")?.getAttribute("d")).toBe("M0 0h24");
    expect(container.querySelector("g circle")?.getAttribute("r")).toBe("3");
    expect(container.querySelector("g circle")?.hasAttribute("onclick")).toBe(false);
    expect(container.textContent).toBe("");
  });

  it("draws the tree the data-URL cursor writes, node for node", () => {
    // The two visible cursors are one drawing with two outputs. Read back off the document, the
    // DOM cursor is the tree `describeWaypointSvg` answers, in the SVG namespace throughout.
    const container = document.createElement("div");
    const style = { color: "#228be6", icon: "camping" };
    const cursor = buildCursor(container, style);
    cursor.attach();

    const treeOf = (element: Element): WaypointSvgNode => {
      const attributes = Object.fromEntries(
        element.getAttributeNames().map((name) => [name, element.getAttribute(name) ?? ""]),
      );

      expect(element.namespaceURI).toBe(SVG_NAMESPACE);

      return element.tagName === "svg" || element.tagName === "g"
        ? { attributes, children: [...element.children].map(treeOf), tag: element.tagName }
        : { attributes, tag: element.tagName };
    };
    const svg = container.firstElementChild?.firstElementChild;

    expect(svg).toBeDefined();
    expect(treeOf(svg as Element)).toEqual(
      describeWaypointSvg({ ...style, provider: lucideIconProvider, size: WAYPOINT_CURSOR_SIZE }),
    );
  });

  it("creates its elements in the namespace the data-URL cursor declares, stated once", () => {
    // One drawing with two outputs has one namespace: a second statement of it here could name
    // another, and an element created in another namespace renders as nothing.
    const source = readFileSync(join(import.meta.dirname, "pointerCursor.ts"), "utf8");

    expect(SVG_NAMESPACE).toBe("http://www.w3.org/2000/svg");
    expect(source).not.toContain("www.w3.org");
    expect(source).toContain("SVG_NAMESPACE");
  });

  it.each([
    ["NaN", Number.NaN],
    ["zero", 0],
    ["a negative number", -48],
    ["Infinity", Number.POSITIVE_INFINITY],
  ])("refuses a size of %s, naming the option", (_label, size) => {
    // A size that is no length draws a cursor with no box: `NaN` and a negative reach the
    // element's width, its view box and its centring transform as text the browser drops, so
    // the edit would run with no visible cursor and nothing saying why.
    const build = () =>
      new PointerWaypointCursor(
        fakeCanvasMap(document.createElement("div")),
        { color: "#228be6", icon: "camping" },
        { provider: lucideIconProvider, size },
      );

    expect(build).toThrow(MountayaElementsError);
    expect(build).toThrow(`PointerWaypointCursor: size is ${String(size)}`);
  });

  it("refuses a size that leaves the ring no radius, and mounts nothing", () => {
    // The ring is drawn at half the size less its inset, so a size of twice the inset or less is
    // a circle the browser drops: a cursor that is a glyph alone, from a size that reads as one.
    const container = document.createElement("div");
    const build = () =>
      new PointerWaypointCursor(
        fakeCanvasMap(container),
        { color: "#228be6", icon: "camping" },
        { provider: lucideIconProvider, size: 6 },
      );

    expect(build).toThrow(MountayaElementsError);
    expect(build).toThrow("PointerWaypointCursor: size is 6");
    expect(container.childElementCount).toBe(0);
  });
});
