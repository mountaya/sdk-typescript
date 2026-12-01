import { expect, test } from "vite-plus/test";

import type { EmbeddedStudioDefaultProps } from "../../rules/types.js";
import type { EmbedConfig } from "../../search/rules/params.js";
import {
  ALLOWLIST_WILDCARD,
  type AllowlistMode,
  type AllowlistVariant,
  allowlistForMode,
  allowlistMode,
  allowlistUnrestricted,
  clampConfigToSafetyRules,
  type EmbedSafetyRules,
  isFieldRestricted,
} from "./safetyRules.js";
import { resolveEmbedDefaults } from "./snippet.js";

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

/**
 * defaultProps seeds a fully-resolved EmbedConfig with every gated capability enabled,
 * so a clamp's effect (forcing a restricted field off) is observable against a config
 * that started on.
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

const baseConfig: EmbedConfig = resolveEmbedDefaults(defaultProps);

test("isFieldRestricted reports a gated field restricted only when its rule is present and false", () => {
  // The overlays-control field is gated by with_overlays_control; with that rule
  // explicitly false the organization has withheld the capability, so the field is restricted.
  const rules: EmbedSafetyRules = { ...ungatedRules, with_overlays_control: false };

  expect(isFieldRestricted("withOverlaysControl", rules)).toBe(true);
});

test("isFieldRestricted treats a present-and-true rule as unrestricted", () => {
  // The same gated field, but its governing rule is true (the organization allows it), so the
  // wizard leaves it freely configurable.
  expect(isFieldRestricted("withOverlaysControl", ungatedRules)).toBe(false);
});

test("isFieldRestricted leaves every field unrestricted when the org carries no safety rules", () => {
  // With no safety rules at all, nothing is gated: a gated key is unrestricted.
  expect(isFieldRestricted("withProfileElevation", undefined)).toBe(false);
});

test("isFieldRestricted never restricts a field that carries no safety rule", () => {
  // Street View carries no safety-rules flag, so even a rules object that disables every
  // gated capability does not restrict it.
  const allOff: EmbedSafetyRules = {
    ...ungatedRules,
    with_collection_itineraries: false,
    with_collection_zones: false,
    with_overlays_control: false,
    with_profile_analysis: false,
    with_profile_elevation: false,
  };

  expect(isFieldRestricted("withStreetviewControl", allOff)).toBe(false);
});

test("the wildcard of an allowlist is the entry the platform writes", () => {
  // The value is the wire's: the tile API and an embed's URL spell it, so it is held as a literal
  // here and read from the one declaration everywhere else.
  expect(ALLOWLIST_WILDCARD).toBe("*");
  expect(allowlistUnrestricted([ALLOWLIST_WILDCARD])).toBe(true);
});

test("allowlistUnrestricted reads an empty display list, and the wildcard, as the whole catalog", () => {
  // A display list offers everything when it is empty or holds "*".
  expect(allowlistUnrestricted([])).toBe(true);
  expect(allowlistUnrestricted(["*"])).toBe(true);
});

test("allowlistUnrestricted honours the wildcard wherever it sits in the list", () => {
  // A slug ahead of the wildcard does not turn the list into a cap: the tile API reads "*"
  // anywhere in the enforced cap as everything, and a display list reads it the same way.
  expect(allowlistUnrestricted(["slopes", "*"])).toBe(true);
  expect(allowlistUnrestricted(["slopes", "avalanche", "*"])).toBe(true);
});

test("allowlistUnrestricted treats a concrete allowlist as a real cap", () => {
  // A non-empty list with no wildcard in it is a genuine restriction.
  expect(allowlistUnrestricted(["slopes", "avalanche"])).toBe(false);
});

test("clampConfigToSafetyRules forces a restricted boolean off and leaves other fields untouched", () => {
  // Only the overlays control is restricted; the clamp must turn it off while leaving
  // every other field (the overlay allowlist and the other gated booleans included)
  // exactly as the config carried them.
  const rules: EmbedSafetyRules = { ...ungatedRules, with_overlays_control: false };

  const clamped = clampConfigToSafetyRules(baseConfig, rules);

  expect(clamped.withOverlaysControl).toBe(false);
  expect(clamped.withProfileElevation).toBe(true);
  expect(clamped.withStreetviewControl).toBe(true);
  expect(clamped.withOverlays).toEqual(baseConfig.withOverlays);
});

test("clampConfigToSafetyRules returns the same reference when no rule bites", () => {
  // No gated capability is withheld, so the config is already safety-clean and the clamp
  // returns it unchanged by reference (referentially stable for a clamped seed/patch).
  expect(clampConfigToSafetyRules(baseConfig, ungatedRules)).toBe(baseConfig);
});

test("clampConfigToSafetyRules returns the same reference when there are no safety rules", () => {
  // With no rules at all there is nothing to clamp, so the config passes through by
  // reference.
  expect(clampConfigToSafetyRules(baseConfig, undefined)).toBe(baseConfig);
});

test("clampConfigToSafetyRules leaves a restricted-but-already-off field as the same reference", () => {
  // The overlays control is restricted, but the config already has it off, so the clamp
  // finds nothing to change and returns the same reference.
  const offConfig: EmbedConfig = { ...baseConfig, withOverlaysControl: false };
  const rules: EmbedSafetyRules = { ...ungatedRules, with_overlays_control: false };

  expect(clampConfigToSafetyRules(offConfig, rules)).toBe(offConfig);
});

test("allowlistMode reads the wildcard as all under both variants, wherever it sits in the list", () => {
  for (const variant of ["cap", "display"] as const) {
    expect(allowlistMode([ALLOWLIST_WILDCARD], variant)).toBe("all");
    expect(allowlistMode(["slope", ALLOWLIST_WILDCARD], variant)).toBe("all");
    expect(allowlistMode([ALLOWLIST_WILDCARD, "slope"], variant)).toBe("all");
  }
});

test("allowlistMode reads an empty list as none for a cap, which refuses everything, and as all for a display list", () => {
  expect(allowlistMode([], "cap")).toBe("none");
  expect(allowlistMode([], "display")).toBe("all");
});

test("allowlistMode reads any other list as the specific set it names, under both variants", () => {
  expect(allowlistMode(["slope"], "cap")).toBe("specific");
  expect(allowlistMode(["slope", "snow-depth"], "display")).toBe("specific");
  // An empty entry is an entry: the list is not empty, and it holds no wildcard.
  expect(allowlistMode([""], "cap")).toBe("specific");
});

test("allowlistMode and allowlistUnrestricted agree on a display list", () => {
  for (const allowed of [[], [ALLOWLIST_WILDCARD], ["slope"], ["slope", ALLOWLIST_WILDCARD]]) {
    expect(allowlistMode(allowed, "display") === "all").toBe(allowlistUnrestricted(allowed));
  }
});

test("allowlistForMode writes all as the wildcard for a cap and as the empty list for a display list", () => {
  expect(allowlistForMode("all", "cap", ["slope"])).toEqual([ALLOWLIST_WILDCARD]);
  expect(allowlistForMode("all", "display", ["slope"])).toEqual([]);
});

test("allowlistForMode writes none as the empty list, and a specific set as a copy of the selection", () => {
  const selection = ["slope", "snow-depth"];

  expect(allowlistForMode("none", "cap", selection)).toEqual([]);
  expect(allowlistForMode("specific", "cap", selection)).toEqual(selection);
  expect(allowlistForMode("specific", "display", selection)).not.toBe(selection);
});

test("a list written for a mode reads back as that mode, for every mode a variant offers", () => {
  const offered: readonly (readonly [AllowlistVariant, AllowlistMode])[] = [
    ["cap", "all"],
    ["cap", "none"],
    ["cap", "specific"],
    ["display", "all"],
    ["display", "specific"],
  ];

  for (const [variant, mode] of offered) {
    expect(allowlistMode(allowlistForMode(mode, variant, ["slope"]), variant)).toBe(mode);
  }
});

test("a display list has no none: written for it, the list reads as all", () => {
  expect(allowlistMode(allowlistForMode("none", "display", ["slope"]), "display")).toBe("all");
});

test("a specific set that names nothing reads as the empty list does under its variant", () => {
  expect(allowlistMode(allowlistForMode("specific", "cap", []), "cap")).toBe("none");
  expect(allowlistMode(allowlistForMode("specific", "display", []), "display")).toBe("all");
});
