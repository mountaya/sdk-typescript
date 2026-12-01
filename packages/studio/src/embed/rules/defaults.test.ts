import { describe, expect, test } from "vite-plus/test";

import type { EmbeddedStudioDefaultProps } from "../../rules/types.js";
import {
  normalizeDefaultProps,
  resolveOrgEmbedDefaults,
  type StoredEmbedDefaults,
} from "./defaults.js";
import { resolveEmbedDefaults } from "./snippet.js";

/**
 * backendDefaultProps is the defaults a newly provisioned organization carries, as the
 * platform provisions them. `embedFallbackProps`, used when an organization has no
 * default_props at all, must resolve to exactly the same EmbedConfig, so the fallback and the
 * provisioned baseline never drift. When the provisioned defaults change, this fixture changes
 * with them.
 */
const backendDefaultProps: EmbeddedStudioDefaultProps = {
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
  with_profile_analysis: false,
  with_profile_characteristics: true,
  with_profile_elevation: true,
  with_profile_pace_control: true,
  with_streetview_control: false,
  with_terrains: [],
};

describe("embed defaults parity with backend onboarding defaults", () => {
  test("the hardcoded fallback resolves to the same config a fresh org carries", () => {
    // An organization with NO default_props (resolveOrgEmbedDefaults(undefined)) falls through
    // to embedFallbackProps; a newly provisioned organization carries the provisioned defaults
    // verbatim. Both must resolve to one and the same EmbedConfig, proving the fallback mirrors
    // the provisioned props field for field.
    const fromFallback = resolveOrgEmbedDefaults(undefined);
    const fromBackendProps = resolveEmbedDefaults(backendDefaultProps);

    expect(fromFallback).toEqual(fromBackendProps);
  });

  test("the resolved fallback reflects the backend control flags", () => {
    const config = resolveOrgEmbedDefaults(undefined);

    // Spot-check the flags of the provisioned baseline: navigation + preferences on, the
    // elevation + characteristics profile sections on with analysis off, both collection content
    // toggles on, and street view / directions / overlays-control off.
    expect(config.withNavigationControl).toBe(true);
    expect(config.withPreferencesControl).toBe(true);
    expect(config.withProfileElevation).toBe(true);
    expect(config.withProfileCharacteristics).toBe(true);
    expect(config.withProfileAnalysis).toBe(false);
    expect(config.withStreetviewControl).toBe(false);
    expect(config.withDirectionsControl).toBe(false);
    expect(config.withOverlaysControl).toBe(false);
    expect(config.preferredTheme).toBe("light");
  });

  test("normalizeDefaultProps returns the fallback baseline for an org with no props", () => {
    // The fallback is the exact baseline normalizeDefaultProps yields when handed
    // nothing, so the live embed route's null-default_props branch and the wizard's
    // Reset both start from the same place.
    expect(normalizeDefaultProps(undefined)).toEqual(backendDefaultProps);
  });
});

/**
 * storedDefaults is an organization's stored defaults as a host hands them over, every value
 * recognised and none the baseline's, so a member that fell back shows.
 */
const storedDefaults: StoredEmbedDefaults = {
  preferred_language: "fr",
  preferred_theme: "dark",
  preferred_unit_length: "imperial",
  preferred_unit_pace: "per-distance",
  preferred_unit_slope: "percentage",
  preferred_unit_temperature: "fahrenheit",
  segments_color: "#336699",
  terrain: "satellite",
  terrain_variant: "dark",
  with_access_restrictions: true,
  with_collection_itineraries: false,
  with_collection_zones: false,
  with_directions_control: true,
  with_download_control: true,
  with_navigation_control: false,
  with_overlays: ["weather"],
  with_overlays_control: true,
  with_preferences_control: false,
  with_profile_analysis: true,
  with_profile_characteristics: false,
  with_profile_elevation: false,
  with_profile_pace_control: false,
  with_streetview_control: true,
  with_terrains: ["topo", "satellite"],
};

describe("normalizeDefaultProps, member by member", () => {
  test("keeps every stored value this build recognises", () => {
    expect(normalizeDefaultProps(storedDefaults)).toEqual(storedDefaults);
  });

  test.each([
    ["preferred_language", "tlh", "en"],
    ["preferred_theme", "sepia", "light"],
    ["preferred_unit_length", "nautical", "metric"],
    ["preferred_unit_pace", "per-lap", "per-time"],
    ["preferred_unit_slope", "radians", "degrees"],
    ["preferred_unit_temperature", "kelvin", "celsius"],
    ["terrain_variant", "sepia", "light"],
    ["terrain", "", "topo"],
  ] as const)("falls back for %s alone when it is stored as %j", (member, stored, fallback) => {
    // One value this build cannot read costs that member its default and never the rest.
    expect(normalizeDefaultProps({ ...storedDefaults, [member]: stored })).toEqual({
      ...storedDefaults,
      [member]: fallback,
    });
  });

  test.each([
    ["preferred_language", "en"],
    ["preferred_theme", "light"],
    ["preferred_unit_length", "metric"],
    ["preferred_unit_pace", "per-time"],
    ["preferred_unit_slope", "degrees"],
    ["preferred_unit_temperature", "celsius"],
    ["segments_color", ""],
    ["terrain", "topo"],
    ["terrain_variant", "light"],
  ] as const)("falls back for %s alone when the record does not carry it", (member, fallback) => {
    expect(normalizeDefaultProps({ ...storedDefaults, [member]: undefined })).toEqual({
      ...storedDefaults,
      [member]: fallback,
    });
  });

  test("falls back for every unreadable member at once, and keeps the readable ones", () => {
    const normalized = normalizeDefaultProps({
      ...storedDefaults,
      preferred_language: "tlh",
      preferred_theme: "sepia",
      preferred_unit_length: "nautical",
      terrain: "",
      terrain_variant: "sepia",
    });

    expect(normalized).toEqual({
      ...storedDefaults,
      preferred_language: "en",
      preferred_theme: "light",
      preferred_unit_length: "metric",
      terrain: "topo",
      terrain_variant: "light",
    });
  });
});

describe("the wizard's baseline over a stored record this build cannot read whole", () => {
  test("resolveOrgEmbedDefaults falls back member by member, and never throws", () => {
    const config = resolveOrgEmbedDefaults({
      ...storedDefaults,
      preferred_language: "tlh",
      preferred_unit_slope: "radians",
      terrain_variant: "sepia",
    });

    expect(config).toMatchObject({
      preferredLanguage: "en",
      preferredTheme: "dark",
      preferredUnitLength: "imperial",
      preferredUnitSlope: "degrees",
      terrain: "satellite",
      terrainVariant: "light",
      withStreetviewControl: true,
      withTerrains: ["topo", "satellite"],
    });
  });

  test("resolveEmbedDefaults falls back member by member for a typed record holding a value outside this build's enums", () => {
    // The record is typed by the contract this build was compiled against, and the stored one
    // may be newer: a language the contract gained since reaches here as a string.
    const newer: string = "tlh";
    const stored: EmbeddedStudioDefaultProps = {
      ...backendDefaultProps,
      preferred_language: newer as EmbeddedStudioDefaultProps["preferred_language"],
      preferred_unit_length: "imperial",
      with_download_control: true,
    };

    expect(() => resolveEmbedDefaults(stored)).not.toThrow();
    expect(resolveEmbedDefaults(stored)).toMatchObject({
      preferredLanguage: "en",
      preferredUnitLength: "imperial",
      withDownloadControl: true,
    });
  });
});
