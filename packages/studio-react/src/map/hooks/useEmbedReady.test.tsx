// @vitest-environment happy-dom

import { act, cleanup, render, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { EMBED_COVER_MAX_MS } from "@mountaya/studio";
import { EmbedReadyEngine } from "@mountaya/studio/engines";
import { manualClock } from "@mountaya/studio/seams";

import { recordCommits } from "../../../test/commitFrames.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { useEmbedReady } from "./useEmbedReady.js";

/**
 * The binding of an embed's cover and ready handshake: props in, the cover flag and the settle
 * handler out.
 *
 * The machine behind it is `EmbedReadyEngine`, and its own suite holds the deadline, the payload
 * and the lifecycle. What is asserted here is what only the binding can get wrong: that every
 * prop reaches the engine, that the cover reaches the component, that the deadline waits on the
 * studio's clock and is not pushed back by a re-render, and that React's double mount arms one
 * deadline.
 */

const TIMEOUT_MS = 8000;

// The package's Vitest config leaves globals off: unmount each rendered hook explicitly so its
// engine parks, and restore real timers a deadline test installed.
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** The props the hook takes, for an embed of `itin-1` whose detail loaded. */
const baseProps = {
  activeItineraryId: "itin-1",
  activeTerrain: "satellite",
  configTerrain: "topo",
  configuredItineraryId: "itin-1",
  itineraryFailed: false,
  timeoutMs: TIMEOUT_MS,
};

/** clocked mounts the hook under a studio whose clock a case advances by hand. */
const clocked = (props: Parameters<typeof useEmbedReady>[0]) => {
  const clock = manualClock();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <StudioProvider behavior={{ seams: { clock } }}>{children}</StudioProvider>
  );
  const hook = renderHook(() => useEmbedReady(props), { wrapper });

  return { clock, ...hook };
};

test("posts a ready with the framed bounds and lifts the cover once the view settles", () => {
  const onReady = vi.fn();
  const { result } = renderHook(() => useEmbedReady({ ...baseProps, onReady }));

  // The cover opens opaque and stays up until the framed view settles.
  expect(result.current.covered).toBe(true);

  act(() => result.current.onFramed([1, 2, 3, 4]));

  expect(result.current.covered).toBe(false);
  expect(onReady).toHaveBeenCalledTimes(1);
  expect(onReady).toHaveBeenCalledWith({
    bounds: [1, 2, 3, 4],
    error: null,
    itineraryId: "itin-1",
    terrain: "satellite",
  });
});

test("posts a fresh ready on a content switch (a new active itinerary id)", () => {
  const onReady = vi.fn();
  const { result, rerender } = renderHook(
    (props: Parameters<typeof useEmbedReady>[0]) => useEmbedReady(props),
    { initialProps: { ...baseProps, onReady } },
  );

  act(() => result.current.onFramed([1, 2, 3, 4]));
  expect(onReady).toHaveBeenCalledTimes(1);

  // A parent content switch activates a different itinerary; the surface re-frames and
  // settles again, so a fresh ready carries the new id and bounds.
  rerender({ ...baseProps, activeItineraryId: "itin-2", configuredItineraryId: "itin-2", onReady });
  act(() => result.current.onFramed([5, 6, 7, 8]));

  expect(onReady).toHaveBeenCalledTimes(2);
  expect(onReady).toHaveBeenLastCalledWith({
    bounds: [5, 6, 7, 8],
    error: null,
    itineraryId: "itin-2",
    terrain: "satellite",
  });
});

test("maps a failed configured-itinerary load to the not_found ready error", () => {
  const onReady = vi.fn();
  const { result } = renderHook(() =>
    useEmbedReady({ ...baseProps, activeItineraryId: null, itineraryFailed: true, onReady }),
  );

  act(() => result.current.onFramed(null));

  expect(onReady).toHaveBeenCalledWith({
    bounds: null,
    error: "not_found",
    itineraryId: null,
    terrain: "satellite",
  });
});

test("lifts the cover at timeoutMs on the studio's clock when nothing settles, and says it timed out", () => {
  // The deadline is a duration the product chose, so it waits on the studio's `Clock` seam: a
  // host rendering an embed frame by frame moves it, and the runtime's timer never does.
  const onReady = vi.fn();
  const { clock, result } = clocked({ ...baseProps, activeItineraryId: null, onReady });

  act(() => clock.advance(TIMEOUT_MS - 1));
  expect(result.current.covered).toBe(true);

  act(() => clock.advance(1));
  expect(result.current.covered).toBe(false);
  expect(onReady).toHaveBeenCalledTimes(1);
  expect(onReady).toHaveBeenCalledWith({
    bounds: null,
    error: "timeout",
    itineraryId: null,
    terrain: "satellite",
  });
});

test("keeps its deadline where it was across the re-renders a cold load makes", () => {
  // The seed landing and the itinerary activating re-render the surface. Each one restarting the
  // wait would push the ceiling back, and a cover meant to lift at eight seconds would not.
  vi.useFakeTimers();
  const onReady = vi.fn();
  const coldLoad: Parameters<typeof useEmbedReady>[0] = {
    ...baseProps,
    activeItineraryId: null,
    activeTerrain: "",
    onReady,
  };
  const { rerender } = renderHook(
    (props: Parameters<typeof useEmbedReady>[0]) => useEmbedReady(props),
    { initialProps: coldLoad },
  );

  act(() => vi.advanceTimersByTime(5_000));
  rerender({ ...baseProps, activeItineraryId: null, onReady });
  rerender({ ...baseProps, onReady });
  act(() => vi.advanceTimersByTime(3_000));

  expect(onReady).toHaveBeenCalledTimes(1);
  expect(onReady).toHaveBeenCalledWith(expect.objectContaining({ error: "timeout" }));
});

test("the deadline posts nothing once framing already settled", () => {
  vi.useFakeTimers();
  const onReady = vi.fn();
  const { result } = renderHook(() => useEmbedReady({ ...baseProps, onReady }));

  act(() => result.current.onFramed([1, 2, 3, 4]));
  expect(onReady).toHaveBeenCalledTimes(1);

  // The deadline passes, but framing already settled, so it posts no second, contradicting
  // "timeout" ready.
  act(() => vi.advanceTimersByTime(TIMEOUT_MS));
  expect(onReady).toHaveBeenCalledTimes(1);
});

test("arms one deadline under StrictMode's double mount", () => {
  // `reactStrictMode` is renderHook's root-level StrictMode, the one that replays effects: the
  // mount, unmount and mount it plays parks the engine and resumes it, and one timeout is posted.
  vi.useFakeTimers();
  const subscribe = vi.spyOn(EmbedReadyEngine.prototype, "subscribe");
  const onReady = vi.fn();
  const { result } = renderHook(() => useEmbedReady({ ...baseProps, onReady }), {
    reactStrictMode: true,
  });

  act(() => vi.advanceTimersByTime(EMBED_COVER_MAX_MS));

  // The doubled effect this case is named for did happen: subscribed, released, subscribed.
  expect(subscribe).toHaveBeenCalledTimes(2);
  expect(onReady).toHaveBeenCalledTimes(1);
  expect(result.current.covered).toBe(false);
});

test("subscribes once across five re-renders, and hands out one settle handler", () => {
  // A fresh subscribe per render would park and resume the engine, and re-arm the deadline, on
  // every one.
  const subscribe = vi.spyOn(EmbedReadyEngine.prototype, "subscribe");
  const { rerender, result } = renderHook(
    (props: Parameters<typeof useEmbedReady>[0]) => useEmbedReady(props),
    { initialProps: baseProps },
  );
  const first = result.current.onFramed;

  for (let render = 0; render < 5; render += 1) {
    rerender({ ...baseProps, activeTerrain: `terrain-${render}` });
  }

  expect(subscribe).toHaveBeenCalledTimes(1);
  expect(result.current.onFramed).toBe(first);
});

test("renders on the server with the cover up, and arms no deadline there", () => {
  // React's server renderer reads an external store through the server snapshot alone, so a
  // binding that hands it none throws "Missing getServerSnapshot" there and nowhere else.
  const after = vi.fn(() => () => undefined);
  const Cover = () => <output>{useEmbedReady(baseProps).covered ? "covered" : "shown"}</output>;

  expect(
    renderToString(
      <StudioProvider behavior={{ seams: { clock: { after, now: () => 0 } } }}>
        <Cover />
      </StudioProvider>,
    ),
  ).toContain("<output>covered</output>");
  expect(after).not.toHaveBeenCalled();
});

test("the commit that carries another itinerary shows the cover as it stood, and its ready names what the render carried", () => {
  // The engine is configured after the render, so the render that carries the switch still
  // reads the engine as the previous content left it. The shared probe reads that commit
  // (`test/commitFrames.tsx`): the cover stays lifted, and nothing is posted for the switch
  // until its view settles.
  const onReady = vi.fn();
  const commits = recordCommits(({ covered }: { covered: boolean }) => ({
    covered,
    posted: onReady.mock.calls.length,
  }));
  const settle: { current: ReturnType<typeof useEmbedReady>["onFramed"] } = {
    current: () => undefined,
  };
  const Surface = (props: Parameters<typeof useEmbedReady>[0]) => {
    const { covered, onFramed } = useEmbedReady(props);
    settle.current = onFramed;

    return <commits.Probe covered={covered} />;
  };
  const view = render(<Surface {...baseProps} onReady={onReady} />);
  act(() => settle.current([6, 45, 7, 46]));
  expect(onReady).toHaveBeenCalledTimes(1);

  commits.frames.length = 0;
  view.rerender(
    <Surface
      {...baseProps}
      activeItineraryId="itin-2"
      configuredItineraryId="itin-2"
      onReady={onReady}
    />,
  );

  expect(commits.frames).toEqual([{ covered: false, posted: 1 }]);

  // The switch's own view settles: the ready names the itinerary the render carried.
  act(() => settle.current([8, 46, 9, 47]));
  expect(onReady).toHaveBeenCalledTimes(2);
  expect(onReady.mock.calls[1]?.[0]).toMatchObject({
    bounds: [8, 46, 9, 47],
    itineraryId: "itin-2",
  });
});
