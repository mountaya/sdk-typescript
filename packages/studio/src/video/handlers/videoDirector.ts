import type { z } from "zod";

import type { StudioToolOutputs } from "../../bus/contracts/studioTools.js";
import { ToolBus } from "../../bus/rules/bus.js";
import { studioRegistry } from "../../bus/rules/studioRegistry.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { addHold, addShot, getPlan, orbit, removeShot, setMode, setShot } from "./video.js";

/**
 * videoDirectorRegistry is the camera-direction vocabulary the in-wizard AI
 * director is scoped to: add/edit/remove a keyframe, add a hold beat, add an
 * orbit, switch to director mode, and read the current plan. It is the subset of
 * studio.video.* that mutates (or reads) the Camera Plan a director composes,
 * deliberately excluding the wizard-shell verbs (open/close/step), the
 * preview/record transport, and the download, since the director directs the
 * camera and never drives the wizard chrome or the encode. Every entry is
 * gated on its entitlement in its own handler, so scoping the manifest here narrows
 * what the model can attempt while the per-handler entitlement gate stays the real
 * boundary.
 *
 * It is keyed by public tool name through {@link studioRegistry}, the same shape
 * the full studio set is built with, for two reasons: a key that is not a studio
 * tool name is a compile error at the literal, and the key-to-tool literal types
 * survive, so {@link VideoDirectorToolInputs} can derive each verb's input from
 * it. A bare array of tools would carry neither: it would name the vocabulary in a form
 * nothing could check.
 */
export const videoDirectorRegistry = studioRegistry<StudioToolContext>()({
  "studio.video.mode.set": setMode,
  "studio.video.orbit": orbit,
  "studio.video.plan.get": getPlan,
  "studio.video.shot.add": addShot,
  "studio.video.shot.addHold": addHold,
  "studio.video.shot.remove": removeShot,
  "studio.video.shot.set": setShot,
});

/**
 * VideoDirectorToolInputs maps each director verb to the PRE-PARSE input the bus
 * accepts for it (`z.input`, not `z.infer`): dispatch validates the raw,
 * not-yet-defaulted side of the schema, so the typed `dispatch` must accept that
 * same pre-parse shape. A field with a Zod default stays optional to the caller,
 * matching what the handler receives a parsed, defaulted value for. It is derived
 * from {@link videoDirectorRegistry} so the map and the registry never drift.
 */
export type VideoDirectorToolInputs = {
  [K in keyof typeof videoDirectorRegistry]: z.input<(typeof videoDirectorRegistry)[K]["input"]>;
};

/**
 * VideoDirectorToolOutputs maps each director verb to the `data` its answer holds: the studio's
 * own answer for that verb, read off {@link StudioToolOutputs} by the registry's names.
 *
 * It is the answer's half of {@link VideoDirectorToolInputs}, so a dispatch through the director
 * bus answers the verb's data as a dispatch through the studio's does: the id of a shot it
 * added, the plan it read. Keyed by {@link videoDirectorRegistry}, so the two maps name the same
 * verbs.
 */
export type VideoDirectorToolOutputs = Pick<StudioToolOutputs, keyof typeof videoDirectorRegistry>;

/**
 * VideoDirectorToolBus is the bus specialized to the camera-direction set: its
 * `dispatch` name-checks against the director verbs and input-checks against
 * {@link VideoDirectorToolInputs}, so a call site that reaches for an itinerary
 * or map edit through the director bus fails to compile rather than failing at
 * runtime with an unknown-tool result. `dispatchUnsafe` stays the escape hatch
 * the agent gateway routes an LLM tool-call through.
 *
 * Its `dispatch` answers the named verb's own data, typed by
 * {@link VideoDirectorToolOutputs}.
 */
export type VideoDirectorToolBus = ToolBus<
  StudioToolContext,
  VideoDirectorToolInputs,
  VideoDirectorToolOutputs
>;

/**
 * registerVideoDirectorTools registers only the camera-direction verbs onto a
 * bus, so a director session built over that bus advertises exactly those tools
 * to the model. The director dispatches through the SAME tool context the studio
 * uses, so each verb's Zod validation, capability gate, and entitlement gate apply
 * unchanged, and the verbs mutate the same videoExport.plan a slider would,
 * because the handlers read ctx.ui. {@link createVideoDirectorBus} is its caller.
 *
 * @param bus The bus to register onto.
 * @throws {MountayaElementsError} When the bus already carries one of the verbs.
 */
const registerVideoDirectorTools = (bus: ToolBus<StudioToolContext>): void => {
  for (const tool of Object.values(videoDirectorRegistry)) {
    bus.register(tool);
  }
};

/**
 * createVideoDirectorBus builds a fresh tool bus carrying only the
 * camera-direction verbs. The in-wizard AI director runs its AgentEngine over
 * this bus instead of the full studio bus, so the wire manifest the gateway hands
 * the model (AgentEngine.start reads bus.manifest) is limited to the
 * studio.video.* camera vocabulary: the model directs the camera and cannot
 * wander into itinerary or map edits. Dispatch still flows through the shared
 * studio tool context (the director passes it at dispatch), so the camera verbs
 * mutate the same Camera Plan and stay subject to their per-handler entitlement gate.
 *
 * It returns the {@link VideoDirectorToolBus}, not the loose bus: the scoping is
 * the whole point of this seam, and the studio's own bus type would let a caller type-check
 * a dispatch for a tool this bus never registered.
 */
export const createVideoDirectorBus = (): VideoDirectorToolBus => {
  const bus = new ToolBus<StudioToolContext, VideoDirectorToolInputs, VideoDirectorToolOutputs>();
  registerVideoDirectorTools(bus);

  return bus;
};
