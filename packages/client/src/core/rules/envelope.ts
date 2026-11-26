/**
 * The response envelope a Map Studio API or Tile API method resolves to.
 *
 * Every success those two surfaces answer with JSON is an envelope: the operation's payload at
 * `data`, and beside it `extensions`, whose `metadata` carries what the operation documents (the
 * cursor of a listing's next page, the id of a part a write created). A method hands the envelope
 * back whole rather than its payload alone, so nothing an answer says beside its payload is lost
 * on the way to the caller. The Data API answers no envelope: its methods resolve to the value of
 * the operation's own field.
 *
 * Each generated method types its own answer by its operation. This is the shape every one of
 * them shares, which a caller names to hold an answer, or to write one function over any of them.
 */

import type { SuccessExtensions } from "../../rest/schema.gen.js";

/**
 * MountayaResponse is what a Map Studio API or Tile API method resolves to: the response envelope
 * whole, its payload at `data` and the response-scoped metadata the operation documents at
 * `extensions.metadata`.
 *
 * A resource the contract tags carries its tag as its own `etag` member inside `data`, exactly as
 * the API sent it, and that tag is what a conditional write sends back as `ifMatch`. A write whose
 * answer has no payload, a removal, answers `data` as `null`, and the envelope still comes back
 * whole.
 *
 * @typeParam T The payload's type.
 *
 * @example
 * ```ts
 * import type { MountayaResponse } from "@mountaya/client";
 *
 * function payloadOf<T>(response: MountayaResponse<T>): T {
 *   return response.data;
 * }
 * ```
 */
export interface MountayaResponse<T = unknown> extends SuccessExtensions {
  /** The operation's payload, `null` on a write whose answer has none. */
  readonly data: T;
}
