import { useMemo } from "react";

import { useMountayaLanguage } from "@mountaya/elements-react";
import {
  type EmbedConfig,
  type EmbedLayerOptions,
  type EmbedSafetyRules,
  embedLayerOptions,
} from "@mountaya/studio";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { useLayerCatalogOptions } from "../../hooks/useLayerCatalogOptions.js";

/**
 * The option lists this hook returns, declared once on `@mountaya/studio` beside the rule that
 * builds them, and re-exported here for the components that read the hook's answer.
 */
export type { EmbedLayerOptions };

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["embed"] as const;

/**
 * useEmbedLayerOptions resolves the terrain and grouped-overlay option lists the wizard's
 * base-map picker, terrain allowlist and grouped overlay allowlist render.
 *
 * What they offer is `embedLayerOptions` on `@mountaya/studio`: the catalog's terrains and
 * overlay groups, the organization's enforced overlay cap (`safety_rules.with_overlays`, read the
 * way the tile API enforces it: a `"*"` anywhere offers the full catalog, an EMPTY list offers
 * none, and any other list restricts the groups to its slugs), and every slug the config
 * references kept selectable, labelled by its slug, even before the catalog loads or once it
 * drops one. A selected overlay the cap or the catalog left out lands in a trailing group labelled
 * with the embed copy's `overlaysOther`, so the publisher can still clear it.
 *
 * This hook binds it to the shared `useLayerCatalogOptions`, the studio's one catalog-reading
 * seam, in the reader's language and for the scope of the organization the embed belongs to, and
 * memoizes the result on what it reads, so the wizard's controls keep the same arrays across
 * re-renders.
 */
export const useEmbedLayerOptions = (
  config: EmbedConfig,
  safetyRules: EmbedSafetyRules | undefined,
  organizationId: string,
): EmbedLayerOptions => {
  const words = useStudioScopedStrings(SECTIONS);
  const language = useMountayaLanguage();
  const { overlayGroups, terrainOptions } = useLayerCatalogOptions(language, organizationId);
  const otherLabel = words.embed.overlaysOther;
  // Left undefined when the organization carries no such rule, never defaulted to `[]`: an empty
  // cap refuses every overlay, which is the opposite of carrying no cap at all.
  const allowedOverlays = safetyRules?.with_overlays;

  return useMemo(
    () =>
      embedLayerOptions(
        { overlayGroups, terrains: terrainOptions },
        {
          terrain: config.terrain,
          withOverlays: config.withOverlays,
          withTerrains: config.withTerrains,
        },
        allowedOverlays,
        otherLabel,
      ),
    [
      allowedOverlays,
      config.terrain,
      config.withOverlays,
      config.withTerrains,
      otherLabel,
      overlayGroups,
      terrainOptions,
    ],
  );
};
