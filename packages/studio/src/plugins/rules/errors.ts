import { MountayaElementsError } from "@mountaya/elements/errors";

import type { StudioPluginDefect } from "./validation.js";

/**
 * STUDIO_PLUGIN_ERROR_NAME is the class's `name` as a string LITERAL.
 *
 * Read off the class identifier it would produce the same string right up until a consumer
 * minifies: a class name is an identifier, every production bundler renames identifiers, and the
 * `error.name === "StudioPluginError"` check that passed in development then meets `name: "a"`.
 * A literal is data and survives: the same treatment `RevisionConflictError` and
 * `SegmentDeleteNotEdgeError` get one directory over in `data/rules/restErrors.ts`.
 */
const STUDIO_PLUGIN_ERROR_NAME = "StudioPluginError";

/**
 * StudioPluginError is what a refused install throws, carrying every defect that refused it.
 *
 * Every defect rather than the first, which is why the list is on the error rather than folded
 * into the message: a plugin with three malformed contribution ids should report three, once,
 * rather than teaching its author one fix per reinstall. The `message` is a readable join of the
 * codes for a log line; `defects` is the part a host's own surface renders.
 *
 * It extends the ELEMENTS' error family rather than starting a studio family of its own, which
 * is the rule `boundary.test.ts` holds this package to: a consumer narrows on ONE family across
 * the whole stack, and a second hierarchy would mean two.
 */
export class StudioPluginError extends MountayaElementsError {
  override readonly name: string = STUDIO_PLUGIN_ERROR_NAME;

  readonly defects: readonly StudioPluginDefect[];

  constructor(defects: readonly StudioPluginDefect[], options?: ErrorOptions) {
    super(
      `plugin install refused: ${defects.map((defect) => `${defect.pluginId} ${defect.code}${defect.subject === undefined ? "" : ` (${defect.subject})`}`).join(", ")}`,
      options,
    );
    this.defects = defects;
  }
}

/**
 * isStudioPluginError recognises a refused install STRUCTURALLY, with no `instanceof`.
 *
 * The reason generalizes past this package and is written out in `data/rules/restErrors.ts`:
 * `instanceof` asks whether a value came from one constructor IDENTITY, which is a stronger
 * question than any caller here is asking. A second copy of this module in a consumer's graph, a
 * structured clone across a worker boundary, a bundler that duplicated the chunk: each breaks
 * the check while leaving the value perfectly intact, and none of them fails loudly.
 *
 * It checks the DEFECT LIST as well as the name, because the name alone is a predicate anything
 * can satisfy, and everything downstream of this narrowing reads `.defects` as a non-optional
 * array. A structured clone carries the list; `{ name: "StudioPluginError" }` does not, and is
 * exactly the shape that would otherwise pass here and throw at the first `.map`.
 */
export const isStudioPluginError = (error: unknown): error is StudioPluginError =>
  typeof error === "object" &&
  error !== null &&
  (error as { name?: unknown }).name === STUDIO_PLUGIN_ERROR_NAME &&
  Array.isArray((error as { defects?: unknown }).defects);
