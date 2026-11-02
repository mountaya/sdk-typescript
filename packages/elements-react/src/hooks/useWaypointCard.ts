import { useMemo } from "react";

import type {
  UnitFormatOptions,
  Waypoint,
  WaypointCardRow,
  WaypointContactRow,
  WaypointMediaLink,
  WaypointPhotoDetail,
} from "@mountaya/elements/profile";
import {
  amenityName,
  defaultUnits,
  waypointContactRows,
  waypointDeclaresNothing,
  waypointHeadline,
  waypointMediaLinks,
  waypointMediaPhotos,
  waypointPropertyIsLink,
  waypointPropertyValue,
  waypointTimingRows,
} from "@mountaya/elements/profile";

import { type ScopedElementStrings, useMountayaScopedStrings } from "./useMountayaScopedStrings.js";

/** The sections this hook reads. */
const SECTIONS = ["amenities", "waypointCard"] as const;

/** One service a place offers, named for a reader and keyed for a glyph. */
export interface WaypointCardAmenity {
  /** The wire's own value, which `amenityGlyph` turns into the glyph an installed set draws. */
  readonly amenity: string;
  readonly name: string;
}

/** One customer-defined field, rendered according to the format its author declared. */
export interface WaypointCardProperty extends WaypointCardRow {
  /**
   * The address a renderer anchors: the field's value, read past the white space around it.
   *
   * Set only where the author declared the field a `url` and the value is a web address, the
   * two halves `waypointPropertyIsLink` of `@mountaya/elements/profile` asks for. Any other
   * field states no `href`, and a renderer prints its `value` as the text it is.
   */
  readonly href?: string | undefined;
  readonly key: string;
}

/**
 * WaypointCardLink is one media link of a place, with the address a renderer may anchor: the
 * `WaypointMediaLink` of `@mountaya/elements/profile`, under the name the card publishes it.
 *
 * `label` and `url` are the author's own, as written. `url` is text to read and never an
 * address to anchor: the one a renderer links is `href`, which an entry states only where
 * `waypointMediaLinkIsLink` calls it a link, an absolute `http` or `https` address read past
 * the white space around it. Any other entry, a `javascript:` or a `data:` address among them,
 * states no `href`, and a renderer prints its `label` in text.
 */
export type WaypointCardLink = WaypointMediaLink;

/** The place {@link useWaypointCard} derives a card from, and how it words and measures it. */
export interface UseWaypointCardOptions {
  /**
   * Renders the wall-clock spelling of a cut-off.
   *
   * Without it no cut-off is shown: an instant needs a locale and a time zone, which are the
   * application's. The profile and the waypoint table keep the same rule.
   */
  readonly formatCutoffAt?: ((iso: string) => string) | undefined;
  /**
   * Overrides the words this hook resolves, for this call only.
   *
   * Spelled out rather than aliased: the NAME `WaypointCardStrings` belongs to the element, which
   * is what a consumer writes it on. Both resolve the same scope, from the same tuple.
   */
  readonly strings?: ScopedElementStrings<(typeof SECTIONS)[number]> | undefined;
  /**
   * Units and the locale the rows state their figures in.
   *
   * @default `defaultUnits`
   */
  readonly units?: UnitFormatOptions | undefined;
  /** The place: a `Waypoint`, the element shape, and not the wire's own record. */
  readonly waypoint: Pick<Waypoint, "details">;
}

/** What {@link useWaypointCard} derives: everything a card about one place states. */
export interface UseWaypointCardResult {
  readonly amenities: readonly WaypointCardAmenity[];
  readonly contact: readonly WaypointContactRow[];
  /**
   * True when the place states no FACTS at all.
   *
   * The description is deliberately not part of it: a card carries the description in its
   * header and its facts in its body, so a place with a sentence and nothing else has an empty
   * body, which is what this reports.
   */
  readonly empty: boolean;
  /** The author's description, or a sentence assembled from what the place records. */
  readonly headline: string | null;
  /**
   * Every media link the place records, in the author's order: what `waypointMediaLinks` of
   * `@mountaya/elements/profile` answers for the place.
   *
   * An entry is a link only where it states an `href`. See {@link WaypointCardLink}.
   */
  readonly links: readonly WaypointCardLink[];
  /**
   * The photos a renderer may load, in the author's order: what `waypointMediaPhotos` of
   * `@mountaya/elements/profile` answers for the place.
   *
   * Only the photos whose address is a web address by `isWebAddress` of
   * `@mountaya/elements/profile`, each with its `url` read past the white space around it, so
   * every `url` here is one an image source takes. A photo with any other address has nothing
   * to show and is left out, and the place still counts as recording something.
   */
  readonly photos: readonly WaypointPhotoDetail[];
  readonly properties: readonly WaypointCardProperty[];
  readonly timing: readonly WaypointCardRow[];
}

/**
 * useWaypointCard derives everything a card about one place states, and renders nothing.
 *
 * The headless half of {@link WaypointCard}, published for the same reason
 * `useItinerarySegmentRows` is: an application drawing a place its own way wants the same
 * facts resolved the same way (the same order, the same fallbacks, the same units, the same
 * summary sentence when nobody wrote a description) without reimplementing any of it or
 * accepting this package's markup to get it.
 *
 * Everything here is derivation over the waypoint it is handed. It fetches nothing and holds no
 * state, so a caller may call it over a record they already have, over a draft being edited, or
 * over a server-rendered snapshot, and get the same answer for the same input.
 */
export const useWaypointCard = ({
  formatCutoffAt,
  strings,
  units = defaultUnits,
  waypoint,
}: UseWaypointCardOptions): UseWaypointCardResult => {
  const copy = useMountayaScopedStrings(SECTIONS, strings);
  const details = waypoint.details;

  return useMemo(() => {
    const amenities = (details?.amenities ?? []).map((amenity) => ({
      amenity,
      name: amenityName(copy.amenities, amenity),
    }));

    const properties = (details?.properties ?? []).map(
      (property): WaypointCardProperty => ({
        ...(waypointPropertyIsLink(property) ? { href: property.value.trim() } : {}),
        key: property.key,
        label: property.label,
        value: waypointPropertyValue(property, units, formatCutoffAt),
      }),
    );

    return {
      amenities,
      contact: waypointContactRows(details, copy),
      empty: waypointDeclaresNothing(details),
      headline: waypointHeadline(details, copy, units, formatCutoffAt),
      // An address reaches an `href` or an image source only where the elements' rules call it
      // a web address, and then as they read it: past the white space around it.
      links: waypointMediaLinks(details),
      photos: waypointMediaPhotos(details),
      properties,
      timing: waypointTimingRows(details, copy, units, formatCutoffAt),
    };
  }, [copy, details, formatCutoffAt, units]);
};
