import { describe, expect, it } from "vite-plus/test";

import { makeCtx, makeItinerary } from "../../../test/itineraryTestHelpers.js";
import { holds, type Same } from "../../../test/typeProbes.js";
import { toolNoDataSchema } from "../../bus/contracts/shared.js";
import type { StudioToolOutputs } from "../../bus/contracts/studioTools.js";
import type { ToolResult } from "../../bus/rules/types.js";
import type { ItinerarySelection } from "../../itinerary/stores/itinerary.js";
import { type FakeStudioBus, studioToolBus } from "../../testing/studio.js";
import { alertToolContracts } from "./alert.js";
import { itineraryChromeToolContracts } from "./itinerary.js";
import { mapChromeToolContracts } from "./map.js";
import { overlayChromeToolContracts } from "./overlay.js";
import { panelToolContracts } from "./panel.js";
import { questionToolContracts } from "./question.js";
import { selectionToolContracts } from "./selection.js";
import { sidenavToolContracts } from "./sidenav.js";
import type { CatalogOverlay, StudioSnapshot } from "./snapshot.js";
import { stateToolContracts } from "./state.js";
import { tabsToolContracts } from "./tabs.js";

/**
 * What a chrome verb ANSWERS, held where it is stated: beside the contracts.
 *
 * Most of this is a conditional-type probe, because the claim is about what a reader compiles
 * against. A probe names the verb and the member it asks about, so a renamed member or a widened
 * schema fails it by name, where a suppression comment would pass for any error on its line.
 * The reads are dispatched as well, through the checking bus, which refuses an answer that
 * leaves its schema.
 */

/** The bus the probes ask about, declared and never built. */
declare const typedBus: FakeStudioBus;

const chromeContracts = {
  ...alertToolContracts,
  ...itineraryChromeToolContracts,
  ...mapChromeToolContracts,
  ...overlayChromeToolContracts,
  ...panelToolContracts,
  ...questionToolContracts,
  ...selectionToolContracts,
  ...sidenavToolContracts,
  ...stateToolContracts,
  ...tabsToolContracts,
};

/** Every verb the chrome topic states a contract for. */
type ChromeVerb = keyof typeof chromeContracts;

/** The verbs of the topic that answer data: the reads. */
const CHROME_READ_VERBS = [
  "studio.itinerary.getActive",
  "studio.map.getView",
  "studio.overlay.getActive",
  "studio.overlay.listAvailable",
  "studio.selection.get",
  "studio.state.get",
] as const satisfies readonly ChromeVerb[];

type ChromeReadVerb = (typeof CHROME_READ_VERBS)[number];

describe("what the chrome reads answer", () => {
  it("types the view, the selection and the active itinerary by their members", () => {
    type View = Awaited<ReturnType<typeof typedBus.dispatch<"studio.map.getView">>>;
    type Selection = Awaited<ReturnType<typeof typedBus.dispatch<"studio.selection.get">>>;
    type Active = Awaited<ReturnType<typeof typedBus.dispatch<"studio.itinerary.getActive">>>;

    expect(
      holds<Same<View, ToolResult<{ bearing: number; center: [number, number]; zoom: number }>>>(
        true,
      ),
    ).toBe(true);
    expect(holds<Same<Selection, ToolResult<{ selection: ItinerarySelection | null }>>>(true)).toBe(
      true,
    );
    expect(holds<Same<Active, ToolResult<{ itinerary: StudioSnapshot["itinerary"] }>>>(true)).toBe(
      true,
    );
  });

  it("types the state as the snapshot, and the overlay reads as the snapshot's own members", () => {
    type State = Awaited<ReturnType<typeof typedBus.dispatch<"studio.state.get">>>;
    type Overlays = Awaited<ReturnType<typeof typedBus.dispatch<"studio.overlay.getActive">>>;
    type Catalog = Awaited<ReturnType<typeof typedBus.dispatch<"studio.overlay.listAvailable">>>;

    expect(holds<Same<State, ToolResult<StudioSnapshot>>>(true)).toBe(true);
    expect(holds<Same<Overlays, ToolResult<StudioSnapshot["overlays"]>>>(true)).toBe(true);
    expect(holds<Same<Catalog, ToolResult<{ overlays: CatalogOverlay[] }>>>(true)).toBe(true);
  });

  it("refuses a member the schema does not hold", () => {
    type ViewData = StudioToolOutputs["studio.map.getView"];
    type SelectionData = StudioToolOutputs["studio.selection.get"];

    expect(holds<"zoom" extends keyof ViewData ? true : false>(true)).toBe(true);
    expect(holds<"pitch" extends keyof ViewData ? true : false>(false)).toBe(false);
    expect(holds<"bounds" extends keyof ViewData ? true : false>(false)).toBe(false);
    expect(holds<"selection" extends keyof SelectionData ? true : false>(true)).toBe(true);
    expect(holds<"selected" extends keyof SelectionData ? true : false>(false)).toBe(false);
  });

  it("states a schema of its own for each read, and never the no-data one", () => {
    for (const name of CHROME_READ_VERBS) {
      expect(chromeContracts[name].output, name).toBeDefined();
      expect(chromeContracts[name].output, name).not.toBe(toolNoDataSchema);
    }
  });

  it("lets a reader take a member after `ok` with no narrowing of its own", async () => {
    const ctx = makeCtx(["authenticated"]);
    ctx.ui.getState().setActiveItinerary(makeItinerary());
    ctx.ui.getState().select({ id: "seg-a", kind: "segment" });

    const bus = studioToolBus();
    const view = await bus.dispatch(ctx, "studio.map.getView", {});
    const selection = await bus.dispatch(ctx, "studio.selection.get", {});
    const active = await bus.dispatch(ctx, "studio.itinerary.getActive", {});
    const overlays = await bus.dispatch(ctx, "studio.overlay.getActive", {});
    const state = await bus.dispatch(ctx, "studio.state.get", {});

    // Each read compiles only where `data` is a required member typed by its verb.
    const zoom: number = view.ok ? view.data.zoom : Number.NaN;
    const selected: string | undefined = selection.ok ? selection.data.selection?.id : undefined;
    const segments: number = active.ok ? (active.data.itinerary?.segments.length ?? 0) : 0;
    const enrichments: string[] = overlays.ok ? overlays.data.enrichments : [];
    const capabilities: string[] = state.ok ? state.data.capabilities : [];

    expect(zoom).toBe(11);
    expect(selected).toBe("seg-a");
    expect(segments).toBe(2);
    expect(enrichments).toEqual(["pois"]);
    expect(capabilities).toEqual(["authenticated"]);
  });

  it("refuses a member beside the ones the overlay read states", async () => {
    // The compiler takes a handler's answer that holds a member more than its output, so the
    // output is strict: the testing bus is what refuses such an answer, by the verb's name.
    const { output } = overlayChromeToolContracts["studio.overlay.getActive"];
    const overlays = await studioToolBus().dispatch(
      makeCtx(["authenticated"]),
      "studio.overlay.getActive",
      {},
    );
    const answered = overlays.ok ? overlays.data : null;

    expect(output.safeParse(answered).success).toBe(true);
    expect(output.safeParse({ ...answered, opacity: 1 }).success).toBe(false);
  });

  it("answers the active itinerary as null, inside its schema, when none is open", async () => {
    const active = await studioToolBus().dispatch(
      makeCtx(["authenticated"]),
      "studio.itinerary.getActive",
      {},
    );

    expect(active.ok ? active.data.itinerary : "refused").toBeNull();
  });

  it("says of a member that can be null that the member is there and is null", async () => {
    // A description is what the agent's manifest compiles, and "returns null" reads as data that
    // is null. The data is an object either way, and it is its one member that is null.
    const active = itineraryChromeToolContracts["studio.itinerary.getActive"];
    const selection = selectionToolContracts["studio.selection.get"];
    const bus = studioToolBus();
    const ctx = makeCtx(["authenticated"]);

    expect(active.description).toContain("`itinerary` is null when no itinerary is open");
    expect(active.description).not.toMatch(/returns null/i);
    expect(selection.description).toContain("`selection` is null when nothing is selected");
    expect(selection.description).not.toMatch(/, or null when/);
    await expect(bus.dispatch(ctx, "studio.itinerary.getActive", {})).resolves.toMatchObject({
      data: { itinerary: null },
    });
    await expect(bus.dispatch(ctx, "studio.selection.get", {})).resolves.toMatchObject({
      data: { selection: null },
    });
  });
});

/**
 * A whole snapshot with every entity present: an itinerary of one segment and one waypoint, a
 * computed zone, a selection, a camera and a segment edit. Typed, so it compiles only while it is
 * the shape the schema states.
 */
const wholeSnapshot: StudioSnapshot = {
  capabilities: ["authenticated"],
  catalog: {
    activities: ["HIKING"],
    overlays: [
      {
        category: "weather",
        kind: "vector",
        maxzoom: 14,
        minzoom: 0,
        slug: "snow-depth",
        timestampAware: true,
      },
    ],
  },
  editSession: { id: "seg-a", kind: "segment", mode: "directions", vias: [[6.1, 45.1]] },
  itinerary: {
    id: "it-1",
    name: "Tour",
    segments: [
      {
        elevation: {
          altitudeMax: 2100,
          altitudeMin: 900,
          ascent: 1200,
          descent: 300,
          gradientMax: 21,
          gradientMin: -18,
        },
        end: [6.2, 45.2],
        id: "seg-a",
        lengthKm: 12.5,
        mode: "directions",
        name: "Climb",
        start: [6.1, 45.1],
      },
    ],
    waypoints: [{ id: "wp-a", mode: "point", name: null, position: 0 }],
  },
  overlays: { active: null, enrichments: ["hillshade"], terrain: "outdoor", timestamp: null },
  preferences: {
    language: "en",
    units: { length: "metric", pace: "per-time", slope: "degrees", temperature: "celsius" },
  },
  selection: { id: "seg-a", kind: "segment" },
  view: { bearing: 0, bounds: [6.1, 45.1, 6.2, 45.2], center: [6.15, 45.15], zoom: 11 },
  zone: {
    description: null,
    id: "zone-1",
    level: "warning",
    mode: "polygon",
    name: "Reach",
    source: { activity: "hiking", kind: "isochrone", range: 1800, range_type: "time" },
  },
};

/** The two other edits a snapshot reports, each the whole of its variant. */
const waypointEdit: StudioSnapshot["editSession"] = {
  id: "wp-a",
  kind: "waypoint",
  lngLat: [6.1, 45.1],
  mode: "point",
};
const zoneEdit: StudioSnapshot["editSession"] = {
  geometry: null,
  id: "zone-1",
  kind: "zone",
  level: "warning",
  mode: "polygon",
};

/** A path to one object of an answer: member names, and an index into a list. */
type ObjectPath = readonly (number | string)[];

/**
 * withMemberMore returns a copy of `value` whose object at `path` holds one member no schema
 * states. It throws where the path leads to no object, so a case that names a wrong path fails
 * and never passes for having planted nothing.
 */
const withMemberMore = (value: unknown, path: ObjectPath): unknown => {
  const [head, ...rest] = path;
  if (Array.isArray(value)) {
    return value.map((entry: unknown, index) =>
      index === head ? withMemberMore(entry, rest) : entry,
    );
  }

  if (typeof value !== "object" || value === null) {
    throw new Error("the path names no object of the answer");
  }

  if (head === undefined) {
    return { ...value, unstated: true };
  }

  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [
      key,
      key === head ? withMemberMore(entry, rest) : entry,
    ]),
  );
};

describe("a member more than a chrome read states", () => {
  // The compiler takes a handler's answer that holds a member more than its output, at any
  // depth, and an open object strips it in silence. So every object a read answers is strict,
  // and the testing bus refuses the answer by the verb's name.
  const STATE_OBJECTS: readonly ObjectPath[] = [
    [],
    ["catalog"],
    ["catalog", "overlays", 0],
    ["editSession"],
    ["itinerary"],
    ["itinerary", "segments", 0],
    ["itinerary", "segments", 0, "elevation"],
    ["itinerary", "waypoints", 0],
    ["overlays"],
    ["preferences"],
    ["preferences", "units"],
    ["selection"],
    ["view"],
    ["zone"],
    ["zone", "source"],
  ];

  /** labelled pairs each path with the words a case's title names it by. */
  const labelled = (paths: readonly ObjectPath[]): (readonly [string, ObjectPath])[] =>
    paths.map((path) => [path.join(".") || "the answer itself", path]);

  it.each(labelled(STATE_OBJECTS))("is refused by studio.state.get at %s", (_label, path) => {
    const { output } = stateToolContracts["studio.state.get"];

    expect(output.safeParse(wholeSnapshot).success).toBe(true);
    expect(output.safeParse(withMemberMore(wholeSnapshot, path)).success).toBe(false);
  });

  it.each([
    ["a waypoint edit", waypointEdit],
    ["a zone edit", zoneEdit],
  ] as const)("is refused by studio.state.get on %s", (_label, editSession) => {
    const { output } = stateToolContracts["studio.state.get"];
    const snapshot: StudioSnapshot = { ...wholeSnapshot, editSession };

    expect(output.safeParse(snapshot).success).toBe(true);
    expect(output.safeParse(withMemberMore(snapshot, ["editSession"])).success).toBe(false);
  });

  it.each(
    labelled([
      ["itinerary"],
      ["itinerary", "segments", 0],
      ["itinerary", "segments", 0, "elevation"],
      ["itinerary", "waypoints", 0],
    ]),
  )("is refused by studio.itinerary.getActive at %s", (_label, path) => {
    const { output } = itineraryChromeToolContracts["studio.itinerary.getActive"];
    const answer = { itinerary: wholeSnapshot.itinerary };

    expect(output.safeParse(answer).success).toBe(true);
    expect(output.safeParse(withMemberMore(answer, path)).success).toBe(false);
  });

  it("is refused by studio.overlay.listAvailable on an entry of the catalog", () => {
    const { output } = overlayChromeToolContracts["studio.overlay.listAvailable"];
    const answer = { overlays: wholeSnapshot.catalog.overlays };

    expect(output.safeParse(answer).success).toBe(true);
    expect(output.safeParse(withMemberMore(answer, ["overlays", 0])).success).toBe(false);
  });

  it("is refused by studio.selection.get on the selection", () => {
    const { output } = selectionToolContracts["studio.selection.get"];
    const answer = { selection: wholeSnapshot.selection };

    expect(output.safeParse(answer).success).toBe(true);
    expect(output.safeParse(withMemberMore(answer, ["selection"])).success).toBe(false);
  });

  it("never reaches a reader from a selection the store holds with one", async () => {
    // The store's slot is typed, and a host that writes it with no type checker can still leave
    // a member more on it. The reads build the members they state, so neither hands it on and
    // neither is refused for it. The cast plants the value the slot's type refuses.
    const ctx = makeCtx(["authenticated"]);
    const planted: unknown = { id: "seg-a", kind: "segment", source: "map" };
    ctx.ui.setState({ selection: planted as ItinerarySelection });

    const bus = studioToolBus();
    const selection = await bus.dispatch(ctx, "studio.selection.get", {});
    const state = await bus.dispatch(ctx, "studio.state.get", {});

    expect(selection.ok ? selection.data : "refused").toEqual({
      selection: { id: "seg-a", kind: "segment" },
    });
    expect(state.ok ? state.data.selection : "refused").toEqual({ id: "seg-a", kind: "segment" });
  });
});

describe("the base terrain a chrome read answers", () => {
  it("is a slug, and never null", async () => {
    // The layers store holds a terrain at every instant, the default one from the start, so a
    // reader that tested the member for null would test for a value no path fills.
    type Terrain = StudioToolOutputs["studio.overlay.getActive"]["terrain"];
    type StateTerrain = StudioToolOutputs["studio.state.get"]["overlays"]["terrain"];
    const { output } = overlayChromeToolContracts["studio.overlay.getActive"];
    const overlays = await studioToolBus().dispatch(
      makeCtx(["authenticated"]),
      "studio.overlay.getActive",
      {},
    );
    const answered = overlays.ok ? overlays.data : null;

    expect(holds<Same<Terrain, string>>(true)).toBe(true);
    expect(holds<Same<StateTerrain, string>>(true)).toBe(true);
    expect(answered?.terrain).toBeTypeOf("string");
    expect(output.safeParse({ ...answered, terrain: null }).success).toBe(false);
  });
});

describe("what every other chrome verb answers", () => {
  it("types the data of each as `undefined`", () => {
    type Silent = StudioToolOutputs[Exclude<ChromeVerb, ChromeReadVerb>];
    type Dismiss = Awaited<ReturnType<typeof typedBus.dispatch<"studio.alert.dismiss">>>;

    // One probe over the union: a verb of the topic that states data, or none yet, widens it.
    expect(holds<Same<Silent, undefined>>(true)).toBe(true);
    expect(holds<Same<Dismiss, ToolResult<undefined>>>(true)).toBe(true);
  });

  it("states the shared no-data schema, and no schema of its own", () => {
    const reads: readonly string[] = CHROME_READ_VERBS;
    const silent = Object.entries(chromeContracts).filter(([name]) => !reads.includes(name));

    // The control: a walk over no verb would pass.
    expect(silent.length).toBeGreaterThan(reads.length);
    for (const [name, contract] of silent) {
      expect(contract.output, name).toBe(toolNoDataSchema);
    }
  });

  it("answers a summary and nothing to read", async () => {
    const dismissed = await studioToolBus().dispatch(
      makeCtx(["embedding"]),
      "studio.alert.dismiss",
      {},
    );

    // `dismissed.data` is typed `undefined`: the assignment compiles only where the verb says so.
    const data: undefined = dismissed.ok ? dismissed.data : undefined;

    expect(dismissed.ok).toBe(true);
    expect(data).toBeUndefined();
  });
});
