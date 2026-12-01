import { describe, expect, it, vi } from "vite-plus/test";

import type { Zone } from "@mountaya/client";

import { makeApiCtx } from "../../../test/itineraryTestHelpers.js";
import { holds, type Same } from "../../../test/typeProbes.js";
import { toolNoDataSchema } from "../../bus/contracts/shared.js";
import type { StudioToolOutputs } from "../../bus/contracts/studioTools.js";
import type { ToolResult } from "../../bus/rules/types.js";
import { openedOutputSchema } from "../../itinerary/contracts/itinerary.js";
import { type FakeStudioBus, fakeStudioCache, studioToolBus } from "../../testing/studio.js";
import { collectionZonesToolContracts } from "./collection.js";
import { zoneToolContracts } from "./zone.js";

/**
 * What a zones verb ANSWERS, held where it is stated: beside the contracts.
 *
 * The verbs that answer data: a create answers the zone's id with the collections it could not be
 * attached to and whether it opened the zone, and the commit of an edit session answers the id
 * and the collections on a create alone. The opens of a saved zone answer whether they landed, in
 * the schema an itinerary's open states. A reachability preview answers how many bands it
 * painted, where it painted any. A proposal answers whether it landed as one step of the open
 * edit's history. An update and a recompute answer whether a newer write overtook theirs.
 * Every other verb of the topic answers a summary and nothing to read.
 *
 * Most of this is a conditional-type probe, because the claim is about what a reader compiles
 * against. The handler suites beside the handlers dispatch through the checking bus, which is
 * where an answer that leaves its schema is refused. That refusal is the schema's, so the cases
 * that parse an answer by a contract's own `output` hold what the compiler cannot: a member
 * beside the stated ones, and a count that is no whole number of bands.
 */

/** A saved zone as the REST adapter answers one, drawn by hand. */
const savedZone: Zone = {
  created_at: new Date("2026-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: null,
  end_at: null,
  etag: '"d1"',
  geojson: {
    geometry: {
      coordinates: [
        [
          [6, 45],
          [6.1, 45],
          [6.1, 45.1],
          [6, 45],
        ],
      ],
      type: "Polygon",
    },
    properties: {},
    type: "Feature",
  },
  has_unpublished_changes: false,
  id: "zone-1",
  is_private: true,
  level: "warning",
  mode: "polygon",
  name: "Saved closure",
  organization_id: "org-1",
  published_at: null,
  revision: 1,
  source: null,
  start_at: null,
  status: "draft",
  updated_at: new Date("2026-01-01T00:00:00Z"),
};

// The zone handlers bind the REST adapter at module load, so the requests the cases below reach
// are answered here and nothing leaves the process.
vi.mock("../handlers/restZones.js", async () => {
  const actual = await vi.importActual<typeof import("../handlers/restZones.js")>(
    "../handlers/restZones.js",
  );

  return {
    ...actual,
    createZone: async (): Promise<Zone> => ({ ...savedZone, id: "zone-new" }),
    fetchZone: async (): Promise<Zone> => savedZone,
  };
});

/** The bus the probes ask about, declared and never built. */
declare const typedBus: FakeStudioBus;

/** Every verb the zones topic states a contract for. */
type ZonesVerb = keyof typeof zoneToolContracts | keyof typeof collectionZonesToolContracts;

/** The verbs of the topic that answer data on some path. */
type ZonesDataVerb =
  | "studio.zone.create"
  | "studio.zone.editCommit"
  | "studio.zone.editPropose"
  | "studio.zone.openForEdit"
  | "studio.zone.openForView"
  | "studio.zone.reachabilityPreview"
  | "studio.zone.recompute"
  | "studio.zone.update";

/**
 * What a commit that creates answers: the zone's id, and the collections it could not be attached
 * to.
 */
interface ZoneCreated {
  failedCollectionIds: string[];
  zoneId: string;
}

/** What a create answers: a commit's answer, and whether the zone was bound and opened. */
interface ZoneCreatedAndOpened extends ZoneCreated {
  opened: boolean;
}

/** What a proposal answers: whether it landed as one step of the open edit. */
interface ZoneProposed {
  stepped: boolean;
}

const zonesContracts = { ...zoneToolContracts, ...collectionZonesToolContracts };

const ctxOf = () => makeApiCtx(["authenticated", "editor"], fakeStudioCache());

describe("what a zone create answers", () => {
  it("types the id and the failed attaches, on the direct create and on a session's commit", () => {
    type Create = Awaited<ReturnType<typeof typedBus.dispatch<"studio.zone.create">>>;
    type Commit = StudioToolOutputs["studio.zone.editCommit"];

    expect(holds<Same<Create, ToolResult<ZoneCreatedAndOpened>>>(true)).toBe(true);
    // A commit that reshapes a saved zone creates nothing, so its data may be absent.
    expect(holds<Same<Commit, ZoneCreated | undefined>>(true)).toBe(true);
  });

  it("refuses a member the schema does not hold", () => {
    type CreateData = StudioToolOutputs["studio.zone.create"];

    expect(holds<"zoneId" extends keyof CreateData ? true : false>(true)).toBe(true);
    expect(holds<"id" extends keyof CreateData ? true : false>(false)).toBe(false);
    expect(holds<"zone" extends keyof CreateData ? true : false>(false)).toBe(false);
  });

  it("lets a reader take the id after `ok` with no narrowing of its own", async () => {
    const created = await studioToolBus().dispatch(ctxOf(), "studio.zone.create", {
      geojson: savedZone.geojson,
      level: "warning",
      mode: "polygon",
      name: "Closure",
      organizationId: "org-1",
    });

    // Each read compiles only where `data` is a required member typed by the verb.
    const zoneId: string = created.ok ? created.data.zoneId : created.error;
    const failed: readonly string[] = created.ok ? created.data.failedCollectionIds : [];
    const opened: boolean = created.ok ? created.data.opened : false;

    expect(zoneId).toBe("zone-new");
    expect(failed).toEqual([]);
    expect(opened).toBe(true);
  });

  it("holds a create's answer to the id, the failed attaches, `opened` and no other member", () => {
    const { output } = zoneToolContracts["studio.zone.create"];
    const answer = { failedCollectionIds: ["col-a"], opened: false, zoneId: "zone-new" };

    expect(output.safeParse(answer).success).toBe(true);
    // Strict: the compiler lets a member beside the stated ones through a variable.
    expect(output.safeParse({ ...answer, name: "Closure" }).success).toBe(false);
  });

  it("refuses a create's answer that names no zone, and one that does not say whether it opened it", () => {
    const { output } = zoneToolContracts["studio.zone.create"];

    expect(output.safeParse({ failedCollectionIds: [], opened: true }).success).toBe(false);
    expect(output.safeParse({ failedCollectionIds: [], zoneId: "zone-new" }).success).toBe(false);
  });

  it("holds a commit's answer to a create's, or to no data", () => {
    const { output } = zoneToolContracts["studio.zone.editCommit"];
    const answer = { failedCollectionIds: [], zoneId: "zone-new" };

    // A commit that reshapes a saved zone answers a summary alone.
    expect(output.safeParse(undefined).success).toBe(true);
    expect(output.safeParse(answer).success).toBe(true);
    expect(output.safeParse({ ...answer, intent: "create" }).success).toBe(false);
    // `opened` is the direct create's: a commit leaves its session armed on the zone it made.
    expect(output.safeParse({ ...answer, opened: true }).success).toBe(false);
  });
});

describe("what an update and a recompute answer", () => {
  it("types `overtaken`, and no member beside it", () => {
    type Updated = Awaited<ReturnType<typeof typedBus.dispatch<"studio.zone.update">>>;
    type Recomputed = Awaited<ReturnType<typeof typedBus.dispatch<"studio.zone.recompute">>>;

    expect(holds<Same<Updated, ToolResult<{ overtaken: boolean }>>>(true)).toBe(true);
    expect(holds<Same<Recomputed, ToolResult<{ overtaken: boolean }>>>(true)).toBe(true);
  });

  it("states one schema for the two, by identity", () => {
    expect(zoneToolContracts["studio.zone.recompute"].output).toBe(
      zoneToolContracts["studio.zone.update"].output,
    );
  });

  it("holds the answer to `overtaken` and no other member", () => {
    const { output } = zoneToolContracts["studio.zone.update"];

    expect(output.safeParse({ overtaken: false }).success).toBe(true);
    expect(output.safeParse({ overtaken: true }).success).toBe(true);
    expect(output.safeParse(undefined).success).toBe(false);
    expect(output.safeParse({}).success).toBe(false);
    expect(output.safeParse({ overtaken: true, superseded: true }).success).toBe(false);
  });
});

describe("what an open of a saved zone answers", () => {
  it("states the schema an itinerary's open states, by identity", () => {
    expect(zoneToolContracts["studio.zone.openForEdit"].output).toBe(openedOutputSchema);
    expect(zoneToolContracts["studio.zone.openForView"].output).toBe(openedOutputSchema);
  });

  it("types `opened` for the opens of a saved zone, and nothing for the open of the create surface", () => {
    type ForEdit = Awaited<ReturnType<typeof typedBus.dispatch<"studio.zone.openForEdit">>>;
    type ForView = Awaited<ReturnType<typeof typedBus.dispatch<"studio.zone.openForView">>>;
    type Surface = Awaited<ReturnType<typeof typedBus.dispatch<"studio.zone.open">>>;

    expect(holds<Same<ForEdit, ToolResult<{ opened: boolean }>>>(true)).toBe(true);
    expect(holds<Same<ForView, ToolResult<{ opened: boolean }>>>(true)).toBe(true);
    expect(holds<Same<Surface, ToolResult<undefined>>>(true)).toBe(true);
  });

  it("lets a reader take `opened` after `ok` with no narrowing of its own", async () => {
    const viewed = await studioToolBus().dispatch(ctxOf(), "studio.zone.openForView", {
      zoneId: "zone-1",
    });

    const opened: boolean = viewed.ok ? viewed.data.opened : false;

    expect(opened).toBe(true);
  });
});

describe("what a proposal answers", () => {
  it("types `stepped`, and no member beside it", () => {
    type Proposed = Awaited<ReturnType<typeof typedBus.dispatch<"studio.zone.editPropose">>>;
    type ProposedData = StudioToolOutputs["studio.zone.editPropose"];

    expect(holds<Same<Proposed, ToolResult<ZoneProposed>>>(true)).toBe(true);
    expect(holds<"named" extends keyof ProposedData ? true : false>(false)).toBe(false);
  });

  it("lets a reader take each member after `ok` with no narrowing of its own", async () => {
    const proposed = await studioToolBus().dispatch(ctxOf(), "studio.zone.editPropose", {
      geometry: { feature: savedZone.geojson, kind: "feature" },
      level: "warning",
      name: "Closure",
      zoneId: "draft-1",
    });

    const stepped: boolean = proposed.ok ? proposed.data.stepped : true;

    expect(stepped).toBe(false);
  });

  it("holds the answer to its one member and no other", () => {
    const { output } = zoneToolContracts["studio.zone.editPropose"];

    expect(output.safeParse({ stepped: false }).success).toBe(true);
    expect(output.safeParse(undefined).success).toBe(false);
    // The member is stated: an answer that leaves it out tells its reader nothing of it.
    expect(output.safeParse({}).success).toBe(false);
    expect(output.safeParse({ named: true, stepped: false }).success).toBe(false);
  });
});

describe("what a reachability preview answers", () => {
  it("types a count that may be absent", () => {
    type Preview = StudioToolOutputs["studio.zone.reachabilityPreview"];

    expect(holds<Same<Preview, { count: number } | undefined>>(true)).toBe(true);
    expect(holds<"bands" extends keyof NonNullable<Preview> ? true : false>(false)).toBe(false);
  });

  it("answers no data for a clear, which a reader tests for", async () => {
    const cleared = await studioToolBus().dispatch(ctxOf(), "studio.zone.reachabilityPreview", {
      activity: "hiking-and-trail",
      level: "warning",
      location: [6, 45],
      ranges: [],
      rangeType: "time",
    });

    // `data` is an optional member here, so the read is `data?.count`.
    const count: number | undefined = cleared.ok ? cleared.data?.count : undefined;

    expect(cleared.ok).toBe(true);
    expect(count).toBeUndefined();
  });

  it("accepts a count of bands, and no data", () => {
    const { output } = zoneToolContracts["studio.zone.reachabilityPreview"];

    // A clear paints no band and an overtaken preview is dropped: each answers a summary alone.
    expect(output.safeParse(undefined).success).toBe(true);
    expect(output.safeParse({ count: 0 }).success).toBe(true);
    expect(output.safeParse({ count: 3 }).success).toBe(true);
  });

  it.each([
    ["a negative count", { count: -1 }],
    ["a fractional count", { count: 1.5 }],
    ["a member beside the count", { bands: [], count: 3 }],
  ] as const)("refuses %s", (refused, answer) => {
    const { output } = zoneToolContracts["studio.zone.reachabilityPreview"];

    expect(output.safeParse(answer).success, refused).toBe(false);
  });
});

describe("what every other zones verb answers", () => {
  it("types the data of each as `undefined`", () => {
    type Silent = StudioToolOutputs[Exclude<ZonesVerb, ZonesDataVerb>];

    // One probe over the union: a verb of the topic that states data, or none yet, widens it.
    expect(holds<Same<Silent, undefined>>(true)).toBe(true);
  });

  it("states the shared no-data schema, and no schema of its own", () => {
    const withData: readonly string[] = [
      "studio.zone.create",
      "studio.zone.editCommit",
      "studio.zone.editPropose",
      "studio.zone.openForEdit",
      "studio.zone.openForView",
      "studio.zone.reachabilityPreview",
      "studio.zone.recompute",
      "studio.zone.update",
    ];
    const silent = Object.entries(zonesContracts).filter(([name]) => !withData.includes(name));

    // The control: a walk over no verb would pass.
    expect(silent.length).toBeGreaterThan(withData.length);
    for (const [name, contract] of silent) {
      expect(contract.output, name).toBe(toolNoDataSchema);
    }
  });
});
