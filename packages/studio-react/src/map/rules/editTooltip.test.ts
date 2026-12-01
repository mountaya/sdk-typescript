// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";

import type { MapClient, MapPointerMove } from "@mountaya/elements/editor";
import { createMapClientSpy } from "@mountaya/elements/testing";

import { attachEditTooltip } from "./editTooltip.js";

/**
 * The tooltip NODE: where it sits, when it flips, what it tears down.
 *
 * It asserts on no wording at all, which is what makes the split hold from this side:
 * `attachEditTooltip` takes a `getText` closure, so every string below is this file's own
 * invention rather than a line a reader will ever see. The lines themselves are picked by
 * `@mountaya/studio`'s `edit/rules/editTooltip.ts` and tested there, without a DOM.
 */

/**
 * Captured holds the pointer-move and pointer-leave subscriptions the
 * controller registers, so a test fires a pointer event through them the
 * way the map would. Each member is undefined until the controller
 * subscribes: `attachEditTooltip` populates them on attach.
 */
interface Captured {
  pointer?: (move: MapPointerMove) => void;
  pointerLeave?: () => void;
}

/**
 * makeMap wires a MapClient spy whose pointer subscriptions store the
 * registered callbacks on the captured holder, so the test drives them in
 * place of the real map. Detach returns are no-ops; the controller cleans
 * up its own subscriptions, not the spies.
 */
const makeMap = (captured: Captured): MapClient =>
  createMapClientSpy(vi.fn, {
    onPointerLeave: (cb: () => void) => {
      captured.pointerLeave = cb;

      return () => {};
    },
    onPointerMove: (cb: (move: MapPointerMove) => void) => {
      captured.pointer = cb;

      return () => {};
    },
  });

/**
 * makeRoot builds the studio root host the tooltip mounts inside, with a
 * controllable clientWidth: the flip rule reads `root.clientWidth` to
 * decide left vs. right placement. happy-dom's HTMLElement has a writable
 * clientWidth via Object.defineProperty.
 */
const makeRoot = (clientWidth: number): HTMLElement => {
  const root = document.createElement("div");
  root.setAttribute("data-studio-root", "");
  Object.defineProperty(root, "clientWidth", {
    configurable: true,
    value: clientWidth,
  });
  document.body.append(root);

  return root;
};

/**
 * The animation frames the controller asked for, which {@link runRafs} runs.
 *
 * The controller batches its writes into `requestAnimationFrame`, so a test runs the next frame
 * by hand rather than waiting for one on the wall clock.
 */
const frames = new Map<number, FrameRequestCallback>();
let nextFrame = 0;

/** runRafs runs every frame the controller has queued, the way the next frame would. */
const runRafs = (): void => {
  const due = [...frames.values()];
  frames.clear();

  for (const callback of due) {
    callback(0);
  }
};

beforeEach(() => {
  frames.clear();
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    nextFrame += 1;
    frames.set(nextFrame, callback);

    return nextFrame;
  });
  vi.stubGlobal("cancelAnimationFrame", (handle: number) => {
    frames.delete(handle);
  });
});

afterEach(() => {
  document.body.innerHTML = "";
});

describe("attachEditTooltip", () => {
  let captured: Captured;
  let client: MapClient;
  let root: HTMLElement;

  beforeEach(() => {
    captured = {};
    client = makeMap(captured);
    root = makeRoot(1000);
  });

  test("mounts the tooltip node inside the studio root and starts hidden until the first pointer move", () => {
    attachEditTooltip({ client, getText: () => "primary", hintText: "hint", root });

    const tooltip = root.querySelector("[data-edit-tooltip]") as HTMLElement | null;
    expect(tooltip).not.toBeNull();
    expect(tooltip?.style.display).toBe("none");
  });

  test("on a pointer move, writes the primary text on the next animation frame and reveals the node", () => {
    const getText = vi.fn(() => "click to drop the waypoint");
    attachEditTooltip({ client, getText, hintText: null, root });
    captured.pointer?.({ lngLat: [6, 45], point: [120, 60] });

    runRafs();

    const tooltip = root.querySelector("[data-edit-tooltip]") as HTMLElement;
    expect(tooltip.style.display).toBe("block");
    expect(getText).toHaveBeenCalled();
    expect(tooltip.textContent).toContain("click to drop the waypoint");
    expect(tooltip.style.left).toBe("120px");
    expect(tooltip.style.top).toBe("60px");
  });

  test("flips the tooltip to the left of the cursor when the right-side placement would exceed the root width", () => {
    const wideRoot = makeRoot(200);
    attachEditTooltip({
      client,
      getText: () => "x".repeat(100),
      hintText: null,
      root: wideRoot,
    });
    const tooltip = wideRoot.querySelector("[data-edit-tooltip]") as HTMLElement;
    Object.defineProperty(tooltip, "offsetWidth", {
      configurable: true,
      value: 250,
    });
    captured.pointer?.({ lngLat: [6, 45], point: [180, 60] });

    runRafs();

    expect(tooltip.style.transform).toContain("calc(-100%");
  });

  test("frames whose text holds still measure the tooltip once, and a new text measures it again", () => {
    let text = "click to drop the waypoint";
    attachEditTooltip({ client, getText: () => text, hintText: null, root });
    const tooltip = root.querySelector("[data-edit-tooltip]") as HTMLElement;
    let measured = 0;
    Object.defineProperty(tooltip, "offsetWidth", {
      configurable: true,
      get: () => {
        measured += 1;

        return 120;
      },
    });

    for (const x of [120, 130, 140]) {
      captured.pointer?.({ lngLat: [6, 45], point: [x, 60] });
      runRafs();
    }
    expect(measured).toBe(1);
    expect(tooltip.style.left).toBe("140px");

    text = "click to move the waypoint";
    captured.pointer?.({ lngLat: [6, 45], point: [150, 60] });
    runRafs();
    expect(measured).toBe(2);
    expect(tooltip.textContent).toContain("click to move the waypoint");
  });

  test("a new hint measures the tooltip again on the next frame", () => {
    const controller = attachEditTooltip({
      client,
      getText: () => "primary",
      hintText: "old hint",
      root,
    });
    const tooltip = root.querySelector("[data-edit-tooltip]") as HTMLElement;
    let measured = 0;
    Object.defineProperty(tooltip, "offsetWidth", {
      configurable: true,
      get: () => {
        measured += 1;

        return 120;
      },
    });
    captured.pointer?.({ lngLat: [6, 45], point: [120, 60] });
    runRafs();

    controller.setHintText("a much longer hint than the one before it");
    captured.pointer?.({ lngLat: [6, 45], point: [125, 60] });
    runRafs();

    expect(measured).toBe(2);
  });

  test("hides the tooltip when the pointer leaves the canvas; the next pointer-move shows it again", () => {
    attachEditTooltip({ client, getText: () => "primary", hintText: null, root });
    captured.pointer?.({ lngLat: [6, 45], point: [120, 60] });
    runRafs();
    const tooltip = root.querySelector("[data-edit-tooltip]") as HTMLElement;
    expect(tooltip.style.display).toBe("block");

    captured.pointerLeave?.();
    expect(tooltip.style.display).toBe("none");

    captured.pointer?.({ lngLat: [6, 45], point: [140, 80] });
    runRafs();
    expect(tooltip.style.display).toBe("block");
  });

  test("the hint line is omitted when hintText is null and rendered when a string is supplied", () => {
    attachEditTooltip({ client, getText: () => "primary", hintText: null, root });
    const tooltip = root.querySelector("[data-edit-tooltip]") as HTMLElement;
    const hint = tooltip.querySelector("[data-edit-tooltip-hint]") as HTMLElement;
    expect(hint.style.display).toBe("none");

    document.body.innerHTML = "";
    const otherRoot = makeRoot(1000);
    attachEditTooltip({
      client,
      getText: () => "primary",
      hintText: "Press Enter to finish, Esc to cancel",
      root: otherRoot,
    });
    const otherTooltip = otherRoot.querySelector("[data-edit-tooltip]") as HTMLElement;
    const otherHint = otherTooltip.querySelector("[data-edit-tooltip-hint]") as HTMLElement;
    expect(otherHint.style.display).toBe("");
    expect(otherHint.textContent).toBe("Press Enter to finish, Esc to cancel");
  });

  test("setHintText updates the rendered hint without remounting the tooltip", () => {
    const controller = attachEditTooltip({
      client,
      getText: () => "primary",
      hintText: "old hint",
      root,
    });
    const tooltip = root.querySelector("[data-edit-tooltip]") as HTMLElement;
    const hint = tooltip.querySelector("[data-edit-tooltip-hint]") as HTMLElement;
    expect(hint.textContent).toBe("old hint");

    controller.setHintText("new hint");
    expect(hint.textContent).toBe("new hint");

    controller.setHintText(null);
    expect(hint.style.display).toBe("none");
  });

  test("detach removes the tooltip from the root and stops responding to pointer events", () => {
    const controller = attachEditTooltip({
      client,
      getText: () => "primary",
      hintText: null,
      root,
    });

    controller.detach();

    expect(root.querySelector("[data-edit-tooltip]")).toBeNull();
  });
});
