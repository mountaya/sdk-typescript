/**
 * What a conditional-type probe is written with, declared once for every suite of the package.
 *
 * A probe states a fact about types as a value a test can assert on:
 * `holds<"zoom" extends keyof View ? true : false>(true)` compiles only while the condition
 * resolves to the argument. It is how a suite says that something must not compile, in place of
 * a suppression directive: a directive says only that some error is on the next line, and goes
 * on passing when the error is another one.
 */

/** holds asserts a type-level fact: it compiles only when the probe resolves to `expected`. */
export const holds = <T extends boolean>(expected: T): T => expected;

/**
 * refuted takes a type that must be `false`: the form a check that something must not compile
 * is written in.
 */
export const refuted = <T extends false>(_probe: T): void => {};

/** Same is whether two types are assignable to each other, each taken whole. */
export type Same<TLeft, TRight> = [TLeft] extends [TRight]
  ? [TRight] extends [TLeft]
    ? true
    : false
  : false;
