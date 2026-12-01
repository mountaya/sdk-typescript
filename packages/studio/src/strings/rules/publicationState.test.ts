import { expect, test } from "vite-plus/test";

import type { Zone } from "@mountaya/client";
import type { ItineraryWithDetails } from "@mountaya/elements/data";

import { frStudioStrings } from "../fr/rules/fr.js";
import { publicationColor, publicationLabel, publicationStateOf } from "./publicationState.js";
import { studioStrings } from "./studioCopy.js";

/** The languages Mountaya translates the studio into: English built in, French imported. */
const TRANSLATED = ["en", "fr"] as const;

/** Each translation, keyed by its language. */
const translated = { en: studioStrings.en, fr: frStudioStrings } as const;

/** detail builds only the two publication fields the fold reads. */
const detail = (
  status: "draft" | "published",
  hasUnpublishedChanges: boolean,
): ItineraryWithDetails =>
  ({ has_unpublished_changes: hasUnpublishedChanges, status }) as ItineraryWithDetails;

test("the two publication fields fold into what the public currently sees", () => {
  expect(publicationStateOf(detail("draft", false))).toBe("unpublished");
  expect(publicationStateOf(detail("published", false))).toBe("published");
  expect(publicationStateOf(detail("published", true))).toBe("dirty");
});

test("a zone's two publication fields fold as an itinerary's do", () => {
  // A zone is published as an itinerary is, so its band reads the same three states.
  const zone = (status: "draft" | "published", hasUnpublishedChanges: boolean): Zone =>
    ({ has_unpublished_changes: hasUnpublishedChanges, status }) as Zone;

  expect(publicationStateOf(zone("draft", false))).toBe("unpublished");
  expect(publicationStateOf(zone("published", false))).toBe("published");
  expect(publicationStateOf(zone("published", true))).toBe("dirty");
});

test("a detail that has not landed yet is loading, and one that never will is an error", () => {
  // The distinction is the whole point: a surface that treats a refused fetch as
  // "still loading" shows a spinner that cannot resolve for as long as it stays open.
  expect(publicationStateOf(undefined)).toBe("loading");
  expect(publicationStateOf(undefined, false)).toBe("loading");
  expect(publicationStateOf(undefined, true)).toBe("error");
});

test("a landed detail ignores the failure flag", () => {
  // A query can hold a previous answer while a refetch fails. What the public sees is
  // still knowable, so the state stays the one the detail reports.
  expect(publicationStateOf(detail("published", false), true)).toBe("published");
});

test("error is the one state painted as a fault", () => {
  // Grey, orange, and teal are all stages of a publication; red is not a stage.
  expect(publicationColor.error).toBe("red");
  expect(publicationColor.loading).toBe("gray");
});

test("each settled state reads as its own word, in every language", () => {
  expect(publicationLabel(studioStrings.en.publish, "published")).toBe("Published");
  expect(publicationLabel(studioStrings.en.publish, "dirty")).toBe("Modified");
  expect(publicationLabel(studioStrings.en.publish, "unpublished")).toBe("Draft");
  expect(publicationLabel(studioStrings.en.publish, "error")).toBe("Unavailable");

  for (const language of TRANSLATED) {
    const copy = translated[language].publish;
    const words = (["published", "dirty", "unpublished", "error"] as const).map((state) =>
      publicationLabel(copy, state),
    );

    expect(new Set(words).size, language).toBe(words.length);
    expect(words.filter((word) => word.trim().length === 0)).toEqual([]);
  }
});

test("a detail that has not landed reads as loading, never as a draft", () => {
  // A badge painted in the frame before the detail lands would call a published itinerary a
  // draft: the one word that tells its owner the public sees nothing.
  for (const language of TRANSLATED) {
    const copy = translated[language].publish;

    expect(publicationLabel(copy, "loading"), language).toBe(copy.loading);
    expect(publicationLabel(copy, "loading"), language).not.toBe(copy.draft);
  }
});
