import type { StyleSpecification } from "maplibre-gl";

// Both functions here build a style DOCUMENT and neither touches a map, which is why
// `@mountaya/elements`'s style helpers do not apply: `applySpecification` adds sources
// and layers to a live map, and `applyLanguageToStyle` walks one's layers. A blank seed
// and a DEM bake are inputs to `setStyle`, and the facade's own `setStyle` is what
// carries them there.

// The raster-dem source id backing the always-on 3D relief. It is baked into the
// base style document so it rides along with every base-map switch.
const DEM_SOURCE_ID = "dem";

/**
 * blankStyle returns an empty style (no sources, no layers) to seed a map with before the
 * layers manifest resolves. The real base terrain follows through setBaseTerrain (a setStyle to
 * the variant's vector style) once the manifest arrives.
 *
 * @returns A new style document on each call: version 8, with no source and no layer.
 */
export const blankStyle = (): StyleSpecification => ({
  layers: [],
  sources: {},
  version: 8,
});

/**
 * bakeTerrain injects the always-on 3D relief into a base style document: when a
 * DEM url is given it adds the raster-dem `dem` source and a root-level `terrain`
 * block driving the relief, returning a new style; with no DEM url it returns the
 * style unchanged (a flat base). It is the `transformStyle` callback of setStyle,
 * so the relief is re-baked into the freshly-fetched vector style on every
 * base-map switch: no imperative setTerrain re-apply, and a switch to a variant
 * with no DEM correctly drops the relief.
 */
export const bakeTerrain = (
  style: StyleSpecification,
  demUrl: string | undefined,
): StyleSpecification => {
  if (!demUrl) {
    return style;
  }

  return {
    ...style,
    sources: {
      ...style.sources,
      [DEM_SOURCE_ID]: { tileSize: 512, type: "raster-dem", url: demUrl },
    },
    terrain: { exaggeration: 1, source: DEM_SOURCE_ID },
  };
};
