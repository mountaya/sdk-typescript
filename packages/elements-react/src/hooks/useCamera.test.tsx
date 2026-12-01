// @vitest-environment happy-dom

import { act, cleanup, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, test } from "vite-plus/test";

import type { Camera, MountayaMap } from "@mountaya/elements";

import { MountayaElementsProvider } from "../headless/providers/MountayaElementsProvider.js";
import { useBearing, useCamera, useZoom, useZoomAtLeast } from "./useCamera.js";

/**
 * Reading the live camera into React.
 *
 * State flows one way here and the tests hold both halves of that. The map is the source of
 * truth, so a hook that missed the pose the map already had would render an identity camera
 * over a map looking at Chamonix. And the narrow hooks exist to NOT re-render: a compass that
 * redrew on every zoom would redraw on most of the events a map produces, which on a pinch is
 * a repaint per frame of the whole control stack.
 *
 * Which channel each hook takes is the other half of that, and it is why the fake below fires
 * by event rather than fanning to everyone: the narrow hooks read the pose as it changes and
 * guard on their own field, the whole-camera hook reads it once the map has settled and has
 * nothing to guard on. A fake that fired both channels together would pass either wiring.
 */

const start: Camera = { bearing: 0, center: [6.86, 45.83], pitch: 0, zoom: 12 };

/** A camera the tests move by hand, typed through the real interface. */
const fakeMap = (initial: Camera = start) => {
  const listeners = new Map<string, Set<(camera: Camera) => void>>();
  let camera = initial;

  const map = {
    getCamera: () => camera,
    on: (event: string, listener: (next: Camera) => void) => {
      const set = listeners.get(event) ?? new Set<(next: Camera) => void>();
      set.add(listener);
      listeners.set(event, set);

      return () => {
        set.delete(listener);
      };
    },
  };

  const fire = (event: string, next: Partial<Camera>) => {
    camera = { ...camera, ...next };
    // Wrapped in act: the pose arrives through a map subscription, outside React's own event
    // handling, so without this the assertion runs before the re-render.
    act(() => {
      for (const listener of [...(listeners.get(event) ?? [])]) {
        listener(camera);
      }
    });
  };

  return {
    /** How many camera listeners are attached, so a released one can be seen to be gone. */
    listenerCount: () => [...listeners.values()].reduce((total, set) => total + set.size, 0),
    map: map as unknown as MountayaMap,
    /** One frame of a gesture still in flight. */
    moveTo: (next: Partial<Camera>) => fire("move", next),
    /** The gesture ending. */
    settleAt: (next: Partial<Camera>) => fire("moveend", next),
  };
};

/** One readout per hook, each reporting how many times it has been drawn. */
const CameraLine = () => {
  const camera = useCamera();
  const renders = useRef(0);
  renders.current += 1;

  return (
    <p data-renders={renders.current} data-testid="camera">
      {`${camera.center.join(",")} @${camera.zoom} ^${camera.bearing}`}
    </p>
  );
};

const BearingLine = () => {
  const bearing = useBearing();
  const renders = useRef(0);
  renders.current += 1;

  return (
    <p data-renders={renders.current} data-testid="bearing">
      {bearing}
    </p>
  );
};

const ZoomLine = () => {
  const zoom = useZoom();
  const renders = useRef(0);
  renders.current += 1;

  return (
    <p data-renders={renders.current} data-testid="zoom">
      {zoom}
    </p>
  );
};

const Readouts = ({ map }: { readonly map: MountayaMap | null }) => (
  <MountayaElementsProvider map={map}>
    <BearingLine />
    <CameraLine />
    <ZoomLine />
  </MountayaElementsProvider>
);

/** The threshold reader, reporting what it answered and how many times it has been drawn. */
const GateLine = ({ threshold }: { readonly threshold: number }) => {
  const reached = useZoomAtLeast(threshold);
  const renders = useRef(0);
  renders.current += 1;

  return (
    <p data-renders={renders.current} data-testid="gate">
      {reached ? "reached" : "below"}
    </p>
  );
};

interface GateProps {
  readonly map: MountayaMap | null;
  readonly threshold: number;
}

const Gate = ({ map, threshold }: GateProps) => (
  <MountayaElementsProvider map={map}>
    <GateLine threshold={threshold} />
  </MountayaElementsProvider>
);

const readingOf = (name: string): string => screen.getByTestId(name).textContent ?? "";

const drawsOf = (name: string): number =>
  Number(screen.getByTestId(name).getAttribute("data-renders"));

afterEach(cleanup);

describe("useCamera", () => {
  test("starts from the pose the map already has", () => {
    // A control mounted after the camera last settled would otherwise show the identity pose
    // until the user moves the map: a compass pointing north over a map that is not.
    const { map } = fakeMap();
    render(<Readouts map={map} />);

    expect(readingOf("camera")).toBe("6.86,45.83 @12 ^0");
  });

  test("follows the map as it settles", () => {
    const { map, settleAt } = fakeMap();
    render(<Readouts map={map} />);

    settleAt({ bearing: 90, center: [7.01, 45.92], zoom: 15 });

    expect(readingOf("camera")).toBe("7.01,45.92 @15 ^90");
  });

  test("ignores the frames of a gesture still in flight", () => {
    // Why it is not on the live channel: the value IS the whole pose, so there is no field to
    // compare and every frame would be a fresh object and a re-render for every consumer.
    const { map, moveTo, settleAt } = fakeMap();
    render(<Readouts map={map} />);

    const draws = drawsOf("camera");
    moveTo({ center: [7.01, 45.92] });
    moveTo({ center: [7.02, 45.93] });

    expect(readingOf("camera")).toBe("6.86,45.83 @12 ^0");
    expect(drawsOf("camera")).toBe(draws);

    settleAt({ center: [7.02, 45.93] });

    expect(readingOf("camera")).toBe("7.02,45.93 @12 ^0");
  });

  test("reads as the identity pose with no map, rather than throwing", () => {
    // Elements mount before the map resolves, every time: the map is constructed by a child
    // of the provider it is then handed back to.
    render(<Readouts map={null} />);

    expect(readingOf("camera")).toBe("0,0 @0 ^0");
  });

  test("seeds itself the moment a map arrives", () => {
    // Which is the mounting order every application has. Waiting for a move event would leave
    // the whole control stack showing zeroes until the user touched the map.
    const { map } = fakeMap();
    const { rerender } = render(<Readouts map={null} />);

    rerender(<Readouts map={map} />);

    expect(readingOf("camera")).toBe("6.86,45.83 @12 ^0");
    expect(readingOf("bearing")).toBe("0");
    expect(readingOf("zoom")).toBe("12");
  });

  test("releases its subscriptions when it unmounts", () => {
    const { listenerCount, map } = fakeMap();
    const view = render(<Readouts map={map} />);

    expect(listenerCount()).toBe(3);

    view.unmount();

    expect(listenerCount()).toBe(0);
  });

  test("releases its subscriptions and reads the identity pose when the map goes", () => {
    // A provider whose map is destroyed hands its tree null. A compass that kept the last
    // bearing would point where a map that no longer exists was pointing.
    const { listenerCount, map, moveTo, settleAt } = fakeMap();
    const { rerender } = render(<Readouts map={map} />);
    moveTo({ bearing: 90, zoom: 15 });
    settleAt({ bearing: 90, center: [7.01, 45.92], zoom: 15 });

    rerender(<Readouts map={null} />);

    expect(listenerCount()).toBe(0);
    expect(readingOf("camera")).toBe("0,0 @0 ^0");
    expect(readingOf("bearing")).toBe("0");
    expect(readingOf("zoom")).toBe("0");
  });

  test("reads a second map's pose in the render that carries it", () => {
    const first = fakeMap();
    const second = fakeMap({ bearing: 45, center: [1, 2], pitch: 0, zoom: 7 });
    const seen: string[] = [];
    const Probe = () => {
      const camera = useCamera();
      seen.push(`${useBearing()} ${useZoom()} ${camera.zoom}`);

      return null;
    };
    const under = (map: MountayaMap) => (
      <MountayaElementsProvider map={map}>
        <Probe />
      </MountayaElementsProvider>
    );
    const { rerender } = render(under(first.map));
    first.moveTo({ bearing: 90, zoom: 15 });
    first.settleAt({ bearing: 90, zoom: 15 });

    const before = seen.length;
    rerender(under(second.map));

    // No render pairs the second map with the first map's pose.
    expect(new Set(seen.slice(before))).toEqual(new Set(["45 7 7"]));
    expect(first.listenerCount()).toBe(0);
  });
});

describe("the narrow hooks follow the gesture rather than its end", () => {
  test("the bearing turns through the drag instead of snapping at the end of it", () => {
    // A compass told only once the map settles stands still for the whole rotation and then
    // jumps to its final angle, which reads as a control that is broken rather than one that
    // is cheap.
    const { map, moveTo } = fakeMap();
    render(<Readouts map={map} />);

    moveTo({ bearing: 30 });
    expect(readingOf("bearing")).toBe("30");

    moveTo({ bearing: 60 });
    expect(readingOf("bearing")).toBe("60");
  });

  test("the zoom crosses a threshold mid-gesture", () => {
    // What a control that hides itself below a zoom depends on: told only at the settle it
    // stays wrong for the whole of the gesture that took the map past its threshold.
    const { map, moveTo } = fakeMap();
    render(<Readouts map={map} />);

    moveTo({ zoom: 17 });

    expect(readingOf("zoom")).toBe("17");
  });
});

describe("the narrow hooks re-render on their own field alone", () => {
  test("a zoom leaves the bearing where it was, and draws nothing", () => {
    const { map, moveTo } = fakeMap();
    render(<Readouts map={map} />);

    const bearingDraws = drawsOf("bearing");
    const zoomDraws = drawsOf("zoom");

    for (const zoom of [13, 14, 15, 16]) {
      moveTo({ zoom });
    }

    expect(readingOf("bearing")).toBe("0");
    expect(readingOf("zoom")).toBe("16");
    // Both hooks were handed all four frames. Only the one whose field moved drew, which is
    // the whole reason a compass can afford to sit on the live channel.
    expect(drawsOf("zoom")).toBe(zoomDraws + 4);
    expect(drawsOf("bearing")).toBe(bearingDraws);
  });

  test("a rotation leaves the zoom where it was, and draws nothing", () => {
    const { map, moveTo } = fakeMap();
    render(<Readouts map={map} />);

    const bearingDraws = drawsOf("bearing");
    const zoomDraws = drawsOf("zoom");

    for (const bearing of [15, 30, 45]) {
      moveTo({ bearing });
    }

    expect(readingOf("zoom")).toBe("12");
    expect(readingOf("bearing")).toBe("45");
    expect(drawsOf("bearing")).toBe(bearingDraws + 3);
    expect(drawsOf("zoom")).toBe(zoomDraws);
  });

  test("a pan changes neither, so neither is redrawn", () => {
    // The most common gesture of all, and the one that would otherwise redraw the entire
    // control stack at frame rate.
    const { map, moveTo } = fakeMap();
    render(<Readouts map={map} />);

    const bearingDraws = drawsOf("bearing");
    const zoomDraws = drawsOf("zoom");

    for (const center of [
      [7.01, 45.92],
      [7.02, 45.93],
      [7.03, 45.94],
    ] satisfies [number, number][]) {
      moveTo({ center });
    }

    expect(drawsOf("bearing")).toBe(bearingDraws);
    expect(drawsOf("zoom")).toBe(zoomDraws);
  });
});

describe("the threshold hook answers a comparison, not a number", () => {
  test("starts from the pose the map already has, the threshold itself included", () => {
    // At least, so a camera resting exactly on the threshold has reached it: a control enabled
    // from zoom 12 is enabled at zoom 12.
    const { map } = fakeMap();
    const { rerender } = render(<Gate map={map} threshold={12} />);

    expect(readingOf("gate")).toBe("reached");

    rerender(<Gate map={map} threshold={12.5} />);

    expect(readingOf("gate")).toBe("below");
  });

  test("flips in the frame that crosses the threshold, in either direction", () => {
    // On the live channel for the reason the zoom hook is: told only at the settle, a control
    // gated on the threshold stays wrong for the whole of the gesture that crossed it.
    const { map, moveTo } = fakeMap();
    render(<Gate map={map} threshold={13} />);

    expect(readingOf("gate")).toBe("below");

    moveTo({ zoom: 13.4 });
    expect(readingOf("gate")).toBe("reached");

    moveTo({ zoom: 12.9 });
    expect(readingOf("gate")).toBe("below");
  });

  test("draws once per flip, and nothing for the frames between", () => {
    // The whole reason it exists beside the zoom hook. A pinch fires a frame per rendered frame
    // and every one of them moves the zoom, so a reader of the number redraws on all of them
    // to arrive at the same answer.
    const { map, moveTo } = fakeMap();
    render(<Gate map={map} threshold={14} />);

    const draws = drawsOf("gate");
    for (const zoom of [12.2, 12.8, 13.3, 13.9]) {
      moveTo({ zoom });
    }

    expect(readingOf("gate")).toBe("below");
    expect(drawsOf("gate")).toBe(draws);

    for (const zoom of [14, 14.6, 15.2, 16]) {
      moveTo({ zoom });
    }

    expect(readingOf("gate")).toBe("reached");
    expect(drawsOf("gate")).toBe(draws + 1);
  });

  test("a pan and a rotation draw nothing", () => {
    const { map, moveTo } = fakeMap();
    render(<Gate map={map} threshold={13} />);

    const draws = drawsOf("gate");
    moveTo({ center: [7.01, 45.92] });
    moveTo({ bearing: 45 });

    expect(drawsOf("gate")).toBe(draws);
  });

  test("answers a moved threshold at once, with no camera event to wait for", () => {
    // The threshold is a prop of the control that reads it, so it can move while the camera
    // stands still, and the answer for the new one must not wait for the next gesture.
    const { map } = fakeMap();
    const { rerender } = render(<Gate map={map} threshold={15} />);

    expect(readingOf("gate")).toBe("below");

    rerender(<Gate map={map} threshold={10} />);

    expect(readingOf("gate")).toBe("reached");
  });

  test("compares the identity pose with no map, rather than throwing", () => {
    const { rerender } = render(<Gate map={null} threshold={1} />);

    expect(readingOf("gate")).toBe("below");

    rerender(<Gate map={null} threshold={0} />);

    expect(readingOf("gate")).toBe("reached");
  });

  test("seeds itself the moment a map arrives", () => {
    const { map } = fakeMap();
    const { rerender } = render(<Gate map={null} threshold={10} />);

    expect(readingOf("gate")).toBe("below");

    rerender(<Gate map={map} threshold={10} />);

    expect(readingOf("gate")).toBe("reached");
  });

  test("releases its subscription when the map goes", () => {
    const { listenerCount, map } = fakeMap();
    const view = render(<Gate map={map} threshold={13} />);

    expect(listenerCount()).toBe(1);

    view.unmount();

    expect(listenerCount()).toBe(0);
  });

  test("holds one subscription under StrictMode, and still flips", () => {
    // StrictMode sets every effect up, tears it down and sets it up again. A subscription that
    // survived the teardown would hear each frame twice, and one that was not remade would hear
    // none.
    const { listenerCount, map, moveTo } = fakeMap();
    render(<Gate map={map} threshold={13} />, { reactStrictMode: true });

    expect(listenerCount()).toBe(1);

    moveTo({ zoom: 13 });

    expect(readingOf("gate")).toBe("reached");
  });

  test("renders on a server, where there is no map to read", () => {
    // A server builds no map, so the answer there is the identity pose's, which is also what
    // the first client render reads before the map arrives: the two agree.
    expect(renderToString(<Gate map={null} threshold={13} />)).toContain("below");
    expect(renderToString(<Gate map={null} threshold={0} />)).toContain("reached");
  });
});
