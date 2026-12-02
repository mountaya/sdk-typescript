/**
 * The web addresses a caller builds into a request's body.
 *
 * A value the contract types `format: uri` is an absolute address, as JSON Schema's `uri` is: a
 * scheme, a colon and at least one more character, none of them a line break. One a caller builds
 * with no scheme, `gateway.example.com/v1` for one, is refused before any request leaves, with a
 * configuration error naming the call, the member and the address, rather than sent to be
 * answered with a 400. Anything else about an address is the API's to judge: a scheme it does not
 * take, a host it refuses, its length.
 *
 * An answer's web address is never held to it: an answer is the API's account of what it holds,
 * and a value with no scheme there is kept as the text the wire sent, as every string is.
 *
 * Which members of which body are web addresses is the contract's, printed per operation from its
 * model into `webAddresses.gen.ts` by `scripts/generate/generate-web-addresses.mjs`, so the refusal
 * reaches the members the contract types `format: uri` and no other string.
 */

import { MountayaConfigurationError, refuseOption } from "./errors.js";
import { requestWebAddresses } from "./webAddresses.gen.js";

/**
 * WebAddressMask names the web addresses in a JSON value: the strings of a body the contract types
 * `format: uri`.
 *
 * `true` marks the value itself. An object marks each field it names by that field's own mask, and
 * leaves every field it does not name alone. A one-element array marks every element of a list by
 * that element's mask, as a `DateMask` does.
 */
export type WebAddressMask =
  | true
  | { readonly [field: string]: WebAddressMask }
  | readonly [WebAddressMask];

/**
 * Matches the least RFC 3986 calls a URI: a scheme, an ASCII letter followed by letters, digits,
 * `+`, `-` or `.`, then a colon, then at least one more character, none of them a line feed, a
 * carriage return, a next line, a line separator or a paragraph separator.
 */
const absoluteAddressPattern = /^[A-Za-z][A-Za-z0-9+.-]*:[^\n\r\u0085\u2028\u2029]+$/;

/**
 * Matches a string that reads as a host name, with a port or a path perhaps, and no scheme: the
 * likeliest slip where an address is wanted, and the one whose fix a refusal can spell exactly.
 */
export const bareHostPattern = /^(localhost|[a-z0-9-]+(\.[a-z0-9-]+)+)(:\d+)?(\/\S*)?$/i;

/**
 * hasUrlScheme reports whether `text` is an absolute address: a scheme, a colon and at least one
 * more character, none of them a line break. A host such as `www.example.com` and a path such as
 * `/v1/x` have no scheme, so neither is one.
 */
export const hasUrlScheme = (text: string): boolean => absoluteAddressPattern.test(text);

/** isListMask reports whether a mask marks every element of a list. */
const isListMask = (mask: WebAddressMask): mask is readonly [WebAddressMask] => Array.isArray(mask);

/** isList reports whether a value is a list, as one of unknown elements. */
const isList = (value: unknown): value is unknown[] => Array.isArray(value);

/** A web address a body holds with no scheme, and the path a caller writes its member at. */
interface Schemeless {
  /** The member, from the body down: `body.contact.website`, `body.media.links[0].url`. */
  readonly path: string;
  /** The address as the body holds it. */
  readonly value: string;
}

/**
 * schemelessIn finds the first web address `mask` names in `value` that has no scheme, in the order
 * the mask names them, or answers undefined where each has one.
 *
 * Only a string is judged. A value of another shape than its mask, `null` where the contract lets
 * a caller clear an address among them, is the API's to answer for, and a field the value does not
 * own is never read.
 */
const schemelessIn = (
  value: unknown,
  mask: WebAddressMask,
  path: string,
): Schemeless | undefined => {
  if (mask === true) {
    return typeof value === "string" && !hasUrlScheme(value) ? { path, value } : undefined;
  }

  if (isListMask(mask)) {
    if (!isList(value)) {
      return undefined;
    }

    const [element] = mask;
    for (let index = 0; index < value.length; index += 1) {
      const found = schemelessIn(value[index], element, `${path}[${index}]`);
      if (found !== undefined) {
        return found;
      }
    }

    return undefined;
  }

  if (typeof value !== "object" || value === null || isList(value)) {
    return undefined;
  }

  for (const [field, fieldMask] of Object.entries(mask)) {
    if (Object.hasOwn(value, field)) {
      const held: unknown = Reflect.get(value, field);
      const found = schemelessIn(held, fieldMask, `${path}.${field}`);
      if (found !== undefined) {
        return found;
      }
    }
  }

  return undefined;
};

/**
 * assertWebAddresses refuses a call whose JSON body holds a web address with no scheme, where the
 * contract types the member `format: uri` for the call's operation, before any request leaves.
 *
 * `text` is the body as the request sends it, so a value is judged as the wire carries it, after
 * any `toJSON`. An operation whose body holds no web address costs a lookup and no parse.
 *
 * @param operationId - The operation the call is made to, which names its body's web addresses.
 * @param text - The body, as the JSON the request sends.
 * @throws `MountayaConfigurationError` naming the call, the member by the path a caller writes it
 *   at (`body.contact.website`), the address unless it holds an `@`, and the address with its
 *   scheme to pass where it reads as a host.
 */
export const assertWebAddresses = (operationId: string, text: string): void => {
  // Read as the table's own member alone: an operation id that names a member every object
  // inherits, `toString` among them, names no body.
  const mask = Object.hasOwn(requestWebAddresses, operationId)
    ? requestWebAddresses[operationId]
    : undefined;
  if (mask === undefined) {
    return;
  }

  const found = schemelessIn(JSON.parse(text), mask, "body");
  if (found === undefined) {
    return;
  }

  // What stands before an "@" may be a password, so an address that holds one is not quoted.
  if (found.value.includes("@")) {
    throw new MountayaConfigurationError(
      `${operationId}: ${found.path} is a web address with no scheme, and holds an "@", so its value is not quoted. Pass it with its scheme, such as "https://", since the contract types it an absolute address.`,
    );
  }

  // A host with no scheme is the likeliest slip, and the one whose fix can be spelled out exactly.
  const example = bareHostPattern.test(found.value)
    ? `"https://${found.value}"`
    : `"https://" before its host`;

  throw refuseOption(
    found.path,
    found.value,
    `pass it with its scheme, such as ${example}, since the contract types it an absolute address.`,
    operationId,
  );
};
