/**
 * The things a waypoint can say about itself, in the order a reader asks about them.
 *
 * The vocabulary, the order, the glyph each section wears and the words each is headed with:
 * one list, read by the list of sections a surface draws, the fields table beside it and the
 * label lookup beside them, so a section cannot appear in one and be missing from another. It
 * names no framework, so a second language renders its own list against the same sections in
 * the same order.
 */

import type { UiGlyph } from "@mountaya/elements/icons";

import type { StudioStrings } from "../../strings/index.js";

/**
 * WAYPOINT_SECTIONS is the order a waypoint is described in, and the glyph each section wears.
 *
 * The order is the order a reader asks about a waypoint: what it IS (its name, its line and its
 * mark), then what is HERE, WHEN it can be used, how to REACH it, what it SHOWS, and finally
 * whatever else the author needs to say about it.
 *
 * One list, read by the list of sections a surface draws and by the fields table beside it, and
 * the vocabulary {@link WaypointEditorSection} is read off it, so a section cannot appear in one
 * and be missing from the other.
 */
export const WAYPOINT_SECTIONS = [
  { glyph: "appearance", id: "appearance" },
  { glyph: "amenities", id: "amenities" },
  { glyph: "timing", id: "timing" },
  { glyph: "contact", id: "contact" },
  { glyph: "media", id: "media" },
  { glyph: "properties", id: "properties" },
] as const satisfies readonly { glyph: UiGlyph; id: string }[];

/**
 * WaypointEditorSection names one thing a waypoint can say about itself, read off
 * {@link WAYPOINT_SECTIONS}.
 *
 * The vocabulary rather than a list of strings, because every surface that groups this editor
 * reads it (the list of sections, the fields table beside it, the label lookup beside them) and a
 * surface that spelled its own section names would be one whose "Services" heading counted
 * something slightly different from the one beside it.
 *
 * `appearance` is what a waypoint IS: its name, the line under it, and the mark it wears. An
 * author renaming a waypoint and an author recolouring it are the same author on the same pass, so
 * the two are one section.
 */
export type WaypointEditorSection = (typeof WAYPOINT_SECTIONS)[number]["id"];

/**
 * waypointSectionLabel resolves one section to the words it is headed with.
 *
 * A TABLE rather than a lookup by path, on `confirmSentence`'s precedent: a key renamed in the
 * bundle is a compile error here, naming the section that lost its heading, instead of a blank
 * tab in front of a reader.
 */
export const waypointSectionLabel = (
  words: Pick<StudioStrings, "waypointDetails">,
  id: WaypointEditorSection,
): string => {
  const copy = words.waypointDetails;

  switch (id) {
    case "amenities":
      return copy.amenitiesSection;
    case "appearance":
      return copy.appearanceSection;
    case "contact":
      return copy.contactSection;
    case "media":
      return copy.mediaSection;
    case "properties":
      return copy.propertiesSection;
    case "timing":
      return copy.timingSection;
  }
};
