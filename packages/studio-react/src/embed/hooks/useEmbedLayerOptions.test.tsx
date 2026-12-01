// @vitest-environment happy-dom

import { renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import {
  type EmbedConfig,
  type EmbeddedStudioDefaultProps,
  type EmbedSafetyRules,
  resolveEmbedDefaults,
} from "@mountaya/studio";

import type { LayerCatalogOptions } from "../../hooks/useLayerCatalogOptions.js";
import { useEmbedLayerOptions } from "./useEmbedLayerOptions.js";

/**
 * useEmbedLayerOptions builds the wizard's terrain + grouped-overlay option lists on
 * top of the shared layer catalog and folds in the embed's resilience: every slug the
 * config already references stays selectable even when the catalog has dropped it.
 * These tests stub the shared catalog so the resilience logic is exercised in
 * isolation. The uncategorized group's label comes from the published copy bundle, whose
 * default is English, so no provider is needed for it to resolve.
 */

// globals:false in the package's Vitest config, so cleanup is registered explicitly.
afterEach(() => {
  vi.restoreAllMocks();
});

// The shared catalog the embed hook reads, seeded per test through a hoisted holder.
// What each read of the shared catalog was asked with: the language and the organization.
const catalogReads = vi.hoisted((): unknown[][] => []);
const catalog = vi.hoisted((): { value: LayerCatalogOptions } => ({
  value: { isEmpty: false, isLoading: false, overlayGroups: [], terrainOptions: [] },
}));

vi.mock("../../hooks/useLayerCatalogOptions.js", () => ({
  useLayerCatalogOptions: (...args: unknown[]) => {
    catalogReads.push(args);

    return catalog.value;
  },
}));

// A minimal organization default_props the resolved EmbedConfig seeds from.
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
  with_directions_control: false,
  with_download_control: false,
  with_navigation_control: true,
  with_overlays: [],
  with_overlays_control: false,
  with_preferences_control: true,
  with_profile_analysis: true,
  with_profile_characteristics: true,
  with_profile_elevation: true,
  with_profile_pace_control: true,
  with_streetview_control: false,
  with_terrains: [],
};

const configWith = (overrides: Partial<EmbedConfig>): EmbedConfig => ({
  ...resolveEmbedDefaults(defaultProps),
  ...overrides,
});

test("reads the catalog of the organization the embed belongs to", () => {
  // The overlays an organization's scope draws are the ones its embed may offer.
  catalogReads.length = 0;

  renderHook(() => useEmbedLayerOptions(configWith({ terrain: "topo" }), undefined, "org-9"));

  expect(catalogReads.at(-1)?.[1]).toBe("org-9");
});

test("passes the catalog terrains and grouped overlays through", () => {
  catalog.value = {
    isEmpty: false,
    isLoading: false,
    overlayGroups: [{ group: "Winter", items: [{ label: "Slopes", value: "slopes" }] }],
    terrainOptions: [{ label: "Topographic", value: "topo" }],
  };

  const { result } = renderHook(() =>
    useEmbedLayerOptions(configWith({ terrain: "topo" }), undefined, "org-1"),
  );

  expect(result.current.terrains).toEqual([{ label: "Topographic", value: "topo" }]);
  expect(result.current.overlayGroups).toEqual([
    { group: "Winter", items: [{ label: "Slopes", value: "slopes" }] },
  ]);
});

test("appends a selected base map the catalog dropped to the terrain options", () => {
  catalog.value = {
    isEmpty: false,
    isLoading: false,
    overlayGroups: [],
    terrainOptions: [{ label: "Topographic", value: "topo" }],
  };

  const { result } = renderHook(() =>
    useEmbedLayerOptions(configWith({ terrain: "legacy-base" }), undefined, "org-1"),
  );

  // The selected terrain the catalog no longer lists stays selectable as its own
  // slug-labelled option, appended after the catalog terrains.
  expect(result.current.terrains).toEqual([
    { label: "Topographic", value: "topo" },
    { label: "legacy-base", value: "legacy-base" },
  ]);
});

test("collects selected overlays the catalog dropped into a trailing uncategorized group", () => {
  catalog.value = {
    isEmpty: false,
    isLoading: false,
    overlayGroups: [{ group: "Winter", items: [{ label: "Slopes", value: "slopes" }] }],
    terrainOptions: [],
  };

  const { result } = renderHook(() =>
    useEmbedLayerOptions(
      configWith({ withOverlays: ["slopes", "ghost-overlay"] }),
      undefined,
      "org-1",
    ),
  );

  // The known overlay stays in its category; the dropped one lands in a trailing
  // "Other" group so it stays selectable in the grouped MultiSelect.
  expect(result.current.overlayGroups).toEqual([
    { group: "Winter", items: [{ label: "Slopes", value: "slopes" }] },
    { group: "Other", items: [{ label: "ghost-overlay", value: "ghost-overlay" }] },
  ]);
});

test("holds its option lists steady across re-renders for an org with no overlay allowlist", () => {
  catalog.value = {
    isEmpty: false,
    isLoading: false,
    overlayGroups: [{ group: "Winter", items: [{ label: "Slopes", value: "slopes" }] }],
    terrainOptions: [{ label: "Topographic", value: "topo" }],
  };

  const config = configWith({ terrain: "topo" });
  const { rerender, result } = renderHook(() => useEmbedLayerOptions(config, undefined, "org-1"));

  const first = result.current;
  rerender();

  // With no safety rules there is no cap to read, and the absent list is a stable memo
  // dependency, so the wizard's controls keep the same arrays. A fallback that built a
  // fresh `[]` per render would rebuild both lists every time and churn every control that
  // reads them.
  expect(result.current).toBe(first);
});

test("leaves the groups unchanged when every selected overlay is already in the catalog", () => {
  catalog.value = {
    isEmpty: false,
    isLoading: false,
    overlayGroups: [{ group: "Winter", items: [{ label: "Slopes", value: "slopes" }] }],
    terrainOptions: [],
  };

  const { result } = renderHook(() =>
    useEmbedLayerOptions(configWith({ withOverlays: ["slopes"] }), undefined, "org-1"),
  );

  expect(result.current.overlayGroups).toEqual([
    { group: "Winter", items: [{ label: "Slopes", value: "slopes" }] },
  ]);
});

/**
 * safetyCatalog is a catalog with two categories, so a cap that empties one of them is
 * observable as a dropped group rather than as a shorter list.
 */
const safetyCatalog: LayerCatalogOptions = {
  isEmpty: false,
  isLoading: false,
  overlayGroups: [
    {
      group: "Winter",
      items: [
        { label: "Slopes", value: "slopes" },
        { label: "Avalanche", value: "avalanche" },
      ],
    },
    { group: "Weather", items: [{ label: "Wind", value: "wind" }] },
  ],
  terrainOptions: [],
};

test("offers no overlay under an empty safety cap", () => {
  catalog.value = safetyCatalog;
  const safetyRules: EmbedSafetyRules = { with_overlays: [] };

  const { result } = renderHook(() =>
    useEmbedLayerOptions(configWith({ withOverlays: [] }), safetyRules, "org-1"),
  );

  // An EMPTY enforced cap refuses every overlay's tiles to the embed, and a new organization
  // starts there. Reading it the way a display list reads, as the whole catalog, would offer
  // every overlay the tiles then refuse.
  expect(result.current.overlayGroups).toEqual([]);
});

test("keeps a selected overlay an empty safety cap excludes, so it can be cleared", () => {
  catalog.value = safetyCatalog;
  const safetyRules: EmbedSafetyRules = { with_overlays: [] };

  const { result } = renderHook(() =>
    useEmbedLayerOptions(configWith({ withOverlays: ["slopes"] }), safetyRules, "org-1"),
  );

  // The cap offers nothing, but the overlay the config already selects stays listed in the
  // trailing group: a publisher can deselect it rather than being stuck with it.
  expect(result.current.overlayGroups).toEqual([
    { group: "Other", items: [{ label: "slopes", value: "slopes" }] },
  ]);
});

test("offers exactly the slugs a concrete safety cap lists, dropping a group it empties", () => {
  catalog.value = safetyCatalog;
  const safetyRules: EmbedSafetyRules = { with_overlays: ["avalanche"] };

  const { result } = renderHook(() =>
    useEmbedLayerOptions(configWith({ withOverlays: [] }), safetyRules, "org-1"),
  );

  expect(result.current.overlayGroups).toEqual([
    { group: "Winter", items: [{ label: "Avalanche", value: "avalanche" }] },
  ]);
});

test("offers the whole catalog when the safety cap holds the wildcard anywhere", () => {
  catalog.value = safetyCatalog;
  const safetyRules: EmbedSafetyRules = { with_overlays: ["avalanche", "*"] };

  const { result } = renderHook(() =>
    useEmbedLayerOptions(configWith({ withOverlays: [] }), safetyRules, "org-1"),
  );

  // The tile API reads "*" anywhere in the cap as permitting every overlay, so a slug ahead
  // of it narrows nothing.
  expect(result.current.overlayGroups).toEqual(safetyCatalog.overlayGroups);
});

test("never offers the wildcard itself as an overlay or a terrain", () => {
  catalog.value = {
    isEmpty: false,
    isLoading: false,
    overlayGroups: [{ group: "Winter", items: [{ label: "Slopes", value: "slopes" }] }],
    terrainOptions: [{ label: "Topographic", value: "topo" }],
  };

  const { result } = renderHook(() =>
    useEmbedLayerOptions(
      configWith({ terrain: "topo", withOverlays: ["*"], withTerrains: ["legacy-base", "*"] }),
      undefined,
      "org-1",
    ),
  );

  // "*" stands for the whole catalog, not for a layer, so it never becomes an option of its
  // own (a base-map card labelled `*`). A real slug the catalog lacks is still kept.
  expect(result.current.overlayGroups).toEqual([
    { group: "Winter", items: [{ label: "Slopes", value: "slopes" }] },
  ]);
  expect(result.current.terrains).toEqual([
    { label: "Topographic", value: "topo" },
    { label: "legacy-base", value: "legacy-base" },
  ]);
});
