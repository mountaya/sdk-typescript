import type { ToolErrorCode, ToolFailure, ToolResult } from "../../bus/rules/types.js";
import { isPublishableScope } from "../../viewer/rules/scope.js";

/**
 * ShareLinkScope says whether a resource can hold a share link at all. A share link belongs to
 * an organization, so the answer is who owns the resource:
 *
 * - `"organization"`: an organization owns it, so its link is read, created, reset and disabled.
 * - `"personal"`: no organization owns it. The API creates and resets nothing for it, so no
 *   surface reads or creates one, and Disable stays, because a link the resource still stores
 *   stays until its owner clears it.
 * - `"pending"`: the record that answers is still loading. Nothing is read until it does, so a
 *   personal resource is never asked about a link it cannot hold.
 */
export type ShareLinkScope = "organization" | "pending" | "personal";

/** ShareLinkScopeInput is what {@link shareLinkScope} decides from. */
export interface ShareLinkScopeInput {
  /**
   * Whether the read of the record failed. Read only while `record` is undefined: a record that
   * loaded answers whatever an earlier read did.
   */
  readonly failed: boolean;
  /**
   * The host's predicate for the reader's own scope, `StudioScopeSeam.isPersonalScope`: personal
   * scope has more than one spelling, and the host that knows its own is the one that answers.
   */
  readonly isPersonalScope: (organizationId: string | null | undefined) => boolean;
  /**
   * The record that names the resource's owner, or undefined while it has not loaded. Only its
   * `organization_id` is read, which an itinerary and a collection both carry, so a caller hands
   * over the record it holds.
   */
  readonly record: { readonly organization_id?: string | null | undefined } | undefined;
}

/**
 * shareLinkScope decides whether a resource can hold a share link, from the record that names
 * its owner. It is the one answer every surface that manages a link reads, for an itinerary and
 * for a collection alike:
 *
 * - `"pending"` while the record has not loaded, so nothing is read before the owner is known.
 * - `"organization"` when the read of the record failed. The owner is unknown for good, and an
 *   unknown owner leaves the question to the API, which refuses a link no organization owns.
 * - `"organization"` for a record an organization owns, by `isPublishableScope`.
 * - `"personal"` for every other record: one no organization owns, one the host's predicate
 *   reads as the reader's own, and one whose owner is still the empty string.
 *
 * @example
 * ```ts
 * declare const collection: { organization_id: string | null } | undefined;
 * declare const isError: boolean;
 * declare const isPersonalScope: (organizationId: string | null | undefined) => boolean;
 *
 * const scope = shareLinkScope({ failed: isError, isPersonalScope, record: collection });
 * ```
 */
export const shareLinkScope = (input: ShareLinkScopeInput): ShareLinkScope => {
  const { failed, isPersonalScope, record } = input;

  if (record === undefined) {
    return failed ? "organization" : "pending";
  }

  return isPublishableScope(record.organization_id, isPersonalScope) ? "organization" : "personal";
};

/**
 * terminalShareLinkCodes are the classified refusals a second read or a second mint meets again:
 * the caller may not manage the link at all (a viewer outside the owning organization, or a
 * capability the surface was never granted), the resource is gone, or the viewer's agreement does
 * not include what the request needs.
 *
 * Unpublished, because {@link isRetryableShareLinkFailure} is the rule: a surface asks whether a
 * retry is worth offering, never which codes decide it.
 */
const terminalShareLinkCodes: ReadonlySet<ToolErrorCode> = new Set<ToolErrorCode>([
  "capability-denied",
  "forbidden",
  "limit-reached",
  "not-found",
  "upgrade-required",
]);

/**
 * isRetryableShareLinkFailure reports whether asking again could turn a refused read of a share
 * link into an answer, or a refused mint into a link.
 *
 * A refusal the caller would meet again is an answer: no permission to manage the link, a
 * capability the surface lacks, a resource that is gone, an agreement that does not include it.
 * A retry there sends the identical request and is refused identically, so a surface withholds
 * it and lets the reason stand alone.
 * Everything else is an interruption a second attempt can clear and keeps the retry: a timeout,
 * a rate limit, a transport error, and a failure that carries no code at all.
 *
 * @param failure The refusal the read or the mint answered.
 */
export const isRetryableShareLinkFailure = (failure: ToolFailure): boolean =>
  failure.code === undefined || !terminalShareLinkCodes.has(failure.code);

/** What {@link tokenlessAnswerRefusal} says for each verb whose answer holds no token. */
const tokenlessAnswers: Readonly<Record<"mint" | "read" | "rotate", string>> = {
  mint: "mint share link: the answer holds no share token, so there is no link to show. Mint again.",
  read: "read share link: the answer holds no share token, so there is no link to show. Read it again.",
  rotate:
    "rotate share link: the answer holds no share token. The link it retired may no longer open: read it again to see the link that stands.",
};

/**
 * tokenlessAnswerRefusal is the refusal of a read, a mint or a reset whose answer holds no share
 * token: never an `ok` a surface would build a dead link from.
 *
 * Stated once, for the places such an answer stops. The handlers and `readShareLink` answer it
 * for a link their persistence seam handed over with no token: the REST fetchers refuse an empty
 * token themselves, and a host's own seam is held by its type alone, where `""` is a string. A
 * `ShareLinkEngine` answers it for a reset whose `ok` answer holds none, since the dispatch a
 * host hands it is held by its type alone as well. `internal`, because nothing in the request is
 * at fault, and it keeps the retry a surface offers (`isRetryableShareLinkFailure`).
 */
export const tokenlessAnswerRefusal = (verb: "mint" | "read" | "rotate"): ToolFailure => ({
  code: "internal",
  error: tokenlessAnswers[verb],
  ok: false,
});

/**
 * isShareLinkDisableSettled reports whether a disable left the resource with no active share
 * link, which is what its reader asked for.
 *
 * A disable that ran settles it. So does `not-found` on a `"personal"` resource: its Disable is
 * offered without knowing a link exists, so that answer is the API saying none was active. A
 * surface reports it as done, with words of its own, because the code's shared copy says the
 * resource itself is gone.
 *
 * On any other scope `not-found` stays a failure: the link was minted in the same surface, so a
 * link that is missing went away under it. Every other refusal is a failure in every scope.
 *
 * @param result What `studio.shareLink.disable` answered.
 * @param scope The scope of the resource the disable was sent for.
 */
export const isShareLinkDisableSettled = (result: ToolResult, scope: ShareLinkScope): boolean =>
  result.ok || (scope === "personal" && result.code === "not-found");

/**
 * ShareLinkActionAvailability is what one management action of a share link is worth offering:
 *
 * - `"ready"`: live. The viewer may run it and there is something for it to act on.
 * - `"waiting"`: shown and disabled with no reason given, because the record that answers is
 *   loading or there is no link (none read yet, or none set), or, in a `ShareLinkEngine`'s
 *   snapshot, because an action of the link is in flight. "Not yet" is no refusal.
 * - `"denied"`: shown and disabled, with the rule as its reason. The viewer does not hold the
 *   edit grant the link's every verb needs.
 * - `"unavailable"`: not offered at all, because the resource cannot hold what the action makes.
 */
export type ShareLinkActionAvailability = "denied" | "ready" | "unavailable" | "waiting";

/** ShareLinkActions is the availability of each management action of a share link. */
export interface ShareLinkActions {
  /** Disable, which revokes the link. Offered in every scope, so never `"unavailable"`. */
  readonly disable: Exclude<ShareLinkActionAvailability, "unavailable">;
  /** Reset, which retires the link's token and issues another. */
  readonly rotate: ShareLinkActionAvailability;
}

/** ShareLinkActionsInput is what {@link shareLinkActions} decides from. */
export interface ShareLinkActionsInput {
  /**
   * Whether the viewer holds the edit grant on the resource, which reading, creating, resetting
   * and disabling its link all need: a write role in the organization that owns it, or, for a
   * personal resource, its authorship. Read once `scope` is no longer `"pending"`: a caller
   * answers false while the record that answers is loading, and the scope says it is.
   */
  readonly canManage: boolean;
  /** Whether the resource can hold a link at all. */
  readonly scope: ShareLinkScope;
  /** The link's token, or null while there is none, or none has been read. */
  readonly token: string | null;
}

/**
 * shareLinkActions decides what Reset and Disable are worth offering for a share link.
 *
 * Both are always answered, so a surface draws the same action row from its first frame and
 * moves nothing when the read of the link and the capability land:
 *
 * - On an organization's resource both are `"denied"` to a viewer without the edit grant, who is
 *   sent no read and so never holds a link, and otherwise wait for a link and then are
 *   `"ready"`. A resource with no link set leaves both waiting until the reader creates one.
 * - While the scope is `"pending"` both wait for a link and then follow `canManage`. With no link
 *   the refusal is withheld: `canManage` is false for everyone while its record loads, and
 *   stating the rule then would state a rule that may not apply.
 * - On a `"personal"` resource Reset is `"unavailable"`, because a reset issues a fresh link and
 *   the API refuses one. Disable follows `canManage` alone: there is no token to wait on, and a
 *   scope reads personal only once the record that answers the capability has loaded, so a
 *   refusal there is an answer.
 *
 * A proactive gate: it decides what a surface offers, and the tool bus and the API refuse a
 * verb the viewer's role does not cover either way.
 */
export const shareLinkActions = (input: ShareLinkActionsInput): ShareLinkActions => {
  const { canManage, scope, token } = input;

  if (scope === "personal") {
    return { disable: canManage ? "ready" : "denied", rotate: "unavailable" };
  }

  if (scope === "organization" && !canManage) {
    return { disable: "denied", rotate: "denied" };
  }

  if (token === null) {
    return { disable: "waiting", rotate: "waiting" };
  }

  const availability = canManage ? "ready" : "denied";

  return { disable: availability, rotate: availability };
};
