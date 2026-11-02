import { isConfirmationWithheld } from "../../bus/rules/confirmation.js";
import type { ToolResult } from "../../bus/rules/types.js";
import { MAP_ALERT_MESSAGE_MAX } from "../../chrome/rules/mapAlert.js";
import type { StudioStrings } from "./en.js";
import { codeSentence, keyedWriteOf, refusedForCreate, sentenceOf } from "./formError.js";

/**
 * failureAlertFor turns a refused dispatch into the alert to raise for it, or `null` for the
 * cases that are not failures at all.
 *
 * The answer is what `studio.alert.show` takes: an `info` or `error` level and a message of at
 * most 280 characters ({@link MAP_ALERT_MESSAGE_MAX}). A rule rather than a binding's own logic,
 * because every surface that reports a refused dispatch asks the same question; a binding decides
 * only where the alert goes, and a surface reading this can see the whole decision at once.
 *
 * The line is clamped to that limit, because it ends with the SERVER's own sentence, which
 * carries no client-side length bound: a long refusal would otherwise fail the alert tool's own
 * boundary parse and show the reader nothing at all. Clamping keeps the worst case a truncated
 * sentence rather than a silent one.
 *
 * `action` is the already-localized sentence for what the user just tried ("This segment could
 * not be saved."), resolved by the caller rather than named as a key here. A key would have to
 * be a key of SOMETHING (one i18n namespace, one string table), and the callers do not share
 * one: a map surface reads the published `ElementsStrings`, the studio's own surfaces read its
 * copy bundle. A resolved string is the one shape both can supply.
 *
 * The reason is resolved most specific first:
 *
 *  1. `result.detail`, the server's own already-localized sentence lifted off the REST envelope.
 *     It names the actual refusal ("The split point is too close to the start or the end of the
 *     segment"), which no per-code copy can reproduce, so it wins when present and not blank;
 *  2. `failure[code]` for the classified failure code: the category, when the server gave no
 *     prose;
 *  3. `failure.generic`, when the failure carries no code, or a code the copy holds no sentence
 *     for (a host's own tool may answer one).
 *
 * These outcomes are handled apart from that chain, because none of them is something that went
 * wrong:
 *
 *  - a successful result answers `null`, so a caller can hand this every result rather than
 *    branching first;
 *  - a withheld confirmation answers `null` too, for the reason {@link isConfirmationWithheld}
 *    gives;
 *  - `edit-in-progress` is the one-edit-at-a-time gate refusing a second session. It answers at
 *    `info` with the shared "finish or cancel your current edit first" copy, so the block reads as
 *    a rule of the editor rather than a fault, and it drops the action prefix: the rule is the
 *    whole message, and naming what it refused would read as a fault report for something the
 *    editor is simply not doing yet.
 *  - a refusal met while a create's request is out ({@link refusedForCreate}: the one-edit
 *    refusal of a create, or the `conflict` of a staged draft's held session) answers at `info`
 *    with `failure.createInProgress`, since nothing is for the reader to finish, cancel or reload.
 *  - a refusal that answers the write's `Idempotency-Key` ({@link keyedWriteOf}) answers at
 *    `info` with `failure.writeRunning` for a write still being made and `failure.writeMade` for
 *    one the API made: the write is being saved, or was, so nothing is to be asked for again.
 *
 * It classifies on the structured `code` rather than on the message text, which is what lets the
 * reason chain and the carve-outs read the same vocabulary the bus stamps; the one `error` it
 * reads is that of a refusal met while a create is out ({@link refusedForCreate}), and the tag
 * the bus opens a keyed write's refusal with ({@link keyedWriteOf}). The copy for
 * that vocabulary is keyed by the code itself, and a code it holds no sentence for reads as
 * `failure.generic`.
 *
 * @example
 * ```ts
 * declare const itineraryId: string;
 * declare const segmentId: string;
 *
 * const result = await bus.dispatch(ctx, "studio.itinerary.segment.remove", {
 *   itineraryId,
 *   segmentId,
 * });
 * const alert = failureAlertFor(
 *   result,
 *   "This segment could not be deleted.",
 *   studioStrings.en.failure,
 * );
 * if (alert !== null) {
 *   void bus.dispatch(ctx, "studio.alert.show", alert);
 * }
 * ```
 */
export const failureAlertFor = (
  result: ToolResult,
  action: string,
  failure: StudioStrings["failure"],
): { level: "error" | "info"; message: string } | null => {
  if (result.ok || isConfirmationWithheld(result)) {
    return null;
  }

  if (refusedForCreate(result)) {
    return { level: "info", message: failure.createInProgress };
  }

  const keyed = keyedWriteOf(result);
  if (keyed !== undefined) {
    return {
      level: "info",
      message: keyed === "running" ? failure.writeRunning : failure.writeMade,
    };
  }

  if (result.code === "edit-in-progress") {
    return { level: "info", message: failure["edit-in-progress"] };
  }

  // A blank detail is treated as absent: the envelope was present but said nothing, and a
  // trailing blank would read as a truncated sentence.
  const reason =
    sentenceOf(result.detail) ??
    (result.code === undefined ? undefined : codeSentence(failure, result.code)) ??
    failure.generic;

  return { level: "error", message: `${action} ${reason}`.slice(0, MAP_ALERT_MESSAGE_MAX) };
};
