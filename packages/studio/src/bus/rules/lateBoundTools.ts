import type { Tool } from "./types.js";

/**
 * lateBoundTool is a tool whose every member is read off `read()` when it is asked for.
 *
 * `satisfies` holds the literal to every member {@link Tool} declares, the optional ones
 * included, so a member the bus's contract gains is a compile error here until it has a getter:
 * a bus would read it as absent off a tool that states it.
 */
const lateBoundTool = <TCtx>(read: () => Tool<TCtx>): Tool<TCtx> =>
  ({
    get agentHidden() {
      return read().agentHidden;
    },
    get capability() {
      return read().capability;
    },
    get confirmation() {
      return read().confirmation;
    },
    get confirmationValues() {
      return read().confirmationValues;
    },
    get description() {
      return read().description;
    },
    get handler() {
      return read().handler;
    },
    get input() {
      return read().input;
    },
    get name() {
      return read().name;
    },
    get output() {
      return read().output;
    },
    get precondition() {
      return read().precondition;
    },
    get requiresConfirmation() {
      return read().requiresConfirmation;
    },
  }) satisfies Record<keyof Tool<TCtx>, unknown>;

/**
 * lateBoundTools answers one tool per name of `names`, each a view of whatever `tools()` holds
 * under that name at the moment a bus reads it: its handler when the verb is dispatched, its
 * policy when a confirmation is weighed, its description and its input when a manifest is built.
 *
 * It is how a host restates a tool a bus already holds. A bus refuses a second registration of a
 * name and never gives a reserved one back, so a binding registers these views once and then
 * changes what `tools()` answers: the next dispatch runs the handler of the moment, and the bus,
 * its observers and every reader of it stand as they were.
 *
 * A name `tools()` stops holding keeps the last tool it held, so a dispatch still out on the bus
 * answers as it would have. A name `tools()` does not hold when this runs is bound to nothing
 * and is left out of the answer. Each view answers the name its entry states, which the caller
 * keeps equal to the key: a bus files a tool under the name it reads when it registers it.
 *
 * `tools` is called once for each name when the views are built, and once for every member a
 * bus reads afterwards, so it answers a record it already holds and builds nothing.
 *
 * @param names - The names to bind, in the order the answer lists them.
 * @param tools - Answers the record of the moment: the tool behind each name.
 * @returns One view per name `tools()` holds, keyed by that name.
 *
 * @example
 * ```ts
 * declare const handlers: { current: Readonly<Record<string, Tool<ToolBusContext>>> };
 *
 * const bus = new ToolBus<ToolBusContext>();
 * bus.registerAll(lateBoundTools(Object.keys(handlers.current), () => handlers.current));
 * ```
 */
export const lateBoundTools = <TCtx>(
  names: readonly string[],
  tools: () => Readonly<Record<string, Tool<TCtx>>>,
): Readonly<Record<string, Tool<TCtx>>> => {
  const bound: Record<string, Tool<TCtx>> = {};

  for (const name of names) {
    const record = tools();
    const initial = Object.hasOwn(record, name) ? record[name] : undefined;
    if (initial === undefined) {
      continue;
    }

    let held = initial;
    bound[name] = lateBoundTool(() => {
      const current = tools();
      held = (Object.hasOwn(current, name) ? current[name] : undefined) ?? held;

      return held;
    });
  }

  return bound;
};
