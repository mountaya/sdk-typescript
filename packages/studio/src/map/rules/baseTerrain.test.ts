import { describe, expect, test } from "vite-plus/test";

import type { RestSchema } from "@mountaya/client";

import { resolveBaseTerrain } from "./baseTerrain.js";

type Terrain = RestSchema.Terrain;

/** A manifest entry's names in no language, which the rule does not read. */
const noLocales: RestSchema.Locales = {
  de: null,
  en: null,
  es: null,
  fr: null,
  it: null,
  ja: null,
  zh: null,
};

/** variant builds one tint of a terrain, its style and its tiles under `slug` and `tint`. */
const variant = (slug: string, tint: "dark" | "light"): RestSchema.TerrainVariantConfig => ({
  style: { url: `https://styles.test/${slug}/${tint}.json` },
  tiles: { size: 512, url: `https://tiles.test/${slug}/${tint}/{z}/{x}/{y}` },
});

/** terrain builds a manifest terrain whose tints resolve to distinct style urls. */
const terrain = (slug: string): Terrain => ({
  id: `terrain-${slug}`,
  locales: noLocales,
  slug,
  variants: { dark: variant(slug, "dark"), light: variant(slug, "light") },
});

/**
 * isManifestTerrain is what a client checks of a manifest entry it reads: an object that names
 * its slug and holds its tints. Which tints it holds is trusted as the contract declares them.
 */
const isManifestTerrain = (wire: unknown): wire is Terrain =>
  typeof wire === "object" && wire !== null && "slug" in wire && "variants" in wire;

/**
 * asReceived reads a terrain as a manifest short of its contract hands it over: parsed JSON,
 * held to what {@link isManifestTerrain} checks and no more. The compiler refuses the literal of
 * a terrain with a tint missing, which is the entry the cases below are about.
 */
const asReceived = (
  entry: Omit<Terrain, "variants"> & { variants: Partial<Terrain["variants"]> },
): Terrain => {
  const wire: unknown = JSON.parse(JSON.stringify(entry));
  if (!isManifestTerrain(wire)) {
    throw new Error("The fixture is no manifest entry: it names no slug or holds no variants.");
  }

  return wire;
};

/**
 * The answers `resolveBaseTerrain` gives, case by case: the table is what holds the lookup to
 * them.
 */
describe("resolveBaseTerrain", () => {
  const terrains = [terrain("topo"), terrain("winter")];

  test("reads the chosen tint's style off the terrain the slug names", () => {
    expect(resolveBaseTerrain(terrains, "winter", "dark", undefined)).toEqual({
      styleUrl: "https://styles.test/winter/dark.json",
    });
    expect(resolveBaseTerrain(terrains, "topo", "light", undefined)).toEqual({
      styleUrl: "https://styles.test/topo/light.json",
    });
  });

  test("falls back to the manifest's first terrain for a slug it does not hold", () => {
    expect(resolveBaseTerrain(terrains, "satellite", "dark", undefined)).toEqual({
      styleUrl: "https://styles.test/topo/dark.json",
    });
    expect(resolveBaseTerrain(terrains, "", "light", undefined)).toEqual({
      styleUrl: "https://styles.test/topo/light.json",
    });
  });

  test("answers null when the manifest lists no terrain at all", () => {
    expect(resolveBaseTerrain([], "topo", "light", undefined)).toBeNull();
    expect(resolveBaseTerrain([], "topo", "light", "https://dem.test/tiles.json")).toBeNull();
  });

  test("carries the elevation raster when one is named, and no demUrl member otherwise", () => {
    expect(resolveBaseTerrain(terrains, "topo", "light", "https://dem.test/tiles.json")).toEqual({
      demUrl: "https://dem.test/tiles.json",
      styleUrl: "https://styles.test/topo/light.json",
    });
    expect(resolveBaseTerrain(terrains, "topo", "light", undefined)).not.toHaveProperty("demUrl");
    // An empty address names no raster, so the map stays flat.
    expect(resolveBaseTerrain(terrains, "topo", "light", "")).not.toHaveProperty("demUrl");
  });

  test("falls back to the light tint when the manifest publishes no such tint", () => {
    // The wire shape declares each tint; a manifest that omits one is what this guards.
    const lightOnly = asReceived({
      ...terrain("topo"),
      variants: { light: variant("topo", "light") },
    });

    expect(resolveBaseTerrain([lightOnly], "topo", "dark", undefined)).toEqual({
      styleUrl: "https://styles.test/topo/light.json",
    });
  });

  test("a terrain that publishes no light tint is drawn in its dark one, whichever is asked", () => {
    const darkOnly = asReceived({
      ...terrain("night"),
      variants: { dark: variant("night", "dark") },
    });

    expect(resolveBaseTerrain([darkOnly], "night", "light", undefined)).toEqual({
      styleUrl: "https://styles.test/night/dark.json",
    });
    expect(resolveBaseTerrain([darkOnly], "night", "dark", undefined)).toEqual({
      styleUrl: "https://styles.test/night/dark.json",
    });
    // The fallback terrain of an unknown slug is read the same way.
    expect(resolveBaseTerrain([darkOnly, ...terrains], "aerial", "light", undefined)).toEqual({
      styleUrl: "https://styles.test/night/dark.json",
    });
  });

  test("a terrain that publishes no tint at all has no base terrain, and nothing throws", () => {
    const untinted = asReceived({ ...terrain("blank"), variants: {} });

    expect(resolveBaseTerrain([untinted], "blank", "light", undefined)).toBeNull();
    expect(
      resolveBaseTerrain([untinted], "blank", "dark", "https://dem.test/tiles.json"),
    ).toBeNull();
  });
});
