import * as z from "zod";

import { studioToolContracts } from "../../bus/contracts/studioTools.js";

/**
 * AgentEditLockTarget names the itinerary entity an editor tool call is about to
 * touch (a segment or a waypoint, by id), so the agent shell can lock that row
 * while the run drives it. It reuses the collaboration lock vocabulary (a kind
 * plus an id) narrowed to the two itinerary sub-entities a row surfaces; a zone is
 * not an itinerary row, so it is outside this seam.
 */
interface AgentEditLockTarget {
  id: string;
  kind: "segment" | "waypoint";
}

/**
 * segmentTargetSchema matches an editor tool input that names a segment, and
 * waypointTargetSchema one that names a waypoint. Each parses only the id it needs
 * (extra fields are stripped), so a rich editBegin input reduces to the single id
 * the lock keys on. Hoisted so the safe-parse reuses one compiled schema per call.
 */
const segmentTargetSchema = z.object({ segmentId: z.string().min(1) });
const waypointTargetSchema = z.object({ waypointId: z.string().min(1) });

/**
 * contracts is the published tool set read as a name-to-contract map, so a runtime tool name
 * (the string the model emitted) can be looked up. The keys are exactly the tool names, so an
 * unknown name reads undefined.
 *
 * It reads the CONTRACTS rather than a registry, and the difference matters here: a registry is
 * a host's binding of handlers, so a lock derived from one would depend on which handlers that
 * host happened to mount. A capability is a property of the verb, declared once in the
 * contract, and it is the only thing this module asks about.
 */
const contracts: Readonly<Record<string, { capability: string } | undefined>> = studioToolContracts;

/**
 * agentEditLockTarget derives the workspace entity an agent tool call is about to
 * edit, or null when the call locks nothing.
 *
 * It looks the tool up in the canonical {@link studioToolContracts} and returns null
 * unless the tool's capability is `editor`, so a view verb (an emphasis.set, an
 * open/close, an introspection read) never locks a row, and the exclusion set is the
 * registry itself rather than a duplicated tool-name allowlist that could drift. For an
 * editor tool it safe-parses the raw input for a `segmentId` (a segment target) or a
 * `waypointId` (a waypoint target), and returns null when the input carries neither: an
 * undo/redo/cancel that names no entity leaves whatever the run already locked in place.
 *
 * Pure: it reads the registry and the input and touches no store, so the agent shell
 * calls it in the tool-call observer to arm the lock ahead of the bus dispatch.
 *
 * @param name The tool name as the agent wire carries it, unchecked.
 * @param input The tool input as the agent wire carries it, unchecked, the same seam
 *   the bus's `dispatchUnsafe` accepts.
 */
export const agentEditLockTarget = (name: string, input: unknown): AgentEditLockTarget | null => {
  const contract = contracts[name];
  if (contract?.capability !== "editor") {
    return null;
  }

  const segment = segmentTargetSchema.safeParse(input);
  if (segment.success) {
    return { id: segment.data.segmentId, kind: "segment" };
  }

  const waypoint = waypointTargetSchema.safeParse(input);
  if (waypoint.success) {
    return { id: waypoint.data.waypointId, kind: "waypoint" };
  }

  return null;
};

/**
 * agentHandoffTools names the verbs that hand a live draft BACK to the user: the agent calls that
 * open an edit session and deliberately leave it armed. Every other editor verb the run makes is
 * the run editing for itself, which is why the take-back sweep keys on "not one of these" rather
 * than on a tool's capability.
 *
 * It holds the ITINERARY-ROW hand-offs, a segment's and a waypoint's, the same narrowing
 * {@link AgentEditLockTarget} makes. Its suite asserts that every `.editPropose` verb in
 * {@link studioToolContracts} appears in either this set or
 * {@link handoffToolsOutsideRowVocabulary}, so a newly registered hand-off fails a test until
 * someone decides which it is, and a rename empties neither silently.
 */
export const agentHandoffTools: ReadonlySet<string> = new Set([
  "studio.itinerary.segment.editPropose",
  "studio.itinerary.waypoint.editPropose",
]);

/**
 * handoffToolsOutsideRowVocabulary names the hand-off verbs deliberately left out of
 * {@link agentHandoffTools}, each with the reason, so the omission is a recorded
 * decision rather than an oversight the fitness test has to guess at.
 */
export const handoffToolsOutsideRowVocabulary: ReadonlyMap<string, string> = new Map([
  [
    "studio.zone.editPropose",
    "A zone is not an itinerary row: it carries no agent badge and no per-row lock, so " +
      "agentHandoffTarget maps a zone session to null and the run-lock carve-out can " +
      "never resolve one. Admitting it here would add a name the seam cannot act on.",
  ],
]);

/**
 * agentTakesEntityBack reports whether an agent tool call is the run resuming control of
 * an entity it had handed over: any editor verb that is not itself a hand-off. The agent
 * shell calls it in the tool-call observer, alongside {@link agentEditLockTarget}, to
 * lower the hand-off slot before the dispatch runs: from that call on, the draft is the
 * run's again and the user's Save must go back to being inert.
 */
export const agentTakesEntityBack = (name: string, input: unknown): boolean =>
  !agentHandoffTools.has(name) && agentEditLockTarget(name, input) !== null;
