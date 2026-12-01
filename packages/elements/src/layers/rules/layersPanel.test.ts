import { describe, expect, test } from "vite-plus/test";

import type { Layers } from "../../compose/rules/types.js";
import {
  type LayersPanelInput,
  type LayersPanelSection,
  layersPanelPress,
  layersPanelSections,
} from "./layersPanel.js";

/** Requires `false`, so a refuted probe cannot go vacuous. */
const refuted = <T extends false>(_probe: T): void => {};

/**
 * A catalogue with two terrains, an enrichment category listed before three classic ones, one of
 * them holding no overlay, and names in English and French. The rule reads slugs, names and
 * children alone, so the rest of the wire shape is left out and the fixture is cast once, here.
 */
const catalogue = {
  overlays: [
    {
      children: [
        { locales: { en: { name: "Hillshade" }, fr: { name: "Ombrage" } }, slug: "hillshade" },
        { locales: { en: { name: "Points of interest" } }, slug: "pois" },
      ],
      locales: { en: { name: "Enrichment" } },
      slug: "enrichment",
    },
    {
      children: [
        { locales: { en: { name: "Slope" }, fr: { name: "Pente" } }, slug: "slopes" },
        { locales: {}, slug: "aspect" },
      ],
      locales: { en: { name: "Conditions" }, fr: { name: "Conditions" } },
      slug: "conditions",
    },
    { children: [], locales: { en: { name: "Empty" } }, slug: "empty" },
    {
      children: [{ locales: { en: { name: "Avalanche risk" } }, slug: "avalanche" }],
      locales: { en: { name: "Hazards" }, fr: { name: "Dangers" } },
      slug: "hazards",
    },
  ],
  terrains: [
    { locales: { en: { name: "Topographic" }, fr: { name: "Topographique" } }, slug: "topo" },
    { locales: { en: { name: "Satellite" } }, slug: "satellite" },
  ],
} as unknown as Layers;

const nothingHeld = { enrichments: [], overlay: null, terrain: null };

/** The overlays' section of a picker, which every case here lists. */
const overlaysOf = (sections: readonly LayersPanelSection[]) => {
  const overlays = sections.find((section) => section.choice === "overlay");
  expect(overlays, "the overlays' section").toBeDefined();

  return overlays as Extract<LayersPanelSection, { choice: "overlay" }>;
};

describe("layersPanelSections", () => {
  test("lists the terrains, the enrichments, then the overlays, whatever the catalogue's order", () => {
    // The enrichment category comes first in the catalogue, and still lists after the terrains
    // and before the overlays: the kinds are the picker's order, and the catalogue's holds within.
    const sections = layersPanelSections({ catalogue, language: "en", selection: nothingHeld });

    expect(sections.map(({ category, choice, heading }) => [category, choice, heading])).toEqual([
      [null, "terrain", { word: "terrain" }],
      ["enrichment", "enrichment", { word: "enrichment" }],
      ["conditions", "overlay", { word: "overlays" }],
    ]);
  });

  test("lists the time last, with no row, where the host offers it", () => {
    const sections = layersPanelSections({
      catalogue,
      language: "en",
      selection: nothingHeld,
      offersTime: true,
    });

    expect(sections.at(-1)).toEqual({
      category: null,
      choice: "time",
      heading: { word: "time" },
      rows: [],
    });
    expect(
      layersPanelSections({
        catalogue,
        language: "en",
        selection: nothingHeld,
        offersTime: false,
      }).some(({ choice }) => choice === "time"),
    ).toBe(false);
  });

  test("reads the host's offer of the time as offersTime, the word every SDK's picker takes", () => {
    const offered: LayersPanelInput = {
      catalogue: null,
      language: "en",
      offersTime: true,
      selection: nothingHeld,
    };

    expect(layersPanelSections(offered).map(({ choice }) => choice)).toEqual(["terrain", "time"]);
    refuted<"time" extends keyof LayersPanelInput ? true : false>(false);
  });

  test("lists no switch for the points of interest, which their own picker drives", () => {
    const sections = layersPanelSections({
      catalogue,
      language: "en",
      selection: { enrichments: ["pois", "hillshade"], overlay: null, terrain: null },
    });

    expect(sections[1]?.rows.map(({ checked, slug }) => [slug, checked])).toEqual([
      ["hillshade", true],
    ]);
  });

  test("lists no enrichments where the points of interest are all the enrichment category holds", () => {
    const poisAlone = {
      ...catalogue,
      overlays: catalogue.overlays.map((category) =>
        category.slug === "enrichment"
          ? { ...category, children: category.children.filter(({ slug }) => slug === "pois") }
          : category,
      ),
    };

    expect(
      layersPanelSections({ catalogue: poisAlone, language: "en", selection: nothingHeld }).map(
        ({ choice }) => choice,
      ),
    ).toEqual(["terrain", "overlay"]);
  });

  test("offers each classic category holding an overlay, named in the reader's language", () => {
    expect(
      overlaysOf(layersPanelSections({ catalogue, language: "fr-CA", selection: nothingHeld }))
        .categories,
    ).toEqual([
      { name: "Conditions", slug: "conditions" },
      { name: "Dangers", slug: "hazards" },
    ]);
  });

  test("opens on the reader's pick, else the category holding the overlay, else the first", () => {
    const opened = (picked: string | null, overlay: string | null) => {
      const overlays = overlaysOf(
        layersPanelSections({
          catalogue,
          language: "en",
          picked,
          selection: { enrichments: [], overlay, terrain: null },
        }),
      );

      return [overlays.category, overlays.rows.map(({ slug }) => slug)];
    };

    expect(opened("hazards", "slopes")).toEqual(["hazards", ["avalanche"]]);
    expect(opened(null, "avalanche")).toEqual(["hazards", ["avalanche"]]);
    expect(opened(null, null)).toEqual(["conditions", ["slopes", "aspect"]]);
    // A pick naming no category on offer is no pick: the enrichment category, one holding no
    // overlay, and one the catalogue does not hold all fall through to the overlay's category.
    expect(opened("enrichment", "avalanche")).toEqual(["hazards", ["avalanche"]]);
    expect(opened("empty", "avalanche")).toEqual(["hazards", ["avalanche"]]);
    expect(opened("weather", "avalanche")).toEqual(["hazards", ["avalanche"]]);
    // A selected overlay no category holds opens on the first.
    expect(opened(null, "wind")).toEqual(["conditions", ["slopes", "aspect"]]);
  });

  test("ticks what the selection holds, one classic overlay across every category", () => {
    const sections = layersPanelSections({
      catalogue,
      language: "en",
      selection: { enrichments: ["hillshade"], overlay: "avalanche", terrain: "satellite" },
    });

    expect(
      sections.map(({ rows }) => rows.map(({ checked, mark, slug }) => [slug, checked, mark])),
    ).toEqual([
      [
        ["topo", false, null],
        ["satellite", true, "tick"],
      ],
      [["hillshade", true, "tick"]],
      [["avalanche", true, "tick"]],
    ]);
  });

  test("names each entry in the reader's language, else in English, else by its slug", () => {
    const sections = layersPanelSections({ catalogue, language: "fr-CA", selection: nothingHeld });

    expect(sections.map(({ rows }) => rows.map(({ label }) => label))).toEqual([
      ["Topographique", "Satellite"],
      ["Ombrage"],
      ["Pente", "aspect"],
    ]);
  });

  test("shows a locked entry's lock in place of its tick", () => {
    const sections = layersPanelSections({
      catalogue,
      isLocked: (slug) => slug === "satellite" || slug === "slopes",
      language: "en",
      selection: { enrichments: [], overlay: null, terrain: "satellite" },
    });

    expect(sections[0]?.rows[1]).toEqual({
      checked: true,
      label: "Satellite",
      mark: "lock",
      slug: "satellite",
    });
    expect(overlaysOf(sections).rows[0]?.mark).toBe("lock");
  });

  test("lists the terrains' choice alone, with no rows, until the catalogue is read", () => {
    expect(
      layersPanelSections({ catalogue: null, language: "en", selection: nothingHeld }),
    ).toEqual([{ category: null, choice: "terrain", heading: { word: "terrain" }, rows: [] }]);
    expect(
      layersPanelSections({
        catalogue: null,
        language: "en",
        selection: nothingHeld,
        offersTime: true,
      }).map(({ choice }) => choice),
    ).toEqual(["terrain", "time"]);
  });
});

describe("layersPanelPress", () => {
  test("asks for the command of the row's choice, and reports a locked entry instead", () => {
    expect(layersPanelPress("overlay", { mark: "tick", slug: "slopes" })).toEqual({
      command: "overlay",
      slug: "slopes",
    });
    expect(layersPanelPress("terrain", { mark: null, slug: "topo" })).toEqual({
      command: "terrain",
      slug: "topo",
    });
    expect(layersPanelPress("enrichment", { mark: "lock", slug: "hillshade" })).toEqual({
      locked: "hillshade",
    });
  });
});
