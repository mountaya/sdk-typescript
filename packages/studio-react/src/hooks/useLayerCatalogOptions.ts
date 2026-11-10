import type { ComboboxItemGroup } from "@mantine/core";
import { useMemo } from "react";

import { useLayers } from "@mountaya/client-react";
import { localizedName } from "@mountaya/elements/i18n";
import type { CatalogOption } from "@mountaya/studio";

// The option type is the studio's, declared once there. It is published from here as well, so a
// consumer of the hook reads the type of what the hook answers from the hook's own package.
export type { CatalogOption } from "@mountaya/studio";

/**
 * CatalogOptionGroup is one grouped section of a Mantine MultiSelect `data` list:
 * an overlay category's localized label plus its overlays as options. It is the
 * grouped-data shape Mantine renders as a labelled option group, so overlays stay
 * organized under their category in the allowed/enabled overlay pickers.
 *
 * It is declared as Mantine's own grouped option shape, `ComboboxItemGroup` with a string
 * heading, because that shape is the picker data {@link useLayerCatalogOptions} exists to build:
 * the declaration itself is checked against Mantine's type, not only each binding that passes
 * these groups to a picker.
 */
export interface CatalogOptionGroup extends ComboboxItemGroup<CatalogOption, string> {
  /** The category's label, in the UI language. */
  group: string;
  /** The category's overlays, as slug/label options. */
  items: CatalogOption[];
}

/**
 * LayerCatalogOptions is what useLayerCatalogOptions returns: the terrain options
 * for a single-select or multi-select, the grouped overlay options for a grouped
 * multi-select, and the load flags the consuming fields use to disable themselves
 * and choose between a loading and an empty hint.
 */
export interface LayerCatalogOptions {
  /** Whether a manifest arrived holding no layer. False until one has arrived. */
  isEmpty: boolean;
  /** Whether the manifest is still loading. */
  isLoading: boolean;
  /** The overlays, grouped under their category. */
  overlayGroups: CatalogOptionGroup[];
  /** The terrains, as slug/label options. */
  terrainOptions: CatalogOption[];
}

/**
 * useLayerCatalogOptions reads the tile-layer manifest and shapes it into the option lists a
 * catalog-bound picker binds to: the terrains as flat slug/label options and the category
 * overlays as grouped slug/label options. It is the one catalog-reading seam the embed wizard
 * and a host's own organization settings build their option lists on.
 *
 * Labels resolve through the catalog locales for the given UI language, falling back to
 * English then the slug, so a control always shows a readable name rather than a raw slug. The
 * derived lists are memoized on the manifest and the language, so a field that renders again
 * does not rebuild them.
 *
 * The catalog is the one of the studio scope `organizationId` names, so a picker for an
 * organization's allowlist reads that organization's. Under a publishable key or a share token
 * the API lists the overlays the scope draws; to Mountaya's own pages it lists every overlay.
 *
 * @param language - The UI language the labels resolve in.
 * @param organizationId - The organization whose scope the catalog is read for, or nothing for
 *   the read that names none.
 * @returns The option lists and the load flags: `isLoading` mirrors the manifest query, so a
 * field can show a loading placeholder, and `isEmpty` flags a loaded-but-empty catalog, so a
 * field can show an empty hint instead of an unusable open dropdown. `isEmpty` is false until a
 * manifest has arrived, so a read that failed is never told as an empty catalog.
 */
export const useLayerCatalogOptions = (
  language: string,
  organizationId?: string,
): LayerCatalogOptions => {
  const { data: layers, isLoading } = useLayers(organizationId);

  const terrainOptions = useMemo<CatalogOption[]>(
    () =>
      (layers?.terrains ?? []).map((terrain) => ({
        label: localizedName(terrain, language),
        value: terrain.slug,
      })),
    [layers, language],
  );

  const overlayGroups = useMemo<CatalogOptionGroup[]>(
    () =>
      (layers?.overlays ?? []).map((category) => ({
        group: localizedName(category, language),
        items: category.children.map((overlay) => ({
          label: localizedName(overlay, language),
          value: overlay.slug,
        })),
      })),
    [layers, language],
  );

  // Empty is a fact about a manifest that arrived. A read that settled with none (refused,
  // unreachable) has told nothing of the catalog, and is no empty one.
  const isEmpty =
    layers !== undefined &&
    !isLoading &&
    terrainOptions.length === 0 &&
    overlayGroups.every((group) => group.items.length === 0);

  return { isEmpty, isLoading, overlayGroups, terrainOptions };
};
