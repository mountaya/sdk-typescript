/**
 * Filtering a waypoint table by the services its places offer: the chips a reader presses, and
 * the rows a choice of them leaves.
 *
 * The chips are a vocabulary the table derives from the itinerary it shows, so a reader who never
 * sees the list of services can still filter by them. It renders nothing.
 */

import { numberFormat } from "./intl.js";
import type { WaypointDetails } from "./sections.js";
import { amenityName } from "./waypointCard.js";

/** The services a table can be filtered by, and the rows a choice of them leaves. */
export interface AmenityFilter<T> {
  /** Each service the places offer, once, ordered by the reader's name for it. */
  readonly available: readonly string[];
  /** The rows offering every service picked, in their order. */
  readonly shown: readonly T[];
}

/**
 * amenityFilter answers the chips a waypoint table offers and the rows a choice of them leaves.
 *
 * A chip stands for each service any place offers, once, sorted by the reader's name for it in
 * the reader's locale, so a filter row does not reshuffle itself between itineraries. A row stays
 * only where its place offers every service picked: a reader picking water and a hot meal is
 * asking where they can have both, and no service picked leaves every row.
 *
 * @param rows The table's rows, in their order.
 * @param picked The services picked.
 * @param names The reader's name for each service, keyed by the wire's own vocabulary; a service
 *   with none is named by its own value.
 * @param locale The reader's locale, which the names are collated in. A tag `Intl` cannot read is
 *   read as the formatters read it.
 * @returns The chips and the rows left.
 */
export const amenityFilter = <
  T extends { readonly details?: Pick<WaypointDetails, "amenities"> | undefined },
>(
  rows: readonly T[],
  picked: readonly string[],
  names: Readonly<Record<string, string>>,
  locale: string,
): AmenityFilter<T> => {
  const offered = new Set(rows.flatMap((row) => row.details?.amenities ?? []));
  // The tag the formatters read the locale as, since `Intl` refuses a string that is no tag:
  // `fr_CA` collates as `fr-CA`, as it formats.
  const collation = numberFormat(locale).resolvedOptions().locale;

  return {
    available: [...offered].sort((a, b) =>
      amenityName(names, a).localeCompare(amenityName(names, b), collation),
    ),
    shown:
      picked.length === 0
        ? rows
        : rows.filter((row) => {
            const services = row.details?.amenities ?? [];

            return picked.every((amenity) => services.includes(amenity));
          }),
  };
};

/**
 * toggleAmenity answers the services picked after a reader presses a service's chip: the service
 * taken out where it was picked, and added at the end of the choice where it was not.
 *
 * @param picked The services picked before the press.
 * @param amenity The service whose chip was pressed.
 * @returns The services picked after it.
 */
export const toggleAmenity = (picked: readonly string[], amenity: string): string[] =>
  picked.includes(amenity) ? picked.filter((entry) => entry !== amenity) : [...picked, amenity];
