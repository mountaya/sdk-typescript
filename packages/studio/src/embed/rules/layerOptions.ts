import type { EmbedConfig } from "../../search/rules/params.js";
import type { CatalogOption } from "./fieldOptions.js";
import { ALLOWLIST_WILDCARD } from "./safetyRules.js";

/**
 * EmbedOptionGroup is one labelled group of options in a grouped picker: a category's label and
 * the options filed under it.
 *
 * `items` is a mutable array because a grouped Mantine picker takes its groups' items as one, so
 * a group drops into a `MultiSelect`'s `data` as it is.
 */
export interface EmbedOptionGroup {
  /** The category's label, in the reader's language. */
  readonly group: string;
  /** The options filed under the category, in the order the picker lists them. */
  readonly items: CatalogOption[];
}

/**
 * EmbedLayerOptions is what an embed's layer fields offer: the base-map terrains as one flat list,
 * read by the base-map picker and the terrain allowlist, and the overlays grouped under their
 * category, read by the grouped overlay allowlist.
 *
 * Each option's value is the slug an embed config and a safety rule store, so a control bound to
 * these options never widens a slug into free text.
 */
export interface EmbedLayerOptions {
  /** The overlays, grouped under their category. */
  readonly overlayGroups: readonly EmbedOptionGroup[];
  /** The base-map terrains. */
  readonly terrains: readonly CatalogOption[];
}

/**
 * isLayerSlug reports whether an entry of a config allowlist names a layer, and so belongs among
 * the options. An empty entry names nothing, and the wildcard `"*"` stands for the whole catalog
 * rather than for a layer: offered as an option of its own, it would put a card labelled `*` in
 * the base-map picker.
 */
const isLayerSlug = (slug: string): boolean => slug.length > 0 && slug !== ALLOWLIST_WILDCARD;

/**
 * missingOptions answers one option per layer slug `selected` names and `known` lacks, labelled by
 * the slug, in the order `selected` first names each. A slug named twice (a base map the terrain
 * allowlist names too) is one option, and an entry that names no layer ({@link isLayerSlug}) is
 * none.
 */
const missingOptions = (selected: readonly string[], known: ReadonlySet<string>): CatalogOption[] =>
  [...new Set(selected)]
    .filter((slug) => isLayerSlug(slug) && !known.has(slug))
    .map((slug) => ({ label: slug, value: slug }));

/**
 * withSelectedTerrains makes every terrain slug the config references selectable, even before the
 * catalog loads or once it drops a slug the organization still embeds: each selected slug the
 * catalog lacks is appended once, as an option of its own, labelled by the slug. Catalog order
 * first, then the extra slugs in selection order. The catalog's list itself when nothing is
 * missing.
 */
const withSelectedTerrains = (
  terrains: readonly CatalogOption[],
  selected: readonly string[],
): readonly CatalogOption[] => {
  const extra = missingOptions(selected, new Set(terrains.map((option) => option.value)));

  return extra.length === 0 ? terrains : [...terrains, ...extra];
};

/**
 * cappedOverlayGroups restricts the grouped overlays to what the organization's ENFORCED overlay
 * allowlist permits, read the way the tile API reads it, which is not how a display list reads:
 * a `"*"` anywhere permits every overlay and leaves the groups as they are, an EMPTY list permits
 * none (where a new organization starts), and any other list keeps only its slugs, dropping a
 * group it empties. An absent list caps nothing, as an absent safety rule restricts nothing.
 */
const cappedOverlayGroups = (
  groups: readonly EmbedOptionGroup[],
  allowed: readonly string[] | undefined,
): readonly EmbedOptionGroup[] => {
  if (allowed === undefined || allowed.includes(ALLOWLIST_WILDCARD)) {
    return groups;
  }

  const permitted = new Set(allowed);

  return groups
    .map((group) => ({
      group: group.group,
      items: group.items.filter((item) => permitted.has(item.value)),
    }))
    .filter((group) => group.items.length > 0);
};

/**
 * withSelectedOverlays makes every overlay slug the config references selectable in the grouped
 * allowlist: each selected slug no group lists is collected once, labelled by the slug, into a
 * trailing group labelled `otherLabel`, so a slug the catalog or the cap dropped stays listed
 * where a publisher can deselect it. The groups themselves when nothing is missing.
 */
const withSelectedOverlays = (
  groups: readonly EmbedOptionGroup[],
  selected: readonly string[],
  otherLabel: string,
): readonly EmbedOptionGroup[] => {
  const extra = missingOptions(
    selected,
    new Set(groups.flatMap((group) => group.items.map((item) => item.value))),
  );

  return extra.length === 0 ? groups : [...groups, { group: otherLabel, items: extra }];
};

/**
 * embedLayerOptions decides what an embed's layer fields offer, from what the layers catalog
 * lists (`catalog`, labelled in the reader's language), the embed config, and the organization's
 * enforced overlay allowlist, `safety_rules.with_overlays` (`allowedOverlays`, undefined when it
 * carries none).
 *
 * - **Terrains** are the catalog's, followed by every terrain the config selects (its base map and
 *   its terrain allowlist) that the catalog does not list, labelled by its slug. Until the catalog
 *   loads, or once it drops a slug the organization still embeds, the controls show every
 *   configured slug as a readable option rather than a bare id.
 * - **Overlays** are the catalog's groups capped to the allowlist, read the way the tile API
 *   enforces it: a `"*"` anywhere offers the whole catalog, an EMPTY list offers none (where a new
 *   organization starts, the opposite of the display lists this wizard edits, where empty offers
 *   everything), and any other list offers its slugs alone, dropping a group it empties. A selected
 *   overlay the cap or the catalog left out is then listed in a trailing group labelled
 *   `otherLabel`, so the publisher can still clear it rather than being stuck with it.
 *
 * Each layer is offered once: a slug the config names twice (its base map and its terrain
 * allowlist both, or one overlay listed again) adds one option. An empty entry and the wildcard
 * `"*"` in a config's lists stand for no layer, so neither becomes an option. A list with nothing
 * to add is handed back as it came, so a caller that memoizes on the catalog keeps the same
 * arrays.
 *
 * @example
 * ```ts
 * declare const config: EmbedConfig;
 * declare const safetyRules: EmbedSafetyRules | undefined;
 *
 * const options = embedLayerOptions(
 *   { overlayGroups: [{ group: "Winter", items: [{ label: "Slopes", value: "slopes" }] }], terrains: [] },
 *   config,
 *   safetyRules?.with_overlays,
 *   "Other overlays",
 * );
 * ```
 */
export const embedLayerOptions = (
  catalog: EmbedLayerOptions,
  config: Pick<EmbedConfig, "terrain" | "withOverlays" | "withTerrains">,
  allowedOverlays: readonly string[] | undefined,
  otherLabel: string,
): EmbedLayerOptions => ({
  overlayGroups: withSelectedOverlays(
    cappedOverlayGroups(catalog.overlayGroups, allowedOverlays),
    config.withOverlays,
    otherLabel,
  ),
  terrains: withSelectedTerrains(catalog.terrains, [config.terrain, ...config.withTerrains]),
});
