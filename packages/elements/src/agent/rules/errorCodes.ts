import type { AgentToolErrorCode } from "@mountaya/client";

/**
 * The one place the bus's failure vocabulary meets the wire's.
 *
 * Everything else a run says over the wire is generated: the event kinds, the input shapes,
 * the create params. This is the translation between two vocabularies that are
 * deliberately different sizes, which no generator can derive: the bus classifies failures
 * a human surface can act on, and the wire carries the subset a MODEL can.
 */

/**
 * agentToolErrorCodes is every machine-readable failure code the wire carries, keyed off
 * the generated type so it cannot drift from the contract in either direction: a code the
 * contract gains leaves a missing key and one it drops leaves an excess key, and `tsc` fails
 * on both.
 *
 * It is the wire twin of the bus's own `toolErrorCodeSchema`: a run copies the code onto the
 * model's tool result, so the model branches on the KIND of failure rather than parsing a
 * human sentence.
 */
const agentToolErrorCodes: Readonly<Record<AgentToolErrorCode, AgentToolErrorCode>> = {
  canceled: "canceled",
  "capability-denied": "capability-denied",
  "collab-locked": "collab-locked",
  "confirmation-denied": "confirmation-denied",
  "confirmation-timeout": "confirmation-timeout",
  conflict: "conflict",
  "draft-open": "draft-open",
  "edit-in-progress": "edit-in-progress",
  forbidden: "forbidden",
  internal: "internal",
  "invalid-input": "invalid-input",
  "limit-reached": "limit-reached",
  "not-found": "not-found",
  "rate-limited": "rate-limited",
  timeout: "timeout",
  unavailable: "unavailable",
  "unknown-tool": "unknown-tool",
  "upgrade-required": "upgrade-required",
};

/**
 * isWireErrorCode answers whether a code is one the wire carries: an own key of
 * {@link agentToolErrorCodes}. A name every object inherits (`constructor`, `toString`) is no
 * key of the table, so it is a code the wire does not know.
 */
const isWireErrorCode = (code: string): code is AgentToolErrorCode =>
  Object.hasOwn(agentToolErrorCodes, code);

/**
 * toWireErrorCode narrows a bus failure code to the vocabulary the wire carries.
 *
 * The bus's own set is the wider of the two by design. Some of its codes describe a POINTER
 * gesture that missed (a split point clicked off the line), and the tools that raise them are
 * hidden from the model. Others describe the STUDIO rather than the request: no map mounted, no
 * data seam, nothing open. Neither kind is something a model can act on, and neither is
 * something this package can enumerate: the bus's vocabulary belongs to `@mountaya/studio`, one
 * level up, and a table of its members here would be the dependency the split exists to refuse.
 *
 * So a code the wire does not know is reported as `internal`, which is what the contract says
 * `internal` is for: "failed for a reason with no more specific code". It is deliberately not
 * `invalid-input`: that one claims the ARGUMENTS were wrong, so a model reading it corrects
 * arguments that were already correct and retries into the same wall.
 *
 * Undefined stays undefined: an unclassified failure carries no code either way.
 *
 * @param code The bus's failure code, or undefined for an unclassified failure.
 * @returns The code when the wire carries it, `internal` for any other code, and undefined for
 * none.
 */
export const toWireErrorCode = (code: string | undefined): AgentToolErrorCode | undefined => {
  if (code === undefined) {
    return undefined;
  }

  return isWireErrorCode(code) ? agentToolErrorCodes[code] : "internal";
};
