import { useRef } from "react";

/**
 * isLiteral reports whether `value` is an object written as a literal: `{ … }` or `[ … ]`.
 *
 * An instance of a class keeps its members on its prototype, where a walk of own members sees
 * none of them, so two instances are the same statement only when they are the same object.
 */
const isLiteral = (value: unknown): value is Readonly<Record<string, unknown>> => {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  if (Array.isArray(value)) {
    return true;
  }

  const prototype: unknown = Object.getPrototypeOf(value);

  return prototype === Object.prototype || prototype === null;
};

/**
 * sameMembers reports whether `next` states what `previous` stated: one value, or two literals
 * of one kind (two objects, or two arrays) whose own members are identical, one level deep.
 *
 * One level and no deeper: a member is the host's value, compared by `Object.is`, so a member
 * that is itself written inline is a change.
 */
const sameMembers = (previous: unknown, next: unknown): boolean => {
  if (Object.is(previous, next)) {
    return true;
  }

  if (!isLiteral(previous) || !isLiteral(next) || Array.isArray(previous) !== Array.isArray(next)) {
    return false;
  }

  const keys = Object.keys(previous);

  return (
    keys.length === Object.keys(next).length &&
    keys.every((key) => Object.hasOwn(next, key) && Object.is(previous[key], next[key]))
  );
};

/**
 * useStableMembers answers the value it answered on the render before for as long as `value`
 * states the same members, and `value` itself once one of them differs.
 *
 * Two values state the same members when they are one value, or two literals of one kind (two
 * objects, or two arrays) whose own members are identical. An instance of a class is compared by
 * identity alone.
 *
 * It is how the host and the headless provider read a prop their consumer writes inline.
 * `behavior={{ seams: { links } }}`
 * is a new object on every render of the host and states the same thing on each, and every memo
 * and every context beneath is keyed on identity, so without this a host that renders again
 * rebuilds whatever was built from the object with nothing in it changed.
 *
 * The held value is written during render, which is safe because the answer depends on what the
 * two renders stated and on nothing a discarded render could leave behind.
 *
 * @param value - The value this render states.
 * @returns One value for every run of renders that state the same members.
 */
export const useStableMembers = <T>(value: T): T => {
  const held = useRef(value);
  if (!sameMembers(held.current, value)) {
    held.current = value;
  }

  return held.current;
};
