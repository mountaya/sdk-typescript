// @vitest-environment happy-dom

import { renderHook } from "@testing-library/react";
import { expect, test, vi } from "vite-plus/test";

import type { CategoryOverlays, Layers, Overlay, Terrain } from "@mountaya/client";

/**
 * The option lists every catalog-bound picker is built from.
 *
 * Two surfaces read this and neither can see the other: the organization settings fields and
 * the embed wizard. What they must agree about is not the list but the LABEL: an overlay
 * called one thing in Settings and another in the wizard is the same overlay appearing to be
 * two, and nothing about that fails. So the rules pinned here are the label's fallback chain
 * and the shape of the grouping, plus the two load flags a field uses to tell "still
 * arriving" from "arrived empty", which decide whether it offers a hint or an open dropdown
 * with nothing in it.
 */

const locales = (names: Partial<Record<"en" | "fr", string>>): Terrain["locales"] => ({
  de: null,
  en: names.en === undefined ? null : { name: names.en },
  es: null,
  fr: names.fr === undefined ? null : { name: names.fr },
  it: null,
  ja: null,
  zh: null,
});

const terrain = (slug: string, names: Partial<Record<"en" | "fr", string>>): Terrain => ({
  id: `terrain-${slug}`,
  locales: locales(names),
  slug,
  variants: {
    dark: { style: { url: "" }, tiles: { size: 512, url: "" } },
    light: { style: { url: "" }, tiles: { size: 512, url: "" } },
  },
});

const overlay = (slug: string, names: Partial<Record<"en" | "fr", string>>): Overlay => ({
  capabilities: { client: { timestamp: false }, server: { timestamp: false } },
  content_type: "application/x-protobuf",
  id: `overlay-${slug}`,
  locales: locales(names),
  slug,
  sources: [],
});

const category = (
  slug: string,
  names: Partial<Record<"en" | "fr", string>>,
  children: Overlay[],
): CategoryOverlays => ({
  children,
  id: `category-${slug}`,
  locales: locales(names),
  slug,
});

const manifest = vi.hoisted(() => ({
  loading: false,
  value: undefined as Layers | undefined,
}));

vi.mock("@mountaya/client-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/client-react")>()),
  useLayers: () => ({ data: manifest.value, isLoading: manifest.loading }),
}));

const { useLayerCatalogOptions } = await import("./useLayerCatalogOptions.js");

const read = (language: string) => renderHook(() => useLayerCatalogOptions(language)).result;

const catalog = (): Layers => ({
  elevation: {
    id: "55763749-32b4-42d5-9f62-b6c51ef54d99",
    tile_size: 512,
    url: "https://tiles.test/terrain-rgb.json",
  },
  itineraries: overlay("itineraries", { en: "Itineraries" }),
  overlays: [
    category("conditions", { en: "Conditions", fr: "Conditions météo" }, [
      overlay("slopes", { en: "Slopes", fr: "Pentes" }),
      overlay("weather", { en: "Weather" }),
    ]),
    category("enrichment", { en: "Enrichment" }, [overlay("hillshade", { en: "Hillshade" })]),
  ],
  terrains: [terrain("topo", { en: "Topographic", fr: "Topographique" }), terrain("satellite", {})],
  zones: overlay("zones", { en: "Zones" }),
});

test("a terrain and an overlay carry the slug as their value and the localized name as their label", () => {
  manifest.value = catalog();
  manifest.loading = false;

  const { current } = read("fr");

  // The value is the slug because that is what the embed defaults and the safety rules
  // persist: a label bound as the value would widen a slug into free text the moment a
  // translation changed.
  expect(current.terrainOptions).toEqual([
    { label: "Topographique", value: "topo" },
    { label: "satellite", value: "satellite" },
  ]);
  expect(current.overlayGroups).toEqual([
    {
      group: "Conditions météo",
      items: [
        { label: "Pentes", value: "slopes" },
        { label: "Weather", value: "weather" },
      ],
    },
    { group: "Enrichment", items: [{ label: "Hillshade", value: "hillshade" }] },
  ]);
});

test("a label falls back through English to the slug rather than going blank", () => {
  // Three rungs, and the bottom one is the point: a catalog entry Mountaya has not translated
  // yet still names itself in a picker. Read in French, `satellite` carries no locale at all
  // and `weather` carries English only.
  manifest.value = catalog();
  manifest.loading = false;

  const { current } = read("fr");

  expect(current.terrainOptions.map((option) => option.label)).toContain("satellite");
  expect(current.overlayGroups[0]?.items.map((option) => option.label)).toContain("Weather");
});

test("a language the catalog carries nothing for still reads in English", () => {
  manifest.value = catalog();
  manifest.loading = false;

  const { current } = read("ja");

  expect(current.terrainOptions[0]?.label).toBe("Topographic");
  expect(current.overlayGroups[0]?.group).toBe("Conditions");
});

test("a manifest still arriving is loading rather than empty", () => {
  // The two flags answer different questions and a field renders differently on each: one
  // shows a placeholder, the other an empty hint. Conflating them puts an unusable open
  // dropdown in front of a reader while the catalog is still in flight.
  manifest.value = undefined;
  manifest.loading = true;

  const { current } = read("en");

  expect(current.isLoading).toBe(true);
  expect(current.isEmpty).toBe(false);
  expect(current.terrainOptions).toEqual([]);
  expect(current.overlayGroups).toEqual([]);
});

test("a catalog that arrived carrying nothing is empty rather than loading", () => {
  manifest.value = {
    elevation: {
      id: "55763749-32b4-42d5-9f62-b6c51ef54d99",
      tile_size: 512,
      url: "https://tiles.test/terrain-rgb.json",
    },
    itineraries: overlay("itineraries", { en: "Itineraries" }),
    overlays: [],
    terrains: [],
    zones: overlay("zones", { en: "Zones" }),
  };
  manifest.loading = false;

  const { current } = read("en");

  expect(current.isLoading).toBe(false);
  expect(current.isEmpty).toBe(true);
});

test("a read that settled with no manifest is not an empty catalog", () => {
  // A refused or unreachable read settles with nothing loading and nothing read. Told as an
  // empty catalog, a field shows "no layer to choose" to a reader whose catalog never arrived.
  manifest.value = undefined;
  manifest.loading = false;

  const { current } = read("en");

  expect(current.isLoading).toBe(false);
  expect(current.isEmpty).toBe(false);
  expect(current.terrainOptions).toEqual([]);
});

test("a category holding no overlays does not make the catalog look populated", () => {
  // `isEmpty` walks the items rather than the groups, so a manifest carrying category
  // headings and no overlays under them reports empty, which is what a reader sees.
  manifest.value = {
    elevation: {
      id: "55763749-32b4-42d5-9f62-b6c51ef54d99",
      tile_size: 512,
      url: "https://tiles.test/terrain-rgb.json",
    },
    itineraries: overlay("itineraries", { en: "Itineraries" }),
    overlays: [category("conditions", { en: "Conditions" }, [])],
    terrains: [],
    zones: overlay("zones", { en: "Zones" }),
  };
  manifest.loading = false;

  expect(read("en").current.isEmpty).toBe(true);
});

test("the derived lists are rebuilt only when the manifest or the language changes", () => {
  // The lists are bound straight into Mantine `data` props, and a fresh array every render
  // re-renders every field that reads one. The memo is the contract, so identity is what is
  // asserted rather than equality.
  manifest.value = catalog();
  manifest.loading = false;

  const view = renderHook(
    ({ language }: { language: string }) => useLayerCatalogOptions(language),
    {
      initialProps: { language: "en" },
    },
  );
  const first = view.result.current;

  view.rerender({ language: "en" });

  expect(view.result.current.terrainOptions).toBe(first.terrainOptions);
  expect(view.result.current.overlayGroups).toBe(first.overlayGroups);

  view.rerender({ language: "fr" });

  expect(view.result.current.terrainOptions).not.toBe(first.terrainOptions);
});
