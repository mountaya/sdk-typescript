import type { CollabTools } from "@mountaya/elements/collab";

/**
 * The studio's answer to {@link CollabTools}: which of its own tools each received
 * collaboration frame is applied through.
 *
 * They live here rather than as string literals inside `CollabEngine` in
 * `@mountaya/elements/collab`, a module whose whole job is reading a websocket, in the package
 * that names no product and that a Flutter or Swift port reimplements first. Literals there
 * would cost the boundary: a host reconciling the same stream into their own store could
 * satisfy every seam the session declared and still watch it dispatch tools they had never
 * registered, with nothing failing, and a dropped frame is an edit that arrives for everyone
 * except them.
 *
 * So the vocabulary lives here, where the tools do. It is a plain record rather than a derivation
 * off `collabToolContracts`, because the mapping is not mechanical: the session's key says what
 * HAPPENED (`presenceSnapshot`: a roster arrived) and the value says which verb answers it, and
 * only a reader of both can pair them. `toolNames.test.ts` holds every value to being a
 * registered studio tool, so a renamed contract fails there rather than at the first frame.
 */
export const studioCollabTools: CollabTools = {
  changeApply: "studio.collab.change.apply",
  listApply: "studio.collab.list.apply",
  lockClear: "studio.collab.lock.clear",
  lockSet: "studio.collab.lock.set",
  lockSnapshot: "studio.collab.lock.snapshot",
  peerDraftClear: "studio.collab.peerDraft.clear",
  peerDraftSet: "studio.collab.peerDraft.set",
  peerSelectionSet: "studio.collab.peerSelection.set",
  presenceClear: "studio.collab.presence.clear",
  presenceSet: "studio.collab.presence.set",
  presenceSnapshot: "studio.collab.presence.snapshot",
};
