import { expect, expectTypeOf, test, vi } from "vite-plus/test";
import type { z } from "zod";

import type * as ElementsUnits from "@mountaya/elements/units";

import { normalizeDefaultProps } from "../../embed/rules/defaults.js";
import type {
  EmbeddedStudioDefaultProps,
  RestLanguage,
  TerrainVariant,
  Theme,
  UnitLength,
  UnitPace,
  UnitSlope,
  UnitTemperature,
} from "../../rules/types.js";
import {
  embedConfigSearchSchema,
  embedSearchSchema,
  embedThemeSchema,
  languageSchema,
  resolveEmbedConfig,
  studioMapStateSearchSchema,
  terrainVariantSchema,
  themeSchema,
  unitLengthSchema,
  unitPaceSchema,
  unitSlopeSchema,
  unitTemperatureSchema,
} from "./params.js";
import {
  TIME_OFFSET_MAX_MINUTES,
  TIME_OFFSET_MIN_MINUTES,
  TIME_WINDOW_FUTURE_HOURS,
  TIME_WINDOW_PAST_HOURS,
} from "./timeWindow.js";

test("the preference-override unions stay in parity with the wire enums", () => {
  // Both-way type equality locks each preference schema's inferred union to the generated wire
  // enum, so a backend enum change that is not mirrored here fails the type check rather than
  // drifting silently (a satisfies bound alone would miss a member a schema drops).
  expectTypeOf<z.infer<typeof languageSchema>>().toEqualTypeOf<RestLanguage>();
  expectTypeOf<z.infer<typeof themeSchema>>().toEqualTypeOf<Theme>();
  expectTypeOf<z.infer<typeof terrainVariantSchema>>().toEqualTypeOf<TerrainVariant>();
  expectTypeOf<z.infer<typeof unitLengthSchema>>().toEqualTypeOf<UnitLength>();
  expectTypeOf<z.infer<typeof unitPaceSchema>>().toEqualTypeOf<UnitPace>();
  expectTypeOf<z.infer<typeof unitSlopeSchema>>().toEqualTypeOf<UnitSlope>();
  expectTypeOf<z.infer<typeof unitTemperatureSchema>>().toEqualTypeOf<UnitTemperature>();
});

test("the unit vocabularies a URL takes are the ones the formatters read", () => {
  // The formatters in `@mountaya/elements/units` state each unit vocabulary for themselves,
  // since that package reads no wire type. A member one side gains alone fails here.
  expectTypeOf<z.infer<typeof unitLengthSchema>>().toEqualTypeOf<ElementsUnits.UnitLength>();
  expectTypeOf<z.infer<typeof unitPaceSchema>>().toEqualTypeOf<ElementsUnits.UnitPace>();
  expectTypeOf<z.infer<typeof unitSlopeSchema>>().toEqualTypeOf<ElementsUnits.UnitSlope>();
  expectTypeOf<
    z.infer<typeof unitTemperatureSchema>
  >().toEqualTypeOf<ElementsUnits.UnitTemperature>();
});

test("each preference vocabulary lists its members in the contract's order", () => {
  // A picker lists a schema's options as written, so the order is part of what a reader sees:
  // the language a new embed opens in comes first, the metric system before the imperial one.
  expect(languageSchema.options).toEqual(["en", "fr", "es", "it", "de", "zh", "ja"]);
  expect(themeSchema.options).toEqual(["auto", "light", "dark"]);
  expect(embedThemeSchema.options).toEqual(["light", "dark"]);
  expect(terrainVariantSchema.options).toEqual(["light", "dark"]);
  expect(unitLengthSchema.options).toEqual(["metric", "imperial"]);
  expect(unitPaceSchema.options).toEqual(["per-time", "per-distance"]);
  expect(unitSlopeSchema.options).toEqual(["degrees", "percentage"]);
  expect(unitTemperatureSchema.options).toEqual(["celsius", "fahrenheit"]);
});

test("embedThemeSchema is the theme vocabulary minus 'auto'", () => {
  // The embed narrows Theme deliberately: an embed renders inside the publisher's
  // page and must match that page's scheme, so it never resolves "auto". Pinning
  // the relationship rather than the literal list means a new Theme member has to
  // be considered here instead of silently bypassing the embed.
  expectTypeOf<z.infer<typeof embedThemeSchema>>().toEqualTypeOf<Exclude<Theme, "auto">>();
});

/**
 * orgDefaults is a fully-populated default_props fixture. Booleans are set to the
 * OPPOSITE of resolveEmbedConfig's hardcoded fallbacks so a test can prove the
 * org default (not the fallback) won when the URL omits a flag.
 */
const orgDefaults: EmbeddedStudioDefaultProps = {
  preferred_language: "fr",
  preferred_theme: "dark",
  preferred_unit_length: "imperial",
  preferred_unit_pace: "per-time",
  preferred_unit_slope: "percentage",
  preferred_unit_temperature: "fahrenheit",
  segments_color: "#336699",
  terrain: "satellite",
  terrain_variant: "dark",
  with_access_restrictions: false,
  with_collection_itineraries: true,
  with_collection_zones: true,
  with_directions_control: true,
  with_download_control: true,
  with_navigation_control: false,
  with_overlays: ["slopes"],
  with_overlays_control: true,
  with_preferences_control: false,
  with_profile_analysis: false,
  with_profile_characteristics: false,
  with_profile_elevation: false,
  with_profile_pace_control: false,
  with_streetview_control: true,
  with_terrains: ["topo", "satellite"],
};

test("studioMapStateSearchSchema parses content params and drops empty strings", () => {
  const parsed = studioMapStateSearchSchema.parse({
    activity: "hiking",
    collection_id: "",
    overlay: "slopes",
    terrain: "topo",
  });

  expect(parsed.activity).toBe("hiking");
  expect(parsed.overlay).toBe("slopes");
  expect(parsed.terrain).toBe("topo");
  // An empty string reads as absent.
  expect(parsed.collection_id).toBeUndefined();
});

test("studioMapStateSearchSchema reads a shared activity in the spelling it had before the rename", () => {
  // A shared search URL may name its activity run together (`hikingandtrail`), a spelling that
  // lives in someone's page or message where no store can migrate it. It is read as the
  // kebab-case slug it names; the kebab-case spelling, and anything that is neither, read as
  // written.
  const activityOf = (activity: string) => studioMapStateSearchSchema.parse({ activity }).activity;

  expect(activityOf("hikingandtrail")).toBe("hiking-and-trail");
  expect(activityOf("crosscountryskiing")).toBe("cross-country-skiing");
  expect(activityOf("hiking-and-trail")).toBe("hiking-and-trail");
  expect(activityOf("running")).toBe("running");
  expect(activityOf("kitesurfing")).toBe("kitesurfing");
});

test("studioMapStateSearchSchema parses enrichments into a slug array", () => {
  // A single value normalizes to a one-element array (the repeated-param shape).
  expect(studioMapStateSearchSchema.parse({ enrichments: "hillshade" }).enrichments).toEqual([
    "hillshade",
  ]);
  // Repeated params arrive as an array and pass through in order.
  expect(
    studioMapStateSearchSchema.parse({ enrichments: ["hillshade", "aspectslope"] }).enrichments,
  ).toEqual(["hillshade", "aspectslope"]);
  // An absent param resolves to undefined (the studio reads it as "no enrichments").
  expect(studioMapStateSearchSchema.parse({}).enrichments).toBeUndefined();
});

test("studioMapStateSearchSchema parses time_offset and clamps it to the slider window", () => {
  // A value inside the window is kept verbatim.
  expect(studioMapStateSearchSchema.parse({ time_offset: "-1080" }).time_offset).toBe(-1080);
  expect(studioMapStateSearchSchema.parse({ time_offset: 720 }).time_offset).toBe(720);
  // Out-of-window values clamp to the nearest edge (−71h .. +144h) rather than drop.
  expect(studioMapStateSearchSchema.parse({ time_offset: "-100000" }).time_offset).toBe(-4260);
  expect(studioMapStateSearchSchema.parse({ time_offset: "100000" }).time_offset).toBe(8640);
  // An absent or unparseable offset resolves to undefined (the studio reads "now").
  expect(studioMapStateSearchSchema.parse({}).time_offset).toBeUndefined();
  expect(studioMapStateSearchSchema.parse({ time_offset: "soon" }).time_offset).toBeUndefined();
});

test("the time_offset clamp is the forecast window's, in minutes, and no figure of its own", async () => {
  // The bounds are the window's hours in minutes, and a bound planted in its one declaration
  // moves the clamp with it, which a restated -4260 and 8640 would not: a shared link, the URL
  // state and the time slider are held to one window, declared once.
  expect(TIME_OFFSET_MIN_MINUTES).toBe(-TIME_WINDOW_PAST_HOURS * 60);
  expect(TIME_OFFSET_MAX_MINUTES).toBe(TIME_WINDOW_FUTURE_HOURS * 60);

  vi.resetModules();
  vi.doMock("./timeWindow.js", async (importOriginal) => ({
    ...(await importOriginal<typeof import("./timeWindow.js")>()),
    TIME_OFFSET_MAX_MINUTES: 120,
    TIME_OFFSET_MIN_MINUTES: -60,
  }));

  try {
    const planted = await import("./params.js");
    const parse = (value: string): number | undefined =>
      planted.studioMapStateSearchSchema.parse({ time_offset: value }).time_offset;

    expect(parse("-100000")).toBe(-60);
    expect(parse("100000")).toBe(120);
    expect(parse("-45")).toBe(-45);
    expect(parse("90")).toBe(90);
  } finally {
    vi.doUnmock("./timeWindow.js");
    vi.resetModules();
  }
});

test("studioMapStateSearchSchema parses the content selection alongside the display params", () => {
  // The authenticated /studio page composes this shape with the agent params; the
  // display params ride alongside the itinerary content selection in one parse.
  const parsed = studioMapStateSearchSchema.parse({
    enrichments: "hillshade",
    itinerary_id: "itin-1",
    overlay: "slopes",
    terrain: "winter",
    time_offset: "360",
  });

  expect(parsed.itinerary_id).toBe("itin-1");
  expect(parsed.overlay).toBe("slopes");
  expect(parsed.terrain).toBe("winter");
  expect(parsed.enrichments).toEqual(["hillshade"]);
  expect(parsed.time_offset).toBe(360);
});

test("embedConfigSearchSchema parses textual booleans into a tri-state", () => {
  const parsed = embedConfigSearchSchema.parse({
    with_download_control: "true",
    with_navigation_control: "FALSE",
    with_streetview_control: "not-a-bool",
  });

  expect(parsed.with_download_control).toBe(true);
  expect(parsed.with_navigation_control).toBe(false);
  // An unrecognized value reads as absent (undefined) so the org default wins.
  expect(parsed.with_streetview_control).toBeUndefined();
});

test("embedConfigSearchSchema parses single + multi-value array params", () => {
  const single = embedConfigSearchSchema.parse({ with_overlays: "slopes" });
  expect(single.with_overlays).toEqual(["slopes"]);

  const multi = embedConfigSearchSchema.parse({ with_terrains: ["topo", "satellite"] });
  expect(multi.with_terrains).toEqual(["topo", "satellite"]);
});

test("embedConfigSearchSchema drops out-of-enum preference values (including theme auto)", () => {
  const parsed = embedConfigSearchSchema.parse({
    preferred_language: "martian",
    preferred_theme: "dark",
  });

  expect(parsed.preferred_language).toBeUndefined();
  expect(parsed.preferred_theme).toBe("dark");

  // "auto" is not an embed theme (the embed has no system-following scheme), so an
  // auto URL param is dropped to undefined and the org default wins downstream.
  expect(
    embedConfigSearchSchema.parse({ preferred_theme: "auto" }).preferred_theme,
  ).toBeUndefined();
});

test("embedConfigSearchSchema reads the preferred pace in the spelling it had before the rename", () => {
  // An embed URL pasted into a customer's page may say `per_distance`. Refusing it would hand
  // that embed the organization's default pace in silence, so both spellings read as the
  // kebab-case one and a value that is neither still falls through.
  const paceOf = (pace: string) =>
    embedConfigSearchSchema.parse({ preferred_unit_pace: pace }).preferred_unit_pace;

  expect(paceOf("per_distance")).toBe("per-distance");
  expect(paceOf("per_time")).toBe("per-time");
  expect(paceOf("per-distance")).toBe("per-distance");
  expect(paceOf("sideways")).toBeUndefined();
  expect(embedConfigSearchSchema.parse({}).preferred_unit_pace).toBeUndefined();
});

test("resolveEmbedConfig: an embed URL in the previous spellings keeps its activity and pace", () => {
  const search = embedSearchSchema.parse({
    activity: "skitouring",
    preferred_unit_pace: "per_distance",
  });

  const config = resolveEmbedConfig(search, orgDefaults);

  expect(config.activity).toBe("ski-touring");
  expect(config.preferredUnitPace).toBe("per-distance");
});

test("resolveEmbedConfig: URL value beats the org default", () => {
  const search = embedSearchSchema.parse({
    preferred_language: "en",
    terrain: "topo",
    with_directions_control: "false",
    with_download_control: "false",
    with_access_restrictions: "true",
    with_navigation_control: "true",
  });

  const config = resolveEmbedConfig(search, orgDefaults);

  // URL "true" draws the restricted stretches the org default (false) leaves out.
  expect(config.withAccessRestrictions).toBe(true);
  expect(config.preferredLanguage).toBe("en");
  expect(config.terrain).toBe("topo");
  // URL "false" overrides the org default (true).
  expect(config.withDownloadControl).toBe(false);
  // URL "false" overrides the org default (true) for the directions control too.
  expect(config.withDirectionsControl).toBe(false);
  // URL "true" overrides the org default (false).
  expect(config.withNavigationControl).toBe(true);
});

test("resolveEmbedConfig: org default beats the hardcoded fallback when URL is silent", () => {
  const search = embedSearchSchema.parse({});

  const config = resolveEmbedConfig(search, orgDefaults);

  // Org defaults (opposite of fallbacks) must win.
  expect(config.preferredLanguage).toBe("fr");
  expect(config.terrain).toBe("satellite");
  expect(config.terrainVariant).toBe("dark");
  expect(config.withDirectionsControl).toBe(true);
  expect(config.withDownloadControl).toBe(true);
  expect(config.withProfileElevation).toBe(false);
  expect(config.withStreetviewControl).toBe(true);
  expect(config.withAccessRestrictions).toBe(false);
  expect(config.withOverlays).toEqual(["slopes"]);
  expect(config.withTerrains).toEqual(["topo", "satellite"]);
});

test("resolveEmbedConfig: hardcoded fallback when both URL and org default are silent", () => {
  // A default_props with the array/terrain fields blanked so the fallback path runs.
  const sparse = {
    ...orgDefaults,
    terrain: "",
    with_overlays: [],
    with_terrains: [],
  } satisfies EmbeddedStudioDefaultProps;

  const config = resolveEmbedConfig(embedSearchSchema.parse({}), sparse);

  // Empty terrain string is falsy → the "topo" hardcoded fallback.
  expect(config.terrain).toBe("topo");
  expect(config.withOverlays).toEqual([]);
  expect(config.withTerrains).toEqual([]);
});

test("resolveEmbedConfig: theme resolves to light/dark, clamping an org 'auto' to light", () => {
  // Org default dark, no URL override → dark.
  expect(resolveEmbedConfig(embedSearchSchema.parse({}), orgDefaults).preferredTheme).toBe("dark");

  // An org default of "auto" (valid for the in-app studio + stored default_props)
  // clamps to light: the embed has no system-following scheme.
  const autoOrg = { ...orgDefaults, preferred_theme: "auto" } satisfies EmbeddedStudioDefaultProps;
  expect(resolveEmbedConfig(embedSearchSchema.parse({}), autoOrg).preferredTheme).toBe("light");

  // A URL light override still wins over the org default.
  expect(
    resolveEmbedConfig(
      embedSearchSchema.parse({ preferred_theme: "light", publishable_key: "pk" }),
      orgDefaults,
    ).preferredTheme,
  ).toBe("light");
});

test("resolveEmbedConfig: the org segment color applies when the URL is silent", () => {
  expect(resolveEmbedConfig(embedSearchSchema.parse({}), orgDefaults).segmentsColor).toBe(
    "#336699",
  );
});

test("resolveEmbedConfig: a URL segment color overrides the org default", () => {
  const search = embedSearchSchema.parse({ publishable_key: "pk", segments_color: "#ff6b00" });

  expect(resolveEmbedConfig(search, orgDefaults).segmentsColor).toBe("#ff6b00");
});

test("resolveEmbedConfig: an EMPTY URL segment color clears the org tint for this embed", () => {
  // The empty string is a real value here, not an omission: it is how a publisher
  // turns an org-wide tint off on one embed, so it must beat the org default rather
  // than fall through to it.
  const search = embedSearchSchema.parse({ publishable_key: "pk", segments_color: "" });

  expect(resolveEmbedConfig(search, orgDefaults).segmentsColor).toBe("");
});

test("resolveEmbedConfig: a malformed URL segment color falls through to the org default", () => {
  const search = embedSearchSchema.parse({ publishable_key: "pk", segments_color: "red" });

  expect(resolveEmbedConfig(search, orgDefaults).segmentsColor).toBe("#336699");
});

test("resolveEmbedConfig: a malformed STORED segment color resolves to no tint", () => {
  // The last guard before the value reaches MapLibre, where an invalid color breaks
  // the itinerary layers outright. A bad stored value costs the tint, never the map.
  const brokenOrg = {
    ...orgDefaults,
    segments_color: "rgb(255, 107, 0)",
  } satisfies EmbeddedStudioDefaultProps;

  expect(resolveEmbedConfig(embedSearchSchema.parse({}), brokenOrg).segmentsColor).toBe("");
});

test("resolveEmbedConfig: a collection's zones follow the organization's own default", () => {
  // No URL spells it: what a collection embed draws of its contents is the organization's.
  expect(resolveEmbedConfig(embedSearchSchema.parse({}), orgDefaults).withCollectionZones).toBe(
    true,
  );
  expect(
    resolveEmbedConfig(embedSearchSchema.parse({ with_collection_zones: "true" }), {
      ...orgDefaults,
      with_collection_zones: false,
    }).withCollectionZones,
  ).toBe(false);
});

test.each([
  // [default_props.with_collection_zones, safety_rules.with_collection_zones, resolved]
  [true, true, true],
  [true, false, false],
  [false, true, false],
  [false, false, false],
  [true, undefined, true],
  [false, undefined, false],
] as const)(
  "resolveEmbedConfig: a collection's zones are the default (%s) held to the safety rule (%s)",
  (orgDefault, rule, resolved) => {
    // The server withholds the zone layer from a key while the rule is false, whatever the
    // default says, and does not clamp the publisher's own session: held here too, the preview
    // declares no layer a visitor would be refused.
    const config = resolveEmbedConfig(
      embedSearchSchema.parse({}),
      { ...orgDefaults, with_collection_zones: orgDefault },
      rule === undefined ? {} : { with_collection_zones: rule },
    );

    expect(config.withCollectionZones).toBe(resolved);
  },
);

test("resolveEmbedConfig: a collection's itineraries follow the organization's own default", () => {
  // No URL spells it either: a collection embed's itinerary layer is the organization's setting.
  expect(
    resolveEmbedConfig(embedSearchSchema.parse({}), orgDefaults).withCollectionItineraries,
  ).toBe(true);
  expect(
    resolveEmbedConfig(embedSearchSchema.parse({ with_collection_itineraries: "true" }), {
      ...orgDefaults,
      with_collection_itineraries: false,
    }).withCollectionItineraries,
  ).toBe(false);
});

test.each([
  // [default_props.with_collection_itineraries, safety_rules.with_collection_itineraries, resolved]
  [true, true, true],
  [true, false, false],
  [false, true, false],
  [false, false, false],
  [true, undefined, true],
  [false, undefined, false],
] as const)(
  "resolveEmbedConfig: a collection's itineraries are the default (%s) held to the safety rule (%s)",
  (orgDefault, rule, resolved) => {
    // The server withholds the itinerary layers from a key while the rule is false, and frames a
    // key's embed on what it is served: held here too, a preview under the publisher's session
    // declares no itinerary layer, and frames on no extent, that a visitor would be refused.
    const config = resolveEmbedConfig(
      embedSearchSchema.parse({}),
      { ...orgDefaults, with_collection_itineraries: orgDefault },
      rule === undefined ? {} : { with_collection_itineraries: rule },
    );

    expect(config.withCollectionItineraries).toBe(resolved);
  },
);

test("resolveEmbedConfig: the two collection layers are held to their own rules, not each other's", () => {
  const config = resolveEmbedConfig(embedSearchSchema.parse({}), orgDefaults, {
    with_collection_itineraries: false,
    with_collection_zones: true,
  });

  expect(config).toMatchObject({ withCollectionItineraries: false, withCollectionZones: true });
});

test("resolveEmbedConfig: a collection embed focused on one itinerary still holds the itinerary rule", () => {
  // `itinerary_id` frames the collection on one of its itineraries; it never asks for a layer the
  // organization's rule withholds from a visitor.
  const config = resolveEmbedConfig(
    embedSearchSchema.parse({ collection_id: "col-1", itinerary_id: "itin-1" }),
    orgDefaults,
    { with_collection_itineraries: false },
  );

  expect(config).toMatchObject({
    collectionId: "col-1",
    itineraryId: "itin-1",
    withCollectionItineraries: false,
  });
});

test("resolveEmbedConfig: with no safety rules stated, a collection's zones follow the default", () => {
  expect(resolveEmbedConfig(embedSearchSchema.parse({}), orgDefaults).withCollectionZones).toBe(
    true,
  );
  expect(
    resolveEmbedConfig(embedSearchSchema.parse({}), orgDefaults, undefined).withCollectionZones,
  ).toBe(true);
});

test("the embed reads no zone of its own: zone_id is no parameter", () => {
  // A zone is published to the collections that hold it and embedded through them alone.
  const parsed = embedSearchSchema.parse({ zone_id: "zone-1" });

  expect(parsed).not.toHaveProperty("zone_id");
  expect(resolveEmbedConfig(parsed, orgDefaults)).not.toHaveProperty("zoneId");
});

test("resolveEmbedConfig: always sets embedded true", () => {
  const config = resolveEmbedConfig(embedSearchSchema.parse({}), orgDefaults);

  expect(config.embedded).toBe(true);
});

test("resolveEmbedConfig: route_id resolves as the itinerary when itinerary_id is absent", () => {
  const search = embedSearchSchema.parse({ publishable_key: "pk", route_id: "itin-legacy" });

  expect(resolveEmbedConfig(search, orgDefaults).itineraryId).toBe("itin-legacy");
});

test("resolveEmbedConfig: itinerary_id takes precedence over route_id when both are set", () => {
  const search = embedSearchSchema.parse({
    itinerary_id: "itin-current",
    publishable_key: "pk",
    route_id: "itin-legacy",
  });

  expect(resolveEmbedConfig(search, orgDefaults).itineraryId).toBe("itin-current");
});

test("resolveEmbedConfig: an empty route_id reads as absent", () => {
  const search = embedSearchSchema.parse({ publishable_key: "pk", route_id: "" });

  expect(resolveEmbedConfig(search, orgDefaults).itineraryId).toBeNull();
});

test("embedSearchSchema merges all three facets", () => {
  const parsed = embedSearchSchema.parse({
    activity: "hiking",
    preview: "true",
    publishable_key: "pk_test",
    session_token: "sess_abc",
    terrain_variant: "light",
    with_streetview_control: "true",
  });

  expect(parsed.publishable_key).toBe("pk_test");
  expect(parsed.session_token).toBe("sess_abc");
  expect(parsed.activity).toBe("hiking");
  expect(parsed.terrain_variant).toBe("light");
  expect(parsed.with_streetview_control).toBe(true);
  // The owner-truthful preview flag rides the auth facet and parses as a tri-state
  // boolean; absent it resolves to undefined (the real-embed default).
  expect(parsed.preview).toBe(true);
  expect(embedSearchSchema.parse({ publishable_key: "pk_test" }).preview).toBeUndefined();
});

test("embedSearchSchema parses the default-view camera params (numeric strings)", () => {
  const parsed = embedSearchSchema.parse({
    bearing: "120",
    pitch: "60",
    publishable_key: "pk_test",
    zoom: "14.5",
  });

  expect(parsed.zoom).toBe(14.5);
  expect(parsed.bearing).toBe(120);
  expect(parsed.pitch).toBe(60);
});

test("embedSearchSchema clamps zoom, wraps bearing, and clamps pitch to their ranges", () => {
  // Zoom clamps to [0, 24]; bearing wraps into [0, 360) (370 → 10, a full turn → 0);
  // pitch clamps to [0, 85].
  expect(embedSearchSchema.parse({ publishable_key: "pk", zoom: "99" }).zoom).toBe(24);
  expect(embedSearchSchema.parse({ publishable_key: "pk", zoom: "-5" }).zoom).toBe(0);
  expect(embedSearchSchema.parse({ bearing: "370", publishable_key: "pk" }).bearing).toBe(10);
  expect(embedSearchSchema.parse({ bearing: "360", publishable_key: "pk" }).bearing).toBe(0);
  expect(embedSearchSchema.parse({ bearing: "-90", publishable_key: "pk" }).bearing).toBe(270);
  expect(embedSearchSchema.parse({ pitch: "120", publishable_key: "pk" }).pitch).toBe(85);
  expect(embedSearchSchema.parse({ pitch: "-10", publishable_key: "pk" }).pitch).toBe(0);
});

test("embedSearchSchema resolves a non-numeric camera param to undefined", () => {
  // A non-numeric value coerces to NaN, which the numeric pipe rejects, so .catch
  // resolves it to undefined (no override) rather than a garbage camera.
  const parsed = embedSearchSchema.parse({ bearing: "north", publishable_key: "pk", zoom: "abc" });

  expect(parsed.zoom).toBeUndefined();
  expect(parsed.bearing).toBeUndefined();
});

test("embedSearchSchema parses the default-view center from a lng,lat string", () => {
  const parsed = embedSearchSchema.parse({ center: "6.88,45.85", publishable_key: "pk" });

  expect(parsed.center).toEqual([6.88, 45.85]);
});

test("embedSearchSchema drops a malformed or out-of-range center", () => {
  // Missing the comma → the tuple split fails → undefined (no override).
  expect(embedSearchSchema.parse({ center: "6.88", publishable_key: "pk" }).center).toBeUndefined();
  // A non-numeric half coerces to NaN, which the finite pipe rejects → undefined.
  expect(
    embedSearchSchema.parse({ center: "east,45.85", publishable_key: "pk" }).center,
  ).toBeUndefined();
  // Longitude beyond ±180 is out of WGS84 range → dropped.
  expect(
    embedSearchSchema.parse({ center: "200,45.85", publishable_key: "pk" }).center,
  ).toBeUndefined();
  // Latitude beyond the Web Mercator ±85 limit → dropped.
  expect(
    embedSearchSchema.parse({ center: "6.88,89", publishable_key: "pk" }).center,
  ).toBeUndefined();
});

test("an empty search-param value reads as absent, as an empty string param does", () => {
  // A URL written by a template with nothing to put in it: `?zoom=&center=,&with_terrains=`.
  // `Number("")` is 0, so a reader that converts each of these gets a value: zoom 0, the null
  // island, north-up, flat, the present instant, and an allowlist of one slug that names nothing.
  const parsed = embedSearchSchema.parse({
    bearing: " ",
    center: ",",
    enrichments: "",
    pitch: "",
    time_offset: "",
    with_overlays: ["", ""],
    with_terrains: "",
    zoom: "",
  });

  expect(parsed).toMatchObject({
    bearing: undefined,
    center: undefined,
    enrichments: undefined,
    pitch: undefined,
    time_offset: undefined,
    with_overlays: undefined,
    with_terrains: undefined,
    zoom: undefined,
  });
  expect(embedSearchSchema.parse({ center: "6.88," }).center).toBeUndefined();
  expect(embedSearchSchema.parse({ center: " ,45.85" }).center).toBeUndefined();
});

test("a list param keeps the slugs it names and an explicitly empty list", () => {
  // An empty entry names no slug and is left out. A list written empty is a statement of its
  // own (no restriction, over an organization's restricted default) and stays one.
  expect(embedSearchSchema.parse({ with_terrains: ["topo", ""] }).with_terrains).toEqual(["topo"]);
  expect(embedSearchSchema.parse({ with_terrains: [] }).with_terrains).toEqual([]);
  expect(embedSearchSchema.parse({ zoom: "0", time_offset: "0" })).toMatchObject({
    time_offset: 0,
    zoom: 0,
  });
});

test("resolveEmbedConfig: an empty with_terrains leaves the organization's list and its terrain", () => {
  const config = resolveEmbedConfig(embedSearchSchema.parse({ with_terrains: "" }), orgDefaults);

  expect(config.withTerrains).toEqual(["topo", "satellite"]);
  expect(config.terrain).toBe("satellite");
});

/**
 * A stored default_props as a host's own store may hold it: read by an older or a newer build,
 * so a member may lie outside this build's vocabulary or be missing. The parameter's type says
 * neither can happen, which is what the cast states.
 */
const stored = (members: Record<string, unknown>): EmbeddedStudioDefaultProps =>
  ({ ...orgDefaults, ...members }) as EmbeddedStudioDefaultProps;

test("resolveEmbedConfig: a stored default outside this build's vocabulary falls back for that member alone", () => {
  // A language the contract gained after this build shipped. One stored value costs its own
  // member, never the embed: every other member resolves as the organization stored it.
  const config = resolveEmbedConfig(
    embedSearchSchema.parse({}),
    stored({
      preferred_language: "pt",
      preferred_unit_length: "nautical",
      preferred_unit_pace: "per-lap",
      preferred_unit_slope: "grade",
      preferred_unit_temperature: "kelvin",
      terrain_variant: "dusk",
    }),
  );

  expect(config).toMatchObject({
    preferredLanguage: "en",
    preferredTheme: "dark",
    preferredUnitLength: "metric",
    preferredUnitPace: "per-time",
    preferredUnitSlope: "degrees",
    preferredUnitTemperature: "celsius",
    terrain: "satellite",
    terrainVariant: "light",
    withDownloadControl: true,
    withTerrains: ["topo", "satellite"],
  });
});

test("resolveEmbedConfig: a stored member of another type falls back, and a URL value still wins", () => {
  const malformed = stored({
    terrain: 7,
    with_download_control: "yes",
    with_overlays: "slopes",
    with_terrains: null,
  });

  expect(resolveEmbedConfig(embedSearchSchema.parse({}), malformed)).toMatchObject({
    terrain: "topo",
    withDownloadControl: false,
    withOverlays: [],
    withTerrains: [],
  });
  expect(
    resolveEmbedConfig(
      embedSearchSchema.parse({ preferred_language: "it", with_download_control: "true" }),
      stored({ preferred_language: "pt", with_download_control: "yes" }),
    ),
  ).toMatchObject({ preferredLanguage: "it", withDownloadControl: true });
});

test("resolveEmbedConfig: a member the stored defaults lack resolves to the platform baseline's", () => {
  // One table of fallbacks: what a new organization carries, which `normalizeDefaultProps`
  // answers whole for an organization with no stored defaults.
  const baseline = normalizeDefaultProps(undefined);
  const resolved = (member: keyof EmbeddedStudioDefaultProps) =>
    resolveEmbedConfig(embedSearchSchema.parse({}), stored({ [member]: undefined }));

  expect({
    preferredLanguage: resolved("preferred_language").preferredLanguage,
    preferredUnitLength: resolved("preferred_unit_length").preferredUnitLength,
    preferredUnitPace: resolved("preferred_unit_pace").preferredUnitPace,
    preferredUnitSlope: resolved("preferred_unit_slope").preferredUnitSlope,
    preferredUnitTemperature: resolved("preferred_unit_temperature").preferredUnitTemperature,
    terrain: resolved("terrain").terrain,
    terrainVariant: resolved("terrain_variant").terrainVariant,
    withAccessRestrictions: resolved("with_access_restrictions").withAccessRestrictions,
    withCollectionItineraries: resolved("with_collection_itineraries").withCollectionItineraries,
    withCollectionZones: resolved("with_collection_zones").withCollectionZones,
    withDirectionsControl: resolved("with_directions_control").withDirectionsControl,
    withDownloadControl: resolved("with_download_control").withDownloadControl,
    withNavigationControl: resolved("with_navigation_control").withNavigationControl,
    withOverlays: resolved("with_overlays").withOverlays,
    withOverlaysControl: resolved("with_overlays_control").withOverlaysControl,
    withPreferencesControl: resolved("with_preferences_control").withPreferencesControl,
    withProfileAnalysis: resolved("with_profile_analysis").withProfileAnalysis,
    withProfileCharacteristics: resolved("with_profile_characteristics").withProfileCharacteristics,
    withProfileElevation: resolved("with_profile_elevation").withProfileElevation,
    withProfilePaceControl: resolved("with_profile_pace_control").withProfilePaceControl,
    withStreetviewControl: resolved("with_streetview_control").withStreetviewControl,
    withTerrains: resolved("with_terrains").withTerrains,
  }).toEqual({
    preferredLanguage: baseline.preferred_language,
    preferredUnitLength: baseline.preferred_unit_length,
    preferredUnitPace: baseline.preferred_unit_pace,
    preferredUnitSlope: baseline.preferred_unit_slope,
    preferredUnitTemperature: baseline.preferred_unit_temperature,
    terrain: baseline.terrain,
    terrainVariant: baseline.terrain_variant,
    withAccessRestrictions: baseline.with_access_restrictions,
    withCollectionItineraries: baseline.with_collection_itineraries,
    withCollectionZones: baseline.with_collection_zones,
    withDirectionsControl: baseline.with_directions_control,
    withDownloadControl: baseline.with_download_control,
    withNavigationControl: baseline.with_navigation_control,
    withOverlays: baseline.with_overlays,
    withOverlaysControl: baseline.with_overlays_control,
    withPreferencesControl: baseline.with_preferences_control,
    withProfileAnalysis: baseline.with_profile_analysis,
    withProfileCharacteristics: baseline.with_profile_characteristics,
    withProfileElevation: baseline.with_profile_elevation,
    withProfilePaceControl: baseline.with_profile_pace_control,
    withStreetviewControl: baseline.with_streetview_control,
    withTerrains: baseline.with_terrains,
  });
});
