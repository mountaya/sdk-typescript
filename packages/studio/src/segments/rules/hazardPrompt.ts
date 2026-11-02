import type { RouteAdvisory } from "../../itinerary/rules/routing.js";

/**
 * Asking the user about a route's hazards ONCE, however many routing round-trips are in flight.
 *
 * The confirmation gate a host supplies QUEUES requests rather than de-duplicating them, which is
 * right for its own job, since two destructive tools from two chats are two decisions. It is wrong
 * here. The directions engine awaits its routing function BEFORE it can tell whether its own
 * resolution has been superseded, so a fast sequence of placements raises a prompt per round-trip
 * and the gate stacks them: the user answers the same question about the same way three times, once
 * per point they placed while the first dialog was open.
 *
 * So the de-duplication belongs on this side of the gate, keyed by what the question IS.
 *
 * Deciding whether a hazard has already been answered for this edit is the studio's rule (a routed
 * line that a person declined once must not re-prompt on the next via drag), and it is the same
 * rule whatever raises the prompt. What stays with a binding is the asking.
 */

/**
 * promptKey identifies the question a hazard set asks, independent of the order the advisories
 * arrived in: `["tollway", "restrictedAccess"]` and `["restrictedAccess", "tollway"]` are one
 * question, and keying on the raw order would open two dialogs for it.
 */
const promptKey = (hazards: readonly RouteAdvisory[]): string => [...hazards].sort().join("|");

/**
 * HazardPromptGate asks the user to approve a hazard set, collapsing concurrent asks about the
 * same set onto a single answer.
 */
export type HazardPromptGate = (hazards: RouteAdvisory[]) => Promise<boolean>;

/**
 * createHazardPromptGate wraps `ask` so that while an answer for a given hazard set is still
 * pending, every further ask about that SAME set resolves to the same answer rather than raising a
 * second dialog. A set whose answer has already settled asks again: that is the caller's decision
 * to make (the routing memo is what stops a settled question returning), and a gate that remembered
 * answers here would silently outlive the edit it was built for.
 *
 * The in-flight entry is cleared on settle whether the answer was yes, no, or a throw, so a failed
 * dialog cannot wedge the key permanently.
 */
export const createHazardPromptGate = (ask: HazardPromptGate): HazardPromptGate => {
  const pending = new Map<string, Promise<boolean>>();

  return (hazards) => {
    const key = promptKey(hazards);
    const asking = pending.get(key);
    if (asking) {
      return asking;
    }

    const answer = ask(hazards).finally(() => {
      pending.delete(key);
    });
    pending.set(key, answer);

    return answer;
  };
};
