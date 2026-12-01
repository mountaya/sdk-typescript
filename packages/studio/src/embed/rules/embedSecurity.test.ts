import { expect, test } from "vite-plus/test";

import type { EmbeddedStudioDefaultProps } from "../../rules/types.js";
import type { EmbedConfig } from "../../search/rules/params.js";
import type { EmbedContent } from "../stores/embedContent.js";
import { applyEmbedOverrides, clampEmbedConfigToSecurity } from "./embedSecurity.js";
import type { EmbedSafetyRules } from "./safetyRules.js";
import { resolveEmbedDefaults } from "./snippet.js";

/**
 * defaultProps seeds a fully-resolved EmbedConfig with every gated capability enabled, so
 * an override's effect (and the security clamp forcing a restricted field off) is
 * observable against a config that started on.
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
  with_directions_control: true,
  with_download_control: true,
  with_navigation_control: true,
  with_overlays: ["slopes"],
  with_overlays_control: true,
  with_preferences_control: true,
  with_profile_analysis: true,
  with_profile_characteristics: true,
  with_profile_elevation: true,
  with_profile_pace_control: true,
  with_streetview_control: true,
  with_terrains: [],
};

/**
 * ungatedRules is an organization's safety-rules slice that gates no field of the embed: every
 * gated embed-permission boolean is present and true, and the overlay cap holds the wildcard,
 * since an EMPTY cap would refuse every overlay. Its empty `domains` lets no site but Mountaya's
 * own use the key, which no clamp reads. A test that needs a specific restriction flips one flag
 * false from this baseline.
 */
const ungatedRules: EmbedSafetyRules = {
  domains: [],
  require_session_token: false,
  with_collection_itineraries: true,
  with_collection_zones: true,
  with_overlays: ["*"],
  with_overlays_control: true,
  with_profile_analysis: true,
  with_profile_elevation: true,
};

const baseConfig: EmbedConfig = resolveEmbedDefaults(defaultProps);

test("applyEmbedOverrides switches the itinerary and applies only the provided fields", () => {
  const content: EmbedContent = {
    itineraryId: "itin-9",
    overrides: { terrain: "winter", withDownloadControl: false, withOverlays: ["hillshade"] },
  };

  const next = applyEmbedOverrides(baseConfig, content);

  expect(next.itineraryId).toBe("itin-9");
  expect(next.terrain).toBe("winter");
  expect(next.withDownloadControl).toBe(false);
  expect(next.withOverlays).toEqual(["hillshade"]);
  // A field the command did not carry stays exactly as the base config resolved it.
  expect(next.withStreetviewControl).toBe(baseConfig.withStreetviewControl);
  expect(next.withTerrains).toEqual(baseConfig.withTerrains);
});

test("applyEmbedOverrides lets a host turn the restricted stretches off and on again", () => {
  expect(baseConfig.withAccessRestrictions).toBe(true);

  const off = applyEmbedOverrides(baseConfig, {
    itineraryId: "itin-9",
    overrides: { withAccessRestrictions: false },
  });
  expect(off.withAccessRestrictions).toBe(false);

  const on = applyEmbedOverrides(off, {
    itineraryId: "itin-9",
    overrides: { withAccessRestrictions: true },
  });
  expect(on.withAccessRestrictions).toBe(true);
});

test("applyEmbedOverrides names no itinerary for a content command that carries none", () => {
  // The embed was configured with an itinerary, and the host switched it to the base map alone.
  const config: EmbedConfig = { ...baseConfig, itineraryId: "itin-1" };
  const content: EmbedContent = { itineraryId: null, overrides: { terrain: "winter" } };

  const next = applyEmbedOverrides(config, content);

  expect(next.itineraryId).toBeNull();
  expect(next.terrain).toBe("winter");
});

test("applyEmbedOverrides preserves the route-resolved enrichments (not host-overridable)", () => {
  // Enrichments are display state resolved from the URL/config, never a setItinerary override,
  // so a content switch leaves them exactly as the base config carried them.
  const config: EmbedConfig = { ...baseConfig, enrichments: ["hillshade"] };
  const content: EmbedContent = { itineraryId: "itin-9", overrides: { terrain: "winter" } };

  expect(applyEmbedOverrides(config, content).enrichments).toEqual(["hillshade"]);
});

test("applyEmbedOverrides leaves a null overlay/terrain list at the base value", () => {
  const content: EmbedContent = {
    itineraryId: "itin-9",
    overrides: { withOverlays: null, withTerrains: null },
  };

  const next = applyEmbedOverrides(baseConfig, content);

  expect(next.withOverlays).toEqual(baseConfig.withOverlays);
  expect(next.withTerrains).toEqual(baseConfig.withTerrains);
});

test("clampEmbedConfigToSecurity forces a safety-restricted control off after an override enables it", () => {
  // The host tries to switch on the overlays control the organization has locked off; the
  // runtime clamp (the same one the route applies on load) forces it back off.
  const content: EmbedContent = {
    itineraryId: "itin-9",
    overrides: { withOverlaysControl: true },
  };
  const rules: EmbedSafetyRules = { ...ungatedRules, with_overlays_control: false };

  const next = clampEmbedConfigToSecurity(applyEmbedOverrides(baseConfig, content), rules);

  expect(next.withOverlaysControl).toBe(false);
});

test("clampEmbedConfigToSecurity holds the overlay to the organization's enforced cap", () => {
  // A host posts a display list that offers the whole catalog; the cap permits slopes alone.
  const content: EmbedContent = { itineraryId: "itin-9", overrides: { withOverlays: ["*"] } };
  const config: EmbedConfig = { ...baseConfig, enrichments: ["snow"], overlay: "temperature" };

  const next = clampEmbedConfigToSecurity(applyEmbedOverrides(config, content), {
    ...ungatedRules,
    with_overlays: ["slopes"],
  });

  expect(next).toMatchObject({ enrichments: [], overlay: null, withOverlays: ["slopes"] });
});

test("clampEmbedConfigToSecurity offers no overlay under a cap that refuses every one", () => {
  const config: EmbedConfig = { ...baseConfig, enrichments: ["snow"], overlay: "temperature" };

  const next = clampEmbedConfigToSecurity(config, { ...ungatedRules, with_overlays: [] });

  // The overlays are dropped; the time slider is its own rule, which this one does not touch.
  expect(next).toMatchObject({ enrichments: [], overlay: null });
  expect(next.withOverlaysControl).toBe(config.withOverlaysControl);
});

test("clampEmbedConfigToSecurity holds the time slider to the time control alone", () => {
  // with_overlays ["*"] and with_overlays_control false: every overlay stays on offer, and the
  // slider goes; the reverse keeps the slider whatever the overlays read.
  const config: EmbedConfig = { ...baseConfig, overlay: "slopes", withOverlaysControl: true };

  const noHistory = clampEmbedConfigToSecurity(config, {
    ...ungatedRules,
    with_overlays: ["*"],
    with_overlays_control: false,
  });
  expect(noHistory).toMatchObject({ overlay: "slopes", withOverlaysControl: false });

  const history = clampEmbedConfigToSecurity(config, {
    ...ungatedRules,
    with_overlays: [],
    with_overlays_control: true,
  });
  expect(history).toMatchObject({ overlay: null, withOverlaysControl: true });
});

test("clampEmbedConfigToSecurity switches a dependent field off when an override hides what it needs", () => {
  // A host hides the elevation chart and asks for the analysis and the pace control, which are
  // read against it.
  const content: EmbedContent = {
    itineraryId: "itin-9",
    overrides: {
      withProfileAnalysis: true,
      withProfileElevation: false,
      withProfilePaceControl: true,
    },
  };

  const next = clampEmbedConfigToSecurity(applyEmbedOverrides(baseConfig, content), ungatedRules);

  expect(next).toMatchObject({ withProfileAnalysis: false, withProfilePaceControl: false });
});

test("clampEmbedConfigToSecurity switches a dependent field off when a safety rule hides what it needs", () => {
  const next = clampEmbedConfigToSecurity(baseConfig, {
    ...ungatedRules,
    with_profile_elevation: false,
  });

  expect(next).toMatchObject({
    withProfileAnalysis: false,
    withProfileElevation: false,
    withProfilePaceControl: false,
  });
});
