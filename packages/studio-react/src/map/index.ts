/**
 * `@mountaya/studio-react/map`: the hooks that bind a studio's state to the map it draws on.
 *
 * `@mountaya/elements-react/editor` publishes the map: a canvas, a `MapClient` to issue
 * commands against, and the layer, language and colour hooks that decide what is drawn. This
 * entry is the other half, what makes that map a STUDIO. Every hook here reads the tool bus
 * and the tool context off `StudioProvider`, and every action it takes is a dispatch: a click
 * on a segment, a drag of a waypoint, a terrain switch out of the URL. None of them writes a
 * store or calls the map directly, which is what lets a host route a human's gesture and an
 * agent's tool call through one surface.
 *
 * {@link useStudioMapBindings} mounts every one of them in one call, in the order
 * `MountayaStudio` mounts them, which is how the assembled studio binds its own map. Each stays
 * published for a host that binds a narrower map.
 *
 * They are an entry of their own, and Mantine-free, for the reason the headless entry is: a
 * consumer whose design system draws its own chrome still wants the same edit engines, the same
 * URL contract and the same refusal handling, wired to their own markup. `boundary.test.ts`
 * holds that: this entry's built graph reaches no design system at all.
 *
 * **The map surface is not here.** The context menu and the popups beside it are Mountaya's own
 * chrome over this map, which the assembled studio mounts, and they bring the design system.
 * What this entry publishes is the seam they are written against.
 */

export { useStudioConstraints } from "./hooks/useStudioConstraints.js";
export { useStudioContextMenu } from "./hooks/useStudioContextMenu.js";
export { useStudioEnrichment } from "./hooks/useStudioEnrichment.js";
export {
  type UseStudioItinerarySelectionOptions,
  useStudioItinerarySelection,
} from "./hooks/useStudioItinerarySelection.js";
export { useStudioLayersScope } from "./hooks/useStudioLayersScope.js";
export {
  type UseStudioMapBindingsOptions,
  useStudioMapBindings,
} from "./hooks/useStudioMapBindings.js";
export type {
  PeerDraftSink,
  StudioMapContext,
  StudioMapSeams,
} from "./hooks/useStudioMapEditSeams.js";
export { useStudioMapSync } from "./hooks/useStudioMapSync.js";
export { useStudioOverlay } from "./hooks/useStudioOverlay.js";
export { useStudioOverlayWithdrawal } from "./hooks/useStudioOverlayWithdrawal.js";
export { useStudioPeerDrafts } from "./hooks/useStudioPeerDrafts.js";
export { useStudioPoiLayers } from "./hooks/useStudioPoiLayers.js";
export { useStudioPreviewSync } from "./hooks/useStudioPreviewSync.js";
export {
  LIVE_SEGMENT_THROTTLE_MS,
  useStudioSegmentEditing,
} from "./hooks/useStudioSegmentEditing.js";
export { useStudioSegmentViaPrompt } from "./hooks/useStudioSegmentViaPrompt.js";
export {
  type UseStudioSplitPickingOptions,
  useStudioSplitPicking,
} from "./hooks/useStudioSplitPicking.js";
export { useStudioSuggestionPicking } from "./hooks/useStudioSuggestionPicking.js";
export { useStudioTimestamp } from "./hooks/useStudioTimestamp.js";
export { useStudioUrlState } from "./hooks/useStudioUrlState.js";
export { useStudioWaypointEditing } from "./hooks/useStudioWaypointEditing.js";
export { useStudioZoneEditing } from "./hooks/useStudioZoneEditing.js";
export { useStudioZoneOriginPicking } from "./hooks/useStudioZoneOriginPicking.js";
export {
  type UseStudioZoneSelectionOptions,
  useStudioZoneSelection,
} from "./hooks/useStudioZoneSelection.js";
