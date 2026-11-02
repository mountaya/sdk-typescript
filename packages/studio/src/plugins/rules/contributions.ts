import { surfaceFault } from "../../rules/listeners.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import type { StudioPluginGate } from "../contracts/plugin.js";

/**
 * Whether a contribution shows, and in what order: the two render-time questions.
 *
 * Both are here rather than on the registry, and that split is the registry's whole snapshot
 * contract: `at(slot)` is a STORE, stable between mutations, and a gate reads the tool context,
 * which changes underneath it. A gated snapshot could not be stable by construction, so the
 * registry hands back everything installed and the surface filters at render.
 */

/**
 * StudioGatedContribution is the shape gating needs, which both a declaration and a resolved
 * registry entry satisfy.
 *
 * Exported because it appears in an exported signature. An unexported local surfaces in the
 * emitted `.d.ts` as a type a consumer can read and cannot NAME, so a host writing their own
 * helper over the same rule, or a port author writing the constraint down, has nothing to import.
 */
export interface StudioGatedContribution {
  readonly gate?: StudioPluginGate | undefined;
}

/**
 * StudioOrderedContribution is the shape sorting needs: a declared `order` and an install-order
 * tiebreak.
 *
 * `sequence` is optional and absent means 0, which is what lets a host sort DECLARATIONS: a
 * `StudioPluginContribution` has no sequence, because the number is assigned when the registry
 * adopts one. Exported for the reason {@link StudioGatedContribution} is.
 */
export interface StudioOrderedContribution {
  readonly order?: number | undefined;
  readonly sequence?: number | undefined;
}

/**
 * isStudioContributionAvailable answers whether a contribution's gate passes right now.
 *
 * STRUCTURAL in its first argument (it asks for a `gate` and nothing else), so it applies
 * unchanged to a declaration a host is validating and to an entry the registry already holds. A
 * signature naming either concrete type would need a second copy for the other.
 *
 * The three clauses are ANDed and each ABSENT one is no constraint, so a contribution with no
 * gate is always available. A `when` that THROWS resolves to unavailable: a predicate that
 * cannot answer has not said yes, and this runs inside somebody else's render, so letting the
 * throw out would take the whole menu down over one plugin's bad guard. The fault still reaches
 * the program's uncaught-error handling on a microtask, once per gate however often the gate is
 * asked, so the author of an item that never shows has a signal. A `when` that answers anything
 * but `true` is unavailable for the same reason, and is no fault.
 */
export const isStudioContributionAvailable = (
  contribution: StudioGatedContribution,
  ctx: StudioToolContext,
): boolean => {
  const gate = contribution.gate;
  if (gate === undefined) {
    return true;
  }

  // ONE try/catch around the whole evaluation, not just around `when`. Two of the three clauses
  // are somebody else's code as well: `hasEntitlement` is a seam a host implements and
  // `capabilities` is a Set a caller passed, and a throw from either would escape into the render
  // this is written to protect. Every one of them means the same thing: a gate that cannot
  // answer has not said yes.
  try {
    for (const capability of gate.capabilities ?? []) {
      if (!ctx.capabilities.has(capability)) {
        return false;
      }
    }

    for (const entitlement of gate.entitlements ?? []) {
      if (!ctx.viewer.hasEntitlement(entitlement)) {
        return false;
      }
    }

    // Only a `when` that answers true opens the gate. One that answers nothing, or a truthy
    // value that is no boolean, comes from a plugin the type checker never read, and it has
    // not said yes any more than one that throws has.
    return gate.when === undefined || gate.when(ctx) === true;
  } catch (fault) {
    // A plugin the type checker never read may write a gate that is no object (`gate: null`),
    // which a WeakSet cannot hold: the contribution that carries it stands for it.
    const faulted: object = typeof gate === "object" && gate !== null ? gate : contribution;
    if (!faultedGates.has(faulted)) {
      faultedGates.add(faulted);
      surfaceFault(fault);
    }

    return false;
  }
};

/**
 * The gates whose fault has reached the program already, each held by the gate or, for a gate
 * that is no object, by its contribution. A gate is asked at every render, and one report is the
 * signal: the next would be the same defect again.
 */
const faultedGates = new WeakSet<object>();

/**
 * availableStudioContributions filters a list to the contributions whose gates pass.
 *
 * **It returns its INPUT by reference when nothing was dropped**, and that is the property the
 * whole thing exists for rather than an optimisation. Its caller is a `useMemo` feeding a list
 * that re-renders per segment row; a fresh array on every render would churn every consumer of
 * it, and the common case by far is that every gate passes.
 */
export const availableStudioContributions = <TContribution extends StudioGatedContribution>(
  contributions: readonly TContribution[],
  ctx: StudioToolContext,
): readonly TContribution[] => {
  // `every` first, so the all-pass path allocates NOTHING, not even the array a filter would
  // build and this function would then discard. What it costs is a second evaluation of the gates
  // on the path where something WAS dropped, which the contract already requires be cheap and
  // side-effect-free, and which is the rare path by construction.
  if (contributions.every((contribution) => isStudioContributionAvailable(contribution, ctx))) {
    return contributions;
  }

  return contributions.filter((contribution) => isStudioContributionAvailable(contribution, ctx));
};

/**
 * orderOf reads a contribution's rank, treating anything non-finite as 0.
 *
 * `undefined` is the common case (no opinion). `NaN` and `±Infinity` are the ones worth guarding:
 * `Infinity - Infinity` is `NaN`, a comparator returning `NaN` makes `Array.prototype.sort`
 * implementation-defined, and the symptom is a menu whose items shuffle between renders with
 * nothing in the source looking wrong.
 */
const orderOf = ({ order }: StudioOrderedContribution): number =>
  order !== undefined && Number.isFinite(order) ? order : 0;

/**
 * sortStudioContributions returns a new list in render order: `order` ascending, ties on install
 * order.
 *
 * The tiebreak is what makes the result TOTAL. `order` is an uncoordinated number a plugin
 * author picks alone, so two plugins choosing `100` is the normal case rather than the edge one,
 * and `sequence` resolves it the same way on every render and every reload.
 */
export const sortStudioContributions = <TContribution extends StudioOrderedContribution>(
  contributions: readonly TContribution[],
): TContribution[] =>
  [...contributions].sort(
    (left, right) => orderOf(left) - orderOf(right) || (left.sequence ?? 0) - (right.sequence ?? 0),
  );
