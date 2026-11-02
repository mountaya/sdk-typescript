import {
  codeForThrown,
  failureFromThrown,
  VERSION_MOVED,
  WRITE_MADE,
  WRITE_STILL_RUNNING,
} from "../../bus/rules/errors.js";
import type { ToolErrorCode, ToolResult } from "../../bus/rules/types.js";
import type { EditorReservation } from "../../edit/stores/editorReservation.js";
import type { StudioStrings } from "./en.js";

/**
 * The alert/field split a studio form shows when an action did not take, resolved from the
 * published copy.
 *
 * It sits beside the copy bundle it reads, and every import in this module resolves inside its
 * own package. Nothing here renders. A refusal maps to a sentence and a field the same way for a
 * React dialog, a Flutter form and a command-line tool, which is what makes this the studio's
 * business rather than a binding's.
 */

/**
 * FormErrorCopy is the `formError` section of the studio's published copy, and the whole of
 * what these mappers read.
 *
 * Narrow rather than the whole bundle, and the copy rather than an i18next `t`: the section
 * already has the shape the resolution needs (a message per code, plus a nested object per
 * resource for the codes whose wording differs by entity), so a lookup reads a property
 * instead of building a dotted key that nothing checks.
 */
export type FormErrorCopy = StudioStrings["formError"];

/**
 * FormErrorResource names the entity a form governs, which selects the
 * resource-specific error copy when a code has a per-resource message (a name
 * `conflict` reads differently for an itinerary than a collection). It is open to
 * the families the studio forms and the dialogs cover; a resource with no
 * specialized copy for a given code falls back to the generic per-code message.
 */
export type FormErrorResource = "collection" | "itinerary" | "organization" | "zone";

/**
 * FormErrorOptions carry the copy section the message resolves through and, where the form governs
 * a resource's name, the resource it is specialized for. Kept a small config object (not React) so
 * the mapper is a pure function a panel, a dialog, or a unit test can call the same way.
 */
export interface FormErrorOptions {
  /** The section the message is read from. */
  copy: FormErrorCopy;
  /**
   * The resource whose own `conflict` sentence a conflict reads: that sentence speaks of the
   * resource's name. Omitted for a refusal about no resource's name (a share link), which reads
   * the shared `conflict` line.
   */
  resource?: FormErrorResource | undefined;
}

/**
 * resolveCodeMessage turns a machine-readable code into the one human line a form
 * shows, resolving copy most specific first: a resource-specific message for the
 * code, then a generic message for the code, then the supplied fallback.
 *
 * The generic tier is guarded rather than indexed blind. A code the bus learns before the
 * copy names it falls through to the caller's fallback rather than rendering the key itself,
 * so a raw key never reaches a reader.
 */
const resolveCodeMessage = (
  code: ToolErrorCode,
  fallback: string,
  { copy, resource }: FormErrorOptions,
): string => {
  // `conflict` is the only code whose wording differs by entity, and the copy says so by
  // shape: each resource carries exactly that one key. Naming it here rather than probing
  // for an arbitrary per-resource code keeps the specialization a fact of the type.
  if (code === "conflict" && resource !== undefined) {
    return copy[resource].conflict;
  }

  return codeSentence(copy, code) ?? fallback;
};

/**
 * codeSentence reads the copy's sentence for a refusal's code, or undefined where the section
 * holds none.
 *
 * The copy names every code of the studio's vocabulary. A code from outside it, which a host's
 * own tool, a JavaScript caller or a wire code the bus learns first may answer, is a member the
 * section does not hold, so the lookup is guarded rather than indexed blind: a reader is never
 * shown the key itself, nor `undefined`.
 */
export const codeSentence = (
  section: Readonly<Record<string, unknown>>,
  code: string,
): string | undefined => {
  const sentence = Object.hasOwn(section, code) ? section[code] : undefined;

  return typeof sentence === "string" ? sentence : undefined;
};

/**
 * CREATE_HOLDS_EDITOR is the `error` of the `edit-in-progress` refusal a verb meets while a
 * create's request holds the editor: the lock's tag and the reservation's kind, as
 * `editInProgressError` of the edit handlers writes it.
 *
 * Restated rather than imported, since a rule of the copy reads no handler. The kind is typed by
 * the reservation, and the suites of both mappers build the refusal through
 * `editInProgressError`, so a change to either half fails there.
 */
const CREATE_HOLDS_EDITOR = `edit-in-progress: ${"create" satisfies EditorReservation["kind"]}`;

/**
 * draftCommitHolds reads the `error` of the `conflict` refusal a verb meets while a staged
 * draft's create holds its session, as `holdDuringDraftCommit` of the itinerary rules writes it:
 * the verb's own words, then the draft that is being saved.
 *
 * Restated rather than imported, as {@link CREATE_HOLDS_EDITOR} is, and the suites of both
 * mappers build the refusal through `holdDuringDraftCommit`, so a change to either half fails
 * there.
 */
const draftCommitHolds = /: the [a-z-]+ draft is being saved; /;

/**
 * refusedForCreate reports whether a result is a refusal met while a create's request is out:
 * the one-edit refusal of a create that holds the editor, or the `conflict` of a staged draft's
 * session held while its create is out. Nothing is for the reader to finish, cancel or reload
 * then, so the copy says the itinerary is being created.
 */
export const refusedForCreate = (result: ToolResult): boolean =>
  !result.ok &&
  ((result.code === "edit-in-progress" && result.error === CREATE_HOLDS_EDITOR) ||
    (result.code === "conflict" && draftCommitHolds.test(result.error)));

/**
 * KeyedWrite names which of the two refusals answering a write's `Idempotency-Key` a result is:
 * a write whose first request is still running, or one the API made and cannot answer again.
 */
type KeyedWrite = "running" | "made";

/**
 * keyedWriteOf reads whether a result is a refusal that answers the write's `Idempotency-Key`
 * rather than the write, and which: a `conflict` whose `error` the bus opened with the
 * write-still-running or the write-made tag. Neither is a name another resource carries nor a
 * change to reload over: the write is being saved, or was, and asking for it again under a new
 * key would make it twice.
 *
 * @returns Which of the two the result is, or undefined for any other result.
 */
export const keyedWriteOf = (result: ToolResult): KeyedWrite | undefined => {
  if (result.ok || result.code !== "conflict") {
    return undefined;
  }

  if (result.error.startsWith(`${WRITE_STILL_RUNNING}: `)) {
    return "running";
  }

  return result.error.startsWith(`${WRITE_MADE}: `) ? "made" : undefined;
};

/**
 * versionMoved reports whether a result is the refusal of a write made conditional on a version
 * the resource has since moved past: a `conflict` whose `error` the bus opened with the
 * version-moved tag. Somebody changed the resource since the reader opened it, so no field of the
 * form is wrong, and no other name would get past it.
 */
export const versionMoved = (result: ToolResult): boolean =>
  !result.ok && result.code === "conflict" && result.error.startsWith(`${VERSION_MOVED}: `);

/**
 * sentenceOf reads the sentence a server wrote for a refusal: the text without the space around
 * it, or undefined for a value that is no string, an empty one or a blank one.
 *
 * Both mappers read through it, so a blank sentence is none whichever way the refusal arrived: a
 * blank line shown as a refusal's reason is a form that refused and would not say why.
 */
export const sentenceOf = (value: unknown): string | undefined => {
  if (typeof value !== "string") {
    return undefined;
  }

  const sentence = value.trim();

  return sentence === "" ? undefined : sentence;
};

/**
 * mapToolError turns a failed `ToolResult` into the one sentence a form shows above its footer.
 *
 * It reads the failure's machine-readable `code` and its `detail`, most specific first:
 *
 *  1. for a refusal met while a create's request is out (the one-edit refusal of a create, or
 *     the `conflict` of a staged draft's held session), `formError.createInProgress`
 *     ({@link refusedForCreate});
 *  2. for a refusal that answers the write's `Idempotency-Key` ({@link keyedWriteOf}),
 *     `formError.writeRunning` for a write still being made and `formError.writeMade` for one
 *     the API made, neither of which asks for the write again;
 *  3. for a write made conditional on a version the resource has moved past ({@link
 *     versionMoved}), the shared `formError.conflict` line: the resource changed since the reader
 *     opened it, and no name of theirs is taken;
 *  4. for any other `conflict`, the resource's own conflict copy, which names what the reader
 *     can correct (a taken name), whatever the server said of it; with no `resource`, the
 *     shared `formError.conflict` line;
 *  5. the server's `detail`, its already-localized sentence for this refusal, which names the
 *     actual problem where a per-code line can only name the category;
 *  6. the copy's sentence for the code, the same across every resource;
 *  7. the last-resort line, `formError.generic`.
 *
 * {@link mapRestError} reads a thrown REST error by the same chain, the create hold aside (no
 * request answers it), with the code the tool bus classifies that error by. So a refusal reads as
 * one sentence whether a panel met it through a tool or a dialog through a request. A `detail`
 * that is empty or blank is read as absent, there as here: a blank line is a form that refused and
 * would not say why. The sentence is answered without the space around it.
 *
 * It never shows the result's own `error`, and reads it only to recognise a refusal met while a
 * create is out ({@link refusedForCreate}) and the tags the bus opens a keyed write's refusal
 * ({@link keyedWriteOf}) and a moved version's ({@link versionMoved}) with. That string is narration written for a model and an
 * event log, in the one language this package has, so showing it to a reader is showing a French
 * reader an English sentence in a voice written for something that is not a person.
 *
 * @param result The tool's result. A successful one answers the empty string, so a caller
 * renders its alert only for a sentence that is not empty.
 * @param options The `formError` copy, and the resource whose name the form governs where it
 * governs one.
 * @returns The sentence, or the empty string for a result that is no failure.
 */
export const mapToolError = (result: ToolResult, options: FormErrorOptions): string => {
  if (result.ok) {
    return "";
  }

  if (refusedForCreate(result)) {
    return options.copy.createInProgress;
  }

  const keyed = keyedWriteOf(result);
  if (keyed !== undefined) {
    return keyed === "running" ? options.copy.writeRunning : options.copy.writeMade;
  }

  if (versionMoved(result)) {
    return options.copy.conflict;
  }

  if (result.code === "conflict") {
    return resolveCodeMessage("conflict", options.copy.generic, options);
  }

  const detail = sentenceOf(result.detail);
  if (detail !== undefined) {
    return detail;
  }

  return result.code === undefined
    ? options.copy.generic
    : resolveCodeMessage(result.code, options.copy.generic, options);
};

/**
 * RestFormError splits a mapped REST failure into the two slots a dialog surfaces
 * it through: a `fieldError` shown under the offending input (a conflict-like
 * rejection the user can correct in place) or a `formError` shown in the inline
 * alert above the footer (everything else). Exactly one is non-null on a failure,
 * matching how the studio panels split a tool failure between a field and the
 * alert. The two slots let a dialog drive the same field/alert split a ToolResult
 * caller gets, so a REST-backed dialog and a tool-backed panel read identically.
 */
export interface RestFormError {
  fieldError: string | null;
  formError: string | null;
}

/** One entry of the API's error envelope, read for the two fields these mappers branch on. */
interface EnvelopeEntry {
  readonly extensions?: { readonly code?: unknown } | null | undefined;
  readonly message?: unknown;
}

/** isEnvelopeEntry reports whether one member of an envelope's `errors` is an object to read. */
const isEnvelopeEntry = (entry: unknown): entry is EnvelopeEntry =>
  typeof entry === "object" && entry !== null;

/**
 * apiEnvelope reads a thrown REST failure STRUCTURALLY, with no `instanceof`.
 *
 * `MountayaApiError` is a class in a package this one only PEERS, and a peer that resolves twice
 * in a consumer's graph (a linked checkout beside a published copy) gives two constructor
 * identities for one shape. `instanceof` then answers false for an error that is in every other
 * respect the right one, the envelope branch below is skipped, and a duplicate-name conflict the
 * user could have fixed in the field is reported as a generic failure instead. Nothing fails
 * loudly at any point, which is why the read is structural rather than nominal.
 *
 * Reading `status` and `errors` is enough to identify the envelope: nothing else this seam meets
 * carries both, and a value that does carries the two fields the mappers actually branch on.
 */
const apiEnvelope = (
  error: unknown,
): { readonly entries: readonly EnvelopeEntry[]; readonly status: number } | undefined => {
  if (
    typeof error !== "object" ||
    error === null ||
    !("status" in error) ||
    !("errors" in error) ||
    typeof error.status !== "number" ||
    !Array.isArray(error.errors)
  ) {
    return undefined;
  }

  const entries: readonly unknown[] = error.errors;

  // An entry that is no object states nothing these mappers read, and is skipped: a `null` in
  // the list is a defect of whatever built the envelope, never a reason for the mapper to throw.
  return { entries: entries.filter(isEnvelopeEntry), status: error.status };
};

/**
 * isConflictEnvelope reports whether a REST envelope failure is a conflict the user
 * can correct in place: an HTTP 409, or an entry whose machine-readable code names
 * a conflict. Creating or renaming an itinerary, a collection or a zone under a name
 * another one carries is exactly that 409, which is why the resource conflict copy
 * names a taken name. A 400 is a validation refusal and is not treated as a conflict
 * here; it surfaces as the envelope's own message in the alert, preserving the
 * API's specific wording.
 *
 * Asked only after the two 409s that answer the request's `Idempotency-Key` are read out
 * ({@link mapRestError}): those name no field the reader could correct, and reading one as a
 * taken name would tell the reader to rename a write the API is making, or has made.
 */
const isConflictEnvelope = (envelope: {
  readonly entries: readonly EnvelopeEntry[];
  readonly status: number;
}): boolean =>
  envelope.status === 409 ||
  envelope.entries.some((entry) => entry.extensions?.code === "CONFLICT");

/**
 * mapRestError turns a thrown REST mutation error into the field/alert split a dialog surfaces,
 * so a REST-backed dialog reads as a tool-backed panel does through {@link mapToolError}. The
 * classification, most specific first:
 *
 *  1. a 409 that answers the request's `Idempotency-Key` rather than the write maps, in the
 *     alert, to `formError.writeRunning` (coded `IDEMPOTENCY_KEY_IN_USE`: the first request is
 *     still running) or `formError.writeMade` (coded `IDEMPOTENCY_ANSWER_UNAVAILABLE`: the write
 *     was made and its answer cannot be given again), read through the classification the tool
 *     bus gives the same throw ({@link keyedWriteOf}). Neither asks for the write again, which
 *     under a new key would make it twice, and neither names a field;
 *  2. a conflict-like envelope (a 409, or an entry coded CONFLICT) maps, on the field, to the
 *     resource's conflict copy (a taken name), or to the shared `formError.conflict` line where
 *     the options name no resource;
 *  3. any other envelope surfaces, in the alert, the message of its first entry that is an
 *     object, without the space around it, so the API's specific wording (an invalid field,
 *     a refused value) reads as the server wrote it. A message that is absent, no string, empty
 *     or blank is read as none: a blank alert is a form that refused and would not say why;
 *  4. an envelope with no sentence to read answers the copy's sentence for the code the tool bus
 *     classifies the thrown error by (`codeForThrown`: a 403 is `forbidden`, a 404 `not-found`,
 *     a 429 `rate-limited`), which is the line {@link mapToolError} answers for the same
 *     refusal met through a tool;
 *  5. anything else (a network or parse failure, a status the bus names no code for, a code the
 *     copy holds no sentence for) falls to the generic alert line.
 *
 * Pure: it takes the copy, and a resource where the form governs one, and reads no React state,
 * so every REST dialog shares one mapping.
 */
export const mapRestError = (error: unknown, options: FormErrorOptions): RestFormError => {
  const envelope = apiEnvelope(error);
  if (envelope) {
    // Read before the conflict below, whose 409 both share: the bus tags the throw exactly as
    // it tags the same refusal met through a tool, so the two surfaces answer one sentence.
    const keyed = keyedWriteOf(failureFromThrown(error));
    if (keyed !== undefined) {
      return {
        fieldError: null,
        formError: keyed === "running" ? options.copy.writeRunning : options.copy.writeMade,
      };
    }

    if (isConflictEnvelope(envelope)) {
      return {
        fieldError: resolveCodeMessage("conflict", options.copy.generic, options),
        formError: null,
      };
    }

    // A non-conflict envelope carries the API's own wording, shown as the server wrote it.
    // One with no entry to read, or whose first entry's message is no sentence, reads as the
    // category its status names, and as the generic line where it names none.
    const code = codeForThrown(error);

    return {
      fieldError: null,
      formError:
        sentenceOf(envelope.entries[0]?.message) ??
        (code === undefined
          ? options.copy.generic
          : resolveCodeMessage(code, options.copy.generic, options)),
    };
  }

  return { fieldError: null, formError: options.copy.generic };
};
