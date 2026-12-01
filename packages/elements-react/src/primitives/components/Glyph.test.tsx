// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { type ComponentProps, createRef } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { allowedAttributes, type IconProvider } from "@mountaya/elements/icons";

import { Glyph, type GlyphProps, reactAttributeNames } from "./Glyph.js";

/** Requires `true`, so a probe that stopped holding fails to compile. */
const held = <T extends true>(_probe: T): void => {};

/** Whether two types are assignable to one another, each way. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

afterEach(cleanup);

test("the published props are every prop the component takes", () => {
  // `icons` and `fallback` are props a consumer's own wrapper passes, as the studio's does. A
  // component declared over a wider, unpublished interface takes props its published type does
  // not name, so the wrapper compiles against something no docblock states.
  //
  // Held on the keys as well as on the types: two object types are assignable each way whenever
  // the members one adds are optional, so the types alone pass a component that takes more.
  held<Same<keyof ComponentProps<typeof Glyph>, keyof GlyphProps>>(true);
  held<Same<ComponentProps<typeof Glyph>, GlyphProps>>(true);
  held<"icons" extends keyof GlyphProps ? true : false>(true);
  held<"fallback" extends keyof GlyphProps ? true : false>(true);
});

test("a glyph the set holds no shape for draws its fallback, and nothing with none", () => {
  const empty: IconProvider = {
    has: () => false,
    markup: () => undefined,
    name: "empty",
    names: () => [],
    paint: "fill",
    strokeWidth: 0,
    viewBox: 16,
  };

  const bare = render(<Glyph icons={empty} name="hut" />);
  expect(bare.container.innerHTML).toBe("");
  bare.unmount();

  render(<Glyph fallback="hut" icons={empty} name="hut" />);
  expect(screen.getByText("hut")).toBeTruthy();
});

/**
 * A glyph has to be usable as a positioning and interaction TARGET, not just as a picture.
 *
 * This is a behavioural test rather than a rule over the props, because the failure it guards is
 * behavioural and completely silent. A closed `GlyphProps` (`name`, `className`, `label`,
 * `size`, `style` and nothing else) leaves a Mantine `<Tooltip>` wrapped around a glyph with
 * nowhere to put its ref or its pointer handlers. Nothing throws. The glyph draws correctly.
 * The tooltip simply never opens, and a surface can ship that way indefinitely.
 *
 * A text rule over the interface would not catch it either, which is why there is none: a closed
 * interface is perfectly well-formed and says exactly what it means. What is wrong is what it
 * leaves out. So the assertions below are the three things a wrapper actually needs (a ref that
 * resolves to the DOM node, a handler that fires, and a `data-*` attribute that survives), and
 * they fail if anyone closes the prop list again.
 *
 * `data-*` earns its own assertion because TypeScript does not check hyphenated JSX attribute
 * names against a props type: `data-testid` on a component that drops it compiles cleanly and
 * disappears at runtime, so the compiler cannot report this one.
 */
test("forwards a ref, a handler and a data attribute to the rendered element", () => {
  const ref = createRef<SVGSVGElement>();
  let entered = 0;

  render(
    <Glyph
      data-testid="glyph-target"
      name="check"
      onMouseEnter={() => {
        entered += 1;
      }}
      ref={ref}
    />,
  );

  const rendered = screen.getByTestId("glyph-target");

  expect(rendered.tagName.toLowerCase()).toBe("svg");
  expect(ref.current).toBe(rendered);

  fireEvent.mouseEnter(rendered);

  expect(entered).toBe(1);
});

/**
 * The attributes the component derives stay derived.
 *
 * Forwarding everything is only safe while the glyph still owns the handful of attributes that
 * carry its meaning: the accessibility trio in particular, which `label` decides as a unit. A
 * caller who could set `role` or `aria-hidden` independently could announce a decorative glyph or
 * silence a meaningful one, and both are worse than a closed prop list.
 */
test("keeps the accessibility trio decided by label, not by the caller", () => {
  const { rerender } = render(<Glyph data-testid="decorative" name="check" />);

  const decorative = screen.getByTestId("decorative");

  expect(decorative.getAttribute("aria-hidden")).toBe("true");
  expect(decorative.getAttribute("role")).toBeNull();

  rerender(<Glyph data-testid="decorative" label="Done" name="check" />);

  const named = screen.getByTestId("decorative");

  expect(named.getAttribute("aria-hidden")).toBeNull();
  expect(named.getAttribute("role")).toBe("img");
  expect(named.getAttribute("aria-label")).toBe("Done");
});

/**
 * A fill rule that reaches the DOM without React complaining about how it is spelled.
 *
 * The attribute lands either way (React forwards an unrecognised hyphenated name straight to
 * the DOM), so asserting only `getAttribute` would pass against the bug: a reverted rename
 * leaves it green. What the rename actually changes is the warning, so that is what is
 * asserted, and the `getAttribute` half stays beside it to pin that the fix does not trade a
 * clean console for a glyph that no longer carries its rule.
 */
test("keeps a fill rule the glyph's markup declares, without a React spelling warning", () => {
  const rings: IconProvider = {
    has: (glyph) => glyph === "ring",
    markup: () => '<path d="M0 0h24v24H0z" fill-rule="evenodd" clip-rule="evenodd"></path>',
    name: "rings",
    names: () => ["ring"],
    paint: "fill",
    strokeWidth: 0,
    viewBox: 24,
  };

  const complaints: unknown[] = [];
  const spy = vi.spyOn(console, "error").mockImplementation((...args) => {
    complaints.push(args[0]);
  });

  render(<Glyph data-testid="ring" icons={rings} name="ring" />);

  const path = screen.getByTestId("ring").querySelector("path");

  spy.mockRestore();

  expect(path?.getAttribute("fill-rule")).toBe("evenodd");
  expect(path?.getAttribute("clip-rule")).toBe("evenodd");
  expect(complaints.filter((line) => String(line).includes("Invalid DOM property"))).toEqual([]);
});

/**
 * Derived from the parser's own allowlist rather than restating it, because the failure is
 * one of OMISSION: a hyphenated attribute added there and not renamed here is dropped at
 * render with only a console warning, which no assertion over the two known names would see.
 */
test("renames every hyphenated attribute the parser admits", () => {
  const hyphenated = [...allowedAttributes].filter((attribute) => attribute.includes("-"));

  expect(hyphenated.length).toBeGreaterThan(0);
  expect(hyphenated.filter((attribute) => !(attribute in reactAttributeNames))).toEqual([]);
});

/**
 * An outline set draws a few details filled, and those must not take the set's stroke too.
 *
 * The root paints a stroke set `fill="none" stroke="currentColor"`, and a child inherits both. A
 * dot that states only its fill still inherits the stroke and draws a ring as wide as the stroke
 * around it: the info glyph's "i" then wears a smudge nearly twice the size of its dot, and the
 * glyph still renders, so nothing but the eye catches it. The child's own `stroke="none"` is
 * what stops the inheritance, so this pins that it reaches the DOM.
 */
test("draws a filled detail of a stroke set filled and unstroked", () => {
  const outline: IconProvider = {
    has: (glyph) => glyph === "info",
    markup: () =>
      '<path d="M9 16.25a7.25 7.25 0 1 0 0-14.5 7.25 7.25 0 0 0 0 14.5Z"></path>' +
      '<path d="M9 6.75a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z" fill="currentColor" stroke="none"></path>',
    name: "outline",
    names: () => ["info"],
    paint: "stroke",
    strokeWidth: 1.5,
    viewBox: 18,
  };

  render(<Glyph data-testid="info" icons={outline} name="info" />);

  const svg = screen.getByTestId("info");
  const [ring, dot] = svg.querySelectorAll("path");

  expect(svg.getAttribute("fill")).toBe("none");
  expect(svg.getAttribute("stroke")).toBe("currentColor");
  expect(ring?.hasAttribute("fill")).toBe(false);
  expect(ring?.hasAttribute("stroke")).toBe(false);
  expect(dot?.getAttribute("fill")).toBe("currentColor");
  expect(dot?.getAttribute("stroke")).toBe("none");
});

/**
 * The root draws every line of a stroke set round, and a shape whose artwork ends a line square
 * or turns a corner sharp says so on itself. Its own attributes win over the root's, so this
 * pins that they reach the DOM under the names SVG reads, without a React spelling warning.
 */
test("draws a shape's own line ends and corners over the root's round default", () => {
  const gauges: IconProvider = {
    has: (glyph) => glyph === "gauge",
    markup: () =>
      '<path d="M3 3h12" stroke-linecap="square" stroke-linejoin="miter" stroke-miterlimit="10"></path>',
    name: "gauges",
    names: () => ["gauge"],
    paint: "stroke",
    strokeWidth: 1.5,
    viewBox: 18,
  };

  const complaints: unknown[] = [];
  const spy = vi.spyOn(console, "error").mockImplementation((...args) => {
    complaints.push(args[0]);
  });

  render(<Glyph data-testid="gauge" icons={gauges} name="gauge" />);

  const svg = screen.getByTestId("gauge");
  const path = svg.querySelector("path");

  spy.mockRestore();

  expect(svg.getAttribute("stroke-linecap")).toBe("round");
  expect(svg.getAttribute("stroke-linejoin")).toBe("round");
  expect(path?.getAttribute("stroke-linecap")).toBe("square");
  expect(path?.getAttribute("stroke-linejoin")).toBe("miter");
  expect(path?.getAttribute("stroke-miterlimit")).toBe("10");
  expect(complaints.filter((line) => String(line).includes("Invalid DOM property"))).toEqual([]);
});
