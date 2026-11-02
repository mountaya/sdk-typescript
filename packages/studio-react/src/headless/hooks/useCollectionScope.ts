import { useSyncExternalStore } from "react";

import { collectionCreateScope } from "@mountaya/studio";

import { useStudioOrganizations } from "../providers/organizations.js";
import { useStudioUrl } from "./useStudioUrl.js";

/**
 * useCollectionScope reads the active collection scope from the URL: the organization whose
 * folders the sidenav tree is showing, or undefined for the personal scope. The personal view
 * is the ABSENCE of the key, matching how the listing endpoints spell it. The scope lives in
 * the URL rather than in component state so it survives a reload and a link carries it.
 *
 * The tree that reads it and the surfaces that write into that tree share this one read, so a
 * collection created from the sidenav is created in the scope the reader is looking at rather
 * than silently in a different one.
 *
 * @returns The organization id of the scope, or undefined for the personal scope.
 */
export const useCollectionScope = (): string | undefined => {
  const { isPersonalScope } = useStudioOrganizations();

  // Read off the studio's own URL seam rather than a router: the scope is one of the values
  // the seam mirrors, and the subscription is narrowed by whichever binding a host supplies.
  // A host with no router answers an empty slice, which folds to the personal scope: the same
  // answer a URL that names no organization gives.
  const url = useStudioUrl();
  const mirrored = useSyncExternalStore(url.subscribe, url.read, url.read);

  // The root organization's own id folds down to the absent key, by the studio's rule for the
  // personal scope. The root organization is the personal scope, and the listing endpoints
  // answer it 404 under its own id, so a URL naming it is a personal URL spelled the long way,
  // reachable by hand editing or an old bookmark. Folding it here, at the single read, keeps
  // every consumer (the tree's fetch, the scope glyph, the switcher's value, the create gate)
  // answering one question, where each would otherwise guess at the second spelling.
  return collectionCreateScope(mirrored.organization_id, isPersonalScope);
};
