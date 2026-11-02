/**
 * How a wrapper around a store's creator reads one write, stated once.
 *
 * A wrapper that stands where a store is composed (it hands every slice its own `set`, and takes
 * the store's `setState`) sees each write in the form zustand takes it, and reads it the way
 * zustand does. Every such wrapper of this package reads it through the two names below.
 */

/**
 * StoreWrite is one call of a store's `set`, in either form zustand takes it: a patch merged
 * over the state, or with `replace` the whole state. Each is the value or a function of the
 * state that stands.
 */
export type StoreWrite<State> =
  | [partial: State | Partial<State> | ((state: State) => State | Partial<State>), replace?: false]
  | [state: State | ((state: State) => State), replace: true];

/**
 * resolveWrite reads what a `set` was handed as zustand does: a function is called with the
 * state that stands, and anything else is the written value itself. A state is an object of
 * members, never a function, so a function is always the form that computes the write.
 *
 * @param handed - What the `set` was handed: the written value, or a function of the state.
 * @param state - The state that stands when the write lands.
 * @returns The written value.
 */
export const resolveWrite = <State, Written>(
  handed: Written | ((state: State) => Written),
  state: State,
): Written => (isWriteFunction(handed) ? handed(state) : handed);

/**
 * isWriteFunction is zustand's own test of what a `set` is handed.
 */
const isWriteFunction = <State, Written>(
  handed: Written | ((state: State) => Written),
): handed is (state: State) => Written => typeof handed === "function";
