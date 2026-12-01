import { describe, expect, it } from "vite-plus/test";

import * as data from "../../data/index.js";
import {
  SEGMENT_EDIT_MODES,
  type SegmentEditMode,
  WAYPOINT_EDIT_MODES,
  type WaypointEditMode,
} from "../../data/rules/editModes.js";
import { ZONE_MODES } from "../../data/rules/zones.js";
import type { ZoneEditMode } from "./vocabulary.js";

/**
 * The edit-session vocabularies.
 *
 * A closed set stated as an `as const` tuple looks like data and behaves like a contract: every
 * member is a value an agent, a control or a wire field can carry, and adding one silently is
 * how a mode reaches a switch that has no arm for it. The module argues at length for keeping
 * these OUT of a zod schema so a renderer can name a mode without the studio's whole graph,
 * which is the right call and leaves them with no runtime check at all.
 *
 * Each tuple names its members and no others, holds none twice, and is the source its type is
 * derived from.
 */

/** Refuses anything but `false`, so a probe that stopped being false fails to compile. */
const refuted = <T extends false>(_probe: T): void => {};

/** Requires `true`, so a positive control cannot go vacuous. */
const held = <T extends true>(_probe: T): void => {};

describe("the edit vocabularies", () => {
  it("names the modes a segment can be authored in, and no others", () => {
    // `directions` routes between vias server-side; `linestring` is a freehand drawn line. A
    // third member is a second routing behaviour, and the engines that arm a draw mode switch
    // on exactly these two.
    expect([...SEGMENT_EDIT_MODES]).toStrictEqual(["directions", "linestring"]);
  });

  it("names the engines a waypoint session can arm, and no others", () => {
    // `point` drops a fresh waypoint at the next click; `poi-pick` captures the POI feature
    // under it, defaulting icon, colour and name from the POI's category contract.
    expect([...WAYPOINT_EDIT_MODES]).toStrictEqual(["point", "poi-pick"]);
  });

  it("derives each type from its tuple rather than restating it", () => {
    // The failure a restated union produces is silent in the direction that matters: a member
    // added to the tuple and not to the union leaves a value no caller can name, and the
    // compiler reports it at the call site rather than here.
    held<SegmentEditMode extends "directions" | "linestring" ? true : false>(true);
    held<"linestring" extends SegmentEditMode ? true : false>(true);
    refuted<"polyline" extends SegmentEditMode ? true : false>(false);

    held<WaypointEditMode extends "point" | "poi-pick" ? true : false>(true);
    refuted<"poi" extends WaypointEditMode ? true : false>(false);

    // The alias, from the type side: one vocabulary under two names, never two vocabularies.
    held<ZoneEditMode extends (typeof ZONE_MODES)[number] ? true : false>(true);
    held<(typeof ZONE_MODES)[number] extends ZoneEditMode ? true : false>(true);

    // `select` is TerraDraw's edit mode, armed alongside the active draw mode. It is not a
    // zone's own mode, and it is the one value most likely to be added here by mistake.
    refuted<"select" extends ZoneEditMode ? true : false>(false);
  });

  it("is published from ./data beside ZONE_MODES, one tuple under one name", () => {
    // The studio builds its tool-seam schemas from these tuples, so a consumer reads them where
    // it reads the zone vocabulary rather than spelling them again.
    expect(data.SEGMENT_EDIT_MODES).toBe(SEGMENT_EDIT_MODES);
    expect(data.WAYPOINT_EDIT_MODES).toBe(WAYPOINT_EDIT_MODES);
    expect(data.ZONE_MODES).toBe(ZONE_MODES);
  });

  it("holds no member twice, in any of the three", () => {
    // A duplicate is invisible in a union (`"point" | "point"` is `"point"`) so it survives
    // every type check and shows up as a select rendering one option twice.
    for (const [name, tuple] of [
      ["SEGMENT_EDIT_MODES", SEGMENT_EDIT_MODES],
      ["WAYPOINT_EDIT_MODES", WAYPOINT_EDIT_MODES],
      ["ZONE_MODES", ZONE_MODES],
    ] as const) {
      expect(new Set(tuple).size, name).toBe(tuple.length);
    }
  });
});
