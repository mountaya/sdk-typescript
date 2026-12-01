import { act, cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";

import { marqueeDurationMs, useTextOverflow } from "./useTextOverflow.js";

test("a marquee takes a second for every sixty pixels it travels, in milliseconds", () => {
  expect(marqueeDurationMs(150)).toBe(2_500);
  expect(marqueeDurationMs(300)).toBe(5_000);
  expect(marqueeDurationMs(3_600)).toBe(60_000);
});

test("a short overflow scrolls no faster than the two-second floor, and none does not scroll", () => {
  // Ninety pixels would take a second and a half, faster than the eye follows a name.
  expect(marqueeDurationMs(90)).toBe(2_000);
  expect(marqueeDurationMs(1)).toBe(2_000);

  expect(marqueeDurationMs(0)).toBe(0);
  expect(marqueeDurationMs(-4)).toBe(0);
});

/** The widths the next measure reads: the text's own, and the box it is clipped to. */
const measuredWidths = { clip: 0, content: 0 };

/** Every observer the hook has built, with what each observes and whether it was disconnected. */
const builtObservers: { disconnected: boolean; fire: () => void; observed: Element[] }[] = [];

/** Stubs the two widths a measure reads and the observer that asks for another. */
const stubLayout = (): void => {
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(
    () => measuredWidths.content,
  );
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(
    () => measuredWidths.clip,
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      private readonly entry: (typeof builtObservers)[number];

      constructor(callback: () => void) {
        this.entry = { disconnected: false, fire: callback, observed: [] };
        builtObservers.push(this.entry);
      }

      disconnect(): void {
        this.entry.disconnected = true;
      }

      observe(target: Element): void {
        this.entry.observed.push(target);
      }

      unobserve(): void {}
    },
  );
};

/** A clip and its text, wired to the hook's two refs as `MarqueeText` wires them. */
const Clipped = ({ onOverflow, text }: { onOverflow: (px: number) => void; text: string }) => {
  const { clipRef, contentRef, overflowPx } = useTextOverflow(text);
  onOverflow(overflowPx);

  return createElement(
    "div",
    { "data-testid": "clip", ref: clipRef },
    createElement("span", { ref: contentRef }, text),
  );
};

/** mountClipped renders the pair and answers the overflow of the latest render. */
const mountClipped = (text: string) => {
  const seen: number[] = [];
  const tree = (current: string) =>
    createElement(Clipped, { onOverflow: (px: number) => seen.push(px), text: current });
  const view = render(tree(text));

  return {
    overflow: (): number | undefined => seen.at(-1),
    rerender: (next: string): void => view.rerender(tree(next)),
    unmount: view.unmount,
  };
};

describe("useTextOverflow", () => {
  afterEach(() => {
    cleanup();
    builtObservers.length = 0;
  });

  test("the overflow is the text's width past its clip, in pixels", () => {
    stubLayout();
    measuredWidths.content = 300;
    measuredWidths.clip = 220;

    expect(mountClipped("Tour du Mont Blanc").overflow()).toBe(80);
  });

  test("a text that fits, and one narrower than its clip, overflow by nothing and never by less", () => {
    stubLayout();
    measuredWidths.content = 220;
    measuredWidths.clip = 220;
    expect(mountClipped("fits").overflow()).toBe(0);
    cleanup();

    measuredWidths.content = 100;
    expect(mountClipped("narrower").overflow()).toBe(0);
  });

  test("an empty text overflows by nothing, whatever the box measures", () => {
    // An emptied name leaves the span's last width behind for a frame in some engines.
    stubLayout();
    measuredWidths.content = 300;
    measuredWidths.clip = 220;

    expect(mountClipped("").overflow()).toBe(0);
  });

  test("observes the clip, and measures again when it is resized", () => {
    stubLayout();
    measuredWidths.content = 300;
    measuredWidths.clip = 220;
    const clipped = mountClipped("Tour du Mont Blanc");

    expect(builtObservers).toHaveLength(1);
    expect(builtObservers[0]?.observed).toEqual([screen.getByTestId("clip")]);

    measuredWidths.clip = 320;
    act(() => builtObservers[0]?.fire());

    expect(clipped.overflow()).toBe(0);
  });

  test("a new text measures again under a new observer, and lets the previous one go", () => {
    stubLayout();
    measuredWidths.content = 300;
    measuredWidths.clip = 220;
    const clipped = mountClipped("Tour du Mont Blanc");

    measuredWidths.content = 260;
    clipped.rerender("Tour du Cervin");

    expect(clipped.overflow()).toBe(40);
    expect(builtObservers.map((observer) => observer.disconnected)).toEqual([true, false]);
  });

  test("an unmount disconnects the observer", () => {
    stubLayout();
    const clipped = mountClipped("Tour du Mont Blanc");

    clipped.unmount();

    expect(builtObservers.map((observer) => observer.disconnected)).toEqual([true]);
  });

  test("with no ResizeObserver it measures once, at mount", () => {
    stubLayout();
    vi.stubGlobal("ResizeObserver", undefined);
    measuredWidths.content = 300;
    measuredWidths.clip = 220;

    expect(mountClipped("Tour du Mont Blanc").overflow()).toBe(80);
    expect(builtObservers).toHaveLength(0);
  });
});
