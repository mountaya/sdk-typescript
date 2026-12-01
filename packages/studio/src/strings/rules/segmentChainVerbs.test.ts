import { describe, expect, test } from "vite-plus/test";

import { holds, type Same } from "../../../test/typeProbes.js";
import type { SegmentMergeRefusal } from "../../segments/rules/chainModel.js";
import { frStudioStrings } from "../fr/rules/fr.js";
import {
  mergeDisabledHintKey,
  type SegmentMergeDisabledReason,
  type SegmentSplitDisabledReason,
  splitDisabledHintKey,
} from "./segmentChainVerbs.js";
import { studioStrings } from "./studioCopy.js";

/** The languages Mountaya translates the studio into: English built in, French imported. */
const TRANSLATED = ["en", "fr"] as const;

/** Each translation, keyed by its language. */
const translated = { en: studioStrings.en, fr: frStudioStrings } as const;

/**
 * Why a merge or a split is inert, and the sentence of the segment menu that says so. Each
 * reason names a key of the menu's copy, and a key that names no sentence would show a control
 * disabled with nothing to read.
 */

describe("mergeDisabledHintKey", () => {
  test("names a hint for every reason the chain refuses a merge, and for each end of it", () => {
    expect(
      holds<Same<SegmentMergeDisabledReason, SegmentMergeRefusal | "head" | "tail">>(true),
    ).toBe(true);
    expect(Object.keys(mergeDisabledHintKey).sort()).toEqual([
      "engine",
      "group",
      "head",
      "locked",
      "tail",
      "waypointsMax",
    ]);
  });

  test.each(TRANSLATED)("every hint it names says something in the %s bundle", (language) => {
    const menu = translated[language].segmentMenu;

    for (const [reason, key] of Object.entries(mergeDisabledHintKey)) {
      const hint = menu[key];

      expect(typeof hint === "string" ? hint : "", `${language} ${reason}`).toMatch(/\S/);
    }
  });

  test("gives each reason a sentence of its own, so two reasons never read the same", () => {
    const keys = Object.values(mergeDisabledHintKey);

    expect(new Set(keys).size).toBe(keys.length);
    for (const language of TRANSLATED) {
      const hints = keys.map((key) => translated[language].segmentMenu[key]);

      expect(new Set(hints).size, language).toBe(hints.length);
    }
  });
});

describe("splitDisabledHintKey", () => {
  test("names a hint for a split left inert by an edit in progress, and for nothing else", () => {
    expect(holds<Same<SegmentSplitDisabledReason, "editing">>(true)).toBe(true);
    expect(splitDisabledHintKey).toEqual({ editing: "editInProgress" });
  });

  test.each(TRANSLATED)("the hint it names says something in the %s bundle", (language) => {
    const hint = translated[language].segmentMenu[splitDisabledHintKey.editing];

    expect(typeof hint === "string" ? hint : "").toMatch(/\S/);
  });
});
