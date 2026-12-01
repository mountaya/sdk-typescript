// @vitest-environment happy-dom

import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type {
  MirroredSearch,
  StudioUrlSeam,
  ToolBusContext,
  ToolBusDispatch,
} from "@mountaya/studio";
import { createUiStore, type UiStoreApi } from "@mountaya/studio";
import type { Clock } from "@mountaya/studio/seams";

import { StudioProvider } from "../../headless/providers/studio.js";
import { makeItineraryFixture } from "../../testing/itinerary.js";

// The hook takes its URL access as a seam, so no router is mocked here. A mutable search object
// backs both reads and a write spy records each patch, which is what lets the assertions read
// the patch the hook BUILT rather than a router's translation of it.
type Search = Record<string, unknown>;
const state = vi.hoisted(() => ({ search: {} as Search }));
const navigate = vi.hoisted(() => vi.fn());
const dispatch = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => ({ ok: true })));
// The published provider types its context as ToolBusContext, so the stub names the
// one member the bus itself reads. Nothing here exercises the gate.
// The context the hook dispatches with, and the viewer whose overlays the seed reads: one who
// holds `map-overlays` unless a case withdraws it.
const ctx = vi.hoisted(() => {
  const held = { overlays: true };

  return {
    capabilities: new Set<string>(),
    held,
    viewer: {
      getItineraryLimit: () => null,
      getPreferences: () => null,
      getUserId: () => null,
      hasEntitlement: (entitlement: string) => entitlement === "map-overlays" && held.overlays,
      setPreferences: () => {},
      subscribe: () => () => {},
    },
  };
});

// The provider types its bus generically over every registered tool name, so the spy is
// wrapped rather than passed raw: these two forward to it and answer ok, which is the whole
// of what these tests read off the bus.
const stubBus: ToolBusDispatch<ToolBusContext> = {
  dispatch: async (busCtx, name, input) => {
    await dispatch(busCtx, name, input);

    return { ok: true, summary: "" };
  },
  dispatchUnsafe: async (busCtx, name, input) => {
    await dispatch(busCtx, name, input);

    return { ok: true, summary: "" };
  },
};

const { useStudioUrlState } = await import("./useStudioUrlState.js");

const urlSeam: StudioUrlSeam = {
  read: () => state.search as MirroredSearch,
  readOnce: () => state.search as MirroredSearch,
  // A case replaces the search and renders again, which is when the hook reads it.
  subscribe: () => () => {},
  write: (patch, options) => navigate(patch, options),
};

// A fixed clock so the time_offset <-> ISO conversion is deterministic.
const NOW = new Date("2026-05-27T12:00:00.000Z").getTime();

beforeEach(() => {
  ctx.held.overlays = true;
  state.search = {};
  navigate.mockClear();
  dispatch.mockClear();
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

// wrap renders the hook under a StudioProvider bound to the given store, so the
// hook reads (and the test mutates) one UI store instance.
const wrap = (store: UiStoreApi) => {
  return ({ children }: { children: ReactNode }) => (
    <StudioProvider data={{ bus: stubBus, context: ctx, store: store }}>{children}</StudioProvider>
  );
};

test("read-on-load dispatches one tool per present param through the bus", () => {
  state.search = {
    enrichments: ["hillshade"],
    overlay: "slopes",
    terrain: "winter",
    time_offset: -1080,
  };

  renderHook(() => useStudioUrlState(urlSeam), { wrapper: wrap(createUiStore()) });

  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.terrain.set", { terrain: "winter" });
  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.overlay.set", { overlay: "slopes" });
  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.overlay.enrichment.set", {
    enabled: true,
    overlay: "hillshade",
  });
  // The URL offset is minutes-from-now; the store keeps the absolute instant, so
  // the init resolves it against the clock: NOW − 1080 min = 2026-05-26T18:00Z.
  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.overlay.timestamp.set", {
    timestamp: "2026-05-26T18:00:00.000Z",
  });
});

test("read-on-load seeds no overlay and no enrichment for a viewer who does not hold map-overlays", () => {
  // The bus refuses an overlay outside the scope that draws it, so a link that named one is no
  // reason to raise that refusal: the base map is seeded, the overlays are not.
  ctx.held.overlays = false;
  state.search = { enrichments: ["hillshade"], overlay: "slopes", terrain: "winter" };

  renderHook(() => useStudioUrlState(urlSeam), { wrapper: wrap(createUiStore()) });

  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.terrain.set", { terrain: "winter" });
});

test("read-on-load skips params absent from the search", () => {
  state.search = { terrain: "winter" };

  renderHook(() => useStudioUrlState(urlSeam), { wrapper: wrap(createUiStore()) });

  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.terrain.set", { terrain: "winter" });
});

test("read-on-load never dispatches the content selection (itinerary_id is provider-owned)", () => {
  state.search = { itinerary_id: "itin-1", terrain: "topo" };

  renderHook(() => useStudioUrlState(urlSeam), { wrapper: wrap(createUiStore()) });

  // Only terrain is dispatched; the itinerary stays on the StudioProvider load path.
  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.terrain.set", { terrain: "topo" });
});

test("read-on-load runs once and does not re-fire on a later search change", () => {
  state.search = { terrain: "topo" };
  const store = createUiStore();

  const { rerender } = renderHook(() => useStudioUrlState(urlSeam), { wrapper: wrap(store) });
  dispatch.mockClear();

  // A later search change (e.g. this hook's own live-write) re-renders, but the
  // ran-once guard keeps the init tools from re-dispatching.
  state.search = { overlay: "slopes", terrain: "winter" };
  rerender();

  expect(dispatch).not.toHaveBeenCalled();
});

test("live-write reflects the store into the search, omitting values at their defaults", () => {
  // Seed the URL to defaults so the first paint matches and the only navigate comes
  // from the deliberate store change below.
  state.search = { terrain: "topo" };
  const store = createUiStore();

  renderHook(() => useStudioUrlState(urlSeam), { wrapper: wrap(store) });
  navigate.mockClear();

  act(() => {
    store.getState().setActiveOverlay("slopes");
  });

  expect(navigate).toHaveBeenCalledTimes(1);

  // The hook writes a PATCH of the five keys it owns; the off/null/now facets are omitted
  // (undefined) so the URL stays clean. Preserving every other key (and choosing `replace`
  // over a pushed entry) is the binding's job, asserted where that binding lives.
  expect(navigate.mock.calls[0]?.[0]).toEqual({
    enrichments: undefined,
    overlay: "slopes",
    terrain: "topo",
    time_offset: undefined,
  });
});

test("live-write encodes the overlay instant as clamped minutes-from-now", () => {
  state.search = { terrain: "topo" };
  const store = createUiStore();

  renderHook(() => useStudioUrlState(urlSeam), { wrapper: wrap(store) });
  navigate.mockClear();

  act(() => {
    // 6 hours ahead of the fixed clock → +360 minutes.
    store.getState().setOverlayTimestamp("2026-05-27T18:00:00.000Z");
  });

  const next = navigate.mock.calls[0]?.[0];
  expect(next.time_offset).toBe(360);
});

test("live-write mirrors the active enrichments, omitting the list when none are on", () => {
  state.search = { terrain: "topo" };
  const store = createUiStore();

  renderHook(() => useStudioUrlState(urlSeam), { wrapper: wrap(store) });
  navigate.mockClear();

  act(() => {
    store.getState().setEnrichment("hillshade", true);
  });
  expect(navigate.mock.calls[0]?.[0]?.enrichments).toEqual(["hillshade"]);

  navigate.mockClear();
  act(() => {
    store.getState().setEnrichment("hillshade", false);
  });
  // Toggling every manual enrichment off omits the param rather than writing an empty list.
  expect(navigate.mock.calls[0]?.[0]?.enrichments).toBeUndefined();
});

test("live-write drops the programmatic pois enrichment from the mirrored list", () => {
  state.search = { terrain: "topo" };
  const store = createUiStore();

  renderHook(() => useStudioUrlState(urlSeam), { wrapper: wrap(store) });
  navigate.mockClear();

  act(() => {
    store.getState().setEnrichment("hillshade", true);
    store.getState().setEnrichment("pois", true);
  });

  // pois is toggled by the waypoint poi-pick flow, never a shareable display choice, so the
  // URL carries only the manual enrichment switches even while the pois source is active.
  const search = navigate.mock.calls.at(-1)?.[0];
  expect(search.enrichments).toEqual(["hillshade"]);
});

test("live-write is skipped when the computed values already match the search", () => {
  // The URL and store agree (overlay slopes, default terrain), which is the state
  // right after read-on-load, so the write must not fire: that closes the echo loop.
  state.search = { overlay: "slopes", terrain: "topo" };
  const store = createUiStore();
  store.getState().setActiveOverlay("slopes");

  renderHook(() => useStudioUrlState(urlSeam), { wrapper: wrap(store) });

  expect(navigate).not.toHaveBeenCalled();
});

test("live-write clamps an instant outside the forecast window to the window's nearest edge", () => {
  state.search = { terrain: "topo" };
  const store = createUiStore();

  renderHook(() => useStudioUrlState(urlSeam), { wrapper: wrap(store) });

  // 71 hours back and 144 ahead, in minutes: the window the time slider spans.
  for (const [timestamp, offset] of [
    ["2026-05-20T12:00:00.000Z", -4260],
    ["2026-06-20T12:00:00.000Z", 8640],
  ] as const) {
    navigate.mockClear();
    act(() => {
      store.getState().setOverlayTimestamp(timestamp);
    });

    expect(navigate.mock.calls[0]?.[0].time_offset, timestamp).toBe(offset);
  }
});

/** A clock pinned two hours behind the machine's, as a host that replays a session sets one. */
const TWO_HOURS_MS = 2 * 60 * 60 * 1000;
const pinnedClock: Clock = { after: () => () => {}, now: () => NOW - TWO_HOURS_MS };
const pinnedBehavior = { seams: { clock: pinnedClock } };

/** wrapWithClock is {@link wrap} under a host's own clock. */
const wrapWithClock = (store: UiStoreApi) => {
  return ({ children }: { children: ReactNode }) => (
    <StudioProvider behavior={pinnedBehavior} data={{ bus: stubBus, context: ctx, store: store }}>
      {children}
    </StudioProvider>
  );
};

test("the offset is measured from the studio clock's now, in both directions", () => {
  // The URL states a time relative to now, and now is the studio's clock: a host that pins or
  // replays time moves the read and the write with it, where the machine's clock would not.
  state.search = { terrain: "topo", time_offset: 60 };
  const store = createUiStore();

  renderHook(() => useStudioUrlState(urlSeam), { wrapper: wrapWithClock(store) });

  // Read on load: an hour after the clock's now, which is an hour before the machine's.
  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.overlay.timestamp.set", {
    timestamp: "2026-05-27T11:00:00.000Z",
  });

  navigate.mockClear();
  act(() => {
    // Six hours after the machine's now is eight after the clock's.
    store.getState().setOverlayTimestamp("2026-05-27T18:00:00.000Z");
  });

  expect(navigate.mock.calls[0]?.[0].time_offset).toBe(480);
});

/**
 * The clocks that read no instant: what a replay clock built on an unparseable start answers, and
 * the two infinities. "Minutes from now" has nothing to count from under any of them.
 */
const UNREADABLE_NOWS = [
  ["NaN", Number.NaN],
  ["Infinity", Number.POSITIVE_INFINITY],
  ["-Infinity", Number.NEGATIVE_INFINITY],
] as const;

/** wrapWithNow is {@link wrap} under a clock whose now is `reading`. */
const wrapWithNow = (store: UiStoreApi, reading: number) => {
  const behavior = { seams: { clock: { after: () => () => {}, now: () => reading } } };

  return ({ children }: { children: ReactNode }) => (
    <StudioProvider behavior={behavior} data={{ bus: stubBus, context: ctx, store: store }}>
      {children}
    </StudioProvider>
  );
};

test.each(UNREADABLE_NOWS)(
  "read-on-load resolves no offset against a clock that reads no instant (%s)",
  (_name, reading) => {
    state.search = { terrain: "topo", time_offset: 60 };

    renderHook(() => useStudioUrlState(urlSeam), {
      wrapper: wrapWithNow(createUiStore(), reading),
    });

    // The other params still initialize the map, and the overlays stay on now.
    expect(dispatch).toHaveBeenCalledWith(ctx, "studio.terrain.set", { terrain: "topo" });
    expect(dispatch.mock.calls.map((call) => call[1])).not.toContain(
      "studio.overlay.timestamp.set",
    );
  },
);

test.each(UNREADABLE_NOWS)(
  "live-write leaves the offset out under a clock that reads no instant (%s)",
  (_name, reading) => {
    state.search = { terrain: "topo" };
    const store = createUiStore();

    renderHook(() => useStudioUrlState(urlSeam), { wrapper: wrapWithNow(store, reading) });

    navigate.mockClear();
    act(() => {
      store.getState().setOverlayTimestamp("2026-05-27T18:00:00.000Z");
      store.getState().setActiveOverlay("slopes");
    });

    // The rest of the map state is written, and the key is absent: neither NaN nor an edge of
    // the window reaches the URL.
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate.mock.calls[0]?.[0].overlay).toBe("slopes");
    expect(navigate.mock.calls[0]?.[0].time_offset).toBeUndefined();
  },
);

test("a clock out of a Date's reach is no instant either, in both directions", () => {
  // Finite, and past the last instant a Date holds: the forecast window has no instants around
  // it, so the URL reads it as the slider does and states no offset, where a clamp alone would
  // have written the window's edge.
  state.search = { terrain: "topo", time_offset: 60 };
  const store = createUiStore();

  renderHook(() => useStudioUrlState(urlSeam), { wrapper: wrapWithNow(store, 1e300) });

  expect(dispatch.mock.calls.map((call) => call[1])).not.toContain("studio.overlay.timestamp.set");

  navigate.mockClear();
  act(() => {
    store.getState().setOverlayTimestamp("2026-05-27T18:00:00.000Z");
    store.getState().setActiveOverlay("slopes");
  });

  expect(navigate.mock.calls[0]?.[0].overlay).toBe("slopes");
  expect(navigate.mock.calls[0]?.[0].time_offset).toBeUndefined();
});

test("read-on-load resolves no instant from an offset that is no number", () => {
  // The studio's own parser never hands one over. A host's URL seam is the host's code, and an
  // offset it failed to parse must not take the surface down.
  state.search = { terrain: "topo", time_offset: Number.NaN };

  renderHook(() => useStudioUrlState(urlSeam), { wrapper: wrap(createUiStore()) });

  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.terrain.set", { terrain: "topo" });
  expect(dispatch.mock.calls.map((call) => call[1])).not.toContain("studio.overlay.timestamp.set");
});

test("live-write leaves the offset out for a stored timestamp that parses to no instant", () => {
  // The store's schema takes any string, so it can hold one a Date cannot read. The rest of the
  // map state is written, and the key is absent: NaN never reaches the host's URL seam.
  state.search = { terrain: "topo" };
  const store = createUiStore();

  renderHook(() => useStudioUrlState(urlSeam), { wrapper: wrap(store) });

  navigate.mockClear();
  act(() => {
    store.getState().setOverlayTimestamp("not a timestamp");
    store.getState().setActiveOverlay("slopes");
  });

  expect(navigate).toHaveBeenCalledTimes(1);
  expect(navigate.mock.calls[0]?.[0].overlay).toBe("slopes");
  expect(navigate.mock.calls[0]?.[0].time_offset).toBeUndefined();
});

test("the live-write clamp is the forecast window's, and no figure of its own", async () => {
  // A bound planted in the studio's one declaration moves the clamp with it, which a restated
  // -4260 and 8640 would not. The provider is imported again beside the hook, because a fresh
  // module registry carries fresh contexts.
  vi.resetModules();
  vi.doMock("@mountaya/studio", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@mountaya/studio")>()),
    TIME_OFFSET_MAX_MINUTES: 120,
    TIME_OFFSET_MIN_MINUTES: -60,
  }));

  try {
    const planted = await import("./useStudioUrlState.js");
    const plantedStudio = await import("../../headless/providers/studio.js");

    state.search = { terrain: "topo" };
    const store = createUiStore();
    renderHook(() => planted.useStudioUrlState(urlSeam), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <plantedStudio.StudioProvider data={{ bus: stubBus, context: ctx, store: store }}>
          {children}
        </plantedStudio.StudioProvider>
      ),
    });

    for (const [timestamp, offset] of [
      ["2026-05-27T22:00:00.000Z", 120],
      ["2026-05-27T02:00:00.000Z", -60],
      ["2026-05-27T12:30:00.000Z", 30],
    ] as const) {
      navigate.mockClear();
      act(() => {
        store.getState().setOverlayTimestamp(timestamp);
      });

      expect(navigate.mock.calls[0]?.[0].time_offset, timestamp).toBe(offset);
    }
  } finally {
    vi.doUnmock("@mountaya/studio");
    vi.resetModules();
  }
});

/** The patches written so far that name an itinerary, each as the id it carries. */
const itineraryWrites = (): unknown[] =>
  navigate.mock.calls.flatMap(([patch]: unknown[]) =>
    typeof patch === "object" && patch !== null && "itinerary_id" in patch
      ? [patch.itinerary_id]
      : [],
  );

/** An itinerary open in the store under `id`. */
const openItinerary = (store: UiStoreApi, id: string): void => {
  store.getState().setActiveItinerary({ ...makeItineraryFixture(), id });
};

test("an itinerary opened in the store lands in the URL, once", () => {
  const store = createUiStore();
  const { rerender } = renderHook(() => useStudioUrlState(urlSeam), { wrapper: wrap(store) });
  expect(itineraryWrites()).toEqual([]);

  // A create opens the new itinerary straight in the store: a reload must find it.
  act(() => {
    openItinerary(store, "itin-b");
  });
  expect(itineraryWrites()).toEqual(["itin-b"]);

  // The write lands in the URL, and nothing is written again.
  state.search = { itinerary_id: "itin-b" };
  rerender();
  expect(itineraryWrites()).toEqual(["itin-b"]);
});

test("a URL that moved to another itinerary by itself is not written back", () => {
  const store = createUiStore();
  openItinerary(store, "itin-b");
  state.search = { itinerary_id: "itin-b" };
  const { rerender } = renderHook(() => useStudioUrlState(urlSeam), { wrapper: wrap(store) });

  // The host navigates (a link, or Back). Its own load runs after this hook's effect, so the
  // store still holds the itinerary it is about to leave.
  state.search = { itinerary_id: "itin-a" };
  rerender();

  expect(itineraryWrites()).toEqual([]);

  // The host's load lands: the store follows the URL and the two agree.
  act(() => {
    store.getState().setActiveItinerary(null);
  });
  act(() => {
    openItinerary(store, "itin-a");
  });

  expect(itineraryWrites()).toEqual([]);
});

test("an itinerary open at mount under an id the URL does not carry is written", () => {
  const store = createUiStore();
  openItinerary(store, "itin-b");

  renderHook(() => useStudioUrlState(urlSeam), { wrapper: wrap(store) });

  expect(itineraryWrites()).toEqual(["itin-b"]);
});

test("a closed itinerary never clears the URL's id", () => {
  const store = createUiStore();
  openItinerary(store, "itin-b");
  state.search = { itinerary_id: "itin-b" };
  renderHook(() => useStudioUrlState(urlSeam), { wrapper: wrap(store) });

  // The null slot is the loading state while a host's load is in flight.
  act(() => {
    store.getState().setActiveItinerary(null);
  });

  expect(itineraryWrites()).toEqual([]);
});
