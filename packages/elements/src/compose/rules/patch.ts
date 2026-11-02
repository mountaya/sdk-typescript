/**
 * How a patch is read before it is merged onto what a map holds.
 *
 * An `edit` takes a partial and keeps whatever the partial does not name. A member written as
 * `undefined` names nothing: it is what a caller forwards when it may not have a value
 * (`{ color: props.color }`), and a spread of the patch as written would put that `undefined`
 * over the member held, pinning a marker nowhere or sending a query without its range. So a
 * patch is read through {@link statedMembers} first, and a member is cleared by the value its
 * own type gives for that.
 */

/**
 * statedMembers answers the members of a patch that state a value.
 *
 * A member written as `undefined` is left out, so the answer spread over what is held overwrites
 * nothing with it. Every other value is kept as written, `null`, `false`, `0` and the empty
 * string included: each is a value a member's type may give a meaning of its own.
 *
 * @param patch The patch as the caller wrote it. Its own members alone are read.
 * @returns A new object holding each own member of `patch` whose value is not `undefined`.
 */
export const statedMembers = <T extends object>(patch: T): Partial<T> => {
  const stated: Partial<T> = {};
  for (const key in patch) {
    if (Object.hasOwn(patch, key) && patch[key] !== undefined) {
      stated[key] = patch[key];
    }
  }

  return stated;
};
