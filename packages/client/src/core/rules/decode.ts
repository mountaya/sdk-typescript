/**
 * Decoding JSON a caller already holds.
 *
 * A response decodes its instants on the way in, by the mask its operation states, and reads null
 * at each member its type marks required and nullable that the answer leaves out. JSON that
 * reaches a program some other way (a fixture baked into a bundle, a record read back from a
 * cache, a page of server-rendered state) meets no operation, so nothing decodes it, and a cast
 * to the contract's type leaves every instant a string behind a type that says `Date`.
 * {@link decodeRestSchema} is the same decoding, named by schema.
 */

import { restSchemaDates } from "../../rest/dates.gen.js";
import type { components } from "../../rest/schema.gen.js";
import { type DateMask, instantOf } from "./dates.js";
import { type NullableMask, withAbsentNulls } from "./nullMask.js";
import { restSchemaNulls } from "./nullMasks.gen.js";

/** The schemas the Map Studio contract declares, by the name the contract gives each. */
type RestSchemas = components["schemas"];

/**
 * The mask of each schema that declares an instant, readable by any schema's name: a schema that
 * declares none has no entry.
 */
const schemaDates: { readonly [schema: string]: DateMask } = restSchemaDates;

/**
 * The mask of each schema whose values hold a member that reads null where they leave it out, by
 * the schema's name: a schema whose values hold none has no entry.
 */
const schemaNulls: { readonly [schema: string]: NullableMask } = restSchemaNulls;

/** isList reports whether a value or a mask is a list, a read-only one included. */
const isList = (value: unknown): value is readonly unknown[] => Array.isArray(value);

/**
 * decodedCopy answers `value` with each instant `mask` names decoded to a `Date`, as a response
 * decodes one, and never writes to `value`.
 *
 * It copies on the way back up: an object or a list is copied, one level, only where something
 * under it decoded, and is answered as itself otherwise. So the answer shares with `value`
 * everything that holds no decoded instant, and a value with nothing to decode is its own answer.
 *
 * It reaches what a response's decode reaches and no more: a field the mask names and the value
 * owns, each member of a list where the mask declares a list. A value whose shape differs from its
 * mask is left as it arrived, and so is a string that names no instant, which fails a response's
 * decode: this decodes JSON the caller holds and validates none of it.
 */
const decodedCopy = (value: unknown, mask: DateMask): unknown => {
  if (mask === true) {
    return typeof value === "string" ? (instantOf(value) ?? value) : value;
  }

  if (isList(mask)) {
    if (!isList(value)) {
      return value;
    }

    const [element] = mask;
    let copy: unknown[] | undefined;
    for (const [index, member] of value.entries()) {
      const decoded = decodedCopy(member, element);
      if (decoded !== member) {
        copy ??= [...value];
        copy[index] = decoded;
      }
    }

    return copy ?? value;
  }

  if (typeof value !== "object" || value === null || isList(value)) {
    return value;
  }

  let copy: Record<string, unknown> | undefined;
  for (const [field, fieldMask] of Object.entries(mask)) {
    if (Object.hasOwn(value, field)) {
      const current: unknown = Reflect.get(value, field);
      const decoded = decodedCopy(current, fieldMask);
      if (decoded !== current) {
        copy ??= { ...value };
        copy[field] = decoded;
      }
    }
  }

  return copy ?? value;
};

/**
 * decodeRestSchema answers `json` as the Map Studio schema `schema` names, with every instant that
 * schema declares decoded to a `Date`, and null at every member it types required and nullable
 * that `json` leaves out: the value a generated operation hands back, for JSON that reached the
 * caller some other way, such as a fixture baked into a bundle or a record read back from a cache.
 *
 * It decodes what a response decodes and nothing else. A string becomes a `Date` only in a field
 * the schema types as one, at any depth, and only where it is a full ISO 8601 timestamp carrying
 * a zone and naming a real instant, so a `name` that holds a timestamp stays the string it is. A
 * cast (`json as ItineraryWithDetails`) leaves every instant a string behind a type that says
 * `Date`, which throws at the first `.getTime()`, and a member left out `undefined` behind a type
 * that says null. A member the schema types optional is left out as it arrived.
 *
 * It decodes and never validates: the answer is typed by the schema whatever `json` holds, and a
 * value whose shape differs from the schema is left as it arrived, as is a string in a field the
 * schema declares an instant that names none, which fails the decode of a response. JSON from a
 * source the caller does not trust is the caller's to validate, before this call.
 *
 * `json` is never written to, so a frozen value and a JSON module several importers share are
 * safe to pass. Each object and list holding an instant that decodes, or leaving out a member that
 * reads null, is copied, and everything else (a geometry, a list of plain strings) is shared with
 * the answer. A value with nothing to decode comes back as itself: one decoded already, and any
 * value of a schema that declares no instant and no member that reads null.
 *
 * @param schema - A name under `RestSchema.components["schemas"]`, such as
 *   `"ItineraryWithDetails"`.
 * @param json - The parsed JSON of one value of that schema. A list of them is decoded by
 *   calling this once per member.
 * @returns `json` as the schema's type, its declared instants decoded.
 *
 * @example
 * ```ts
 * declare const baked: unknown; // A fixture baked into the bundle, as JSON.parse answers it.
 *
 * const itinerary = decodeRestSchema("ItineraryWithDetails", baked);
 *
 * itinerary.created_at.getTime(); // A Date, as `getItinerary` answers one.
 * ```
 */
export const decodeRestSchema = <N extends keyof RestSchemas>(
  schema: N,
  json: unknown,
): RestSchemas[N] =>
  // The cast is this function's contract: the schema types the answer, and nothing is validated.
  withAbsentNulls(
    decodeSchemaInstants(schema, json),
    Object.hasOwn(schemaNulls, schema) ? schemaNulls[schema] : undefined,
  ) as RestSchemas[N];

/**
 * decodeSchemaInstants answers `json` with every instant the schema `schema` names declares
 * decoded to a `Date`, as {@link decodeRestSchema} decodes them, and writes no null: for a value
 * that holds a part of one of the schema's values, such as the members a webhook event's
 * `previous_attributes` held before a change, where a member left out is one that did not change.
 *
 * @param schema - A name under `RestSchema.components["schemas"]`.
 * @param json - The parsed JSON.
 * @returns `json`, its declared instants decoded, never written to.
 */
export const decodeSchemaInstants = (schema: string, json: unknown): unknown => {
  const mask = schemaDates[schema];

  return mask === undefined ? json : decodedCopy(json, mask);
};
