/** Whether a value is an object literal's kind: a plain object, not an array, a class or null. */
const isPlainObject = (value: unknown): value is Readonly<Record<string, unknown>> => {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const prototype = Object.getPrototypeOf(value);

  return prototype === Object.prototype || prototype === null;
};

/**
 * sameMembers answers whether two values state the same thing down to `depth` levels: two leaves
 * `sameLeaf` reads as the same, or two arrays of the same length, or two plain objects with the
 * same own keys, whose entries answer the same one level down. Below `depth` only `sameLeaf`
 * counts, so a geometry a leg carries is compared by reference and never walked.
 *
 * It is the one structural compare of the package's elements: a part holds an options object a
 * host writes inline by it, and `<MapView>` reads its seeds by it.
 *
 * @param depth The levels walked. An instance of a class, a map client among them, is a leaf at
 *   every depth.
 * @param sameLeaf Whether two values that are not walked state the same thing; `Object.is` where
 *   none is given.
 */
export const sameMembers = (
  a: unknown,
  b: unknown,
  depth: number,
  sameLeaf: (a: unknown, b: unknown) => boolean = Object.is,
): boolean => {
  if (Object.is(a, b)) {
    return true;
  }

  const walked = depth > 0 && (Array.isArray(a) || isPlainObject(a));
  if (!walked) {
    return sameLeaf(a, b);
  }

  if (Array.isArray(a)) {
    return (
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((entry, index) => sameMembers(entry, b[index], depth - 1, sameLeaf))
    );
  }

  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = Object.keys(a);

    return (
      keys.length === Object.keys(b).length &&
      keys.every((key) => Object.hasOwn(b, key) && sameMembers(a[key], b[key], depth - 1, sameLeaf))
    );
  }

  return false;
};

/**
 * functionsAlike reads two functions as the same, and any other two values by `Object.is`: a
 * callback written inline is a new function at every render and has no content to compare.
 */
export const functionsAlike = (a: unknown, b: unknown): boolean =>
  Object.is(a, b) || (typeof a === "function" && typeof b === "function");
