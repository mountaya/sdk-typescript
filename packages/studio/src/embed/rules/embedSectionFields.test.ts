import { describe, expect, test } from "vite-plus/test";

import { frStudioStrings } from "../../strings/fr/rules/fr.js";
import { studioStrings } from "../../strings/index.js";
import {
  EMBED_SECTION_ORDER,
  embedSectionFieldKeys,
  sectionDefaultPropsFields,
  sectionFields,
} from "./embedSectionFields.js";
import { EMBED_CONFIG_FIELDS, type EmbedConfigFieldKey } from "./snippet.js";

/** Each translation, keyed by its language. */
const translated = { en: studioStrings.en, fr: frStudioStrings } as const;

describe("embed section grouping", () => {
  test("every descriptor key lands in exactly one section", () => {
    // Count how many sections claim each descriptor key: the partition holds only
    // when every key is claimed exactly once (none dropped, none duplicated).
    const claimsByKey = new Map<EmbedConfigFieldKey, number>();

    for (const field of EMBED_CONFIG_FIELDS) {
      claimsByKey.set(field.key, 0);
    }

    for (const section of EMBED_SECTION_ORDER) {
      for (const key of embedSectionFieldKeys[section]) {
        claimsByKey.set(key, (claimsByKey.get(key) ?? 0) + 1);
      }
    }

    for (const field of EMBED_CONFIG_FIELDS) {
      expect(claimsByKey.get(field.key)).toBe(1);
    }
  });

  test("no section names a key absent from the descriptor list", () => {
    const descriptorKeys = new Set(EMBED_CONFIG_FIELDS.map((field) => field.key));

    for (const section of EMBED_SECTION_ORDER) {
      for (const key of embedSectionFieldKeys[section]) {
        expect(descriptorKeys.has(key)).toBe(true);
      }
    }
  });

  test("the union of all sections covers every descriptor", () => {
    const grouped = EMBED_SECTION_ORDER.flatMap((section) =>
      sectionFields(section).map((field) => field.key),
    );

    expect(grouped.length).toBe(EMBED_CONFIG_FIELDS.length);
    expect(new Set(grouped).size).toBe(EMBED_CONFIG_FIELDS.length);
  });

  test("sectionFields yields descriptors in EMBED_CONFIG_FIELDS order", () => {
    // The Appearance section's fields must appear in the same relative order as the
    // shared descriptor list, so the rail's order matches the serializer's.
    const appearance = sectionFields("appearance").map((field) => field.key);
    const expectedOrder = EMBED_CONFIG_FIELDS.filter((field) =>
      embedSectionFieldKeys.appearance.has(field.key),
    ).map((field) => field.key);

    expect(appearance).toEqual(expectedOrder);
  });

  test("sectionDefaultPropsFields resolves each section to its snake_case default-props names", () => {
    // An organization settings form reads default_props (snake_case), so the registry must
    // resolve a section's camelCase EmbedConfig keys to the snake_case param names, in
    // EMBED_CONFIG_FIELDS order. The controls section owns the on-map control
    // toggles, in the top-right stack's render order (the layers button lives in the
    // Layers section).
    expect(sectionDefaultPropsFields("controls")).toEqual([
      "with_navigation_control",
      "with_preferences_control",
      "with_download_control",
      "with_directions_control",
      "with_streetview_control",
    ]);
    // The layers section owns the layers-button toggle plus the terrain + overlay
    // allowlists it governs, then whether the routes are drawn with their restricted stretches.
    expect(sectionDefaultPropsFields("layers")).toEqual([
      "with_overlays_control",
      "with_terrains",
      "with_overlays",
      "with_access_restrictions",
    ]);
  });
});

describe("embed field locale coverage", () => {
  test("resolves a label for every field and a description for every boolean field, in en and fr", () => {
    // The wizard reads its copy off the descriptor's snake_case param: EmbedFieldControl
    // reads `embed.fields[param]` as the label for EVERY field, and `embed.fieldsDesc[param]`
    // as the description ONLY in the boolean branch (enum, string, and stringArray controls
    // render no description).
    //
    // Neither read can be type-checked, and deliberately so: the param is the snake_case name
    // the embed URL carries, so the control indexes the bank with a plain `string` and falls
    // back to the param itself rather than rendering `undefined`. That fallback is what makes
    // a missing entry survivable AND invisible: the control stays operable and shows an
    // identifier where a sentence belongs. This is the guard that sees it, in both languages,
    // because a name absent from BOTH slips past the derived-type parity too: `StudioStrings` is
    // derived from English, so it only catches a name present in one language and missing in
    // the other.
    // Read through a `Record<string, string>` view, which is the same shape the control's own
    // `fieldCopy` helper takes: the param is a plain string, so a typed index would not
    // compile and would not be the read this is checking anyway.
    const named = (bank: Readonly<Record<string, string>>, param: string): string | undefined =>
      bank[param];

    for (const language of ["en", "fr"] as const) {
      const copy = translated[language].embed;

      for (const field of EMBED_CONFIG_FIELDS) {
        expect(
          named(copy.fields, field.param),
          `${language} does not name embed.fields.${field.param}`,
        ).toBeTruthy();

        if (field.kind === "boolean") {
          expect(
            named(copy.fieldsDesc, field.param),
            `${language} does not name embed.fieldsDesc.${field.param}`,
          ).toBeTruthy();
        }
      }
    }
  });
});
