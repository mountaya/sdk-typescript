import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import type { Mountaya } from "@mountaya/client";
import type { ItinerarySurface, StudioToolContext } from "@mountaya/studio";
import { ItineraryPaceEngine } from "@mountaya/studio/engines";

import { StudioProvider } from "../../headless/providers/studio.js";
import { useItineraryPace } from "./useItineraryPace.js";

/**
 * The binding of the reader's own pace: props in, the re-timed answer out.
 *
 * The machine behind it is `ItineraryPaceEngine`, and its own suite holds the debounce, the
 * cache and the lifecycle. What is asserted here is what only the binding can get wrong: that
 * every prop reaches the engine, that the answer reaches the component, that the render carrying
 * a new question never shows the previous question's answer, and that React's double mount asks
 * the API once.
 */

afterEach(cleanup);

afterEach(() => {
  vi.useRealTimers();
});

/** The query one pace read carries, as the generated operation takes it. */
interface PaceQuery {
  readonly speed: number;
  readonly surface?: ItinerarySurface;
}

/**
 * paceClient is a client whose one pace read answers at once, with a total that names the rate
 * and the surface it was asked for, so an assertion can tell two answers apart.
 *
 * A structural double of the one method the engine reaches rather than a transport stub: the
 * suite is about the binding, and a real client would add a transport the binding never sees.
 */
const paceClient = (scale = 100) => {
  const getItineraryPace = vi.fn(
    async (
      params: { readonly itinerary_id: string; readonly query: PaceQuery },
      _options?: { readonly signal?: AbortSignal },
    ) => ({
      data: {
        duration: params.query.speed * (params.query.surface === "published" ? 10 * scale : scale),
        segments: [],
      },
    }),
  );
  const client = { studio: { itineraries: { getItineraryPace } } } as unknown as Mountaya;

  return { client, getItineraryPace };
};

/** The props the hook takes, as one object `renderHook` can re-render with. */
interface PaceProps {
  readonly itineraryId: string | null;
  readonly speedKmh: number | null;
  readonly surface?: ItinerarySurface;
  readonly revision?: string;
}

/** contextFor is a host's tool context carrying `client` as its API client. */
const contextFor = (client: Mountaya) =>
  ({ api: { client }, capabilities: new Set() }) as unknown as StudioToolContext;

/**
 * mount renders the hook under a host's tool context, recording the total every render answers
 * so a case can read the render that carried a change and not only the last one.
 *
 * `reactStrictMode` is `renderHook`'s own root-level StrictMode, the one that replays effects: a
 * StrictMode element inside the wrapper doubles the render and never the effect.
 */
const mount = (initialProps: PaceProps, client: Mountaya, reactStrictMode = false) => {
  const context = contextFor(client);
  const rendered: Array<number | null> = [];
  const wrapper = ({ children }: { children: ReactNode }) => (
    <StudioProvider data={{ context }}>{children}</StudioProvider>
  );

  const hook = renderHook(
    ({ itineraryId, revision, speedKmh, surface }: PaceProps) => {
      const pace = useItineraryPace(itineraryId, speedKmh, surface, revision);
      rendered.push(pace?.durationSeconds ?? null);

      return pace;
    },
    { initialProps, reactStrictMode, wrapper },
  );

  return { ...hook, rendered };
};

test("answers null while no rate is set, and asks for nothing", async () => {
  vi.useFakeTimers();
  const { client, getItineraryPace } = paceClient();
  const hook = mount({ itineraryId: "itin-1", speedKmh: null }, client);

  await act(() => vi.advanceTimersByTimeAsync(1_000));

  expect(hook.result.current).toBeNull();
  expect(getItineraryPace).not.toHaveBeenCalled();
});

test("answers the re-time once the rate has settled", async () => {
  vi.useFakeTimers();
  const { client, getItineraryPace } = paceClient();
  const hook = mount({ itineraryId: "itin-1", speedKmh: 4.5 }, client);

  await act(() => vi.advanceTimersByTimeAsync(1_000));

  expect(getItineraryPace).toHaveBeenCalledTimes(1);
  expect(getItineraryPace).toHaveBeenCalledWith(
    { itinerary_id: "itin-1", query: { speed: 4.5 } },
    { signal: expect.any(AbortSignal) },
  );
  expect(hook.result.current?.durationSeconds).toBe(450);
});

test("asks again when only the surface changes, because the two surfaces answer differently", async () => {
  // A member re-times the DRAFT unless it asks for the publication, so the same itinerary at
  // the same rate has two answers. Serving the draft's from the cache after the surface
  // changed would show a publication's reader the author's unpublished figures.
  vi.useFakeTimers();
  const { client, getItineraryPace } = paceClient();
  const hook = mount({ itineraryId: "itin-1", speedKmh: 5 }, client);

  await act(() => vi.advanceTimersByTimeAsync(1_000));
  expect(hook.result.current?.durationSeconds).toBe(500);

  hook.rerender({ itineraryId: "itin-1", speedKmh: 5, surface: "published" });
  await act(() => vi.advanceTimersByTimeAsync(1_000));

  expect(getItineraryPace).toHaveBeenCalledTimes(2);
  expect(getItineraryPace).toHaveBeenLastCalledWith(
    { itinerary_id: "itin-1", query: { speed: 5, surface: "published" } },
    { signal: expect.any(AbortSignal) },
  );
  expect(hook.result.current?.durationSeconds).toBe(5_000);
});

test("asks again when the itinerary was saved under the same id, and never shows the stale figures", async () => {
  // A segment saved since is another route at the same rate: the figures the earlier route was
  // re-timed to are not this one's.
  vi.useFakeTimers();
  const { client, getItineraryPace } = paceClient();
  const hook = mount({ itineraryId: "itin-1", revision: "seg-1:1", speedKmh: 5 }, client);

  await act(() => vi.advanceTimersByTimeAsync(1_000));
  expect(getItineraryPace).toHaveBeenCalledTimes(1);

  hook.rerender({ itineraryId: "itin-1", revision: "seg-1:2", speedKmh: 5 });
  expect(hook.result.current).toBeNull();
  await act(() => vi.advanceTimersByTimeAsync(1_000));

  expect(getItineraryPace).toHaveBeenCalledTimes(2);
});

test("asks through the client the host hands over while the rate settles", async () => {
  // The host's client carries the credential, and with no surface named the credential decides
  // which copy is re-timed, so a client handed over inside the debounce is the one that asks.
  vi.useFakeTimers();
  const first = paceClient();
  const second = paceClient();
  let context = contextFor(first.client);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <StudioProvider data={{ context }}>{children}</StudioProvider>
  );
  const hook = renderHook(() => useItineraryPace("itin-1", 4.5), { wrapper });

  await act(() => vi.advanceTimersByTimeAsync(100));
  context = contextFor(second.client);
  hook.rerender();
  await act(() => vi.advanceTimersByTimeAsync(1_000));

  expect(first.getItineraryPace).not.toHaveBeenCalled();
  expect(second.getItineraryPace).toHaveBeenCalledTimes(1);
  expect(hook.result.current?.durationSeconds).toBe(450);
});

test("asks the platform once under StrictMode's double mount", async () => {
  // The subscription is the engine's lifecycle, so the mount, unmount and mount StrictMode
  // plays parks the engine and resumes it before the debounce elapses. One request, not two.
  vi.useFakeTimers();
  const subscribe = vi.spyOn(ItineraryPaceEngine.prototype, "subscribe");
  const { client, getItineraryPace } = paceClient();
  const hook = mount({ itineraryId: "itin-1", speedKmh: 6 }, client, true);

  await act(() => vi.advanceTimersByTimeAsync(1_000));

  // The doubled effect this case is named for did happen: subscribed, released, subscribed.
  expect(subscribe).toHaveBeenCalledTimes(2);
  expect(getItineraryPace).toHaveBeenCalledTimes(1);
  expect(hook.result.current?.durationSeconds).toBe(600);
});

test("subscribes once across renders that ask the same question", async () => {
  // A fresh subscribe per render would park and resume the engine on every one.
  vi.useFakeTimers();
  const subscribe = vi.spyOn(ItineraryPaceEngine.prototype, "subscribe");
  const { client, getItineraryPace } = paceClient();
  const hook = mount({ itineraryId: "itin-1", speedKmh: 4.5 }, client);

  for (let render = 0; render < 5; render += 1) {
    hook.rerender({ itineraryId: "itin-1", speedKmh: 4.5 });
  }
  await act(() => vi.advanceTimersByTimeAsync(1_000));

  expect(subscribe).toHaveBeenCalledTimes(1);
  expect(getItineraryPace).toHaveBeenCalledTimes(1);
});

test("the render that carries another itinerary shows null, never the previous itinerary's answer", async () => {
  // The engine learns of the change in an effect, after the render that carried it; that render
  // answers for its own itinerary, and there is no answer for it yet.
  vi.useFakeTimers();
  const { client } = paceClient();
  const hook = mount({ itineraryId: "itin-1", speedKmh: 4.5 }, client);

  await act(() => vi.advanceTimersByTimeAsync(1_000));
  expect(hook.result.current?.durationSeconds).toBe(450);

  const from = hook.rendered.length;
  hook.rerender({ itineraryId: "itin-2", speedKmh: 4.5 });

  expect(hook.rendered.slice(from)).not.toContain(450);
  expect(hook.result.current).toBeNull();

  await act(() => vi.advanceTimersByTimeAsync(1_000));

  expect(hook.result.current?.durationSeconds).toBe(450);
});

test("the render that carries the other surface shows null, never the previous surface's answer", async () => {
  vi.useFakeTimers();
  const { client } = paceClient();
  const hook = mount({ itineraryId: "itin-1", speedKmh: 5 }, client);

  await act(() => vi.advanceTimersByTimeAsync(1_000));

  const from = hook.rendered.length;
  hook.rerender({ itineraryId: "itin-1", speedKmh: 5, surface: "published" });

  expect(hook.rendered.slice(from)).not.toContain(500);
  expect(hook.result.current).toBeNull();
});

test("the render that carries a new client shows null, never the previous client's answer", async () => {
  vi.useFakeTimers();
  const first = paceClient();
  const second = paceClient(10);
  let context = contextFor(first.client);
  const rendered: Array<number | null> = [];
  const wrapper = ({ children }: { children: ReactNode }) => (
    <StudioProvider data={{ context }}>{children}</StudioProvider>
  );
  const hook = renderHook(
    () => {
      const pace = useItineraryPace("itin-1", 4.5);
      rendered.push(pace?.durationSeconds ?? null);

      return pace;
    },
    { wrapper },
  );

  await act(() => vi.advanceTimersByTimeAsync(1_000));
  expect(hook.result.current?.durationSeconds).toBe(450);

  const from = rendered.length;
  context = contextFor(second.client);
  hook.rerender();

  expect(rendered.slice(from)).not.toContain(450);

  await act(() => vi.advanceTimersByTimeAsync(1_000));

  expect(second.getItineraryPace).toHaveBeenCalledTimes(1);
  expect(hook.result.current?.durationSeconds).toBe(45);
});

test("the render that carries a rate step keeps the previous answer until the next one lands", async () => {
  // The figures describe the same route, and clearing them would snap the header back to the
  // author's duration for every step of a stepper.
  vi.useFakeTimers();
  const { client } = paceClient();
  const hook = mount({ itineraryId: "itin-1", speedKmh: 4.5 }, client);

  await act(() => vi.advanceTimersByTimeAsync(1_000));

  const from = hook.rendered.length;
  hook.rerender({ itineraryId: "itin-1", speedKmh: 6 });

  expect(hook.rendered.slice(from)).toEqual([450]);

  await act(() => vi.advanceTimersByTimeAsync(1_000));

  expect(hook.result.current?.durationSeconds).toBe(600);
});
