import type { Locales, RestSchema } from "@mountaya/client";

import { localizedName } from "../../i18n/rules/localizedName.js";
import { ENRICHMENT_CATEGORY_SLUG, isEnrichmentCategory, POIS_OVERLAY_SLUG } from "./enrichment.js";

/**
 * The choice a section's rows make: `terrain`, one base map among the catalogue's terrains;
 * `overlay`, one classic overlay among every classic category's at once; `enrichment`, each
 * enrichment on or off by itself.
 */
export type LayersPanelChoice = "enrichment" | "overlay" | "terrain";

/** One entry a layers picker lists: a terrain or an overlay. */
export interface LayersPanelRow {
  /** The entry's slug, which a press hands on. */
  readonly slug: string;
  /** The entry's name in the reader's language, else its English name, else its slug. */
  readonly label: string;
  /** Whether the selection holds the entry. */
  readonly checked: boolean;
  /**
   * What the row shows beside its label: its lock where the entry is out of the viewer's reach,
   * whether or not the selection holds it, a tick where the selection holds it, and nothing
   * otherwise.
   */
  readonly mark: "lock" | "tick" | null;
}

/** One classic category the overlays' category switch offers. */
export interface LayersPanelCategory {
  /** The category's slug, which the reader's pick names. */
  readonly slug: string;
  /** The category's name in the reader's language, else its English name, else its slug. */
  readonly name: string;
}

/**
 * One section of a layers picker, by the choice it makes, in the order a picker lists them: the
 * terrains as picture cards, the enrichments as switches, the classic overlays as picture cards
 * one category at a time, and the time.
 *
 * A section is headed by a word of the elements' `layers` section (`terrain`, `enrichment`,
 * `overlays`, `time`) and states the catalogue category it lists as `category`: the enrichment
 * category's slug for the enrichments, the category the picker opens on for the overlays, and
 * none for the terrains and the time. Its rows are in the catalogue's order.
 */
export type LayersPanelSection =
  | {
      /** The terrains, one base map among them. */
      readonly choice: "terrain";
      readonly heading: { readonly word: "terrain" };
      readonly category: null;
      readonly rows: readonly LayersPanelRow[];
    }
  | {
      /** Every enrichment, each on or off by itself. */
      readonly choice: "enrichment";
      readonly heading: { readonly word: "enrichment" };
      readonly category: string;
      readonly rows: readonly LayersPanelRow[];
    }
  | {
      /** One classic overlay among every classic category's, shown one category at a time. */
      readonly choice: "overlay";
      readonly heading: { readonly word: "overlays" };
      /** The category the picker opens on, whose overlays are the rows. */
      readonly category: string;
      /**
       * Every classic category holding an overlay, in the catalogue's order. A picker draws a
       * switch between them where it lists two or more.
       */
      readonly categories: readonly LayersPanelCategory[];
      readonly rows: readonly LayersPanelRow[];
    }
  | {
      /** The time, which a slider chooses and no row lists. */
      readonly choice: "time";
      readonly heading: { readonly word: "time" };
      readonly category: null;
      readonly rows: readonly LayersPanelRow[];
    };

/** What a layers picker lists: the catalogue, what the selection holds, and how a row reads. */
export interface LayersPanelInput {
  /** The layers catalogue, or null until it has been read. */
  readonly catalogue: Pick<RestSchema.Layers, "overlays" | "terrains"> | null;
  /** The terrain, the classic overlay and the enrichments the selection holds. */
  readonly selection: {
    readonly enrichments: readonly string[];
    readonly overlay: string | null;
    readonly terrain: string | null;
  };
  /** The language the rows and the categories are named in. */
  readonly language: string;
  /**
   * Whether an entry is out of the viewer's reach, so its row shows its lock. No entry is, where
   * this is omitted.
   */
  readonly isLocked?: ((slug: string) => boolean) | undefined;
  /**
   * The classic category the reader last picked in the overlays' category switch, which a picker
   * holds as its own state. None is picked where this is omitted, and a pick that names no
   * category on offer is none.
   */
  readonly picked?: string | null | undefined;
  /** Whether the host offers the time, so the picker lists its section. Omitted, it does not. */
  readonly offersTime?: boolean | undefined;
}

/**
 * What a press on a row asks for: the selection's command for the row's choice, with the row's
 * slug, or, for a locked row, the report that the entry was pressed.
 */
export type LayersPanelPress =
  | { readonly command: LayersPanelChoice; readonly slug: string }
  | { readonly locked: string };

/**
 * layersPanelSections lists what a layers picker offers, as the map studio's layers panel lists
 * it, up to four sections in this order:
 *
 *  1. **The terrains**, as picture cards in one choice. The section stands while the catalogue is
 *     still to be read, with no row.
 *  2. **The enrichments**, as switches: the overlays of every enrichment category, in the
 *     catalogue's order, the points of interest left out, since their own picker drives them.
 *     The section stands where it lists a row.
 *  3. **The classic overlays**, as picture cards in one choice across every classic category,
 *     shown one category at a time. `categories` lists each classic category holding an overlay,
 *     and the rows are the overlays of the one the picker opens on: the reader's `picked` category
 *     where it is listed, else the first listed category holding the selected overlay, else the
 *     first listed. The section stands where it lists a category.
 *  4. **The time**, with no row, where the host offers it (`offersTime`).
 *
 * The split between the kinds is the catalogue's own, never a preference: base maps replace one
 * another, classic overlays replace one another across categories, since two of them repaint the
 * same ground, and enrichments stack ({@link isEnrichmentCategory}). A category is named as a row
 * is labelled.
 *
 * @example
 * ```ts
 * import { layersPanelSections } from "@mountaya/elements/layers";
 *
 * const sections = layersPanelSections({
 *   catalogue: null,
 *   language: "fr",
 *   offersTime: true,
 *   picked: null,
 *   selection: { enrichments: [], overlay: null, terrain: null },
 * });
 * ```
 */
export const layersPanelSections = ({
  catalogue,
  isLocked,
  language,
  offersTime,
  picked,
  selection,
}: LayersPanelInput): readonly LayersPanelSection[] => {
  const rowOf = (
    entry: { readonly locales: Locales; readonly slug: string },
    checked: boolean,
  ): LayersPanelRow => ({
    checked,
    label: localizedName(entry, language),
    mark: isLocked?.(entry.slug) === true ? "lock" : checked ? "tick" : null,
    slug: entry.slug,
  });
  const allCategories = catalogue?.overlays ?? [];
  const sections: LayersPanelSection[] = [
    {
      category: null,
      choice: "terrain",
      heading: { word: "terrain" },
      rows: (catalogue?.terrains ?? []).map((terrain) =>
        rowOf(terrain, terrain.slug === selection.terrain),
      ),
    },
  ];

  const enrichments = allCategories
    .filter(isEnrichmentCategory)
    .flatMap((category) => category.children)
    .filter((child) => child.slug !== POIS_OVERLAY_SLUG)
    .map((child) => rowOf(child, selection.enrichments.includes(child.slug)));
  if (enrichments.length > 0) {
    sections.push({
      category: ENRICHMENT_CATEGORY_SLUG,
      choice: "enrichment",
      heading: { word: "enrichment" },
      rows: enrichments,
    });
  }

  // A category with no overlay offers nothing to pick, so it is no tab of the switch.
  const classic = allCategories.filter(
    (category) => !isEnrichmentCategory(category) && category.children.length > 0,
  );
  const opened =
    classic.find((category) => category.slug === picked) ??
    classic.find((category) =>
      category.children.some((child) => child.slug === selection.overlay),
    ) ??
    classic[0];
  if (opened !== undefined) {
    sections.push({
      categories: classic.map((category) => ({
        name: localizedName(category, language),
        slug: category.slug,
      })),
      category: opened.slug,
      choice: "overlay",
      heading: { word: "overlays" },
      rows: opened.children.map((child) => rowOf(child, child.slug === selection.overlay)),
    });
  }

  if (offersTime === true) {
    sections.push({ category: null, choice: "time", heading: { word: "time" }, rows: [] });
  }

  return sections;
};

/**
 * layersPanelPress answers what a press on a row of a layers picker asks for: the report of the
 * entry where the row shows its lock, which selects nothing, and otherwise the command of the
 * row's choice, which the selection carries out.
 *
 * @param choice The choice of the section the row stands in.
 * @param row The row pressed.
 */
export const layersPanelPress = (
  choice: LayersPanelChoice,
  row: Pick<LayersPanelRow, "mark" | "slug">,
): LayersPanelPress =>
  row.mark === "lock" ? { locked: row.slug } : { command: choice, slug: row.slug };
