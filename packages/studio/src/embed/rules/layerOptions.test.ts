import { describe, expect, test } from "vite-plus/test";

import { type EmbedLayerOptions, embedLayerOptions } from "./layerOptions.js";

/**
 * What an embed's layer fields offer, from the catalog, the config and the organization's
 * enforced overlay cap. Each case has a twin in `useEmbedLayerOptions.test.tsx` in
 * `@mountaya/studio-react`, which reads the same decision through the catalog a component loads.
 */

/** The config members the options read, with nothing selected beyond a base map. */
const embedConfig = { terrain: "topo", withOverlays: [], withTerrains: [] };

/** A catalog with one terrain and one overlay category. */
const oneCategoryCatalog: EmbedLayerOptions = {
  overlayGroups: [{ group: "Winter", items: [{ label: "Slopes", value: "slopes" }] }],
  terrains: [{ label: "Topographic", value: "topo" }],
};

/**
 * A catalog with two overlay categories, so a cap that empties one of them is observable as a
 * dropped group rather than as a shorter list.
 */
const twoCategoryCatalog: EmbedLayerOptions = {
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
  terrains: [],
};

describe("the terrains", () => {
  test("are the catalog's, handed back as they came when nothing is missing", () => {
    const options = embedLayerOptions(oneCategoryCatalog, embedConfig, undefined, "Other");

    expect(options.terrains).toBe(oneCategoryCatalog.terrains);
    expect(options.overlayGroups).toBe(oneCategoryCatalog.overlayGroups);
  });

  test("keep a selected base map the catalog dropped, as its own option after the catalog's", () => {
    expect(
      embedLayerOptions(
        oneCategoryCatalog,
        { ...embedConfig, terrain: "legacy-base" },
        undefined,
        "Other",
      ).terrains,
    ).toEqual([
      { label: "Topographic", value: "topo" },
      { label: "legacy-base", value: "legacy-base" },
    ]);
  });

  test("offer each selected terrain once, however often the config names it", () => {
    // Before the catalog loads, the base map is offered by its slug, and the terrain allowlist
    // names it too: one option, in the order the config first names each slug.
    expect(
      embedLayerOptions(
        { overlayGroups: [], terrains: [] },
        { ...embedConfig, terrain: "topo", withTerrains: ["topo", "satellite", "satellite"] },
        undefined,
        "Other",
      ).terrains,
    ).toEqual([
      { label: "topo", value: "topo" },
      { label: "satellite", value: "satellite" },
    ]);
  });
});

describe("the overlays", () => {
  test("offer each selected overlay the catalog dropped once, however often the config names it", () => {
    expect(
      embedLayerOptions(
        oneCategoryCatalog,
        { ...embedConfig, withOverlays: ["legacy", "slopes", "legacy", "older"] },
        undefined,
        "Other",
      ).overlayGroups,
    ).toEqual([
      { group: "Winter", items: [{ label: "Slopes", value: "slopes" }] },
      {
        group: "Other",
        items: [
          { label: "legacy", value: "legacy" },
          { label: "older", value: "older" },
        ],
      },
    ]);
  });

  test("collect a selected overlay the catalog dropped into a trailing group", () => {
    expect(
      embedLayerOptions(
        oneCategoryCatalog,
        { ...embedConfig, withOverlays: ["slopes", "ghost-overlay"] },
        undefined,
        "Other",
      ).overlayGroups,
    ).toEqual([
      { group: "Winter", items: [{ label: "Slopes", value: "slopes" }] },
      { group: "Other", items: [{ label: "ghost-overlay", value: "ghost-overlay" }] },
    ]);
  });

  test("stay the catalog's groups when every selected overlay is listed", () => {
    expect(
      embedLayerOptions(
        oneCategoryCatalog,
        { ...embedConfig, withOverlays: ["slopes"] },
        undefined,
        "Other",
      ).overlayGroups,
    ).toEqual(oneCategoryCatalog.overlayGroups);
  });

  test("are none under an empty safety cap", () => {
    // An EMPTY enforced cap refuses every overlay's tiles to the embed, and a new organization
    // starts there. Read the way a display list reads, as the whole catalog, it would offer
    // every overlay the tiles then refuse.
    expect(embedLayerOptions(twoCategoryCatalog, embedConfig, [], "Other").overlayGroups).toEqual(
      [],
    );
  });

  test("keep a selected overlay an empty safety cap excludes, so it can be cleared", () => {
    expect(
      embedLayerOptions(
        twoCategoryCatalog,
        { ...embedConfig, withOverlays: ["slopes"] },
        [],
        "Other",
      ).overlayGroups,
    ).toEqual([{ group: "Other", items: [{ label: "slopes", value: "slopes" }] }]);
  });

  test("are exactly the slugs a concrete safety cap lists, dropping a group it empties", () => {
    expect(
      embedLayerOptions(twoCategoryCatalog, embedConfig, ["avalanche"], "Other").overlayGroups,
    ).toEqual([{ group: "Winter", items: [{ label: "Avalanche", value: "avalanche" }] }]);
  });

  test("are the whole catalog when the safety cap holds the wildcard anywhere", () => {
    // The tile API reads "*" anywhere in the cap as permitting every overlay, so a slug ahead of
    // it narrows nothing.
    expect(
      embedLayerOptions(twoCategoryCatalog, embedConfig, ["avalanche", "*"], "Other").overlayGroups,
    ).toBe(twoCategoryCatalog.overlayGroups);
  });
});

test("never offers the wildcard itself, or an empty entry, as an overlay or a terrain", () => {
  // "*" stands for the whole catalog, not for a layer, so it never becomes an option of its own
  // (a base-map card labelled `*`). A real slug the catalog lacks is still kept.
  const options = embedLayerOptions(
    oneCategoryCatalog,
    { terrain: "topo", withOverlays: ["*", ""], withTerrains: ["legacy-base", "*", ""] },
    undefined,
    "Other",
  );

  expect(options.overlayGroups).toEqual(oneCategoryCatalog.overlayGroups);
  expect(options.terrains).toEqual([
    { label: "Topographic", value: "topo" },
    { label: "legacy-base", value: "legacy-base" },
  ]);
});
