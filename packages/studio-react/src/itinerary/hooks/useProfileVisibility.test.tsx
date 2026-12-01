// @vitest-environment happy-dom

import { act, cleanup, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";

import type { EmbedProfileSections } from "@mountaya/elements/profile";

import { type UseProfileVisibilityOptions, useProfileVisibility } from "./useProfileVisibility.js";

/**
 * What the hook measures, when, and how often it attaches.
 *
 * The decision itself is `resolveProfileVisibility` in `@mountaya/elements/profile`, which has its
 * own suite. What only a binding can get wrong is held here: an observer rebuilt on every render,
 * a root that mounts after the hook did and is never watched, and a first paint that shows the
 * full chart on a surface that cannot fit it.
 */

/** Requires `true`, so a probe that stopped holding fails to compile. */
const held = <T extends true>(_probe: T): void => {};

const observers: FakeResizeObserver[] = [];

/** happy-dom ships no ResizeObserver. This one records what it watches and fires on demand. */
class FakeResizeObserver {
  disconnected = false;
  readonly observed: Element[] = [];

  constructor(private readonly callback: ResizeObserverCallback) {
    observers.push(this);
  }

  observe(element: Element): void {
    this.observed.push(element);
  }

  unobserve(): void {}

  disconnect(): void {
    this.disconnected = true;
  }

  emit(): void {
    if (!this.disconnected) {
      // The hook's callback reads neither argument, so the stand-in passes for the observer.
      this.callback([], this as unknown as ResizeObserver);
    }
  }
}

/**
 * The boxes the two nodes answer, in the viewport's coordinates, set by each case before it
 * renders: the root's top edge and height, and the panel's bottom edge.
 */
const boxes = { panelBottom: 0, rootHeight: 900, rootTop: 0 };

// Every member of a DOMRect but its `toJSON`, which the hook's layout read never calls.
const rectOf = (top: number, bottom: number): DOMRect =>
  ({ bottom, height: bottom - top, left: 0, right: 0, top, width: 0, x: 0, y: top }) as DOMRect;

const everySection: EmbedProfileSections = {
  showAnalysis: true,
  showCharacteristics: true,
  showElevation: true,
};

interface SurfaceProps {
  readonly panelOpen?: boolean;
  readonly sections?: EmbedProfileSections;
  /** False for a host that reports its panel open before the panel's node is mounted. */
  readonly withPanel?: boolean;
  readonly withRoot?: boolean;
}

/** An embed surface: a root, a floating panel while one is open, and the tier the hook answers. */
const Surface = ({
  panelOpen = false,
  sections = everySection,
  withPanel = true,
  withRoot = true,
}: SurfaceProps) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const visibility = useProfileVisibility({ panelOpen, panelRef, rootRef, sections });

  return (
    <>
      <output>{visibility}</output>
      {withRoot ? (
        <div
          data-testid="root"
          ref={(node) => {
            rootRef.current = node;
            if (node !== null) {
              node.getBoundingClientRect = () =>
                rectOf(boxes.rootTop, boxes.rootTop + boxes.rootHeight);
            }
          }}
        >
          {panelOpen && withPanel ? (
            <div
              data-testid="panel"
              ref={(node) => {
                panelRef.current = node;
                if (node !== null) {
                  node.getBoundingClientRect = () => rectOf(boxes.rootTop, boxes.panelBottom);
                }
              }}
            />
          ) : null}
        </div>
      ) : null}
    </>
  );
};

const tier = () => screen.getByRole("status").textContent;

let frames: FrameRequestCallback[] = [];

/** The handles handed to `cancelAnimationFrame`, in the order they were cancelled. */
let cancelled: number[] = [];

const flushFrames = () => {
  const pending = frames;
  frames = [];
  act(() => {
    for (const frame of pending) {
      frame(0);
    }
  });
};

beforeEach(() => {
  observers.length = 0;
  frames = [];
  cancelled = [];
  boxes.panelBottom = 0;
  boxes.rootHeight = 900;
  boxes.rootTop = 0;
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback): number => {
    frames.push(callback);

    return frames.length;
  });
  vi.stubGlobal("cancelAnimationFrame", (handle: number): void => {
    cancelled.push(handle);
    frames[handle - 1] = () => {};
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("useProfileVisibility", () => {
  test("a tall surface with no panel shows the chart", () => {
    render(<Surface />);

    expect(tier()).toBe("chart");
    expect(observers).toHaveLength(1);
    expect(observers[0]?.observed).toEqual([screen.getByTestId("root")]);
  });

  test("a surface too short for anything hides the profile from its first paint", () => {
    // Measured in the layout effect, before the browser paints: the default tier never shows on
    // a surface that cannot fit it.
    boxes.rootHeight = 40;
    render(<Surface />);

    expect(tier()).toBe("hidden");
  });

  test("an open panel that leaves room for the stat bar alone collapses the profile to it", () => {
    boxes.rootHeight = 420;
    boxes.panelBottom = 300;
    render(<Surface panelOpen />);

    expect(tier()).toBe("bar");
    expect(observers[0]?.observed).toEqual([
      screen.getByTestId("root"),
      screen.getByTestId("panel"),
    ]);
  });

  test("a render with sections of equal content attaches nothing again", () => {
    // A host writes the object inline, a new one on every render. Keyed on its identity, every
    // render would disconnect the observer, build another and read the layout again.
    const view = render(<Surface sections={{ ...everySection }} />);

    view.rerender(<Surface sections={{ ...everySection }} />);
    view.rerender(<Surface sections={{ ...everySection }} />);

    expect(observers).toHaveLength(1);
    expect(observers[0]?.disconnected).toBe(false);
  });

  test("sections that change are measured again, over the observer already attached", () => {
    boxes.rootHeight = 150;
    const view = render(<Surface />);
    const before = tier();

    view.rerender(
      <Surface
        sections={{ showAnalysis: false, showCharacteristics: true, showElevation: false }}
      />,
    );

    expect(observers).toHaveLength(1);
    expect(tier()).not.toBe(before);
  });

  test("a root that mounts after the hook is watched from the commit that mounts it", () => {
    // A ref changing renders nothing, so an effect keyed on the ref object never hears of the
    // node. The hook reads both refs at every commit and attaches when a node changed.
    boxes.rootHeight = 40;
    const view = render(<Surface withRoot={false} />);
    expect(observers).toHaveLength(0);
    expect(tier()).toBe("chart");

    view.rerender(<Surface />);

    expect(observers).toHaveLength(1);
    expect(observers[0]?.observed).toEqual([screen.getByTestId("root")]);
    expect(tier()).toBe("hidden");
  });

  test("a panel that opens is watched, and one that closes is let go", () => {
    const view = render(<Surface />);

    view.rerender(<Surface panelOpen />);
    const watching = observers.at(-1);
    expect(watching?.observed).toContain(screen.getByTestId("panel"));

    view.rerender(<Surface />);

    expect(watching?.disconnected).toBe(true);
    expect(observers.at(-1)?.observed).toEqual([screen.getByTestId("root")]);
  });

  test("a burst of resizes is measured once, in the next frame", () => {
    render(<Surface />);
    boxes.rootHeight = 40;

    observers[0]?.emit();
    observers[0]?.emit();
    observers[0]?.emit();

    expect(frames).toHaveLength(1);
    expect(tier()).toBe("chart");

    flushFrames();

    expect(tier()).toBe("hidden");
  });

  test("unmounting disconnects the observer and cancels the frame it was waiting on", () => {
    const view = render(<Surface />);
    observers[0]?.emit();
    expect(frames).toHaveLength(1);

    view.unmount();

    expect(observers[0]?.disconnected).toBe(true);
    // The one frame the burst asked for, by the handle the request answered.
    expect(cancelled).toEqual([1]);
  });

  test("an unmount with no frame waiting cancels none", () => {
    const view = render(<Surface />);

    view.unmount();

    expect(observers[0]?.disconnected).toBe(true);
    expect(cancelled).toEqual([]);
  });

  test("a frame that already ran is not cancelled at the unmount, and the next burst asks for another", () => {
    const view = render(<Surface />);
    observers[0]?.emit();
    flushFrames();

    observers[0]?.emit();
    expect(frames).toHaveLength(1);
    flushFrames();
    view.unmount();

    expect(cancelled).toEqual([]);
  });

  test("the nodes changing under a waiting frame cancels it with the observer that asked for it", () => {
    const view = render(<Surface />);
    observers[0]?.emit();

    view.rerender(<Surface panelOpen />);

    expect(observers[0]?.disconnected).toBe(true);
    expect(cancelled).toEqual([1]);
    expect(observers).toHaveLength(2);
  });

  test("the panel's bottom is measured from the root's top, wherever the root sits in the page", () => {
    // The root sits 500 pixels down the viewport and its panel ends 300 pixels below the root's
    // top: the stat bar fits under it. Read in the viewport's coordinates the panel would end
    // below the root itself, and the profile would hide.
    boxes.rootTop = 500;
    boxes.rootHeight = 420;
    boxes.panelBottom = 800;
    render(<Surface panelOpen />);

    expect(tier()).toBe("bar");
  });

  test("a panel reported open with no node mounted obstructs nothing", () => {
    // The host's flag leads the panel's mount by a commit. With no box to clear there is no
    // obstruction, so the full chart stays.
    render(<Surface panelOpen withPanel={false} />);

    expect(tier()).toBe("chart");
    expect(observers[0]?.observed).toEqual([screen.getByTestId("root")]);
  });

  test("a runtime with no ResizeObserver keeps the chart and attaches nothing", () => {
    vi.stubGlobal("ResizeObserver", undefined);
    boxes.rootHeight = 40;

    const view = render(<Surface />);

    expect(tier()).toBe("chart");
    expect(observers).toHaveLength(0);

    view.unmount();

    expect(cancelled).toEqual([]);
  });

  test("a surface with no height yet keeps the chart until a resize measures one", () => {
    boxes.rootHeight = 0;
    render(<Surface />);
    expect(tier()).toBe("chart");

    boxes.rootHeight = 40;
    observers[0]?.emit();
    flushFrames();

    expect(tier()).toBe("hidden");
  });

  test("the options are read and never written", () => {
    type Writable<T> = { -readonly [Key in keyof T]: T[Key] };
    type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
    type IsReadonly<T> =
      (<G>() => G extends T ? 1 : 2) extends <G>() => G extends Writable<T> ? 1 : 2 ? false : true;

    held<IsReadonly<UseProfileVisibilityOptions>>(true);
    held<
      Same<keyof UseProfileVisibilityOptions, "panelOpen" | "panelRef" | "rootRef" | "sections">
    >(true);
  });
});
