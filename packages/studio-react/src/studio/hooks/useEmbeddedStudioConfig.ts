import { useMemo } from "react";

import { useMountayaQuery } from "@mountaya/client-react";
import {
  clampStudioConfigToSafetyRules,
  type EmbedSafetyRules,
  type StudioConfig,
} from "@mountaya/studio";

import { useCollectionScope } from "../../headless/hooks/useCollectionScope.js";
import { useEmbeddedStudio } from "../../host/hooks/useEmbeddedStudio.js";

/**
 * pendingRules is what an Embedded Studio is held to while its organization's safety rules are
 * on their way, or when they could not be read: no time slider. The rule that would allow one is
 * unknown, and a slider offered before it lands would hand the reader instants whose tiles are
 * refused. The overlays need no such hold, since the catalog an Embedded Studio reads lists only
 * the overlays its organization's allowlist admits.
 */
const pendingRules: EmbedSafetyRules = { with_overlays_control: false };

/**
 * useEmbeddedStudioConfig holds the configuration an Embedded Studio renders to its
 * organization's safety rules, read with `getOrganization` for the scope the studio is in, which
 * under a publishable key is the key's own organization.
 *
 * The layer catalog does not say which instants the Tile API draws an overlay at, so the time
 * slider is held to `with_overlays_control` here; the overlays are held to the allowlist by the
 * catalog itself, and the layers control by {@link clampStudioConfigToSafetyRules}. Anywhere else
 * (Mountaya's own application, which rides the person's session and carries no key, or a studio
 * in the personal scope) the configuration is answered as the host stated it, and nothing is read.
 *
 * @param config The configuration the host stated.
 * @returns The configuration held to the rules, the same object while nothing changes it.
 */
export const useEmbeddedStudioConfig = (config: StudioConfig): StudioConfig => {
  const embedded = useEmbeddedStudio();
  const scope = useCollectionScope();
  const organizationId = embedded ? scope : undefined;
  const { data: safetyRules, isError } = useMountayaQuery(
    "rest",
    "getOrganization",
    { organization_id: organizationId ?? "" },
    {
      enabled: organizationId !== undefined,
      select: (body) => body.data.settings.safety_rules,
    },
  );

  return useMemo(() => {
    if (organizationId === undefined) {
      return config;
    }

    return clampStudioConfigToSafetyRules(
      config,
      safetyRules === undefined || isError ? pendingRules : safetyRules,
    );
  }, [config, isError, organizationId, safetyRules]);
};
