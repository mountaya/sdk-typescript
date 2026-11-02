import { useCallback } from "react";

import { useStudioPeerName } from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { useCollabOrganizationId } from "./useCollabOrganizationId.js";

/** The sections these words come from: the lock copy both hooks resolve. */
const SECTIONS = ["collab"] as const;

/**
 * usePeerLockLabel resolves the "{holder} is editing this…" copy a peer-locked row
 * surfaces, naming the holder through the host's peer-name seam for the owning
 * organization and falling back to the name-less "A collaborator is editing this…" until
 * that read resolves. It is the single source of the lock copy: the tooltip renders it and
 * the disabled kebab borrows it for its accessible name, so both name the same holder from
 * one place.
 */
export const usePeerLockLabel = (lockHolderId: string): string => usePeerLockLabels()(lockHolderId);

/**
 * usePeerLockLabels is the same copy as a RESOLVER, for a surface that knows which rows are held
 * before it knows what to say about them.
 *
 * A list reads every lock from the one store subscription it already has, so it needs the
 * holder-to-sentence step as a plain function it can call per row: {@link usePeerLockLabel} is
 * a hook, and a list cannot call one in a loop. It is also the cheaper shape: the name read
 * happens once for the whole list rather than once per contested row.
 */
export const usePeerLockLabels = (): ((lockHolderId: string) => string) => {
  const words = useStudioScopedStrings(SECTIONS);
  const resolveName = useStudioPeerName(useCollabOrganizationId());

  return useCallback(
    (lockHolderId: string) => {
      const name = resolveName(lockHolderId);

      return name === null ? words.collab.locked : words.collab.lockedBy(name);
    },
    [resolveName, words],
  );
};
