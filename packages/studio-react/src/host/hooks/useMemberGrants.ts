import { useCallback, useMemo, useSyncExternalStore } from "react";

import type { Mountaya } from "@mountaya/client";

/**
 * memberCapabilities are the grants that act as a member through the Mountaya API: the editor's
 * writes, and the authenticated reads and streams a member's session opens. A studio whose
 * session is minted without `user_id` holds neither.
 */
export const memberCapabilities: ReadonlySet<string> = new Set(["authenticated", "editor"]);

/**
 * useMemberGrants answers the grants a studio holds under its client's session: the ones the
 * host stated, less the member capabilities while the session token is minted without `user_id`
 * and the studio's writes go through the Mountaya API.
 *
 * Every write and every member read of the Map Studio API acts as the user the session token was
 * minted for, and a token minted without `user_id` is refused each of them before it is sent. So a
 * studio under such a session is read-only, as one granted `["embedding", "share"]` is, rather than
 * an editor whose every save fails. It follows the session: a mint for a user hands the grants
 * back in the render that follows it, read through the transport's scope subscription. A studio
 * that states where its writes go keeps its grants, since they need no member.
 *
 * @param client The client the studio reads and writes through.
 * @param stated The grants the host stated.
 * @param persists Whether the host states a persistence of its own.
 * @returns The stated grants themselves while the session can act as a member, or a set without
 * the member capabilities.
 */
export const useMemberGrants = (
  client: Mountaya,
  stated: ReadonlySet<string>,
  persists: boolean,
): ReadonlySet<string> => {
  const { transport } = client;
  const subscribe = useCallback(
    (onChange: () => void) => transport.subscribeCredentialScope(onChange),
    [transport],
  );
  const read = useCallback(() => transport.actsAsMember, [transport]);
  const actsAsMember = useSyncExternalStore(subscribe, read, read);
  const readOnly = actsAsMember === false && !persists;

  return useMemo(
    () =>
      readOnly
        ? new Set([...stated].filter((capability) => !memberCapabilities.has(capability)))
        : stated,
    [readOnly, stated],
  );
};
