// The conformance runners for the renderer-free rules of `@mountaya/elements`: units, geodesy,
// the camera's maths, the profile, style, layers, icons, search, time zones and navigation.
//
// `scripts/conformance.test.mjs` spreads this object into its `RUNNERS`, so a capability whose
// runner lives here is covered exactly as one written there: an id the registry declares and no
// runner answers fails that suite, and a runner here for an id the registry dropped fails it too.
//
// A runner takes `{ fixtureBody, input, name }` (the whole fixture, one case's input, that case's
// name) and returns what the case expects, rebuilt from `input` alone: a runner that ignored its
// input would pass against any file. It imports what it drives inside its own body, so a case
// that fails names the rule and not a module that failed to load.
import { expect } from "vitest";

import { wordOf } from "./conformanceWords.mjs";

/**
 * The waypoint copy the summary fixture is written against, built from the fixture.
 *
 * Supplied by the caller in the real API, so the fixture states the word a summary uses for a
 * place that is equipped and a TEMPLATE for each timing clause, and each SDK renders them its
 * own way. Every word a case's expectation holds is read from the file, so a template changed in
 * `schemas` reaches this runner, and only the members a summary reads are supplied: a label the
 * card prints elsewhere arriving in a summary would print as `undefined` and fail the case.
 */
const waypointCopy = (fixtureBody) => {
  const { amenities, summary } = fixtureBody.copy;

  // A template holds one placeholder, which the clause's value takes the place of.
  const clause = (template) => {
    expect(template, "a template with one placeholder").toMatch(/^[^{}]*\{[a-z]+\}[^{}]*$/);

    return (value) => template.replace(/\{[a-z]+\}/, () => value);
  };

  expect(amenities, "the word for a place that is equipped").toBeTypeOf("string");

  return {
    amenities: {},
    waypointCard: {
      amenities,
      summary: {
        cutoffAt: clause(summary.cutoffAt),
        openingHours: clause(summary.openingHours),
        stop: clause(summary.stop),
      },
    },
  };
};

/** One runner per capability id, keyed as `sdk/registry.yaml` in `mountayaapp/schemas` spells it. */
export const geoRunners = {
  "geo.units.convert": async ({ input }) => {
    const units = await import("@mountaya/elements/units");

    const conversions = {
      // An angle has no quantity-typed conversion: it is one multiplication by the published
      // factor for its direction.
      angle: (value, from, to) => {
        const factors = {
          "degree radian": units.DEGREES_TO_RADIANS,
          "radian degree": units.RADIANS_TO_DEGREES,
        };

        return value * wordOf(factors, `${from} ${to}`, "the angle's direction");
      },
      data: units.convertDataSize,
      duration: units.convertDuration,
      length: units.convertLength,
      proportion: units.convertProportion,
      speed: units.convertSpeed,
      temperature: units.convertTemperature,
    };

    return wordOf(conversions, input.quantity, "the quantity")(input.value, input.from, input.to);
  },

  "geo.units.slope": async ({ input }) => {
    const { convertSlope } = await import("@mountaya/elements/units");

    return convertSlope(input.value, input.from, input.to);
  },

  "geo.geodesy.haversine": async ({ input }) => {
    const { haversineMeters } = await import("@mountaya/elements/profile");

    return haversineMeters(input.a, input.b);
  },

  "geo.terrain.slope-aspect": async ({ input }) => {
    const { slopeAspectFromNeighbours } = await import("@mountaya/elements/geo");

    return slopeAspectFromNeighbours(input.neighbours, input.latitude, input.spacingDegrees);
  },

  "geo.format.lnglat": async ({ input }) => {
    const { formatLngLat } = await import("@mountaya/elements/geo");

    return formatLngLat(input.position);
  },

  "geo.corridor.distance-to-segment": async ({ input }) => {
    const { distanceToSegmentMeters } = await import("@mountaya/elements/geo");

    return distanceToSegmentMeters(input.point, input.start, input.end);
  },

  "geo.camera.zoom-bounds": async ({ input }) => {
    const { effectiveZoomBounds } = await import("@mountaya/elements/geo");

    return effectiveZoomBounds(input);
  },

  "geo.camera.max-bounds-longitudes": async ({ input }) => {
    const { maxBoundsLongitudes } = await import("@mountaya/elements/geo");

    return maxBoundsLongitudes(input.west, input.east);
  },

  "geo.boundaries.select": async ({ input }) => {
    const { selectBoundary } = await import("@mountaya/elements/geo");

    return selectBoundary(input.boundaries, input.center)?.name ?? null;
  },

  "geo.camera.max-bounds-refusal": async ({ input }) => {
    // The rule both map engines refuse a lock through, which no entry point publishes. The class
    // is the elements family's, which the contract's ladder does not name, so the answer is
    // whether the lock is refused.
    const { refuseMaxBoundsWithNoArea } = await import(
      "../../packages/elements/src/geo/rules/camera.ts"
    );
    const { MountayaElementsError } = await import("@mountaya/elements/errors");

    try {
      refuseMaxBoundsWithNoArea(input.edges, input.edges);

      return false;
    } catch (error) {
      expect(error).toBeInstanceOf(MountayaElementsError);

      return true;
    }
  },

  "geo.camera.zoom-altitude": async ({ input }) => {
    const camera = await import("@mountaya/elements/camera");

    return input.zoom === undefined
      ? camera.altitudeToZoom(input.altitudeMeters, input.latitude)
      : {
          altitudeMeters: camera.zoomToAltitude(input.zoom, input.latitude),
          groundMetersPerPixel: camera.groundMetersPerPixel(input.zoom, input.latitude),
        };
  },

  "geo.camera.pixel-padding": async ({ input }) => {
    const { boundsWithPixelPadding } = await import("@mountaya/elements/geo");

    return boundsWithPixelPadding(input.bounds, input.padding, input.zoom, input.centerLatitude);
  },

  "geo.camera.route-geometry": async ({ input, name }) => {
    const camera = await import("@mountaya/elements/camera");

    if (name === "length") return camera.routeLengthMeters(input.line);
    if (name === "cumulative") return camera.cumulativeMeters(input.line);
    if (input.meters !== undefined) return camera.pointAtMeters(input.line, input.meters);

    return camera.bearingDegBetween(input.a, input.b);
  },

  "geo.camera.itinerary-route": async ({ input }) => {
    const { itineraryToRouteGeometry } = await import("@mountaya/elements/camera");
    // An itinerary holding the case's segments and nothing the rule reads besides: each segment's
    // geometry is the GeometryCollection the wire carries it in.
    const itinerary = {
      segments: input.segments.map(({ geometries, id, position }) => ({
        geojson: { geometries, type: "GeometryCollection" },
        id,
        position,
      })),
    };

    return itineraryToRouteGeometry(itinerary, input.segmentId);
  },

  "geo.camera.route-content": async ({ input }) => {
    const { sameRouteContent } = await import("@mountaya/elements/camera");

    return sameRouteContent(input.a, input.b);
  },

  "geo.camera.swept-viewports": async ({ input }) => {
    const { capturesSweptViewports } = await import("@mountaya/elements/camera");

    return capturesSweptViewports(input.swept, input.captured);
  },

  "geo.camera.ground-meters": async ({ input }) => {
    // The rule a frame's distance is read through, which no entry point publishes on its own.
    const { routeGroundMeters } = await import("../../packages/elements/src/camera/rules/route.ts");

    return routeGroundMeters(input.jumps === undefined ? { line: input.line } : input);
  },

  "geo.profile.elevation-series": async ({ fixtureBody, input }) => {
    const { buildElevationSeries } = await import("@mountaya/elements/profile");

    // The ceiling the fixture declares is the one a series is thinned to where its caller names
    // none: a line one vertex over it comes back at exactly the ceiling with both ends kept. The
    // line climbs a meter a vertex from zero, so an elevation names the vertex it was read at.
    const ceiling = fixtureBody.constants.maxPoints;
    const overTheCeiling = buildElevationSeries({
      coordinates: Array.from({ length: ceiling + 1 }, (_, vertex) => [vertex / 1000, 45, vertex]),
      type: "LineString",
    }).points;

    expect(overTheCeiling.length, "the declared ceiling").toBe(ceiling);
    expect(
      [overTheCeiling[0].elevation, overTheCeiling[ceiling - 1].elevation],
      "both ends are kept",
    ).toStrictEqual([0, ceiling]);

    return input.maxPoints === undefined
      ? buildElevationSeries(input.geometry)
      : buildElevationSeries(input.geometry, input.maxPoints);
  },

  "geo.profile.totals": async ({ input }) => {
    const { profileTotals } = await import("@mountaya/elements/profile");

    return profileTotals(input.series);
  },

  "geo.profile.slope-ramp": async ({ input }) => {
    const { classifySteepness, slopeRampColor } = await import("@mountaya/elements/profile");

    return { color: slopeRampColor(input.degrees), steepness: classifySteepness(input.degrees) };
  },

  "geo.profile.unit-formatting": async ({ input, name }) => {
    const profile = await import("@mountaya/elements/profile");
    const kind = name.split("-")[0];
    const format = {
      distance: profile.formatDistance,
      duration: profile.formatDuration,
      elevation: profile.formatElevation,
      slope: profile.formatSlope,
      speed: profile.formatSpeed,
      temperature: profile.formatTemperature,
    }[kind];

    expect(format, `no formatter for ${name}`).toBeTypeOf("function");

    return format(input.value, input.units);
  },

  "geo.profile.committed-pace": async ({ input }) => {
    const { committedPaceOf } = await import("@mountaya/elements/profile");

    return committedPaceOf(input.segments);
  },

  "geo.profile.split-duration": async ({ input }) => {
    const { splitDuration } = await import("@mountaya/elements/profile");

    return splitDuration(input.seconds);
  },

  "geo.profile.waypoint-summary": async ({ fixtureBody, input }) => {
    const profile = await import("@mountaya/elements/profile");
    const copy = waypointCopy(fixtureBody);
    // The caller's own formatter for a cut-off instant, which only a caller can write, since a
    // wall-clock time needs the reader's zone. A case states the moment it answers, and a case
    // that states none is a caller with no formatter. It is handed the instant as the place
    // records it.
    const formatCutoffAt =
      input.cutoffMoment === undefined
        ? undefined
        : (instant) => {
            expect(instant, "the formatter is handed the place's own cut-off").toBe(
              input.details.timing.cutoffAt,
            );

            return input.cutoffMoment;
          };

    return {
      declaresNothing: profile.waypointDeclaresNothing(input.details),
      headline: profile.waypointHeadline(input.details, copy, fixtureBody.units, formatCutoffAt),
      summary: profile.waypointSummary(input.details, copy, fixtureBody.units, formatCutoffAt),
    };
  },

  "geo.profile.web-address": async ({ input }) => {
    const profile = await import("@mountaya/elements/profile");
    // The words a contact's web addresses are labelled with. No other member is read for a
    // contact that states a website and a booking address alone.
    const copy = { amenities: {}, waypointCard: { booking: "Booking", website: "Website" } };
    const rows = profile.waypointContactRows(
      { contact: { bookingUrl: input.address, website: input.address } },
      copy,
    );
    // What a card states of the place's media: the link it anchors and the photo it loads.
    const media = {
      media: { links: [{ label: "Page", url: input.address }], photos: [{ url: input.address }] },
    };
    const links = profile.waypointMediaLinks(media);
    const photos = profile.waypointMediaPhotos(media);
    // One rule for every address a card links, so each surface is held to one answer.
    const linked = [
      ...rows.map((row) => row.href !== undefined),
      profile.waypointPropertyIsLink({
        format: "url",
        key: "page",
        label: "Page",
        value: input.address,
      }),
      profile.waypointMediaLinkIsLink({ label: "Page", url: input.address }),
      ...links.map((link) => link.href !== undefined),
      photos.length === 1,
    ];
    expect(rows, "a row for the website and one for the booking address").toHaveLength(2);
    expect(links, "a media link is a line of the card whether or not it is anchored").toHaveLength(
      1,
    );
    expect(new Set(linked).size, "every surface gives the address one answer").toBe(1);
    // An address that is linked is anchored as it reads past its white space, and by no other.
    for (const anchored of [...rows, ...links]) {
      expect(anchored.href ?? input.address.trim(), "the href of a linked address").toBe(
        input.address.trim(),
      );
    }
    for (const photo of photos) {
      expect(photo.url, "the address of a photo a card loads").toBe(input.address.trim());
    }

    return { accepted: profile.isWebAddress(input.address), linked: linked[0] };
  },

  "geo.style.segment-colors": async ({ input }) => {
    const style = await import("@mountaya/elements/style");

    if (input.count !== undefined) {
      return style.assignDistinctColors(input.count, input.reserved);
    }

    return input.palette === undefined
      ? style.segmentColorAt(input.index)
      : style.segmentColorAt(input.index, input.palette);
  },

  "geo.style.label-language": async ({ input }) => {
    const { clampMapLanguage } = await import("@mountaya/elements/i18n");

    return clampMapLanguage(input.tag);
  },

  "geo.layers.order": async ({ input }) => {
    const { rankForTileLayer } = await import("@mountaya/elements/layers");

    return rankForTileLayer(input.layer);
  },

  "geo.icons.glyph-parse": async ({ input }) => {
    const { parseGlyph } = await import("@mountaya/elements/icons");

    return parseGlyph(input.markup);
  },

  "geo.icons.resolution": async ({ input }) => {
    const icons = await import("@mountaya/elements/icons");

    return input.amenity === undefined
      ? icons.waypointIconImageId(input.icon, input.color)
      : icons.amenityGlyph(input.amenity);
  },

  "geo.search.highlight": async ({ input }) => {
    const { highlightRanges, splitByRanges } = await import("@mountaya/elements/search");

    // The parts a row draws, rather than the index pairs it carries: a part is a run of the
    // title, which means the same in every language, where an index counts that language's units.
    return splitByRanges(input.title, highlightRanges(input.title, input.query));
  },

  "geo.format.locale-services": async ({ fixtureBody, input }) => {
    const { dateTimeFormat, numberFormat } = await import("@mountaya/elements/profile");

    const kinds = {
      // The fixture names the instant and the zone as constants rather than per case, so every
      // date case renders the SAME moment and a difference between two of them is the locale's.
      dateTime: () =>
        dateTimeFormat(input.locale, {
          ...input.options,
          timeZone: fixtureBody.constants.timeZone,
        }).format(new Date(fixtureBody.constants.referenceDate)),
      number: () => numberFormat(input.locale, input.options ?? {}).format(input.value),
    };

    return wordOf(kinds, input.kind, "the kind")();
  },

  "geo.timezone.viewport": async ({ input }) => {
    const { timezoneViewport } = await import("@mountaya/elements/timezone");

    return timezoneViewport(input.timeZone);
  },

  "geo.longitude.wrap": async ({ input, name }) => {
    const geo = await import("@mountaya/elements/geo");

    if (name.startsWith("wrap-")) return geo.wrapLongitude(input.longitude);
    if (name.startsWith("past-range-")) return geo.wrapLongitudePastRange(input.longitude);

    return geo.longitudeDelta(input.from, input.to);
  },

  "geo.corridor.meters-to-route": async ({ input }) => {
    const { metersToRoute } = await import("@mountaya/elements/geo");
    const meters = metersToRoute(input.point, input.lines);

    // JSON carries no infinity: the fixture writes no segment to measure to as null.
    return Number.isFinite(meters) ? meters : null;
  },

  "geo.camera.bounds-of": async ({ input }) => {
    const { boundsOf } = await import("@mountaya/elements/geo");

    return boundsOf(input.geometries);
  },

  "geo.camera.normalize-bounding-box": async ({ input }) => {
    const { normalizeBoundingBox } = await import("@mountaya/elements/geo");

    return normalizeBoundingBox(input.bounds);
  },

  "geo.search.viewport-bounds": async ({ input }) => {
    const { viewportBoundsFrom } = await import("@mountaya/elements/geo");

    return viewportBoundsFrom(input.center, input.zoom);
  },

  "geo.profile.climbs": async ({ input }) => {
    const profile = await import("@mountaya/elements/profile");

    if (input.points === undefined) {
      return profile.climbCategoryFor(input.lengthMeters, input.avgGradePercent);
    }

    // A route point also states where it stands and which segment it belongs to, which no climb
    // reads.
    return profile.detectClimbs(
      input.points.map((point) => ({ ...point, lat: 0, lng: 0, segmentId: "segment" })),
    );
  },

  "geo.profile.range-totals": async ({ input }) => {
    const { cumulativeElevation, rangeTotals } = await import("@mountaya/elements/profile");

    return rangeTotals(input.series, cumulativeElevation(input.series.points), input.range);
  },

  "geo.profile.resolve-waypoints": async ({ input }) => {
    const { resolveWaypoints } = await import("@mountaya/elements/profile");

    return resolveWaypoints(input.geometry, input.waypoints).map(({ distance, key, waypoint }) => ({
      distance,
      id: waypoint.id,
      key,
    }));
  },

  "geo.profile.info-bands": async ({ input }) => {
    const { buildInfoBands } = await import("@mountaya/elements/profile");

    return buildInfoBands(input.segments, (segment) => segment.info);
  },

  "geo.profile.characteristics": async ({ fixtureBody, input }) => {
    const profile = await import("@mountaya/elements/profile");

    // The rank table the fixture states is the one the fold reads.
    expect(profile.trailDifficultyRank, "the trail-difficulty ranks").toStrictEqual(
      fixtureBody.constants.trailDifficultyRank,
    );

    return profile.profileCharacteristics(input.segments, input.waypoints);
  },

  "geo.profile.pace-clock": async ({ input, name }) => {
    const profile = await import("@mountaya/elements/profile");

    if (name.startsWith("format-")) return profile.formatPaceClock(input.minutes);
    if (name.startsWith("parse-")) return profile.parsePaceClock(input.text);
    if (name.startsWith("to-clock-number-")) return profile.paceMinutesToClockNumber(input.minutes);

    return profile.paceClockNumberToMinutes(input.value);
  },

  "geo.profile.distance-ticks": async ({ input }) => {
    const { distanceTicks } = await import("@mountaya/elements/profile");

    return input.target === undefined
      ? distanceTicks(input.range, { length: input.length })
      : distanceTicks(input.range, { length: input.length }, input.target);
  },

  "geo.style.label-relabel": async ({ input }) => {
    const { applyLanguageToStyle } = await import("@mountaya/elements/style");
    // One symbol layer on a loaded style: the label it is written, or null where the walk writes
    // nothing.
    let written = null;
    applyLanguageToStyle(
      {
        getStyle: () => ({
          layers: [{ id: "label", layout: { "text-field": input.textField }, type: "symbol" }],
        }),
        isStyleLoaded: () => true,
        setLayoutProperty: (_id, _name, value) => {
          written = value;
        },
      },
      input.language,
    );

    return written;
  },

  "geo.i18n.bundle-resolution": async ({ input }) => {
    const { resolveBundle } = await import("@mountaya/elements/i18n");
    const { MountayaElementsError } = await import("@mountaya/elements/errors");

    try {
      return resolveBundle(input.bundle, input.language, input.overrides, input.translations);
    } catch (error) {
      expect(error).toBeInstanceOf(MountayaElementsError);

      return "refused";
    }
  },

  "geo.i18n.localized-name": async ({ input }) => {
    const { localizedName } = await import("@mountaya/elements/i18n");

    return localizedName(input.entry, input.language);
  },

  "geo.data.segment-groups": async ({ input }) => {
    const { applySegmentGroups } = await import("@mountaya/elements/data");

    return applySegmentGroups(input.segments, input.groups);
  },

  "geo.data.road-access-kinds": async ({ fixtureBody, input }) => {
    const { ROAD_ACCESS_KINDS, roadAccessKindOf } = await import("@mountaya/elements/data");

    expect(ROAD_ACCESS_KINDS, "the kinds, most severe first").toStrictEqual(
      fixtureBody.constants.kinds,
    );

    return roadAccessKindOf(input.values);
  },

  "geo.search.query": async ({ fixtureBody, input }) => {
    const { MountayaElementsError } = await import("@mountaya/elements/errors");
    const { SEARCH_LIMIT_MAX, SearchEngine } = await import("@mountaya/elements/search");

    expect(SEARCH_LIMIT_MAX, "the ceiling a cap is held to").toBe(
      fixtureBody.constants.searchLimitMax,
    );

    // The engine a binding drives, asked through a fetch that records each round: one target, so
    // a round is one request, and no pause, so a query settles as it is typed.
    const rounds = [];
    let engine;
    try {
      engine = new SearchEngine({
        debounceMs: 0,
        fetch: async ({ limit, query }) => {
          rounds.push({ limit: limit ?? null, query });

          return {};
        },
        ...(input.limit === undefined ? {} : { limit: input.limit }),
        open: true,
        targets: ["places"],
      });
    } catch (error) {
      expect(error).toBeInstanceOf(MountayaElementsError);

      return { refused: true, rounds };
    }

    const release = engine.subscribe(() => {});
    try {
      for (const query of input.queries) {
        engine.setQuery(query);
        // A round is asked in a task of its own once its query settles.
        await new Promise((settle) => {
          setTimeout(settle, 0);
        });
      }
    } finally {
      release();
      engine.dispose();
    }

    return { refused: false, rounds };
  },

  "geo.search.rows": async ({ input }) => {
    const search = await import("@mountaya/elements/search");
    const builders = {
      collection: search.collectionRow,
      itinerary: search.itineraryRow,
      place: search.placeRow,
      poi: search.poiRow,
      way: search.wayRow,
      zone: search.zoneRow,
    };
    const row = wordOf(builders, input.kind, "the kind")(input.entity, input.query);

    // A member the row does not state is absent, as JSON writes it, and a matched range is the
    // run of the title it covers: an index counts one language's units.
    return row === null
      ? null
      : JSON.parse(
          JSON.stringify({
            ...row,
            matched: row.matched?.map(([start, end]) => row.title.slice(start, end)),
          }),
        );
  },

  "geo.search.filters": async ({ input }) => {
    const { sectionsForFilter } = await import("@mountaya/elements/search");
    const sections = input.sections.map((id) => ({
      id,
      results: [],
      state: { kind: "settled" },
    }));

    return sectionsForFilter(sections, input.filter).map((section) => section.id);
  },

  "geo.layers.paint-zoom-range": async ({ input }) => {
    const { paintZoomRange } = await import("@mountaya/elements/layers");

    return paintZoomRange(input.sources);
  },

  "geo.layers.data-geojson": async ({ input }) => {
    const layers = await import("@mountaya/elements/layers");
    const draws = {
      directions: () => layers.directionsToGeoJson(input.result),
      isochrones: () => layers.isochronesToGeoJson(input.result),
      matrix: () => layers.matrixToGeoJson(input.input, input.result),
      places: () => layers.placesToGeoJson(input.result),
      pois: () => layers.poisToGeoJson(input.result),
      suggestions: () => layers.suggestionsToGeoJson(input.result, input.chosen),
    };

    return JSON.parse(JSON.stringify(wordOf(draws, input.kind, "the kind")()));
  },

  "geo.layers.overlay-lookup": async ({ input }) => {
    const { findOverlay } = await import("@mountaya/elements/layers");

    return findOverlay(input.layers, input.slug, input.kind);
  },

  "geo.navigation.steps": async ({ input }) => {
    const navigation = await import("@mountaya/elements/navigation");
    const readers = {
      data: navigation.readDirectionsSteps,
      rest: navigation.readItineraryDirectionsSteps,
    };
    const { refused, steps } = wordOf(
      readers,
      input.surface,
      "the surface",
    )(input.steps, input.coordinateCount);

    return { refused, steps };
  },

  "geo.navigation.stepless-route": async ({ input }) => {
    const { followedRouteOf } = await import("@mountaya/elements/navigation");

    // A geometry with no vertex is no route to follow, which the fixture writes as null.
    return followedRouteOf(input)?.steps ?? null;
  },

  "geo.navigation.instruction-keys": async ({ fixtureBody, input }) => {
    const { NAVIGATION_INSTRUCTION_KEYS, stepInstruction } = await import(
      "@mountaya/elements/navigation"
    );
    const { keys } = fixtureBody.constants;

    // The keys the strings resolve are every key the contract names, and no other.
    expect([...NAVIGATION_INSTRUCTION_KEYS].sort(), "every key there is").toStrictEqual(
      Object.keys(keys).sort(),
    );

    const { arguments: taken, key } = stepInstruction(input);

    // The arguments are the ones the key takes, in the order it takes them.
    expect(Object.keys(taken), `the arguments ${key} takes`).toStrictEqual(keys[key]);

    return { arguments: taken, key };
  },

  "geo.navigation.progress": async ({ input }) => {
    const { navigationProgressAt } = await import("@mountaya/elements/navigation");

    return navigationProgressAt(
      { line: input.line, steps: input.steps },
      input.position,
      input.previous,
    );
  },

  "geo.navigation.off-route": async ({ fixtureBody, input }) => {
    // The rule the navigation engine reads a position through, which no entry point publishes: a
    // consumer observes it as the status a position moves the engine to.
    const { isOffRoute, isOffRouteAt, OFF_ROUTE_METERS } = await import(
      "../../packages/elements/src/navigation/rules/offRoute.ts"
    );

    expect(OFF_ROUTE_METERS, "the threshold").toBe(fixtureBody.constants.offRouteMeters);

    return input.meters === undefined
      ? isOffRouteAt(input.position, [{ coordinates: input.line, type: "LineString" }])
      : isOffRoute(input.meters);
  },

  "geo.navigation.status": async ({ fixtureBody, input }) => {
    // The table the navigation engine moves through, which no entry point publishes whole: a
    // consumer observes it as the status each command and position leaves the engine in.
    const status = await import("../../packages/elements/src/navigation/rules/status.ts");
    const { NavigationEngine } = await import("@mountaya/elements/navigation");
    const { constants } = fixtureBody;

    expect(status.NAVIGATION_STATUSES, "the statuses").toStrictEqual(constants.statuses);
    expect(status.NAVIGATION_EVENTS, "the events").toStrictEqual(constants.events);
    expect(status.navigationTransitions, "the table").toStrictEqual(constants.transitions);
    expect(
      new NavigationEngine({ route: () => new Promise(() => {}) }).getSnapshot().status,
      "the status a navigation starts in",
    ).toBe(constants.initial);

    let current = constants.initial;

    return input.events.map((event) => {
      expect(status.NAVIGATION_EVENTS, "the event").toContain(event);
      current = status.navigationStatusAfter(current, event);

      return current;
    });
  },

  "geo.navigation.route-request": async ({ input }) => {
    const { NavigationEngine } = await import("@mountaya/elements/navigation");

    // The engine a binding drives, over a route source that answers when the case says so: each
    // request it sends is held open under its name, with the route or the failure it answers.
    const pending = new Map();
    const sent = [];
    const delivered = [];
    const navigation = new NavigationEngine({
      route: (request) => {
        sent.push(request);

        return new Promise((resolve, reject) => {
          pending.set(request, {
            failure: new Error(`no route for ${request}`),
            reject,
            resolve,
            route: { duration: null, line: [[0, 0]], steps: [] },
          });
        });
      },
    });
    // An answer acted on is the route it carries followed, or the failure it carries reported.
    const settle = async (request, answer) => {
      const held = pending.get(request);

      expect(held, `an answer to ${request}, which was sent`).toBeDefined();
      if (answer === "route") {
        held.resolve(held.route);
      } else {
        held.reject(held.failure);
      }
      await new Promise((settled) => {
        setTimeout(settled, 0);
      });

      const { error, route } = navigation.getSnapshot();
      const acted = answer === "route" ? route?.line === held.route.line : error === held.failure;

      if (acted) {
        delivered.push({ answer, request });
      }
    };
    const events = {
      answer: ({ request }) => settle(request, "route"),
      cancel: () => {
        navigation.stop();
      },
      fail: ({ request }) => settle(request, "failure"),
      request: ({ request }) => {
        navigation.start(request);
      },
    };

    try {
      for (const event of input.events) {
        await wordOf(events, event.event, "the event")(event);
      }
    } finally {
      navigation.dispose();
    }

    return { delivered, sent };
  },
};
