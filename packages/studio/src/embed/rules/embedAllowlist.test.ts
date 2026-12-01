import { expect, test } from "vite-plus/test";

import type { EmbeddedStudioDefaultProps } from "../../rules/types.js";
import type { EmbedConfig } from "../../search/rules/params.js";
import {
  clampConfigToAllowlists,
  layersControlOffered,
  overlaysOffered,
} from "./embedAllowlist.js";
import { resolveEmbedDefaults } from "./snippet.js";

/**
 * defaultProps seeds a fully-resolved EmbedConfig with an active overlay and a concrete
 * base terrain, so an allowlist clamp's effect (dropping the overlay / falling back the
 * terrain) is observable. The allowlists themselves are set per test on the resolved
 * config rather than here.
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
  with_overlays: [],
  with_overlays_control: true,
  with_preferences_control: true,
  with_profile_analysis: true,
  with_profile_characteristics: true,
  with_profile_elevation: true,
  with_profile_pace_control: true,
  with_streetview_control: true,
  with_terrains: [],
};

const baseConfig: EmbedConfig = resolveEmbedDefaults(defaultProps);

test("drops the active overlay when a restricted overlay allowlist does not permit it", () => {
  // The list offers only the avalanche overlay, but a URL asks for the temperature one as
  // the active overlay. The clamp drops it so it cannot paint.
  const config: EmbedConfig = {
    ...baseConfig,
    overlay: "temperature",
    withOverlays: ["avalanche"],
  };

  expect(clampConfigToAllowlists(config).overlay).toBeNull();
});

test("keeps the active overlay when it is on the restricted allowlist", () => {
  const config: EmbedConfig = {
    ...baseConfig,
    overlay: "avalanche",
    withOverlays: ["avalanche", "temperature"],
  };

  expect(clampConfigToAllowlists(config).overlay).toBe("avalanche");
});

test("keeps the active overlay when the allowlist is unrestricted (empty or wildcard)", () => {
  // An empty allowlist and the wildcard both mean "all allowed", so the active overlay
  // survives.
  const empty: EmbedConfig = { ...baseConfig, overlay: "temperature", withOverlays: [] };
  const wildcard: EmbedConfig = { ...baseConfig, overlay: "temperature", withOverlays: ["*"] };

  expect(clampConfigToAllowlists(empty).overlay).toBe("temperature");
  expect(clampConfigToAllowlists(wildcard).overlay).toBe("temperature");
});

test("reads a wildcard anywhere in either list as unrestricted", () => {
  // "*" offers the whole catalog wherever it sits, so a slug ahead of it caps nothing: the
  // active overlay and the enrichments survive, and the terrain does not fall back to the
  // slug that happens to come first.
  const config: EmbedConfig = {
    ...baseConfig,
    enrichments: ["hillshade"],
    overlay: "temperature",
    terrain: "topo",
    withOverlays: ["avalanche", "*"],
    withTerrains: ["satellite", "*"],
  };

  expect(clampConfigToAllowlists(config)).toBe(config);
});

test("drops enrichment slugs a restricted overlay allowlist does not permit", () => {
  // The list names enrichments and classic overlays alike, so a restricted allowlist strips
  // an enrichment it leaves out just as it drops the active overlay.
  const config: EmbedConfig = {
    ...baseConfig,
    enrichments: ["hillshade", "aspectslope"],
    withOverlays: ["hillshade"],
  };

  expect(clampConfigToAllowlists(config).enrichments).toEqual(["hillshade"]);
});

test("keeps every enrichment when the overlay allowlist is unrestricted (empty or wildcard)", () => {
  const empty: EmbedConfig = { ...baseConfig, enrichments: ["hillshade"], withOverlays: [] };
  const wildcard: EmbedConfig = { ...baseConfig, enrichments: ["hillshade"], withOverlays: ["*"] };

  expect(clampConfigToAllowlists(empty).enrichments).toEqual(["hillshade"]);
  expect(clampConfigToAllowlists(wildcard).enrichments).toEqual(["hillshade"]);
});

test("falls back to the first allowed terrain when the active terrain is off a restricted allowlist", () => {
  // The organization allows only satellite + outdoor, but the active terrain is topo. The base
  // map always needs a terrain, so the clamp substitutes the first allowed slug rather
  // than dropping it.
  const config: EmbedConfig = {
    ...baseConfig,
    terrain: "topo",
    withTerrains: ["satellite", "outdoor"],
  };

  expect(clampConfigToAllowlists(config).terrain).toBe("satellite");
});

test("keeps the active terrain when it is on the restricted allowlist", () => {
  const config: EmbedConfig = {
    ...baseConfig,
    terrain: "outdoor",
    withTerrains: ["satellite", "outdoor"],
  };

  expect(clampConfigToAllowlists(config).terrain).toBe("outdoor");
});

test("keeps the active terrain when the terrain allowlist is unrestricted", () => {
  const config: EmbedConfig = { ...baseConfig, terrain: "topo", withTerrains: [] };

  expect(clampConfigToAllowlists(config).terrain).toBe("topo");
});

test("returns the same reference when neither allowlist bites", () => {
  // No active overlay to drop and an unrestricted terrain allowlist that already permits
  // the active terrain: nothing changes, so the config passes through by reference.
  const config: EmbedConfig = { ...baseConfig, overlay: null, withOverlays: [], withTerrains: [] };

  expect(clampConfigToAllowlists(config)).toBe(config);
});

test("clamps both the overlay and the terrain in one pass when both are disallowed", () => {
  const config: EmbedConfig = {
    ...baseConfig,
    overlay: "temperature",
    terrain: "topo",
    withOverlays: ["avalanche"],
    withTerrains: ["satellite"],
  };

  const clamped = clampConfigToAllowlists(config);

  expect(clamped.overlay).toBeNull();
  expect(clamped.terrain).toBe("satellite");
});

test("a null active overlay is left null under a restricted allowlist", () => {
  // Nothing to drop when no overlay is active; the restricted allowlist is a no-op for
  // the overlay field.
  const config: EmbedConfig = { ...baseConfig, overlay: null, withOverlays: ["avalanche"] };

  expect(clampConfigToAllowlists(config).overlay).toBeNull();
});

test("drops an active overlay and the enrichments the enforced cap leaves out, whatever the display list offers", () => {
  // The display list offers the whole catalog, but the organization's cap permits slopes alone.
  const config: EmbedConfig = {
    ...baseConfig,
    enrichments: ["snow", "slopes"],
    overlay: "temperature",
    withOverlays: ["*"],
  };

  const clamped = clampConfigToAllowlists(config, ["slopes"]);

  expect(clamped.overlay).toBeNull();
  expect(clamped.enrichments).toEqual(["slopes"]);
});

test("narrows an unrestricted display list to the slugs the enforced cap names", () => {
  const empty: EmbedConfig = { ...baseConfig, withOverlays: [] };
  const wildcard: EmbedConfig = { ...baseConfig, withOverlays: ["*"] };

  expect(clampConfigToAllowlists(empty, ["slopes", "avalanche"]).withOverlays).toEqual([
    "slopes",
    "avalanche",
  ]);
  expect(clampConfigToAllowlists(wildcard, ["slopes"]).withOverlays).toEqual(["slopes"]);
});

test("narrows a specific display list to its intersection with the enforced cap", () => {
  const config: EmbedConfig = { ...baseConfig, withOverlays: ["temperature", "slopes"] };

  expect(clampConfigToAllowlists(config, ["slopes", "avalanche"]).withOverlays).toEqual(["slopes"]);
});

test("drops every overlay the enforced cap refuses, and leaves the time slider alone", () => {
  // An empty display list reads as the whole catalog, so the clamp cannot write the refusal into
  // it: the picker is hidden where the controls' configuration is read with the same cap
  // (layersControlOffered). The time slider is another rule, and never touched here.
  const config: EmbedConfig = {
    ...baseConfig,
    enrichments: ["hillshade"],
    overlay: "temperature",
    withOverlays: ["temperature"],
    withOverlaysControl: true,
  };

  const refusingAll = clampConfigToAllowlists({ ...config, withOverlays: ["*"] }, []);
  const disjoint = clampConfigToAllowlists(config, ["slopes"]);

  expect(refusingAll).toMatchObject({ enrichments: [], overlay: null, withOverlaysControl: true });
  expect(disjoint).toMatchObject({ enrichments: [], overlay: null, withOverlaysControl: true });
  expect(layersControlOffered(refusingAll, [])).toBe(false);
  expect(layersControlOffered(disjoint, ["slopes"])).toBe(false);
});

test("an overlay cap admitting every overlay offers the picker with the time slider off", () => {
  // The failure the time slider once caused: an agreement granting overlays and not history
  // (with_overlays ["*"], with_overlays_control false) lost its layers button too.
  const config: EmbedConfig = { ...baseConfig, withOverlays: [], withOverlaysControl: false };

  expect(clampConfigToAllowlists(config, ["*"])).toBe(config);
  expect(layersControlOffered(config, ["*"])).toBe(true);
});

test("overlaysOffered reads the display list inside the cap", () => {
  expect(overlaysOffered([], undefined)).toBe(true);
  expect(overlaysOffered([], ["*"])).toBe(true);
  expect(overlaysOffered(["slopes"], ["*", "snow"])).toBe(true);
  expect(overlaysOffered([], [])).toBe(false);
  expect(overlaysOffered(["slopes"], [])).toBe(false);
  expect(overlaysOffered([], ["slopes"])).toBe(true);
  expect(overlaysOffered(["*"], ["slopes"])).toBe(true);
  expect(overlaysOffered(["slopes", "snow"], ["snow"])).toBe(true);
  expect(overlaysOffered(["slopes"], ["snow"])).toBe(false);
});

test("layersControlOffered raises the button for a terrain list naming terrains, however the overlays read", () => {
  const lists = { withOverlays: [], withTerrains: ["topo", "satellite"] };

  expect(layersControlOffered(lists, [])).toBe(true);
  expect(layersControlOffered(lists, undefined)).toBe(true);
});

test("layersControlOffered raises nothing for a terrain list that restricts nothing, however it is spelled", () => {
  // An empty list and one holding the wildcard both state the whole catalog: the list narrows
  // what the panel shows and adds no reason to open it.
  for (const withTerrains of [[], ["*"], ["topo", "*"]]) {
    expect(layersControlOffered({ withOverlays: [], withTerrains }, []), String(withTerrains)).toBe(
      false,
    );
    expect(
      layersControlOffered({ withOverlays: [], withTerrains }, ["*"]),
      String(withTerrains),
    ).toBe(true);
  }
});

test("a cap that permits the whole catalog, or no cap at all, changes nothing", () => {
  const config: EmbedConfig = {
    ...baseConfig,
    enrichments: ["hillshade"],
    overlay: "temperature",
    withOverlays: [],
  };

  expect(clampConfigToAllowlists(config, ["*"])).toBe(config);
  expect(clampConfigToAllowlists(config, undefined)).toBe(config);
});

test("keeps the same reference when the display list already sits inside the enforced cap", () => {
  const config: EmbedConfig = {
    ...baseConfig,
    enrichments: ["slopes"],
    overlay: "avalanche",
    withOverlays: ["avalanche", "slopes"],
  };

  expect(clampConfigToAllowlists(config, ["slopes", "avalanche", "snow"])).toBe(config);
});
