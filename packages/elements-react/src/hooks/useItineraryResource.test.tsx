// @vitest-environment happy-dom
import { act, render } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { expect, test, vi } from "vite-plus/test";

import type { ItinerarySource, ItineraryWithDetails } from "@mountaya/elements/data";

import { flush, itineraryFixture, mount } from "../../test/itineraryFixture.js";
import { MountayaElementsProvider } from "../headless/providers/MountayaElementsProvider.js";
import { type ItineraryResource, useItineraryResource } from "./useItineraryResource.js";

/**
 * The resolver, tested where a rendered element cannot reach it.
 *
 * `<ItineraryProfile>` and `<ItinerarySegmentTable>` exercise the happy path thoroughly, and
 * that is the half of this hook a render test CAN see. What it cannot see is everything around
 * it: that two elements over one itinerary make one request, that a failure is not cached, that
 * a component unmounting mid-flight does not cancel the request its sibling is awaiting, and
 * that an inline `onError` does not re-request on every render. Each of those is a property of
 * the engine's shared cache and of which options it counts as a new question, and each fails
 * silently: as a duplicated round trip, a permanently stuck error, or a request per render.
 *
 * Every test uses its own itinerary id. The cache is module scope and never evicts within a
 * client, which is deliberate (an itinerary is a document, not a feed) and means a shared id
 * would serve one test's itinerary to every test after it that reuses the source.
 *
 * The outer key is the source, so a test that wants to observe caching has to hand both mounts
 * the SAME double: two doubles are two inner maps, and an assertion across them is about
 * nothing. One test below depends on that and says so.
 */

const route = {
  coordinates: [
    [6.0, 45.0, 1000],
    [6.0, 45.01, 1100],
  ],
  type: "LineString" as const,
};

/** A source that answers with one itinerary and counts how often it was asked. */
const countingSource = (): { calls: () => number; source: ItinerarySource } => {
  let calls = 0;
  const itinerary = itineraryFixture({ route: route });

  return {
    calls: () => calls,
    source: {
      studio: {
        itineraries: {
          getItinerary: async () => {
            calls += 1;

            return { data: itinerary };
          },
        },
      },
    } as ItinerarySource,
  };
};

/** A source whose one request is settled by the test rather than by the clock. */
const deferredSource = (): {
  calls: () => number;
  reject: (cause: Error) => void;
  resolve: () => void;
  source: ItinerarySource;
} => {
  let calls = 0;
  let settle: (() => void) | undefined;
  let fail: ((cause: Error) => void) | undefined;
  const itinerary = itineraryFixture({ route: route });

  return {
    calls: () => calls,
    reject: (cause) => fail?.(cause),
    resolve: () => settle?.(),
    source: {
      studio: {
        itineraries: {
          getItinerary: () => {
            calls += 1;

            return new Promise<{ data: ItineraryWithDetails }>((done, error) => {
              settle = () => done({ data: itinerary });
              fail = error;
            });
          },
        },
      },
    } as ItinerarySource,
  };
};

/** Renders the hook and reports every value it has returned, newest last. */
const Probe = ({
  client,
  itineraryId,
  onError,
  seen,
  surface,
}: {
  client?: ItinerarySource | null;
  itineraryId?: string;
  onError?: (error: Error) => void;
  seen: ItineraryResource[];
  surface?: "published";
}) => {
  seen.push(useItineraryResource({ client, itineraryId, onError, surface }));

  return null;
};

test("is idle with no id, and asks nothing", async () => {
  const seen: ItineraryResource[] = [];
  const { calls, source } = countingSource();

  await mount(<Probe client={source} seen={seen} />);

  const last = seen.at(-1);
  expect(last?.resolving).toBe(false);
  expect(last?.error).toBeNull();
  expect(last?.geojson).toBeNull();
  expect(calls()).toBe(0);
});

test("reports a missing client through state AND onError, rather than rendering empty", async () => {
  // The one failure a developer causes rather than the network: an element given an id inside a
  // provider with no client. Silence here is a blank chart with nothing to search for.
  const seen: ItineraryResource[] = [];
  const onError = vi.fn();

  await mount(<Probe client={null} itineraryId="missing-client-1" onError={onError} seen={seen} />);

  expect(seen.at(-1)?.error?.message).toContain("needs a client");
  expect(seen.at(-1)?.resolving).toBe(false);
  expect(onError).toHaveBeenCalledOnce();
});

test("resolves the four derived props from one itinerary", async () => {
  const seen: ItineraryResource[] = [];
  const { calls, source } = countingSource();

  await mount(<Probe client={source} itineraryId="resolves-1" seen={seen} />);

  const last = seen.at(-1);
  expect(last?.geojson).not.toBeNull();
  expect(last?.characteristics).not.toBeNull();
  expect(last?.segments).not.toBeNull();
  expect(last?.waypoints).not.toBeNull();
  expect(last?.resolving).toBe(false);
  expect(last?.error).toBeNull();
  expect(calls()).toBe(1);

  // Resolving is observed rather than assumed: a hook that never reported it would satisfy
  // every assertion above and leave a caller with no loading state to render.
  expect(seen.some((value) => value.resolving)).toBe(true);
});

test("two elements over one itinerary make one request", async () => {
  // The entire reason the cache is module scope rather than a provider field. A chart and a
  // table on one page are the case this exists for, and a per-component effect gets it wrong by
  // exactly one round trip, which nothing about the rendered output would show.
  const seen: ItineraryResource[] = [];
  const { calls, source } = countingSource();

  await mount(
    <>
      <Probe client={source} itineraryId="shared-1" seen={seen} />
      <Probe client={source} itineraryId="shared-1" seen={seen} />
    </>,
  );

  expect(calls()).toBe(1);
  expect(seen.at(-1)?.geojson).not.toBeNull();
});

test("keys the cache by surface, so published and draft are two itineraries", async () => {
  const seen: ItineraryResource[] = [];
  const { calls, source } = countingSource();

  await mount(
    <>
      <Probe client={source} itineraryId="surfaced-1" seen={seen} />
      <Probe client={source} itineraryId="surfaced-1" seen={seen} surface="published" />
    </>,
  );

  // Two requests for one id is correct here and a bug everywhere else, which is why it is
  // asserted rather than left to the key's spelling.
  expect(calls()).toBe(2);
});

test("does not cache a failure, so the next mount tries again", async () => {
  // A cached rejection replays a network blip forever, and the only way out is a reload. The
  // second mount below is the assertion: same id, same cache, a fresh request.
  //
  // Both mounts use ONE source, and that is load-bearing because the cache's outer key IS the
  // source: two doubles would be two inner maps, and the second mount would re-request whether
  // or not the failure was cached. The assertion would still be green and would no longer be
  // about anything.
  const seen: ItineraryResource[] = [];
  const onError = vi.fn();
  const upstream = deferredSource();

  const view = render(
    <Probe client={upstream.source} itineraryId="fails-1" onError={onError} seen={seen} />,
  );
  await act(async () => {
    upstream.reject(new Error("upstream is down"));
    await Promise.resolve();
  });
  await flush();

  expect(seen.at(-1)?.error?.message).toBe("upstream is down");
  expect(seen.at(-1)?.resolving).toBe(false);
  expect(onError).toHaveBeenCalledOnce();

  view.unmount();

  const second: ItineraryResource[] = [];
  render(<Probe client={upstream.source} itineraryId="fails-1" seen={second} />);
  await flush();
  await act(async () => {
    upstream.resolve();
    await Promise.resolve();
  });
  await flush();

  expect(upstream.calls()).toBe(2);
  expect(second.at(-1)?.geojson).not.toBeNull();
});

test("an unmount mid-flight leaves the shared request intact for whoever is still watching", async () => {
  // There is no AbortController here on purpose: the promise is shared, so an element that
  // unmounted and aborted would cancel the request its sibling is awaiting. This is that
  // scenario: one probe leaves, the other stays, and the answer still arrives once.
  const staying: ItineraryResource[] = [];
  const leaving: ItineraryResource[] = [];
  const { calls, resolve, source } = deferredSource();

  const departing = render(<Probe client={source} itineraryId="inflight-1" seen={leaving} />);
  render(<Probe client={source} itineraryId="inflight-1" seen={staying} />);
  await flush();

  departing.unmount();
  await act(async () => {
    resolve();
    await Promise.resolve();
  });
  await flush();

  expect(calls()).toBe(1);
  expect(staying.at(-1)?.geojson).not.toBeNull();
  expect(staying.at(-1)?.resolving).toBe(false);
});

test("an inline onError does not re-request on every render", async () => {
  // `onError` is not part of the question: the engine replaces it without asking again, so the
  // common case, an inline arrow that is new on every render, costs no request. Counting it as a
  // new question would be a request per render, and one nobody would attribute to a handler.
  const seen: ItineraryResource[] = [];
  const { calls, source } = countingSource();

  const view = render(
    <Probe client={source} itineraryId="stable-1" onError={() => undefined} seen={seen} />,
  );
  await flush();

  for (let render_ = 0; render_ < 3; render_ += 1) {
    view.rerender(
      <Probe client={source} itineraryId="stable-1" onError={() => undefined} seen={seen} />,
    );
    await flush();
  }

  expect(calls()).toBe(1);
});

test("takes the provider's client when none is passed", async () => {
  // The `client === undefined` branch, which is how every documented example reaches a client
  // and the one an explicit `client` prop would hide.
  const seen: ItineraryResource[] = [];
  const { calls, source } = countingSource();

  await mount(
    <MountayaElementsProvider client={source}>
      <Probe itineraryId="from-provider-1" seen={seen} />
    </MountayaElementsProvider>,
  );

  expect(calls()).toBe(1);
  expect(seen.at(-1)?.geojson).not.toBeNull();
});

test.each<[string, { client?: "another"; itineraryId?: string; surface?: "published" }]>([
  ["a new id", { itineraryId: "switch-b-1" }],
  ["the published surface", { surface: "published" }],
  ["another client", { client: "another" }],
])(
  "every render from the one carrying %s reads as resolving, never as the figures of the one before it",
  async (label, change) => {
    // Between the question changing and its answer landing, the previous itinerary is somebody
    // else's geometry under this question, and `resolving: false` beside it would call it current.
    // The engine hears of the change in an effect, a commit after the render that carries it, so
    // the binding answers that render itself.
    const seen: ItineraryResource[] = [];
    const first = deferredSource();
    const another = deferredSource();
    const itineraryId = `switch-a-${label}`;

    const view = render(<Probe client={first.source} itineraryId={itineraryId} seen={seen} />);
    await act(async () => {
      first.resolve();
      await Promise.resolve();
    });
    await flush();
    expect(seen.at(-1)?.geojson).not.toBeNull();

    const before = seen.length;
    view.rerender(
      <Probe
        client={change.client === "another" ? another.source : first.source}
        itineraryId={change.itineraryId ?? itineraryId}
        seen={seen}
        surface={change.surface}
      />,
    );
    await flush();

    const after = seen.slice(before);
    expect(after.length).toBeGreaterThan(0);
    for (const pending of after) {
      expect(pending.resolving).toBe(true);
      expect(pending.geojson).toBeNull();
      expect(pending.characteristics).toBeNull();
    }
  },
);

test("the render that drops the id is idle, never the itinerary it held", async () => {
  // A host that clears the id is done with the itinerary, and drawing it for one more commit is
  // drawing a route nobody asked for. No id needs no engine to answer, so the render that drops
  // it is idle before the effect tells the engine anything.
  const seen: ItineraryResource[] = [];
  const first = deferredSource();

  const view = render(<Probe client={first.source} itineraryId="drop-a-1" seen={seen} />);
  await act(async () => {
    first.resolve();
    await Promise.resolve();
  });
  await flush();
  expect(seen.at(-1)?.geojson).not.toBeNull();

  const before = seen.length;
  view.rerender(<Probe client={first.source} seen={seen} />);
  await flush();

  const after = seen.slice(before);
  expect(after.length).toBeGreaterThan(0);
  for (const idle of after) {
    expect(idle.resolving).toBe(false);
    expect(idle.error).toBeNull();
    expect(idle.geojson).toBeNull();
    expect(idle.characteristics).toBeNull();
    expect(idle.segments).toBeNull();
    expect(idle.waypoints).toBeNull();
  }
  expect(new Set(after).size).toBe(1);
});

test("reports a missing client once under Strict Mode", async () => {
  // StrictMode mounts, unmounts and mounts again with the same engine, which asks the same
  // question twice; the missing client is one mistake and reads as one report. StrictMode is the
  // testing library's root option, because React replays a mount's effects only under a
  // StrictMode at or above the root.
  const seen: ItineraryResource[] = [];
  const onError = vi.fn();

  render(<Probe client={null} itineraryId="strict-missing-1" onError={onError} seen={seen} />, {
    reactStrictMode: true,
  });
  await flush();

  expect(seen.at(-1)?.error?.message).toContain("needs a client");
  expect(onError).toHaveBeenCalledOnce();
});

test("renders on the server as resolving, where nothing asks", () => {
  // `"use client"` components still render on the server first. The hook reads its snapshot there
  // without subscribing, so the server paints the loading state and requests nothing.
  const { calls, source } = countingSource();
  const Readout = () => {
    const { resolving } = useItineraryResource({ client: source, itineraryId: "server-1" });

    return <output>{resolving ? "resolving" : "settled"}</output>;
  };

  expect(renderToString(<Readout />)).toContain("<output>resolving</output>");
  expect(calls()).toBe(0);
});

test("two clients asking for one id each see their own itinerary", async () => {
  // The cache's outer key. `options.client` exists so a tree may hold more than one (a
  // customer-facing element on a publishable key beside an internal one on a secret key is the
  // case), and an id-only key would serve both from whichever response landed first. There is
  // nothing in the render to say which one won, which is why this is asserted on the figures
  // rather than on the request count.
  const left: ItineraryResource[] = [];
  const right: ItineraryResource[] = [];
  const sourceFor = (distance: number): ItinerarySource =>
    ({
      studio: {
        itineraries: {
          getItinerary: async () => ({
            data: itineraryFixture({ characteristics: { distance }, route: route }),
          }),
        },
      },
    }) as ItinerarySource;

  await mount(
    <>
      <Probe client={sourceFor(1000)} itineraryId="two-clients-1" seen={left} />
      <Probe client={sourceFor(2000)} itineraryId="two-clients-1" seen={right} />
    </>,
  );

  expect(left.at(-1)?.characteristics?.distance).toBe(1000);
  expect(right.at(-1)?.characteristics?.distance).toBe(2000);
});
