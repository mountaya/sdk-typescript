import type { ToolFailure, ToolResult } from "./types.js";

/**
 * isConfirmationWithheld reports whether a result is a destructive verb's confirmation that was
 * withheld: refused (`confirmation-denied`) or left to expire (`confirmation-timeout`).
 *
 * Neither is a failure of the verb, because the verb never ran. A user who declined the prompt,
 * or let it expire, got exactly what they chose, so a surface that reported it as an error (a
 * toast, an alert, a row's failure line) would be blaming them for their own decision.
 * `confirmation-denied` also answers a context with no `confirm` seam, which asks nobody and runs
 * no destructive verb at all; a surface reads it the same way, since no verb ran there either.
 * Every surface that reports refusals asks this first and says nothing when it answers true,
 * which is why it is one rule rather than a pair of codes each surface lists.
 *
 * The two codes stay apart on the result, because they differ on the one question a surface may
 * still ask: re-asking after an expiry is reasonable, and after a refusal it is not. This is the
 * question on which they agree.
 */
export const isConfirmationWithheld = (
  result: ToolResult,
): result is ToolFailure & { code: "confirmation-denied" | "confirmation-timeout" } =>
  !result.ok && (result.code === "confirmation-denied" || result.code === "confirmation-timeout");
