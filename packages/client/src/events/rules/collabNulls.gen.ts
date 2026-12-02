// GENERATED FILE. DO NOT EDIT.
//
// The members a collaboration frame reads null where it leaves them out, by the frame's `type`,
// generated from the mountaya/schemas contract (sdk/model.json, `rest`) by
// scripts/generate/generate-null-masks.mjs. The same masks stand in core/rules/nullMasks.gen.ts, and are
// printed apart so that `@mountaya/client/events` carries them alone.
//
// Edit the contract in mountaya/schemas, not this file.

/** The members of `CollabCursorEvent` that read null where a value leaves them out. */
export const collabCursorEventNulls = { position: true } as const;

/** The members of `CollabSelectionEvent` that read null where a value leaves them out. */
export const collabSelectionEventNulls = { selection: true } as const;

/** The members of `CollabStreamEvent` that read null where a value leaves them out. */
export const collabStreamEventNulls = ["type", { cursor: collabCursorEventNulls, selection: collabSelectionEventNulls }] as const;
