import { describe, expect, test } from "vite-plus/test";
import { z } from "zod";

import type { RangeType } from "@mountaya/client";

import { holds } from "../../../test/typeProbes.js";
import { renderInputSchema } from "../../bus/rules/inputSchema.js";
import type { ZoneRangeType } from "./zone.js";
import { zoneToolContracts } from "./zone.js";

/**
 * The zone tools' inputs, parsed directly: what each boundary takes and what it refuses, with no
 * bus and no handler behind it.
 */

/** Equals is `true` only when A and B are assignable to each other, member for member. */
type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

const update = zoneToolContracts["studio.zone.update"].input;
const create = zoneToolContracts["studio.zone.create"].input;
const commit = zoneToolContracts["studio.zone.editCommit"].input;
const propose = zoneToolContracts["studio.zone.editPropose"].input;
const begin = zoneToolContracts["studio.zone.editBegin"].input;

const ring = [
  [6, 45],
  [6.1, 45],
  [6.1, 45.1],
  [6, 45],
];

const polygon = { coordinates: [ring], type: "Polygon" };

describe("a bound of a zone's window", () => {
  test.each([
    ["a boolean", true],
    ["a number of seconds", 1_767_225_600],
    ["a number of milliseconds", 1_767_225_600_000],
    ["digits alone", "12"],
    ["a month and a day in words", "March 7"],
    ["a date with no time", "2026-03-07"],
    ["text that is no date", "not a date"],
    ["a date object that holds no instant", new Date("not a date")],
  ])("is refused as %s", (_what, value) => {
    expect(update.safeParse({ startAt: value, zoneId: "zone-1" }).success).toBe(false);
    expect(update.safeParse({ endAt: value, zoneId: "zone-1" }).success).toBe(false);
  });

  test("is taken as an RFC 3339 timestamp, with a Z or an offset, and lands as its instant", () => {
    const parsed = update.parse({
      endAt: "2026-03-07T12:30:00+02:00",
      startAt: "2026-03-07T08:00:00Z",
      zoneId: "zone-1",
    });

    expect(parsed.startAt).toEqual(new Date("2026-03-07T08:00:00Z"));
    expect(parsed.endAt).toEqual(new Date("2026-03-07T10:30:00Z"));
  });

  test("is taken as the local date and time a form field states, read in the runtime's zone", () => {
    const parsed = update.parse({ startAt: "2026-03-07T10:30", zoneId: "zone-1" });

    expect(parsed.startAt).toEqual(new Date(2026, 2, 7, 10, 30));
  });

  test("is taken as a Date, and as null for no bound", () => {
    const start = new Date("2026-03-07T08:00:00Z");

    const parsed = update.parse({ endAt: null, startAt: start, zoneId: "zone-1" });

    expect(parsed.startAt).toEqual(start);
    expect(parsed.endAt).toBeNull();
  });

  test("is held the same way by the create and by both arms of the commit", () => {
    const base = { level: "info", mode: "polygon", name: "North face" };
    const drawn = { ...base, geojson: { geometry: polygon, type: "Feature" } };

    expect(create.safeParse({ ...drawn, startAt: 1_767_225_600 }).success).toBe(false);
    expect(create.safeParse({ ...drawn, startAt: "2026-03-07T08:00:00Z" }).success).toBe(true);
    expect(
      commit.safeParse({ endAt: "12", intent: "create", name: "North face", zoneId: "z" }).success,
    ).toBe(false);
    expect(commit.safeParse({ endAt: true, intent: "edit", zoneId: "z" }).success).toBe(false);
  });

  test("still refuses a window whose start is after its end, whichever form each bound takes", () => {
    const parsed = update.safeParse({
      endAt: "2026-03-07T08:00:00Z",
      startAt: new Date("2026-03-08T08:00:00Z"),
      zoneId: "zone-1",
    });

    expect(parsed.success).toBe(false);
    // The refusal is filed against the end, the field a form flags.
    expect(parsed.success ? [] : parsed.error.issues.map((issue) => issue.path)).toEqual([
      ["endAt"],
    ]);
  });

  test.each([
    ["text that is no timestamp", "March 7"],
    ["a number", 1_767_225_600],
    ["a date object that holds no instant", new Date("not a date")],
  ])("refused as %s, says what form a bound takes", (_what, value) => {
    const refusals = [
      update.safeParse({ startAt: value, zoneId: "zone-1" }),
      commit.safeParse({ endAt: value, intent: "edit", zoneId: "zone-1" }),
    ];

    for (const parsed of refusals) {
      expect(parsed.success ? [] : parsed.error.issues.map((issue) => issue.message)).toEqual([
        "a window bound is a Date or an RFC 3339 date and time such as 2026-03-07T08:00:00Z",
      ]);
    }
  });

  test("states its form in the schema a manifest renders, on every tool that takes one", () => {
    // Rendered as the bus renders an input: the side a caller sends, a Date as any value.
    const rendered = [update, create, commit].map((input) =>
      JSON.stringify(z.toJSONSchema(input, { io: "input", unrepresentable: "any" })),
    );

    for (const schema of rendered) {
      expect(schema).toContain("an RFC 3339 date and time such as 2026-03-07T08:00:00Z");
    }
  });
});

describe("a zone's geometry at the boundary", () => {
  const proposal = (geometry: unknown) => ({
    geometry: { feature: { geometry, type: "Feature" }, kind: "feature" },
    level: "info",
    zoneId: "zone-1",
  });

  test("a proposal's Polygon with no coordinates is refused", () => {
    expect(propose.safeParse(proposal({ type: "Polygon" })).success).toBe(false);
    expect(propose.safeParse(proposal({ coordinates: [], type: "Polygon" })).success).toBe(false);
  });

  test.each([
    ["a ring short of four positions", [ring.slice(0, 3)]],
    ["a ring that is no list", ["ring"]],
    ["a position short of two numbers", [[[6], [6.1, 45], [6.1, 45.1], [6]]]],
    [
      "a position that holds no number",
      [
        [
          ["6", "45"],
          [6.1, 45],
          [6.1, 45.1],
          ["6", "45"],
        ],
      ],
    ],
    [
      "a position that is not finite",
      [
        [
          [Number.NaN, 45],
          [6.1, 45],
          [6.1, 45.1],
          [6, 45],
        ],
      ],
    ],
  ])("a Polygon with %s is refused", (_what, coordinates) => {
    expect(propose.safeParse(proposal({ coordinates, type: "Polygon" })).success).toBe(false);
  });

  test("a closed ring of four positions is taken, with a hole or an altitude beside it", () => {
    const withAltitude = ring.map(([lng, lat]) => [lng, lat, 1200]);

    expect(propose.safeParse(proposal(polygon)).success).toBe(true);
    expect(
      propose.safeParse(proposal({ coordinates: [ring, withAltitude], type: "Polygon" })).success,
    ).toBe(true);
  });

  test("the draw's seed and a create's Feature are held to the same shape", () => {
    const session = { intent: "edit", level: "info", mode: "polygon", zoneId: "zone-1" };
    const zone = { level: "info", mode: "polygon", name: "North face" };

    expect(begin.safeParse({ ...session, seedGeometry: { type: "Polygon" } }).success).toBe(false);
    expect(begin.safeParse({ ...session, seedGeometry: polygon }).success).toBe(true);
    expect(
      create.safeParse({ ...zone, geojson: { geometry: { type: "Polygon" }, type: "Feature" } })
        .success,
    ).toBe(false);
  });

  test("a refused geometry says what shape a zone takes, at the member that holds it", () => {
    const sentence =
      "a zone geometry is a GeoJSON Polygon whose `coordinates` hold at least one ring, each " +
      "ring four or more [longitude, latitude] positions, the last repeating the first";
    const session = { intent: "edit", level: "info", mode: "polygon", zoneId: "zone-1" };

    const proposed = propose.safeParse(proposal({ type: "Polygon" }));
    const begun = begin.safeParse({
      ...session,
      seedGeometry: { coordinates: [], type: "Polygon" },
    });

    expect(proposed.success ? [] : proposed.error.issues).toMatchObject([
      { message: sentence, path: ["geometry", "feature", "geometry"] },
    ]);
    expect(begun.success ? [] : begun.error.issues).toMatchObject([
      { message: sentence, path: ["seedGeometry"] },
    ]);
  });
});

describe("the words a zone tool is described in", () => {
  test("no description holds an em dash", () => {
    const withOne = Object.entries(zoneToolContracts)
      .filter(([, contract]) => contract.description.includes("\u2014"))
      .map(([name]) => name);

    expect(withOne).toEqual([]);
  });

  test("the tools that take a window say what form a bound takes", () => {
    expect(zoneToolContracts["studio.zone.create"].description).toContain("RFC 3339");
    expect(zoneToolContracts["studio.zone.update"].description).toContain("RFC 3339");
  });
});

describe("ZoneRangeType", () => {
  test("is the contract's measure of a reachability band, member for member", () => {
    holds<Equals<ZoneRangeType, RangeType>>(true);

    const measures: readonly ZoneRangeType[] = ["time", "distance"];
    for (const rangeType of measures) {
      expect(
        zoneToolContracts["studio.zone.reachabilityPreview"].input.safeParse({
          activity: "running",
          level: "info",
          location: [6, 45],
          ranges: [600],
          rangeType,
        }).success,
      ).toBe(true);
    }
  });
});

describe("a window bound as a manifest renders it", () => {
  /** renderedBounds is every `startAt` and `endAt` a tool's rendered input states. */
  const renderedBounds = (
    name: "studio.zone.create" | "studio.zone.editCommit" | "studio.zone.update",
  ) => {
    const rendered = renderInputSchema(zoneToolContracts[name].input);
    const shapes = rendered.anyOf ?? rendered.oneOf ?? [rendered];

    return shapes.flatMap((shape) =>
      typeof shape === "object" ? [shape.properties?.startAt, shape.properties?.endAt] : [],
    );
  };

  test.each(["studio.zone.create", "studio.zone.editCommit", "studio.zone.update"] as const)(
    "%s states each bound as text with the form to write, and no pattern",
    (name) => {
      const bounds = renderedBounds(name);

      expect(bounds.length).toBeGreaterThan(0);
      for (const bound of bounds) {
        const text = JSON.stringify(bound);

        expect(bound).toMatchObject({
          anyOf: [
            {
              description: "an RFC 3339 date and time such as 2026-03-07T08:00:00Z",
              type: "string",
            },
            { type: "null" },
          ],
        });
        // The description states the form. Zod's own date-time pattern says it again in some
        // four hundred characters, once a bound, on every request a model is sent.
        expect(text).not.toContain("pattern");
        expect(text.length).toBeLessThan(160);
      }
    },
  );

  test("the text a bound takes is held as before: a zone or none, and nothing that is no date and time", () => {
    const boundOf = (startAt: unknown) => update.safeParse({ startAt, zoneId: "zone-1" });

    expect(boundOf("2026-03-07T08:00:00Z").success).toBe(true);
    expect(boundOf("2026-03-07T08:00:00+01:00").success).toBe(true);
    expect(boundOf("2026-03-07T08:00").success).toBe(true);
    expect(boundOf("2026-02-30T08:00:00Z").success).toBe(false);
    expect(boundOf("2026-03-07").success).toBe(false);
    expect(boundOf("March 7").success).toBe(false);
    expect(boundOf(1_767_225_600).success).toBe(false);
    const parsed = boundOf("2026-03-07T08:00:00Z");
    expect(parsed.success ? parsed.data.startAt : null).toEqual(new Date("2026-03-07T08:00:00Z"));
  });
});

describe("the refusals a zone tool's description names", () => {
  test.each([
    "studio.zone.open",
    "studio.zone.createBegin",
    "studio.zone.editBegin",
    "studio.zone.editPropose",
    "studio.zone.openForEdit",
    "studio.zone.openForView",
  ] as const)("%s says it answers edit-in-progress over an armed edit", (name) => {
    expect(zoneToolContracts[name].description).toContain("`edit-in-progress`");
  });

  test.each([
    "studio.zone.editBegin",
    "studio.zone.editPropose",
    "studio.zone.openForEdit",
  ] as const)("%s says it answers collab-locked for a zone a collaborator edits", (name) => {
    expect(zoneToolContracts[name].description).toContain("`collab-locked`");
  });

  test("a proposal's description says which id reshapes a saved zone, and the tool that opens one", () => {
    const { description } = zoneToolContracts["studio.zone.editPropose"];

    // The step comes first: an id of a saved zone that is not open proposes a second zone.
    expect(description).toContain(
      "open it with studio.zone.openForEdit first, then pass the `zoneId` of the zone that is open",
    );
    expect(description).toContain(
      "Any other `zoneId`, a saved zone that is not open included, proposes a new zone.",
    );
  });

  test("a proposal's description says it fills every field as one step, which Undo takes back", () => {
    const { description } = zoneToolContracts["studio.zone.editPropose"];

    expect(description).toContain(
      "the proposal fills its shape, its severity, its name and its organization as one step",
    );
    expect(description).toContain("`stepped` is then true");
    expect(description).toContain("Undo takes the whole proposal back");
    // Nothing of the user's holds a proposal back, so no sentence says it does.
    expect(description).not.toContain("stands");
    expect(description).not.toContain("`named`");
  });

  test("the undo and the redo of a zone edit say they take back what a proposal set", () => {
    for (const name of ["studio.zone.editUndo", "studio.zone.editRedo"] as const) {
      expect(zoneToolContracts[name].description).toContain(
        "its shape, and the name, severity and organization a proposal set with it",
      );
    }
  });

  test.each(["studio.zone.update", "studio.zone.recompute"] as const)(
    "%s says what `overtaken` means",
    (name) => {
      expect(zoneToolContracts[name].description).toContain(
        "`overtaken` in the answer is true when a newer write of the zone answered first",
      );
    },
  );

  test("a create's description says `opened` tells a zone opened from one left closed", () => {
    expect(zoneToolContracts["studio.zone.create"].description).toContain(
      "`opened` in the answer says which",
    );
  });
});

describe("how a zone's shape is stated", () => {
  const feature = { geometry: polygon, type: "Feature" };
  const source = {
    activity: "hiking-and-trail",
    kind: "isochrones",
    location: [6.86, 45.83],
    range: 1800,
    range_type: "time",
  };
  const named = { level: "info", mode: "polygon", name: "Col closure" };

  test("a create takes a drawn feature or a reachability source, and exactly one of them", () => {
    expect(create.safeParse({ ...named, geojson: feature }).success).toBe(true);
    expect(create.safeParse({ ...named, source }).success).toBe(true);

    const both = create.safeParse({ ...named, geojson: feature, source });
    const neither = create.safeParse(named);

    expect(both.success ? [] : both.error.issues.map((issue) => issue.path)).toEqual([["source"]]);
    expect(neither.success ? [] : neither.error.issues.map((issue) => issue.path)).toEqual([
      ["geojson"],
    ]);
    expect(neither.success ? "" : neither.error.issues[0]?.message).toBe(
      "provide exactly one of geojson or source",
    );
  });

  test("an update takes a reshape, a source, or neither, and refuses both at the source", () => {
    expect(update.safeParse({ zoneId: "zone-1" }).success).toBe(true);
    expect(update.safeParse({ geojson: feature, zoneId: "zone-1" }).success).toBe(true);
    expect(update.safeParse({ source, zoneId: "zone-1" }).success).toBe(true);

    const both = update.safeParse({ geojson: feature, source, zoneId: "zone-1" });

    expect(both.success ? [] : both.error.issues).toMatchObject([
      { message: "send either geojson or source, not both", path: ["source"] },
    ]);
  });

  test("an update takes a null source beside a reshape: a reshape detaches the source it states gone", () => {
    expect(update.safeParse({ geojson: feature, source: null, zoneId: "zone-1" }).success).toBe(
      true,
    );
    expect(update.safeParse({ source: null, zoneId: "zone-1" }).success).toBe(true);
  });

  test("an update is a patch: a member left out is absent from what it parses to", () => {
    const parsed = update.parse({ name: "Col reopened", zoneId: "zone-1" });

    expect(Object.keys(parsed).sort()).toEqual(["name", "zoneId"]);
  });
});

describe("a parametric proposal whose reach holds a pole", () => {
  const proposalOf = (geometry: unknown): unknown => ({ geometry, level: "danger", zoneId: "z" });

  test("is refused at the boundary, on the member that states the reach", () => {
    const circle = propose.safeParse(
      proposalOf({ circle: { center: [20, 60], radiusMeters: 3_400_000 }, kind: "circle" }),
    );
    const sensor = propose.safeParse(
      proposalOf({
        kind: "sensor",
        sensor: {
          bearingEnd: 45,
          bearingStart: 315,
          center: [20, 60],
          innerRadiusMeters: 1_000_000,
          outerRadiusMeters: 3_400_000,
        },
      }),
    );

    expect(circle.success ? [] : circle.error.issues.map((issue) => issue.path)).toEqual([
      ["geometry", "circle", "radiusMeters"],
    ]);
    expect(sensor.success ? [] : sensor.error.issues.map((issue) => issue.path)).toEqual([
      ["geometry", "sensor", "outerRadiusMeters"],
    ]);
  });

  test("is stated by the tool's description, so a model reads the refusal before it meets it", () => {
    const { description } = zoneToolContracts["studio.zone.editPropose"];

    expect(description).toContain("pole");
    expect(description).toContain("invalid-input");
  });
});

describe("a source beside a shape that is no ready feature", () => {
  test("is refused by the proposal's input, at the source", () => {
    const refused = propose.safeParse({
      geometry: { circle: { center: [6, 45], radiusMeters: 500 }, kind: "circle" },
      level: "danger",
      source: {
        activity: "hiking-and-trail",
        kind: "isochrones",
        location: [6, 45],
        range: 600,
        range_type: "time",
      },
      zoneId: "draft-1",
    });

    expect(refused.success).toBe(false);
    expect(refused.success ? [] : refused.error.issues.map((issue) => issue.path)).toEqual([
      ["source"],
    ]);
  });

  test("is stated by the tool's description, so a model reads the refusal before it meets it", () => {
    const { description } = zoneToolContracts["studio.zone.editPropose"];

    expect(description).toContain(
      "a `source` beside a circle, a sector or a sensor is refused with `invalid-input`",
    );
  });
});
