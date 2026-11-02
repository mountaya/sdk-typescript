import type { ItineraryWaypoint } from "@mountaya/elements/data";

import type { WaypointIcon } from "../../rules/types.js";
import { patchFromDraft, type WaypointDetailsDraft } from "./detailsDraft.js";

/**
 * WaypointPreviewFields are the parts of a waypoint edit in progress that a preview is built from:
 * the details draft, and the identity fields a waypoint editor holds beside it.
 *
 * A binding's own editor state satisfies it structurally when it carries these members, so a
 * caller hands its editor over as it is.
 */
export interface WaypointPreviewFields {
  /** The colour the mark is drawn in. */
  readonly color: string;
  /** The free-text line as typed. A blank one previews as no description. */
  readonly description: string;
  /** The details draft: everything that is not the waypoint's identity. */
  readonly draft: WaypointDetailsDraft;
  /**
   * The glyph the mark is drawn with, or null for none, which draws and names as the default icon.
   */
  readonly icon: WaypointIcon | null;
  /**
   * The name as typed. A blank one previews as unnamed, which is how the waypoint is auto-named.
   */
  readonly name: string;
}

/**
 * previewWaypoint builds the waypoint as it WILL BE once an edit in progress is saved, in the wire
 * shape a read-only card renders.
 *
 * A waypoint editor shows the author the card a visitor meets, live, beside the fields being
 * filled. Mounting that same card over this value is what makes the preview a mirror rather than
 * a second rendering, so what the author approves is what ships.
 *
 * It projects through {@link patchFromDraft} rather than reading the draft field by field, and
 * that is the decision here. The draft's vocabulary and the wire's differ on purpose (a cleared
 * field is `""` in one and `null` in the other, and a half-typed photo row is kept by one and
 * dropped by the other), so a preview assembled independently would show rows the save is about
 * to discard. Routing through the same projection makes the preview wrong only where the save
 * would be.
 *
 * Every member the patch leaves out is defaulted, because the two vocabularies disagree about
 * absence too: the tool input spells "not sent" as an optional member, and the wire type a
 * renderer reads spells "not set" as an explicit null. `cutoff_at` is the one member restated:
 * the tool takes an RFC 3339 string, which is what a caller can serialise, while the wire type
 * carries a `Date`. The draft holds the `Date`, so the preview puts it back rather than parsing
 * the string the projection printed. Every member the edit does not touch (the id, the geometry,
 * the revision) is the saved waypoint's own.
 *
 * @throws {MountayaElementsError} When the draft's cut-off is an invalid `Date`, as
 * {@link patchFromDraft} does: a preview of a draft the save would refuse shows no card for it.
 */
export const previewWaypoint = (
  waypoint: ItineraryWaypoint,
  fields: WaypointPreviewFields,
): ItineraryWaypoint => {
  const patch = patchFromDraft(fields.draft);
  const description = fields.description.trim();
  const name = fields.name.trim();

  return {
    ...waypoint,
    amenities: patch.amenities ?? [],
    color: fields.color,
    contact: patch.contact ?? null,
    description: description === "" ? null : description,
    icon: fields.icon,
    media: patch.media ?? null,
    name: name === "" ? null : name,
    properties: patch.properties ?? null,
    timing: patch.timing == null ? null : { ...patch.timing, cutoff_at: fields.draft.cutoffAt },
  };
};
