import { useSyncExternalStore } from "react";

import { inertStudioUrlSeam } from "@mountaya/studio";

import { useStudioUrl } from "../../headless/hooks/useStudioUrl.js";
import { useStudioOrganizations } from "../../headless/providers/organizations.js";

/**
 * useStudioZonesBrowsed answers whether the space the reader browses can hold zones, which is
 * where the studio shows anything of them.
 *
 * False while the reader browses a personal space that keeps no zone (the host's
 * `writeRefusal` refuses a zone there): the map draws no zone in that space, so a surface offers
 * no zone readout and no zone action beside it. True in an organization's space, in a personal
 * space that keeps zones, and under a host that mirrors no URL, which names no space browsed
 * rather than the personal one, as `useStudioWritableOrganizations` reads it.
 *
 * @returns Whether zones belong to the space browsed.
 */
export const useStudioZonesBrowsed = (): boolean => {
  const { isPersonalScope, writeRefusal } = useStudioOrganizations();
  const url = useStudioUrl();
  const readScope = (): string | null | undefined =>
    url === inertStudioUrlSeam ? null : (url.read().organization_id ?? undefined);
  const scope = useSyncExternalStore(url.subscribe, readScope, readScope);

  return !(
    scope !== null &&
    isPersonalScope(scope) &&
    (writeRefusal?.("zone", null) ?? null) !== null
  );
};
