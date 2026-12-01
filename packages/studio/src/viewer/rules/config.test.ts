import { expect, test } from "vite-plus/test";

import { resolveOrgEmbedDefaults } from "../../embed/rules/defaults.js";
import { type EmbedConfig, embedConfigSchema } from "../../search/rules/params.js";
import {
  clampStudioConfigToSafetyRules,
  defaultStudioConfig,
  embedConfigToStudioConfig,
  studioConfigSchema,
} from "./config.js";

/**
 * embedConfig is a resolved EmbedConfig fixture. Its control flags carry a deliberate mix of
 * true and false and its terrain and allowlists carry distinct values, so each assertion proves
 * the projected field tracked its source rather than landing on a coincidental default. The
 * content selectors, preferences and profile flags are present (the embed shape carries them),
 * and the projection must drop every one.
 */
const embedConfig: EmbedConfig = {
  activity: "hiking",
  collectionId: "col-1",
  embedded: true,
  enrichments: ["hillshade"],
  itineraryId: "itin-1",
  overlay: "slopes",
  preferredLanguage: "fr",
  preferredTheme: "dark",
  preferredUnitLength: "imperial",
  preferredUnitPace: "per-time",
  preferredUnitSlope: "percentage",
  preferredUnitTemperature: "fahrenheit",
  segmentsColor: "#336699",
  terrain: "satellite",
  terrainVariant: "dark",
  withAccessRestrictions: true,
  withCollectionItineraries: true,
  withCollectionZones: true,
  withDirectionsControl: false,
  withDownloadControl: true,
  withNavigationControl: false,
  withOverlays: ["slopes", "weather"],
  withOverlaysControl: true,
  withPreferencesControl: false,
  withProfileAnalysis: false,
  withProfileCharacteristics: false,
  withProfileElevation: false,
  withProfilePaceControl: false,
  withStreetviewControl: true,
  withTerrains: ["topo", "satellite"],
};

test("embedConfigToStudioConfig maps every StudioConfig field one-to-one from the EmbedConfig, the layers control aside", () => {
  expect(embedConfigToStudioConfig(embedConfig)).toEqual({
    terrain: "satellite",
    terrainVariant: "dark",
    withDirectionsControl: false,
    withDownloadControl: true,
    withLayersControl: true,
    withNavigationControl: false,
    withOverlays: ["slopes", "weather"],
    withOverlaysControl: true,
    withPreferencesControl: false,
    withStreetviewControl: true,
    withTerrains: ["topo", "satellite"],
  });
});

test("embedConfigToStudioConfig drops the content, preference and profile fields", () => {
  const config = embedConfigToStudioConfig(embedConfig);

  // The projection carries the control-visibility subset alone; none of the embed's content
  // selectors, preferences or profile flags reach a component through it.
  expect(config).not.toHaveProperty("collectionId");
  expect(config).not.toHaveProperty("embedded");
  expect(config).not.toHaveProperty("enrichments");
  expect(config).not.toHaveProperty("itineraryId");
  expect(config).not.toHaveProperty("preferredLanguage");
  expect(config).not.toHaveProperty("withProfileElevation");
});

test("embedConfigToStudioConfig flips with its source rather than answering from a default", () => {
  const config = embedConfigToStudioConfig({
    ...embedConfig,
    terrain: "topo",
    terrainVariant: "light",
    withNavigationControl: true,
    withOverlays: [],
    withPreferencesControl: true,
    withStreetviewControl: false,
    withTerrains: [],
  });

  expect(config.terrain).toBe("topo");
  expect(config.terrainVariant).toBe("light");
  expect(config.withNavigationControl).toBe(true);
  expect(config.withPreferencesControl).toBe(true);
  expect(config.withStreetviewControl).toBe(false);
  expect(config.withOverlays).toEqual([]);
  expect(config.withTerrains).toEqual([]);
});

test("embedConfigToStudioConfig answers the layers control from the display lists read inside the cap", () => {
  // The layers button is its own gate, never the time slider: an agreement granting every
  // overlay and no history keeps the button.
  const noHistory = {
    ...embedConfig,
    withOverlays: [],
    withOverlaysControl: false,
    withTerrains: [],
  };
  expect(embedConfigToStudioConfig(noHistory, ["*"])).toMatchObject({
    withLayersControl: true,
    withOverlaysControl: false,
  });

  // A cap admitting no overlay hides the picker, and the slider stays as the embed states it.
  const history = { ...noHistory, withOverlaysControl: true };
  expect(embedConfigToStudioConfig(history, [])).toMatchObject({
    withLayersControl: false,
    withOverlaysControl: true,
  });

  // A terrain list naming terrains raises the button whatever the cap leaves.
  expect(
    embedConfigToStudioConfig({ ...history, withTerrains: ["topo", "satellite"] }, []),
  ).toMatchObject({ withLayersControl: true });

  // No cap restricts nothing.
  expect(embedConfigToStudioConfig(history).withLayersControl).toBe(true);
});

/**
 * The projection is only writable while the two shapes agree, and neither zod nor tsc says so:
 * `studioConfigSchema.parse` reads properties off a wider object, so an EmbedConfig field
 * RENAMED on one side leaves the projection compiling and silently answering `undefined`,
 * which the parse then rejects at runtime, on a surface, rather than here.
 *
 * So the overlap is asserted from the two schemas themselves, with one exception: the layers
 * control, which no embed states and the projection answers from the lists it does state.
 */
test("every StudioConfig field exists on EmbedConfig, the layers control aside", () => {
  const embedKeys = new Set(Object.keys(embedConfigSchema.shape));
  const unmatched = Object.keys(studioConfigSchema.shape).filter((key) => !embedKeys.has(key));

  expect(unmatched).toEqual(["withLayersControl"]);
  // The honesty half: a shape read that came back empty would pass the line above forever.
  expect(Object.keys(studioConfigSchema.shape).length).toBeGreaterThan(5);
});

/**
 * fromTheWire reads a JSON value as the type a member is declared with, which is how a config a
 * host assembled from a record newer than this build reaches the projection at run time: typed
 * as the member, and holding something else.
 */
const fromTheWire = <T>(json: string): T => JSON.parse(json);

test("embedConfigToStudioConfig falls back to the embed's baseline for a member it cannot read, and keeps the rest", () => {
  const baseline = resolveOrgEmbedDefaults(undefined);
  const config = {
    ...embedConfig,
    terrainVariant: fromTheWire<EmbedConfig["terrainVariant"]>('"sepia"'),
  };

  expect(() => embedConfigToStudioConfig(config)).not.toThrow();
  expect(embedConfigToStudioConfig(config)).toEqual({
    ...embedConfigToStudioConfig(embedConfig),
    terrainVariant: baseline.terrainVariant,
  });
});

test("embedConfigToStudioConfig never lifts a control for a flag it cannot read", () => {
  // The fallback is what an embed with no stored defaults offers, where download, directions
  // and street view are off: a flag that cannot be read never reads as a control switched on.
  const baseline = resolveOrgEmbedDefaults(undefined);
  const config = embedConfigToStudioConfig({
    ...embedConfig,
    withDirectionsControl: fromTheWire<boolean>('"yes"'),
    withDownloadControl: fromTheWire<boolean>("1"),
    withOverlays: fromTheWire<string[]>('"slopes"'),
    withStreetviewControl: fromTheWire<boolean>("null"),
  });

  expect(config).toEqual({
    ...embedConfigToStudioConfig(embedConfig),
    withDirectionsControl: baseline.withDirectionsControl,
    withDownloadControl: baseline.withDownloadControl,
    withOverlays: baseline.withOverlays,
    withStreetviewControl: baseline.withStreetviewControl,
  });
  expect(config.withDownloadControl).toBe(false);
  expect(config.withStreetviewControl).toBe(false);
});

test("embedConfigToStudioConfig hands over lists of its own when it falls back", () => {
  // StudioConfig's two lists are mutable, so a caller may write to the answer. The fallback is
  // read from one baseline every call shares, and a write to one answer reaches no later one.
  const baseline = resolveOrgEmbedDefaults(undefined);
  const unreadable = {
    ...embedConfig,
    withOverlays: fromTheWire<string[]>('"slopes"'),
    withTerrains: fromTheWire<string[]>("null"),
  };

  const first = embedConfigToStudioConfig(unreadable);
  first.withOverlays.push("written by a caller");
  first.withTerrains.push("written by a caller");

  const second = embedConfigToStudioConfig(unreadable);
  expect(second.withOverlays).toEqual(baseline.withOverlays);
  expect(second.withTerrains).toEqual(baseline.withTerrains);
  expect(second.withOverlays).not.toBe(first.withOverlays);
  expect(second.withTerrains).not.toBe(first.withTerrains);
});

test("clampStudioConfigToSafetyRules narrows the overlays to the cap and drops the time slider the time control refuses", () => {
  const held = clampStudioConfigToSafetyRules(defaultStudioConfig, {
    with_overlays: ["pois", "hillshade"],
    with_overlays_control: false,
  });

  expect(held).toMatchObject({
    withLayersControl: true,
    withOverlays: ["pois", "hillshade"],
    withOverlaysControl: false,
  });
  // Everything else is the host's, untouched.
  expect({ ...held, withOverlays: [], withOverlaysControl: true }).toEqual(defaultStudioConfig);
});

test("clampStudioConfigToSafetyRules keeps the layers control under a cap admitting every overlay, whatever the time control", () => {
  const held = clampStudioConfigToSafetyRules(defaultStudioConfig, {
    with_overlays: ["*"],
    with_overlays_control: false,
  });

  expect(held).toMatchObject({
    withLayersControl: true,
    withOverlays: [],
    withOverlaysControl: false,
  });
});

test("clampStudioConfigToSafetyRules drops the layers control under a cap admitting nothing, unless the terrains raise it", () => {
  const rules = { with_overlays: [], with_overlays_control: true };

  expect(clampStudioConfigToSafetyRules(defaultStudioConfig, rules)).toMatchObject({
    withLayersControl: false,
    withOverlaysControl: true,
  });
  expect(
    clampStudioConfigToSafetyRules(
      { ...defaultStudioConfig, withTerrains: ["topo", "satellite"] },
      rules,
    ).withLayersControl,
  ).toBe(true);
});

test("clampStudioConfigToSafetyRules intersects a display list the host restricted, and never widens one", () => {
  const config = { ...defaultStudioConfig, withOverlays: ["pois", "weather"] };

  expect(
    clampStudioConfigToSafetyRules(config, { with_overlays: ["pois", "hillshade"] }).withOverlays,
  ).toEqual(["pois"]);
  // A control the host switched off stays off whatever the rules allow.
  const off = { ...defaultStudioConfig, withLayersControl: false, withOverlaysControl: false };
  expect(
    clampStudioConfigToSafetyRules(off, { with_overlays: ["*"], with_overlays_control: true }),
  ).toBe(off);
});

test("clampStudioConfigToSafetyRules answers the same object when no rule bites", () => {
  expect(clampStudioConfigToSafetyRules(defaultStudioConfig, undefined)).toBe(defaultStudioConfig);
  expect(
    clampStudioConfigToSafetyRules(defaultStudioConfig, {
      with_overlays: ["*"],
      with_overlays_control: true,
    }),
  ).toBe(defaultStudioConfig);
  expect(clampStudioConfigToSafetyRules(defaultStudioConfig, {})).toBe(defaultStudioConfig);
});
