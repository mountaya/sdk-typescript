import { useStudioUserId } from "./useStudioUserId.js";

/**
 * useStudioSignedIn reports that somebody is reading rather than nobody.
 *
 * Its own hook rather than `useStudioUserId() !== null` at each call site, because the surfaces
 * that ask are the ones deciding what an ANONYMOUS reader sees (a share view's "open in
 * Mountaya" link, its sign-in prompt), and a comparison against null at each call site is a
 * chance to write `!== undefined` instead. The seam answers `null` for nobody and a
 * mistyped check would read every anonymous viewer as signed in, which fails open.
 */
export const useStudioSignedIn = (): boolean => useStudioUserId() !== null;
