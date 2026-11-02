import * as z from "zod";

import type { ContextMenu } from "../../chrome/stores/chrome.js";

/**
 * The places a studio lets a plugin put something, and what each one hands over.
 *
 * A closed vocabulary of this package, spelled `<surface>.<region>`. The studio is
 * TypeScript-only, so no other language SDK implements it: it is this package's own, and a
 * plugin manifest (one id, one slot name, one label) names an insertion in this studio. Renaming
 * one breaks every manifest that names it, which is why they are settled here and validated with
 * Zod rather than left as a string.
 *
 * A z.enum rather than a union alias because a manifest can arrive off a wire (a host storing
 * a workspace's enabled plugins in their own database, a settings import), and a slot name that
 * resolves to nothing has to be REFUSED at that boundary rather than silently rendering nowhere.
 *
 * **Panels and the sidenav are deliberately absent.** Both vocabularies are closed `z.enum`s on
 * the shared store (`studioPanelSchema`, `studioContentSchema`), so a contributed panel is not a
 * new render site: it is a change to the store's shape, and to every surface that branches on
 * it. That is a different feature, and it is not this one.
 */
export const studioPluginSlotSchema = z.enum([
  "itinerary.menu",
  "map.contextMenu",
  "map.controls",
  "profile.header",
  "profile.plot",
  "segment.menu",
  "waypoint.menu",
  "zone.menu",
]);

/** One slot a plugin contributes to, derived from {@link studioPluginSlotSchema}. */
export type StudioPluginSlot = z.infer<typeof studioPluginSlotSchema>;

/**
 * StudioPluginItineraryMenuTarget is what the itinerary's three-dots menu hands a contribution.
 *
 * `organizationId` rides along because the gate a plugin most often wants here is the one the
 * package's own Embed item uses (is this itinerary owned by a real organization), and reading
 * it off the store would mean reaching past the seam for a fact the menu already holds.
 */
export interface StudioPluginItineraryMenuTarget {
  readonly itineraryId: string;
  /** The itinerary's owning organization, or null for a personal one. */
  readonly organizationId: string | null;
}

/**
 * StudioPluginMapContextMenuTarget is what the map's right-click menu hands a contribution: the
 * itinerary open behind it, and the WHOLE open menu.
 *
 * The whole {@link ContextMenu} rather than a coordinate, deliberately. Everything a plugin
 * could want at a clicked point (the POIs resolved there, the active overlay's features, the
 * zone under the cursor) is already in that value, and handing over only the coordinate would
 * make every interesting plugin reach past this seam into the store for the rest. A seam a
 * consumer has to work around is a seam that does not hold.
 */
export interface StudioPluginMapContextMenuTarget {
  readonly itineraryId: string | null;
  readonly menu: ContextMenu;
}

/** StudioPluginMapControlsTarget is what the map control rail hands a contribution. */
export interface StudioPluginMapControlsTarget {
  /** The itinerary the controls act on, or null when none is open. */
  readonly itineraryId: string | null;
}

/**
 * StudioPluginProfileTarget is what both elevation-profile regions hand a contribution.
 *
 * One interface for two slots because the two regions answer the same question (which
 * itinerary is being profiled) and differ only in where they draw. A header piece is chrome
 * beside the actions menu; a plot piece is a layer over the curve, positioning itself against
 * the plot the element actually drew.
 */
export interface StudioPluginProfileTarget {
  readonly itineraryId: string | null;
}

/**
 * StudioPluginSegmentMenuTarget is what a segment row's `…` menu hands a contribution.
 *
 * `itineraryId` is nullable because the same row renders for an import DRAFT, whose chain has no
 * server-side itinerary behind it yet. A contribution that needs one gates on it rather than
 * assuming it.
 */
export interface StudioPluginSegmentMenuTarget {
  readonly itineraryId: string | null;
  readonly segmentId: string;
}

/** StudioPluginWaypointMenuTarget is what a waypoint row's `…` menu hands a contribution. */
export interface StudioPluginWaypointMenuTarget {
  readonly itineraryId: string | null;
  readonly waypointId: string;
}

/**
 * StudioPluginZoneMenuTarget is what the zone panel's `…` menu hands a contribution.
 *
 * It carries no itinerary: the zone panel edits a zone, which is a resource of its own and is
 * reached with no itinerary open at all.
 */
export interface StudioPluginZoneMenuTarget {
  readonly zoneId: string;
}

/**
 * StudioPluginSlotTargets maps every slot to what it hands over.
 *
 * A record keyed by the slot union rather than one loose type per slot, and that is the PARITY
 * GATE for this whole file: a name added to {@link studioPluginSlotSchema} with no entry here
 * fails at this declaration, before anything reads it. The alternative, a switch somewhere that
 * resolves a slot to a target, would compile with a slot missing and fail at the render site.
 */
export interface StudioPluginSlotTargets {
  readonly "itinerary.menu": StudioPluginItineraryMenuTarget;
  readonly "map.contextMenu": StudioPluginMapContextMenuTarget;
  readonly "map.controls": StudioPluginMapControlsTarget;
  readonly "profile.header": StudioPluginProfileTarget;
  readonly "profile.plot": StudioPluginProfileTarget;
  readonly "segment.menu": StudioPluginSegmentMenuTarget;
  readonly "waypoint.menu": StudioPluginWaypointMenuTarget;
  readonly "zone.menu": StudioPluginZoneMenuTarget;
}

/**
 * StudioPluginTarget is what a given slot hands a contribution.
 *
 * An indexed access rather than a conditional type, so `StudioPluginTarget<"zone.menu">` resolves
 * to the interface itself, which is what a reader hovering it sees, and what an error message
 * names.
 */
export type StudioPluginTarget<TSlot extends StudioPluginSlot> = StudioPluginSlotTargets[TSlot];
