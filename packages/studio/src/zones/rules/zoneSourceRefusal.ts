import { MountayaElementsError } from "@mountaya/elements/errors";

import { memberOf, messageOf } from "../../bus/rules/errors.js";
import type { ToolResult } from "../../bus/rules/types.js";

/**
 * The refusal of a zone's source: the API was sent a reachability query, on a create or on an
 * update, and refuses the query or the area it computed from it.
 *
 * The API answers it as a `400` whose entry's `path` names the request's `source`, or a member
 * of it. That path is what tells it from every other refused input of the same write, an outline
 * that crosses itself among them, and a tool's failure carries no path. So the zone's REST calls
 * throw it under a name of its own ({@link ZoneSourceRefusedError}), the bus builds its failure
 * as it builds any other, and a form reads off that failure that the source is what was refused
 * ({@link zoneSourceRefused}), which is how the sentence is shown at the source's fields and
 * never as a save that failed for a reason the form cannot place.
 */

/**
 * ZONE_SOURCE_REFUSED opens the `error` of the refusal a zone write meets when the API refuses
 * its source, as the bus's own tags open a keyed write's and a moved version's.
 */
export const ZONE_SOURCE_REFUSED = "zone source refused";

/** The status the API answers a refused input with. */
const BAD_REQUEST_STATUS = 400;

/**
 * SOURCE_PATH is where an entry about a zone's source starts, from the root of the request. An
 * entry about one of the source's members continues it.
 */
const SOURCE_PATH = ["request", "body", "source"];

/** The name {@link ZoneSourceRefusedError} carries, a literal so a minifier leaves it alone. */
const ZONE_SOURCE_REFUSED_NAME = "ZoneSourceRefusedError";

/**
 * ZoneSourceRefusedError is the refusal of a zone's source, thrown in place of the API's own
 * `400` by the calls that create and update a zone. The API's error is its `cause`.
 *
 * It carries the answer's `status`, so every bus classifies it as it classifies the answer it
 * stands for, `invalid-input`, with no recognizer of its own.
 */
export class ZoneSourceRefusedError extends MountayaElementsError {
  override readonly name: string = ZONE_SOURCE_REFUSED_NAME;

  /**
   * The API's own sentence for the refusal, already in the reader's language, or undefined where
   * the entry carried none. It is what a surface renders; the message stays technical.
   */
  readonly detail: string | undefined;

  /** The HTTP status the refusal was answered with. */
  readonly status: number = BAD_REQUEST_STATUS;

  constructor(message: string, detail?: string, options?: ErrorOptions) {
    super(message, options);
    this.detail = detail;
  }
}

/**
 * namesSource reports whether an entry's `path` is the source's own or continues it, read
 * structurally off a value that may be no list at all.
 */
const namesSource = (path: unknown): boolean =>
  Array.isArray(path) && SOURCE_PATH.every((member, index) => path[index] === member);

/**
 * zoneSourceRefusalOf reads a thrown value as the refusal of a zone's source, or answers
 * undefined for any other throw, which its caller rethrows as it came.
 *
 * The throw is read structurally, with no `instanceof`, as every reader of an API error in this
 * package reads one: a `400` whose FIRST entry is about the source. The first entry is the one
 * whose sentence a failure carries as its `detail`, so the refusal a form places and the sentence
 * it shows there are always the same entry's.
 */
export const zoneSourceRefusalOf = (error: unknown): ZoneSourceRefusedError | undefined => {
  if (memberOf(error, "status") !== BAD_REQUEST_STATUS) {
    return undefined;
  }

  const first = memberOf(memberOf(error, "errors"), 0);
  if (!namesSource(memberOf(first, "path"))) {
    return undefined;
  }

  const sentence = memberOf(first, "message");

  return new ZoneSourceRefusedError(
    `${ZONE_SOURCE_REFUSED}: ${messageOf(error)}`,
    typeof sentence === "string" ? sentence : undefined,
    { cause: error },
  );
};

/**
 * zoneSourceRefused reports whether a tool's result is the refusal of a zone's source: an
 * `invalid-input` whose `error` opens with {@link ZONE_SOURCE_REFUSED}.
 */
export const zoneSourceRefused = (result: ToolResult): boolean =>
  !result.ok &&
  result.code === "invalid-input" &&
  result.error.startsWith(`${ZONE_SOURCE_REFUSED}: `);
