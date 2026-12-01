import { expect, test } from "vite-plus/test";

import { resolveOrgEmbedDefaults } from "../../embed/rules/defaults.js";
import { type EmbedConfig, embedConfigSchema } from "../../search/rules/params.js";
import type { ShareLinkTarget } from "./link.js";
import { buildShareViewConfig } from "./viewConfig.js";

/** itinerary is the itinerary-kind target most of these assertions build from. */
const itinerary = (id: string): ShareLinkTarget => ({ id, kind: "itinerary" });

test("buildShareViewConfig turns download ON and Street View OFF for a read-only share view", () => {
  const config = buildShareViewConfig(itinerary("it-1"), "en");

  // Download is a permitted read-only action (embed parity); Street View is an
  // editing-adjacent, quota-heavy affordance and stays off. Directions defaults OFF on
  // the share view (unlike download), matching the public share default.
  expect(config.withDownloadControl).toBe(true);
  expect(config.withDirectionsControl).toBe(false);
  expect(config.withStreetviewControl).toBe(false);
});

test("buildShareViewConfig turns the profile, preferences, and overlays controls ON", () => {
  const config = buildShareViewConfig(itinerary("it-1"), "fr");

  expect(config.withProfileAnalysis).toBe(true);
  expect(config.withProfileCharacteristics).toBe(true);
  expect(config.withProfileElevation).toBe(true);
  expect(config.withPreferencesControl).toBe(true);
  expect(config.withOverlaysControl).toBe(true);
});

test("buildShareViewConfig carries an itinerary target in the itinerary slot alone", () => {
  const config = buildShareViewConfig(itinerary("it-42"), "de");

  // An itinerary link exposes exactly the one itinerary, never its collection's
  // siblings, so it names no collection at all.
  expect(config.itineraryId).toBe("it-42");
  expect(config.collectionId).toBeNull();
  expect(config.preferredLanguage).toBe("de");
  expect(config.embedded).toBe(true);
});

test("buildShareViewConfig carries a collection target in the collection slot alone", () => {
  const config = buildShareViewConfig({ id: "col-7", kind: "collection" }, "de");

  // A collection link IS a link to the folder, so its contents are the thing shared: the
  // deliberate reversal, for collection tokens only, of the itinerary rule above.
  expect(config.collectionId).toBe("col-7");
  expect(config.itineraryId).toBeNull();
  expect(config.embedded).toBe(true);
});

test("the profile sections carry no entitlement gate: every viewer sees the analysis", () => {
  // The studio mounts the analysis for every viewer: it is an embed setting a publisher may
  // switch off, and no entitlement gates it. So the share config takes no input about the
  // viewer at all, and every viewer gets every profile section.
  const config = buildShareViewConfig(itinerary("it-1"), "en");

  expect(config.withProfileAnalysis).toBe(true);
  expect(config.withProfileElevation).toBe(true);
  expect(config.withProfileCharacteristics).toBe(true);
});

test("a shared itinerary keeps every segment's own color", () => {
  // The single-color tint is a publisher's EMBED branding, applied where their map sits
  // inside their own site. A share link is the itinerary as authored, so it reads exactly
  // like the studio. The empty string is what carries that: the embedded surface reads the tint
  // off this config, so an empty one is the guarantee that reusing that surface never tints.
  expect(buildShareViewConfig(itinerary("it-1"), "en").segmentsColor).toBe("");
});

test("the control a viewer's entitlement decides is not this config's business", () => {
  // The share surface resolves Street View from the viewer, so this content config leaves it off.
  // The overlays are the link's, whoever opens it, so their control stays on and every overlay
  // the link reaches stays selectable.
  const config = buildShareViewConfig(itinerary("it-1"), "en");

  expect(config.withStreetviewControl).toBe(false);
  expect(config.withOverlaysControl).toBe(true);
  expect(config.withOverlays).toEqual([]);
  expect(config.withPreferencesControl).toBe(true);
});

test("a language this build does not know falls back to English, and costs the view nothing else", () => {
  // The language is the viewer's stored preference, which may be newer than this build: a
  // language the contract gained since reaches here as a string.
  const newer: string = "tlh";
  const language = newer as EmbedConfig["preferredLanguage"];

  expect(() => buildShareViewConfig(itinerary("it-1"), language)).not.toThrow();
  // The fallback is the embed's own baseline language, read and not restated.
  const fallback = resolveOrgEmbedDefaults(undefined).preferredLanguage;
  expect(fallback).toBe("en");
  expect(buildShareViewConfig(itinerary("it-1"), language)).toEqual({
    ...buildShareViewConfig(itinerary("it-1"), fallback),
  });
});

test("the config a share view is built with is one the embed's schema holds, for either target", () => {
  for (const target of [itinerary("it-1"), { id: "col-7", kind: "collection" } as const]) {
    const config = buildShareViewConfig(target, "fr");

    expect(embedConfigSchema.parse(config)).toEqual(config);
  }
});
