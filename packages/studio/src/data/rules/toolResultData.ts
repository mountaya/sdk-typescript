import * as z from "zod";

import type { ToolResult } from "../../bus/rules/types.js";
import { issuedShareTokenSchema } from "../../share/contracts/shareLink.js";

/**
 * The readers of a bare dispatch result's data.
 *
 * A bare `ToolResult` holds its `data` as `unknown`: it is what `dispatchUnsafe` answers, and
 * what a dispatch slot that names no outputs answers. A dispatch by name on a bus that names its
 * outputs answers the verb's own data, and a caller holding that answer reads the member with no
 * reader. For a caller holding the bare result, the alternative to a reader here is an unchecked
 * cast at every call site, which ASSERTS rather than checks: a tool that stopped returning a
 * field would read as `undefined` at runtime with nothing failing, and the surface would render
 * an empty id or a link with no credential in it.
 *
 * Each reader parses one slice, once, and answers a plain value or the empty case. A refusal
 * answers the empty case too: a failed dispatch carries no data by definition, so the caller
 * gets one branch instead of two.
 */
/**
 * failedCollectionIdsSchema reads the `failedCollectionIds` a create tool reports
 * in its result data: the ids of collections the best-effort attach could not add
 * the new entity to. A bare `ToolResult` types its data `unknown`, so a caller holding
 * one parses this slice at the boundary rather than casting. A result with no such
 * field yields an empty list.
 */
const failedCollectionIdsSchema = z.object({
  failedCollectionIds: z.array(z.string()).optional(),
});

/**
 * failedCollectionIdsOf extracts the failed-collection-attach ids from a tool
 * result, returning [] when the result is a failure or carries no such data. The
 * itinerary and zone create flows both attach chosen collections best-effort after
 * the entity lands and report the ids that failed in `data.failedCollectionIds`;
 * the panels read this to raise a non-blocking warning (the entity still saved).
 * It is the one reader the create panels share, so neither casts the `unknown`
 * data of a bare result.
 */
export const failedCollectionIdsOf = (result: ToolResult): string[] => {
  if (!result.ok) {
    return [];
  }

  const parsed = failedCollectionIdsSchema.safeParse(result.data);

  return parsed.success ? (parsed.data.failedCollectionIds ?? []) : [];
};

/**
 * mintedShareTokenSchema is the slice of a mint or rotate dispatch's result a share dialog
 * needs. Both verbs answer with the token they issued, because the dialog renders the copyable
 * URL from it and holds nothing else that could.
 *
 * The token is the contract's own statement of one ({@link issuedShareTokenSchema}), read here
 * and never restated, so this reader and the two verbs cannot differ on what a token is.
 */
const mintedShareTokenSchema = z.object({ shareToken: issuedShareTokenSchema.shape.shareToken });

/**
 * mintedShareToken reads the issued share token out of a mint or rotate dispatch's result, or
 * null when the dispatch failed or carried no token.
 */
export const mintedShareToken = (result: ToolResult): string | null => {
  if (!result.ok) {
    return null;
  }

  const parsed = mintedShareTokenSchema.safeParse(result.data);

  return parsed.success ? parsed.data.shareToken : null;
};
