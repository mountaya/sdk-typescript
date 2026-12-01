import { describe, expect, test } from "vite-plus/test";

import {
  DEFAULT_SEGMENT_TABLE_COLUMNS,
  DEFAULT_WAYPOINT_TABLE_COLUMNS,
  type SegmentTableColumn,
  type WaypointTableColumn,
} from "@mountaya/elements/profile";

import type { EmbeddedStudioDefaultProps } from "../../rules/types.js";
import type { EmbedConfig } from "../../search/rules/params.js";
import {
  defaultEmbedTableOptions,
  EMBED_ELEMENTS,
  EMBED_SEGMENT_TABLE_COLUMNS,
  EMBED_WAYPOINT_TABLE_COLUMNS,
  type EmbedTableOptions,
  embedElementSectionFields,
  embedElementSections,
  embedElementSupportsField,
  embedSectionChanges,
  embedTableChanges,
  embedTableColumns,
  isEmbedTableElement,
  toggleEmbedTableColumn,
} from "./embedElements.js";
import { EMBED_SECTION_ORDER, sectionFields } from "./embedSectionFields.js";
import { EMBED_CONFIG_FIELDS, resolveEmbedDefaults } from "./snippet.js";

/**
 * Every column each table draws for itself, held against the element's own union: a column the
 * element gains makes this record fail to compile until it is listed, and the lists the wizard
 * offers are then held against the record.
 */
const everySegmentColumn: Record<SegmentTableColumn, true> = {
  altitude: true,
  difficulty: true,
  distance: true,
  duration: true,
  elevation: true,
  profile: true,
  segment: true,
};

const everyWaypointColumn: Record<WaypointTableColumn, true> = {
  altitude: true,
  amenities: true,
  cutoff: true,
  distance: true,
  elevation: true,
  profile: true,
  properties: true,
  waypoint: true,
};

/**
 * A realistic default_props fixture of an organization: every field stated, so the resolved
 * baseline holds no fallback and a count against it reads the ORGANIZATION's default.
 */
const defaultProps: EmbeddedStudioDefaultProps = {
  preferred_language: "en",
  preferred_theme: "light",
  preferred_unit_length: "metric",
  preferred_unit_pace: "per-time",
  preferred_unit_slope: "degrees",
  preferred_unit_temperature: "celsius",
  segments_color: "",
  terrain: "topo",
  terrain_variant: "light",
  with_access_restrictions: true,
  with_collection_itineraries: true,
  with_collection_zones: true,
  with_directions_control: false,
  with_download_control: false,
  with_navigation_control: true,
  with_overlays: [],
  with_overlays_control: false,
  with_preferences_control: true,
  with_profile_analysis: true,
  with_profile_characteristics: true,
  with_profile_elevation: true,
  with_profile_pace_control: true,
  with_streetview_control: false,
  with_terrains: [],
};

/** The organization's resolved defaults: what a section's count is held against. */
const defaults: EmbedConfig = resolveEmbedDefaults(defaultProps);

describe("the elements an itinerary is embedded as", () => {
  test("the map leads, and the tables follow it", () => {
    expect(EMBED_ELEMENTS).toEqual(["map", "segment-table", "waypoint-table"]);
  });

  test("a table is every element but the hosted map", () => {
    expect(EMBED_ELEMENTS.filter(isEmbedTableElement)).toEqual(["segment-table", "waypoint-table"]);
    expect(isEmbedTableElement("map")).toBe(false);
  });
});

describe("the sections an element's settings are laid out in", () => {
  test("the map opens on what it shows, walks its groups and ends on its code", () => {
    expect(embedElementSections("map", true)).toEqual([
      "general",
      "defaultView",
      "appearance",
      "controls",
      "profile",
      "layers",
      "code",
    ]);
  });

  test("the map's groups are the configuration's own, in the configuration's order", () => {
    const sections = embedElementSections("map", false);

    expect(sections.slice(1, -1)).toEqual(EMBED_SECTION_ORDER);
  });

  test("a table has its columns and its appearance, between the same ends", () => {
    for (const element of ["segment-table", "waypoint-table"] as const) {
      expect(embedElementSections(element, true)).toEqual([
        "general",
        "columns",
        "appearance",
        "code",
      ]);
    }
  });

  test("a general section with nothing to state is not listed", () => {
    expect(embedElementSections("map", false)).not.toContain("general");
    expect(embedElementSections("segment-table", false)).toEqual(["columns", "appearance", "code"]);
  });

  test("the code is every element's last section", () => {
    for (const element of EMBED_ELEMENTS) {
      for (const withGeneral of [true, false]) {
        expect(embedElementSections(element, withGeneral).at(-1)).toBe("code");
      }
    }
  });

  test("no element is handed the organization's collection group", () => {
    for (const element of EMBED_ELEMENTS) {
      expect(embedElementSections(element, true)).not.toContain("collection");
    }
  });
});

describe("the fields an element reads", () => {
  test("the map reads every field of the configuration", () => {
    for (const field of EMBED_CONFIG_FIELDS) {
      expect(embedElementSupportsField("map", field.key)).toBe(true);
    }
  });

  test("a table reads its language and its distance units, and nothing else", () => {
    for (const element of ["segment-table", "waypoint-table"] as const) {
      const read = EMBED_CONFIG_FIELDS.filter((field) =>
        embedElementSupportsField(element, field.key),
      ).map((field) => field.key);

      expect(read).toEqual(["preferredLanguage", "preferredUnitLength"]);
    }
  });

  test("a section draws the map every field of its group", () => {
    for (const section of EMBED_SECTION_ORDER) {
      expect(embedElementSectionFields("map", section)).toEqual(sectionFields(section));
    }
  });

  test("a table's appearance is its two fields, in the group's order", () => {
    expect(
      embedElementSectionFields("waypoint-table", "appearance").map((field) => field.key),
    ).toEqual(["preferredLanguage", "preferredUnitLength"]);
  });

  test("a group a table reads nothing of draws it nothing", () => {
    for (const section of ["controls", "profile", "layers"] as const) {
      expect(embedElementSectionFields("segment-table", section)).toEqual([]);
    }
  });
});

describe("how far a section stands from the organization's defaults", () => {
  test("a configuration at its defaults counts nothing, in every section", () => {
    for (const element of EMBED_ELEMENTS) {
      for (const section of EMBED_SECTION_ORDER) {
        expect(embedSectionChanges(element, section, defaults, defaults)).toBe(0);
      }
    }
  });

  test("each field that moved is counted once, in its own section alone", () => {
    const config: EmbedConfig = {
      ...defaults,
      preferredTheme: defaults.preferredTheme === "dark" ? "light" : "dark",
      preferredUnitLength: defaults.preferredUnitLength === "metric" ? "imperial" : "metric",
      withDownloadControl: !defaults.withDownloadControl,
    };

    expect(embedSectionChanges("map", "appearance", config, defaults)).toBe(2);
    expect(embedSectionChanges("map", "controls", config, defaults)).toBe(1);
    expect(embedSectionChanges("map", "profile", config, defaults)).toBe(0);
    expect(embedSectionChanges("map", "layers", config, defaults)).toBe(0);
  });

  test("a table counts the fields it reads, and none of the map's", () => {
    // The theme and the download control are the map's: a table that reads neither has
    // nothing to reset there, so they are no change of its own.
    const config: EmbedConfig = {
      ...defaults,
      preferredTheme: defaults.preferredTheme === "dark" ? "light" : "dark",
      preferredUnitLength: defaults.preferredUnitLength === "metric" ? "imperial" : "metric",
      withDownloadControl: !defaults.withDownloadControl,
    };

    expect(embedSectionChanges("segment-table", "appearance", config, defaults)).toBe(1);
    expect(embedSectionChanges("segment-table", "controls", config, defaults)).toBe(0);
  });

  test("a layer list reordered is the same list", () => {
    const fallback: EmbedConfig = { ...defaults, withOverlays: ["weather", "slope"] };

    expect(
      embedSectionChanges(
        "map",
        "layers",
        { ...fallback, withOverlays: ["slope", "weather"] },
        fallback,
      ),
    ).toBe(0);
  });

  test("a layer list that gained or lost a member is a change", () => {
    const fallback: EmbedConfig = { ...defaults, withOverlays: ["weather", "slope"] };

    expect(
      embedSectionChanges("map", "layers", { ...fallback, withOverlays: ["weather"] }, fallback),
    ).toBe(1);
    expect(
      embedSectionChanges(
        "map",
        "layers",
        { ...fallback, withOverlays: ["weather", "slope", "avalanche"] },
        fallback,
      ),
    ).toBe(1);
    // The same length and another member: a list compared by its length alone would pass it.
    expect(
      embedSectionChanges(
        "map",
        "layers",
        { ...fallback, withOverlays: ["weather", "avalanche"] },
        fallback,
      ),
    ).toBe(1);
  });
});

describe("the columns the wizard offers for each table", () => {
  test("the segment table is offered every column its element draws", () => {
    expect([...EMBED_SEGMENT_TABLE_COLUMNS].sort()).toEqual(Object.keys(everySegmentColumn).sort());
  });

  test("the waypoint table is offered every column its element draws", () => {
    expect([...EMBED_WAYPOINT_TABLE_COLUMNS].sort()).toEqual(
      Object.keys(everyWaypointColumn).sort(),
    );
  });

  test("each list opens on the column that names a row", () => {
    expect(EMBED_SEGMENT_TABLE_COLUMNS[0]).toBe("segment");
    expect(EMBED_WAYPOINT_TABLE_COLUMNS[0]).toBe("waypoint");
  });

  test("each list keeps the element's default columns in the element's own order", () => {
    // A table built from the wizard's order has to read as the element does with nothing
    // stated, or switching a column on and off again would leave the snippet stating a list.
    expect(
      EMBED_SEGMENT_TABLE_COLUMNS.filter((column) =>
        DEFAULT_SEGMENT_TABLE_COLUMNS.includes(column),
      ),
    ).toEqual(DEFAULT_SEGMENT_TABLE_COLUMNS);
    expect(
      EMBED_WAYPOINT_TABLE_COLUMNS.filter((column) =>
        DEFAULT_WAYPOINT_TABLE_COLUMNS.includes(column),
      ),
    ).toEqual(DEFAULT_WAYPOINT_TABLE_COLUMNS);
  });

  test("the tables start as their elements ship: the default columns and no filter", () => {
    expect(defaultEmbedTableOptions).toEqual({
      segmentColumns: DEFAULT_SEGMENT_TABLE_COLUMNS,
      serviceFilter: false,
      waypointColumns: DEFAULT_WAYPOINT_TABLE_COLUMNS,
    });
  });
});

describe("switching a column", () => {
  test("a column switched on takes its place in the table's order, not the end", () => {
    const columns = toggleEmbedTableColumn(
      EMBED_SEGMENT_TABLE_COLUMNS,
      ["segment", "distance", "difficulty"],
      "profile",
      true,
    );

    expect(columns).toEqual(["segment", "profile", "distance", "difficulty"]);
  });

  test("a column switched off leaves the others as they stood", () => {
    expect(
      toggleEmbedTableColumn(
        EMBED_SEGMENT_TABLE_COLUMNS,
        DEFAULT_SEGMENT_TABLE_COLUMNS,
        "profile",
        false,
      ),
    ).toEqual(["segment", "distance", "elevation"]);
  });

  test("the column that names each row is never switched off", () => {
    expect(
      toggleEmbedTableColumn(
        EMBED_SEGMENT_TABLE_COLUMNS,
        DEFAULT_SEGMENT_TABLE_COLUMNS,
        "segment",
        false,
      ),
    ).toEqual(DEFAULT_SEGMENT_TABLE_COLUMNS);
    expect(
      toggleEmbedTableColumn(
        EMBED_WAYPOINT_TABLE_COLUMNS,
        DEFAULT_WAYPOINT_TABLE_COLUMNS,
        "waypoint",
        false,
      ),
    ).toEqual(DEFAULT_WAYPOINT_TABLE_COLUMNS);
  });

  test("a switch to where the column already stands changes nothing", () => {
    expect(
      toggleEmbedTableColumn(
        EMBED_WAYPOINT_TABLE_COLUMNS,
        DEFAULT_WAYPOINT_TABLE_COLUMNS,
        "amenities",
        true,
      ),
    ).toEqual(DEFAULT_WAYPOINT_TABLE_COLUMNS);
    expect(
      toggleEmbedTableColumn(
        EMBED_WAYPOINT_TABLE_COLUMNS,
        DEFAULT_WAYPOINT_TABLE_COLUMNS,
        "cutoff",
        false,
      ),
    ).toEqual(DEFAULT_WAYPOINT_TABLE_COLUMNS);
  });

  test("switching a column on and off again returns the table to where it stood", () => {
    const on = toggleEmbedTableColumn(
      EMBED_WAYPOINT_TABLE_COLUMNS,
      DEFAULT_WAYPOINT_TABLE_COLUMNS,
      "altitude",
      true,
    );

    expect(on).toEqual(["waypoint", "profile", "distance", "elevation", "altitude", "amenities"]);
    expect(toggleEmbedTableColumn(EMBED_WAYPOINT_TABLE_COLUMNS, on, "altitude", false)).toEqual(
      DEFAULT_WAYPOINT_TABLE_COLUMNS,
    );
  });
});

describe("what the wizard holds for the tables", () => {
  const options: EmbedTableOptions = {
    segmentColumns: ["segment", "distance"],
    serviceFilter: true,
    waypointColumns: ["waypoint", "amenities", "cutoff"],
  };

  test("each table is answered its own columns", () => {
    expect(embedTableColumns("segment-table", options)).toEqual(["segment", "distance"]);
    expect(embedTableColumns("waypoint-table", options)).toEqual([
      "waypoint",
      "amenities",
      "cutoff",
    ]);
  });

  test("a table left as its element ships counts nothing", () => {
    expect(embedTableChanges("segment-table", defaultEmbedTableOptions)).toBe(0);
    expect(embedTableChanges("waypoint-table", defaultEmbedTableOptions)).toBe(0);
  });

  test("each column added and each default column removed is counted", () => {
    // The segment table lost its profile and its elevation, both default columns.
    expect(embedTableChanges("segment-table", options)).toBe(2);
    // The waypoint table lost its profile, distance and elevation, gained its cut-off, and
    // offers its filter.
    expect(embedTableChanges("waypoint-table", options)).toBe(5);
  });

  test("the service filter is the waypoint table's alone", () => {
    const filtered: EmbedTableOptions = { ...defaultEmbedTableOptions, serviceFilter: true };

    expect(embedTableChanges("waypoint-table", filtered)).toBe(1);
    expect(embedTableChanges("segment-table", filtered)).toBe(0);
  });
});
