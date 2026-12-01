import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";

import type { SearchInput, SearchResult } from "../../compose/rules/types.js";
import {
  MountayaElementsError,
  MountayaElementsRejectionError,
} from "../../errors/rules/errors.js";
import { defaultUnits } from "../../profile/rules/units.js";
import * as searchEntry from "../index.js";
import {
  SECTION_ORDER,
  type SearchSnapshot,
  type SearchTargetName,
  type SearchWording,
} from "../rules/types.js";
import {
  SEARCH_DEBOUNCE_MS,
  SEARCH_TARGETS,
  SEARCH_VIEWPORT_REFRESH_MS,
  type SearchConfig,
  SearchEngine,
  type SearchEngineOptions,
  type SearchFetch,
  type SearchViewport,
} from "./search.js";

/**
 * What the MACHINE does: one controller, no framework, driven by hand.
 *
 * The binding's suite in `@mountaya/elements-react` drives `renderHook` and answers a different
 * question, about the frames a binding hands React. These tests answer whether the search is
 * right at all, and they need no renderer, no DOM and no React to do it: the next SDK binds this
 * object rather than rediscovering its rules by reading a hook.
 */

const TARGETS: readonly SearchTargetName[] = ["itineraries", "zones"];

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

/** An answer carrying zones, one per name, each described. */
const zoned = (query: string, names: readonly string[]): SearchResult => ({
  ...nothing(query),
  zones: {
    count: names.length,
    zones: names.map((name, index) => ({
      description: `About ${name}`,
      id: `zone-${index}`,
      isPrivate: true,
      level: "WARNING" as const,
      matchedField: "NAME" as const,
      mode: "POLYGON" as const,
      name,
      organizationId: null,
      score: 1,
    })),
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

/** An answer the API degraded: one branch reported its own failure beside the rest. */
const degraded = (query: string, message: string): SearchResult => ({
  ...found(query, ["Aiguillette des Posettes"]),
  errors: [{ code: "BAD_GATEWAY", message, target: "ITINERARIES" }],
});

/** Which branch a request asks for. Exactly one flag is ever enabled. */
const targetOf = (request: SearchInput): SearchTargetName => {
  const named = SEARCH_TARGETS.find((name) => request.targets[name] === true);

  if (named === undefined) {
    throw new Error("a request named no target");
  }

  return named;
};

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
 * Deferred rather than resolved on the spot: most of what this controller decides is WHICH landings
 * count, and a transport that answers before the assertion can set the stage cannot express a stale
 * one at all.
 */
const fakeTransport = () => {
  const calls: Call[] = [];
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

type Transport = ReturnType<typeof fakeTransport>;

/** A camera the tests move by hand, standing in for the map's own. */
const fakeViewport = (read: () => typeof fixtureCamera | null = () => fixtureCamera) => {
  const listeners = new Set<() => void>();

  const viewport: SearchViewport = {
    read,
    subscribe: (listener) => {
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

/**
 * Builds a controller and records every snapshot it ever published.
 *
 * Subscribing is part of building it, because subscribing is what starts the work: see the
 * lifecycle block at the bottom of this file.
 */
const build = (options: Partial<SearchEngineOptions> = {}) => {
  const frames: SearchSnapshot[] = [];
  const controller = new SearchEngine({
    targets: TARGETS,
    ...options,
  });
  const unsubscribe = controller.subscribe(() => frames.push(controller.getSnapshot()));

  return { controller, frames, unsubscribe };
};

/**
 * Lets the promises a command or a landing sets off run to completion: the requests of a round
 * leave once the task that started it has run, and a landing writes its section.
 */
const settle = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0);
};

/** Lands the oldest open call of one branch, once the requests still to leave have left. */
const land = async (
  transport: Transport,
  target: SearchTargetName,
  answer: SearchResult,
): Promise<void> => {
  await settle();
  transport.take(target).settle(answer);
  await settle();
};

const titlesOf = (snapshot: SearchSnapshot): string[] =>
  snapshot.sections.flatMap((section) => section.results.map((result) => result.title));

const stateOf = (snapshot: SearchSnapshot, id: SearchTargetName): string => {
  const section = snapshot.sections.find((entry) => entry.id === id);

  if (section === undefined) {
    throw new Error(`no ${id} section`);
  }

  return section.state.kind;
};

/**
 * The frame a renderer paints "nothing found" on, spelled exactly as a consumer spells it, so the
 * tests below hold the contract the round counter exists for rather than the field implementing it.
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
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("every branch the contract carries is asked for", () => {
  test("SEARCH_TARGETS names them all", () => {
    // A branch added to the contract and not to this list would render a section that is always
    // empty. The record is exhaustive over the union, so the union is what fails the build, and
    // the comparison is what catches the list drifting from it.
    const everyTarget: Record<SearchTargetName, true> = {
      collections: true,
      itineraries: true,
      places: true,
      pois: true,
      ways: true,
      zones: true,
    };

    expect([...SEARCH_TARGETS].sort()).toEqual(Object.keys(everyTarget).sort());
  });

  test("the branches are asked in the order the sections render in, by one declaration", () => {
    // Two lists of the same names agree until one of them is reordered, and each passes its own
    // sorted comparison with the contract after that. One array under both names cannot differ.
    expect(SEARCH_TARGETS).toBe(SECTION_ORDER);
  });

  test("one request per branch, each asking for exactly one", async () => {
    const transport = fakeTransport();
    build({ fetch: transport.fetch, query: "chamonix", targets: SEARCH_TARGETS });
    await settle();

    expect(transport.calls.map((call) => call.target)).toEqual([...SEARCH_TARGETS]);

    for (const call of transport.calls) {
      const enabled = SEARCH_TARGETS.filter((name) => call.request.targets[name] === true);
      expect(enabled).toEqual([call.target]);
    }
  });

  test("a branch listed twice is asked once, in the place it is first listed", async () => {
    // A branch is one request and one section: asked twice, it would pay for its answer twice and
    // render two sections under one id.
    const transport = fakeTransport();
    const { controller } = build({
      fetch: transport.fetch,
      query: "mont",
      targets: ["zones", "itineraries", "zones"],
    });
    await settle();

    expect(transport.calls.map((call) => call.target)).toEqual(["zones", "itineraries"]);
    expect(controller.getSnapshot().sections.map((section) => section.id)).toEqual([
      "zones",
      "itineraries",
    ]);

    // The round asks the list without its repeat, so the list restated without it asks nothing.
    controller.configure({ fetch: transport.fetch, targets: ["zones", "itineraries"] });
    await settle();

    expect(transport.calls).toHaveLength(2);
  });
});

describe("the typing pause", () => {
  test("a round fires once the typing stops, not once per keystroke", async () => {
    const transport = fakeTransport();
    const { controller } = build({ fetch: transport.fetch });

    for (const query of ["c", "ch", "cha"]) {
      controller.setQuery(query);
      await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS - 50);
    }

    expect(transport.calls).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);

    expect(transport.calls.map((call) => call.request.query)).toEqual(["cha", "cha"]);
  });

  test("the query a controller is constructed with is owed no pause", async () => {
    // Text restored from a store or a URL was typed before this controller existed. Charging it the
    // pause again shows a skeleton for typing that finished minutes ago. The settle moves no time.
    const transport = fakeTransport();
    build({ fetch: transport.fetch, query: "chamonix" });
    await settle();

    expect(transport.calls).toHaveLength(2);
  });

  test("a query that differs only by the white space around it starts no round", async () => {
    // A round asks the trimmed query and a snapshot names it, so a trailing space typed after the
    // rows landed is the same question: asking it again reseeds the skeleton over the answer and
    // pays a fan-out for it.
    const transport = fakeTransport();
    const { controller, frames } = build({ fetch: transport.fetch, query: "chamonix" });
    await land(transport, "itineraries", found("chamonix", ["Lac Blanc"]));
    await land(transport, "zones", nothing("chamonix"));
    const settled = controller.getSnapshot();
    const published = frames.length;

    for (const query of ["chamonix ", " chamonix", "  chamonix  "]) {
      controller.setQuery(query);
      await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    }

    expect(transport.calls).toHaveLength(2);
    expect(frames).toHaveLength(published);
    expect(controller.getSnapshot()).toBe(settled);

    // The control: one more letter is another question.
    controller.setQuery("  chamonix m");
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);

    expect(transport.calls.slice(2).map((call) => call.request.query)).toEqual([
      "chamonix m",
      "chamonix m",
    ]);
  });

  test("a blank query asks nothing and settles every section empty", async () => {
    const transport = fakeTransport();
    const { controller } = build({ fetch: transport.fetch });

    controller.setQuery("   ");
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);

    expect(transport.calls).toHaveLength(0);
    expect(saysNothingFound(controller.getSnapshot())).toBe(false);
    expect(controller.getSnapshot().sections.map((section) => section.state.kind)).toEqual([
      "settled",
      "settled",
    ]);
  });

  test("with no transport the controller is inert rather than broken", async () => {
    const { controller, frames } = build({});

    controller.setQuery("chamonix");
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);

    // Nothing is asked and nothing is in flight: the one frame it publishes names the query it
    // settled on, answered with nothing.
    expect(controller.getSnapshot().isSearching).toBe(false);
    expect(
      frames.map(({ isSearching, query, roundsSettled }) => [query, isSearching, roundsSettled]),
    ).toEqual([["chamonix", false, 0]]);
  });
});

describe("a snapshot names the query it answers", () => {
  test("a round's skeleton and its rows name the query the round asked, trimmed", async () => {
    const transport = fakeTransport();
    const { controller } = build({ fetch: transport.fetch, query: "  chamonix " });
    await settle();

    expect(controller.getSnapshot().query).toBe("chamonix");
    expect(transport.calls.map((call) => call.request.query)).toEqual(["chamonix", "chamonix"]);

    await land(transport, "itineraries", found("chamonix", ["Aiguillette des Posettes"]));

    expect(controller.getSnapshot().query).toBe("chamonix");
    expect(titlesOf(controller.getSnapshot())).toEqual(["Aiguillette des Posettes"]);
  });

  test("inside a typing pause the snapshot names the settled query its rows answer", async () => {
    // The rows on screen answer the query the pause last settled, not the text in the box, and
    // the snapshot says so: a binding reads it to tell an answer from a question still pending.
    const transport = fakeTransport();
    const { controller } = build({ fetch: transport.fetch, query: "chamonix" });
    await land(transport, "itineraries", found("chamonix", ["Aiguillette des Posettes"]));
    await land(transport, "zones", nothing("chamonix"));

    controller.setQuery("zermatt");
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS - 1);

    expect(controller.getSnapshot().query).toBe("chamonix");
    expect(titlesOf(controller.getSnapshot())).toEqual(["Aiguillette des Posettes"]);

    await vi.advanceTimersByTimeAsync(1);

    expect(controller.getSnapshot().query).toBe("zermatt");
    expect(titlesOf(controller.getSnapshot())).toEqual([]);
  });

  test("a round still in flight when the query changes lands under the query it asked", async () => {
    // The round is aborted only when the next one starts, so its answer can land inside the
    // pause, and it lands as that round's answer rather than one for the text now in the box.
    const transport = fakeTransport();
    const { controller } = build({ fetch: transport.fetch, query: "chamonix" });

    controller.setQuery("zermatt");
    await land(transport, "itineraries", found("chamonix", ["Aiguillette des Posettes"]));

    expect(titlesOf(controller.getSnapshot())).toEqual(["Aiguillette des Posettes"]);
    expect(controller.getSnapshot().query).toBe("chamonix");
  });

  test("a snapshot with nothing asked names the query it settled on, or none", async () => {
    // With no transport the answer to a query is that nothing was asked, and the snapshot says
    // which query that answer is for; a blank query names none.
    const { controller } = build({ query: "chamonix" });

    expect(controller.getSnapshot().query).toBe("chamonix");

    controller.setQuery("   ");
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);

    expect(controller.getSnapshot().query).toBe("");
    expect(controller.getSnapshot().isSearching).toBe(false);
  });
});

describe("a landing only counts while its round is the live one", () => {
  test("a branch lands on its own, under a branch still loading", async () => {
    const transport = fakeTransport();
    const { controller } = build({ fetch: transport.fetch, query: "chamonix" });

    await land(transport, "itineraries", found("chamonix", ["Aiguillette des Posettes"]));

    const snapshot = controller.getSnapshot();
    expect(titlesOf(snapshot)).toEqual(["Aiguillette des Posettes"]);
    expect(stateOf(snapshot, "zones")).toBe("loading");
    expect(snapshot.isSearching).toBe(true);
  });

  test("a zone lands titled by its name, with the part the query hit emphasized", async () => {
    const transport = fakeTransport();
    const { controller } = build({ fetch: transport.fetch, query: "nord" });

    await land(transport, "zones", zoned("nord", ["Couloir Nord"]));

    const section = controller.getSnapshot().sections.find((entry) => entry.id === "zones");

    expect(section?.state.kind).toBe("settled");
    expect(section?.results).toEqual([
      {
        id: "zone:zone-0",
        matched: [[8, 12]],
        payload: { bounds: undefined, kind: "zone", point: undefined, zoneId: "zone-0" },
        secondary: { kind: "text", text: "About Couloir Nord" },
        title: "Couloir Nord",
      },
    ]);
  });

  test("a newer query aborts the older round and its landing writes nothing", async () => {
    const transport = fakeTransport();
    const { controller } = build({ fetch: transport.fetch, query: "chamonix" });
    await settle();
    const stale = transport.take("itineraries");

    controller.setQuery("zermatt");
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);

    expect(stale.signal.aborted).toBe(true);

    stale.settle(found("chamonix", ["Aiguillette des Posettes"]));
    await settle();

    expect(titlesOf(controller.getSnapshot())).toEqual([]);
    expect(stateOf(controller.getSnapshot(), "itineraries")).toBe("loading");
  });

  test("clearing the query abandons the round in flight", async () => {
    const transport = fakeTransport();
    const { controller } = build({ fetch: transport.fetch, query: "chamonix" });
    await settle();
    const abandoned = transport.take("itineraries");

    controller.setQuery("");
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);

    expect(abandoned.signal.aborted).toBe(true);
    expect(controller.getSnapshot()).toEqual({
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
});

describe("the branches degrade one at a time", () => {
  test("a branch the API reported fills that section and leaves its neighbour alone", async () => {
    const transport = fakeTransport();
    const seen: unknown[] = [];
    const { controller } = build({
      fetch: transport.fetch,
      onError: (error) => seen.push(error),
      query: "chamonix",
    });

    await land(transport, "itineraries", degraded("chamonix", "itineraries are down"));

    const snapshot = controller.getSnapshot();
    // The section holds the API's code beside its sentence, as a request's own failure does, and
    // the failure handler hears nothing: only a request that fails reaches it.
    expect(snapshot.sections[0]?.state).toEqual({
      code: "BAD_GATEWAY",
      kind: "error",
      message: "itineraries are down",
    });
    expect(seen).toEqual([]);
    // The reported error wins over the rows that came with it: a branch that failed has no rows.
    expect(titlesOf(snapshot)).toEqual([]);
    expect(stateOf(snapshot, "zones")).toBe("loading");
  });

  test("a thrown request reports through onError and fills its own section", async () => {
    const transport = fakeTransport();
    const seen: unknown[] = [];
    const { controller } = build({
      fetch: transport.fetch,
      onError: (error) => seen.push(error),
      query: "chamonix",
    });
    await settle();

    transport.take("zones").fail(new Error("gateway timeout"));
    await settle();

    expect(seen.map((error) => (error instanceof Error ? error.message : ""))).toEqual([
      "gateway timeout",
    ]);
    expect(controller.getSnapshot().sections[1]?.state).toEqual({
      kind: "error",
      message: "gateway timeout",
    });
  });

  test("a request that rejects with a value that is no Error reports one through onError, with the value as its cause", async () => {
    // A transport over a tool bus rejects with the refusal itself, which is no Error. The
    // section keeps its code and its detail, and the handler is handed an Error as every
    // `onError` of the package is.
    const transport = fakeTransport();
    const seen: Error[] = [];
    const { controller } = build({
      fetch: transport.fetch,
      onError: (error) => seen.push(error),
      query: "chamonix",
    });
    const refusal = { code: "rate-limited", detail: "Try again in a minute." };
    await settle();

    transport.take("zones").fail(refusal);
    await settle();

    expect(seen).toHaveLength(1);
    expect(seen[0]).toBeInstanceOf(MountayaElementsRejectionError);
    expect(seen[0]?.cause).toBe(refusal);
    expect(seen[0]?.message).toContain("search");
    expect(controller.getSnapshot().sections[1]?.state).toMatchObject({
      code: "rate-limited",
      detail: "Try again in a minute.",
      kind: "error",
    });
  });

  test("the handler is typed for an Error", () => {
    const typedForAnError: Parameters<NonNullable<SearchConfig["onError"]>>[0] extends Error
      ? true
      : false = true;

    expect(typedForAnError).toBe(true);
  });

  test("a section shows its error whatever the host's onError does with it", async () => {
    // The handler is a host's logger, and a logger that throws must not decide what the list
    // shows: written after it, the section stays a skeleton under a round that reads as settled.
    // The logger's own fault is held where the engine surfaces it, which the case below reads.
    vi.stubGlobal("queueMicrotask", () => undefined);
    const transport = fakeTransport();
    const { controller } = build({
      fetch: transport.fetch,
      onError: () => {
        throw new Error("logger down");
      },
      query: "chamonix",
    });
    await settle();

    transport.take("zones").fail(new Error("gateway timeout"));
    await settle();
    await land(transport, "itineraries", found("chamonix", ["Lac Blanc"]));
    vi.unstubAllGlobals();

    const snapshot = controller.getSnapshot();
    expect(snapshot.sections[1]?.state).toEqual({ kind: "error", message: "gateway timeout" });
    expect(snapshot.isSearching).toBe(false);
    expect(snapshot.roundsSettled).toBe(1);
  });

  test("an onError that throws reaches the runtime once and leaves the section's error", async () => {
    const fault = new Error("logger down");
    const surfaced: (() => void)[] = [];
    vi.stubGlobal("queueMicrotask", (task: () => void) => {
      surfaced.push(task);
    });
    const transport = fakeTransport();
    const { controller } = build({
      fetch: transport.fetch,
      onError: () => {
        throw fault;
      },
      query: "chamonix",
    });
    await settle();

    transport.take("zones").fail(new Error("gateway timeout"));
    await settle();
    vi.unstubAllGlobals();

    expect(controller.getSnapshot().sections[1]?.state).toEqual({
      kind: "error",
      message: "gateway timeout",
    });
    expect(surfaced).toHaveLength(1);
    expect(surfaced[0]).toThrow(fault);
  });

  test("a rejection that states a code and a detail keeps both on its section", async () => {
    // A transport over a tool bus rejects with the refusal: its message is narration for a log,
    // and its code and its detail are what a surface words for a reader.
    const transport = fakeTransport();
    const { controller } = build({ fetch: transport.fetch, query: "chamonix" });
    await settle();

    transport.take("zones").fail(
      Object.assign(new Error("studio.search.run refused: too many requests"), {
        code: "rate-limited",
        detail: "Trop de recherches. Patientez une minute.",
      }),
    );
    await settle();

    expect(controller.getSnapshot().sections[1]?.state).toEqual({
      code: "rate-limited",
      detail: "Trop de recherches. Patientez une minute.",
      kind: "error",
      message: "studio.search.run refused: too many requests",
    });
  });

  test("a rejection states a code or a detail only where it holds one as text", async () => {
    const transport = fakeTransport();
    const { controller } = build({ fetch: transport.fetch, query: "chamonix" });
    await settle();

    transport.take("zones").fail(Object.assign(new Error("refused"), { code: 429, detail: null }));
    transport.take("itineraries").fail({ code: "forbidden" });
    await settle();

    const [itineraries, zones] = controller.getSnapshot().sections;
    expect(zones?.state).toStrictEqual({ kind: "error", message: "refused" });
    expect(itineraries?.state).toStrictEqual({
      code: "forbidden",
      kind: "error",
      message: "unexpected error",
    });
  });

  test("a thrown value that is not an Error still reads as something", async () => {
    const transport = fakeTransport();
    const { controller } = build({ fetch: transport.fetch, query: "chamonix" });
    await settle();

    transport.take("zones").fail("a string nobody should throw");
    await settle();

    expect(controller.getSnapshot().sections[1]?.state).toEqual({
      kind: "error",
      message: "unexpected error",
    });
  });
});

describe("a round that finds nothing in the visible area broadens", () => {
  test("no frame between the two rounds says nothing was found", async () => {
    // The whole reason the round counter exists. Between the first round settling empty and the
    // second reseeding, every section is settled and holding nothing, and a renderer reading that
    // alone paints "nothing found" and takes it back a beat later.
    const transport = fakeTransport();
    const camera = fakeViewport();
    const { controller, frames } = build({
      fetch: transport.fetch,
      open: true,
      query: "chamonix",
      viewport: camera.viewport,
      viewportScope: true,
    });

    await land(transport, "itineraries", nothing("chamonix"));
    await land(transport, "zones", nothing("chamonix"));
    await land(transport, "itineraries", found("chamonix", ["Aiguillette des Posettes"]));
    await land(transport, "zones", nothing("chamonix"));

    expect(controller.getSnapshot().fallbackActive).toBe(true);
    expect(titlesOf(controller.getSnapshot())).toEqual(["Aiguillette des Posettes"]);
    expect(frames.filter(saysNothingFound)).toEqual([]);

    // Non-vacuously: frames that are settled, idle and holding nothing DID occur, and every one of
    // them is held back from the empty state by the round count alone.
    const looksEmpty = frames.filter(
      (frame) =>
        !frame.isSearching &&
        frame.sections.every(
          (section) => section.state.kind === "settled" && section.results.length === 0,
        ),
    );
    expect(looksEmpty.length).toBeGreaterThan(0);
    expect(looksEmpty.map((frame) => frame.roundsSettled)).toEqual(looksEmpty.map(() => 0));
  });

  test("the broaden drops the area and happens exactly once", async () => {
    const transport = fakeTransport();
    const camera = fakeViewport();
    build({
      fetch: transport.fetch,
      open: true,
      query: "chamonix",
      viewport: camera.viewport,
      viewportScope: true,
    });

    for (const target of ["itineraries", "zones", "itineraries", "zones"] as const) {
      await land(transport, target, nothing("chamonix"));
    }

    // Two rounds of two branches, and no third: a fallback that could fall back again would loop on
    // a query that matches nothing at all.
    expect(transport.calls.map((call) => call.request.bbox !== undefined)).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });

  test("a branch that failed is not a branch that found nothing", async () => {
    // Broadening on a failure hides the failure: the user sees results from somewhere else and no
    // reason why the place they asked about is missing.
    const transport = fakeTransport();
    const camera = fakeViewport();
    const { controller } = build({
      fetch: transport.fetch,
      open: true,
      query: "chamonix",
      viewport: camera.viewport,
      viewportScope: true,
    });
    await settle();

    transport.take("itineraries").fail(new Error("itineraries are down"));
    await settle();
    await land(transport, "zones", nothing("chamonix"));

    expect(transport.calls).toHaveLength(2);
    expect(controller.getSnapshot().fallbackActive).toBe(false);
  });

  test("an unscoped round never broadens, because it never narrowed", async () => {
    const transport = fakeTransport();
    const camera = fakeViewport();
    const { controller } = build({
      fetch: transport.fetch,
      open: true,
      query: "chamonix",
      viewport: camera.viewport,
    });

    await land(transport, "itineraries", nothing("chamonix"));
    await land(transport, "zones", nothing("chamonix"));

    expect(transport.calls).toHaveLength(2);
    expect(saysNothingFound(controller.getSnapshot())).toBe(true);
    expect(controller.getSnapshot().fallbackActive).toBe(false);
  });

  test("an area-scoped round frames the camera and still biases on its centre", async () => {
    const transport = fakeTransport();
    const camera = fakeViewport();
    build({
      fetch: transport.fetch,
      open: true,
      query: "chamonix",
      viewport: camera.viewport,
      viewportScope: true,
    });
    await settle();

    const request = transport.calls[0]?.request;
    expect(request?.bbox).toHaveLength(4);
    // The focus is the centre whether or not the round is restricted to the area, so ranking biases
    // toward what the user is looking at either way.
    expect(request?.focus).toEqual([...fixtureCamera.center]);
  });

  test("a camera with nothing to read yet scopes nothing", async () => {
    const transport = fakeTransport();
    const camera = fakeViewport(() => null);
    build({
      fetch: transport.fetch,
      open: true,
      query: "chamonix",
      viewport: camera.viewport,
      viewportScope: true,
    });
    await settle();

    expect(transport.calls[0]?.request.bbox).toBeUndefined();
    expect(transport.calls[0]?.request.focus).toBeUndefined();
  });

  test("a camera panned past the antimeridian sends its centre as the wire writes it", async () => {
    // A map that pans across the antimeridian keeps counting, so its centre reads 197.5 for the
    // place the wire writes as -162.5. The API refuses a focus outside the range whatever box goes
    // beside it, so every branch of the round would fail.
    const transport = fakeTransport();
    const camera = fakeViewport(() => ({ center: [197.5, 21.3], zoom: 9 }));
    build({ fetch: transport.fetch, query: "waimea", viewport: camera.viewport });
    await settle();

    expect(transport.calls.map((call) => call.request.focus)).toEqual([
      [-162.5, 21.3],
      [-162.5, 21.3],
    ]);
  });

  test("a camera whose centre names no point is a camera with nothing to read", async () => {
    const transport = fakeTransport();
    const camera = fakeViewport(() => ({ center: [Number.NaN, 45.83], zoom: 12 }));
    build({
      fetch: transport.fetch,
      open: true,
      query: "chamonix",
      viewport: camera.viewport,
      viewportScope: true,
    });
    await settle();

    expect(transport.calls[0]?.request.bbox).toBeUndefined();
    expect(transport.calls[0]?.request.focus).toBeUndefined();
  });

  test("a camera whose zoom is no number scopes nothing, and its centre still ranks", async () => {
    // A box is the centre and a span the zoom gives. With no zoom to read there is no span, and
    // a box of `NaN` edges is one every area-scoped branch refuses.
    const transport = fakeTransport();
    const camera = fakeViewport(() => ({ center: [6.86, 45.83], zoom: Number.NaN }));
    build({
      fetch: transport.fetch,
      open: true,
      query: "chamonix",
      viewport: camera.viewport,
      viewportScope: true,
    });
    await settle();

    expect(transport.calls[0]?.request.bbox).toBeUndefined();
    expect(transport.calls[0]?.request.focus).toEqual([6.86, 45.83]);
  });
});

describe("the live area refresh", () => {
  const paning = () => {
    const transport = fakeTransport();
    const camera = fakeViewport();
    const built = build({
      fetch: transport.fetch,
      open: true,
      query: "chamonix",
      viewport: camera.viewport,
      viewportScope: true,
    });

    return { ...built, camera, transport };
  };

  test("a pan swaps the rows in place, with no section ever going loading", async () => {
    const { camera, controller, frames, transport } = paning();

    await land(transport, "itineraries", found("chamonix", ["Aiguillette des Posettes"]));
    await land(transport, "zones", nothing("chamonix"));

    const before = frames.length;
    camera.move();
    await vi.advanceTimersByTimeAsync(SEARCH_VIEWPORT_REFRESH_MS);

    // The rows the pan is refreshing stay on screen while it runs, and the flag says it is running.
    const during = frames.slice(before);
    expect(during.length).toBeGreaterThan(0);
    expect(
      during.every((frame) => frame.sections.every((section) => section.state.kind !== "loading")),
    ).toBe(true);
    expect(controller.getSnapshot().isSearching).toBe(true);
    expect(titlesOf(controller.getSnapshot())).toEqual(["Aiguillette des Posettes"]);

    await land(transport, "itineraries", found("chamonix", ["Le Brévent"]));
    await land(transport, "zones", nothing("chamonix"));

    expect(titlesOf(controller.getSnapshot())).toEqual(["Le Brévent"]);
  });

  test("a pan collapses into one round however many frames it took", async () => {
    const { camera, transport } = paning();

    await land(transport, "itineraries", nothing("chamonix"));
    await land(transport, "zones", nothing("chamonix"));
    const before = transport.calls.length;

    for (let frame = 0; frame < 20; frame += 1) {
      camera.move();
      await vi.advanceTimersByTimeAsync(16);
    }
    await vi.advanceTimersByTimeAsync(SEARCH_VIEWPORT_REFRESH_MS);

    expect(transport.calls.length - before).toBe(2);
  });

  test("a pan never broadens, however empty the new view is", async () => {
    // A user panning is looking somewhere on purpose. Yanking the list out to matches from
    // elsewhere takes that away from them.
    const { camera, controller, transport } = paning();

    await land(transport, "itineraries", found("chamonix", ["Aiguillette des Posettes"]));
    await land(transport, "zones", nothing("chamonix"));

    camera.move();
    await vi.advanceTimersByTimeAsync(SEARCH_VIEWPORT_REFRESH_MS);
    await land(transport, "itineraries", nothing("chamonix"));
    await land(transport, "zones", nothing("chamonix"));

    expect(transport.calls).toHaveLength(4);
    expect(controller.getSnapshot().fallbackActive).toBe(false);
    expect(titlesOf(controller.getSnapshot())).toEqual([]);
  });

  test("the camera listener exists only while a live area-scoped search could use it", () => {
    const transport = fakeTransport();
    const camera = fakeViewport();
    const { controller } = build({
      fetch: transport.fetch,
      query: "chamonix",
      viewport: camera.viewport,
    });

    expect(camera.listenerCount).toBe(0);

    controller.setOpen(true);
    expect(camera.listenerCount).toBe(0);

    controller.setViewportScope(true);
    expect(camera.listenerCount).toBe(1);

    controller.setOpen(false);
    expect(camera.listenerCount).toBe(0);
  });

  test("a viewport with no transport behind it is never listened to", () => {
    const camera = fakeViewport();
    const { controller } = build({ open: true, query: "chamonix", viewport: camera.viewport });

    controller.setViewportScope(true);

    // Otherwise a caller who wires a camera but no transport wakes a search that can never answer,
    // once per settled pan, forever.
    expect(camera.listenerCount).toBe(0);
  });

  test("replacing the viewport seam rebinds rather than sticking to the old camera", () => {
    const transport = fakeTransport();
    const first = fakeViewport();
    const second = fakeViewport();
    const { controller } = build({
      fetch: transport.fetch,
      open: true,
      query: "chamonix",
      viewport: first.viewport,
      viewportScope: true,
    });

    expect(first.listenerCount).toBe(1);

    controller.configure({
      fetch: transport.fetch,
      viewport: second.viewport,
    });

    expect(first.listenerCount).toBe(0);
    expect(second.listenerCount).toBe(1);
  });
});

describe("what re-runs a round, and what does not", () => {
  const config = (patch: Partial<SearchEngineOptions> = {}) => ({
    targets: TARGETS,
    ...patch,
  });

  test("a fresh closure for the same parameters asks nothing again", async () => {
    // The common case at every call site: a component re-rendering rebuilds its `fetch` and its
    // error handler inline. A controller that re-ran on those would never settle.
    const transport = fakeTransport();
    const { controller } = build({ fetch: transport.fetch, query: "chamonix" });
    await settle();

    controller.configure(
      config({ fetch: (...args) => transport.fetch(...args), onError: () => undefined }),
    );
    await settle();

    expect(transport.calls).toHaveLength(2);
  });

  test("a changed language re-runs the round", async () => {
    const transport = fakeTransport();
    const { controller } = build({ fetch: transport.fetch, query: "chamonix" });
    await settle();

    controller.configure(config({ fetch: transport.fetch, language: "FR" }));
    await settle();

    expect(transport.calls).toHaveLength(4);
    expect(transport.calls[2]?.request.language).toBe("FR");
  });

  test("a row is worded for the reader the engine is configured with", async () => {
    const wording: SearchWording = {
      resolveLabel: ({ kind, value }) =>
        kind === "poiCategory" && value === "HUT" ? "Refuge" : null,
      units: { ...defaultUnits, length: "imperial" },
    };
    const transport = fakeTransport();
    const { controller } = build({
      fetch: transport.fetch,
      query: "refuge",
      targets: ["pois"],
      wording,
    });

    await land(transport, "pois", hut("refuge", 4200));

    expect(controller.getSnapshot().sections[0]?.results).toMatchObject([
      { secondary: { kind: "text", text: "2.6 mi" }, title: "Refuge" },
    ]);
  });

  test("a reader who changes units or language is answered by a fresh round", async () => {
    // A row holds its second line as text, so the figures already on screen are in the units the
    // round was asked in: only another round restates them.
    const transport = fakeTransport();
    const { controller } = build({
      fetch: transport.fetch,
      query: "refuge",
      targets: ["pois"],
      wording: { units: defaultUnits },
    });
    await land(transport, "pois", hut("refuge", 4200));
    const targets: SearchTargetName[] = ["pois"];

    controller.configure({
      fetch: transport.fetch,
      targets,
      wording: { units: { ...defaultUnits, length: "imperial" } },
    });
    await settle();
    expect(transport.calls).toHaveLength(2);

    controller.configure({
      fetch: transport.fetch,
      targets,
      wording: { units: { ...defaultUnits, language: "fr", length: "imperial" } },
    });
    await settle();
    expect(transport.calls).toHaveLength(3);

    // The control: the same reader under a fresh object and a fresh resolver asks nothing again.
    controller.configure({
      fetch: transport.fetch,
      targets,
      wording: {
        resolveLabel: () => null,
        units: { ...defaultUnits, language: "fr", length: "imperial" },
      },
    });
    await settle();
    expect(transport.calls).toHaveLength(3);
  });

  test("a retry reseeds the skeleton rather than swapping rows in place", async () => {
    const transport = fakeTransport();
    const { controller } = build({ fetch: transport.fetch, query: "chamonix" });

    await land(transport, "itineraries", found("chamonix", ["Aiguillette des Posettes"]));
    controller.retry();
    await settle();

    expect(transport.calls).toHaveLength(4);
    expect(controller.getSnapshot().sections.map((section) => section.state.kind)).toEqual([
      "loading",
      "loading",
    ]);
  });

  test("a narrowed target list asks only for what is left", async () => {
    const transport = fakeTransport();
    const { controller } = build({ fetch: transport.fetch, query: "chamonix" });
    await settle();

    controller.configure(config({ fetch: transport.fetch, targets: ["zones"] }));
    await settle();

    expect(transport.calls.slice(2).map((call) => call.target)).toEqual(["zones"]);
    expect(controller.getSnapshot().sections.map((section) => section.id)).toEqual(["zones"]);
  });

  test("closing the list leaves the round it already paid for to land", async () => {
    const transport = fakeTransport();
    const { controller } = build({ fetch: transport.fetch, open: true, query: "chamonix" });

    controller.setOpen(false);
    await land(transport, "itineraries", found("chamonix", ["Aiguillette des Posettes"]));

    // A user who reopens should not wait for work that has already been done.
    expect(titlesOf(controller.getSnapshot())).toEqual(["Aiguillette des Posettes"]);
  });
});

describe("a round's requests leave once the task that started it has run", () => {
  test("its skeleton is published as it starts, and its requests leave after", async () => {
    const transport = fakeTransport();
    const { controller } = build({ fetch: transport.fetch, query: "chamonix" });

    expect(controller.getSnapshot().sections.map((section) => section.state.kind)).toEqual([
      "loading",
      "loading",
    ]);
    expect(transport.calls).toHaveLength(0);

    await settle();

    expect(transport.calls.map((call) => call.target)).toEqual(["itineraries", "zones"]);
  });

  test("a round a later command of the same task replaces sends nothing", async () => {
    // Two configurations in a row, as a binding's effect hands them over: the round the first one
    // starts is abandoned by the second before it sends anything, and only the second asks.
    const transport = fakeTransport();
    const { controller } = build({ fetch: transport.fetch, query: "chamonix" });
    await settle();

    controller.configure({ fetch: transport.fetch, language: "FR", targets: TARGETS });
    controller.configure({ fetch: transport.fetch, language: "FR", limit: 5, targets: TARGETS });
    await settle();

    expect(transport.calls.slice(0, 2).every((call) => call.signal.aborted)).toBe(true);
    expect(
      transport.calls
        .slice(2)
        .map(({ request, target }) => [target, request.language, request.limit]),
    ).toEqual([
      ["itineraries", "FR", 5],
      ["zones", "FR", 5],
    ]);
  });

  test("a teardown and a set-up in one task send one round", async () => {
    // StrictMode's double-invoke: the round the first subscription starts is abandoned by the
    // teardown before it sends anything, and the set-up's round asks.
    const transport = fakeTransport();
    const controller = new SearchEngine({
      fetch: transport.fetch,
      query: "chamonix",
      targets: TARGETS,
    });

    controller.subscribe(() => undefined)();
    controller.subscribe(() => undefined);
    await settle();

    expect(transport.calls.map((call) => call.target)).toEqual(["itineraries", "zones"]);
    expect(transport.calls.every((call) => !call.signal.aborted)).toBe(true);
  });

  test("a round replaced as it falls back to everywhere sends no fall back", async () => {
    // A listener told that the scoped round found nothing may ask again at once. The round it
    // replaces asks nothing more, and only the round that replaced it does.
    const transport = fakeTransport();
    const camera = fakeViewport();
    const { controller } = build({
      fetch: transport.fetch,
      open: true,
      query: "chamonix",
      viewport: camera.viewport,
      viewportScope: true,
    });
    let retried = false;
    controller.subscribe(() => {
      if (controller.getSnapshot().fallbackActive && !retried) {
        retried = true;
        controller.retry();
      }
    });

    await land(transport, "itineraries", nothing("chamonix"));
    await land(transport, "zones", nothing("chamonix"));

    expect(retried).toBe(true);
    // The scoped round, then the retry's: scoped again, since a retry asks what the reader asked.
    expect(transport.calls.map((call) => call.request.bbox !== undefined)).toEqual([
      true,
      true,
      true,
      true,
    ]);
  });
});

describe("the listeners are the lifecycle", () => {
  test("a controller nobody is watching does no work", async () => {
    const transport = fakeTransport();
    const controller = new SearchEngine({
      fetch: transport.fetch,
      query: "chamonix",
      targets: TARGETS,
    });

    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);

    // Constructing one is inert on purpose: a React binding constructs during a render React is
    // free to throw away, and a constructor with a side effect would leave the copy running.
    expect(transport.calls).toHaveLength(0);

    controller.subscribe(() => undefined);
    await settle();

    expect(transport.calls).toHaveLength(2);
  });

  test("the last listener leaving abandons the round and releases the camera", async () => {
    const transport = fakeTransport();
    const camera = fakeViewport();
    const { unsubscribe } = build({
      fetch: transport.fetch,
      open: true,
      query: "chamonix",
      viewport: camera.viewport,
      viewportScope: true,
    });
    await settle();
    const inFlight = transport.take("zones");

    expect(camera.listenerCount).toBe(1);

    unsubscribe();

    // The request outlives the surface otherwise, and lands on a renderer that is gone.
    expect(inFlight.signal.aborted).toBe(true);
    expect(camera.listenerCount).toBe(0);
  });

  test("a second listener keeps the work alive when the first leaves", async () => {
    const transport = fakeTransport();
    const { controller, unsubscribe } = build({ fetch: transport.fetch, query: "chamonix" });
    const second = controller.subscribe(() => undefined);
    await settle();
    const inFlight = transport.take("zones");

    unsubscribe();

    expect(inFlight.signal.aborted).toBe(false);

    second();

    expect(inFlight.signal.aborted).toBe(true);
  });

  test("subscribing again re-asks for what it was told while parked", async () => {
    const transport = fakeTransport();
    const { controller, unsubscribe } = build({ fetch: transport.fetch, query: "chamonix" });
    await settle();

    unsubscribe();
    controller.setQuery("zermatt");
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);

    expect(transport.calls).toHaveLength(2);

    controller.subscribe(() => undefined);
    await settle();

    expect(transport.calls.slice(2).map((call) => call.request.query)).toEqual([
      "zermatt",
      "zermatt",
    ]);
    // A resumed round reseeds: it is not a pan, and its rows are not the ones on screen.
    expect(controller.getSnapshot().sections.map((section) => section.state.kind)).toEqual([
      "loading",
      "loading",
    ]);
  });

  test("a teardown and a set-up with nothing to ask publishes no new snapshot", () => {
    const transport = fakeTransport();
    const { controller, frames, unsubscribe } = build({ fetch: transport.fetch });

    unsubscribe();
    controller.subscribe(() => frames.push(controller.getSnapshot()));

    // The cleared snapshot is cached, so a resume hands a renderer the object it already has rather
    // than an identical new one. Every framework binding compares by reference.
    expect(frames).toEqual([]);
  });

  test("dispose is final, and idempotent", async () => {
    const transport = fakeTransport();
    const camera = fakeViewport();
    const { controller } = build({
      fetch: transport.fetch,
      open: true,
      query: "chamonix",
      viewport: camera.viewport,
      viewportScope: true,
    });
    await settle();
    const inFlight = transport.take("zones");

    controller.dispose();
    controller.dispose();

    expect(inFlight.signal.aborted).toBe(true);
    expect(camera.listenerCount).toBe(0);

    controller.setQuery("zermatt");
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
    controller.subscribe(() => undefined);
    await settle();

    expect(transport.calls).toHaveLength(2);
  });

  test("a command after dispose arms no timer, publishes nothing and refuses nothing", async () => {
    // A binding torn down mid-typing has calls already queued. Each is a no-op: a typing pause
    // armed then would hold its closure until it fired, for a round nothing can ask.
    const transport = fakeTransport();
    const camera = fakeViewport();
    const { controller, frames } = build({ fetch: transport.fetch, viewport: camera.viewport });
    controller.dispose();
    const disposed = controller.getSnapshot();

    controller.setQuery("zermatt");
    expect(vi.getTimerCount()).toBe(0);

    controller.setOpen(true);
    controller.setViewportScope(true);
    controller.retry();
    controller.configure({ fetch: transport.fetch, limit: 0, viewport: camera.viewport });
    controller.subscribe(() => frames.push(controller.getSnapshot()))();
    await settle();

    expect(vi.getTimerCount()).toBe(0);
    expect(camera.listenerCount).toBe(0);
    expect(transport.calls).toHaveLength(0);
    expect(frames).toEqual([]);
    expect(controller.getSnapshot()).toBe(disposed);
  });
});

describe("a listener that throws", () => {
  const fault = new Error("a listener's own fault");

  /** Every fault the engine handed to the runtime, held so a case can read it. */
  const surfacedFaults = (): Array<() => void> => {
    const surfaced: Array<() => void> = [];
    vi.stubGlobal("queueMicrotask", (task: () => void) => {
      surfaced.push(task);
    });

    return surfaced;
  };

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("stops neither the round nor the listeners after it", async () => {
    const surfaced = surfacedFaults();
    const transport = fakeTransport();
    const onError = vi.fn();
    const controller = new SearchEngine({
      fetch: transport.fetch,
      onError,
      query: "chamonix",
      targets: TARGETS,
    });
    const frames: SearchSnapshot[] = [];

    // The listener that throws subscribes first, so it is told first and starts the round alone.
    expect(() =>
      controller.subscribe(() => {
        throw fault;
      }),
    ).not.toThrow();
    controller.subscribe(() => frames.push(controller.getSnapshot()));
    await settle();

    expect(transport.calls).toHaveLength(2);

    await land(transport, "itineraries", found("chamonix", ["Lac Blanc"]));
    await land(transport, "zones", nothing("chamonix"));

    // The branch's answer is its section: a listener's fault is no failure of the search.
    expect(stateOf(controller.getSnapshot(), "itineraries")).not.toBe("error");
    expect(titlesOf(controller.getSnapshot())).toEqual(["Lac Blanc"]);
    expect(onError).not.toHaveBeenCalled();
    expect(controller.getSnapshot().isSearching).toBe(false);
    expect(controller.getSnapshot().roundsSettled).toBe(1);
    // Told of each landing and of the settlement, after the listener that threw.
    expect(frames.at(-1)).toBe(controller.getSnapshot());
    expect(frames.length).toBeGreaterThanOrEqual(3);

    // The fault reaches the program as its own uncaught error, once per notification.
    expect(surfaced.length).toBe(frames.length + 1);
    for (const task of surfaced) {
      expect(task).toThrow(fault);
    }
  });

  test("leaves a command to its own outcome", async () => {
    const surfaced = surfacedFaults();
    const transport = fakeTransport();
    const controller = new SearchEngine({ fetch: transport.fetch, targets: TARGETS });
    controller.subscribe(() => {
      throw fault;
    });

    controller.setQuery("zermatt");
    // The typing pause ends on a timer, where a throw would be the runtime's and the round's end.
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);

    expect(transport.calls).toHaveLength(2);
    expect(() => controller.retry()).not.toThrow();
    expect(() => controller.setQuery("")).not.toThrow();
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);

    expect(controller.getSnapshot().sections.every((section) => section.results.length === 0)).toBe(
      true,
    );
    expect(surfaced.length).toBeGreaterThan(0);
    for (const task of surfaced) {
      expect(task).toThrow(fault);
    }
  });

  test("reports one fault for a notification in which two listeners throw", () => {
    const surfaced = surfacedFaults();
    const transport = fakeTransport();
    const controller = new SearchEngine({ fetch: transport.fetch, targets: TARGETS });
    const second = new Error("the second listener's fault");
    controller.subscribe(() => {
      throw fault;
    });
    controller.subscribe(() => {
      throw second;
    });

    expect(surfaced).toHaveLength(0);

    // One notification: the skeleton the typed query seeds.
    controller.setQuery("zermatt");
    vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS);

    expect(surfaced).toHaveLength(1);
    expect(surfaced[0]).toThrow(fault);
  });
});

describe("an option no round could run with is refused by name", () => {
  const UNKEPT_DELAYS = [Number.NaN, -1, Number.POSITIVE_INFINITY, 2 ** 31];

  test.each(UNKEPT_DELAYS)("a typing pause of %s milliseconds", (debounceMs) => {
    // A timer handed any of these fires at once, so every keystroke would be a round.
    const construct = (): SearchEngine => new SearchEngine({ debounceMs });

    expect(construct).toThrow(MountayaElementsError);
    expect(construct).toThrow(
      `SearchEngine: debounceMs is ${String(debounceMs)}; pass a number of milliseconds from 0 ` +
        `to ${2 ** 31 - 1}, or omit it for ${SEARCH_DEBOUNCE_MS}.`,
    );
  });

  test.each(UNKEPT_DELAYS)("a post-gesture pause of %s milliseconds", (viewportRefreshMs) => {
    // And here every frame of a pan would be a round.
    const construct = (): SearchEngine => new SearchEngine({ viewportRefreshMs });

    expect(construct).toThrow(MountayaElementsError);
    expect(construct).toThrow(
      `SearchEngine: viewportRefreshMs is ${String(viewportRefreshMs)}; pass a number of ` +
        `milliseconds from 0 to ${2 ** 31 - 1}, or omit it for ${SEARCH_VIEWPORT_REFRESH_MS}.`,
    );
  });

  test.each([Number.NaN, 0, -1, 1.5, 51, Number.POSITIVE_INFINITY])(
    "a cap of %s results, at construction and when configured",
    async (limit) => {
      // The API refuses the same values once per branch, as an error line in every section, long
      // after the line that set the cap.
      const message =
        `SearchEngine: limit is ${String(limit)}; pass a whole number from 1 to 50, or omit it ` +
        "for the API's default.";
      const construct = (): SearchEngine => new SearchEngine({ limit });
      const transport = fakeTransport();
      const { controller } = build({ fetch: transport.fetch, query: "chamonix" });
      await settle();
      const configure = (): void => controller.configure({ fetch: transport.fetch, limit });

      expect(construct).toThrow(MountayaElementsError);
      expect(construct).toThrow(message);
      expect(configure).toThrow(MountayaElementsError);
      expect(configure).toThrow(message);
      await settle();
      // The refused configuration replaced nothing: the round in flight is the one that was asked.
      expect(transport.calls).toHaveLength(2);
      expect(transport.calls.every((call) => !call.signal.aborted)).toBe(true);
    },
  );

  test("every value in range is taken, and an omitted one too", async () => {
    for (const delay of [0, 0.5, 150, 2 ** 31 - 1, undefined]) {
      expect(() => new SearchEngine({ debounceMs: delay, viewportRefreshMs: delay })).not.toThrow();
    }

    for (const limit of [1, 8, 50, undefined]) {
      const transport = fakeTransport();
      build({ fetch: transport.fetch, limit, query: "chamonix" });
      await settle();

      expect(transport.calls.map((call) => call.request.limit)).toEqual([limit, limit]);
    }
  });

  test("the search entry publishes the ceiling a limit is held to", () => {
    // A contract over the search states its own `limit` by this one constant.
    expect(searchEntry.SEARCH_LIMIT_MAX).toBe(50);
    expect(() => new SearchEngine({ limit: searchEntry.SEARCH_LIMIT_MAX })).not.toThrow();
    expect(() => new SearchEngine({ limit: searchEntry.SEARCH_LIMIT_MAX + 1 })).toThrow(
      MountayaElementsError,
    );
  });
});
