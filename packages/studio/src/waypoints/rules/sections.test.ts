import { describe, expect, test } from "vite-plus/test";

import { holds, type Same } from "../../../test/typeProbes.js";
import { frStudioStrings } from "../../strings/fr/index.js";
import { studioStrings } from "../../strings/index.js";
import { WAYPOINT_SECTIONS, type WaypointEditorSection, waypointSectionLabel } from "./sections.js";

/** Every language Mountaya translates the studio into, with its words. */
const wordsByLanguage = { en: studioStrings.en, fr: frStudioStrings } as const;
const LANGUAGES = ["en", "fr"] as const;

/**
 * The sections of the waypoint editor: which there are, the order they are listed in, and the
 * heading each one reads.
 */

describe("WAYPOINT_SECTIONS", () => {
  test("lists each section once, in the order the editor shows them", () => {
    expect(WAYPOINT_SECTIONS.map((section) => section.id)).toEqual([
      "appearance",
      "amenities",
      "timing",
      "contact",
      "media",
      "properties",
    ]);
    expect(holds<Same<(typeof WAYPOINT_SECTIONS)[number]["id"], WaypointEditorSection>>(true)).toBe(
      true,
    );
  });

  test("draws each section with a glyph of its own", () => {
    const glyphs = WAYPOINT_SECTIONS.map((section) => section.glyph);

    expect(new Set(glyphs).size).toBe(glyphs.length);
  });
});

describe("waypointSectionLabel", () => {
  test.each(LANGUAGES)("answers a heading for every section, in the %s bundle", (language) => {
    const words = wordsByLanguage[language];

    for (const { id } of WAYPOINT_SECTIONS) {
      expect(waypointSectionLabel(words, id), `${language} ${id}`).toMatch(/\S/);
    }
  });

  test.each(LANGUAGES)(
    "answers each section the heading the %s bundle states for it",
    (language) => {
      const words = wordsByLanguage[language];
      const copy = words.waypointDetails;

      expect(WAYPOINT_SECTIONS.map(({ id }) => waypointSectionLabel(words, id))).toEqual([
        copy.appearanceSection,
        copy.amenitiesSection,
        copy.timingSection,
        copy.contactSection,
        copy.mediaSection,
        copy.propertiesSection,
      ]);
    },
  );

  test.each(LANGUAGES)("gives no two sections one heading, in the %s bundle", (language) => {
    const headings = WAYPOINT_SECTIONS.map(({ id }) =>
      waypointSectionLabel(wordsByLanguage[language], id),
    );

    expect(new Set(headings).size).toBe(headings.length);
  });
});
