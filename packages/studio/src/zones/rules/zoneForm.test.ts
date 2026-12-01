import type { Polygon } from "geojson";
import { describe, expect, test } from "vite-plus/test";

import { createUiStore, selectZoneEditDirty } from "../../chrome/stores/uiStore.js";
import type { Zone, ZoneSource } from "../../rules/types.js";
import { frStudioStrings } from "../../strings/fr/rules/fr.js";
import { enStrings } from "../../strings/rules/en.js";
import {
  isZoneGeometryDirty,
  isZoneMetadataDirty,
  isZoneSourceDirty,
  isZoneWindowInvalid,
  ZONE_PREVIEW_DEBOUNCE_MS,
  type ZoneAutoNameInput,
  type ZoneSaveInput,
  zoneAutoName,
  zoneDescriptionSchema,
  zoneNameSchema,
  zoneSaveRequest,
  zoneSourceQuery,
} from "./zoneForm.js";

test("a zone name is 2 to 30 characters once trimmed", () => {
  // The rule every name in the studio follows, applied after the trim, so padding never
  // lets a one-character name through and never pushes a thirty-character one over.
  expect(zoneNameSchema.safeParse("  N  ").success).toBe(false);
  expect(zoneNameSchema.safeParse("No").success).toBe(true);
  expect(zoneNameSchema.safeParse(`  ${"a".repeat(30)}  `).success).toBe(true);
  expect(zoneNameSchema.safeParse("a".repeat(31)).success).toBe(false);
  expect(zoneNameSchema.parse("  Couloir Nord  ")).toBe("Couloir Nord");
});

test("a zone description is optional text of at most 100 characters", () => {
  // Empty is valid: a zone need not carry a description, and an update clears one with text
  // that trims to nothing.
  expect(zoneDescriptionSchema.safeParse("").success).toBe(true);
  expect(zoneDescriptionSchema.parse("   ")).toBe("");
  expect(zoneDescriptionSchema.safeParse("a".repeat(100)).success).toBe(true);
  expect(zoneDescriptionSchema.safeParse("a".repeat(101)).success).toBe(false);
});

test("a preview waits six tenths of a second for the parameters to hold still", () => {
  // Pinned because the figure is a cost decision: every preview is a metered isochrones call,
  // and the budget is typed one keystroke at a time.
  expect(ZONE_PREVIEW_DEBOUNCE_MS).toBe(600);
});

/** A square the cases draw, and a second one a reshape away from it. */
const square: Polygon = {
  coordinates: [
    [
      [6, 45],
      [6.1, 45],
      [6.1, 45.1],
      [6, 45],
    ],
  ],
  type: "Polygon",
};

const reshaped: Polygon = {
  coordinates: [
    [
      [7, 45],
      [7.1, 45],
      [7.1, 45.1],
      [7, 45],
    ],
  ],
  type: "Polygon",
};

/** The reachability query the cases persist. */
const query: ZoneSource = {
  activity: "hiking-and-trail",
  kind: "isochrones",
  location: [6, 45],
  range: 5000,
  range_type: "distance",
};

describe("zoneAutoName", () => {
  /** The input a reachability create hands over, with one member replaced per case. */
  const input = (overrides: Partial<ZoneAutoNameInput> = {}): ZoneAutoNameInput => ({
    activityName: "Hiking",
    language: "en",
    method: "reachability",
    proposedName: null,
    range: 5000,
    rangeType: "distance",
    strings: enStrings.zoneForm,
    ...overrides,
  });

  test("a proposal's name wins over everything the parameters would say", () => {
    expect(zoneAutoName(input({ proposedName: "Avalanche slope" }))).toBe("Avalanche slope");
    expect(zoneAutoName(input({ method: "draw", proposedName: "Avalanche slope" }))).toBe(
      "Avalanche slope",
    );
  });

  test("a drawn zone follows no name, so the field is cleared", () => {
    expect(zoneAutoName(input({ method: "draw" }))).toBe("");
  });

  test("a reachability zone whose activity is not resolved yet has nothing to follow", () => {
    expect(zoneAutoName(input({ activityName: null }))).toBeNull();
  });

  test("a distance budget reads in whole kilometers, and in meters otherwise", () => {
    expect(zoneAutoName(input({ range: 5000 }))).toBe("5 km by hiking");
    expect(zoneAutoName(input({ range: 1000 }))).toBe("1 km by hiking");
    expect(zoneAutoName(input({ range: 2500 }))).toBe("2500 m by hiking");
    expect(zoneAutoName(input({ range: 999.4 }))).toBe("999 m by hiking");
  });

  test("a budget that rounds to a whole larger unit reads in that unit", () => {
    // The figure is rounded first and the unit chosen from what it rounds to, so no budget
    // reads as sixty minutes or as a thousand meters.
    expect(zoneAutoName(input({ range: 999.6 }))).toBe("1 km by hiking");
    expect(zoneAutoName(input({ range: 1999.5 }))).toBe("2 km by hiking");
    expect(zoneAutoName(input({ range: 3599, rangeType: "time" }))).toBe("1 h by hiking");
    expect(zoneAutoName(input({ range: 3570, rangeType: "time" }))).toBe("1 h by hiking");
    expect(zoneAutoName(input({ range: 7190, rangeType: "time" }))).toBe("2 h by hiking");
    expect(zoneAutoName(input({ range: 3569, rangeType: "time" }))).toBe("59 min by hiking");
  });

  test("a time budget reads in whole hours, and in minutes otherwise", () => {
    expect(zoneAutoName(input({ range: 3600, rangeType: "time" }))).toBe("1 h by hiking");
    expect(zoneAutoName(input({ range: 7200, rangeType: "time" }))).toBe("2 h by hiking");
    expect(zoneAutoName(input({ range: 1800, rangeType: "time" }))).toBe("30 min by hiking");
    expect(zoneAutoName(input({ range: 5400, rangeType: "time" }))).toBe("90 min by hiking");
  });

  test("the phrase is written in the reader's language", () => {
    expect(
      zoneAutoName(
        input({ activityName: "Randonnée", language: "fr", strings: frStudioStrings.zoneForm }),
      ),
    ).toBe("5 km en randonnée");
  });

  test("a phrase past the name's ceiling is cut back to its last whole word", () => {
    const name = zoneAutoName(input({ activityName: "Ski mountaineering and splitboarding" }));

    expect(name).toBe("5 km by ski mountaineering and");
    expect(zoneNameSchema.safeParse(name).success).toBe(true);
  });
});

describe("isZoneMetadataDirty", () => {
  const saved = {
    description: "Saved closure",
    end_at: null,
    level: "warning",
    name: "Col closure",
    start_at: new Date("2026-03-01T08:00:00Z"),
  } satisfies Pick<Zone, "description" | "end_at" | "level" | "name" | "start_at">;

  const fields = {
    description: "Saved closure",
    endAt: null,
    level: "warning",
    name: "Col closure",
    startAt: new Date("2026-03-01T08:00:00Z"),
  } as const;

  test("fields that say what the zone says are clean, whatever padding they carry", () => {
    expect(isZoneMetadataDirty(fields, saved)).toBe(false);
    expect(
      isZoneMetadataDirty(
        { ...fields, description: " Saved closure ", name: "  Col closure " },
        saved,
      ),
    ).toBe(false);
  });

  test("a bound compares by its instant, so the same moment picked again is clean", () => {
    // Two Date objects for one instant: an identity compare would arm Save for nothing.
    expect(isZoneMetadataDirty(fields, saved)).toBe(false);
    expect(
      isZoneMetadataDirty({ ...fields, startAt: new Date("2026-03-01T09:00:00Z") }, saved),
    ).toBe(true);
    expect(isZoneMetadataDirty({ ...fields, startAt: null }, saved)).toBe(true);
    expect(isZoneMetadataDirty({ ...fields, endAt: new Date("2026-03-02T08:00:00Z") }, saved)).toBe(
      true,
    );
  });

  test("a name, a description or a severity that moved is dirty", () => {
    expect(isZoneMetadataDirty({ ...fields, name: "Col closed" }, saved)).toBe(true);
    expect(isZoneMetadataDirty({ ...fields, description: "" }, saved)).toBe(true);
    expect(isZoneMetadataDirty({ ...fields, level: "danger" }, saved)).toBe(true);
  });

  test("a description that trims to nothing matches a zone that has none", () => {
    const bare = { ...saved, description: null };

    expect(isZoneMetadataDirty({ ...fields, description: "" }, bare)).toBe(false);
    expect(isZoneMetadataDirty({ ...fields, description: "   " }, bare)).toBe(false);
    expect(isZoneMetadataDirty({ ...fields, description: "Closed" }, bare)).toBe(true);
  });
});

describe("zoneSourceQuery", () => {
  const input = {
    activitySlug: "hiking-and-trail",
    method: "reachability",
    origin: [6, 45],
    range: 1800,
    rangeType: "time",
    speedKmh: 4,
  } as const;

  test("is the isochrones query the fields state", () => {
    expect(zoneSourceQuery(input)).toEqual({
      activity: "hiking-and-trail",
      kind: "isochrones",
      location: [6, 45],
      range: 1800,
      range_type: "time",
      speed: 4,
    });
  });

  test("leaves the pace out beside a distance budget, which the wire refuses it with", () => {
    expect(
      zoneSourceQuery({ ...input, range: 5000, rangeType: "distance" })?.speed,
    ).toBeUndefined();
    expect(zoneSourceQuery({ ...input, speedKmh: null })?.speed).toBeUndefined();
  });

  test("is null for a drawn zone, and until an origin and an activity are both set", () => {
    expect(zoneSourceQuery({ ...input, method: "draw" })).toBeNull();
    expect(zoneSourceQuery({ ...input, origin: null })).toBeNull();
    expect(zoneSourceQuery({ ...input, activitySlug: null })).toBeNull();
  });
});

describe("isZoneSourceDirty", () => {
  test("a query that states what the zone is stored with is clean", () => {
    expect(isZoneSourceDirty({ ...query }, query)).toBe(false);
    // An omitted pace and no pace are one answer.
    expect(isZoneSourceDirty({ ...query, speed: undefined }, query)).toBe(false);
  });

  test("any parameter that moved is dirty", () => {
    expect(isZoneSourceDirty({ ...query, range: 8000 }, query)).toBe(true);
    expect(isZoneSourceDirty({ ...query, range_type: "time" }, query)).toBe(true);
    expect(isZoneSourceDirty({ ...query, activity: "road-cycling" }, query)).toBe(true);
    expect(isZoneSourceDirty({ ...query, speed: 5 }, query)).toBe(true);
    expect(isZoneSourceDirty({ ...query, location: [6.5, 45] }, query)).toBe(true);
    expect(isZoneSourceDirty({ ...query, location: [6, 45.5] }, query)).toBe(true);
  });

  test("a drawn zone, and a query not resolved yet, are never dirty", () => {
    expect(isZoneSourceDirty(query, null)).toBe(false);
    expect(isZoneSourceDirty(null, query)).toBe(false);
  });
});

describe("isZoneWindowInvalid", () => {
  test("only a start strictly after its end is contradictory", () => {
    const early = new Date("2026-03-01T08:00:00Z");
    const late = new Date("2026-03-02T08:00:00Z");

    expect(isZoneWindowInvalid(late, early)).toBe(true);
    expect(isZoneWindowInvalid(early, late)).toBe(false);
    expect(isZoneWindowInvalid(early, new Date(early))).toBe(false);
  });

  test("an absent bound is no bound, so a window with one never fails", () => {
    const moment = new Date("2026-03-01T08:00:00Z");

    expect(isZoneWindowInvalid(null, null)).toBe(false);
    expect(isZoneWindowInvalid(moment, null)).toBe(false);
    expect(isZoneWindowInvalid(null, moment)).toBe(false);
  });
});

describe("isZoneGeometryDirty", () => {
  test("agrees with the store's own selector in every state a session takes", () => {
    // The store's selector takes the whole UI state, and the engine reads this rule so that
    // `@mountaya/studio/engines` does not carry the store. The two must never disagree.
    const store = createUiStore();
    const agree = (expected: boolean) => {
      const state = store.getState();

      expect(isZoneGeometryDirty(state.zoneEditSession)).toBe(expected);
      expect(selectZoneEditDirty(state)).toBe(expected);
    };

    // No session.
    agree(false);

    // A fresh create: dirty once a shape is drawn.
    store
      .getState()
      .beginZoneEdit({ intent: "create", level: "info", mode: "polygon", zoneId: "z-1" });
    agree(false);
    store.getState().pushZoneDraft(square);
    agree(true);
    store.getState().cancelZoneEdit();

    // An edit of a saved shape: dirty while the draft diverges from it.
    store.getState().beginZoneEdit({
      intent: "edit",
      level: "info",
      mode: "polygon",
      seedGeometry: square,
      zoneId: "z-1",
    });
    agree(false);
    store.getState().pushZoneDraft(reshaped);
    agree(true);
    store.getState().pushZoneDraft(square);
    agree(false);
  });
});

describe("zoneSaveRequest", () => {
  const fields: ZoneSaveInput["fields"] = {
    collectionIds: ["col-1"],
    description: "  Closed for the season  ",
    endAt: new Date("2026-04-01T08:00:00Z"),
    level: "danger",
    name: "  North couloir  ",
    organizationId: "org-root",
    startAt: new Date("2026-03-01T08:00:00Z"),
  };

  /** The input of a drawn create with nothing armed, with members replaced per case. */
  const input = (overrides: Partial<ZoneSaveInput> = {}): ZoneSaveInput => ({
    canEdit: true,
    fields,
    method: "draw",
    session: null,
    source: null,
    zone: null,
    ...overrides,
  });

  const bound = { id: "zone-1", source: null };

  test("an armed create wins over a reachability create's query", () => {
    // A proposal that joined a reachability create holds the shape, and the query it came from,
    // on the session: Save commits that draft, not the form's bands.
    const request = zoneSaveRequest(
      input({
        method: "reachability",
        session: { intent: "create", organizationId: null, zoneId: "draft-1" },
        source: query,
      }),
    );

    expect(request?.name).toBe("studio.zone.editCommit");
    expect(request?.input).toMatchObject({ intent: "create", zoneId: "draft-1" });
  });

  test("a reachability create persists the query, never a polygon", () => {
    expect(zoneSaveRequest(input({ method: "reachability", source: query }))).toEqual({
      input: {
        collectionIds: ["col-1"],
        description: "Closed for the season",
        endAt: fields.endAt,
        level: "danger",
        mode: "polygon",
        name: "North couloir",
        organizationId: "org-root",
        source: query,
        startAt: fields.startAt,
      },
      name: "studio.zone.create",
    });
  });

  test("a reachability create with no query resolved sends nothing", () => {
    expect(zoneSaveRequest(input({ method: "reachability" }))).toBeNull();
  });

  test("a create leaves out what it has none of: a description, collections, an organization", () => {
    const request = zoneSaveRequest(
      input({
        fields: { ...fields, collectionIds: [], description: "   ", organizationId: null },
        method: "reachability",
        source: query,
      }),
    );

    expect(request?.input).toMatchObject({ name: "North couloir" });
    expect(request?.input).toHaveProperty("collectionIds", undefined);
    expect(request?.input).toHaveProperty("description", undefined);
    expect(request?.input).toHaveProperty("organizationId", undefined);
  });

  test("an armed create commits its session with the whole new-zone payload", () => {
    const session = { intent: "create", organizationId: "org-session", zoneId: "draft-1" } as const;

    expect(zoneSaveRequest(input({ session }))).toEqual({
      input: {
        collectionIds: ["col-1"],
        description: "Closed for the season",
        endAt: fields.endAt,
        intent: "create",
        name: "North couloir",
        // The organization the session was armed under wins over the field.
        organizationId: "org-session",
        startAt: fields.startAt,
        zoneId: "draft-1",
      },
      name: "studio.zone.editCommit",
    });
    expect(
      zoneSaveRequest(input({ session: { ...session, organizationId: null } }))?.input,
    ).toMatchObject({ organizationId: "org-root" });
  });

  test("an armed edit commits its session with the metadata, and clears an emptied description", () => {
    const session = { intent: "edit", organizationId: null, zoneId: "zone-1" } as const;

    expect(zoneSaveRequest(input({ session, zone: bound }))).toEqual({
      input: {
        description: "Closed for the season",
        endAt: fields.endAt,
        intent: "edit",
        name: "North couloir",
        startAt: fields.startAt,
        zoneId: "zone-1",
      },
      name: "studio.zone.editCommit",
    });
    expect(
      zoneSaveRequest(input({ fields: { ...fields, description: " " }, session, zone: bound }))
        ?.input,
    ).toMatchObject({ description: null });
  });

  test("an unarmed edit updates the metadata alone while the query stands", () => {
    const zone = { id: "zone-1", source: query };

    expect(zoneSaveRequest(input({ method: "reachability", source: { ...query }, zone }))).toEqual({
      input: {
        description: "Closed for the season",
        endAt: fields.endAt,
        level: "danger",
        name: "North couloir",
        source: undefined,
        startAt: fields.startAt,
        zoneId: "zone-1",
      },
      name: "studio.zone.update",
    });
  });

  test("an unarmed edit re-sends the query once a parameter moved, so the shape is recomputed", () => {
    const zone = { id: "zone-1", source: query };
    const moved = { ...query, range: 8000 };

    expect(
      zoneSaveRequest(input({ method: "reachability", source: moved, zone }))?.input,
    ).toMatchObject({ source: moved, zoneId: "zone-1" });
  });

  test("a query that moved keeps the stored provenance the form does not edit", () => {
    const stored = { ...query, context: { run: "r1" }, ranges: [query.range, 8000] };
    const zone = { id: "zone-1", source: stored };

    // A pace moved: the band is still one of the set the zone was created alongside.
    const paced = { ...query, range_type: "time" as const, speed: 6 };
    expect(
      zoneSaveRequest(
        input({
          method: "reachability",
          source: paced,
          zone: { id: "zone-1", source: { ...stored, range_type: "time" } },
        }),
      )?.input,
    ).toMatchObject({ source: { ...paced, context: { run: "r1" }, ranges: [query.range, 8000] } });

    // A budget on another band of the set: the context and the set are carried.
    expect(
      zoneSaveRequest(input({ method: "reachability", source: { ...query, range: 8000 }, zone }))
        ?.input,
    ).toMatchObject({
      source: { context: { run: "r1" }, range: 8000, ranges: [query.range, 8000] },
    });
  });

  test("a budget that leaves the stored band set leaves the set behind, and keeps the context", () => {
    // The tools refuse a band that is not one of the set it claims, so the set is not carried
    // onto a budget it never held.
    const stored = { ...query, context: { run: "r1" }, ranges: [query.range, 8000] };
    const zone = { id: "zone-1", source: stored };

    const request = zoneSaveRequest(
      input({ method: "reachability", source: { ...query, range: 6500 }, zone }),
    );

    expect(request?.name).toBe("studio.zone.update");
    expect(request?.input).toMatchObject({ source: { context: { run: "r1" }, range: 6500 } });
    expect(
      request?.name === "studio.zone.update" ? request.input.source?.ranges : null,
    ).toBeUndefined();
  });

  test("a switch of measure leaves the stored band set behind, whatever number the budget reads", () => {
    // The bands are counted in the stored measure: the same number in the other measure is no
    // band of the set.
    const stored: ZoneSource = {
      ...query,
      context: { run: "r1" },
      range: 1800,
      range_type: "time",
      ranges: [1800, 3600],
    };
    const zone = { id: "zone-1", source: stored };

    const request = zoneSaveRequest(
      input({
        method: "reachability",
        source: { ...query, range: 1800, range_type: "distance" },
        zone,
      }),
    );

    expect(request?.name).toBe("studio.zone.update");
    expect(request?.input).toMatchObject({
      source: { context: { run: "r1" }, range: 1800, range_type: "distance" },
    });
    expect(
      request?.name === "studio.zone.update" ? request.input.source?.ranges : null,
    ).toBeUndefined();
  });

  test("an unarmed edit by a reader who may not edit sends nothing", () => {
    expect(zoneSaveRequest(input({ canEdit: false, zone: bound }))).toBeNull();
  });

  test("a drawn create with nothing armed has nothing to save", () => {
    expect(zoneSaveRequest(input())).toBeNull();
  });
});
