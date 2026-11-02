/**
 * uuidPattern is the shape of a UUID: five groups of hexadecimal digits, in either case.
 *
 * It is written here and nowhere else in the studio, so every surface that tells an id from a
 * value that was never one holds the same shape. {@link hasUuidShape} is how a module reads it.
 */
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * hasUuidShape answers whether `value` is written as a UUID, the form of every id the platform
 * mints.
 *
 * A shape check and no RFC 4122 parse, on purpose. It reads neither the version nor the variant,
 * so an id of any version passes, and so does the nil UUID. What it tells apart is an id from a
 * value that was never one: the integer a vector tile carries as its feature id, a slug, an enum
 * value. Whether an id names a resource is the API's to answer.
 *
 * @example
 * ```ts
 * hasUuidShape("6f1c2a34-9b7e-4c1d-8f20-1a2b3c4d5e6f"); // true
 * hasUuidShape("professional-trail"); // false
 * ```
 */
export const hasUuidShape = (value: string): boolean => uuidPattern.test(value);
