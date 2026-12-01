import { describe, expect, test } from "vite-plus/test";

import type { RestSchema } from "@mountaya/client";
import { ENRICHMENT_CATEGORY_SLUG, findOverlay } from "@mountaya/elements/layers";
import { BASEMAP_ATTRIBUTION } from "@mountaya/elements/style";

import {
  classicOverlays,
  collectAttributions,
  enrichmentOverlays,
  filterEnrichmentOverlays,
  filterOverlayCategories,
  filterTerrains,
  findHillshadeOverlay,
  HILLSHADE_OVERLAY_SLUG,
  POIS_OVERLAY_SLUG,
} from "./layers.js";

type CategoryOverlays = RestSchema.CategoryOverlays;
type Layers = RestSchema.Layers;
type Overlay = RestSchema.Overlay;
type Terrain = RestSchema.Terrain;

const overlay = (slug: string, attributions: (string | undefined)[] = []): Overlay =>
  ({
    id: `id-${slug}`,
    slug,
    sources: attributions.map((attribution, index) => ({
      attribution,
      id: `${slug}-${index}`,
      layers: [],
    })),
  }) as unknown as Overlay;

const category = (slug: string, children: Overlay[]): CategoryOverlays =>
  ({ children, id: `cat-${slug}`, slug }) as unknown as CategoryOverlays;

const manifest = (categories: CategoryOverlays[], always: Overlay[] = []): Layers =>
  ({
    itineraries: always[0],
    overlays: categories,
    terrains: [],
    zones: always[1],
  }) as unknown as Layers;

describe("the classic / enrichment split", () => {
  test("is drawn on the category slug, and partitions the catalogue", () => {
    // The one string that decides whether an overlay replaces or stacks. An integration
    // that guessed would land on "everything stacks", which reads as a rendering bug.
    const layers = manifest([
      category("terrain", [overlay("slope"), overlay("snow")]),
      category(ENRICHMENT_CATEGORY_SLUG, [overlay("hillshade"), overlay("pois")]),
    ]);

    expect(classicOverlays(layers).map((o) => o.slug)).toEqual(["slope", "snow"]);
    expect(enrichmentOverlays(layers).map((o) => o.slug)).toEqual(["hillshade", "pois"]);
  });

  test("treats an undeclared category as classic", () => {
    // The safer default: a new classic overlay behaving exclusively is correct, where a new
    // one stacking would paint over whatever was already drawn.
    const layers = manifest([category("weather", [overlay("precipitation")])]);

    expect(classicOverlays(layers).map((o) => o.slug)).toEqual(["precipitation"]);
    expect(enrichmentOverlays(layers)).toEqual([]);
  });
});

describe("collectAttributions", () => {
  test("credits the always-on slots, the active overlay and every active enrichment", () => {
    const layers = manifest(
      [
        category("terrain", [overlay("slope", ["© Slope"])]),
        category(ENRICHMENT_CATEGORY_SLUG, [overlay("hillshade", ["© DEM"])]),
      ],
      [overlay("itineraries", ["© Routes"]), overlay("zones", ["© Zones"])],
    );

    expect(collectAttributions(layers, "slope", ["hillshade"])).toEqual([
      "© Routes",
      "© Zones",
      "© Slope",
      "© DEM",
      BASEMAP_ATTRIBUTION,
    ]);
  });

  test("credits only what is drawn", () => {
    // A hillshade's DEM credit appears exactly while the hillshade is on. Crediting a
    // source that is not rendered is its own licensing problem.
    const layers = manifest([
      category("terrain", [overlay("slope", ["© Slope"])]),
      category(ENRICHMENT_CATEGORY_SLUG, [overlay("hillshade", ["© DEM"])]),
    ]);

    expect(collectAttributions(layers, null, [])).toEqual([BASEMAP_ATTRIBUTION]);
    expect(collectAttributions(layers, "slope", [])).toEqual(["© Slope", BASEMAP_ATTRIBUTION]);
  });

  test("credits a shared source once, keeping first-seen order", () => {
    const layers = manifest([
      category("terrain", [overlay("slope", ["© Shared"])]),
      category(ENRICHMENT_CATEGORY_SLUG, [overlay("hillshade", ["© Shared", "© DEM"])]),
    ]);

    expect(collectAttributions(layers, "slope", ["hillshade"])).toEqual([
      "© Shared",
      "© DEM",
      BASEMAP_ATTRIBUTION,
    ]);
  });

  test("always ends with the base-map credit, even with nothing drawn", () => {
    // Terrain variant tiles carry no attribution of their own, so without this backstop a
    // map showing only a base map would credit nobody: the one state the licences do not
    // allow, and the reason MountayaMap wires this same constant as the native attribution
    // control's `customAttribution` default.
    expect(collectAttributions(manifest([]), null, [])).toEqual([BASEMAP_ATTRIBUTION]);
  });

  test("survives an always-on slot the schema promises but the payload omits", () => {
    // The manifest crosses an OpenAPI boundary, so a required field can still be absent at
    // runtime, and a missing slot must not take the whole credit line down with it.
    const layers = { overlays: [], terrains: [] } as unknown as Layers;

    expect(() => collectAttributions(layers, null, [])).not.toThrow();
    expect(collectAttributions(layers, null, [])).toEqual([BASEMAP_ATTRIBUTION]);
  });

  test("credits no overlay for a manifest that omits its overlays, or for an active slug of none", () => {
    const layers = { terrains: [] } as unknown as Layers;
    const credited = manifest([category("terrain", [overlay("slope", ["© Slope"])])]);

    expect(collectAttributions(layers, "slope", ["hillshade"])).toEqual([BASEMAP_ATTRIBUTION]);
    expect(collectAttributions(credited, null, [])).toEqual([BASEMAP_ATTRIBUTION]);
    expect(collectAttributions(credited, "", [""])).toEqual([BASEMAP_ATTRIBUTION]);
  });

  test("skips a blank or whitespace-only attribution", () => {
    const layers = manifest([
      category("terrain", [overlay("slope", ["   ", undefined, "© Real"])]),
    ]);

    expect(collectAttributions(layers, "slope", [])).toEqual(["© Real", BASEMAP_ATTRIBUTION]);
  });

  test("credits Mountaya once when a source already carries the base-map credit", () => {
    // Every Mountaya-owned source carries this exact string from the tile API, so the
    // backstop below appends it only where no source supplied it. An unconditional append
    // reads "© Mountaya | © Mountaya" on every map.
    const layers = manifest(
      [category("terrain", [overlay("slope", [BASEMAP_ATTRIBUTION])])],
      [overlay("itineraries", [BASEMAP_ATTRIBUTION])],
    );

    expect(collectAttributions(layers, "slope", [])).toEqual([BASEMAP_ATTRIBUTION]);
  });
});

describe("BASEMAP_ATTRIBUTION", () => {
  test("spells the credit the way the tile API spells it", () => {
    // Byte-for-byte the credit the tile API serves on every Mountaya-owned source. The
    // renderer's attribution control removes duplicates by comparing the raw strings it was
    // handed, before any of them is parsed as HTML, so a literal © here and an entity there
    // are two credits, both rendered, both reading "© Mountaya". Asserting the bytes is the
    // only thing that catches a well-meant simplification of the entity.
    expect(BASEMAP_ATTRIBUTION).toBe(
      '<a href="https://mountaya.com/" target="_blank">&copy; Mountaya</a>',
    );
    expect(BASEMAP_ATTRIBUTION).not.toContain("©");
  });
});

/**
 * The allowlist filters, the membership gate and the name fallback.
 *
 * Overlays are an organization member's: a viewer who does not hold `map-overlays` is offered
 * none, whatever the allowlist says, and a member is narrowed by the allowlist alone.
 */

const terrain = (slug: string): Terrain => ({ id: `terrain-${slug}`, slug }) as unknown as Terrain;

describe("filterTerrains", () => {
  test("shows everything for an unrestricted allowlist, and narrows for a real one", () => {
    const terrains = [terrain("topo"), terrain("satellite")];

    expect(filterTerrains(terrains, []).map((entry) => entry.slug)).toEqual(["topo", "satellite"]);
    // "*" asks for the whole catalog wherever it sits, so a picker honouring it as a literal
    // slug, or only in first place, would narrow a list that asks for everything.
    expect(filterTerrains(terrains, ["*"]).map((entry) => entry.slug)).toEqual([
      "topo",
      "satellite",
    ]);
    expect(filterTerrains(terrains, ["satellite", "*"]).map((entry) => entry.slug)).toEqual([
      "topo",
      "satellite",
    ]);
    expect(filterTerrains(terrains, ["satellite"]).map((entry) => entry.slug)).toEqual([
      "satellite",
    ]);
  });
});

describe("filterOverlayCategories", () => {
  test("narrows to the allowlist and drops a category it empties", () => {
    const categories = [category("conditions", [overlay("slope"), overlay("snow")])];

    expect(filterOverlayCategories(categories, [], true)[0]?.children.length).toBe(2);
    expect(filterOverlayCategories(categories, ["slope", "*"], true)[0]?.children.length).toBe(2);
    expect(
      filterOverlayCategories(categories, ["slope"], true)[0]?.children.map((c) => c.slug),
    ).toEqual(["slope"]);
    // A heading with nothing under it is worse than no heading.
    expect(filterOverlayCategories(categories, ["absent"], true).length).toBe(0);
  });

  test("offers no category to a viewer who does not hold map-overlays", () => {
    const categories = [
      category("weather", [overlay("wind"), overlay("temperature")]),
      category("conditions", [overlay("slope")]),
    ];

    expect(filterOverlayCategories(categories, [], false)).toEqual([]);
    expect(filterOverlayCategories(categories, ["wind"], false)).toEqual([]);
  });
});

describe("filterEnrichmentOverlays", () => {
  test("drops POIs, keeps the rest, and honours the allowlist", () => {
    const enrichment = [overlay("hillshade"), overlay("pois"), overlay("slopeangle")];

    // POIs stay a real enrichment; a place-picking flow drives them, so the panel does not.
    expect(filterEnrichmentOverlays(enrichment, [], true).map((e) => e.slug)).toEqual([
      "hillshade",
      "slopeangle",
    ]);
    expect(filterEnrichmentOverlays(enrichment, ["*"], true).map((e) => e.slug)).toEqual([
      "hillshade",
      "slopeangle",
    ]);
    expect(
      filterEnrichmentOverlays(enrichment, ["hillshade", "*"], true).map((e) => e.slug),
    ).toEqual(["hillshade", "slopeangle"]);
    expect(filterEnrichmentOverlays(enrichment, ["hillshade"], true).map((e) => e.slug)).toEqual([
      "hillshade",
    ]);
    expect(filterEnrichmentOverlays([], [], true)).toEqual([]);
  });

  test("offers no enrichment to a viewer who does not hold map-overlays", () => {
    const enrichment = [overlay("hillshade"), overlay(POIS_OVERLAY_SLUG), overlay("slopeangle")];

    expect(filterEnrichmentOverlays(enrichment, [], false)).toEqual([]);
  });

  test("drops exactly the overlay POIS_OVERLAY_SLUG names, and nothing else", () => {
    // The constant is published so a picker can omit POIs without hardcoding the string, and
    // this filter is the only place it changes behaviour. Building the fixture from the
    // constant rather than from a literal is what ties the two together: a picker that trusts
    // the exported name and a filter that drops a different overlay would leave a switch on
    // the panel with nothing behind it.
    const enrichment = [overlay("hillshade"), overlay(POIS_OVERLAY_SLUG), overlay("slopeangle")];
    const offered = filterEnrichmentOverlays(enrichment, [], true);

    expect(offered.map((e) => e.slug)).not.toContain(POIS_OVERLAY_SLUG);
    expect(offered.map((e) => e.slug)).toEqual(["hillshade", "slopeangle"]);
  });
});

describe("findHillshadeOverlay", () => {
  test("resolves it when present and answers null when absent", () => {
    const withIt = manifest([category(ENRICHMENT_CATEGORY_SLUG, [overlay("hillshade")])]);
    const without = manifest([category("conditions", [overlay("slope")])]);

    expect(findHillshadeOverlay(withIt)?.slug).toBe("hillshade");
    expect(findHillshadeOverlay(without)).toBeNull();
  });

  test("the slug it resolves is the published one, the manifest's own spelling", () => {
    expect(HILLSHADE_OVERLAY_SLUG).toBe("hillshade");

    const layers = manifest([
      category(ENRICHMENT_CATEGORY_SLUG, [overlay("slope"), overlay(HILLSHADE_OVERLAY_SLUG)]),
    ]);

    expect(findHillshadeOverlay(layers)).toBe(
      findOverlay(layers, HILLSHADE_OVERLAY_SLUG, "enrichment"),
    );
    expect(findHillshadeOverlay(layers)?.slug).toBe(HILLSHADE_OVERLAY_SLUG);
  });

  test("answers null for a hillshade the manifest lists under a classic category, which no switch stacks", () => {
    const classic = manifest([category("conditions", [overlay(HILLSHADE_OVERLAY_SLUG)])]);

    expect(findHillshadeOverlay(classic)).toBeNull();
  });
});
