import { useMemo } from "react";

import {
  applyEmbedOverrides,
  clampEmbedConfigToSecurity,
  clampStudioConfigToSafetyRules,
  type EmbedConfig,
  type EmbedSafetyRules,
  embedConfigToStudioConfig,
  type StudioConfig,
} from "@mountaya/studio";

import { useUiStore } from "../../headless/hooks/useUiStore.js";

/** ViewerEmbedConfig is the configuration the read-only surface renders, in its two shapes. */
interface ViewerEmbedConfig {
  /** The embed configuration as it stands, inbound overrides applied and clamped. */
  readonly config: EmbedConfig;
  /** The control-visibility configuration the controls and the panels read. */
  readonly studioConfig: StudioConfig;
}

/**
 * useViewerEmbedConfig resolves the configuration the read-only surface renders.
 *
 * The embed configuration is the route's, patched by every inbound `mountaya:setItinerary` the
 * host posted (held in the store) and clamped again to the organization's safety rules and
 * allowlists, the clamp the route applies on load: a host switches the itinerary and adjusts the
 * display at runtime and never turns on a capability the organization locked off. With no inbound
 * override it is the route's configuration unchanged. Its selector is narrow, so the surface
 * renders again only when a content command lands.
 *
 * The control-visibility configuration is the one the share surface states, where the link's
 * content, the viewer's Street View and the owning organization's overlays decide it, and is
 * derived from the embed configuration (the publisher's toggles) where none is stated, with the
 * layers control answered inside the organization's overlay cap.
 *
 * @param embedConfig - The configuration the route resolved.
 * @param safetyRules - The organization's safety rules every override is clamped to.
 * @param studioConfig - The control-visibility configuration the surface states, if any.
 * @returns Both configurations, each a stable object between the changes it reads.
 */
export const useViewerEmbedConfig = (
  embedConfig: EmbedConfig,
  safetyRules: EmbedSafetyRules | undefined,
  studioConfig: StudioConfig | undefined,
): ViewerEmbedConfig => {
  const embedContent = useUiStore((state) => state.embedContent);
  const config = useMemo(
    () =>
      embedContent
        ? clampEmbedConfigToSecurity(applyEmbedOverrides(embedConfig, embedContent), safetyRules)
        : embedConfig,
    [embedConfig, embedContent, safetyRules],
  );
  // The layers control is answered from the display lists read inside the organization's
  // overlay cap, so a cap that leaves no overlay hides the picker and nothing else.
  const cap = safetyRules?.with_overlays;
  // A configuration the surface states is held to the same rules, so a host's own never offers
  // a time slider or an overlay the organization's credential does not draw.
  const resolvedStudioConfig = useMemo(
    () =>
      clampStudioConfigToSafetyRules(
        studioConfig ?? embedConfigToStudioConfig(config, cap),
        safetyRules,
      ),
    [studioConfig, config, cap, safetyRules],
  );

  return useMemo(
    () => ({ config, studioConfig: resolvedStudioConfig }),
    [config, resolvedStudioConfig],
  );
};
