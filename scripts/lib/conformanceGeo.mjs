// The conformance runners for the renderer-free rules of `@mountaya/elements`: units, geodesy,
// the camera's maths, the profile, style, layers, icons, search, time zones and navigation. A rule
// no entry point publishes (a capability whose registry entry says `api: false`) is read from the
// package's source, as the map's runners read theirs.
//
// `scripts/conformance.test.mjs` spreads this object into its `RUNNERS`, so a capability whose
// runner lives here is covered exactly as one written there: an id the registry declares and no
// runner answers fails that suite, and a runner here for an id the registry dropped fails it too.
//
// A runner takes `{ fixtureBody, input, name }` (the whole fixture, one case's input, that case's
// name) and returns what the case expects, rebuilt from `input` alone: a runner that ignored its
// input would pass against any file. It imports what it drives inside its own body, so a case
// that fails names the rule and not a module that failed to load.
import { expect, vi } from "vitest";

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

/**
 * answeredItinerary is the itinerary a read answers: one segment whose id names the read, so what
 * an element shows says which answer it is.
 */
const answeredItinerary = (read, itineraryId, answered) => ({
  groups: [],
  id: itineraryId,
  segments: [
    {
      altitude_max: null,
      altitude_min: null,
      ascent: null,
      color: null,
      descent: null,
      distance: 1000,
      duration: null,
      geojson: {
        coordinates: [
          [6, 45],
          [6.01, 45],
        ],
        type: "LineString",
      },
      gradient_max: null,
      gradient_min: null,
      group_id: null,
      id: `read-${read}`,
      name: itineraryId,
      position: 0,
      // The members the case's answer writes, as `geo.profile.characteristics` writes a segment.
      ...answered?.segment,
    },
  ],
  // The case's waypoints, each as `geo.profile.characteristics` writes one, every other member
  // the wire requires the runner's own.
  waypoints: (answered?.waypoints ?? []).map((waypoint, index) => ({
    color: null,
    geojson: null,
    id: `waypoint-${index}`,
    name: null,
    position: index,
    ...waypoint,
  })),
});

/**
 * itineraryReads stands for the clients an itinerary is read through, `a` and `b`. Every read is
 * held open until the case answers or fails it, by the order it was sent in, which is how a case
 * names it.
 */
const itineraryReads = (answered) => {
  const sent = [];
  const clientOf = (name) => ({
    studio: {
      itineraries: {
        getItinerary: (args) =>
          new Promise((resolve, reject) => {
            const index = sent.length;
            sent.push({
              answer: () =>
                resolve({ data: answeredItinerary(index, args.itinerary_id, answered) }),
              fail: () => reject(new Error(`read ${index} failed`)),
              read: {
                itinerary: args.itinerary_id,
                source: name,
                surface: args.query?.surface ?? "draft",
              },
            });
          }),
      },
    },
  });
  const clients = { a: clientOf("a"), b: clientOf("b") };
  // The surface each word reads: the draft is the one a question names no surface for.
  const surfaces = { draft: undefined, published: "published" };
  const readAt = (index) => {
    expect(sent[index], `read ${index}, which was sent`).toBeDefined();

    return sent[index];
  };

  return {
    answer: (index) => readAt(index).answer(),
    fail: (index) => readAt(index).fail(),
    /** The question an element asks, as an engine is configured with it. */
    question: (itinerary, source, surface) => {
      const asked = wordOf(surfaces, surface, "the surface");

      return {
        itineraryId: itinerary ?? undefined,
        source: wordOf(clients, source, "the source"),
        ...(asked === undefined ? {} : { surface: asked }),
      };
    },
    sent: () => sent.map(({ read }) => read),
    source: (name) => wordOf(clients, name, "the source"),
  };
};

/** settleReads lets every read answered so far land, and the snapshots it moves be told. */
const settleReads = () =>
  new Promise((settled) => {
    setTimeout(settled, 0);
  });

/**
 * shownResource reads what an element shows: `idle`, `resolving` or `failed` with nothing shown,
 * or `resolved`, every projection shown together, from the read named by `shows`.
 */
const shownResource = ({ characteristics, error, geojson, resolving, segments, waypoints }) => {
  const projections = [characteristics, geojson, segments, waypoints];
  if (segments === null) {
    expect(projections, "every projection none together").toEqual([null, null, null, null]);
    if (resolving) {
      expect(error, "a resolving element shows no error").toBeNull();

      return { shows: null, state: "resolving" };
    }

    return { shows: null, state: error === null ? "idle" : "failed" };
  }

  expect(projections.includes(null), "every projection shown together").toBe(false);
  expect({ error, resolving }, "a resolved element").toEqual({ error: null, resolving: false });

  return { shows: Number(/^read-(\d+)$/.exec(segments[0]?.id ?? "")?.[1]), state: "resolved" };
};

/**
 * layersCatalogueOf builds the layers catalogue a case names by slug alone: its terrains, one
 * classic category holding its classic overlays, and the enrichment category holding its
 * enrichments, which is all a selection reads of it.
 */
const layersCatalogueOf = ({ overlays, terrains }, enrichmentCategory) => ({
  overlays: [
    { children: overlays.classic.map((slug) => ({ slug })), slug: "conditions" },
    { children: overlays.enrichment.map((slug) => ({ slug })), slug: enrichmentCategory },
  ],
  terrains: terrains.map((slug) => ({ slug })),
});

/** selectionShown reads what a layers selection holds, without the catalogue it holds beside. */
const selectionShown = ({ enrichments, overlay, terrain }) => ({
  enrichments: [...enrichments],
  overlay,
  terrain,
});

/**
 * The token blocks of the elements' stylesheet, light and dark, each token's value as the sheet
 * writes it: the light values every element root assigns, and the dark ones it assigns under the
 * dark scheme. The sheet's comments are taken out first, since one quotes the dark scheme's
 * selector. `rings` is the outline each rule drawn under the keyboard's focus (`:focus-visible`)
 * declares, by its selector.
 */
const stylesheetTokens = async () => {
  const { readFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const sheet = readFileSync(
    join(import.meta.dirname, "..", "..", "packages", "elements-react", "src", "styles.css"),
    "utf8",
  ).replace(/\/\*[\s\S]*?\*\//g, "");
  const light = new Map();
  const dark = new Map();
  const rings = new Map();

  for (const [, selector = "", body = ""] of sheet.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const scheme = selector.includes('data-mtya-color-scheme="dark"') ? dark : light;

    for (const [, name, value = ""] of body.matchAll(/(--mtya-[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
      if (!scheme.has(name)) {
        scheme.set(name, value.trim());
      }
    }

    if (selector.includes(":focus-visible")) {
      rings.set(selector.trim(), /(?:^|[;\s])outline\s*:\s*([^;]+);/.exec(body)?.[1]?.trim());
    }
  }

  expect(light.size, "the light tokens the sheet assigns").toBeGreaterThan(20);
  expect(dark.size, "the dark tokens the sheet assigns").toBeGreaterThan(10);
  expect(rings.size, "the rings the sheet draws under the keyboard's focus").toBeGreaterThan(0);

  return { dark, light, rings };
};

/**
 * tokenAsCss writes a token's value as the sheet writes one: a colour as six hexadecimal digits,
 * or as `rgb()` with its opacity where it is translucent, and a dash as its lengths.
 */
const tokenAsCss = (value) => {
  if (Array.isArray(value)) {
    return value.join(" ");
  }

  if (value.opacity === undefined) {
    return value.hex;
  }

  const [red, green, blue] = [1, 3, 5].map((at) =>
    Number.parseInt(value.hex.slice(at, at + 2), 16),
  );

  return `rgb(${red} ${green} ${blue} / ${Math.round(value.opacity * 100)}%)`;
};

/** tokenOfCss reads a value the sheet writes as the table writes a token's. */
const tokenOfCss = (css) => {
  const rgb = /^rgb\((\d+) (\d+) (\d+) \/ (\d+)%\)$/.exec(css);

  if (rgb !== null) {
    const [red, green, blue, percent] = rgb.slice(1).map(Number);

    return {
      hex: `#${[red, green, blue].map((part) => part.toString(16).padStart(2, "0")).join("")}`,
      opacity: percent / 100,
    };
  }

  if (/^#[0-9a-f]{6}$/.test(css)) {
    return { hex: css };
  }

  expect(css, "a dash, as lengths drawn and skipped").toMatch(/^\d+(?: \d+)+$/);

  return css.split(" ").map(Number);
};

/**
 * searchBranchOf reads the branch a search request asks for: the one target it enables.
 */
const searchBranchOf = (request) => {
  const enabled = Object.entries(request.targets ?? {}).filter(([, on]) => on === true);
  expect(enabled.length, "the branches one request enables").toBe(1);

  return enabled[0][0];
};

/**
 * sentSearch writes a request as a search fixture states it: the members it sends, and its
 * `targets` holding the one branch it enables.
 */
const sentSearch = (request) => {
  const { targets, ...members } = JSON.parse(JSON.stringify(request));

  return {
    input: {
      ...members,
      targets: Object.fromEntries(Object.entries(targets).filter(([, on]) => on)),
    },
    kind: "search",
  };
};

/**
 * searchAnswerOf is what the Data API answers a request for its branch with: one result per name,
 * each titled by its name, or, where `reported`, the API reporting the branch failed.
 */
const searchAnswerOf = (request, names, reported, code = "BAD_GATEWAY") => {
  const branch = searchBranchOf(request);
  const osm = (index) => ({ id: `${index}`, key: "place", type: "NODE", value: "city" });
  const point = [6.87, 45.92];
  const answers = {
    collections: () => ({
      collections: {
        collections: names.map((name, index) => ({
          count: { itineraries: 1, zones: 0 },
          description: null,
          id: `collection-${index}`,
          isPrivate: false,
          matchedField: "NAME",
          name,
          organizationId: "org",
          score: 1,
        })),
        count: names.length,
      },
    }),
    itineraries: () => ({
      itineraries: {
        count: names.length,
        itineraries: names.map((name, index) => ({
          id: `itinerary-${index}`,
          isPrivate: false,
          matchedField: "NAME",
          name,
          organizationId: "org",
          score: 1,
        })),
      },
    }),
    places: () => ({
      places: {
        places: names.map((name, index) => ({
          category: "POPULATED_PLACE",
          label: "",
          layer: "CITY",
          name,
          osm: osm(index),
          point,
        })),
      },
    }),
    pois: () => ({
      pois: {
        pois: names.map((name, index) => ({
          category: "HUT",
          name,
          osm: osm(index),
          point,
          tags: [],
        })),
      },
    }),
    ways: () => ({
      ways: {
        ways: names.map((name, index) => ({
          activityCompatible: [],
          highway: "path",
          name,
          osm: osm(index),
          point,
        })),
      },
    }),
    zones: () => ({
      zones: {
        count: names.length,
        zones: names.map((name, index) => ({
          id: `zone-${index}`,
          isPrivate: false,
          level: "WARNING",
          matchedField: "NAME",
          mode: "POLYGON",
          name,
          organizationId: null,
          score: 1,
        })),
      },
    }),
  };

  return {
    ...wordOf(answers, branch, "the branch")(),
    errors: reported ? [{ code, message: `${branch} failed`, target: branch.toUpperCase() }] : [],
    language: "EN",
    query: request.query,
    targets: request.targets,
  };
};

/**
 * playSearch builds the search an engine fixture states and plays its steps on a virtual clock,
 * answering what the list shows once the search is built and after each step, every request it
 * sent and the requests it abandoned while they were open; or, for a search refused as it is
 * built, the refusal alone.
 *
 * The list shows the engine's snapshot where it names the query in the box, and the stand-in for
 * that query otherwise, through the rules a binding draws by.
 */
const playSearch = async (input) => {
  const { MountayaElementsError } = await import("@mountaya/elements/errors");
  const { defaultUnits } = await import("@mountaya/elements/profile");
  const { SEARCH_TARGETS, SearchEngine, shownSearchSnapshot, unansweredSearchSnapshot } =
    await import("@mountaya/elements/search");

  const sent = [];
  const cancelled = new Set();
  const transport = (request, { signal }) =>
    new Promise((resolve, reject) => {
      const index = sent.length;
      const held = { done: false, reject, request, resolve };
      sent.push(held);
      signal.addEventListener(
        "abort",
        () => {
          if (!held.done) {
            cancelled.add(index);
          }
        },
        { once: true },
      );
    });
  const open = (index) => {
    const held = sent[index];
    expect(held, `request ${index}, which was sent`).toBeDefined();
    held.done = true;

    return held;
  };

  // The camera the search reads, which a `move` replaces: none at all where the case states none.
  let camera = input.camera;
  const watchers = new Set();
  const viewport =
    input.camera === undefined
      ? undefined
      : {
          read: () => camera,
          subscribe: (watcher) => {
            watchers.add(watcher);

            return () => watchers.delete(watcher);
          },
        };

  // Every failure the failure handler is handed, as the code it holds, where the case builds the
  // search with one.
  const handed = [];
  const onError = input.handler
    ? (error) => {
        handed.push(typeof error.code === "string" ? error.code : null);
      }
    : undefined;
  let config = {
    fetch: transport,
    language: input.language,
    limit: input.limit,
    onError,
    targets: input.targets,
    viewport,
  };
  let typed = input.query ?? "";

  vi.useFakeTimers();
  let engine;
  try {
    engine = new SearchEngine({
      ...config,
      debounceMs: input.pause,
      open: input.open ?? false,
      query: input.query,
      viewportScope: input.scoped ?? false,
    });
  } catch (error) {
    vi.useRealTimers();
    // Refused as it is built, the search has asked and shown nothing: the refusal is the answer.
    expect(error, "a search refused as it is built").toBeInstanceOf(MountayaElementsError);

    return { refused: true };
  }
  const release = engine.subscribe(() => {});

  try {
    const shown = () => {
      const owed = { live: true, targets: config.targets ?? SEARCH_TARGETS };
      const snapshot = shownSearchSnapshot(
        engine.getSnapshot(),
        typed,
        unansweredSearchSnapshot(typed, owed),
      );

      return {
        asked: sent.length,
        fallback: snapshot.fallbackActive,
        query: snapshot.query,
        searching: snapshot.isSearching,
        sections: snapshot.sections.map(({ id, results, state }) => ({
          id,
          rows: results.map(({ title }) => title),
          state: state.kind,
        })),
        settled: snapshot.roundsSettled > 0 && !snapshot.isSearching,
      };
    };

    // Each step answers how long the clock then moves, which is no time but for a wait.
    const steps = {
      answer: ({ names, request }) => {
        const held = open(request);
        held.resolve(searchAnswerOf(held.request, names, false));

        return 0;
      },
      configure: ({ step: _step, units, ...changes }) => {
        config = {
          ...config,
          ...changes,
          ...(units === undefined ? {} : { wording: { units: { ...defaultUnits, ...units } } }),
        };
        engine.configure(config);

        return 0;
      },
      fail: ({ request }) => {
        open(request).reject(new Error(`request ${request} failed`));

        return 0;
      },
      move: ({ camera: next }) => {
        camera = next;
        for (const watcher of [...watchers]) {
          watcher();
        }

        return 0;
      },
      open: ({ open: shownOpen }) => {
        engine.setOpen(shownOpen);

        return 0;
      },
      report: ({ code, request }) => {
        const held = open(request);
        held.resolve(searchAnswerOf(held.request, [], true, code));

        return 0;
      },
      retry: () => {
        engine.retry();

        return 0;
      },
      scope: ({ scoped }) => {
        engine.setViewportScope(scoped);

        return 0;
      },
      // The steps it holds, played in order as one step: nothing rests between them, so none of
      // them may move the clock, which a rest would let run.
      together: ({ steps: held }) => {
        for (const inner of held) {
          expect(wordOf(steps, inner.step, "the step")(inner), "a step played together").toBe(0);
        }

        return 0;
      },
      type: ({ query }) => {
        typed = query;
        engine.setQuery(query);

        return 0;
      },
      wait: ({ ms }) => ms,
    };

    // Every continuation the build queued runs before the list is read.
    await vi.advanceTimersByTimeAsync(0);
    const snapshots = [shown()];
    for (const step of input.steps) {
      await vi.advanceTimersByTimeAsync(wordOf(steps, step.step, "the step")(step));
      snapshots.push(shown());
    }

    const played = {
      cancelled: [...cancelled].sort((a, b) => a - b),
      requests: sent.map(({ request }) => sentSearch(request)),
      snapshots,
    };

    if (!input.handler) {
      return played;
    }

    // Once the last step has played: each section in error, in the order they render, with the
    // code its failure holds, and every failure the handler was handed.
    const failed = shownSearchSnapshot(
      engine.getSnapshot(),
      typed,
      unansweredSearchSnapshot(typed, { live: true, targets: config.targets ?? SEARCH_TARGETS }),
    )
      .sections.filter(({ state }) => state.kind === "error")
      .map(({ id, state }) => ({ code: state.code ?? null, id }));

    return { ...played, failed, handed };
  } finally {
    release();
    engine.dispose();
    vi.useRealTimers();
  }
};

/**
 * polylinePoints reads the points of an SVG `points` attribute as `[x, y]` pairs, the shape a
 * profile fixture states its line in, and none for an empty attribute.
 */
const polylinePoints = (points) =>
  points === "" ? [] : points.split(" ").map((pair) => pair.split(",").map(Number));

/**
 * areaCommands reads an SVG path written as `M`, `L` and `Z` commands as the commands a profile
 * fixture states its area in, `["M", x, y]`, `["L", x, y]` and `["Z"]`, and none for an empty path.
 */
const areaCommands = (path) =>
  [...path.matchAll(/([MLZ])([^MLZ]*)/g)].map(([, command, operands = ""]) =>
    operands === "" ? [command] : [command, ...operands.split(",").map(Number)],
  );

/** One runner per capability id, keyed as `sdk/registry.yaml` in `mountaya/schemas` spells it. */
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

  "geo.units.preference-choices": async ({ input }) => {
    const { preferenceChoices, preferencePress } = await import("@mountaya/elements/units");

    // A word is named by its key in the `preferences` section; a language by its own name.
    const choices = preferenceChoices(input.preferences).map(({ field, options }) => ({
      field,
      options: options.map(({ checked, label, value }) => ({
        checked,
        label: "word" in label ? { word: `preferences.${label.word}` } : label,
        value,
      })),
    }));
    const pressed =
      input.press === null
        ? null
        : preferencePress(input.preferences, input.press.field, input.press.value);

    return { choices, relabel: pressed?.relabel ?? null, reported: pressed?.next ?? null };
  },

  "geo.geodesy.haversine": async ({ input }) => {
    const { haversineMeters } = await import("@mountaya/elements/profile");

    return haversineMeters(input.a, input.b);
  },

  "geo.terrain.slope-aspect": async ({ input }) => {
    const { slopeAspectFromNeighbours } = await import("@mountaya/elements/geo");

    return slopeAspectFromNeighbours(input.neighbours, input.latitude, input.spacingDegrees);
  },

  "geo.organization.watermark": async ({ fixtureBody, input }) => {
    const { organizationWatermark } = await import("@mountaya/elements/style");
    const { watermarkArtwork } = await import(
      "../../packages/elements/src/icons/rules/artwork.gen.ts"
    );

    expect(watermarkArtwork.viewBox, "the drawing's box").toEqual(fixtureBody.constants.viewBox);

    return organizationWatermark(input.read, input.whiteLabel, input.language, input.page);
  },

  "geo.readout.rows": async ({ fixtureBody, input }) => {
    const { omtCategoryToPoiEnum, readoutRows, zoneLevelColors } = await import(
      "@mountaya/elements/layers"
    );
    const constants = fixtureBody.constants;

    // The tables the rows read, held through what the rules answer.
    for (const [tile, category] of Object.entries(constants.poiCategories)) {
      expect(omtCategoryToPoiEnum(tile), `the tile category ${tile}`).toBe(category);
    }
    expect(zoneLevelColors, "each zone level's colour").toEqual(constants.zoneLevelColors);

    // A number of no value is written `{ "$number": "NaN" }` in a fixture, and is no bound.
    const numberOf = (value) =>
      value !== null && typeof value === "object" && "$number" in value
        ? Number(value.$number)
        : value;
    const band =
      input.band === null ? null : { max: numberOf(input.band.max), min: numberOf(input.band.min) };

    return { rows: readoutRows({ ...input, band }) };
  },

  "geo.panels.layout": async ({ fixtureBody, input }) => {
    const { panelLayout } = await import("@mountaya/elements/style");
    const { elementsLayout } = await import(
      "../../packages/elements/src/style/rules/layout.gen.ts"
    );
    const constants = fixtureBody.constants;

    expect(
      {
        layerCardColumns: elementsLayout["panel-layer-card-columns"],
        narrowBottomInset: elementsLayout["panel-narrow-bottom-inset"],
        narrowMapWidth: elementsLayout["panel-narrow-map-width"],
        pictureHeight: elementsLayout["panel-picture-height"],
        pictureHeightNarrow: elementsLayout["panel-picture-height-narrow"],
        preferenceCardColumns: elementsLayout["panel-preference-card-columns"],
        width: elementsLayout["panel-width"],
      },
      "the measures the panels are laid out by",
    ).toEqual(constants);

    return panelLayout(input);
  },

  "geo.terrain.aspect-cardinal": async ({ fixtureBody, input }) => {
    const { aspectCardinal } = await import("@mountaya/elements/geo");

    // The directions and their sector are read off what the rule names, clockwise from north.
    expect(
      Array.from({ length: 8 }, (_, index) =>
        aspectCardinal(index * fixtureBody.constants.sectorDegrees),
      ),
      "the directions, one to each sector",
    ).toEqual(fixtureBody.constants.cardinals);

    return aspectCardinal(input.degrees);
  },

  "geo.terrain.elevation-decode": async ({ input }) => {
    const { decodeElevation } = await import("@mountaya/elements/geo");

    return decodeElevation(input.pixel, input.encoding);
  },

  "geo.terrain.elevation-sample": async ({ fixtureBody, input }) => {
    const geo = await import("@mountaya/elements/geo");
    const { METERS_PER_DEGREE_MEAN_SPHERE } = await import(
      "../../packages/elements/src/geo/rules/geodesy.ts"
    );

    expect(METERS_PER_DEGREE_MEAN_SPHERE, "the mean sphere's degree").toBeCloseTo(
      fixtureBody.constants.metersPerDegreeMeanSphere,
      9,
    );

    // A fixture's tile is rows of [R, G, B]; a decoded tile is an ImageData's channels, with alpha.
    const tiles = input.tiles.map(({ pixels, x, y, z }) => ({
      rgba: pixels.flatMap((row) => row.flatMap(([red, green, blue]) => [red, green, blue, 255])),
      x,
      y,
      z,
    }));

    return {
      reads: geo.elevationTilesAt(input.position, input.source).map(({ x, y, z }) => ({ x, y, z })),
      terrain: geo.terrainFromElevationTiles(input.position, input.source, tiles),
    };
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

  "geo.camera.zoom-altitude": async ({ fixtureBody, input }) => {
    const camera = await import("@mountaya/elements/camera");

    // The factor, the floor and the ceiling are the conversion's own and published by no name, so
    // they are read back through it: the camera stands the factor canvas heights from the screen,
    // so an altitude is that many canvas heights of ground pixels, and an altitude far too low or
    // far too high for the window answers its ceiling or its floor.
    expect(
      {
        defaultViewportHeightPx: camera.DEFAULT_VIEWPORT_HEIGHT_PX,
        fieldOfViewFactor:
          camera.zoomToAltitude(0, 0) /
          (camera.DEFAULT_VIEWPORT_HEIGHT_PX * camera.groundMetersPerPixel(0, 0)),
        zoomCeiling: camera.altitudeToZoom(1e-3, 0),
        zoomFloor: camera.altitudeToZoom(1e12, 0),
      },
      "the canvas, the field of view and the zoom window altitudes convert through",
    ).toStrictEqual(fixtureBody.constants);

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

  "geo.camera.route-geometry": async ({ input }) => {
    const camera = await import("@mountaya/elements/camera");
    // Each case names what it measures. A measure this runner does not know fails the case.
    const measures = {
      bearing: () => camera.bearingDegBetween(input.a, input.b),
      cumulative: () => camera.cumulativeMeters(input.line),
      length: () => camera.routeLengthMeters(input.line),
      position: () => camera.pointAtMeters(input.line, input.meters),
    };

    expect(Object.keys(measures), "a measure this runner reads").toContain(input.measure);

    return measures[input.measure]();
  },

  "geo.camera.itinerary-route": async ({ input }) => {
    const { itineraryToRouteGeometry } = await import("@mountaya/elements/camera");
    // An itinerary holding the case's segments and nothing the rule reads besides: each segment
    // is REST's, its `geojson` as the wire carries it.
    return itineraryToRouteGeometry({ segments: input.segments }, input.segmentId);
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

  "geo.camera.fit": async ({ fixtureBody, input }) => {
    const { cameraForBounds } = await import("@mountaya/elements/camera");
    const { TILE_SIZE_PX } = await import("../../packages/elements/src/geo/rules/webMercator.ts");

    expect(TILE_SIZE_PX, "the tile the world is drawn on").toBe(fixtureBody.constants.tileSizePx);

    const { bounds, ...options } = input;

    return cameraForBounds(bounds, options);
  },

  "geo.camera.content-bounds": async ({ input }) => {
    const { itineraryGeometry } = await import("@mountaya/elements/data");
    const { boundsOf, specificationBounds } = await import("@mountaya/elements/geo");

    // An itinerary is framed on what its segments' geometries span, as the map reads it beside
    // the specification it draws; a collection on the box its specification states.
    if (input.itinerary !== undefined) {
      const geometry = itineraryGeometry(input.itinerary);

      return geometry === null ? null : boundsOf([geometry]);
    }

    return specificationBounds(input.collection.bbox ?? null);
  },

  "geo.camera.zoom-limit-reached": async ({ fixtureBody, input }) => {
    const { zoomControlsDisabled, zoomLimitReached } = await import("@mountaya/elements/camera");

    expect(zoomControlsDisabled, "the controls each end disables").toEqual(
      fixtureBody.constants.disabledControls,
    );

    return zoomLimitReached(input.zoom, input.window);
  },

  "geo.camera.zoom-into-range": async ({ input }) => {
    const { zoomIntoRange } = await import("@mountaya/elements/layers");

    return zoomIntoRange(input.zoom, input.window);
  },

  "geo.camera.accuracy-bounds": async ({ fixtureBody, input }) => {
    // The rule the map's locate frames a fix by, which no entry point publishes.
    const { accuracyBounds, LOCATE_MAX_ZOOM } = await import(
      "../../packages/elements/src/geo/rules/camera.ts"
    );
    const { EQUATORIAL_CIRCUMFERENCE_METERS } = await import(
      "../../packages/elements/src/geo/rules/webMercator.ts"
    );

    expect(EQUATORIAL_CIRCUMFERENCE_METERS, "the sphere's circumference").toBe(
      fixtureBody.constants.circumferenceMeters,
    );
    expect(LOCATE_MAX_ZOOM, "the zoom a fix is framed at at most").toBe(
      fixtureBody.constants.maxZoom,
    );

    return accuracyBounds(input.center, input.radiusMeters);
  },

  "geo.controls.geolocate-state": async ({ input }) => {
    const { GeolocateControlEngine } = await import("@mountaya/elements/seams");
    // Every permission read and every fix, held open until a step settles it, numbered by the
    // order the control sends them in, across maps.
    const reads = [];
    const fixes = [];
    // One map per name, so a map the control comes back to is the map it left.
    const maps = new Map();
    const mapOf = (name) => {
      if (!maps.has(name)) {
        maps.set(name, {
          geolocation: {
            // The control reads the permission and never asks the seam for a fix itself.
            locate: () => expect.unreachable("the control asks the map for a fix"),
            permission: () =>
              new Promise((answer, fail) => {
                reads.push({ answer, fail, map: name });
              }),
          },
          locate: () =>
            new Promise((located, refused) => {
              fixes.push({ located, map: name, refused });
            }),
        });
      }

      return maps.get(name);
    };
    const asked = (list, index, what) => {
      expect(list[index], `${what} ${index}, which was sent`).toBeDefined();

      return list[index];
    };
    // A refused fix rejects as the map does, naming the seam's reason.
    const refusedWith = (reason) => (fix) => {
      fix.refused(new Error(`Geolocation is unavailable: ${reason}.`));
    };
    const fixAnswers = {
      denied: refusedWith("denied"),
      located: (fix) => {
        fix.located([6.86, 45.83]);
      },
      no_api: refusedWith("no_api"),
      unavailable: refusedWith("unavailable"),
    };
    const answeredWith = (permission) => (read) => {
      read.answer(permission);
    };
    const permissionAnswers = {
      denied: answeredWith("denied"),
      fails: (read) => {
        read.fail(new Error("the seam could not say"));
      },
      granted: answeredWith("granted"),
      prompt: answeredWith("prompt"),
      unknown: answeredWith("unknown"),
    };

    const engine = new GeolocateControlEngine({ map: null });
    const release = engine.subscribe(() => {});
    let reported = 0;
    const steps = {
      fix: ({ answer, fix }) => {
        wordOf(fixAnswers, answer, "the fix's answer")(asked(fixes, fix, "fix"));
      },
      map: ({ map }) => {
        engine.configure({ map: map === null ? null : mapOf(map) });
      },
      permission: ({ answer, read }) => {
        wordOf(permissionAnswers, answer, "the permission's answer")(asked(reads, read, "read"));
      },
      press: () => {
        engine.locate(() => {
          reported += 1;
        });
      },
    };

    const snapshots = [];
    try {
      for (const step of input.steps) {
        wordOf(steps, step.step, "the step")(step);
        await settleReads();
        const { blocked, busy, live } = engine.getSnapshot();
        snapshots.push({ blocked, busy, live, reported });
      }
    } finally {
      release();
      engine.dispose();
    }

    return {
      fixes: fixes.map(({ map }) => map),
      reads: reads.map(({ map }) => map),
      snapshots,
    };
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

  "geo.profile.unit-formatting": async ({ fixtureBody, input }) => {
    const profile = await import("@mountaya/elements/profile");
    const units = await import("@mountaya/elements/units");
    // The table the formatters write a unit by, which no entry point publishes.
    const table = await import("../../packages/elements/src/profile/rules/unitPatterns.ts");
    const { roundingMode, ...constants } = fixtureBody.constants;

    expect(
      {
        centimetersPerInch: units.convertLength(1, "inch", "centimeter"),
        kilometersPerMile: units.convertLength(1, "mile", "kilometer"),
        metersPerFoot: units.convertLength(1, "foot", "meter"),
        metersPerMile: units.convertLength(1, "mile", "meter"),
        minimumGroupingDigits: table.minimumGroupingDigits,
        unitLengths: [...units.UNIT_LENGTHS],
        unitPaces: [...units.UNIT_PACES],
        unitPatternWidths: table.unitPatternWidths,
        unitPatterns: table.unitPatterns,
        unitSlopes: [...units.UNIT_SLOPES],
        unitTemperatures: [...units.UNIT_TEMPERATURES],
      },
      "the conversions, the vocabularies and the unit table the formatters write by",
    ).toStrictEqual(constants);

    // The rounding is read off what the formatters write for figures halfway between two they
    // can state: half away from zero takes each away from zero, and on the decimal a reader writes,
    // so 850 m is 0.9 km though the double holding 0.85 lies under the half.
    const english = { language: "en", length: "metric" };
    const halfway = { "half-away-from-zero": ["0.9 km", "-0.9 km", "3 m", "-3 m"] };

    expect(
      [
        profile.formatDistance(850, english),
        profile.formatDistance(-850, english),
        profile.formatElevation(2.5, english),
        profile.formatElevation(-2.5, english),
      ],
      "figures halfway between two the formatters state",
    ).toEqual(wordOf(halfway, roundingMode, "the rounding mode"));

    const formats = {
      distance: profile.formatDistance,
      duration: profile.formatDuration,
      elevation: profile.formatElevation,
      humidity: profile.formatHumidity,
      slope: profile.formatSlope,
      snowfall: profile.formatSnowfall,
      speed: profile.formatSpeed,
      temperature: profile.formatTemperature,
    };

    return wordOf(formats, input.measure, "the measure")(input.value, input.units);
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
    // that states none is a caller with no formatter. It is handed the instant the place's
    // cut-off names, never its text.
    const formatCutoffAt =
      input.cutoffMoment === undefined
        ? undefined
        : (instant) => {
            expect(instant, "the formatter is handed the place's own cut-off").toStrictEqual(
              new Date(input.details.timing.cutoffAt),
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

    // A batch reads the case's palette where it states one, and the shipped wheel where it does
    // not: a parameter left undefined takes its default.
    if (input.count !== undefined) {
      return style.assignDistinctColors(input.count, input.reserved, input.palette);
    }

    return input.palette === undefined
      ? style.segmentColorAt(input.index)
      : style.segmentColorAt(input.index, input.palette);
  },

  "geo.style.label-language": async ({ input }) => {
    const { clampMapLanguage } = await import("@mountaya/elements/i18n");

    return clampMapLanguage(input.tag);
  },

  "geo.style.map-paint": async ({ fixtureBody, input }) => {
    const { defaultMapPaint, resolveMapPaint } = await import("@mountaya/elements/style");

    expect(defaultMapPaint, "the shipped paint").toEqual(fixtureBody.constants.paint);

    return JSON.parse(JSON.stringify(resolveMapPaint(input.patch)));
  },

  "geo.style.itinerary-stroke": async ({ input }) => {
    const style = await import("@mountaya/elements/style");
    const strokes = {
      casing: style.itineraryCasingSpec,
      dashed: style.itineraryDashedLineSpec,
      line: style.itineraryLineSpec,
    };
    // The layer's own options, and the paint its patch resolves to: the shipped one where the
    // case states none.
    const { kind: _kind, paint, ...options } = input;

    return wordOf(
      strokes,
      input.kind,
      "the kind",
    )({ ...options, paint: style.resolveMapPaint(paint) });
  },

  "geo.style.theme-tokens": async ({ input }) => {
    // The elements' tokens are custom properties: the sheet assigns each its light value and,
    // under the dark scheme, its dark one, and a consumer's value is the inline style a root
    // writes through `elementTokenStyle`, which outranks every rule of the sheet in either scheme.
    const { elementTokenStyle } = await import(
      "../../packages/elements-react/src/theme/rules/tokenStyle.ts"
    );
    const { dark, light, rings } = await stylesheetTokens();
    const schemes = { dark, light: new Map() };
    const property = (token) => `--mtya-${token}`;

    // The focus ring is drawn in its token wherever a control draws one, so the token a case reads
    // is the colour the ring takes, and a value a consumer states for another token leaves it.
    expect(
      Object.fromEntries(rings),
      "the ring each control draws under the keyboard's focus",
    ).toStrictEqual(
      Object.fromEntries(
        [...rings.keys()].map((selector) => [selector, "2px solid var(--mtya-focus-ring)"]),
      ),
    );
    const inline = elementTokenStyle(
      Object.fromEntries(
        Object.entries(input.overrides).map(([token, value]) => [
          property(token),
          tokenAsCss(value),
        ]),
      ),
    );
    const name = property(input.token);
    const css =
      inline[name] ?? wordOf(schemes, input.scheme, "the scheme").get(name) ?? light.get(name);

    expect(css, `a value for ${input.token}`).toBeDefined();

    return tokenOfCss(css);
  },

  "geo.layers.order": async ({ fixtureBody, input }) => {
    const {
      LayerRank,
      POI_SOURCE_LAYER_NAMES,
      poiSourceLayers,
      rankForTileLayer,
      tileSourceLayerRanks,
    } = await import("@mountaya/elements/layers");
    const { constants } = fixtureBody;
    // Each band of the stack by its name in the contract's spelling, in the order the enum
    // declares them, which is bottom to top.
    const bands = Object.entries(LayerRank)
      .filter(([, rank]) => typeof rank === "number")
      .map(([band, rank]) => [band.toLowerCase().replaceAll("_", "-"), rank]);

    expect(Object.keys(constants).sort(), "the constants the fixture states").toEqual([
      "layerRankBands",
      "poiSourceLayerNames",
      "poiSourceLayers",
      "tileSourceLayerRanks",
    ]);
    expect(bands, "the bands a layer stack draws in, bottom to top").toStrictEqual(
      Object.entries(constants.layerRankBands),
    );
    expect(tileSourceLayerRanks, "the rank each source layer draws at").toStrictEqual(
      constants.tileSourceLayerRanks,
    );
    // The list in its order, and the set by its members, which the fixture writes as an array
    // whose order says nothing.
    expect(
      { list: [...POI_SOURCE_LAYER_NAMES], set: [...poiSourceLayers].sort() },
      "the source layers that carry points of interest",
    ).toStrictEqual({
      list: constants.poiSourceLayerNames,
      set: [...constants.poiSourceLayers].sort(),
    });

    return rankForTileLayer(input.layer);
  },

  "geo.icons.glyph-parse": async ({ fixtureBody, input }) => {
    const { allowedAttributes, parseGlyph } = await import("@mountaya/elements/icons");
    const { attributes, tags } = fixtureBody.constants;

    // The lists the fixture states are the parse's: the attributes it publishes, and each shape
    // read as a shape when it is written alone.
    expect([...allowedAttributes].sort(), "the allowed attributes").toEqual([...attributes].sort());
    for (const tag of tags) {
      expect(parseGlyph(`<${tag}/>`), `the shape ${tag}`).toEqual([{ attributes: {}, tag }]);
    }

    return parseGlyph(input.markup);
  },

  "geo.icons.resolution": async ({ fixtureBody, input }) => {
    const icons = await import("@mountaya/elements/icons");
    const { roadAccessGlyph } = await import("@mountaya/elements/style");
    const { constants } = fixtureBody;

    expect(icons.ACTIVITY_MARKER_PREFIX, "the activity marker's prefix").toBe(
      constants.activityMarkerPrefix,
    );
    expect(icons.WAYPOINT_ICON_PREFIX, "the sprite id's prefix").toBe(constants.waypointIconPrefix);
    expect(icons.WAYPOINT_FALLBACK_GLYPH, "the fallback glyph").toBe(
      constants.waypointFallbackGlyph,
    );
    expect(icons.DEFAULT_WAYPOINT_COLOR, "the default colour").toBe(constants.defaultWaypointColor);
    expect(icons.DEFAULT_WAYPOINT_ICON, "the default icon").toBe(constants.defaultWaypointIcon);
    expect(icons.WAYPOINT_AMENITIES, "the amenities").toEqual(constants.waypointAmenities);

    // A sprite case states its colour, its icon or both, and a member it leaves out is the one a
    // new waypoint is drawn with: the published default.
    const sprite = () =>
      icons.waypointIconImageId(
        input.icon ?? icons.DEFAULT_WAYPOINT_ICON,
        input.color ?? icons.DEFAULT_WAYPOINT_COLOR,
      );
    // Which name a case resolves is read from the member its input states.
    const resolutions = {
      activity: () =>
        icons.activityMarkerIcon(
          icons.createIconProvider({
            markup: Object.fromEntries(input.held.map((glyph) => [glyph, '<path d="M0 0h1"/>'])),
            name: "held",
            paint: "stroke",
          }),
          input.activity,
        ),
      amenity: () => icons.amenityGlyph(input.amenity),
      color: sprite,
      icon: sprite,
      roadAccessKind: () => roadAccessGlyph(input.roadAccessKind),
    };
    const stated = Object.keys(resolutions).find((member) => Object.hasOwn(input, member));

    return wordOf(resolutions, stated, "the member the case states")();
  },

  "geo.icons.glyph-paint": async ({ fixtureBody, input }) => {
    const { glyphPaint } = await import("@mountaya/elements/icons");
    const { fillRule, lineCap, lineJoin, miterLimit } = fixtureBody.constants;

    // What a shape that states nothing is drawn with: the set's caps, joins, miter limit and fill
    // rule, the ones the fixture states.
    expect(glyphPaint(input.set), "the set's own paint").toMatchObject({
      fillRule,
      lineCap,
      lineJoin,
      miterLimit,
    });

    return input.shapes.map((shape) => glyphPaint(input.set, shape));
  },

  "geo.icons.bundled-sets": async ({ fixtureBody, input }) => {
    const icons = await import("@mountaya/elements/icons");
    const sets = { control: icons.lucideUiIconProvider, marker: icons.lucideIconProvider };
    const set = wordOf(sets, input.set, "the set");

    // Each bundled set is drawn as the fixture states it is.
    expect(
      { paint: set.paint, strokeWidth: set.strokeWidth, viewBox: set.viewBox },
      `the ${input.set} set`,
    ).toEqual(fixtureBody.constants[input.set]);

    return set.markup(input.glyph) ?? null;
  },

  "geo.icons.glyph-fallback": async ({ fixtureBody, input }) => {
    // The fallbacks are the elements' own, which a binding reads: the rule is read from source.
    const { placeGlyph } = await import("../../packages/elements/src/icons/rules/fallback.ts");
    const { badgeFallback } = await import(
      "../../packages/elements/src/profile/rules/amenityBadge.ts"
    );
    const { amenityGlyph } = await import("../../packages/elements/src/icons/rules/amenities.ts");
    const { WAYPOINT_FALLBACK_GLYPH } = await import(
      "../../packages/elements/src/icons/rules/waypoints.ts"
    );

    expect(WAYPOINT_FALLBACK_GLYPH, "the fallback pin").toBe(fixtureBody.constants.fallbackGlyph);

    // The installed set, holding the glyphs the case names and no other.
    const held = { has: (glyph) => input.held.includes(glyph) };
    // What stands in a badge: its glyph where the set draws it, else the text the surface writes.
    const badge = (surface) => () => {
      const glyph = amenityGlyph(input.amenity);
      if (held.has(glyph)) {
        return { glyph };
      }

      const text = badgeFallback(input.name, surface);

      return text === null ? null : { text };
    };
    const surfaces = {
      "badge-cell": badge("cell"),
      "badge-labelled": badge("labelled"),
      "badge-stack": badge("stack"),
      control: () => (held.has(input.glyph) ? { glyph: input.glyph } : null),
      place: () => {
        const glyph = placeGlyph(held, input.glyph);

        return held.has(glyph) ? { glyph } : null;
      },
    };

    return wordOf(surfaces, input.surface, "the surface")();
  },

  "geo.icons.glyph-set": async ({ fixtureBody, input }) => {
    const { createIconProvider } = await import("@mountaya/elements/icons");
    const { MountayaElementsError } = await import("@mountaya/elements/errors");

    // A set that states neither its box nor its width is drawn in the fixture's.
    const bare = createIconProvider({ markup: {}, name: "bare", paint: "stroke" });
    expect({ strokeWidth: bare.strokeWidth, viewBox: bare.viewBox }, "the defaults").toEqual(
      fixtureBody.constants,
    );

    try {
      const set = createIconProvider({ markup: {}, ...input });

      return {
        paint: set.paint,
        refused: false,
        strokeWidth: set.strokeWidth,
        viewBox: set.viewBox,
      };
    } catch (error) {
      expect(error, "the refusal").toBeInstanceOf(MountayaElementsError);

      return { paint: null, refused: true, strokeWidth: null, viewBox: null };
    }
  },

  "geo.icons.glyph-set-chain": async ({ input }) => {
    const { createIconProvider, fallbackProvider } = await import("@mountaya/elements/icons");
    const { MountayaElementsError } = await import("@mountaya/elements/errors");
    const sets = input.sets.map((set) => createIconProvider(set));

    try {
      const chain = fallbackProvider(...sets);

      return {
        glyphs: input.asked.map((glyph) => ({ glyph, markup: chain.markup(glyph) ?? null })),
        names: chain.names(),
        paint: chain.paint,
        refused: false,
        strokeWidth: chain.strokeWidth,
        viewBox: chain.viewBox,
      };
    } catch (error) {
      expect(error, "the refusal").toBeInstanceOf(MountayaElementsError);

      return {
        glyphs: [],
        names: [],
        paint: null,
        refused: true,
        strokeWidth: null,
        viewBox: null,
      };
    }
  },

  "geo.search.highlight": async ({ input }) => {
    const { highlightRanges, splitByRanges } = await import("@mountaya/elements/search");

    // The parts a row draws, rather than the index pairs it carries: a part is a run of the
    // title, which means the same in every language, where an index counts that language's units.
    return splitByRanges(input.title, highlightRanges(input.title, input.query));
  },

  "geo.format.locale-services": async ({ fixtureBody, input }) => {
    const { formatDate } = await import("@mountaya/elements/i18n");
    const { numberFormat } = await import("@mountaya/elements/profile");
    // A date of a length is the locale's own date style of that length, and a time of day of a
    // length its own time style. A time has no long or full length: those name the zone.
    const dateLengths = { full: "full", long: "long", medium: "medium", short: "short" };
    const timeLengths = { medium: "medium", short: "short" };

    const kinds = {
      // Through the one home every date is written through, which sets a French date in French
      // typography. The instant is the case's, or the fixture's constant where it names none, and
      // the zone the fixture's where a case names none. A case names a date length, a time length
      // or both, and each style is asked for only where its length is named. A zone the zone data
      // lacks writes nothing.
      dateTime: () => {
        expect(
          input.dateLength ?? input.timeLength,
          "a date length, a time length or both",
        ).toBeDefined();

        return formatDate(
          input.locale,
          new Date(input.instant ?? fixtureBody.constants.referenceDate),
          {
            ...(input.dateLength === undefined
              ? {}
              : { dateStyle: wordOf(dateLengths, input.dateLength, "the date length") }),
            ...(input.timeLength === undefined
              ? {}
              : { timeStyle: wordOf(timeLengths, input.timeLength, "the time length") }),
            timeZone: input.timeZone ?? fixtureBody.constants.timeZone,
          },
        );
      },
      number: () => numberFormat(input.locale, input.options ?? {}).format(input.value),
    };

    return wordOf(kinds, input.kind, "the kind")();
  },

  "geo.format.altitude-range": async ({ fixtureBody, input }) => {
    const { formatAltitudeRange } = await import("@mountaya/elements/profile");
    // The table a band is written by, which no entry point publishes.
    const { rangePatterns } = await import(
      "../../packages/elements/src/profile/rules/unitPatterns.ts"
    );

    // The patterns the fixture states are the table's, value for value.
    expect(rangePatterns, "the range patterns a band is written in").toStrictEqual(
      fixtureBody.constants.rangePatterns,
    );

    return formatAltitudeRange(input.min, input.max, input.units);
  },

  "geo.timezone.viewport": async ({ fixtureBody, input }) => {
    const { timezoneViewport } = await import("@mountaya/elements/timezone");
    const { constants } = fixtureBody;
    const answers = (names) =>
      Object.fromEntries(names.map((name) => [name, timezoneViewport(name)]));

    // The table the contract states, read back through the rule: every zone of it opens on its
    // viewport, and every name a runtime reports answers the zone it names.
    expect(Object.keys(constants).sort(), "the constants the fixture states").toEqual([
      "reportedZoneNames",
      "zoneViewports",
    ]);
    expect(
      answers(Object.keys(constants.zoneViewports)),
      "the viewport each zone opens on",
    ).toStrictEqual(constants.zoneViewports);
    expect(
      answers(Object.keys(constants.reportedZoneNames)),
      "the viewport each name a runtime reports answers",
    ).toStrictEqual(
      Object.fromEntries(
        Object.entries(constants.reportedZoneNames).map(([name, zone]) => [
          name,
          constants.zoneViewports[zone],
        ]),
      ),
    );

    return timezoneViewport(input.timeZone);
  },

  "geo.longitude.wrap": async ({ input }) => {
    const geo = await import("@mountaya/elements/geo");
    // Each case names the operation it asks for. One this runner does not know fails the case.
    const operations = {
      delta: () => geo.longitudeDelta(input.from, input.to),
      pastRange: () => geo.wrapLongitudePastRange(input.longitude),
      wrap: () => geo.wrapLongitude(input.longitude),
    };

    expect(Object.keys(operations), "an operation this runner reads").toContain(input.operation);

    return operations[input.operation]();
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

  "geo.profile.pace-clock": async ({ input }) => {
    const profile = await import("@mountaya/elements/profile");
    // Each case names the operation it asks for. One this runner does not know fails the case.
    const operations = {
      format: () => profile.formatPaceClock(input.minutes),
      fromClockNumber: () => profile.paceClockNumberToMinutes(input.value),
      parse: () => profile.parsePaceClock(input.text),
      toClockNumber: () => profile.paceMinutesToClockNumber(input.minutes),
    };

    expect(Object.keys(operations), "an operation this runner reads").toContain(input.operation);

    return operations[input.operation]();
  },

  "geo.profile.distance-ticks": async ({ input }) => {
    const { distanceTicks } = await import("@mountaya/elements/profile");

    return input.target === undefined
      ? distanceTicks(input.range, { length: input.length })
      : distanceTicks(input.range, { length: input.length }, input.target);
  },

  "geo.profile.plot-scale": async ({ fixtureBody, input }) => {
    const profile = await import("@mountaya/elements/profile");

    expect(
      {
        baseline: profile.PROFILE_BASELINE,
        bottomInset: profile.PROFILE_BOTTOM_INSET,
        topInset: profile.PROFILE_TOP_INSET,
        viewBox: profile.PROFILE_VIEWBOX,
      },
      "the square a profile is drawn in",
    ).toStrictEqual(fixtureBody.constants);

    return {
      x: profile.profileX(input.distance, input.totalDistance, input.window),
      y: profile.profileY(input.elevation, input.domain),
    };
  },

  "geo.profile.domain": async ({ input }) => {
    const { anchoredDomain, domainTicks } = await import("@mountaya/elements/profile");
    const anchors = { route: "route", "sea-level": "sea-level", window: "window" };
    const domain = anchoredDomain(
      input.series,
      wordOf(anchors, input.anchor ?? "route", "the anchor"),
      input.window,
    );

    return { max: domain.max, min: domain.min, ticks: [...domainTicks(domain)] };
  },

  "geo.profile.chart-path": async ({ input }) => {
    const { profileAreaPath, profilePolyline } = await import("@mountaya/elements/profile");
    const { domain, series, window } = input;

    return {
      area: areaCommands(profileAreaPath(series.points, series.totalDistance, domain, window)),
      line: polylinePoints(profilePolyline(series.points, series.totalDistance, domain, window)),
    };
  },

  "geo.profile.curve-stops": async ({ input }) => {
    const { curveStops } = await import("@mountaya/elements/profile");

    return curveStops(input.stretches, input.totalDistance, input.window);
  },

  "geo.profile.stretch-at": async ({ input }) => {
    const { classAt } = await import("@mountaya/elements/profile");

    return classAt(input.stretches, input.distance)?.name ?? null;
  },

  "geo.profile.slope-stretches": async ({ fixtureBody, input }) => {
    const { GRADE_WINDOW_METERS, SLOPE_COLOR_STOPS, slopeColors } = await import(
      "@mountaya/elements/profile"
    );

    expect(GRADE_WINDOW_METERS, "the grade window").toBe(fixtureBody.constants.gradeWindowMeters);
    expect(
      SLOPE_COLOR_STOPS.map(({ color, grade, key }) => ({ color, from: grade, key })),
      "the slope buckets",
    ).toStrictEqual(fixtureBody.constants.buckets);

    return slopeColors(input.series.points).map(({ color, from, label, to }) => ({
      color,
      from,
      key: label,
      to,
    }));
  },

  "geo.profile.grade-at": async ({ fixtureBody, input }) => {
    const { GRADE_WINDOW_METERS, gradeAt } = await import("@mountaya/elements/profile");

    expect(GRADE_WINDOW_METERS, "the grade window").toBe(fixtureBody.constants.gradeWindowMeters);

    return gradeAt(input.series.points, input.distance);
  },

  "geo.profile.scrub-grid": async ({ fixtureBody, input }) => {
    const { buildSlices, distanceForSlice, HIT_SLICES } = await import(
      "@mountaya/elements/profile"
    );

    expect(HIT_SLICES, "the columns a scrub reads").toBe(fixtureBody.constants.columns);

    // The columns as runs that resolve to one sample, a column of no sample resolving to none.
    const runs = [];
    for (const { index, slice } of buildSlices(input.series.points, input.window)) {
      const sample = index < 0 ? null : index;
      const open = runs.at(-1);
      if (open?.sample === sample) {
        open.last = slice;
      } else {
        runs.push({ first: slice, last: slice, sample });
      }
    }

    return {
      centres: input.centres.map((column) => distanceForSlice(column, input.window)),
      runs,
    };
  },

  "geo.profile.window-clamp": async ({ fixtureBody, input }) => {
    const { clampRange, MIN_RANGE_SPAN_METERS } = await import("@mountaya/elements/profile");

    expect(MIN_RANGE_SPAN_METERS, "the narrowest window").toBe(fixtureBody.constants.minSpanMeters);

    return clampRange(input.window, input.totalDistance);
  },

  "geo.profile.curve-placement": async ({ input }) => {
    const { placeOnCurve } = await import("@mountaya/elements/profile");
    // A place's cut-off is the instant its timing publishes, which the fixture writes beside it.
    const waypoints = input.waypoints.map(({ cutoffAt, ...waypoint }) =>
      cutoffAt === undefined ? waypoint : { ...waypoint, details: { timing: { cutoffAt } } },
    );
    // Every place is given at its distance, so no geometry is walked to project one.
    const { cutoffs, dividers, pins } = placeOnCurve({
      domain: input.domain,
      geojson: null,
      range: input.window,
      series: input.series,
      waypoints,
    });

    return {
      cutoffs: cutoffs.map(({ cutoffAt, key, x }) => ({ cutoffAt, key, x })),
      dividers: dividers.map(({ key, name, x, y }) => ({ key, name, x, y })),
      pins: pins.map(({ altitude, key, x, y }) => ({ altitude, key, x, y })),
    };
  },

  "geo.profile.axis-label-culling": async ({ fixtureBody, input }) => {
    const { cullCrowdedLabels } = await import("@mountaya/elements/profile");
    const hidden = [...cullCrowdedLabels(input.boxes)];

    // The gutter a name keeps where its caller names none is the fixture's.
    expect(hidden, "the default gutter").toStrictEqual([
      ...cullCrowdedLabels(input.boxes, fixtureBody.constants.gutterPixels),
    ]);

    return hidden;
  },

  "geo.profile.window-spans": async ({ input }) => {
    const { placeSpans } = await import("@mountaya/elements/profile");

    return placeSpans(input.spans, input.totalDistance, input.window).map(
      ({ end, from, index, start, to }) => ({ end, from, index, start, to }),
    );
  },

  "geo.profile.stat-strip": async ({ fixtureBody, input }) => {
    const { DEFAULT_STAT_STRIP_STATS, statStripCells } = await import("@mountaya/elements/profile");

    expect(DEFAULT_STAT_STRIP_STATS, "the figures a strip states by default").toStrictEqual(
      fixtureBody.constants.defaultStats,
    );

    return statStripCells(input.characteristics, input.cursor, input.stats);
  },

  "geo.profile.cursor-readout": async ({ fixtureBody, input }) => {
    const profile = await import("@mountaya/elements/profile");
    const { constants } = fixtureBody;

    expect(
      {
        defaultStats: profile.DEFAULT_READOUT_STATS,
        elevationNoiseThresholdMeters: profile.ELEVATION_NOISE_THRESHOLD_METERS,
        gradeWindowMeters: profile.GRADE_WINDOW_METERS,
      },
      "what a readout reads by",
    ).toStrictEqual(constants);

    const point = input.series.points[input.index];
    expect(point, `sample ${input.index}`).toBeDefined();
    const { cells, grade, stretch } = profile.profileReadout(
      input.series,
      profile.cumulativeElevation(input.series.points),
      point,
      { stats: input.stats, stretches: input.stretches },
    );

    return {
      cells,
      grade,
      stretch: stretch === null ? null : { color: stretch.color, name: stretch.name },
    };
  },

  "geo.profile.section-chips": async ({ fixtureBody, input }) => {
    const { DEFAULT_SECTION_CHIP_STATS, sectionChipCells } = await import(
      "@mountaya/elements/profile"
    );

    expect(DEFAULT_SECTION_CHIP_STATS, "the figures a chip states by default").toStrictEqual(
      fixtureBody.constants.defaultStats,
    );

    return sectionChipCells(input.leg, input.stats);
  },

  "geo.profile.amenity-stacks": async ({ fixtureBody, input }) => {
    const { amenityStacks, DEFAULT_AMENITY_STACK_MAX } = await import("@mountaya/elements/profile");

    expect(DEFAULT_AMENITY_STACK_MAX, "the badges a stack shows by default").toBe(
      fixtureBody.constants.defaultMax,
    );

    // A place states its services as its details do, none where it states none.
    const places = input.places.map(({ amenities, key }) => ({
      details: amenities === undefined ? undefined : { amenities },
      key,
    }));

    return amenityStacks(places, input.max).map(({ counted, named, place, shown }) => ({
      counted,
      key: place.key,
      named,
      shown,
    }));
  },

  "geo.profile.segment-rows": async ({ input }) => {
    const { cumulativeElevation, itinerarySegmentRows } = await import(
      "@mountaya/elements/profile"
    );
    const rows = itinerarySegmentRows(
      input.series,
      cumulativeElevation(input.series.points),
      input.segments,
    );

    // A member the row does not have, a colour or the members of a group, is no member at all.
    return JSON.parse(JSON.stringify(rows));
  },

  "geo.profile.waypoint-rows": async ({ input }) => {
    const { cumulativeElevation, itineraryWaypointRows } = await import(
      "@mountaya/elements/profile"
    );

    return itineraryWaypointRows(
      input.geometry,
      input.series,
      cumulativeElevation(input.series.points),
      input.waypoints,
    );
  },

  "geo.profile.segment-table-cells": async ({ fixtureBody, input }) => {
    const { DEFAULT_SEGMENT_TABLE_COLUMNS, segmentRowCell } = await import(
      "@mountaya/elements/profile"
    );

    expect(DEFAULT_SEGMENT_TABLE_COLUMNS, "the columns a table draws by default").toStrictEqual(
      fixtureBody.constants.defaultColumns,
    );

    // A row the fixture states with no colour has none, rather than one of no value.
    const row = JSON.parse(JSON.stringify(input.row));

    return (input.columns ?? DEFAULT_SEGMENT_TABLE_COLUMNS).map((column) =>
      segmentRowCell(row, column),
    );
  },

  "geo.profile.waypoint-table-cells": async ({ fixtureBody, input }) => {
    const { DEFAULT_WAYPOINT_TABLE_COLUMNS, waypointRowCell } = await import(
      "@mountaya/elements/profile"
    );
    const { placeGlyph } = await import("@mountaya/elements/icons");
    const { constants } = fixtureBody;

    expect(DEFAULT_WAYPOINT_TABLE_COLUMNS, "the columns a table draws by default").toStrictEqual(
      constants.defaultColumns,
    );
    expect(placeGlyph({ has: () => false }, undefined), "the pin a place falls back to").toBe(
      constants.fallbackGlyph,
    );

    // The caller's formatter for a cut-off, which only a caller can write: it answers the moment
    // the case states, handed the instant the place's cut-off names, and a case that states none
    // has none.
    const formatCutoffAt =
      input.cutoffMoment === undefined
        ? undefined
        : (instant) => {
            expect(instant, "the place's own cut-off").toStrictEqual(
              new Date(input.row.details?.timing?.cutoffAt),
            );

            return input.cutoffMoment;
          };
    const options = {
      formatCutoffAt,
      icons: { has: (glyph) => input.held.includes(glyph) },
      units: input.units,
    };

    return (input.columns ?? DEFAULT_WAYPOINT_TABLE_COLUMNS).map((column) => {
      const cell = waypointRowCell(input.row, column, options);

      // A word is named by its key in the `profile` section; a place by its own name.
      return cell.column === "waypoint" && "word" in cell.label
        ? { ...cell, label: { word: `profile.${cell.label.word}` } }
        : cell;
    });
  },

  "geo.profile.amenity-filter": async ({ input }) => {
    const { amenityFilter, toggleAmenity } = await import("@mountaya/elements/profile");
    const { elementsStrings } = await import("@mountaya/elements/i18n");
    const { frElementsStrings } = await import("@mountaya/elements/i18n/fr");
    // The reader's names for the services, the words each language's table holds.
    const names = { en: elementsStrings.en.amenities, fr: frElementsStrings.amenities };
    const rows = input.places.map((amenities, index) => ({ details: { amenities }, index }));
    const picked =
      input.press === undefined ? input.picked : toggleAmenity(input.picked, input.press);
    const { available, shown } = amenityFilter(
      rows,
      picked,
      wordOf(names, input.language, "the language"),
      input.language,
    );

    return { chips: available, picked, rows: shown.map(({ index }) => index) };
  },

  "geo.profile.waypoint-card": async ({ input }) => {
    const { waypointCard } = await import("@mountaya/elements/profile");
    const { elementsStrings } = await import("@mountaya/elements/i18n");
    const { amenities, waypointCard: card } = elementsStrings.en;
    // The card's words as references to them, `section.key`: a label the card states is then the
    // word it reads, and a service the words name no word for is named by its own value.
    const referenced = (section, words) =>
      Object.fromEntries(Object.keys(words).map((key) => [key, `${section}.${key}`]));
    const copy = {
      amenities: referenced("amenities", amenities),
      waypointCard: {
        ...referenced("waypointCard", card),
        summary: { cutoffAt: String, openingHours: String, stop: String },
      },
    };
    const word = (text) =>
      /^(?:amenities|waypointCard)\.[a-zA-Z-]+$/.test(text) ? { word: text } : { value: text };
    // The caller's formatter, handed the instant the place's cut-off names, never its text.
    const formatCutoffAt =
      input.cutoffMoment === undefined
        ? undefined
        : (instant) => {
            expect(instant, "the place's own cut-off").toStrictEqual(
              new Date(input.details.timing?.cutoffAt),
            );

            return input.cutoffMoment;
          };
    const facts = waypointCard(input.details, copy, input.units, formatCutoffAt);

    return JSON.parse(
      JSON.stringify({
        contact: facts.contact.map((row) => ({ ...row, label: word(row.label) })),
        fields: facts.properties,
        services: facts.amenities.map(({ amenity, name }) => ({ amenity, name: word(name) })),
        timing: facts.timing.map((row) => ({ ...row, label: word(row.label) })),
      }),
    );
  },

  "geo.profile.waypoint-property-value": async ({ input }) => {
    const { waypointPropertyIsLink, waypointPropertyValue } = await import(
      "@mountaya/elements/profile"
    );
    // The caller's formatter for an instant, handed the instant the field's value names, never
    // its text.
    const formatInstant =
      input.instantMoment === undefined
        ? undefined
        : (instant) => {
            expect(instant, "the field's own instant").toStrictEqual(
              new Date(input.property.value),
            );

            return input.instantMoment;
          };

    return {
      href: waypointPropertyIsLink(input.property) ? input.property.value.trim() : null,
      text: waypointPropertyValue(input.property, input.units, formatInstant),
    };
  },

  "geo.profile.line-between": async ({ input }) => {
    const { lineBetween } = await import("@mountaya/elements/profile");

    return lineBetween(input.series.points, input.from, input.to);
  },

  "geo.profile.row-match": async ({ input }) => {
    const { rowAt, rowStandsFor } = await import("@mountaya/elements/profile");

    // A segment a map names, or a distance a profile's cursor stands at.
    const row =
      "id" in input
        ? input.rows.find((candidate) => rowStandsFor(candidate, input.id))
        : rowAt(input.rows, input.distance);

    return row?.id ?? null;
  },

  "geo.profile.classification-colors": async ({ fixtureBody, input }) => {
    const { surfaceColors, wayTypeColors } = await import("@mountaya/elements/profile");
    const { constants } = fixtureBody;

    expect(
      { surfaces: surfaceColors, unclassified: surfaceColors.unknown, wayTypes: wayTypeColors },
      "the classification palettes",
    ).toStrictEqual(constants);
    expect(wayTypeColors.unknown, "the grey the two tables share").toBe(constants.unclassified);

    const tables = { surface: surfaceColors, "way-type": wayTypeColors };

    return wordOf(wordOf(tables, input.kind, "the kind"), input.value, "the value");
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

  "geo.i18n.nested-scope": async ({ input }) => {
    const { elementsStrings, scopeOf } = await import("@mountaya/elements/i18n");
    const { frElementsStrings } = await import("@mountaya/elements/i18n/fr");
    // The scope outside every statement: English, the bundled sets, and the words of every
    // language the table holds handed over.
    const root = {
      controlIcons: "bundled-controls",
      language: "en",
      locale: "en",
      markerIcons: "bundled-markers",
      strings: elementsStrings.en,
      translations: { fr: frElementsStrings },
      uiIcons: "bundled-controls",
    };
    const scope = input.scopes.reduce(
      (outer, { controlGlyphs, language, locale, markerGlyphs, words }) =>
        scopeOf(outer, {
          controlIcons: controlGlyphs,
          language,
          locale,
          markerIcons: markerGlyphs,
          strings: words,
        }),
      root,
    );

    return {
      glyphs: { controls: scope.controlIcons, markers: scope.markerIcons },
      language: scope.language,
      locale: scope.locale,
      words: {
        controls: {
          zoomIn: scope.strings.controls.zoomIn,
          zoomOut: scope.strings.controls.zoomOut,
        },
      },
    };
  },

  "geo.i18n.counted-words": async ({ input }) => {
    const { resolveElementsStrings } = await import("@mountaya/elements/i18n");
    const { frElementsStrings } = await import("@mountaya/elements/i18n/fr");
    // The rules every word of the table is written by, which no entry point publishes.
    const { countedFormOf, countedText, filledText } = await import(
      "../../packages/elements/src/i18n/rules/wordForms.ts"
    );

    // Forms a host's words state in place of the table's are written by the rule the table's own
    // counted words are, in the words' language: English's for a language the table does not hold.
    if (input.forms !== undefined) {
      return countedText(
        input.forms,
        countedFormOf(input.count, input.language),
        input.count,
        input.language,
      );
    }

    const words = resolveElementsStrings(input.language, undefined, { fr: frElementsStrings });
    const word = input.word.split(".").reduce((section, key) => {
      expect(Object.keys(section), `the word ${input.word}`).toContain(key);

      return section[key];
    }, words);

    expect(word, `${input.word}, a word an element hands a value`).toBeTypeOf("function");

    // A template the reader's words hold in place of the table's is filled by the rule the
    // table's own is: a word of this SDK is a function, and the text it fills is the table's.
    // A word handed several values, or one by name, takes them as `values`.
    return input.template === undefined
      ? word(input.values ?? input.count ?? input.value)
      : filledText(input.template, input.values ?? input.value);
  },

  "geo.data.segment-groups": async ({ input }) => {
    const { applySegmentGroups } = await import("@mountaya/elements/data");

    return applySegmentGroups(input.segments, input.groups);
  },

  "geo.data.itinerary-resource": async ({ input }) => {
    const { ItineraryResourceEngine } = await import("@mountaya/elements/data");
    const reads = itineraryReads(input.answered);
    // One element watching, as a binding holds an engine while its element is drawn.
    const engine = new ItineraryResourceEngine({ source: null });
    const release = engine.subscribe(() => {});
    const steps = {
      answer: ({ request }) => {
        reads.answer(request);
      },
      configure: ({ itinerary, source, surface }) => {
        engine.configure(reads.question(itinerary, source, surface));
      },
      fail: ({ request }) => {
        reads.fail(request);
      },
    };

    const snapshots = [];
    try {
      for (const step of input.steps) {
        wordOf(steps, step.step, "the step")(step);
        await settleReads();
        const snapshot = engine.getSnapshot();
        // Where the case states its answer, the summary the element shows is read beside it.
        snapshots.push(
          input.answered === undefined
            ? shownResource(snapshot)
            : { characteristics: snapshot.characteristics, ...shownResource(snapshot) },
        );
      }
    } finally {
      release();
      engine.dispose();
    }

    return { requests: reads.sent(), snapshots };
  },

  "geo.data.itinerary-cache": async ({ fixtureBody, input }) => {
    const { ItineraryResourceEngine, invalidateItineraryResource } = await import(
      "@mountaya/elements/data"
    );
    const { ITINERARY_RESOURCE_CACHE_CAPACITY } = await import(
      "../../packages/elements/src/data/engines/itineraryResource.ts"
    );

    expect(ITINERARY_RESOURCE_CACHE_CAPACITY, "the answers kept per client").toBe(
      fixtureBody.constants.capacity,
    );

    const reads = itineraryReads();
    // The elements watching, by name, each an engine held for the whole case.
    const watching = new Map();
    const steps = {
      answer: ({ request }) => {
        reads.answer(request);
      },
      fail: ({ request }) => {
        reads.fail(request);
      },
      invalidate: ({ itinerary, source }) => {
        invalidateItineraryResource(reads.source(source), itinerary ?? undefined);
      },
      // An element that asks and goes, as one drawn for a moment does.
      read: ({ itinerary, source, surface }) => {
        const engine = new ItineraryResourceEngine(reads.question(itinerary, source, surface));
        engine.subscribe(() => {})();
        engine.dispose();
      },
      watch: ({ element, itinerary, source, surface }) => {
        const engine = new ItineraryResourceEngine(reads.question(itinerary, source, surface));
        watching.set(element, { engine, release: engine.subscribe(() => {}) });
      },
    };

    try {
      for (const step of input.steps) {
        wordOf(steps, step.step, "the step")(step);
        await settleReads();
      }

      return {
        requests: reads.sent(),
        shows: Object.fromEntries(
          [...watching].map(([element, { engine }]) => [
            element,
            shownResource(engine.getSnapshot()),
          ]),
        ),
      };
    } finally {
      for (const { engine, release } of watching.values()) {
        release();
        engine.dispose();
      }
    }
  },

  "geo.data.itinerary-segments": async ({ input }) => {
    const { itinerarySegments } = await import("@mountaya/elements/data");

    return JSON.parse(JSON.stringify(itinerarySegments(input)));
  },

  "geo.data.itinerary-waypoints": async ({ input }) => {
    const { itineraryWaypoints } = await import("@mountaya/elements/data");

    return JSON.parse(JSON.stringify(itineraryWaypoints(input)));
  },

  "geo.data.road-access-stretches": async ({ input }) => {
    const { roadAccessFeatures } = await import("@mountaya/elements/data");

    return roadAccessFeatures(input.geometry, input.info).map(({ geometry, properties }) => ({
      geometry,
      kind: properties.kind,
    }));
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

  "geo.search.section-order": async ({ fixtureBody, input }) => {
    const { SEARCH_FILTERS, SEARCH_TARGETS, SECTION_ORDER } = await import(
      "@mountaya/elements/search"
    );

    expect(SECTION_ORDER, "the order the sections render in").toEqual(
      fixtureBody.constants.sectionOrder,
    );
    expect(SEARCH_TARGETS, "the branches a search asks where none are listed").toEqual(
      fixtureBody.constants.sectionOrder,
    );
    expect(SEARCH_FILTERS, "the filters a list offers, in order").toEqual(
      fixtureBody.constants.filters,
    );

    return playSearch(input);
  },

  "geo.search.typing-pause": async ({ fixtureBody, input }) => {
    const { SEARCH_DEBOUNCE_MS } = await import("@mountaya/elements/search");

    expect(SEARCH_DEBOUNCE_MS, "the typing pause").toBe(fixtureBody.constants.typingPauseMs);

    return playSearch(input);
  },

  "geo.search.live-round": async ({ input }) => playSearch(input),

  "geo.search.broaden": async ({ input }) => playSearch(input),

  "geo.search.viewport-refresh": async ({ fixtureBody, input }) => {
    const { SEARCH_VIEWPORT_REFRESH_MS } = await import("@mountaya/elements/search");

    expect(SEARCH_VIEWPORT_REFRESH_MS, "the pause after the camera rests").toBe(
      fixtureBody.constants.viewportRefreshMs,
    );

    return playSearch(input);
  },

  "geo.search.focus": async ({ input }) => {
    const { requests } = await playSearch({
      camera: input.camera,
      pause: 0,
      query: "chamonix",
      scoped: input.scoped,
      steps: [],
      targets: ["places"],
    });
    expect(requests.length, "the requests of one round of one branch").toBe(1);
    const { bbox = null, focus = null } = requests[0].input;

    return { bbox, focus };
  },

  "geo.search.list-state": async ({ input }) => {
    const { SEARCH_FILTERS, searchListState } = await import("@mountaya/elements/search");
    const filters = Object.fromEntries(SEARCH_FILTERS.map((filter) => [filter, filter]));
    const states = {
      error: (id) => ({ kind: "error", message: `${id} failed` }),
      loading: () => ({ kind: "loading" }),
      settled: () => ({ kind: "settled" }),
    };
    const { fallback, searching, sections, settled } = input.snapshot;
    // The search as the list shows it, each row a row of its own section, titled as it is named.
    const snapshot = {
      fallbackActive: fallback,
      isSearching: searching,
      query: "chamonix",
      roundsSettled: settled ? 1 : 0,
      sections: sections.map(({ id, rows, state }) => ({
        id,
        results: rows.map((title, index) => ({
          id: `${id}:${index}`,
          payload: { itineraryId: `${id}-${index}`, kind: "itinerary" },
          title,
        })),
        state: wordOf(states, state, "the state")(id),
      })),
    };
    const shown = searchListState(snapshot, wordOf(filters, input.filter, "the filter"));

    return {
      failed: shown.failed.map(({ id }) => id),
      fallbackNote: shown.fallbackNote,
      nothingFound: shown.nothingFound,
      rows: shown.rows.map(({ title }) => title),
      status: shown.status,
    };
  },

  "geo.search.describe": async ({ fixtureBody, input }) => {
    const { describePlace, describePoi, describeWay } = await import("@mountaya/elements/search");
    const { defaultUnits } = await import("@mountaya/elements/profile");
    const { elevationFloorMeters, separator } = fixtureBody.constants;

    // The table the line reads, held through the line itself: the separator between two tokens,
    // and an elevation stated from the floor and not under it.
    const hut = (elevation) => ({
      category: "HUT",
      distanceMeters: 2000,
      elevation,
      name: "",
      osm: { id: "1", key: "tourism", type: "NODE", value: "alpine_hut" },
      point: [6.85, 45.85],
      tags: [],
    });
    expect(describePoi(hut(elevationFloorMeters)), "an elevation at the floor").toBe(
      `${elevationFloorMeters} m`,
    );
    expect(describePoi(hut(elevationFloorMeters - 1)), "an elevation under the floor").toBe(
      "2.0 km",
    );
    expect(
      describeWay({
        activityCompatible: [],
        highway: "path",
        name: "X",
        osm: { id: "1", key: "highway", type: "WAY", value: "path" },
        point: [6.85, 45.85],
        region: "Valais",
      }),
      "two tokens",
    ).toBe(`Path${separator}Valais`);

    const describers = { place: describePlace, poi: describePoi, way: describeWay };
    const { units, words } = input.wording ?? {};
    const wording = {
      resolveLabel:
        words === undefined ? undefined : ({ kind, value }) => words[kind]?.[value] ?? null,
      units: units === undefined ? undefined : { ...defaultUnits, ...units },
    };

    return wordOf(describers, input.kind, "the kind")(input.entity, wording);
  },

  "geo.search.pick": async ({ fixtureBody, input }) => {
    const { POINT_ZOOM } = await import("@mountaya/elements/camera");
    const { pickTarget } = await import("@mountaya/elements/search");

    expect(POINT_ZOOM, "the zoom a point is flown to").toBe(fixtureBody.constants.pointZoom);

    // A member the pick does not state is absent, as JSON writes it.
    return JSON.parse(JSON.stringify(pickTarget(input.payload)));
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

  "geo.layers.data-geojson": async ({ fixtureBody, input }) => {
    const layers = await import("@mountaya/elements/layers");

    expect(
      {
        placePointColor: layers.PLACE_POINT_COLOR,
        poiResultPointColor: layers.POI_RESULT_POINT_COLOR,
        suggestionAlternativeColor: layers.SUGGESTION_ALTERNATIVE_COLOR,
        suggestionChosenColor: layers.SUGGESTION_CHOSEN_COLOR,
      },
      "the colours a place, a POI and a suggestion are drawn in",
    ).toStrictEqual(fixtureBody.constants);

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

  "geo.layers.isochrone-color": async ({ fixtureBody, input }) => {
    const { ISOCHRONE_RAMP, isochroneColor } = await import("@mountaya/elements/layers");

    expect(ISOCHRONE_RAMP, "the ramp").toEqual(fixtureBody.constants.ramp);

    return isochroneColor(input.index);
  },

  "geo.layers.matrix-width": async ({ fixtureBody, input }) => {
    const { MATRIX_LINE_MAX_WIDTH, MATRIX_LINE_MIN_WIDTH, matrixLineWidth } = await import(
      "@mountaya/elements/layers"
    );

    expect(
      { maxWidth: MATRIX_LINE_MAX_WIDTH, minWidth: MATRIX_LINE_MIN_WIDTH },
      "the widths a connector is held within",
    ).toEqual(fixtureBody.constants);

    return matrixLineWidth(input.value, input.min, input.max);
  },

  "geo.layers.poi-style": async ({ fixtureBody, input }) => {
    const { poiCategoryStyles } = await import("@mountaya/elements/layers");
    // The table under the contract's own word for an icon, a glyph.
    const styles = Object.fromEntries(
      Object.entries(poiCategoryStyles).map(([category, { color, icon }]) => [
        category,
        { color, glyph: icon },
      ]),
    );

    expect(styles, "every category's style").toEqual(fixtureBody.constants.styles);

    return wordOf(styles, input.category, "the category");
  },

  "geo.layers.poi-category": async ({ fixtureBody, input }) => {
    const { omtCategoryToPoiEnum } = await import("@mountaya/elements/layers");

    // The table read back through the rule, one tile category at a time.
    for (const [tile, category] of Object.entries(fixtureBody.constants.categories)) {
      expect(omtCategoryToPoiEnum(tile), `the tile category ${tile}`).toBe(category);
    }

    return omtCategoryToPoiEnum(input.category);
  },

  "geo.layers.overlay-lookup": async ({ input }) => {
    const { findOverlay } = await import("@mountaya/elements/layers");

    return findOverlay(input.layers, input.slug, input.kind);
  },

  "geo.layers.hovered-itinerary": async ({ fixtureBody, input }) => {
    const { hoveredItinerary } = await import("@mountaya/elements/layers");
    const { SEGMENT_ID_PROPERTY, WAYPOINT_ID_PROPERTY } = await import(
      "../../packages/elements/src/layers/rules/hover.ts"
    );

    expect(
      { segmentProperty: SEGMENT_ID_PROPERTY, waypointProperty: WAYPOINT_ID_PROPERTY },
      "the properties the ids are read from",
    ).toEqual(fixtureBody.constants);

    return hoveredItinerary(input.features);
  },

  "geo.layers.selection": async ({ input }) => {
    const { ENRICHMENT_CATEGORY_SLUG, LayersSelectionEngine } = await import(
      "@mountaya/elements/layers"
    );
    const catalogue = layersCatalogueOf(input.catalogue, ENRICHMENT_CATEGORY_SLUG);
    // Every command the map is given, each answered at once, and the one catalogue read, held
    // until the case lands it.
    const calls = [];
    let shows = input.shows;
    let land = () => expect.unreachable("the selection read the catalogue");
    const command =
      (name) =>
      async (slug = null) => {
        calls.push({ command: name, slug });
      };
    const map = {
      addEnrichment: command("add-enrichment"),
      getTerrain: () => shows,
      loadLayers: () =>
        new Promise((landed) => {
          land = () => landed(catalogue);
        }),
      removeEnrichment: command("remove-enrichment"),
      setOverlay: command("overlay"),
      setTerrain: command("terrain"),
    };

    const engine = new LayersSelectionEngine({ map });
    const release = engine.subscribe(() => {});
    const steps = {
      catalogue: () => land(),
      enrichment: ({ slug }) => engine.toggleEnrichment(slug),
      overlay: ({ slug }) => engine.setOverlay(slug),
      shows: ({ terrain }) => {
        shows = terrain;
      },
      terrain: ({ slug }) => engine.setTerrain(slug),
    };

    const snapshots = [];
    try {
      for (const step of input.steps) {
        wordOf(steps, step.step, "the step")(step);
        await settleReads();
        snapshots.push(selectionShown(engine.getSnapshot()));
      }
    } finally {
      release();
      engine.dispose();
    }

    return { calls, snapshots };
  },

  "geo.layers.selection-outcome": async ({ input }) => {
    const { ENRICHMENT_CATEGORY_SLUG, LayersSelectionEngine } = await import(
      "@mountaya/elements/layers"
    );
    const catalogue = layersCatalogueOf(input.catalogue, ENRICHMENT_CATEGORY_SLUG);
    // Every command any map is given and every catalogue read, held open until a step settles
    // it, numbered by the order sent, across maps.
    const calls = [];
    const reads = [];
    const maps = new Map();
    const command = (map, name) => (slug) =>
      new Promise((accept, refuse) => {
        calls.push({ accept, command: name, map, refuse, slug: slug ?? null });
      });
    // One map per name, so a map the selection comes back to is the map it left.
    const mapOf = (name) => {
      if (!maps.has(name)) {
        const { shows } = wordOf(input.maps, name, "the map");

        maps.set(name, {
          addEnrichment: command(name, "add-enrichment"),
          getTerrain: () => shows,
          loadLayers: () =>
            new Promise((land, fail) => {
              reads.push({
                fail: () => fail(new Error("the catalogue read failed")),
                land: () => land(catalogue),
              });
            }),
          removeEnrichment: command(name, "remove-enrichment"),
          setOverlay: command(name, "overlay"),
          setTerrain: command(name, "terrain"),
        });
      }

      return maps.get(name);
    };
    const sent = (list, index, what) => {
      expect(list[index], `${what} ${index}, which was sent`).toBeDefined();

      return list[index];
    };

    const engine = new LayersSelectionEngine({ map: null });
    const release = engine.subscribe(() => {});
    const steps = {
      accept: ({ call }) => sent(calls, call, "call").accept(),
      catalogue: ({ read }) => sent(reads, read, "read").land(),
      enrichment: ({ slug }) => engine.toggleEnrichment(slug),
      fail: ({ read }) => sent(reads, read, "read").fail(),
      map: ({ map }) => engine.configure({ map: map === null ? null : mapOf(map) }),
      overlay: ({ slug }) => engine.setOverlay(slug),
      refuse: ({ call }) => sent(calls, call, "call").refuse(new Error("the map refused")),
      terrain: ({ slug }) => engine.setTerrain(slug),
    };

    const snapshots = [];
    try {
      for (const step of input.steps) {
        wordOf(steps, step.step, "the step")(step);
        await settleReads();
        const snapshot = engine.getSnapshot();
        snapshots.push({ ...selectionShown(snapshot), refused: snapshot.error !== null });
      }
    } finally {
      release();
      engine.dispose();
    }

    return {
      calls: calls.map(({ command: name, map, slug }) => ({ command: name, map, slug })),
      snapshots,
    };
  },

  "geo.layers.picker-rows": async ({ fixtureBody, input }) => {
    const { ENRICHMENT_CATEGORY_SLUG, layersPanelPress, layersPanelSections, POIS_OVERLAY_SLUG } =
      await import("@mountaya/elements/layers");

    expect(ENRICHMENT_CATEGORY_SLUG, "the category whose overlays stack").toBe(
      fixtureBody.constants.enrichmentCategory,
    );
    expect(POIS_OVERLAY_SLUG, "the overlay the points-of-interest picker drives").toBe(
      fixtureBody.constants.poisOverlay,
    );

    const sections = layersPanelSections({
      catalogue: input.catalogue,
      isLocked: (slug) => input.locked.includes(slug),
      language: input.language,
      // A case that states no time is a host offering none, and one that states no pick holds
      // none.
      offersTime: input.time ?? false,
      picked: input.picked ?? null,
      selection: input.selection,
    });
    const pressedIn = sections.find(({ rows }) => rows.some(({ slug }) => slug === input.press));

    if (input.press !== null) {
      expect(pressedIn, `a row of ${input.press}`).toBeDefined();
    }

    return {
      pressed:
        pressedIn === undefined
          ? null
          : layersPanelPress(
              pressedIn.choice,
              pressedIn.rows.find(({ slug }) => slug === input.press),
            ),
      // A heading's word is named by its key in the `layers` section, and the overlays' section
      // alone states the categories its switch offers.
      sections: sections.map((section) => ({
        ...("categories" in section
          ? { categories: section.categories.map(({ name, slug }) => ({ name, slug })) }
          : {}),
        category: section.category,
        choice: section.choice,
        heading: { word: `layers.${section.heading.word}` },
        rows: section.rows.map(({ checked, label, mark, slug }) => ({
          checked,
          label,
          mark,
          slug,
        })),
      })),
    };
  },

  "geo.layers.selection-instant": async ({ input }) => {
    const { ENRICHMENT_CATEGORY_SLUG, LayersSelectionEngine } = await import(
      "@mountaya/elements/layers"
    );
    const catalogue = layersCatalogueOf(input.catalogue, ENRICHMENT_CATEGORY_SLUG);
    // Every command any map is given and every catalogue read, held open until a step settles
    // it, numbered by the order sent, across maps: a pin is one of the commands.
    const calls = [];
    const reads = [];
    const maps = new Map();
    const command = (map, name) => (argument) =>
      new Promise((accept, refuse) => {
        calls.push({ accept, argument: argument ?? null, command: name, map, refuse });
      });
    // One map per name, so a map the selection comes back to is the map it left.
    const mapOf = (name) => {
      if (!maps.has(name)) {
        const { shows } = wordOf(input.maps, name, "the map");

        maps.set(name, {
          addEnrichment: command(name, "add-enrichment"),
          getTerrain: () => shows,
          loadLayers: () =>
            new Promise((land, fail) => {
              reads.push({
                fail: () => fail(new Error("the catalogue read failed")),
                land: () => land(catalogue),
              });
            }),
          removeEnrichment: command(name, "remove-enrichment"),
          setInstant: command(name, "instant"),
          setOverlay: command(name, "overlay"),
          setTerrain: command(name, "terrain"),
        });
      }

      return maps.get(name);
    };
    const sent = (list, index, what) => {
      expect(list[index], `${what} ${index}, which was sent`).toBeDefined();

      return list[index];
    };
    // A pin is handed as the instant it names; one that names none is an Invalid Date, which the
    // selection reads as none pinned.
    const instantOf = (at) => (at === null ? null : new Date(at));
    const msOf = (instant) => (instant === null ? null : instant.getTime());

    const engine = new LayersSelectionEngine({ map: null });
    const release = engine.subscribe(() => {});
    const steps = {
      accept: ({ call }) => sent(calls, call, "call").accept(),
      catalogue: ({ read }) => sent(reads, read, "read").land(),
      enrichment: ({ slug }) => engine.toggleEnrichment(slug),
      fail: ({ read }) => sent(reads, read, "read").fail(),
      instant: ({ at }) => engine.setInstant(instantOf(at)),
      map: ({ map }) => engine.configure({ map: map === null ? null : mapOf(map) }),
      overlay: ({ slug }) => engine.setOverlay(slug),
      refuse: ({ call }) => sent(calls, call, "call").refuse(new Error("the map refused")),
      terrain: ({ slug }) => engine.setTerrain(slug),
    };

    const snapshots = [];
    try {
      for (const step of input.steps) {
        wordOf(steps, step.step, "the step")(step);
        await settleReads();
        const snapshot = engine.getSnapshot();
        snapshots.push({
          instant: msOf(snapshot.instant),
          overlay: snapshot.overlay,
          refused: snapshot.error !== null,
        });
      }
    } finally {
      release();
      engine.dispose();
    }

    // A pin is told by the instant the map was handed, and every other command by its slug.
    const bySlug = ({ argument }) => ({ slug: argument });
    const answers = {
      "add-enrichment": bySlug,
      instant: ({ argument }) => ({ instant: msOf(argument) }),
      overlay: bySlug,
      "remove-enrichment": bySlug,
      terrain: bySlug,
    };

    return {
      calls: calls.map((call) => ({
        command: call.command,
        map: call.map,
        ...wordOf(answers, call.command, "the command")(call),
      })),
      snapshots,
    };
  },

  "geo.layers.overlay-instant": async ({ input }) => {
    const { overlayInstant } = await import("@mountaya/elements/layers");
    // A pin that names no instant is handed as what TypeScript reads it as, an Invalid Date,
    // which the rule reads as none pinned.
    const instant = overlayInstant(
      input.pinned === null ? null : new Date(input.pinned),
      input.nowMs,
    );

    return instant === null ? null : instant.getTime();
  },

  "geo.layers.tile-timestamp": async ({ fixtureBody, input }) => {
    const { timestampedSources } = await import("@mountaya/elements/layers");
    // The parameter's name, which no entry point publishes.
    const { TIMESTAMP_PARAMETER } = await import(
      "../../packages/elements/src/layers/rules/tileTimestamp.ts"
    );

    expect(TIMESTAMP_PARAMETER, "the parameter a server reads the instant from").toBe(
      fixtureBody.constants.parameter,
    );

    // The catalogue as the Tile API writes it, with the members the case states and a
    // placeholder for every other the shape requires.
    const noLocales = { de: null, en: null, es: null, fr: null, it: null, ja: null, zh: null };
    const catalogue = {
      overlays: input.catalogue.overlays.map((category) => ({
        children: category.children.map(({ capabilities, slug, sources }) => ({
          capabilities,
          content_type: "application/x-protobuf",
          id: `overlay-${slug}`,
          locales: noLocales,
          slug,
          sources: sources.map(({ id, tiles }) => ({
            id,
            layers: [],
            tiles,
            type: "vector",
            zoom_max: 22,
            zoom_min: 0,
          })),
        })),
        id: `category-${category.slug}`,
        locales: noLocales,
        slug: category.slug,
      })),
      terrains: [],
    };

    return timestampedSources(catalogue, input.overlay, new Date(input.instant)).map(
      ({ sourceId, tiles }) => ({ source: sourceId, tiles }),
    );
  },

  "geo.layers.time-window": async ({ fixtureBody, input }) => {
    const { TIME_WINDOW_FUTURE_HOURS, TIME_WINDOW_PAST_HOURS, timeSliderWindow } = await import(
      "@mountaya/elements/layers"
    );

    expect(
      { futureHours: TIME_WINDOW_FUTURE_HOURS, pastHours: TIME_WINDOW_PAST_HOURS },
      "how far the track reaches either side of the clock's reading",
    ).toEqual(fixtureBody.constants);

    const track = timeSliderWindow(input.nowMs);

    return {
      instantsAt: input.stops.map((stop) => track.dateAt(stop)?.getTime() ?? null),
      maxValue: track.maxValue,
      nowValue: track.nowValue,
      startMs: track.startMs,
      // A pin that names no instant is handed as an Invalid Date, as the selection holds none.
      valuesOf: input.instants.map((instant) =>
        track.valueAt(instant === null ? null : new Date(instant)),
      ),
    };
  },

  "geo.layers.time-slider": async ({ fixtureBody, input }) => {
    const { timeSliderRelease, timeSliderTicks, timeSliderWindow } = await import(
      "@mountaya/elements/layers"
    );
    // The days the ticks label, which no entry point publishes.
    const { TIME_SLIDER_DAY_STOPS, TIME_SLIDER_LABELLED_DAYS } = await import(
      "../../packages/elements/src/layers/rules/timeSlider.ts"
    );

    expect(
      {
        dayStops: TIME_SLIDER_DAY_STOPS,
        labelledDays: TIME_SLIDER_LABELLED_DAYS.map(({ days, word }) => ({
          days,
          word: `layers.${word}`,
        })),
      },
      "the stops of a day, and the days a tick is labelled on",
    ).toEqual(fixtureBody.constants);

    const track = timeSliderWindow(input.nowMs);
    const released = timeSliderRelease(track, input.release);

    return {
      // The fill runs from the stop of the clock's reading, and a track of no instant holds the
      // slider under the word that says why: the track's own members, as a binding reads them.
      fillFrom: track.nowValue,
      held: track.startMs === null ? "layers.timeUnavailable" : null,
      released: released === null ? null : { pin: released.pin?.getTime() ?? null },
      ticks: timeSliderTicks(track).map(({ value, word }) => ({
        value,
        word: word === null ? null : `layers.${word}`,
      })),
      value: track.valueAt(input.pinned === null ? null : new Date(input.pinned)),
    };
  },

  "geo.layers.time-readout": async ({ input }) => {
    const { timeSliderReadout, timeSliderWindow } = await import("@mountaya/elements/layers");
    const track = timeSliderWindow(input.nowMs);

    // The readout is flat, its word and count beside the instant; the fixture names the word by
    // its key in the `layers` section, under `offset`.
    return input.values.map((value) => {
      const { count, instant, word } = timeSliderReadout(track, value);

      return { instant: instant?.getTime() ?? null, offset: { count, word: `layers.${word}` } };
    });
  },

  "geo.layers.poi-rows": async ({ input }) => {
    const { poiPanelNoteZoom, poiPanelRows } = await import("@mountaya/elements/layers");
    const { anyVisible, rows } = poiPanelRows({
      drawn: input.drawn,
      groups: input.groups?.map(({ id, keys }) => ({ id, keys, label: id })) ?? undefined,
      isKeyVisible: (key) => !input.hidden.includes(key),
      keys: input.keys ?? undefined,
    });

    return {
      master: anyVisible,
      // The note stands while the camera is below the zoom the picker names, as a control reads
      // a zoom threshold: reached at it and above it.
      note: !(input.zoom >= poiPanelNoteZoom(input.minZoom ?? undefined)),
      rows: rows.map(({ id, keys, visible }) => ({ id, keys: [...keys], on: visible })),
    };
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

  "geo.navigation.itinerary-route": async ({ fixtureBody, input }) => {
    const { readItineraryRoute } = await import("@mountaya/elements/navigation");
    // How near a waypoint stands for the waypoint said there to take its name, which no entry
    // point publishes.
    const { WAYPOINT_REACH_METERS } = await import(
      "../../packages/elements/src/navigation/rules/itineraryRoute.ts"
    );

    expect(WAYPOINT_REACH_METERS, "the reach a waypoint is named within").toBe(
      fixtureBody.constants.proximityMeters,
    );

    // The segments and the waypoints as REST answers them: the case writes each member the rule
    // reads, and the `id` and `mode` a typed builder needs.
    return readItineraryRoute(input.segments, input.waypoints);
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

  "geo.navigation.prompts": async ({ fixtureBody, input }) => {
    // The rule an engine that speaks announces a route's maneuvers by, which no entry point
    // publishes: no engine of this SDK speaks, so the rule is read from the package's source.
    const { duePrompt, guidancePlanOf, PROMPT_METERS, PROMPT_SLACK_METERS } = await import(
      "../../packages/elements/src/navigation/rules/prompts.ts"
    );
    const { followedRouteOf } = await import("@mountaya/elements/navigation");
    const { constants } = fixtureBody;

    expect(PROMPT_METERS, "the distance a maneuver is announced at").toBe(constants.promptMeters);
    expect(PROMPT_SLACK_METERS, "the slack a prompt falls due within").toBe(
      constants.promptSlackMeters,
    );

    // The route as an engine follows it: the steps the case writes tile its line, so they are the
    // steps followed, as written.
    const route = followedRouteOf({ duration: null, line: input.line, steps: input.steps });

    expect(route?.steps, "the steps the case writes, followed as written").toBe(input.steps);

    const plan = guidancePlanOf(route);
    const asks = {
      due: () => duePrompt(plan, input.progress)?.id ?? null,
      plan: () => plan,
    };

    return wordOf(asks, input.ask, "the question")();
  },

  "geo.navigation.engine-walk": async ({ input }) => {
    const { NavigationEngine } = await import("@mountaya/elements/navigation");
    const { MountayaElementsError } = await import("@mountaya/elements/errors");

    // The engine a binding drives, over a route source that answers when the case says so: each
    // request it sends is held open under its name until a step answers it with the route the
    // case holds under that name, or with a failure.
    const pending = new Map();
    const sent = [];
    const navigation = new NavigationEngine({
      route: (request) => {
        sent.push(request);

        return new Promise((resolve, reject) => {
          pending.set(request, { reject, resolve });
        });
      },
    });
    const held = (request) => {
      const answer = pending.get(request);

      expect(answer, `an answer to ${request}, which was sent`).toBeDefined();

      return answer;
    };
    // The failures the route source answered with, so a state tells one from the engine's own.
    const failedWith = new Set();
    // Each step answers whether the engine refused its command.
    const played = {
      answer: ({ request }) => {
        const { duration, line, steps } = wordOf(input.routes, request, "the route");

        held(request).resolve({ duration, line, steps });

        return false;
      },
      fail: ({ request }) => {
        const failure = new Error(`no route for ${request}`);
        failedWith.add(failure);
        held(request).reject(failure);

        return false;
      },
      // A position that names no place is refused as a call given a value it cannot take: the
      // engine throws, and is left as it was.
      position: ({ position }) => {
        try {
          navigation.setPosition(position);
        } catch (refusal) {
          expect(refusal, "a refused position").toBeInstanceOf(MountayaElementsError);

          return true;
        }

        return false;
      },
      reroute: ({ request }) => {
        navigation.reroute(request);

        return false;
      },
      start: ({ request }) => {
        navigation.start(request);

        return false;
      },
      stop: () => {
        navigation.stop();

        return false;
      },
    };
    // The failure a state reads: the route source's own, the engine's for a route of no vertex,
    // or none.
    const failureOf = (error) => {
      if (error === null) return null;
      if (failedWith.has(error)) return "route-failed";

      expect(error, "the engine's own failure, for a route of no vertex").toBeInstanceOf(
        MountayaElementsError,
      );

      return "empty-route";
    };
    const states = [];

    try {
      for (const step of input.steps) {
        const refused = wordOf(played, step.step, "the step")(step);
        // A macrotask runs after every microtask the step queued, so an answer it settled has
        // reached the engine before the state is read.
        await new Promise((settled) => {
          setTimeout(settled, 0);
        });

        // The state the engine committed last, however many it committed in the step.
        const { error, progress, status } = navigation.getSnapshot();

        states.push({
          ...(input.failures ? { failure: failureOf(error) } : {}),
          progress,
          ...(refused ? { refused: true } : {}),
          status,
        });
      }
    } finally {
      navigation.dispose();
    }

    return { sent, states };
  },
};
