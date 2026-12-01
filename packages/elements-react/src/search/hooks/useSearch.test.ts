// @vitest-environment happy-dom

import { runInNewContext } from "node:vm";

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";

import {
  type SearchInput,
  type SearchResult,
  type SearchSection,
  type SearchSnapshot,
  type SearchTargetName,
  type Unsubscribe,
  viewportBoundsFrom,
} from "@mountaya/elements";
import { MountayaElementsRejectionError } from "@mountaya/elements/errors";
import { defaultUnits } from "@mountaya/elements/profile";
import {
  SEARCH_DEBOUNCE_MS,
  SEARCH_VIEWPORT_REFRESH_MS,
  type SearchFetch,
  type SearchLabelResolver,
  type SearchViewport,
  type SearchWording,
} from "@mountaya/elements/search";

import { type UseSearchOptions, useSearch } from "./useSearch.js";

/** Requires `true`, so a probe that stopped holding fails to compile. */
const held = <T extends true>(_probe: T): void => {};

/** Whether two types are assignable to one another, each way. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

/**
 * What the RENDERER sees: every frame this binding hands React, in the order it hands them over.
 *
 * The search itself is `SearchEngine` in `@mountaya/elements/search`, and its own suite holds the
 * machine's rules: the debounce, the abort discipline, the broaden, the listener lifecycle. This
 * file holds the half only React can break. Every invariant below is about a frame rather than an
 * endpoint: the endpoint of a search is uninteresting, since the rows arrive, and what must not be
 * on screen on the way there is a skeleton under the pointer during a pan, a stale round's rows
 * over a fresh query, or a "nothing found" that is taken back a beat later. Those depend on React's
 * batching and on the order these effects run in, neither of which the engine can see.
 */

/**
 * The two branches every test below asks for.
 *
 * Two rather than every branch: two is what tells "concurrent" from "serial" and "landed" from
 * "still loading", and these two are the pair whose wire shapes carry no OSM reference, so a
 * fixture is the row and nothing else.
 */
const TARGETS: readonly SearchTargetName[] = ["itineraries", "zones"];

/** Every branch the contract carries, for reading a request's one enabled flag back off it. */
const EVERY_TARGET: readonly SearchTargetName[] = [
  "collections",
  "itineraries",
  "places",
  "pois",
  "ways",
  "zones",
];

const fixtureCamera = { center: [6.86, 45.83] as [number, number], zoom: 12 };

/** An answer with every section absent: what a branch that found nothing returns. */
const nothing = (query: string): SearchResult => ({
  errors: [],
  language: "EN",
  query,
  targets: {
    collections: false,
    itineraries: false,
    places: false,
    pois: false,
    ways: false,
    zones: false,
  },
});

/** An answer carrying itineraries, one per name. */
const found = (query: string, names: readonly string[]): SearchResult => ({
  ...nothing(query),
  itineraries: {
    count: names.length,
    itineraries: names.map((name, index) => ({
      ascent: 900,
      distance: 12_000,
      id: `${index}`,
      isPrivate: false,
      matchedField: "NAME" as const,
      name,
      organizationId: "org",
      score: 1,
    })),
  },
});

/** An answer carrying one zone, titled by its name. */
const zoned = (query: string, name: string): SearchResult => ({
  ...nothing(query),
  zones: {
    count: 1,
    zones: [
      {
        id: "zone-1",
        isPrivate: true,
        level: "WARNING",
        matchedField: "NAME",
        mode: "POLYGON",
        name,
        organizationId: "org",
        score: 1,
      },
    ],
  },
});

/** An answer carrying one unnamed hut, a distance from the search origin. */
const hut = (query: string, distanceMeters: number): SearchResult => ({
  ...nothing(query),
  pois: {
    count: 1,
    pois: [
      {
        category: "HUT" as const,
        distanceMeters,
        name: "",
        osm: { id: "9", key: "tourism", type: "NODE" as const, value: "alpine_hut" },
        point: [6.5, 45.8],
        tags: [],
      },
    ],
  },
});

/** A French reader's word for a hut, and nothing for any other wire value. */
const hutInFrench: SearchLabelResolver = ({ kind, value }) =>
  kind === "poiCategory" && value === "HUT" ? "Refuge" : null;

/** An answer the API degraded: one branch reported its own failure beside the rest. */
const degraded = (query: string, message: string): SearchResult => ({
  ...found(query, ["Aiguillette des Posettes"]),
  errors: [{ code: "BAD_GATEWAY", message, target: "ITINERARIES" }],
});

/** Which branch a request asks for. The hook enables exactly one flag per call. */
const targetOf = (request: SearchInput): SearchTargetName => {
  const named = EVERY_TARGET.find((name) => request.targets[name] === true);

  if (named === undefined) {
    throw new Error("a request named no target");
  }

  return named;
};

/** One branch's call, held open so a test decides when, and whether, it lands. */
interface Call {
  readonly fail: (error: unknown) => void;
  readonly request: SearchInput;
  readonly settle: (result: SearchResult) => void;
  readonly signal: AbortSignal;
  readonly target: SearchTargetName;
}

/**
 * A transport that answers nothing until a test says so.
 *
 * Deferred rather than resolved on the spot: most of what this hook decides is WHICH landings
 * count, and a transport that answers before the assertion can set the stage cannot express a
 * stale one at all.
 */
const fakeTransport = () => {
  /** Every call ever made, in order: what a test reads a round's shape off. */
  const calls: Call[] = [];
  /** The ones still open, oldest first. */
  const open: Call[] = [];

  const fetch: SearchFetch = (request, options) =>
    new Promise<SearchResult>((resolve, reject) => {
      const call: Call = {
        fail: reject,
        request,
        settle: resolve,
        signal: options.signal,
        target: targetOf(request),
      };

      calls.push(call);
      open.push(call);
    });

  /** Claims the oldest open call for one branch, so the same branch can be landed twice. */
  const take = (target: SearchTargetName): Call => {
    const index = open.findIndex((entry) => entry.target === target);
    const call = open[index];

    if (call === undefined) {
      throw new Error(`no open call for ${target}`);
    }

    open.splice(index, 1);

    return call;
  };

  return { calls, fetch, open, take };
};

type MountayaTransport = ReturnType<typeof fakeTransport>;

/** A camera the tests move by hand, standing in for the map's own. */
const fakeViewport = () => {
  const listeners = new Set<() => void>();

  const viewport: SearchViewport = {
    read: () => fixtureCamera,
    subscribe: (listener): Unsubscribe => {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
  };

  return {
    /** How many camera listeners are attached: the subscription is conditional. */
    get listenerCount() {
      return listeners.size;
    },
    move: () => {
      for (const listener of [...listeners]) {
        listener();
      }
    },
    viewport,
  };
};

const baseInput = (patch: Partial<UseSearchOptions> = {}): UseSearchOptions => ({
  open: true,
  query: "",
  targets: TARGETS,
  viewportScope: false,
  ...patch,
});

/**
 * Mounts the hook and records every snapshot it ever returned.
 *
 * The log rather than only the current value: every invariant below is about a frame that
 * must not have been drawn, and the endpoint alone cannot show one.
 */
const mount = (patch: Partial<UseSearchOptions> = {}) => {
  const frames: SearchSnapshot[] = [];
  const view = renderHook(
    (props: UseSearchOptions) => {
      const value = useSearch(props);
      frames.push(value.snapshot);

      return value;
    },
    { initialProps: baseInput(patch) },
  );

  return {
    frames,
    result: view.result,
    unmount: view.unmount,
    /** Re-renders with the same seams and whatever the test changed. */
    update: (next: Partial<UseSearchOptions> = {}) =>
      view.rerender(baseInput({ ...patch, ...next })),
  };
};

/** Advances the clock inside act, so the writes it releases land before the assertion. */
const advance = async (ms: number) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

/**
 * Lets the promises a render or a landing sets off run to completion.
 *
 * A round's requests leave once the task that started it has run, and a round lands through
 * `Promise.allSettled` and two awaits past it, so a single microtask leaves the broaden gate
 * un-run and the round counter un-bumped.
 */
const settle = () => advance(0);

/** Lands one branch's call, once the requests still to leave have left, and lets the round react. */
const land = async (
  transport: MountayaTransport,
  target: SearchTargetName,
  answer: SearchResult,
) => {
  await settle();
  transport.take(target).settle(answer);
  await settle();
};

const sectionOf = (snapshot: SearchSnapshot, id: SearchTargetName): SearchSection => {
  const section = snapshot.sections.find((entry) => entry.id === id);

  if (section === undefined) {
    throw new Error(`no ${id} section`);
  }

  return section;
};

const titlesOf = (snapshot: SearchSnapshot): string[] =>
  snapshot.sections.flatMap((section) => section.results.map((result) => result.title));

const isSettledEmpty = (section: SearchSection): boolean =>
  section.state.kind === "settled" && section.results.length === 0;

/**
 * The frame a renderer paints "nothing found" on.
 *
 * Spelled out here exactly as a consumer spells it, so the tests below hold the contract the
 * flag exists for rather than the field that implements it.
 */
const saysNothingFound = (snapshot: SearchSnapshot): boolean =>
  snapshot.roundsSettled > 0 &&
  !snapshot.isSearching &&
  snapshot.sections.every((section) => section.results.length === 0) &&
  snapshot.sections.every((section) => section.state.kind !== "error");

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the pause in front of a round", () => {
  test("a burst of keystrokes produces one round, not one per keystroke", async () => {
    const transport = fakeTransport();
    const view = mount({ fetch: transport.fetch });

    for (const typed of ["c", "ch", "cha", "cham"]) {
      view.update({ query: typed });
      await advance(SEARCH_DEBOUNCE_MS - 50);
    }

    await advance(SEARCH_DEBOUNCE_MS);

    // One round is two calls, one per branch, and both carry the word that was on screen when the
    // typing stopped, not the four rounds a per-keystroke fan-out would have billed for.
    expect(transport.calls.map((call) => call.target)).toEqual(["itineraries", "zones"]);
    expect(transport.calls.map((call) => call.request.query)).toEqual(["cham", "cham"]);
  });

  test("a query already on screen at mount runs with no pause at all", async () => {
    // A search restored from a URL has nothing to wait for: the pause exists to absorb typing,
    // and there has been none. The settle moves no time.
    const transport = fakeTransport();
    mount({ fetch: transport.fetch, query: "chamonix" });
    await settle();

    expect(transport.calls).toHaveLength(2);
  });

  test("a query of nothing but spaces is not a query", async () => {
    const transport = fakeTransport();
    mount({ fetch: transport.fetch, query: "   " });
    await advance(SEARCH_DEBOUNCE_MS);

    expect(transport.calls).toEqual([]);
  });

  test("the query is trimmed before it is asked for", async () => {
    const transport = fakeTransport();
    mount({ fetch: transport.fetch, query: "  chamonix  " });
    await settle();

    expect(transport.calls.map((call) => call.request.query)).toEqual(["chamonix", "chamonix"]);
  });
});

describe("the fan-out paints as it lands", () => {
  test("asks every branch at once rather than in turn", async () => {
    // Serial branches make the whole list as slow as its slowest section, which on a search
    // that reaches a geocoder and a routing graph is the difference between a list and a wait.
    const transport = fakeTransport();
    mount({ fetch: transport.fetch, query: "chamonix" });
    await settle();

    expect(transport.open).toHaveLength(2);
  });

  test("a fast section paints while a slow one keeps its skeleton", async () => {
    const transport = fakeTransport();
    const view = mount({ fetch: transport.fetch, query: "chamonix" });

    await land(transport, "itineraries", found("chamonix", ["Aiguillette des Posettes"]));

    const snapshot = view.result.current.snapshot;
    expect(sectionOf(snapshot, "itineraries").state).toEqual({ kind: "settled" });
    expect(titlesOf(snapshot)).toEqual(["Aiguillette des Posettes"]);
    // And the one still in flight is still drawn as loading rather than as empty, which is the
    // difference between "coming" and "there is none".
    expect(sectionOf(snapshot, "zones").state).toEqual({ kind: "loading" });
    expect(snapshot.isSearching).toBe(true);
  });

  test("the sections keep the order they were asked for, whatever order they land in", async () => {
    // Otherwise a section moves under the pointer as a slower one arrives, and the row a user
    // was reaching for is somewhere else by the time they get there.
    const transport = fakeTransport();
    const view = mount({ fetch: transport.fetch, query: "chamonix" });

    await land(transport, "zones", zoned("chamonix", "Couloir de Chamonix"));
    await land(transport, "itineraries", found("chamonix", ["Aiguillette des Posettes"]));

    expect(view.result.current.snapshot.sections.map((section) => section.id)).toEqual([
      "itineraries",
      "zones",
    ]);
    expect(titlesOf(view.result.current.snapshot)).toEqual([
      "Aiguillette des Posettes",
      "Couloir de Chamonix",
    ]);
  });

  test("a zone reads as its name, whatever its severity", async () => {
    // Every zone carries a name, so the name is its title and the query's hit in it is
    // emphasized, as on any other named row.
    const transport = fakeTransport();
    const view = mount({ fetch: transport.fetch, query: "couloir" });

    await land(transport, "zones", zoned("couloir", "Couloir Nord"));

    const [row] = sectionOf(view.result.current.snapshot, "zones").results;

    expect(row?.title).toBe("Couloir Nord");
    expect(row?.matched).toEqual([[0, 7]]);
  });

  test("the busy flag falls once the last branch has landed", async () => {
    const transport = fakeTransport();
    const view = mount({ fetch: transport.fetch, query: "chamonix" });

    await land(transport, "itineraries", found("chamonix", ["Aiguillette des Posettes"]));
    expect(view.result.current.snapshot.isSearching).toBe(true);

    await land(transport, "zones", zoned("chamonix", "Refuge approach"));

    expect(view.result.current.snapshot.isSearching).toBe(false);
    expect(view.result.current.snapshot.roundsSettled).toBe(1);
  });
});

describe("a landing only counts while its round is the live one", () => {
  test("an aborted round's answer never reaches the snapshot", async () => {
    const transport = fakeTransport();
    const view = mount({ fetch: transport.fetch, query: "cham" });
    await settle();
    const stale = transport.take("itineraries");

    view.update({ query: "chamonix" });
    await advance(SEARCH_DEBOUNCE_MS);

    expect(stale.signal.aborted).toBe(true);

    stale.settle(found("cham", ["Aiguillette des Posettes"]));
    await settle();

    // The rows of a query the user has already typed past, painted over the query on screen,
    // is the single most visible way a fan-out goes wrong.
    expect(titlesOf(view.result.current.snapshot)).toEqual([]);
    expect(sectionOf(view.result.current.snapshot, "itineraries").state).toEqual({
      kind: "loading",
    });
  });

  test("an aborted round's failure is neither drawn nor reported", async () => {
    // A round that was abandoned did not fail: the user changed their mind. Reporting it would put
    // an error line under a query that is still perfectly alive.
    const transport = fakeTransport();
    const onError = vi.fn();
    const view = mount({ fetch: transport.fetch, onError, query: "cham" });
    await settle();
    const stale = transport.take("zones");

    view.update({ query: "chamonix" });
    await advance(SEARCH_DEBOUNCE_MS);

    stale.fail(new Error("aborted"));
    await settle();

    expect(onError).not.toHaveBeenCalled();
    expect(sectionOf(view.result.current.snapshot, "zones").state).toEqual({ kind: "loading" });
  });

  test("a stale landing is refused on the controller alone, before the signal flips", async () => {
    // The tighter of the two guards, and the one a real controller hides: `signal.aborted` answers
    // first and the comparison beneath it never gets to do the refusing, so a regression in it
    // would sit there unnoticed until the two stopped agreeing.
    //
    // A documented double (a controller whose signal never flips) holds that window open for as
    // long as the assertion needs.
    class NeverAborts {
      readonly signal = { aborted: false };

      abort() {
        return undefined;
      }
    }

    vi.stubGlobal("AbortController", NeverAborts);

    const transport = fakeTransport();
    const view = mount({ fetch: transport.fetch, query: "cham" });
    await settle();
    const stale = transport.take("itineraries");

    view.update({ query: "chamonix" });
    await advance(SEARCH_DEBOUNCE_MS);

    // The double is doing its job: nothing about the signal says this round is over.
    expect(stale.signal.aborted).toBe(false);

    stale.settle(found("cham", ["Aiguillette des Posettes"]));
    await settle();

    expect(titlesOf(view.result.current.snapshot)).toEqual([]);

    // The honesty half: the live round's landing goes through, so the refusal above was about
    // the round being stale rather than about the transport being wedged.
    await land(transport, "itineraries", found("chamonix", ["Le Brévent"]));

    expect(titlesOf(view.result.current.snapshot)).toEqual(["Le Brévent"]);
  });

  test("clearing the query abandons the round in flight", async () => {
    const transport = fakeTransport();
    const view = mount({ fetch: transport.fetch, query: "chamonix" });
    await settle();
    const abandoned = transport.take("itineraries");

    view.update({ query: "" });
    await advance(SEARCH_DEBOUNCE_MS);

    expect(abandoned.signal.aborted).toBe(true);
    expect(view.result.current.snapshot).toEqual({
      fallbackActive: false,
      isSearching: false,
      query: "",
      roundsSettled: 0,
      sections: [
        { id: "itineraries", results: [], state: { kind: "settled" } },
        { id: "zones", results: [], state: { kind: "settled" } },
      ],
    });
  });

  test("unmounting abandons the round in flight", async () => {
    // The request outlives the component otherwise, and lands on a hook that is gone.
    const transport = fakeTransport();
    const view = mount({ fetch: transport.fetch, query: "chamonix" });
    await settle();
    const inFlight = transport.take("zones");

    view.unmount();

    expect(inFlight.signal.aborted).toBe(true);
  });
});

describe("the round counter separates empty from never asked", () => {
  test("a search box nobody has typed in has not found nothing", async () => {
    // The no-query snapshot is settled and holding nothing, exactly like a search that came back
    // with none, so a renderer reading the sections alone greets every visitor with "nothing found"
    // over an empty box.
    const transport = fakeTransport();
    const view = mount({ fetch: transport.fetch });

    await advance(SEARCH_DEBOUNCE_MS);

    expect(view.result.current.snapshot.sections.every(isSettledEmpty)).toBe(true);
    expect(view.result.current.snapshot.isSearching).toBe(false);
    expect(saysNothingFound(view.result.current.snapshot)).toBe(false);
  });
});

describe("a round that finds nothing in the visible area broadens", () => {
  test("no frame between the two rounds says nothing was found", async () => {
    // The whole reason the round counter exists. Between the first round settling empty and the
    // second reseeding, every section is settled and holding nothing, and a renderer reading that
    // alone paints "nothing found" and takes it back a beat later.
    const transport = fakeTransport();
    const camera = fakeViewport();
    const view = mount({
      fetch: transport.fetch,
      query: "chamonix",
      viewport: camera.viewport,
      viewportScope: true,
    });

    await land(transport, "itineraries", nothing("chamonix"));
    await land(transport, "zones", nothing("chamonix"));

    await land(transport, "itineraries", found("chamonix", ["Aiguillette des Posettes"]));
    await land(transport, "zones", nothing("chamonix"));

    expect(view.result.current.snapshot.fallbackActive).toBe(true);
    expect(titlesOf(view.result.current.snapshot)).toEqual(["Aiguillette des Posettes"]);
    expect(view.frames.filter(saysNothingFound)).toEqual([]);

    // Non-vacuously: frames that are settled, idle and holding nothing DID occur, and every
    // one of them is held back from the empty state by the round count alone.
    const looksEmpty = view.frames.filter(
      (frame) => !frame.isSearching && frame.sections.every(isSettledEmpty),
    );
    expect(looksEmpty.length).toBeGreaterThan(0);
    expect(looksEmpty.map((frame) => frame.roundsSettled)).toEqual(looksEmpty.map(() => 0));

    // The mechanism, pinned: the counter is bumped on the reseed rather than after round one, and
    // the reseed is still busy, so the frame a renderer could have painted on carries a round count
    // it can trust and a search that is visibly still running.
    const reseed = view.frames.find((frame) => frame.fallbackActive);
    expect(reseed?.roundsSettled).toBe(1);
    expect(reseed?.isSearching).toBe(true);
    expect(reseed?.sections.every((section) => section.state.kind === "loading")).toBe(true);
  });

  test("a search that really finds nothing anywhere does end up saying so", async () => {
    // The other half of the rule above, and what stops it from being satisfied by never
    // reporting an empty search at all.
    const transport = fakeTransport();
    const camera = fakeViewport();
    const view = mount({
      fetch: transport.fetch,
      query: "chamonix",
      viewport: camera.viewport,
      viewportScope: true,
    });

    for (const target of ["itineraries", "zones", "itineraries", "zones"] as const) {
      await land(transport, target, nothing("chamonix"));
    }

    expect(saysNothingFound(view.result.current.snapshot)).toBe(true);
    expect(view.result.current.snapshot.roundsSettled).toBe(2);
  });

  test("the broaden drops the area and happens exactly once", async () => {
    const transport = fakeTransport();
    const camera = fakeViewport();
    mount({
      fetch: transport.fetch,
      query: "chamonix",
      viewport: camera.viewport,
      viewportScope: true,
    });

    for (const target of ["itineraries", "zones", "itineraries", "zones"] as const) {
      await land(transport, target, nothing("chamonix"));
    }

    // Two rounds of two branches, and no third: a fallback that could fall back again would
    // loop on a query that matches nothing at all.
    expect(transport.calls).toHaveLength(4);
    expect(transport.calls.map((call) => call.request.bbox !== undefined)).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });

  test("a branch that failed is not a branch that found nothing", async () => {
    // Broadening on a failure hides the failure: the user sees results from somewhere else
    // and no reason why the place they asked about is missing.
    const transport = fakeTransport();
    const camera = fakeViewport();
    const view = mount({
      fetch: transport.fetch,
      query: "chamonix",
      viewport: camera.viewport,
      viewportScope: true,
    });
    await settle();

    transport.take("itineraries").fail(new Error("itineraries are down"));
    await settle();
    await land(transport, "zones", nothing("chamonix"));

    expect(transport.calls).toHaveLength(2);
    expect(view.result.current.snapshot.fallbackActive).toBe(false);
  });

  test("an unscoped round never broadens, because it never narrowed", async () => {
    const transport = fakeTransport();
    const camera = fakeViewport();
    const view = mount({
      fetch: transport.fetch,
      query: "chamonix",
      viewport: camera.viewport,
      viewportScope: false,
    });

    await land(transport, "itineraries", nothing("chamonix"));
    await land(transport, "zones", nothing("chamonix"));

    expect(transport.calls).toHaveLength(2);
    expect(view.result.current.snapshot.fallbackActive).toBe(false);
  });

  test("an area-scoped round frames the camera and still biases on its centre", async () => {
    const transport = fakeTransport();
    const camera = fakeViewport();
    mount({
      fetch: transport.fetch,
      query: "chamonix",
      viewport: camera.viewport,
      viewportScope: true,
    });
    await settle();

    expect(transport.calls[0]?.request.bbox).toEqual([
      ...viewportBoundsFrom(fixtureCamera.center, 12),
    ]);
    expect(transport.calls[0]?.request.focus).toEqual([...fixtureCamera.center]);
  });

  test("an unscoped round still biases on the centre, having dropped only the area", async () => {
    // Ranking follows the camera whether or not the results are restricted to it, so a search
    // for a name that exists in four countries leads with the one being looked at.
    const transport = fakeTransport();
    const camera = fakeViewport();
    mount({
      fetch: transport.fetch,
      query: "chamonix",
      viewport: camera.viewport,
      viewportScope: false,
    });
    await settle();

    expect(transport.calls[0]?.request.bbox).toBeUndefined();
    expect(transport.calls[0]?.request.focus).toEqual([...fixtureCamera.center]);
  });
});

describe("the live area refresh", () => {
  test("a pan swaps the rows in place, with no section ever going loading", async () => {
    // A skeleton under the pointer during a pan is the list disappearing from under a hand
    // that is already moving toward a row.
    const transport = fakeTransport();
    const camera = fakeViewport();
    const view = mount({
      fetch: transport.fetch,
      query: "chamonix",
      viewport: camera.viewport,
      viewportScope: true,
    });

    await land(transport, "itineraries", found("chamonix", ["Aiguillette des Posettes"]));
    await land(transport, "zones", nothing("chamonix"));

    const settledFrames = view.frames.length;

    camera.move();
    await advance(SEARCH_VIEWPORT_REFRESH_MS);

    expect(transport.open).toHaveLength(2);
    expect(titlesOf(view.result.current.snapshot)).toEqual(["Aiguillette des Posettes"]);
    expect(view.result.current.snapshot.isSearching).toBe(true);

    await land(transport, "itineraries", found("chamonix", ["Le Brévent"]));
    await land(transport, "zones", nothing("chamonix"));

    expect(titlesOf(view.result.current.snapshot)).toEqual(["Le Brévent"]);
    // Not one frame of the refresh drew a skeleton, which is why the busy flag has to be held
    // separately: it cannot be derived from sections that never go loading.
    const refreshFrames = view.frames.slice(settledFrames);
    expect(refreshFrames.length).toBeGreaterThan(0);
    expect(
      refreshFrames.filter((frame) =>
        frame.sections.some((section) => section.state.kind === "loading"),
      ),
    ).toEqual([]);
  });

  test("a pan collapses into one round however many frames it took", async () => {
    // The camera stream is per-frame, so without the settle pause a single drag would fan out
    // once per intermediate position.
    const transport = fakeTransport();
    const camera = fakeViewport();
    mount({
      fetch: transport.fetch,
      query: "chamonix",
      viewport: camera.viewport,
      viewportScope: true,
    });

    await land(transport, "itineraries", found("chamonix", ["Aiguillette des Posettes"]));
    await land(transport, "zones", nothing("chamonix"));

    for (let frame = 0; frame < 5; frame += 1) {
      camera.move();
      await advance(SEARCH_VIEWPORT_REFRESH_MS - 50);
    }

    await advance(SEARCH_VIEWPORT_REFRESH_MS);

    expect(transport.calls).toHaveLength(4);
  });

  test("a pan never broadens, however empty the new view is", async () => {
    // A user panning is looking somewhere on purpose. Yanking the list out to matches
    // somewhere else takes that away from them, and there is no gesture to get it back.
    const transport = fakeTransport();
    const camera = fakeViewport();
    const view = mount({
      fetch: transport.fetch,
      query: "chamonix",
      viewport: camera.viewport,
      viewportScope: true,
    });

    await land(transport, "itineraries", found("chamonix", ["Aiguillette des Posettes"]));
    await land(transport, "zones", nothing("chamonix"));

    camera.move();
    await advance(SEARCH_VIEWPORT_REFRESH_MS);
    await land(transport, "itineraries", nothing("chamonix"));
    await land(transport, "zones", nothing("chamonix"));

    expect(transport.calls).toHaveLength(4);
    expect(view.result.current.snapshot.fallbackActive).toBe(false);
    expect(titlesOf(view.result.current.snapshot)).toEqual([]);
  });

  test("no camera listener exists while the results are not being looked at", () => {
    // A closed search carries no subscription at all, rather than a subscription whose handler
    // returns early, so a map being panned by anything else costs nothing.
    const transport = fakeTransport();
    const camera = fakeViewport();
    const view = mount({
      fetch: transport.fetch,
      open: false,
      query: "chamonix",
      viewport: camera.viewport,
      viewportScope: true,
    });

    expect(camera.listenerCount).toBe(0);

    view.update({ open: true });

    expect(camera.listenerCount).toBe(1);
  });

  test("no camera listener exists while the search is not scoped to the view", () => {
    const transport = fakeTransport();
    const camera = fakeViewport();
    const view = mount({
      fetch: transport.fetch,
      query: "chamonix",
      viewport: camera.viewport,
      viewportScope: false,
    });

    expect(camera.listenerCount).toBe(0);

    view.update({ viewportScope: true });

    expect(camera.listenerCount).toBe(1);
  });

  test("a pan while the results are closed refreshes nothing", async () => {
    const transport = fakeTransport();
    const camera = fakeViewport();
    mount({
      fetch: transport.fetch,
      open: false,
      query: "chamonix",
      viewport: camera.viewport,
      viewportScope: true,
    });

    await land(transport, "itineraries", found("chamonix", ["Aiguillette des Posettes"]));
    await land(transport, "zones", nothing("chamonix"));

    camera.move();
    await advance(SEARCH_VIEWPORT_REFRESH_MS);

    expect(transport.calls).toHaveLength(2);
  });
});

describe("a branch that fails says so on its own", () => {
  test("a thrown request errors its section and leaves the others alone", async () => {
    // The branches degrade independently, so an outage in one is a line under one heading
    // rather than an empty list.
    const transport = fakeTransport();
    const view = mount({ fetch: transport.fetch, query: "chamonix" });
    await settle();

    transport.take("zones").fail(new Error("zones are down"));
    await settle();
    await land(transport, "itineraries", found("chamonix", ["Aiguillette des Posettes"]));

    expect(sectionOf(view.result.current.snapshot, "zones").state).toEqual({
      kind: "error",
      message: "zones are down",
    });
    expect(titlesOf(view.result.current.snapshot)).toEqual(["Aiguillette des Posettes"]);
  });

  test("a failure that is not an Error still reads as something", async () => {
    const transport = fakeTransport();
    const view = mount({ fetch: transport.fetch, query: "chamonix" });
    await settle();

    transport.take("zones").fail("a string nobody expected");
    await settle();

    expect(sectionOf(view.result.current.snapshot, "zones").state).toEqual({
      kind: "error",
      message: "unexpected error",
    });
  });

  test("an error the API reported wins over the data that came with it", async () => {
    // A degraded answer carries both, and drawing the partial rows would tell the user the
    // branch worked and simply found less than it did.
    const transport = fakeTransport();
    const view = mount({ fetch: transport.fetch, query: "chamonix" });

    await land(transport, "itineraries", degraded("chamonix", "the itineraries service is down"));

    // The section holds the code the API reported beside its sentence.
    expect(sectionOf(view.result.current.snapshot, "itineraries")).toEqual({
      id: "itineraries",
      results: [],
      state: { code: "BAD_GATEWAY", kind: "error", message: "the itineraries service is down" },
    });
  });

  test("onError is handed the thrown value, once per branch that threw", async () => {
    // So an application can report a search outage through whatever it already reports
    // outages with, rather than reading it back off a section.
    const transport = fakeTransport();
    const onError = vi.fn();
    const failure = new Error("zones are down");
    mount({ fetch: transport.fetch, onError, query: "chamonix" });
    await settle();

    transport.take("zones").fail(failure);
    await settle();

    expect(onError).toHaveBeenCalledExactlyOnceWith(failure);
  });

  test("a thrown value that is no Error reaches onError as one, with the value as its cause", async () => {
    // One handler fits every element's `onError`, so the narrowing is done here and once: a
    // transport of the host's own may reject with anything.
    const transport = fakeTransport();
    const onError = vi.fn<(error: Error) => void>();
    mount({ fetch: transport.fetch, onError, query: "chamonix" });
    await settle();

    transport.take("zones").fail("a string nobody expected");
    await settle();

    expect(onError).toHaveBeenCalledOnce();
    const reported = onError.mock.calls[0]?.[0];
    // The family's one wrap, so a handler tells a value of the host's own from an error thrown.
    expect(reported).toBeInstanceOf(MountayaElementsRejectionError);
    expect(reported?.cause).toBe("a string nobody expected");
    expect(reported?.message).toMatch(/search/i);
  });

  test("an Error of another realm reaches onError as it was thrown", async () => {
    // An error made in a frame or a worker is no instance of this realm's `Error`, and the
    // engine hands it over as the Error it is.
    const foreign: unknown = runInNewContext("new Error('the frame said no')");
    const transport = fakeTransport();
    const onError = vi.fn<(error: Error) => void>();
    mount({ fetch: transport.fetch, onError, query: "chamonix" });
    await settle();

    transport.take("zones").fail(foreign);
    await settle();

    expect(foreign instanceof Error).toBe(false);
    expect(onError).toHaveBeenCalledExactlyOnceWith(foreign);
  });

  test("the handler is typed for an Error, as every element's is", () => {
    held<Same<Parameters<NonNullable<UseSearchOptions["onError"]>>[0], Error>>(true);
  });

  test("retry re-runs the current query from the top", async () => {
    const transport = fakeTransport();
    const view = mount({ fetch: transport.fetch, query: "chamonix" });
    await settle();

    transport.take("zones").fail(new Error("zones are down"));
    await settle();
    await land(transport, "itineraries", found("chamonix", ["Aiguillette des Posettes"]));

    act(() => view.result.current.retry());
    await settle();

    // From the top rather than in place: a retry is a fresh round by intent, so the section
    // that worked goes back to its skeleton with the one that did not.
    expect(view.result.current.snapshot.sections.map((section) => section.state)).toEqual([
      { kind: "loading" },
      { kind: "loading" },
    ]);
    expect(transport.calls.slice(2).map((call) => call.request.query)).toEqual([
      "chamonix",
      "chamonix",
    ]);
  });
});

describe("the seams are read rather than depended on", () => {
  test("a re-render with a fresh inline fetch and error handler re-runs nothing", async () => {
    // An inline `fetch` and an inline `onError` are the common case on both, so depending on
    // either would re-run a round on every render of the surface holding the search, which is
    // a request per keypress somewhere else on the page.
    const transport = fakeTransport();
    const view = mount({ fetch: transport.fetch, query: "chamonix" });

    await land(transport, "itineraries", found("chamonix", ["Aiguillette des Posettes"]));
    await land(transport, "zones", nothing("chamonix"));

    view.update({
      fetch: (input, options) => transport.fetch(input, options),
      onError: () => undefined,
      targets: ["itineraries", "zones"],
    });
    await advance(SEARCH_DEBOUNCE_MS + SEARCH_VIEWPORT_REFRESH_MS);

    expect(transport.calls).toHaveLength(2);
    expect(titlesOf(view.result.current.snapshot)).toEqual(["Aiguillette des Posettes"]);
  });

  test("a genuinely different branch list does re-run", async () => {
    // The honesty half of the rule above: the list is compared by what it names, so a change
    // that matters is not swallowed along with the identity changes that do not.
    const transport = fakeTransport();
    const view = mount({ fetch: transport.fetch, query: "chamonix" });
    await settle();

    view.update({ targets: ["zones"] });
    await settle();

    expect(transport.calls.slice(2).map((call) => call.target)).toEqual(["zones"]);
    expect(view.result.current.snapshot.sections.map((section) => section.id)).toEqual(["zones"]);
  });

  test("the language and the cap ride to every branch, and a change re-runs the round", async () => {
    const transport = fakeTransport();
    const view = mount({ fetch: transport.fetch, language: "FR", limit: 5, query: "chamonix" });
    await settle();

    expect(transport.calls.map((call) => call.request.language)).toEqual(["FR", "FR"]);
    expect(transport.calls.map((call) => call.request.limit)).toEqual([5, 5]);

    view.update({ language: "FR", limit: 12, query: "chamonix" });
    await settle();

    expect(transport.calls.slice(2).map((call) => call.request.limit)).toEqual([12, 12]);
  });
});

describe("a row is worded for the reader the hook is told of", () => {
  const imperialFrench: SearchWording = {
    resolveLabel: hutInFrench,
    units: { ...defaultUnits, length: "imperial" },
  };

  test("the wording reaches the round the hook mounts with", async () => {
    const transport = fakeTransport();
    const view = mount({
      fetch: transport.fetch,
      query: "refuge",
      targets: ["pois"],
      wording: imperialFrench,
    });

    await land(transport, "pois", hut("refuge", 4200));

    expect(sectionOf(view.result.current.snapshot, "pois").results).toMatchObject([
      { secondary: { kind: "text", text: "2.6 mi" }, title: "Refuge" },
    ]);
  });

  test("with none, a row reads as the wire states it", async () => {
    const transport = fakeTransport();
    const view = mount({ fetch: transport.fetch, query: "refuge", targets: ["pois"] });

    await land(transport, "pois", hut("refuge", 4200));

    expect(sectionOf(view.result.current.snapshot, "pois").results).toMatchObject([
      { secondary: { kind: "text", text: "4.2 km" }, title: "Hut" },
    ]);
  });

  test("a wording handed over on a later render words the rows of the round it asks", async () => {
    const transport = fakeTransport();
    const view = mount({ fetch: transport.fetch, query: "refuge", targets: ["pois"] });
    await land(transport, "pois", hut("refuge", 4200));

    view.update({ wording: imperialFrench });
    await settle();
    await land(transport, "pois", hut("refuge", 4200));

    expect(sectionOf(view.result.current.snapshot, "pois").results).toMatchObject([
      { secondary: { kind: "text", text: "2.6 mi" }, title: "Refuge" },
    ]);
  });

  test("a reader who changes units reads the fresh round's skeleton from that render, never the old figures", async () => {
    // A row holds its second line as text, so the figures on screen are in the units their round
    // was asked in. The engine hears of the change a commit later, and until then its snapshot
    // still states kilometers.
    const transport = fakeTransport();
    const view = mount({
      fetch: transport.fetch,
      query: "refuge",
      targets: ["pois"],
      wording: { units: defaultUnits },
    });
    await land(transport, "pois", hut("refuge", 4200));

    const before = view.frames.length;
    view.update({ wording: { units: { ...defaultUnits, length: "imperial" } } });

    expect(view.frames[before]?.isSearching).toBe(true);
    expect(view.frames.slice(before).filter((frame) => titlesOf(frame).length > 0)).toEqual([]);
    await settle();
    expect(transport.calls).toHaveLength(2);
  });

  test("a fresh wording object for the same reader asks nothing again", async () => {
    // A call site writes the object inline, so its identity changes on every render.
    const transport = fakeTransport();
    const view = mount({
      fetch: transport.fetch,
      query: "refuge",
      targets: ["pois"],
      wording: { resolveLabel: hutInFrench, units: defaultUnits },
    });
    await land(transport, "pois", hut("refuge", 4200));

    view.update({
      wording: { resolveLabel: (label) => hutInFrench(label), units: { ...defaultUnits } },
    });
    await advance(SEARCH_DEBOUNCE_MS + SEARCH_VIEWPORT_REFRESH_MS);

    expect(transport.calls).toHaveLength(1);
    expect(titlesOf(view.result.current.snapshot)).toEqual(["Refuge"]);
  });
});

describe("the render that carries a changed question answers it", () => {
  test.each<[string, Partial<UseSearchOptions>]>([
    ["view scope", { viewportScope: true }],
    ["language", { language: "FR" }],
    ["cap", { limit: 5 }],
    ["branch list", { targets: ["zones", "itineraries"] }],
  ])(
    "a changed %s reads as the fresh round's skeleton from its first render, never the previous rows",
    async (_label, change) => {
      // The engine hears of a change in an effect, a commit after the render that carries it, and
      // until then its snapshot is the previous question's answer. Those rows, drawn under a
      // question they do not answer, are the frame this binding keeps off the screen.
      const transport = fakeTransport();
      const view = mount({ fetch: transport.fetch, query: "chamonix" });

      await land(transport, "itineraries", found("chamonix", ["Aiguillette des Posettes"]));
      await land(transport, "zones", nothing("chamonix"));
      expect(titlesOf(view.result.current.snapshot)).toEqual(["Aiguillette des Posettes"]);

      const before = view.frames.length;
      view.update(change);

      const carried = view.frames[before];
      expect(carried?.isSearching).toBe(true);
      expect(carried?.roundsSettled).toBe(0);
      expect(carried?.sections.map((section) => section.id)).toEqual(change.targets ?? TARGETS);
      expect(carried?.sections.every((section) => section.state.kind === "loading")).toBe(true);
      expect(view.frames.slice(before).filter((frame) => titlesOf(frame).length > 0)).toEqual([]);
    },
  );

  test("a transport taken away reads as settled and empty from the render that carries it", async () => {
    // With no transport there is nothing to ask, so the question has one answer before the engine
    // hears of it: every section settled with nothing, and no round counted.
    const transport = fakeTransport();
    const view = mount({ fetch: transport.fetch, query: "chamonix" });

    await land(transport, "itineraries", found("chamonix", ["Aiguillette des Posettes"]));
    await land(transport, "zones", nothing("chamonix"));

    const before = view.frames.length;
    view.update({ fetch: undefined });

    const after = view.frames.slice(before);
    expect(after.length).toBeGreaterThan(0);
    for (const frame of after) {
      expect(frame.isSearching).toBe(false);
      expect(frame.roundsSettled).toBe(0);
      expect(frame.sections.every(isSettledEmpty)).toBe(true);
    }
  });

  test("a changed option inside a typing pause reads as the typed query's round, and never takes it back", async () => {
    // The engine hears the scope change with nothing settled and asks nothing until the pause
    // ends. Its snapshot names that blank query, not the one in the box, so every render inside
    // the pause draws the round the typed query is owed, and the round then starts under it.
    const transport = fakeTransport();
    const view = mount({ fetch: transport.fetch });

    view.update({ query: "c" });
    const before = view.frames.length;
    view.update({ query: "c", viewportScope: true });
    view.update({ query: "c", viewportScope: true });

    const paused = view.frames.slice(before);
    expect(paused).toHaveLength(2);
    for (const frame of paused) {
      expect(frame.query).toBe("c");
      expect(frame.isSearching).toBe(true);
      expect(frame.roundsSettled).toBe(0);
      expect(frame.sections.every((section) => section.state.kind === "loading")).toBe(true);
    }
    expect(transport.calls).toEqual([]);

    await advance(SEARCH_DEBOUNCE_MS);

    expect(view.result.current.snapshot.isSearching).toBe(true);
    expect(view.result.current.snapshot.query).toBe("c");
    expect(transport.calls.map((call) => call.request.query)).toEqual(["c", "c"]);
  });

  test("a changed option with the box emptied inside a typing pause reads as nothing asked", async () => {
    // The mirror case: the engine still holds the settled query and asks it again under the
    // changed option at once, and its rows name that query. The box is empty, so every render
    // draws the nothing asked a blank query is owed, before the pause ends and after it.
    const transport = fakeTransport();
    const view = mount({ fetch: transport.fetch, query: "chamonix" });

    await land(transport, "itineraries", found("chamonix", ["Aiguillette des Posettes"]));
    await land(transport, "zones", nothing("chamonix"));

    view.update({ query: "" });
    const before = view.frames.length;
    view.update({ limit: 5, query: "" });

    const paused = view.frames.slice(before);
    expect(paused.length).toBeGreaterThan(0);
    for (const frame of paused) {
      expect(frame.query).toBe("");
      expect(frame.isSearching).toBe(false);
      expect(frame.roundsSettled).toBe(0);
      expect(frame.sections.every(isSettledEmpty)).toBe(true);
    }
    await settle();
    expect(transport.calls.slice(2).map(({ request }) => [request.query, request.limit])).toEqual([
      ["chamonix", 5],
      ["chamonix", 5],
    ]);

    await advance(SEARCH_DEBOUNCE_MS);

    expect(view.result.current.snapshot.isSearching).toBe(false);
    expect(view.result.current.snapshot.query).toBe("");
    expect(view.result.current.snapshot.sections.every(isSettledEmpty)).toBe(true);
  });
});

describe("the render that carries a changed query answers it", () => {
  test("a keystroke reads as the typed query's round, never the settled query's rows", async () => {
    // The engine answers the query its typing pause last settled, so until the pause ends its rows
    // are the previous query's. Drawn under the text now in the box they answer a question nobody
    // is asking; the binding reads the query the snapshot names and draws the typed query's round.
    const transport = fakeTransport();
    const view = mount({ fetch: transport.fetch, query: "chamonix" });

    await land(transport, "itineraries", found("chamonix", ["Aiguillette des Posettes"]));
    await land(transport, "zones", nothing("chamonix"));
    expect(titlesOf(view.result.current.snapshot)).toEqual(["Aiguillette des Posettes"]);

    const before = view.frames.length;
    view.update({ query: "zermatt" });
    view.update({ query: "zermatt" });
    await advance(SEARCH_DEBOUNCE_MS - 1);

    const paused = view.frames.slice(before);
    expect(paused.length).toBeGreaterThan(1);
    for (const frame of paused) {
      expect(frame.query).toBe("zermatt");
      expect(frame.isSearching).toBe(true);
      expect(frame.roundsSettled).toBe(0);
      expect(titlesOf(frame)).toEqual([]);
    }

    await advance(1);

    expect(transport.calls.slice(2).map((call) => call.request.query)).toEqual([
      "zermatt",
      "zermatt",
    ]);
    expect(view.result.current.snapshot.query).toBe("zermatt");
  });

  test("a round still in flight when the query changes is never drawn under the new query", async () => {
    // The previous round is aborted only when the next one starts, so its answer can land inside
    // the pause. The engine files it under the query it asked, and the binding draws none of it.
    const transport = fakeTransport();
    const view = mount({ fetch: transport.fetch, query: "chamonix" });

    view.update({ query: "zermatt" });
    const before = view.frames.length;
    await land(transport, "itineraries", found("chamonix", ["Aiguillette des Posettes"]));

    expect(view.frames.slice(before).filter((frame) => titlesOf(frame).length > 0)).toEqual([]);
    expect(view.result.current.snapshot.isSearching).toBe(true);
    expect(view.result.current.snapshot.query).toBe("zermatt");
  });

  test("a transport arriving inside a typing pause reads as the typed query's round on every render", async () => {
    // The engine had no transport, so it asks nothing for the query it settled, a blank one here,
    // until the pause ends. The render that brings the transport and every render after it inside
    // the pause draw the round the typed query is owed; none of them takes it back.
    const transport = fakeTransport();
    const view = mount({});

    view.update({ query: "c" });
    const before = view.frames.length;
    view.update({ fetch: transport.fetch, query: "c" });
    view.update({ fetch: transport.fetch, query: "c" });
    await settle();

    const paused = view.frames.slice(before);
    expect(paused.length).toBeGreaterThan(1);
    for (const frame of paused) {
      expect(frame.isSearching).toBe(true);
      expect(frame.sections.every((section) => section.state.kind === "loading")).toBe(true);
    }
    expect(transport.calls).toEqual([]);

    await advance(SEARCH_DEBOUNCE_MS);

    expect(transport.calls.map((call) => call.request.query)).toEqual(["c", "c"]);
    expect(view.result.current.snapshot.query).toBe("c");
  });

  test("a typing pause reads as one snapshot however many renders it takes", async () => {
    // A consumer keyed on the snapshot, an effect or a memo over its sections, re-runs whenever
    // its identity changes. The engine publishes by reference and only on a change, and the
    // stand-in for the typed query holds its identity the same way through the pause, with the
    // branch list passed inline as a call site writes it.
    const transport = fakeTransport();
    const view = mount({ fetch: transport.fetch, query: "chamonix" });

    await land(transport, "itineraries", found("chamonix", ["Aiguillette des Posettes"]));
    await land(transport, "zones", nothing("chamonix"));

    const before = view.frames.length;
    view.update({ query: "zermatt", targets: [...TARGETS] });
    view.update({ query: "zermatt", targets: [...TARGETS] });
    await advance(SEARCH_DEBOUNCE_MS - 1);
    view.update({ query: "zermatt", targets: [...TARGETS] });

    const paused = view.frames.slice(before);
    expect(paused.length).toBeGreaterThan(2);
    expect(new Set(paused).size).toBe(1);
    expect(paused[0]?.query).toBe("zermatt");
    expect(paused[0]?.isSearching).toBe(true);
  });
});

describe("with no transport the hook is inert", () => {
  test("every section stays settled and empty, and no round is ever counted", async () => {
    const onError = vi.fn();
    const view = mount({ onError, query: "chamonix" });

    await advance(SEARCH_DEBOUNCE_MS + SEARCH_VIEWPORT_REFRESH_MS);

    expect(view.result.current.snapshot).toEqual({
      fallbackActive: false,
      isSearching: false,
      query: "chamonix",
      roundsSettled: 0,
      sections: [
        { id: "itineraries", results: [], state: { kind: "settled" } },
        { id: "zones", results: [], state: { kind: "settled" } },
      ],
    });
    expect(onError).not.toHaveBeenCalled();
  });

  test("a keystroke reads as one settled snapshot through its typing pause", async () => {
    // Nothing is asked, so the typed query is answered with nothing from the render that carries
    // it, and that answer keeps its identity for as long as the pause lasts.
    const view = mount({ query: "chamonix" });

    await advance(SEARCH_DEBOUNCE_MS);

    const before = view.frames.length;
    view.update({ query: "zermatt", targets: [...TARGETS] });
    view.update({ query: "zermatt", targets: [...TARGETS] });

    const paused = view.frames.slice(before);
    expect(paused.length).toBeGreaterThan(1);
    expect(new Set(paused).size).toBe(1);
    expect(paused[0]?.query).toBe("zermatt");
    expect(paused[0]?.sections.every(isSettledEmpty)).toBe(true);
  });

  test("a camera without a transport attaches no listener, so panning cannot re-render", async () => {
    // The listener is cheap to attach and expensive to leave attached. The round it wakes returns
    // at the transport check having built a fresh empty snapshot, and a fresh object is a new frame
    // however equal it looks, so a map panning beside a search box that cannot answer re-renders it
    // once per settled pan, for as long as the two share a screen.
    const camera = fakeViewport();
    const view = mount({ query: "chamonix", viewport: camera.viewport, viewportScope: true });

    await advance(SEARCH_DEBOUNCE_MS);

    expect(camera.listenerCount).toBe(0);

    const settledFrames = view.frames.length;
    camera.move();
    await advance(SEARCH_VIEWPORT_REFRESH_MS);

    expect(view.frames).toHaveLength(settledFrames);
  });

  test("a transport arriving later starts the round the query already asked for", async () => {
    // Which is the mounting order every application has: the map resolves after the tree
    // renders, so a search box that only ran on a query CHANGE would sit dead until retyped.
    const transport = fakeTransport();
    const view = mount({ query: "chamonix" });

    expect(transport.calls).toEqual([]);

    const before = view.frames.length;
    view.update({ fetch: transport.fetch });
    await settle();

    // The engine held no transport and settled the query long ago, so the render that carries the
    // transport draws the round it then starts for that query.
    expect(view.frames[before]?.isSearching).toBe(true);
    expect(view.frames[before]?.sections.every((section) => section.state.kind === "loading")).toBe(
      true,
    );
    expect(transport.calls.map((call) => call.request.query)).toEqual(["chamonix", "chamonix"]);
  });
});
