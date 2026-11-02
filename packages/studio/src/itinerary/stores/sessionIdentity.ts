/** The identities minted so far, across every store this module serves. */
let minted = 0;

/**
 * mintSessionIdentity answers a number no earlier call answered.
 *
 * The import shell and the suggest shell name with it the session an open seeds (`sessionId`)
 * and the working copy a staged draft starts (`draftId`). A draft's segment and
 * waypoint ids are positions, and every edit replaces the draft object, so neither the ids nor
 * the object tell a draft from the one a second import, a preview read again or another
 * candidate puts in its place. The identity does: two readings that carry the same one are one
 * session, or one working copy, whatever was edited between them.
 *
 * One count serves the import shell, the suggest shell and every store, so an import's working
 * copy and a suggestion's never carry the same number. Only equality means anything: the value
 * is no order and no count of what a store holds.
 */
export const mintSessionIdentity = (): number => {
  minted += 1;

  return minted;
};

/**
 * editedDraftIdentity answers the `draftId` a session carries once `draft` is written over
 * what it holds as an edit: null with no draft, the standing identity when one draft replaces
 * another, and a new one when a draft lands where none stood.
 *
 * The third case keeps the invariant every reader relies on: a session that holds a draft
 * names a working copy.
 */
export const editedDraftIdentity = (
  session: { draft: object | null; draftId: number | null },
  draft: object | null,
): number | null => {
  if (draft === null) {
    return null;
  }

  return session.draft !== null && session.draftId !== null
    ? session.draftId
    : mintSessionIdentity();
};
