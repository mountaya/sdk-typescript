/**
 * cx joins the class names an element actually carries, dropping the ones it does not.
 *
 * Five lines rather than `clsx`, and that is the package boundary rather than thrift: this
 * package ships no runtime dependency of its own, so the first one would arrive in the graph
 * of every application that renders a zoom button, to do a filter and a join.
 *
 * The empty string is dropped alongside `undefined` because `className=""` is what a caller
 * spreading its own optional prop passes, and a trailing space in `class` is a diff nobody
 * meant to write.
 */
export const cx = (...names: readonly (string | undefined)[]): string =>
  names.filter((name) => name !== undefined && name !== "").join(" ");
