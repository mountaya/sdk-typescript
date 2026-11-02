import { surfaceFault } from "../../rules/listeners.js";
import { PLAYBOOK } from "./playbook.gen.js";
import { createStudioRouter } from "./router.js";
import { SKILL_ROUTES, SURFACE_LOCKS, SURFACES } from "./surfaces.gen.js";

/**
 * The studio's router: {@link createStudioRouter} bound to the tables the studio ships.
 *
 * It is a separate module from the router itself because `playbook.gen.ts` and
 * `surfaces.gen.ts` are generated from Mountaya's tool registry, the same descriptions its
 * gateway reads, and a router that imported them could not travel without them. Hence the
 * shape: the product decision arrives as a value, and the machinery that reads it knows
 * nothing about where it came from.
 *
 * The lock table's compile-time guarantee lands HERE. A lock naming a state field the router
 * does not model fails on the argument below, because `RouterSurfaceLock["field"]` is
 * `keyof RouterState` and `GeneratedLockField` has to be assignable to it: one line, at the
 * point the two tables actually meet, rather than on whichever line indexes the field.
 */
const studioRouter = createStudioRouter({
  playbook: PLAYBOOK,
  skillRoutes: SKILL_ROUTES,
  surfaceLocks: SURFACE_LOCKS,
  surfaces: SURFACES,
});

/**
 * recoveryFor returns what to do about a specific failure of a specific tool, or undefined when
 * the playbook has nothing for that pair.
 */
export const recoveryFor = studioRouter.recoveryFor;

/** selectSurfaces chooses the surfaces a turn's manifest is built from. */
export const selectSurfaces = studioRouter.selectSurfaces;

/** surfaceTools resolves a surface set to the tool names it permits. */
export const surfaceTools = studioRouter.surfaceTools;

/**
 * RecoveryAddendum is a host's own remedy for a failed call, which the model reads after the
 * playbook's recovery for that call.
 *
 * The playbook ships with the studio and states what any host's model can do about a failure:
 * stop, report it, change the arguments. What a reader can do about it in one product, such as
 * where a scope that holds the feature is or which settings page adds what is missing, is that
 * product's to say, and this is where it says it.
 *
 * It is asked for every failed call that carries a code, with the tool's name and the code, and
 * answers the sentence to append or undefined for none. A blank answer appends nothing, and a
 * throw appends nothing and reaches the program as an uncaught error on a microtask, so the
 * model still reads the playbook's recovery.
 *
 * @example
 * ```ts
 * import type { RecoveryAddendum } from "@mountaya/studio/agent";
 *
 * const recoveryAddendum: RecoveryAddendum = (_tool, code) =>
 *   code === "upgrade-required"
 *     ? "Offer the organizations listed on the account page, which include this feature."
 *     : undefined;
 * ```
 */
export type RecoveryAddendum = (tool: string, code: string) => string | undefined;

/**
 * addendumFor asks the host's addendum about one failure, and answers its sentence trimmed, or
 * undefined where it has none, answers a blank or throws. A throw is surfaced on a microtask.
 */
const addendumFor = (
  addendum: RecoveryAddendum | undefined,
  tool: string,
  code: string,
): string | undefined => {
  if (addendum === undefined) {
    return undefined;
  }

  let answered: unknown;
  try {
    answered = addendum(tool, code);
  } catch (fault) {
    surfaceFault(fault);

    return undefined;
  }

  // Read as unknown: the host's answer is typed and not checked, so a value that is no string is
  // no sentence rather than a `TypeError` on the path that reports the failure to the model.
  const sentence = typeof answered === "string" ? answered.trim() : "";

  return sentence === "" ? undefined : sentence;
};

/**
 * studioRecoveryFor answers the recovery a failed call carries to the model: the playbook's for
 * that tool and code, followed by the host's {@link RecoveryAddendum} where one is stated and
 * answers, or either alone, or undefined where neither says anything.
 *
 * A failure that carries no code, an empty one included, has neither: the playbook keys its
 * recoveries by code, and a host's remedy is for a failure it can name.
 *
 * @param tool - The tool whose call failed.
 * @param code - The code the call failed with, where it carried one.
 * @param addendum - The host's own remedy, where it states one.
 */
export const studioRecoveryFor = (
  tool: string,
  code: string | undefined,
  addendum: RecoveryAddendum | undefined,
): string | undefined => {
  if (code === undefined || code === "") {
    return undefined;
  }

  const recovery = recoveryFor(tool, code);
  const extra = addendumFor(addendum, tool, code);

  if (recovery === undefined || extra === undefined) {
    return recovery ?? extra;
  }

  return `${recovery} ${extra}`;
};
