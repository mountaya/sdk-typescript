import { describe, expect, it } from "vite-plus/test";

import { WAYPOINT_FALLBACK_GLYPH } from "@mountaya/elements/icons";

import { frStudioStrings } from "../../strings/fr/rules/fr.js";
import { studioStrings } from "../../strings/rules/studioCopy.js";
import { waypointIconSchema } from "./icons.js";
import {
  defaultWaypointName,
  nextWaypointDefaultName,
  resolveWaypointName,
  type WaypointIconLike,
  type WaypointIconNames,
  waypointDefaultName,
  waypointDefaultNames,
  waypointIconLabel,
  waypointIconOccurrence,
} from "./naming.js";

/** Every language Mountaya translates the studio into, with its words. */
const wordsByLanguage = { en: studioStrings.en, fr: frStudioStrings } as const;
const LANGUAGES = ["en", "fr"] as const;

/** A minimal waypoint fixture carrying only the icon the occurrence counter reads. */
const waypoint = (icon: WaypointIconLike["icon"]): WaypointIconLike => ({ icon });

/**
 * defaultWaypointName joins the icon label and the 1-based occurrence, so a
 * second same-icon waypoint reads "Water #2".
 */
describe("defaultWaypointName", () => {
  it("joins the label and a 1-based occurrence", () => {
    expect(defaultWaypointName("Water", 1)).toBe("Water #1");
    expect(defaultWaypointName("Water", 2)).toBe("Water #2");
    expect(defaultWaypointName("Point", 12)).toBe("Point #12");
  });
});

/**
 * waypointIconOccurrence counts the same-icon waypoints up to and including the
 * index, so the numbering follows the rendered order regardless of how many
 * other icons sit between same-icon entries.
 */
describe("waypointIconOccurrence", () => {
  it("returns 1 for the first occurrence of an icon", () => {
    const list = [waypoint("droplet"), waypoint("camping")];

    expect(waypointIconOccurrence(list, 0)).toBe(1);
    expect(waypointIconOccurrence(list, 1)).toBe(1);
  });

  it("counts repeats of the same icon in display order", () => {
    // Three droplets interleaved with other icons: each droplet reads its
    // running position among droplets, ignoring the icons between them.
    const list = [
      waypoint("droplet"),
      waypoint("camping"),
      waypoint("droplet"),
      waypoint("cutlery"),
      waypoint("droplet"),
    ];

    expect(waypointIconOccurrence(list, 0)).toBe(1);
    expect(waypointIconOccurrence(list, 2)).toBe(2);
    expect(waypointIconOccurrence(list, 4)).toBe(3);
  });

  it("counts each icon independently", () => {
    const list = [waypoint("camping"), waypoint("camping"), waypoint("droplet")];

    expect(waypointIconOccurrence(list, 1)).toBe(2);
    expect(waypointIconOccurrence(list, 2)).toBe(1);
  });

  it("returns 0 when the index is out of range", () => {
    expect(waypointIconOccurrence([waypoint("droplet")], 5)).toBe(0);
  });
});

/**
 * The icon-to-noun bank, seeded from the published English copy with the two icons these cases
 * name stated explicitly, so an assertion reads the sentence a consumer gets.
 */
const iconNames: WaypointIconNames = {
  ...studioStrings.en.waypointEditor.iconName,
  droplet: "Water",
  "map-pin": "Point",
};

/**
 * waypointIconLabel is the one lookup from an icon to the noun a waypoint is named after, and it
 * gives an icon-less waypoint a word too.
 */
describe("waypointIconLabel", () => {
  it("reads an icon's noun from the bank", () => {
    expect(waypointIconLabel("droplet", iconNames)).toBe("Water");
  });

  it("gives a waypoint with no icon the default icon's noun", () => {
    // The resolver takes a nullable icon (a waypoint the user never gave a glyph), and it has to
    // read as a point rather than as a blank.
    expect(waypointIconLabel(null, iconNames)).toBe("Point");
    expect(waypointIconLabel(undefined, iconNames)).toBe("Point");
  });

  it("names an icon-less waypoint after the glyph it is drawn with", () => {
    // A null icon is DRAWN with the fallback glyph and NAMED after the default icon. The two are
    // separate constants in @mountaya/elements/icons, so this pins them to one picture: letting
    // them part would name a drawn pin after some other icon.
    expect(waypointIconLabel(null, iconNames)).toBe(iconNames[WAYPOINT_FALLBACK_GLYPH]);
  });

  it.each(LANGUAGES)("gives every icon in the vocabulary a %s noun", (language) => {
    const names: WaypointIconNames = wordsByLanguage[language].waypointEditor.iconName;

    // The whole wire vocabulary, the reserved endpoint flags included, which a served waypoint
    // can carry even though the picker never offers them. A bank kept beside the vocabulary
    // rather than derived from it drifts silently, and every icon it misses would auto-name
    // itself with its raw wire key; an icon added to the vocabulary without a noun in EVERY
    // language fails here.
    const unnamed = waypointIconSchema.options.filter((icon) => !names[icon]);

    expect(waypointIconSchema.options.length).toBeGreaterThan(2);
    expect(unnamed).toEqual([]);
  });
});

/**
 * waypointDefaultName numbers same-icon waypoints by their 1-based occurrence in the rendered
 * order.
 */
describe("waypointDefaultName", () => {
  it("numbers same-icon waypoints in order, grouping icon-less ones together", () => {
    const waypoints: WaypointIconLike[] = [{ icon: null }, { icon: "droplet" }, { icon: null }];

    expect(waypointDefaultName(waypoints, 0, iconNames)).toBe("Point #1");
    expect(waypointDefaultName(waypoints, 1, iconNames)).toBe("Water #1");
    expect(waypointDefaultName(waypoints, 2, iconNames)).toBe("Point #2");
  });

  it("numbers a waypoint with no icon and one that carries the default icon in one sequence", () => {
    // Both read the default icon's noun, so two rows named "Point #1" would be two rows a reader
    // cannot tell apart. No icon is what an import leaves for a symbol it has no glyph for, and
    // the default icon is one the picker offers.
    const waypoints: WaypointIconLike[] = [{ icon: null }, { icon: "map-pin" }, { icon: null }];

    expect(waypointDefaultName(waypoints, 0, iconNames)).toBe("Point #1");
    expect(waypointDefaultName(waypoints, 1, iconNames)).toBe("Point #2");
    expect(waypointDefaultName(waypoints, 2, iconNames)).toBe("Point #3");
    expect(waypointIconOccurrence(waypoints, 1)).toBe(2);
  });
});

describe("waypointDefaultName under a glyph a form holds", () => {
  it("names the waypoint after the glyph handed, counted among the rows before it", () => {
    const waypoints: WaypointIconLike[] = [
      { icon: "droplet" },
      { icon: "hut" },
      { icon: "droplet" },
    ];

    // The open waypoint holds a hut; its form holds water, the second water of the list.
    expect(waypointDefaultName(waypoints, 1, iconNames, "droplet")).toBe("Water #2");
    expect(waypointDefaultName(waypoints, 1, iconNames)).toBe("Mountain hut #1");
  });

  it("reads no glyph handed as the default glyph, as a row with none", () => {
    const waypoints: WaypointIconLike[] = [{ icon: "map-pin" }, { icon: "hut" }];

    expect(waypointDefaultName(waypoints, 1, iconNames, null)).toBe("Point #2");
  });
});

describe("waypointDefaultNames", () => {
  it("names every row as waypointDefaultName names each one", () => {
    const waypoints: WaypointIconLike[] = [
      { icon: null },
      { icon: "droplet" },
      { icon: "map-pin" },
      { icon: "hut" },
      { icon: "droplet" },
      { icon: null },
      { icon: "hut" },
    ];

    expect(waypointDefaultNames(waypoints, iconNames)).toEqual(
      waypoints.map((_, index) => waypointDefaultName(waypoints, index, iconNames)),
    );
  });

  it("names an empty list with no name", () => {
    expect(waypointDefaultNames([], iconNames)).toEqual([]);
  });
});

/**
 * nextWaypointDefaultName is the name a waypoint about to be created takes, numbered one past the
 * saved waypoints with its icon.
 */
describe("nextWaypointDefaultName", () => {
  it("numbers a new waypoint one past the saved ones with its icon", () => {
    const saved: WaypointIconLike[] = [{ icon: "droplet" }, { icon: null }, { icon: "droplet" }];

    // How a point of interest with no name of its own is still created with one.
    expect(nextWaypointDefaultName(saved, "droplet", iconNames)).toBe("Water #3");
    expect(nextWaypointDefaultName(saved, null, iconNames)).toBe("Point #2");
    expect(nextWaypointDefaultName([], "droplet", iconNames)).toBe("Water #1");
  });

  it("counts the saved waypoints with no icon and with the default icon as one group", () => {
    const saved: WaypointIconLike[] = [{ icon: null }, { icon: "map-pin" }, { icon: "droplet" }];

    expect(nextWaypointDefaultName(saved, "map-pin", iconNames)).toBe("Point #3");
    expect(nextWaypointDefaultName(saved, null, iconNames)).toBe("Point #3");
  });
});

/** resolveWaypointName prefers a waypoint's own name and falls back to the default one. */
describe("resolveWaypointName", () => {
  it("returns the user-set name, falling back to the default for none or an empty one", () => {
    expect(resolveWaypointName("Refuge", "Point #1")).toBe("Refuge");
    expect(resolveWaypointName("", "Point #1")).toBe("Point #1");
    expect(resolveWaypointName(null, "Point #1")).toBe("Point #1");
  });
});
