import { act, type RenderResult, render } from "@testing-library/react";
import type { Geometry, Position } from "geojson";
import { type ReactNode, useId, useMemo } from "react";

import type { MountayaMap } from "@mountaya/elements";
import type { ItinerarySource, ItineraryWithDetails } from "@mountaya/elements/data";
import {
  haversineMeters,
  type ItineraryCharacteristics,
  type Waypoint,
} from "@mountaya/elements/profile";

import {
  ItineraryProfile,
  type ItineraryProfileProps,
} from "../src/elements/components/ItineraryProfile.js";
import {
  MountayaElementsProvider,
  type MountayaElementsProviderProps,
} from "../src/headless/providers/MountayaElementsProvider.js";

/**
 * An itinerary, assembled from the pieces a test wants to reason about.
 *
 * `ItineraryProfile` resolves everything it draws from one itinerary (the geometry, the
 * server's figures, the chain and the places all arrive together), so a test that wants a
 * particular curve under a particular set of pins states them here and hands the element an
 * id. There is no shorter way in on purpose: a prop accepting bare geometry would be a second
 * source the element had to reconcile against the first.
 *
 * Outside `src` because `src` is not a build artefact here: it ships in the tarball and
 * resolves under the `@mountaya/source` condition, so a harness living in it would be a published
 * module importing a devDependency. `src/boundary.test.ts` is what says so, and it says it by
 * scanning `src`; this file is test-only material and belongs where the tarball never looks.
 */

/**
 * The coordinate a given distance along a polyline.
 *
 * The inverse of what the element does to a waypoint: a test states a place at 450 m because
 * that is what the assertion is about, and the itinerary has to carry the POINT the element
 * will project back to 450 m. Each span is measured with `haversineMeters`, the formula the
 * element measures an itinerary with. Linear within a segment, which is exact for the straight
 * fixture routes these suites use.
 */
const pointAtDistance = (coordinates: readonly Position[], distance: number): [number, number] => {
  let travelled = 0;

  for (let index = 1; index < coordinates.length; index++) {
    const from = coordinates[index - 1] ?? [];
    const to = coordinates[index] ?? [];
    const span = haversineMeters(from, to);

    if (travelled + span >= distance) {
      const ratio = span === 0 ? 0 : (distance - travelled) / span;
      const [fromLongitude = 0, fromLatitude = 0] = from;
      const [toLongitude = 0, toLatitude = 0] = to;

      return [
        fromLongitude + (toLongitude - fromLongitude) * ratio,
        fromLatitude + (toLatitude - fromLatitude) * ratio,
      ];
    }

    travelled += span;
  }

  const [longitude = 0, latitude = 0] = coordinates.at(-1) ?? [];

  return [longitude, latitude];
};

/** One leg of the fixture: its geometry, and optionally what the chips should say about it. */
interface FixtureLeg {
  readonly geojson: Geometry;
  readonly id: string;
  readonly name?: string;
  readonly mode?: string;
  readonly color?: string;
}

interface ItineraryFixture {
  /** The route, as one leg. Ignored when `legs` is given. */
  readonly route?: Geometry | null;
  /** The authored chain, when a test is about the chips rather than the curve. */
  readonly legs?: readonly FixtureLeg[];
  /**
   * The places, stated the way a test thinks about them.
   *
   * A `distance` is turned into the point at that distance along the route, because that is
   * what the wire carries and what the element projects back. A `lngLat` is passed through.
   */
  readonly places?: readonly Waypoint[];
  /** The server's own figures, for the tests about an override winning over the derived one. */
  readonly characteristics?: ItineraryCharacteristics;
}

/** Every line vertex of a geometry, in document order, for the distance→point inversion. */
const verticesOf = (geometry: Geometry | null | undefined): Position[] => {
  if (geometry === undefined || geometry === null) {
    return [];
  }

  if (geometry.type === "LineString") {
    return geometry.coordinates;
  }

  if (geometry.type === "MultiLineString") {
    return geometry.coordinates.flat();
  }

  if (geometry.type === "GeometryCollection") {
    return geometry.geometries.flatMap(verticesOf);
  }

  return [];
};

/**
 * itineraryFixture builds the itinerary a fake source hands back.
 *
 * The casts are at this boundary and nowhere else: `ItineraryWithDetails` is the whole wire
 * resource and a test that had to satisfy every required field would be stating forty values
 * to assert one.
 */
export const itineraryFixture = (fixture: ItineraryFixture): ItineraryWithDetails => {
  const legs: readonly FixtureLeg[] =
    fixture.legs ??
    (fixture.route === undefined || fixture.route === null
      ? []
      : [{ geojson: fixture.route, id: "leg", name: "Route" }]);

  const vertices = verticesOf(
    legs.length === 1
      ? legs[0]?.geojson
      : { geometries: legs.map((leg) => leg.geojson), type: "GeometryCollection" },
  );

  /**
   * The server's figures, written where the fold reads them.
   *
   * `itineraryCharacteristics` sums the CHAIN's stored metrics under their wire names (it
   * never looks at the itinerary's own fields), so a fixture stating "the server says the
   * ascent is 1,234" has to say it on a segment, spelled `ascent`, `gradient_max` and the
   * rest. Only the first leg carries them, because a sum over one leg is that leg.
   */
  const stated = fixture.characteristics ?? {};
  const wireFigures = {
    altitude_max: stated.altitudeMax ?? null,
    altitude_min: stated.altitudeMin ?? null,
    ascent: stated.ascent ?? null,
    descent: stated.descent ?? null,
    distance: stated.distance ?? null,
    duration: stated.duration ?? null,
    gradient_max: stated.slopeMax ?? null,
    gradient_min: stated.slopeMin ?? null,
  };

  return {
    // Present and empty, never absent: `itinerarySegments` folds groups over the chain and
    // reads their length unguarded, so an itinerary without the key throws during render.
    groups: [],
    id: "fixture",
    segments: legs.map((leg, position) => ({
      ...(position === 0 ? wireFigures : {}),
      color: leg.color ?? null,
      description: null,
      geojson: leg.geojson,
      id: leg.id,
      mode: leg.mode ?? "linestring",
      name: leg.name ?? null,
      position,
    })),
    waypoints: (fixture.places ?? []).map((place, position) => ({
      // The enrichment, put BACK on the wire shape it was adapted off.
      //
      // A place is stated here the way an element reads one, and `itineraryWaypoints` is what
      // turns a stored waypoint into that, so a fixture feeding the element through its own
      // resource path has to invert the mapping, snake_case and explicit nulls included. Left
      // out, every badge, cut-off and detail panel in these suites asserts against an itinerary
      // that silently declares nothing.
      amenities: place.details?.amenities ?? [],
      contact: nullify(place.details?.contact, {
        address: null,
        booking_url: null,
        email: null,
        opening_hours: null,
        phone: null,
        website: null,
      }),
      media: nullify(place.details?.media, { links: null, photos: null }),
      properties: place.details?.properties ?? null,
      timing: nullify(place.details?.timing, {
        cutoff_at: null,
        stop_duration: null,
      }),
      color: place.color ?? null,
      description: place.details?.description ?? null,
      geojson: {
        geometries: [
          {
            // `Waypoint` is a union: a place is stated at a distance OR on a coordinate. The
            // wire only carries the coordinate, so the distance form is inverted here, which
            // is the whole reason this module computes points along the route.
            coordinates:
              "lngLat" in place ? place.lngLat : pointAtDistance(vertices, place.distance),
            type: "Point",
          },
        ],
        type: "GeometryCollection",
      },
      icon: place.glyph ?? null,
      id: place.id,
      name: place.name ?? null,
      position,
    })),
  } as unknown as ItineraryWithDetails;
};

/**
 * Rebuilds one wire sub-object from the element-shaped one a fixture states.
 *
 * The wire spells an absent field as an explicit null and names it in snake_case; the element
 * shape omits it and names it in camelCase. `base` supplies the null skeleton, and the source's
 * own camelCase keys are folded onto it by name, so a fixture stating `{ stopDuration: 900 }`
 * produces the five-key object the API would actually have sent.
 */
const nullify = <T extends object>(source: object | undefined, base: T): T | null => {
  if (source === undefined) {
    return null;
  }

  // `object` in, index signature out. The element-shaped detail types are interfaces, and an
  // interface is not assignable to `Record<string, unknown>`: TypeScript will not assume a
  // declared shape has no other keys. Widening at the one point that walks the keys keeps the
  // parameter honest about what a caller may pass.
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [key, value] of Object.entries(source)) {
    out[key.replace(/[A-Z]/g, (upper) => `_${upper.toLowerCase()}`)] = value;
  }

  return out as T;
};

/** A client that answers with one itinerary, however it is asked. */
const itinerarySource = (fixture: ItineraryFixture): ItinerarySource => {
  const itinerary = itineraryFixture(fixture);

  return {
    studio: { itineraries: { getItinerary: async () => ({ data: itinerary }) } },
  };
};

/* -------------------------------------------------------------------------------------- */

/**
 * The element under test, driven the only way it can be driven: by id.
 *
 * A suite states the curve, the places and the figures it wants to reason about; this stands
 * up a client that answers with exactly that itinerary and hands the element its id, because
 * the element takes no geometry from a caller.
 *
 * The id comes from `useId`, which is per-instance and stable across re-renders: exactly the
 * shape this needs. `useItineraryResource` caches by id in module scope and never evicts, so a
 * shared id would serve the first test's itinerary to every test after it, while an id that
 * changed on re-render would refetch under a test that is asserting the opposite.
 */
export const Profile = ({
  characteristics,
  legs,
  map = null,
  places,
  route,
  strings,
  ...props
}: ItineraryFixture &
  Omit<ItineraryProfileProps, "itineraryId"> & {
    readonly map?: MountayaMap | null;
    readonly strings?: MountayaElementsProviderProps["strings"];
  }) => {
  const id = useId();
  const client = useMemo(
    () => itinerarySource({ characteristics, legs, places, route }),
    [characteristics, legs, places, route],
  );

  return (
    <MountayaElementsProvider client={client} map={map} strings={strings}>
      <ItineraryProfile itineraryId={id} {...props} />
    </MountayaElementsProvider>
  );
};

/**
 * flush settles the resource the element resolves in an effect.
 *
 * One microtask: the fake source's promise is already resolved, so the only thing outstanding
 * is React applying the state it sets. Wrapped in `act` so the re-render is flushed with it.
 */
export const flush = async (): Promise<void> => {
  await act(async () => {
    await Promise.resolve();
  });
};

/** render, then settle. Every mount in these suites resolves an itinerary. */
export const mount = async (node: ReactNode): Promise<RenderResult> => {
  const result = render(node);
  await flush();

  return result;
};

/** rerender, then settle: the same contract as {@link mount}, for a test that re-renders. */
export const remount = async (
  rerender: RenderResult["rerender"],
  node: ReactNode,
): Promise<void> => {
  rerender(node);
  await flush();
};
