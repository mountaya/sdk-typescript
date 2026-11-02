import { isRevisionConflict, isSegmentDeleteNotEdge } from "../../data/rules/restErrors.js";
import {
  codeForThrown as classify,
  failureFromThrown as classifyFailure,
  memberOf,
  type ThrownRecognizer,
} from "./errors.js";
import type { ToolErrorCode, ToolResult } from "./types.js";

/**
 * NOT_FOUND_ERROR_NAME is the `name` a `MountayaElementsNotFoundError` states: a name or an id
 * resolved against what the map or a local session holds, where nothing answers.
 */
const NOT_FOUND_ERROR_NAME = "MountayaElementsNotFoundError";

/**
 * FORBIDDEN_ERROR_NAME is the `name` a `MountayaElementsForbiddenError` states: what the host's
 * own answer refuses the local user before the API is asked, a collaboration lock while the
 * host says the user holds no write role.
 */
const FORBIDDEN_ERROR_NAME = "MountayaElementsForbiddenError";

/**
 * PERSISTENCE_REFUSED_ERROR_NAME is the `name` a `StudioPersistenceRefusedError` states: a verb
 * the local persistence seam cannot answer, since only the API can (publishing, sharing, a
 * merge).
 */
const PERSISTENCE_REFUSED_ERROR_NAME = "StudioPersistenceRefusedError";

/**
 * The throws these handlers recognise themselves, and the reason the list is not the whole one.
 *
 * `./errors.ts` reads an API envelope structurally and maps its HTTP status, which is the same
 * for every consumer. What it deliberately does not do is recognise a DOMAIN error, because
 * only whoever defines one knows what it means. Two of those are the studio's own and travel
 * with these handlers:
 *
 * - a lost-revision conflict is a write that raced another and lost;
 * - a not-an-edge segment delete is a server-side input rejection.
 *
 * Both are read STRUCTURALLY off the envelope rather than through an `instanceof`, so a host
 * whose `@mountaya/client` resolves to a second copy still gets them classified. An
 * `instanceof` across two copies is silently false, which would degrade a conflict to
 * "internal" and lose the reload-and-retry the surface offers for it.
 *
 * The rest are thrown where no API answers, by the map, by the local persistence seam
 * (`localStudioPersistence`) and by the collaboration session, and each is read by the `name`
 * its class states as a literal, for the reason above:
 *
 * - a `MountayaElementsNotFoundError` is an id nothing holds, and answers `not-found`;
 * - a `StudioPersistenceRefusedError` is a verb only the API answers, and answers `no-api`,
 *   the code of a studio with no data seam behind the verb;
 * - a `MountayaElementsForbiddenError` is a lock the host's own answer refuses a member who
 *   only watches, and answers `forbidden`, the code of the API's 403 for the same lock, so a
 *   viewer's refused edit reads alike whichever side refused it.
 *
 * Left unrecognized, each reaches a reader as `internal`, which says the studio broke where the
 * request named something gone, asked a local session for what it does not do, or asked for
 * what the reader's role does not allow.
 *
 * A refusal the API itself names is not on this list: a ceiling reached (an entry coded
 * `LIMIT_REACHED`, or a 429 naming a wait longer than a minute) and a held lock are read by the
 * classifier in `./errors.ts`, for every host and every bus alike.
 *
 * **A host's recognizers are a superset of this list, and that asymmetry is deliberate.** A host
 * throws domain errors of its own, which only it can classify, and registers recognizers for them
 * on the bus, where they are asked before these and before the status table.
 *
 * The consequence is worth stating plainly rather than leaving to be discovered: a handler that
 * CONVERTS a throw here classifies without the host's arms, so a host's own error reaching a
 * handler that branches on the code reads as whatever its status says. A handler that THROWS
 * keeps them, because the bus's dispatch boundary classifies with the host's full list. That is
 * why converting is reserved for the handlers that branch on the code, and why every other one
 * re-throws once its rollback is done.
 */
export const STUDIO_HANDLER_RECOGNIZERS: readonly ThrownRecognizer[] = [
  (error) => (isRevisionConflict(error) ? "conflict" : undefined),
  // The chain's shape forbids the delete: a state of the itinerary, read again, as a 409 is.
  (error) => (isSegmentDeleteNotEdge(error) ? "conflict" : undefined),
  (error) => (memberOf(error, "name") === NOT_FOUND_ERROR_NAME ? "not-found" : undefined),
  (error) => (memberOf(error, "name") === PERSISTENCE_REFUSED_ERROR_NAME ? "no-api" : undefined),
  (error) => (memberOf(error, "name") === FORBIDDEN_ERROR_NAME ? "forbidden" : undefined),
];

/**
 * codeForThrown classifies a thrown value into the machine-readable {@link ToolErrorCode} a
 * handler branches on, with {@link STUDIO_HANDLER_RECOGNIZERS} applied first.
 *
 * For a handler that BRANCHES on the classification: one that puts a timeout on the import
 * status line, or a message on the suggestion panel. A handler that only wants to turn a throw
 * into a failure should throw instead: the bus's dispatch boundary classifies and returns
 * exactly that shape already, with the host's own recognizers included.
 */
export const codeForThrown = (error: unknown): ToolErrorCode | undefined =>
  classify(error, STUDIO_HANDLER_RECOGNIZERS);

/**
 * failureFromThrown builds the structured failure a branching handler returns for a thrown
 * value, with {@link STUDIO_HANDLER_RECOGNIZERS} applied. See {@link codeForThrown} for when
 * converting here is the right call and when throwing is.
 */
export const failureFromThrown = (error: unknown): Extract<ToolResult, { ok: false }> =>
  classifyFailure(error, STUDIO_HANDLER_RECOGNIZERS);
