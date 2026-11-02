/**
 * `@mountaya/studio/plugins`: what a third party may ADD to a studio, and the machine that
 * holds it.
 *
 * A host replaces what the studio DOES through a handler, a seam, the confirm gate or the
 * notifier; a plugin adds to it. "Send this segment to Strava", "band the elevation plot with
 * today's avalanche bulletin" or "put our own button on the map" is a contribution to a named
 * slot rather than a fork of the component that draws it.
 *
 * A plugin is a DECLARATION: an id, what it contributes to named slots, and optionally tools
 * for the bus. The contract and the registry are both here, framework-free, so a Dart, Swift or
 * Kotlin studio reimplements ONE vocabulary rather than inventing three; `@mountaya/studio-react`
 * binds the view type to `ReactNode` and mounts the renderers.
 *
 * ```ts
 * import * as z from "zod";
 *
 * import { StudioPluginEngine, type StudioPlugin } from "@mountaya/studio/plugins";
 *
 * const strava: StudioPlugin = {
 *   contributions: [
 *     {
 *       id: "send",
 *       label: "Send to Strava",
 *       run: (ctx, target) => void ctx.bus?.dispatchUnsafe(ctx, "acme.strava.send", target),
 *       slot: "segment.menu",
 *     },
 *   ],
 *   id: "acme.strava",
 *   tools: {
 *     "acme.strava.send": {
 *       capability: "editor",
 *       description: "Send a segment to Strava.",
 *       handler: () => ({ ok: true, summary: "Sent the segment to Strava." }),
 *       input: z.object({ itineraryId: z.string().nullable(), segmentId: z.string() }),
 *       name: "acme.strava.send",
 *     },
 *   },
 * };
 *
 * const engine = new StudioPluginEngine({ install: [strava] });
 * ```
 *
 * `dispatchUnsafe` rather than `dispatch`, and it is the one line of this example worth reading
 * twice: the typed member is keyed on the STUDIO's tool names, and a plugin's verb is not one of
 * them. Nothing is lost by it: see {@link StudioPlugin.tools}.
 *
 * An entry of its own rather than names on the root barrel, for the reason the root is kept
 * narrow: a consumer who takes the tool contracts should not type-check a plugin engine to
 * reach them, and the root's declarations are held to a size ceiling that this would spend.
 *
 * The fixtures a consumer's own suite stands on are in `@mountaya/studio/testing`, beside the
 * rest of them, rather than under this entry.
 */

export {
  RESERVED_PLUGIN_NAMESPACES,
  studioContributionIdPattern,
  studioPluginIdPattern,
} from "./contracts/ids.js";
export type {
  StudioPlugin,
  StudioPluginContribution,
  StudioPluginEntry,
  StudioPluginGate,
  StudioPluginSubject,
  StudioSlotContribution,
  StudioSlotEntry,
} from "./contracts/plugin.js";
export {
  type StudioPluginItineraryMenuTarget,
  type StudioPluginMapContextMenuTarget,
  type StudioPluginMapControlsTarget,
  type StudioPluginProfileTarget,
  type StudioPluginSegmentMenuTarget,
  type StudioPluginSlot,
  type StudioPluginSlotTargets,
  type StudioPluginTarget,
  type StudioPluginWaypointMenuTarget,
  type StudioPluginZoneMenuTarget,
  studioPluginSlotSchema,
} from "./contracts/slots.js";
export {
  StudioPluginEngine,
  type StudioPluginEngineOptions,
  type StudioPluginObserver,
  type StudioPluginRefusalReporter,
  type StudioPluginRunEvent,
  type StudioPluginRunOutcome,
  type StudioPluginToolSink,
} from "./engines/studioPlugin.js";
export {
  availableStudioContributions,
  isStudioContributionAvailable,
  type StudioGatedContribution,
  type StudioOrderedContribution,
  sortStudioContributions,
} from "./rules/contributions.js";
export { isStudioPluginError, StudioPluginError } from "./rules/errors.js";
export {
  isStudioPluginToolName,
  qualifyStudioContributionId,
  studioPluginToolPrefix,
} from "./rules/ids.js";
export {
  type StudioPluginDefect,
  type StudioPluginDefectCode,
  type StudioPluginValidationScope,
  studioPluginDefectCodeSchema,
  validateStudioPlugin,
} from "./rules/validation.js";
