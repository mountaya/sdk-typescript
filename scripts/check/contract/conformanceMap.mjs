// The conformance runners for the rendering engines' own behaviour: how a patch merges onto what a
// map holds, where an edit's magnet places a point, the images a map draws for its style (a marker
// sprite, the ids it answers with one, and a restricted stretch's stripe pattern), where its camera
// moves, what its point queries ask and answer, what it tells its host, what it credits and
// relabels, and what a closed map does; and what it draws: a specification, its layers by rank,
// key and visibility, its catalogue, overlays and base map, the latest request of each slot, an
// itinerary's restricted stretches, the Data API's results, its geometry slots, its markers and the
// result a search picked.
//
// `scripts/check/contract/conformance.test.mjs` spreads this object into its `RUNNERS`, so a
// capability whose runner lives here is covered exactly as one written there: an id the registry
// declares and no runner answers fails that suite, and a runner here for an id the registry dropped
// fails it too.
//
// A runner takes `{ fixtureBody, input, name }` (the whole fixture, one case's input, that case's
// name) and returns what the case expects, rebuilt from `input` alone: a runner that ignored its
// input would pass against any file. It imports the rule an engine applies inside its own body,
// so a case that fails names the rule and not a module that failed to load. A rule here is the
// engine's own and no entry point publishes it, so it is read from the package's source.
//
// A behaviour of the map itself is played on a real `MountayaMap` over the shared MapLibre
// stand-in of `packages/elements/test/mapLibreFake.ts` and the client of `clientFake.ts`
// ({@link mapEngine}), so what a case observes is what the map hands its renderer and tells its
// host, through the same code an application runs.
import { isDeepStrictEqual } from "node:util";

import { expect, vi } from "vite-plus/test";

import { wordOf } from "./conformanceWords.mjs";

/** The elements' source, from this directory. */
const ELEMENTS = "../../../packages/elements";

/**
 * The map's engine over the MapLibre stand-in, loaded once and kept: the `MountayaMap` class, the
 * stand-in's registry of the maps it built, and the client it is handed.
 *
 * MapLibre is mocked for this one load and no other. The modules a load of the map reaches keep the
 * stand-in they were evaluated with, so the registry is reset before the load and again after it,
 * and the mock is lifted between the two: a runner that imports a module reaching MapLibre later in
 * the run, as the studio's do, loads MapLibre itself and never the stand-in.
 */
let loadedEngine;
const mapEngine = () => {
  loadedEngine ??= (async () => {
    vi.resetModules();
    vi.doMock("maplibre-gl", async () =>
      (await import(`${ELEMENTS}/test/mapLibreFake.ts`)).fakeMapLibreModule(),
    );
    try {
      const { MountayaMap } = await import(`${ELEMENTS}/src/compose/engines/mountayaMap.ts`);
      const { built } = await import(`${ELEMENTS}/test/mapLibreFake.ts`);
      const { fakeClient } = await import(`${ELEMENTS}/test/clientFake.ts`);
      const { LayerRank } = await import(`${ELEMENTS}/src/layers/rules/order.ts`);

      return { built, fakeClient, LayerRank, MountayaMap };
    } finally {
      vi.doUnmock("maplibre-gl");
      vi.resetModules();
    }
  })();

  return loadedEngine;
};

/**
 * buildMap builds a map over the stand-in and the client double, on an empty style that loaded,
 * and answers it with the stand-in it draws into and the client's records.
 *
 * `prepare` is handed the client before the map is built, for a case whose client answers the
 * map's own first reads otherwise. `options` are the map's own, laid over the empty style.
 */
const buildMap = async ({ client = {}, options = {}, prepare } = {}) => {
  const { built, fakeClient, MountayaMap } = await mapEngine();
  const held = fakeClient(client);
  prepare?.(held.client);
  const map = new MountayaMap({
    client: held.client,
    container: "map",
    style: { layers: [], sources: {}, version: 8 },
    ...options,
  });

  return { ...held, fake: built.at(-1), map };
};

/**
 * What happens to the client's credential between a request of the map's own leaving through the
 * map's transform and its answer arriving, by the credential `sentUnder` says the request left
 * under (`map.events.access-refused`, `map.events.access-standing`): under `current` the client
 * sends the same one still, and under `superseded` it has replaced its session token, as a refresh
 * does. The token is read off the client's projection at each request, so the next request
 * carries the new one.
 */
const credentialsSentUnder = {
  current: () => {},
  superseded: (transport) => {
    const { sessionToken } = transport.mapCredential;
    transport.mapCredential = {
      ...transport.mapCredential,
      sessionToken: `${sessionToken}_replaced`,
    };
  },
};

/** The credential a map of the access runners' is built under: a key, and a session token. */
const sentCredential = { publishableKey: "pk_live_test", sessionToken: "sess_sent" };

/** How many organization-read cases ran, which keeps each case's keys its own. */
let organizationCases = 0;

/** flushMicrotasks lets every promise settled so far run its handlers, and those they queue. */
const flushMicrotasks = async () => {
  for (let turn = 0; turn < 20; turn += 1) {
    await Promise.resolve();
  }
};

/**
 * refusedMember reads the member a refusal of the elements family names: its message names the
 * call refused, then the member, as in `jumpTo: center is [6, 90.0001]; pass ...`.
 */
const refusedMember = (error) => {
  expect(error?.name, "a refusal of the elements family").toBe("MountayaElementsError");
  const member = /^.*?: ([A-Za-z.]+) is /.exec(error.message)?.[1];
  expect(member, `the member named by ${JSON.stringify(error.message)}`).toBeTypeOf("string");

  return member;
};

/**
 * holdWindow sets the zoom window the stand-in holds, as a renderer is handed one: the ceiling
 * first where the floor lies above the ceiling it holds.
 */
const holdWindow = (fake, { max, min }) => {
  if (min > fake.getMaxZoom()) {
    fake.setMaxZoom(max);
    fake.setMinZoom(min);
  } else {
    fake.setMinZoom(min);
    fake.setMaxZoom(max);
  }
};

/** placeLayers places each layer a case names at its rank, as the map places its own. */
const placeLayers = (map, placed) => {
  for (const { id, rank } of placed) {
    map.addLayer({ id, source: "placed", type: "line" }, rank);
  }
};

/**
 * renderedOf writes the features a case says a renderer finds as MapLibre answers them: each with
 * its whole layer, its source and its state, which a query answers none of.
 */
const renderedOf = (features = []) =>
  features.map(({ layer, ...feature }) => ({
    ...feature,
    layer: { id: layer, source: "placed", type: "line" },
    source: "placed",
    state: {},
    type: "Feature",
  }));

/**
 * specificationOf writes the layers a case names as one vector source's, as the Tile API answers
 * a specification: each with its `id`, its `key` (its id where the case names none), its
 * `source_layer` and its `type`, at every zoom.
 */
const specificationOf = (name, layers) => ({
  sources: [
    {
      id: name,
      layers: layers.map(({ id, key, source_layer: sourceLayer, type }) => ({
        id,
        key: key ?? id,
        layout: null,
        paint: null,
        source_layer: sourceLayer,
        type,
        zoom_max: 22,
        zoom_min: 0,
      })),
      tiles: [`https://tiles.test/${name}/{z}/{x}/{y}`],
      type: "vector",
      zoom_max: 22,
      zoom_min: 0,
    },
  ],
});

/** visibilityOf reads how the renderer draws a layer: `none`, `visible`, or null for no layer. */
const visibilityOf = (fake, id) => {
  const layer = fake.getLayer(id);
  if (layer === undefined) {
    return null;
  }

  return layer.layout?.visibility === "none" ? "none" : "visible";
};

/**
 * analysisCalls reaches a map's calls for each kind of Data API result: its add, its edit, its
 * remove and its clear.
 */
const analysisCalls = (map) => ({
  directions: {
    add: (value) => map.addDirections(value),
    clear: () => map.clearDirections(),
    edit: (id, patch, options) => map.editDirections(id, patch, options),
  },
  isochrones: {
    add: (value) => map.addIsochrones(value),
    clear: () => map.clearIsochrones(),
    edit: (id, patch, options) => map.editIsochrones(id, patch, options),
  },
  places: {
    add: (value) => map.addPlaces(value),
    clear: () => map.clearPlaces(),
    edit: (id, patch, options) => map.editPlaces(id, patch, options),
  },
  pois: {
    add: (value) => map.setPointsOfInterest(value),
    clear: () => map.clearPointsOfInterest(),
    edit: (_id, patch, options) => map.editPointsOfInterest(patch, options),
  },
  suggestions: {
    add: (value) => map.addSuggestions(value),
    clear: () => map.clearSuggestions(),
    edit: (id, patch, options) => map.editSuggestions(id, patch, options),
  },
});

/** A square around a position, the area an isochrone band answers. */
const bandAround = ([lng, lat]) => ({
  coordinates: [
    [
      [lng - 0.01, lat - 0.01],
      [lng + 0.01, lat - 0.01],
      [lng + 0.01, lat + 0.01],
      [lng - 0.01, lat - 0.01],
    ],
  ],
  type: "Polygon",
});

/**
 * answerOf is what the Data API answers a query with, read from the query itself so a case reads
 * off the map which query it shows: isochrones a band per range value, the band's value that
 * value; suggestions three candidates; directions one route.
 */
const answerOf = (kind, input) => {
  const route = (seed) => ({
    distance: 1000,
    duration: 600,
    geometry: {
      coordinates: [
        [6.86, 45.83],
        [6.9, 45.9],
      ],
      type: "LineString",
    },
    seed,
    summary: `Route ${seed}`,
  });
  const answers = {
    directions: () => ({ routes: [route(0)] }),
    isochrones: () => ({
      isochrones: input.range.map((value) => ({
        area: 1,
        center: input.locations[0],
        geometry: bandAround(input.locations[0]),
        reachFactor: 1,
        value,
      })),
    }),
    suggestions: () => ({ routes: [route(0), route(1), route(2)] }),
  };

  return wordOf(answers, kind, "the kind")();
};

/** answeringQueries has a client answer every query at once, recording each one sent. */
const answeringQueries = (client) => {
  const sent = [];
  for (const kind of ["directions", "isochrones", "suggestions"]) {
    client.data[kind] = async (input) => {
      sent.push({ input, kind });

      return answerOf(kind, input);
    };
  }

  return { sent };
};

/**
 * heldQueries has a client hold every query until a case answers it, by the order it was sent in,
 * and fail one as cancelled the moment its request is cancelled, as the Data API client does.
 */
const heldQueries = (client) => {
  const sent = [];
  const held = [];
  for (const kind of ["directions", "isochrones", "suggestions"]) {
    client.data[kind] = (input, { signal } = {}) =>
      new Promise((resolve, reject) => {
        sent.push({ input, kind });
        held.push({ answer: () => resolve(answerOf(kind, input)), signal });
        signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
  }

  return {
    answer: (query) => {
      expect(held[query], `query ${query}, which was sent`).toBeDefined();
      held[query].answer();
    },
    cancelled: () => held.flatMap(({ signal }, query) => (signal?.aborted ? [query] : [])),
    sent,
  };
};

/**
 * drawnMarks reads what each named result draws: an isochrone band's value, or whether a
 * suggested candidate is the one chosen.
 */
const drawnMarks = (fake, ids) => {
  const drawn = {};
  for (const [name, id] of ids) {
    const source = fake.getSource(`mountaya-${id}`);
    if (source !== undefined) {
      drawn[name] = source.data.features.map(({ properties }) =>
        properties.mtyaKind === "suggestion" ? properties.chosen : properties.value,
      );
    }
  }

  return drawn;
};

/** A pointer event as MapLibre hands it: where it read the pointer, and whether a listener took it. */
const pointerEvent = ({ lngLat: [lng, lat], point: [x, y], taken = false }) => ({
  defaultPrevented: taken,
  lngLat: { lat, lng },
  point: { x, y },
});

/** One runner per capability id, keyed as `sdk/registry.yaml` in `mountaya/schemas` spells it. */
export const mapRunners = {
  "map.readout.open": async ({ fixtureBody, input }) => {
    const { ReadoutEngine } = await import("@mountaya/elements/layers");
    const { READOUT_DETAIL_ZOOM } = await import(`${ELEMENTS}/src/layers/rules/readout.ts`);

    expect(READOUT_DETAIL_ZOOM, "the detail zoom").toBe(fixtureBody.constants.detailZoom);

    const reads = [];
    const settles = [];
    const engine = new ReadoutEngine({
      readTile: (tile) => {
        reads.push({ x: tile.x, y: tile.y, z: tile.z });

        return new Promise((resolve, reject) => {
          settles.push({ reject, resolve, tile });
        });
      },
      source: async () => input.source,
    });

    for (const step of input.steps) {
      switch (step.step) {
        case "press":
          // A host that turned the readout off opens none; the press is still the map's to tell.
          if (input.readout) {
            engine.open(step.position, step.zoom);
          }
          break;
        case "answer": {
          const { resolve, tile } = settles[step.read];
          // A decoded tile is an ImageData's channels, with alpha.
          resolve({
            ...tile,
            rgba: step.pixels.flatMap((row) =>
              row.flatMap(([red, green, blue]) => [red, green, blue, 255]),
            ),
          });
          break;
        }
        case "fail":
          settles[step.read].reject(new Error("The tile failed."));
          break;
        case "move":
        case "tap":
          engine.close();
          break;
        default:
          throw new Error(`a step this runner does not play: ${step.step}`);
      }
      await flushMicrotasks();
    }

    const open = engine.getSnapshot();

    return {
      open: open === null ? null : { position: [...open.position], terrain: open.terrain },
      reads,
    };
  },

  "map.organization.read": async ({ input }) => {
    // The read is shared by key for the process's life, so each case's keys are its own: a key of
    // an earlier case answered would serve this one from what that case held. A key still starts
    // with `pk_`, as the map's credential checks ask.
    organizationCases += 1;
    const scope = `pk_case${organizationCases}_`;
    const reads = [];
    const settles = [];
    const postOrganizationLookup = ({ body }) => {
      reads.push({ publishable_key: body.publishable_key.slice(scope.length) });

      return new Promise((resolve, reject) => {
        settles.push({ reject, resolve });
      });
    };
    const maps = [];
    const loads = [];
    // A refusal of the map's own, read by its name: the map is loaded apart from this module, so
    // its error class is not this module's.
    const outcome = (error) => {
      if (error?.name !== "MountayaElementsError") {
        return "failed";
      }

      return /no publishable key/.test(error.message) ? "no-key" : "closed";
    };

    for (const step of input.steps) {
      switch (step.step) {
        case "map": {
          const { map } = await buildMap({
            client: {
              mapCredential: step.key === null ? {} : { publishableKey: `${scope}${step.key}` },
            },
            prepare: (client) => {
              client.studio = { ...client.studio, organizations: { postOrganizationLookup } };
            },
          });
          maps.push(map);
          break;
        }
        case "load": {
          const load = { got: null };
          loads.push(load);
          maps[step.map].loadOrganization().then(
            (organization) => {
              load.got = organization.read;
            },
            (error) => {
              load.got = outcome(error);
            },
          );
          break;
        }
        case "answer":
          settles[step.read].resolve({ data: { read: step.read, white_label: step.whiteLabel } });
          break;
        case "fail":
          settles[step.read].reject(new Error("The lookup failed."));
          break;
        case "timeout": {
          // The transport's own budget fails a read as any failure does.
          const timeout = new Error("The request reached its time budget.");
          timeout.name = "MountayaTimeoutError";
          settles[step.read].reject(timeout);
          break;
        }
        case "close":
          maps[step.map].destroy();
          break;
        default:
          throw new Error(`a step this runner does not play: ${step.step}`);
      }
      await flushMicrotasks();
    }

    return {
      held: maps.map((map) => map.getOrganization()?.read ?? null),
      loads: loads.map((load) => load.got),
      reads,
    };
  },

  "map.engine.patch": async ({ input }) => {
    // Through the map's own edit of a layer it places, whose paint holds what the case holds: what
    // the map holds after the edit is the paint it leaves the renderer with.
    const { LayerRank } = await mapEngine();
    const { fake, map } = await buildMap();
    map.addLayer(
      { id: "patched", paint: { ...input.held }, source: "patched", type: "line" },
      LayerRank.POI,
    );
    // The patch as a caller writes it, the members it carries as undefined included: JSON writes
    // none, so the case names them. A member the case spells as JSON text is read with the JSON
    // reader a map's values arrive through, which keeps no spelling of a number.
    const patch = { ...input.patch };
    for (const member of input.unstated ?? []) {
      patch[member] = undefined;
    }
    for (const [member, text] of Object.entries(input.spelled ?? {})) {
      patch[member] = JSON.parse(text);
    }
    // A layer the map does not draw is named by an id it never placed one under.
    const edited = input.drawn === false ? "undrawn" : "patched";
    const before = structuredClone(fake.getLayer("patched").paint);
    try {
      map.editLayer(edited, { paint: patch });
    } catch (error) {
      expect(error?.name, "a refusal of the elements family").toBe("MountayaElementsNotFoundError");
      // Refused, with the map left as it was.
      expect(fake.getLayer("patched").paint, "the layer the map draws").toStrictEqual(input.held);
      expect(fake.getLayer(edited), "a layer of the refused patch's own").toBeUndefined();

      return { refused: "not-found" };
    }

    const holds = fake.getLayer("patched").paint;
    if (input.spelled === undefined) {
      return holds;
    }

    // What the map holds, and whether it differs from what it held, compared as JSON values
    // compare: a number as a number, and text as text.
    return { changed: !isDeepStrictEqual(holds, before), holds };
  },

  "map.edit.snap": async ({ fixtureBody, input }) => {
    const { SNAP_THRESHOLD_PX, snapToActiveSegments } =
      await import("../../../packages/elements/src/draw/rules/snap.ts");

    expect(SNAP_THRESHOLD_PX, "the magnet's radius").toBe(fixtureBody.constants.snapThresholdPx);

    // The projection the fixture states: a longitude is an x and a latitude a y, one degree one
    // pixel, so a case's distances are the pixels the magnet measures.
    const identity = {
      project: ({ lat, lng }) => ({ x: lng, y: lat }),
      unproject: ([x, y]) => ({ lat: y, lng: x }),
    };

    return snapToActiveSegments({
      lngLat: input.cursor,
      map: identity,
      segments: input.segments,
      thresholdPx: SNAP_THRESHOLD_PX,
    });
  },

  "map.icons.marker-sprite": async ({ fixtureBody, input }) => {
    const { createIconProvider } = await import("@mountaya/elements/icons");
    const { describeMarkerSprite, MARKER_SPRITE_PX } =
      await import("../../../packages/elements/src/compose/rules/markerSprite.ts");

    expect(MARKER_SPRITE_PX, "the sprite's size").toBe(fixtureBody.constants.spritePx);

    // The set the case states, holding the glyphs it names and no other.
    const set = createIconProvider({
      ...input.set,
      markup: Object.fromEntries(input.held.map((glyph) => [glyph, '<path d="M0 0h1"/>'])),
      name: "held",
    });

    return describeMarkerSprite(input.glyph, input.color, set);
  },

  "map.icons.missing-image": async ({ fixtureBody, input }) => {
    const { waypointIconImageId } = await import("@mountaya/elements/icons");
    const { poiIconImageId, readMarkerImageId } =
      await import("../../../packages/elements/src/compose/rules/markerSprite.ts");
    const { heldGlyphs, prefixes } = fixtureBody.constants;

    // The prefixes answered, read off the ids the map names its sprites by, each a glyph and a
    // colour after its prefix.
    expect(
      [waypointIconImageId("hut", "#ABCDEF"), poiIconImageId("hut", "#ABCDEF")],
      "the prefixes answered",
    ).toEqual(prefixes.map((prefix) => `${prefix}hut-abcdef`));

    // The set the map was built with, holding the glyphs the fixture names and no other.
    return readMarkerImageId(input.id, { has: (glyph) => heldGlyphs.includes(glyph) });
  },

  "map.icons.stripe-pattern": async ({ fixtureBody, input }) => {
    const { roadAccessColors } = await import("@mountaya/elements/style");
    const { roadAccessStripePattern } =
      await import("../../../packages/elements/src/compose/rules/stripeImage.ts");

    expect(roadAccessColors, "each kind's colour").toEqual(fixtureBody.constants.kindColors);
    wordOf(roadAccessColors, input.kind, "the kind");

    return roadAccessStripePattern(input.kind);
  },

  "map.camera.pose": async ({ input }) => {
    const { fake, map } = await buildMap();
    // The pose as a caller writes it, the members it carries as undefined included.
    const pose = { ...input.pose };
    for (const member of input.unstated ?? []) {
      pose[member] = undefined;
    }
    const moves = {
      ease: () => [map.easeTo(pose), fake.easeToCalls],
      fly: () => [map.flyTo(pose), fake.flyToCalls],
      jump: () => [map.jumpTo(pose), fake.jumpToCalls],
    };
    const refusals = {
      bearing: "number-refused",
      center: "position-refused",
      pitch: "number-refused",
      zoom: "number-refused",
    };

    let handed;
    try {
      [, handed] = wordOf(moves, input.move, "the move")();
    } catch (error) {
      // Refused before anything moves: the renderer was handed no move of any kind.
      expect([fake.easeToCalls, fake.flyToCalls, fake.jumpToCalls].flat()).toEqual([]);

      return { pose: null, refused: wordOf(refusals, refusedMember(error), "the member refused") };
    }

    expect(handed, "one move handed").toHaveLength(1);

    return { pose: handed[0], refused: null };
  },

  "map.camera.fit-options": async ({ input }) => {
    const { calls, fake, map } = await buildMap();
    // The options each fit is asked for, as the map's own `fitBounds` is handed them. Where the
    // camera then lands is `geo.camera.fit`'s case, and the fake's flights show it moved.
    const fits = vi.spyOn(map, "fitBounds").mock.calls;
    // The fit as a caller writes it, the members of its options carried as undefined included.
    let fit = input.fit;
    if (input.unstated !== undefined) {
      fit = { ...fit };
      for (const member of input.unstated) {
        fit[member] = undefined;
      }
    }
    const refusals = {
      bounds: "position-refused",
      duration: "number-refused",
      fit: "kind-mismatch",
      maxZoom: "number-refused",
      padding: "number-refused",
    };

    try {
      if (input.bounds !== undefined) {
        // A box the map is asked to frame itself, which draws nothing.
        map.fitBounds(input.bounds, fit);
        expect(calls, "the reads a framed box made").toEqual([]);
        expect(fake.flyToCalls, "the one flight of a framed box").toHaveLength(1);

        return { drawn: false, fit: fit ?? {}, refused: null };
      }

      const { drawn } = await map.setItinerary("itinerary", "fit" in input ? { fit } : {});
      expect(fits.length, "one fit at most").toBeLessThanOrEqual(1);
      expect(fake.flyToCalls, "a flight for each fit").toHaveLength(fits.length);

      return { drawn, fit: fits[0]?.[1] ?? null, refused: null };
    } catch (error) {
      // Refused before anything is read or drawn.
      expect(calls, "the reads a refused fit made").toEqual([]);
      expect(fake.layers, "the layers a refused fit drew").toEqual([]);
      expect(fake.flyToCalls, "the flights a refused fit made").toEqual([]);

      return {
        drawn: false,
        fit: null,
        refused: wordOf(refusals, refusedMember(error), "the member refused"),
      };
    }
  },

  "map.camera.zoom-window": async ({ fixtureBody, input }) => {
    const { MAP_ZOOM_DEFAULT_CEILING, MAP_ZOOM_FLOOR, readZoomLimits, zoomWindowAfter } =
      await import(`${ELEMENTS}/src/compose/rules/viewOptions.ts`);
    const { maplibreGlJs } = fixtureBody.constants;

    expect({ ceiling: MAP_ZOOM_DEFAULT_CEILING, floor: MAP_ZOOM_FLOOR }, "GL JS's own").toEqual(
      maplibreGlJs,
    );

    // A limit that is no finite number is refused as one, and every other refusal as a window the
    // renderer cannot hold.
    const refusalOf = (error) => {
      refusedMember(error);

      return error.message.includes("; pass a finite number,")
        ? "number-refused"
        : "window-refused";
    };

    if (input.floor === maplibreGlJs.floor && input.ceiling === maplibreGlJs.ceiling) {
      // GL JS's own limits: played on the map, which tells each window that moves.
      const { fake, map } = await buildMap();
      holdWindow(fake, input.held);
      let told = 0;
      map.on("zoomlimitschange", () => {
        told += 1;
      });

      return input.calls.map((zoom) => {
        const before = told;
        try {
          map.setConstraints({ zoom });

          expect(told - before, "told once at most").toBeLessThanOrEqual(1);

          return { refused: null, told: told > before, window: map.getZoomLimits() };
        } catch (error) {
          return { refused: refusalOf(error), told: told > before, window: map.getZoomLimits() };
        }
      });
    }

    // Another renderer's limits, read by the rule the map reads its window through.
    const renderer = { ceiling: input.ceiling, floor: input.floor };
    let held = input.held;

    return input.calls.map((zoom) => {
      try {
        const { moved, window } = zoomWindowAfter(
          held,
          readZoomLimits(zoom, held, "setConstraints", renderer),
        );
        held = window;

        return { refused: null, told: moved, window };
      } catch (error) {
        return { refused: refusalOf(error), told: false, window: held };
      }
    });
  },

  "map.camera.control-moves": async ({ input }) => {
    const { fake, map } = await buildMap();
    const { bearing, center, pitch, zoom } = input.camera;
    // The camera the stand-in stands at, and the window it holds it to.
    holdWindow(fake, input.window);
    fake.setZoom(zoom);
    fake.getCenter = () => ({ lat: center[1], lng: center[0] });
    fake.getBearing = () => bearing;
    fake.getPitch = () => pitch;
    const moves = {
      "reset-north": () => map.resetNorth(),
      "zoom-in": () => map.zoomIn(),
      "zoom-out": () => map.zoomOut(),
    };

    wordOf(moves, input.move, "the move")();

    // The renderer keeps every member of the camera the move does not hand it.
    expect(fake.easeToCalls, "one move handed").toHaveLength(1);
    const [handed] = fake.easeToCalls;

    return {
      bearing: handed.bearing ?? bearing,
      center: handed.center ?? center,
      pitch: handed.pitch ?? pitch,
      zoom: handed.zoom ?? zoom,
    };
  },

  "map.camera.locate": async ({ fixtureBody, input }) => {
    const { LOCATE_MAX_ZOOM } = await import(`${ELEMENTS}/src/geo/rules/camera.ts`);

    expect(LOCATE_MAX_ZOOM, "the zoom a fix is framed at at most").toBe(
      fixtureBody.constants.maxZoom,
    );

    // The device's own seam, which a map handed none takes: how old a fix the device made may be
    // and still be answered at once, and how long one is waited for, as it asks the device, held
    // to the two the fixture declares. The device is a browser's, answering every ask with a fix
    // where it stands.
    const { fixWaitMs, maxFixAgeMs } = fixtureBody.constants;
    const asks = [];
    vi.stubGlobal("navigator", {
      geolocation: {
        getCurrentPosition: (located, _failed, options) => {
          asks.push(options);
          located({ coords: { accuracy: 20, latitude: 45.83, longitude: 6.86 } });
        },
      },
    });
    const { map: devices } = await buildMap();
    await devices.locate();
    expect(asks, "one ask of the device").toHaveLength(1);
    expect(
      { fixWaitMs: asks[0].timeout, maxFixAgeMs: asks[0].maximumAge },
      "the device seam's maximum age and wait",
    ).toEqual({ fixWaitMs, maxFixAgeMs });
    vi.unstubAllGlobals();

    // The seam, answering the case's fix, and saying whether it was asked.
    let asked = false;
    const geolocation = {
      locate: async () => {
        asked = true;

        return input.fix;
      },
      permission: async () => "granted",
    };
    const { fake, map } = await buildMap({ options: { geolocation } });
    // The box and the ceiling the fix is framed with, as the map's own `fitBounds` is handed
    // them. Where the camera then lands is `geo.camera.fit`'s case.
    const fits = vi.spyOn(map, "fitBounds").mock.calls;
    if (input.closed) {
      map.destroy();
    }

    // What a refused locate says follows its "unavailable: ": the seam's reason, or the map closed.
    const refusals = {
      denied: ["fix-refused", "denied"],
      no_api: ["fix-refused", "no_api"],
      "the map is destroyed": ["closed", null],
      unavailable: ["fix-refused", "unavailable"],
    };

    try {
      await map.locate();
    } catch (error) {
      expect(error?.name).toBe("MountayaElementsError");
      expect(fits, "a refused locate frames nothing").toEqual([]);
      expect(fake.flyToCalls, "a refused locate moves nothing").toEqual([]);
      const said = /unavailable: (.+)\.$/.exec(error.message)?.[1];
      const [refused, reason] = wordOf(refusals, said, "the refusal");

      return { asked, framed: null, reason, refused };
    }

    expect(fits, "one fit").toHaveLength(1);
    expect(fake.flyToCalls, "one flight").toHaveLength(1);
    const [[bounds, options]] = fits;

    return {
      asked,
      framed: { bounds, maxZoom: options?.maxZoom },
      reason: null,
      refused: null,
    };
  },

  "map.query.layers": async ({ fixtureBody, input }) => {
    const { LayerRank } = await mapEngine();
    const { fake, map } = await buildMap();

    expect(
      {
        itineraryLine: LayerRank.ITINERARY_LINE,
        itineraryPoint: LayerRank.ITINERARY_POINT,
        poi: LayerRank.POI,
        zone: LayerRank.ZONE,
      },
      "the bands the queries read",
    ).toEqual(fixtureBody.constants.bands);

    // The live style: a layer the map placed and the style lost is gone from it, and every other
    // layer it holds is the base map's own, which the map never placed.
    placeLayers(map, input.placed);
    for (const { id } of input.placed) {
      if (!input.live.includes(id)) {
        fake.removeLayer(id);
      }
    }
    for (const id of input.live) {
      if (fake.getLayer(id) === undefined) {
        fake.layers.unshift({ id });
      }
    }

    // The layers a query asked about, or null where it asked the renderer nothing.
    const asked = (query) => {
      const before = fake.queries.length;
      expect(query([0, 0]), "no feature is under the point").toEqual([]);

      return fake.queries.length === before ? null : fake.queries.at(-1).layers;
    };

    return {
      features: asked((point) => map.featuresAt(point)),
      itineraries: asked((point) => map.itinerariesAt(point)),
      pois: asked((point) => map.poisAt(point)),
      zones: asked((point) => map.zonesAt(point)),
    };
  },

  "map.query.feature-shape": async ({ input }) => {
    const { LayerRank } = await mapEngine();
    const { fake, map } = await buildMap();
    const layers = [...new Set(input.rendered.map(({ layer }) => layer))];
    placeLayers(
      map,
      layers.map((id) => ({ id, rank: LayerRank.OVERLAY })),
    );
    fake.rendered = renderedOf(input.rendered);

    return map.featuresAt([0, 0]);
  },

  "map.query.elevation-at": async ({ input }) => {
    const { client, fake, map } = await buildMap();
    // The Data API's answer, and what the map asked it with.
    const asked = [];
    client.data.terrainSamples = async ({ locations }, { select } = {}) => {
      asked.push({ locations, select });

      return input.answer;
    };
    fake.queryRenderedFeatures = () => {
      throw new Error("the drawn terrain was read");
    };

    const elevation = await map.elevationAt(input.lngLat);

    expect(asked, "one sample asked").toHaveLength(1);

    return { asked: asked[0], elevation };
  },

  "map.events.pointer": async ({ input }) => {
    const { fake, map } = await buildMap();
    placeLayers(map, input.placed);
    const told = [];
    map.on("click", ({ lngLat, point }) => told.push({ event: "click", lngLat, point }));
    map.on("contextmenu", ({ lngLat, point }) =>
      told.push({ event: "contextmenu", lngLat, point }),
    );
    map.on("featureclick", ({ features, lngLat }) =>
      told.push({ event: "featureclick", features, lngLat }),
    );
    // The renderer's own event each gesture arrives as.
    const gestures = { click: "click", contextmenu: "contextmenu" };

    for (const step of input.steps) {
      const gesture = wordOf(gestures, step.step, "the gesture");
      fake.rendered = renderedOf(step.under);
      fake.fire(gesture, pointerEvent(step));
      // Told once every listener of the gesture has run, a microtask later.
      await flushMicrotasks();
    }

    return told;
  },

  "map.events.feature-hover": async ({ fixtureBody, input }) => {
    const { LayerRank } = await mapEngine();

    expect(
      { itineraryLine: LayerRank.ITINERARY_LINE, itineraryPoint: LayerRank.ITINERARY_POINT },
      "the bands a hover reads",
    ).toEqual(fixtureBody.constants.bands);

    // The frames the map asks for, drawn when a case's `frame` says so.
    const frames = new Map();
    let nextFrame = 1;
    vi.stubGlobal("requestAnimationFrame", (callback) => {
      frames.set(nextFrame, callback);
      nextFrame += 1;

      return nextFrame - 1;
    });
    vi.stubGlobal("cancelAnimationFrame", (id) => {
      frames.delete(id);
    });

    const { fake, map } = await buildMap();
    placeLayers(map, input.placed);
    const told = [];
    map.on("featurehover", ({ features, lngLat }) => told.push({ features, lngLat }));
    const steps = {
      frame: () => {
        const due = [...frames.values()];
        frames.clear();
        for (const callback of due) {
          callback(0);
        }
      },
      leave: (step) => {
        fake.fire("mouseout", pointerEvent(step));
      },
      move: (step) => {
        fake.rendered = renderedOf(step.under);
        fake.fire("mousemove", pointerEvent(step));
      },
    };

    for (const step of input.steps) {
      wordOf(steps, step.step, "the step")(step);
    }

    return told;
  },

  "map.events.access-refused": async ({ fixtureBody, input }) => {
    const { ACCESS_REFUSAL_STATUSES } = await import(
      `${ELEMENTS}/src/compose/rules/accessRefusal.ts`
    );
    const { LAYERS_MANIFEST_PATH } = await import(
      `${ELEMENTS}/src/compose/rules/layersManifest.ts`
    );

    expect(ACCESS_REFUSAL_STATUSES, "the statuses that refuse access").toEqual(
      fixtureBody.constants.refusalStatuses,
    );
    expect(LAYERS_MANIFEST_PATH, "the manifest's path").toBe(fixtureBody.constants.manifestPath);

    // The failure as it arrives: an error carrying the status and the address it states.
    const { status, url } = input.failure;
    const failure = Object.assign(new Error("the request failed"), {
      ...(status === undefined ? {} : { status }),
      ...(url === undefined ? {} : { url }),
    });

    // The page the map is drawn on, where the case states one: a Tile API address written as a
    // path is read against its origin, and an address told on that origin is read relative to it.
    if (input.pageOrigin !== undefined) {
      vi.stubGlobal("location", new URL(`${input.pageOrigin}/`));
    }
    const onThePage = (address) => {
      const parsed = URL.canParse(address) ? new URL(address) : undefined;

      return input.pageOrigin !== undefined && parsed?.origin === input.pageOrigin
        ? `${parsed.pathname}${parsed.search}${parsed.hash}`
        : address;
    };

    // What the map tells, read once it has settled: the refusal, with the address it names read
    // on the page, and whether an error was told, each error kept for what it carries.
    const listened = (map) => {
      const heard = { accessRefused: null, errors: [] };
      map.on("accessrequired", (refusal) => {
        expect(heard.accessRefused, "one refusal told").toBeNull();
        heard.accessRefused = refusal;
      });
      map.on("error", ({ error }) => {
        heard.errors.push(error);
      });

      return heard;
    };
    const answerOf = ({ accessRefused, errors }) => ({
      accessRefused:
        accessRefused === null ? null : { ...accessRefused, url: onThePage(accessRefused.url) },
      error: errors.length > 0,
    });

    // How the client's credential reads as a request is about to leave: as it holds it, or
    // throwing, where it cannot be read. The read's failure is what an error told of the request
    // carries.
    const readFailure = new Error("the credential cannot be read");
    const credentialReads = {
      readable: () => {},
      unreadable: (transport) => {
        const held = transport.mapCredential;
        transport.mapCredential = {
          ...held,
          get sessionToken() {
            throw readFailure;
          },
        };
      },
    };
    const causesOf = (error) => {
      const causes = [];
      for (let cause = error; cause instanceof Error; cause = cause.cause) {
        causes.push(cause);
      }

      return causes;
    };

    const requests = {
      // The manifest a map built with no style reads for itself, through its client.
      manifest: async () => {
        const { map } = await buildMap({
          client: { tilesBaseUrl: input.tilesBaseUrl },
          options: { style: undefined },
          prepare: (client) => {
            client.tiles.getTileLayers = async () => {
              throw failure;
            };
          },
        });
        const heard = listened(map);
        await map.loadLayers().catch(() => undefined);
        await flushMicrotasks();

        return answerOf(heard);
      },
      // A request the renderer makes for itself, reported on its error stream. It leaves through
      // the map's own transform under the credential the client sends, which the client then keeps
      // or replaces as `sentUnder` says, and its answer arrives. A failure stating no address
      // names no request the map can hold it against.
      renderer: async () => {
        const { client, fake, map } = await buildMap({
          client: { mapCredential: sentCredential, tilesBaseUrl: input.tilesBaseUrl },
        });
        const heard = listened(map);
        const sentUnder = wordOf(
          credentialsSentUnder,
          input.failure.sentUnder ?? "current",
          "the credential",
        );
        const read = wordOf(
          credentialReads,
          input.failure.credential ?? "readable",
          "how the credential reads",
        );
        // The credential the map's request for a style a switch asked for leaves with the second
        // time, where the case says the map asks for it again.
        const again =
          input.failure.again === undefined
            ? undefined
            : wordOf(credentialsSentUnder, input.failure.again, "the credential asked again with");
        const resourceType = again === undefined ? "Tile" : "Style";

        // A style a base-map switch asks for: MapLibre fetches its document, which the case's
        // failure answers, and keeps the base map it shows until one arrives.
        if (again !== undefined) {
          fake.holdsStyles = true;
          map.setStyle(url).catch(() => undefined);
          await flushMicrotasks();
        }

        read(client.transport);
        if (url !== undefined) {
          let thrown;
          try {
            fake.options.transformRequest(url, resourceType);
          } catch (error) {
            thrown = error;
          }
          // A request whose credential cannot be read never leaves: MapLibre reports what the
          // transform threw, and the status the request would have met is never heard.
          if (thrown !== undefined) {
            fake.fire("error", { error: thrown });
            await flushMicrotasks();
            const answer = answerOf(heard);
            expect(
              heard.errors.flatMap(causesOf),
              "the error told carries the read's failure",
            ).toContain(readFailure);

            return answer;
          }
        }
        sentUnder(client.transport);
        const asked = fake.setStyleCalls.length;
        fake.fire("error", { error: failure });

        if (again !== undefined) {
          // The map settles, and where it gives the refusal up asks for the style once more,
          // fetched under the credential the client sends then, which the client keeps or replaces
          // as `again` says before the answer arrives, the same failure again.
          fake.fire("idle");
          await flushMicrotasks();
          if (fake.setStyleCalls.length > asked) {
            fake.options.transformRequest(url, resourceType);
            again(client.transport);
            fake.fire("error", { error: failure });
          }
          fake.fire("idle");
          await flushMicrotasks();
          expect(
            fake.setStyleCalls.length - asked,
            "the style asked for once more at most",
          ).toBeLessThanOrEqual(1);
        }

        return answerOf(heard);
      },
    };

    return wordOf(requests, input.failure.request, "the request")();
  },

  "map.events.access-standing": async ({ input }) => {
    const { client, fake, map } = await buildMap({ client: { mapCredential: sentCredential } });
    let restored = 0;
    map.on("accessrestored", () => {
      restored += 1;
    });
    const steps = {
      // The base map shown before a switch shown again: the map asks for another style, whose
      // document fails to arrive, and MapLibre keeps the style it shows, reporting the failure
      // and settling with no style loading, as MapLibre GL JS does.
      givenBack: async () => {
        fake.failingStyles = 1;
        await map.setStyle({ layers: [], name: "asked", sources: {}, version: 8 });
        await flushMicrotasks();
      },
      // A request of the map's own refused with the step's status, a 402 where it states none: a
      // tile of the source, or a sprite for a refusal that names no source. It leaves through the
      // map's own transform under the credential the client sends, which the client then keeps or
      // replaces as `sentUnder` says, before the refusal arrives.
      refused: ({ sentUnder = "current", source, status = 402 }, index) => {
        const url =
          source === null
            ? `https://tiles.mountaya.com/v1/styles/outdoors/sprite-${index}.json`
            : `https://tiles.mountaya.com/v1/overlays/${source}/12/${index}/0`;
        fake.options.transformRequest(url, source === null ? "SpriteJSON" : "Tile");
        wordOf(credentialsSentUnder, sentUnder, "the credential")(client.transport);
        const error = Object.assign(new Error("refused"), { status, url });
        fake.fire("error", source === null ? { error } : { error, sourceId: source });
      },
      style: () => {
        fake.fire("style.load");
      },
      tile: ({ source }) => {
        fake.fire("sourcedata", { dataType: "source", sourceId: source, tile: {} });
      },
    };

    const answers = [];
    for (const [index, step] of input.steps.entries()) {
      // The sources the style holds as the answer arrives.
      if (step.held !== undefined) {
        fake.sources.clear();
        for (const id of step.held) {
          fake.sources.set(id, { type: "vector" });
        }
      }
      const before = restored;
      await wordOf(steps, step.step, "the step")(step, index);

      expect(restored - before, "told once at most").toBeLessThanOrEqual(1);

      answers.push({ restored: restored > before, standing: map.isAccessRequired() });
    }

    return answers;
  },

  "map.style.attribution": async ({ fixtureBody, input, name }) => {
    const { BASEMAP_ATTRIBUTION } = await import(`${ELEMENTS}/src/style/rules/attribution.ts`);

    expect(BASEMAP_ATTRIBUTION, "Mountaya's credit").toBe(fixtureBody.constants.mountayaCredit);

    // A style holding the case's sources in its order, each with the credit it states and a layer
    // of its own where the case draws it: what the map credits is what it answers. A source the
    // style names by its TileJSON's address states no credit of its own, and the renderer's source
    // holds the TileJSON's once it has read it, as MapLibre GL JS's does.
    const { fake, map } = await buildMap();
    for (const { attribution, drawn, id, tileJson } of input.sources) {
      if (tileJson === undefined) {
        fake.addSource(id, {
          type: "vector",
          ...(attribution === undefined ? {} : { attribution }),
        });
      } else {
        fake.addSource(id, { type: "vector", url: `https://tiles.test/${id}/tiles.json` });
        if (tileJson.attribution !== undefined) {
          fake.getSource(id).attribution = tileJson.attribution;
        }
      }
      if (drawn) {
        fake.addLayer({ id, source: id, type: "line" });
      }
    }

    const credits = map.getCredits();

    // The credits are compared as a set, the order a renderer lists them in being its own: where
    // they are the case's, each once, they are answered in the order the case lists them, and
    // otherwise as the map listed them, which the comparison then refuses.
    const expected = fixtureBody.cases.find((kase) => kase.name === name)?.expect;
    const asASet =
      Array.isArray(expected) &&
      new Set(credits).size === credits.length &&
      credits.length === expected.length &&
      expected.every((credit) => credits.includes(credit));

    return asASet ? expected : credits;
  },

  "map.style.label-scope": async ({ input }) => {
    const { fake, map } = await buildMap();
    const symbol = ({ id, textField }) => ({
      id,
      layout: { "text-field": textField },
      type: "symbol",
    });
    // The base map's labels, which the map never placed, then the map's own, drawn from a
    // specification as an itinerary's waypoint labels are, so they are drawn again over the base
    // map a switch brings in.
    for (const layer of input.base) {
      fake.addLayer(symbol(layer));
    }
    await map.setSpecification("placed", {
      sources: [
        {
          id: "placed",
          layers: input.placed.map(({ id, textField }) => ({
            id,
            key: id,
            layout: { "text-field": textField },
            paint: null,
            source: "placed",
            source_layer: "itinerary_points",
            type: "symbol",
            zoom_max: 22,
            zoom_min: 0,
          })),
          tiles: ["https://tiles.test/placed/{z}/{x}/{y}"],
          type: "vector",
          zoom_max: 22,
          zoom_min: 0,
        },
      ],
    });

    // Every label the map rewrites, in the order it rewrites them.
    const relabelled = [];
    const setLayoutProperty = fake.setLayoutProperty.bind(fake);
    fake.setLayoutProperty = (id, name, value) => {
      if (name === "text-field") {
        relabelled.push(id);
      }
      setLayoutProperty(id, name, value);
    };

    map.setLanguage(input.language);
    const asSet = relabelled.splice(0);
    if (input.switchTo === undefined) {
      return { afterSwitch: null, relabelled: asSet };
    }

    // The base map a switch brings in. The stand-in holds no document's layers, so the layers of
    // the one asked for are laid on as MapLibre lays them, before its style says it loaded.
    const next = { layers: input.switchTo.map(symbol), sources: {}, version: 8 };
    const setStyle = fake.setStyle.bind(fake);
    fake.setStyle = (style, options) => {
      setStyle(style, options);
      if (style === next) {
        fake.layers.push(...structuredClone(next.layers));
      }
    };
    await map.setStyle(next);
    await flushMicrotasks();

    return { afterSwitch: relabelled.splice(0), relabelled: asSet };
  },

  "map.engine.closed": async ({ input }) => {
    const { calls, dataCalls, fake, map } = await buildMap();
    // Before it closes: an itinerary drawn under the point, a zoom window, French labels, a
    // refusal of access standing, and a listener on every event the map tells.
    await map.setItinerary("itinerary");
    fake.rendered = renderedOf([
      {
        geometry: { coordinates: [6.86, 45.83], type: "Point" },
        layer: "itinerary-line",
        properties: {},
      },
    ]);
    map.setConstraints({ zoom: { max: 12, min: 8 } });
    map.setLanguage("fr");
    fake.fire("error", {
      error: Object.assign(new Error("refused"), { status: 402, url: "https://tiles.test/x" }),
      sourceId: "itinerary",
    });
    const told = [];
    for (const event of [
      "accessrequired",
      "accessrestored",
      "click",
      "contextmenu",
      "displaychange",
      "error",
      "featureclick",
      "move",
      "moveend",
      "styleload",
      "zoomlimitschange",
    ]) {
      map.on(event, () => told.push(event));
    }

    map.destroy();
    calls.length = 0;
    dataCalls.length = 0;
    // Every call that would change the renderer's camera, zoom window or style, recorded.
    let changed = false;
    for (const method of [
      "addLayer",
      "addSource",
      "easeTo",
      "fitBounds",
      "flyTo",
      "jumpTo",
      "moveLayer",
      "removeLayer",
      "removeSource",
      "setLayoutProperty",
      "setMaxBounds",
      "setMaxZoom",
      "setMinZoom",
      "setPaintProperty",
      "setStyle",
      "zoomIn",
      "zoomOut",
    ]) {
      fake[method] = () => {
        changed = true;
      };
    }

    let answer = null;
    if (input.renderer !== undefined) {
      const gestures = { click: "click" };
      fake.fire(
        wordOf(gestures, input.renderer, "the gesture"),
        pointerEvent({ lngLat: [6.86, 45.83], point: [1, 2] }),
      );
    } else {
      const calls = {
        destroy: () => map.destroy(),
        elevationAt: (lngLat) => map.elevationAt(lngLat),
        featuresAt: (point) => map.featuresAt(point),
        getLanguage: () => map.getLanguage(),
        getZoomLimits: () => map.getZoomLimits(),
        isAccessRequired: () => map.isAccessRequired(),
        jumpTo: (pose) => map.jumpTo(pose),
        project: (lngLat) => map.project(lngLat),
        setConstraints: (constraints) => map.setConstraints(constraints),
        setItinerary: (itinerary) => map.setItinerary(itinerary),
        unproject: (point) => map.unproject(point),
        zoomIn: () => map.zoomIn(),
      };
      answer = (await wordOf(calls, input.call, "the call")(...input.args)) ?? null;
    }
    await flushMicrotasks();

    return { answer, changed, read: calls.length + dataCalls.length > 0, told };
  },

  "map.road-access.layers": async ({ fixtureBody, input }) => {
    const { ROAD_ACCESS_KINDS } = await import("@mountaya/elements/data");
    const { roadAccessColors, roadAccessGlyph } = await import("@mountaya/elements/style");
    const { ROAD_ACCESS_STRIPE_IMAGE_PREFIX, ROAD_ACCESS_STRIPE_OPACITY, roadAccessLayersOf } =
      await import(`${ELEMENTS}/src/style/rules/roadAccessLine.ts`);
    const { LayerRank } = await mapEngine();
    const { constants } = fixtureBody;

    expect(ROAD_ACCESS_KINDS, "the kinds, most severe first").toEqual(constants.kinds);
    expect(
      Object.fromEntries(
        ROAD_ACCESS_KINDS.map((kind) => [
          kind,
          { color: roadAccessColors[kind], glyph: roadAccessGlyph(kind) },
        ]),
      ),
      "each kind's colour and glyph",
    ).toEqual(constants.kindStyles);
    expect(ROAD_ACCESS_STRIPE_IMAGE_PREFIX, "the stripe image's head").toBe(
      constants.stripeImagePrefix,
    );
    expect(ROAD_ACCESS_STRIPE_OPACITY, "the stripes' opacity").toBe(constants.stripeOpacity);
    expect(
      { icons: LayerRank.ITINERARY_POINT, stripes: LayerRank.ITINERARY_RESTRICTION },
      "the bands the stretches draw at",
    ).toEqual(constants.ranks);

    const layers = roadAccessLayersOf(input.source, { visible: input.shown });

    // A plain map draws the same layers beside the itinerary it is handed, with the host's word
    // on whether the stretches are shown.
    const { fake, map } = await buildMap();
    map.setAccessRestrictionsVisibility(input.shown);
    await map.setItinerary({ sources: [input.source] });
    const drawn = fake.layers.filter((layer) => layer["source-layer"] === constants.sourceLayer);
    expect(drawn, "the stretches the map drew").toEqual(layers.map(({ layer }) => layer));
    for (const { layer } of layers.filter(({ layer }) => layer.type === "symbol")) {
      expect(layer.layout["icon-size"], "the icons' size").toBe(constants.iconSize);
    }

    return JSON.parse(JSON.stringify(layers));
  },

  "map.analysis.layers": async ({ fixtureBody, input }) => {
    const layers = await import("@mountaya/elements/layers");
    const { resolveMapPaint } = await import("@mountaya/elements/style");
    const { analysisSpecs } = await import(`${ELEMENTS}/src/compose/rules/analysisKinds.ts`);
    const { constants } = fixtureBody;

    expect(
      {
        directionsLine: layers.DIRECTIONS_LINE_COLOR,
        isochroneFillOpacity: layers.ISOCHRONE_FILL_OPACITY,
        isochroneOutline: {
          color: layers.ISOCHRONE_LINE_COLOR,
          width: layers.ISOCHRONE_LINE_WIDTH,
        },
        matrixLine: { color: layers.MATRIX_LINE_COLOR, opacity: layers.MATRIX_LINE_OPACITY },
        resultPoint: {
          radius: layers.RESULT_POINT_RADIUS,
          strokeColor: layers.RESULT_POINT_STROKE_COLOR,
          strokeWidth: layers.RESULT_POINT_STROKE_WIDTH,
        },
      },
      "the palette results are drawn in",
    ).toEqual(constants.palette);
    expect(
      {
        color: layers.analysisProps.COLOR,
        kind: layers.analysisProps.KIND,
        width: layers.analysisProps.WIDTH,
      },
      "the properties a feature is stamped with",
    ).toEqual(constants.properties);
    expect(
      Object.fromEntries(Object.entries(analysisSpecs).map(([kind, { rank }]) => [kind, rank])),
      "each kind's band",
    ).toEqual(constants.ranks);

    const spec = wordOf(analysisSpecs, input.kind, "the kind");

    return JSON.parse(
      JSON.stringify({
        layers: spec.layers(input.sourceId, resolveMapPaint(input.paint)),
        rank: spec.rank,
      }),
    );
  },

  "map.analysis.slots": async ({ input }) => {
    const { POI_QUERY_SLOT } = await import(`${ELEMENTS}/src/compose/rules/analysisKinds.ts`);
    const { fake, map } = await buildMap();
    const kinds = analysisCalls(map);
    // The id each named result is drawn under, and the result the points of interest show. A
    // result a step adds under no name is named by the id the map draws it under: its handle's,
    // and for the points of interest the one id they are always drawn under.
    const ids = new Map();
    let pois = null;
    const steps = {
      add: async ({ kind, name, result }) => {
        const { id } = await wordOf(kinds, kind, "the kind").add(result);
        ids.set(name ?? id, id);
      },
      clear: ({ kind }) => {
        wordOf(kinds, kind, "the kind").clear();
      },
      pois: async ({ name, result }) => {
        await map.setPointsOfInterest(result);
        pois = name ?? POI_QUERY_SLOT;
      },
      remove: ({ id, name }) => {
        // The id a step names, or the one the result added under its name is drawn under: a name
        // nothing was added under is an id nothing is drawn under.
        map.removeDirections(id ?? ids.get(name) ?? "analysis:none:0");
      },
    };

    const answers = [];
    for (const step of input.steps) {
      await wordOf(steps, step.step, "the step")(step);
      await flushMicrotasks();
      // Every result drawn, by the name it was added under: each source the map holds a result
      // in is one of them.
      const named = new Map([...ids].map(([name, id]) => [`mountaya-${id}`, name]));
      if (pois !== null) {
        named.set(`mountaya-${POI_QUERY_SLOT}`, pois);
      }
      const drawn = {};
      for (const [sourceId, source] of fake.sources) {
        expect(named.has(sourceId), `the result drawn in ${sourceId}`).toBe(true);
        drawn[named.get(sourceId)] = source.data.features.map(
          ({ properties }) => properties.mtyaIndex,
        );
      }
      answers.push(drawn);
    }

    return answers;
  },

  "map.analysis.edit": async ({ input }) => {
    const { client, fake, map } = await buildMap();
    const queries = answeringQueries(client);
    const kinds = analysisCalls(map);
    const ids = new Map();
    const refusals = (error) => {
      if (error?.name === "MountayaElementsNotFoundError") {
        // The refusal names the kind the id holds where it holds another.
        return /: it holds an? [a-z]+ one\./.test(error.message) ? "kind-mismatch" : "not-found";
      }

      expect(error?.name, "a refusal of the elements family").toBe("MountayaElementsError");

      return "no-input";
    };
    const steps = {
      add: async ({ input: asked, kind, name, result }) => {
        const handle = await wordOf(kinds, kind, "the kind").add(asked ?? result);
        ids.set(name, handle.id);
      },
      edit: async ({ kind, name, options, patch, unstated }) => {
        // The patch as a caller writes it, the members it carries as undefined included.
        const written = { ...patch };
        for (const member of unstated ?? []) {
          written[member] = undefined;
        }
        await wordOf(kinds, kind, "the kind").edit(
          ids.get(name) ?? "analysis:none:0",
          written,
          options ?? {},
        );
      },
    };

    const refused = [];
    for (const step of input.steps) {
      try {
        await wordOf(steps, step.step, "the step")(step);
        refused.push(null);
      } catch (error) {
        refused.push(refusals(error));
      }
      await flushMicrotasks();
    }

    return { drawn: drawnMarks(fake, ids), queries: queries.sent, refused };
  },

  "map.analysis.requests": async ({ input }) => {
    const { client, fake, map } = await buildMap();
    const queries = heldQueries(client);
    const kinds = analysisCalls(map);
    const ids = new Map();
    // Each call made, in order, and what became of it.
    const calls = [];
    const track = (promise, onAnswer) => {
      const index = calls.length;
      calls.push("waiting");
      promise.then(
        (answer) => {
          calls[index] = "answered";
          onAnswer?.(answer);
        },
        (error) => {
          calls[index] = error?.name === "AbortError" ? "cancelled" : "failed";
        },
      );
    };
    const steps = {
      add: ({ input: asked, kind, name }) => {
        track(wordOf(kinds, kind, "the kind").add(asked), (handle) => {
          ids.set(name, handle.id);
        });
      },
      answer: ({ query }) => {
        queries.answer(query);
      },
      clear: ({ kind }) => {
        wordOf(kinds, kind, "the kind").clear();
      },
      edit: ({ kind, name, patch }) => {
        track(wordOf(kinds, kind, "the kind").edit(ids.get(name), patch, {}));
      },
      remove: ({ name }) => {
        map.removeDirections(ids.get(name) ?? "analysis:none:0");
      },
    };

    for (const step of input.steps) {
      wordOf(steps, step.step, "the step")(step);
      await flushMicrotasks();
    }

    return {
      calls,
      cancelled: queries.cancelled(),
      drawn: drawnMarks(fake, ids),
      sent: queries.sent,
    };
  },

  "map.geometry.layers": async ({ fixtureBody, input }) => {
    const layers = await import("@mountaya/elements/layers");
    const { resolveMapPaint } = await import("@mountaya/elements/style");
    const { emptyGeometrySlots, geometrySlotLayers } = await import(
      `${ELEMENTS}/src/compose/rules/geometrySlots.ts`
    );
    const { constants } = fixtureBody;
    const paint = resolveMapPaint(input.paint);
    // Each slot's own colour as a map starts, and the source and band it draws that colour from.
    const geometrySlots = Object.fromEntries(
      Object.entries(emptyGeometrySlots).map(([slot, { color }]) => {
        const { rank, sourceId } = geometrySlotLayers(slot, color, paint);

        return [slot, { color, rank, sourceId }];
      }),
    );

    expect(geometrySlots, "each slot's source, band and colour").toEqual(constants.slots);
    expect(
      { radius: layers.RESULT_POINT_RADIUS, strokeWidth: layers.RESULT_POINT_STROKE_WIDTH },
      "the circle a highlighted point is drawn as",
    ).toEqual(constants.point);

    const slot = wordOf(geometrySlots, input.slot, "the slot");
    const color = input.color ?? slot.color;
    const drawn = geometrySlotLayers(input.slot, color, paint);

    // A map draws the same layers for its slot, a point being the geometry every layer takes.
    const { fake, map } = await buildMap({ options: { paint: input.paint } });
    const point = { coordinates: [6.86, 45.83], type: "Point" };
    const feature = { geometry: point, properties: {}, type: "Feature" };
    const writes = {
      emphasis: () => map.setEmphasis(feature, { color: input.color }),
      highlight: () => map.setHighlight(feature, { color: input.color }),
      preview: () => map.setPreview(point, { color: input.color }),
    };
    wordOf(writes, input.slot, "the slot")();
    await flushMicrotasks();
    expect(
      drawn.layers.map(({ id }) => fake.getLayer(id)),
      "the layers the map drew",
    ).toEqual(drawn.layers);

    return JSON.parse(JSON.stringify(drawn));
  },

  "map.geometry.slots": async ({ input }) => {
    const { defaultMapPaint } = await import("@mountaya/elements/style");
    const { geometrySlotLayers } = await import(`${ELEMENTS}/src/compose/rules/geometrySlots.ts`);
    const { fake, map } = await buildMap();
    // Each write as the map takes it: the highlight and the emphasis take a feature, and a
    // geometry an edit does not state is no feature either.
    const featureOf = (geometry) =>
      geometry === null || geometry === undefined
        ? geometry
        : { geometry, properties: {}, type: "Feature" };
    const writes = {
      clear: {
        emphasis: () => map.clearEmphasis(),
        highlight: () => map.clearHighlight(),
        preview: () => map.clearPreview(),
      },
      edit: {
        highlight: ({ color, geometry }) =>
          map.editHighlight({ color, feature: featureOf(geometry) }),
        preview: ({ color, geometry }) => map.editPreview({ color, geometry }),
      },
      set: {
        emphasis: ({ color, geometry }) => map.setEmphasis(featureOf(geometry), { color }),
        highlight: ({ color, geometry }) => map.setHighlight(featureOf(geometry), { color }),
        preview: ({ color, geometry }) => map.setPreview(geometry, { color }),
      },
    };

    const answers = [];
    for (const step of input.steps) {
      wordOf(wordOf(writes, step.step, "the step"), step.slot, "the slot")(step);
      await flushMicrotasks();

      // What each slot holds, as the map answers it, and what the map draws for each is what the
      // slot holds: its geometry in its colour.
      const held = Object.fromEntries(
        ["emphasis", "highlight", "preview"].map((slot) => [slot, map.getGeometry(slot)]),
      );
      for (const [slot, { color, geometry }] of Object.entries(held)) {
        const { sourceId } = geometrySlotLayers(slot, color, defaultMapPaint);
        const line = fake.getLayer(`${sourceId}-line`);
        expect(
          geometry === null
            ? null
            : {
                color: line?.paint?.["line-color"],
                geometry: fake.getSource(sourceId)?.data.features[0]?.geometry,
              },
          `what the map draws for the ${slot}`,
        ).toEqual(geometry === null ? null : { color, geometry });
      }
      answers.push(JSON.parse(JSON.stringify(held)));
    }

    return answers;
  },

  "map.marker.pin": async ({ fixtureBody, input }) => {
    const { markerPinSpec } = await import(`${ELEMENTS}/src/compose/rules/markerPin.ts`);
    const { heldGlyphs } = fixtureBody.constants;

    // The set the map draws markers with, holding the glyphs the fixture names and no other.
    return markerPinSpec(input, { has: (glyph) => heldGlyphs.includes(glyph) });
  },

  "map.marker.lifecycle": async ({ input }) => {
    const { markersAdded, markersEdited, markersRemoved } = await import(
      `${ELEMENTS}/src/compose/rules/markerRegistry.ts`
    );
    const refusals = (error) =>
      error?.name === "MountayaElementsNotFoundError"
        ? "not-found"
        : wordOf({ lngLat: "position-refused" }, refusedMember(error), "the member refused");
    const steps = {
      add: (pinned, { marker }) => markersAdded(pinned, marker),
      edit: (pinned, { id, patch, unstated }) => {
        // The patch as a caller writes it, the members it carries as undefined included.
        const written = { ...patch };
        for (const member of unstated ?? []) {
          written[member] = undefined;
        }

        return markersEdited(pinned, id, written);
      },
      remove: (pinned, { id }) => markersRemoved(pinned, id),
    };

    let pinned = [];

    return input.steps.map((step) => {
      let refused = null;
      try {
        pinned = wordOf(steps, step.step, "the step")(pinned, step);
      } catch (error) {
        refused = refusals(error);
      }

      return {
        markers: pinned.map(({ lngLat, marker }) => ({
          color: marker.color ?? null,
          glyph: marker.glyph ?? null,
          id: marker.id,
          label: marker.label ?? null,
          lngLat: [...lngLat],
        })),
        refused,
      };
    });
  },

  "map.search.result-highlight": async ({ fixtureBody, input }) => {
    const { SEARCH_HIGHLIGHT_SOURCE, searchHighlightLayers, searchHighlightStyle } = await import(
      `${ELEMENTS}/src/compose/rules/searchHighlight.ts`
    );
    const { lucideIconProvider } = await import(`${ELEMENTS}/src/icons/rules/lucideMarkers.gen.ts`);
    const { LayerRank } = await mapEngine();

    expect(
      { ...searchHighlightStyle, rank: LayerRank.CHROME, sourceId: SEARCH_HIGHLIGHT_SOURCE },
      "the highlight's paint, band and source",
    ).toEqual(fixtureBody.constants);

    const drawn = searchHighlightLayers(input.payload, {
      accent: input.accent,
      hasPointGlyph: input.hasPointGlyph,
    });

    // A map draws the same, in the accent its container is drawn under and with a glyph set that
    // holds a point or not as the case says.
    vi.stubGlobal("getComputedStyle", () => ({
      getPropertyValue: (name) => (name === "--mtya-accent" ? input.accent : ""),
    }));
    const icons = {
      ...lucideIconProvider,
      has: (glyph) =>
        (input.hasPointGlyph || glyph !== searchHighlightStyle.placeGlyph) &&
        lucideIconProvider.has(glyph),
    };
    const { fake, map } = await buildMap({ options: { icons } });
    map.setSearchHighlight(input.payload);
    // The drawing is loaded as the first result is drawn, a module read off the disk.
    await vi.waitFor(
      () => {
        expect(fake.getSource(drawn.sourceId), "the source the map drew").toBeDefined();
      },
      { interval: 5, timeout: 10_000 },
    );
    expect(fake.getSource(drawn.sourceId).data, "what the map drew").toEqual(drawn.data);
    expect(
      drawn.layers.map(({ id }) => fake.getLayer(id)),
      "the layers the map drew",
    ).toEqual(drawn.layers);

    return JSON.parse(
      JSON.stringify({
        layers: drawn.layers,
        rank: drawn.rank,
        sources: { [drawn.sourceId]: { data: drawn.data, type: "geojson" } },
      }),
    );
  },

  "map.profile.cursor-marker": async ({ fixtureBody, input }) => {
    const { CURSOR_MARKER_GLYPH, cursorMarkerIds, hideCursorMarker, showCursorMarker } =
      await import("@mountaya/elements/profile");
    const { markersAdded, markersEdited, markersRemoved } = await import(
      `${ELEMENTS}/src/compose/rules/markerRegistry.ts`
    );

    expect(
      { glyph: CURSOR_MARKER_GLYPH, markerIds: cursorMarkerIds },
      "the glyph and the ids an element's cursor is pinned with",
    ).toStrictEqual(fixtureBody.constants);

    // A map holding its markers as the map's own registry holds them, which refuses an edit of
    // an id it holds none under. Every write an element makes through it is recorded.
    let pinned = [];
    const writes = [];
    let writer = null;
    const map = {
      addMarker: (marker) => {
        pinned = markersAdded(pinned, marker);
        writes.push({
          color: marker.color ?? null,
          element: writer,
          glyph: marker.glyph,
          id: marker.id,
          lngLat: [...marker.lngLat],
          write: "add",
        });
      },
      editMarker: (id, patch) => {
        pinned = markersEdited(pinned, id, patch);
        writes.push({ element: writer, id, lngLat: [...patch.lngLat], write: "edit" });
      },
      removeMarker: (id) => {
        pinned = markersRemoved(pinned, id);
        writes.push({ element: writer, id, write: "remove" });
      },
    };

    // Each element pinned under its own id, as its binding writes on every change it is told.
    const elements = Object.fromEntries(
      Object.entries(cursorMarkerIds).map(([name, id]) => [
        name,
        { color: undefined, glyph: CURSOR_MARKER_GLYPH, id, pin: null, point: null },
      ]),
    );
    const written = (element) => {
      element.pin =
        element.point === null
          ? hideCursorMarker(map, element.pin, element.id)
          : showCursorMarker(map, element.pin, {
              color: element.color,
              glyph: element.glyph,
              id: element.id,
              lngLat: element.point,
            });
    };
    const steps = {
      leave: (element) => {
        element.point = null;
        written(element);
      },
      pin: (_element, { id, lngLat }) => {
        pinned = markersAdded(pinned, { glyph: "map-pin", id, lngLat });
      },
      point: (element, { lngLat }) => {
        element.point = lngLat;
        written(element);
      },
      remove: (_element, { id }) => {
        pinned = markersRemoved(pinned, id);
      },
      style: (element, { color, glyph }) => {
        element.color = color ?? element.color;
        element.glyph = glyph ?? element.glyph;
        written(element);
      },
      unmount: (element) => {
        element.pin = hideCursorMarker(map, element.pin, element.id);
        element.point = null;
      },
    };

    for (const step of input.steps) {
      // Another holder of an id names no element, and writes nothing an element made.
      writer = step.element ?? null;
      const element = writer === null ? null : wordOf(elements, writer, "the element");
      wordOf(steps, step.step, "the step")(element, step);
    }

    return {
      markers: pinned.map(({ lngLat, marker }) => ({
        color: marker.color ?? null,
        glyph: marker.glyph ?? null,
        id: marker.id,
        lngLat: [...lngLat],
      })),
      writes,
    };
  },

  "map.profile.emphasis": async ({ input }) => {
    const { lineBetween, writeLegEmphasis } = await import("@mountaya/elements/profile");
    // A map's emphasis slot, holding the last stretch written until a clear, and every write an
    // element makes to it.
    let slot = null;
    const writes = [];
    let writer = null;
    const map = {
      clearEmphasis: () => {
        slot = null;
        writes.push({ element: writer, write: "clear" });
      },
      setEmphasis: (feature, options) => {
        slot = { color: options?.color ?? null, geometry: feature.geometry };
        writes.push({ ...slot, element: writer, write: "set" });
      },
    };
    // The stretch each step points at: the leg's span cut from the series, or none.
    const stretches = {
      leave: () => null,
      point: ({ from, to }) => lineBetween(input.series.points, from, to),
      unmount: () => null,
    };
    const lit = new Map();

    for (const step of input.steps) {
      writer = step.element;
      const stretch = wordOf(stretches, step.step, "the step")(step);
      lit.set(writer, writeLegEmphasis(map, lit.get(writer) ?? false, stretch, step.color));
    }

    return { slot, writes };
  },

  "map.profile.table-rows": async ({ input }) => {
    const {
      CURSOR_MARKER_GLYPH,
      cursorMarkerIds,
      hideCursorMarker,
      isSegmentRowLit,
      litSegmentId,
      segmentRowCursor,
      showCursorMarker,
      waypointRowCursor,
      writeLegEmphasis,
    } = await import("@mountaya/elements/profile");
    const { markersAdded, markersEdited, markersRemoved } = await import(
      `${ELEMENTS}/src/compose/rules/markerRegistry.ts`
    );

    // A map holding its markers as the map's own registry holds them, and one emphasis slot.
    let markers = [];
    let emphasis = null;
    const map = {
      addMarker: (marker) => {
        markers = markersAdded(markers, marker);
      },
      clearEmphasis: () => {
        emphasis = null;
      },
      editMarker: (id, patch) => {
        markers = markersEdited(markers, id, patch);
      },
      removeMarker: (id) => {
        markers = markersRemoved(markers, id);
      },
      setEmphasis: (feature) => {
        emphasis = feature.geometry;
      },
    };

    // The two tables' rows, as each table derives them from the itinerary: a segment row keyed
    // by its leg's id, and a waypoint row by the place's key, running to the meter it is passed.
    const { points } = input.series;
    const tables = {
      segments: (input.segments ?? []).map(({ from, id, memberIds, to }) => ({
        from,
        id,
        key: id,
        memberIds,
        to,
      })),
      waypoints: (input.waypoints ?? []).map(({ at, key }) => ({ key, to: at })),
    };
    // What stands as each step is played: the row a reader points at in each table, the leg the
    // map's cursor is over, and the row the app names, which it goes on naming once it names one.
    const pointed = { segments: null, waypoints: null };
    let hovered = null;
    let highlighted;
    const steps = {
      highlight: ({ row }) => {
        highlighted = row;
      },
      hover: ({ segment }) => {
        hovered = segment;
      },
      leave: ({ table }) => {
        wordOf(tables, table, "the table");
        pointed[table] = null;
      },
      point: ({ row, table }) => {
        const found = wordOf(tables, table, "the table").find(({ key }) => key === row);
        expect(found, `the row ${row} of the ${table} table`).toBeDefined();
        pointed[table] = found;
      },
    };

    // What each table writes to the map once a step is played, as its binding writes it: its
    // cursor marker, pinned under its own id or taken down, and, for the segment table, the leg it
    // lights on the emphasis slot.
    const pins = { segments: null, waypoints: null };
    let lighting = false;
    const write = (table, id, cursor) => {
      pins[table] =
        cursor.marker === null
          ? hideCursorMarker(map, pins[table], id)
          : showCursorMarker(map, pins[table], {
              color: undefined,
              glyph: CURSOR_MARKER_GLYPH,
              id,
              lngLat: cursor.marker.lngLat,
            });
    };

    return input.steps.map((step) => {
      wordOf(steps, step.step, "the step")(step);

      const segmentCursor = segmentRowCursor(points, pointed.segments);
      write("segments", cursorMarkerIds.segmentTable, segmentCursor);
      write(
        "waypoints",
        cursorMarkerIds.waypointTable,
        waypointRowCursor(points, pointed.waypoints),
      );
      lighting = writeLegEmphasis(map, lighting, segmentCursor.stretch);

      const lit = litSegmentId(highlighted, hovered);

      return {
        emphasis: emphasis?.coordinates ?? null,
        lit: {
          segments: tables.segments
            .filter((row) => isSegmentRowLit(row, pointed.segments?.key ?? null, lit))
            .map(({ id }) => id),
          waypoints: tables.waypoints
            .filter(({ key }) => key === pointed.waypoints?.key)
            .map(({ key }) => key),
        },
        markers: markers.map(({ lngLat, marker }) => ({ id: marker.id, lngLat: [...lngLat] })),
      };
    });
  },

  "map.specification.style": async ({ input }) => {
    const { applySpecification } = await import("@mountaya/elements/style");
    // The style a renderer is handed, recorded as MapLibre's style specification writes it: the
    // sources by id, and the layers in the order they were added, each on top.
    const sources = {};
    const layers = [];
    const target = {
      addLayer: (layer, beforeId) => {
        expect(beforeId, "a layer drawn in the order listed").toBeUndefined();
        layers.push(layer);
      },
      addSource: (id, source) => {
        sources[id] = source;
      },
      getLayer: (id) => layers.find((layer) => layer.id === id),
      getSource: (id) => sources[id],
      removeLayer: () => {
        throw new Error("a drawing removed a layer");
      },
      removeSource: () => {
        throw new Error("a drawing removed a source");
      },
    };
    const refusals = { type: "type-refused" };

    try {
      applySpecification(target, input.specification, { hidden: new Set(input.hidden) });
    } catch (error) {
      expect({ layers, sources }, "what a refused specification drew").toEqual({
        layers: [],
        sources: {},
      });

      return {
        layers: [],
        refused: wordOf(refusals, refusedMember(error), "the member refused"),
        sources: {},
      };
    }

    return JSON.parse(JSON.stringify({ layers, refused: null, sources }));
  },

  "map.layers.rank-insertion": async ({ input }) => {
    const { fake, map } = await buildMap();
    // The base map's own layers, which the map never placed and which carry no rank.
    for (const id of input.base) {
      fake.addLayer({ id });
    }
    const steps = {
      place: ({ id, rank }) => {
        map.addLayer({ id, source: "placed", type: "line" }, rank);
      },
      remove: ({ id }) => {
        map.removeLayer(id);
      },
    };

    for (const step of input.steps) {
      wordOf(steps, step.step, "the step")(step);
    }

    return fake.getLayersOrder();
  },

  "map.layers.keys": async ({ input }) => {
    const { map } = await buildMap();
    // Each content drawn under its name, so a content asked for again takes its own place.
    for (const { content, layers } of input.drawn) {
      await map.setSpecification(content, specificationOf(content, layers));
    }
    for (const id of input.hidden) {
      map.setLayerVisibility(id, false);
    }

    return {
      keys: [...map.drawnLayerKeys()],
      keysInBand: [...map.drawnLayerKeys(input.band)],
      layerIds: [...map.layerIdsForKey(input.key)],
      shown: map.isKeyVisible(input.key),
    };
  },

  "map.layers.visibility": async ({ input }) => {
    const { fake, map } = await buildMap();
    let switches = 0;
    const steps = {
      clear: ({ content }) => {
        map.removeSpecification(content);
      },
      // A specification of its own on every draw, so a content drawn again is drawn again whole.
      draw: ({ content, layers }) =>
        map.setSpecification(
          content,
          specificationOf(
            content,
            layers.map((id) => ({ id, source_layer: "poi_food", type: "symbol" })),
          ),
        ),
      hide: ({ layer }) => {
        map.setLayerVisibility(layer, false);
      },
      show: ({ layer }) => {
        map.setLayerVisibility(layer, true);
      },
      // Another base map: a document of its own each time.
      switch: () => {
        switches += 1;

        return map.setStyle({ layers: [], name: `base-${switches}`, sources: {}, version: 8 });
      },
    };

    const answers = [];
    for (const step of input.steps) {
      await wordOf(steps, step.step, "the step")(step);
      await flushMicrotasks();
      answers.push(
        Object.fromEntries(
          input.watched.map((id) => [
            id,
            { drawn: visibilityOf(fake, id), shown: map.isLayerVisible(id) },
          ]),
        ),
      );
    }

    return answers;
  },

  "map.layers.manifest": async ({ input }) => {
    // Each read the map sends, held open until the case settles it, and the read each catalogue
    // it answers with came from.
    const reads = [];
    const readOfCatalogue = new Map();
    const readOf = (catalogue) => (catalogue === undefined ? null : readOfCatalogue.get(catalogue));
    const { map } = await buildMap({
      prepare: (client) => {
        client.tiles.getTileLayers = (options = {}) =>
          new Promise((resolve, reject) => {
            const index = reads.length;
            const catalogue = { overlays: [], terrains: [] };
            readOfCatalogue.set(catalogue, index);
            reads.push({
              answer: () => resolve({ data: catalogue }),
              fail: () => reject(new Error(`read ${index} failed`)),
              query: options.query ?? {},
            });
          });
      },
    });
    const told = [];
    map.on("layerschange", () => {
      told.push(readOf(map.getLayers()));
    });
    const loads = [];
    // What a load that does not land got: the failure of the read it waited on, which the client
    // rejects with, or the refusal of a closed map holding no catalogue, which the map raises.
    const notLanded = (error) =>
      error?.name === "MountayaElementsError" && /: the map is destroyed\b/.test(error.message)
        ? "closed"
        : "failed";
    const steps = {
      answer: ({ read }) => {
        reads[read].answer();
      },
      close: () => {
        map.destroy();
      },
      fail: ({ read }) => {
        reads[read].fail();
      },
      load: () => {
        const index = loads.length;
        loads.push(null);
        map.loadLayers().then(
          (catalogue) => {
            loads[index] = readOf(catalogue);
          },
          (error) => {
            loads[index] = notLanded(error);
          },
        );
      },
      scope: ({ organization }) => {
        map.setLayersOrganization(organization);
      },
    };

    for (const step of input.steps) {
      wordOf(steps, step.step, "the step")(step);
      await flushMicrotasks();
    }

    return {
      held: readOf(map.getLayers()),
      loads,
      reads: reads.map(({ query }) => query),
      told,
    };
  },

  "map.overlays.composition": async ({ input }) => {
    // Each overlay as the manifest lists it: one source of one layer, at every zoom, so drawing
    // it moves no camera.
    const overlayOf = (slug) => ({
      id: slug,
      locales: {},
      slug,
      sources: specificationOf(`${slug}-source`, [
        { id: `${slug}-layer`, key: slug, source_layer: slug, type: "fill" },
      ]).sources,
    });
    const { classic, enrichment } = input.overlays;
    const manifest = {
      overlays: [
        { children: classic.map(overlayOf), id: "classic", locales: {}, slug: "conditions" },
        { children: enrichment.map(overlayOf), id: "stacked", locales: {}, slug: "enrichment" },
      ],
      terrains: [],
    };
    const { fake, map } = await buildMap({
      prepare: (client) => {
        client.tiles.getTileLayers = async () => ({ data: manifest });
      },
    });
    const drawnOf = (slugs) => slugs.filter((slug) => fake.getLayer(`${slug}-layer`) !== undefined);
    const steps = {
      add: ({ slug }) => map.addEnrichment(slug),
      overlay: ({ slug }) => map.setOverlay(slug),
      remove: ({ slug }) => {
        map.removeEnrichment(slug);
      },
    };

    const answers = [];
    for (const step of input.steps) {
      let refused = null;
      try {
        await wordOf(steps, step.step, "the step")(step);
      } catch (error) {
        expect(error?.name, "a refusal of the elements family").toBe(
          "MountayaElementsNotFoundError",
        );
        // The refusal names the other kind where the manifest holds the slug as that kind.
        refused = /: it is (?:a classic overlay|an enrichment), which /.test(error.message)
          ? "kind-mismatch"
          : "not-found";
      }
      await flushMicrotasks();

      const overlay = drawnOf(classic);
      const enrichments = [...map.getEnrichments()];
      expect(overlay.length, "one classic overlay drawn at most").toBeLessThanOrEqual(1);
      expect(drawnOf(enrichment).sort(), "the enrichments drawn").toEqual([...enrichments].sort());
      answers.push({ enrichments, overlay: overlay[0] ?? null, refused });
    }

    return answers;
  },

  "map.overlays.instant": async ({ input }) => {
    // Each overlay as the manifest lists it: one vector source of one fill layer at every zoom,
    // drawn from the addresses the case states, its time resolved where `server` and `client`
    // say, the classic ones in one classic category and the enrichments in theirs.
    const sourceOf = (slug) => `${slug}-source`;
    const overlayOf = ({ client, server, slug, tiles }) => {
      const [source] = specificationOf(sourceOf(slug), [
        { id: `${slug}-layer`, key: slug, source_layer: slug, type: "fill" },
      ]).sources;

      return {
        capabilities: { client: { timestamp: client }, server: { timestamp: server } },
        content_type: "application/x-protobuf",
        id: slug,
        locales: {},
        slug,
        sources: [{ ...source, tiles }],
      };
    };
    const kinds = { classic: [], enrichment: [] };
    for (const entry of input.overlays) {
      wordOf(kinds, entry.kind, "the kind").push(entry.slug);
    }
    const listed = (kind) =>
      input.overlays.filter((entry) => kinds[kind].includes(entry.slug)).map(overlayOf);
    const manifest = {
      overlays: [
        { children: listed("classic"), id: "classic", locales: {}, slug: "conditions" },
        { children: listed("enrichment"), id: "stacked", locales: {}, slug: "enrichment" },
      ],
      terrains: [],
    };
    const { fake, map } = await buildMap({
      client: { mapCredential: sentCredential, tilesBaseUrl: input.tilesBaseUrl },
      prepare: (client) => {
        client.tiles.getTileLayers = async () => ({ data: manifest });
      },
    });

    // What the map tells as a step plays: the refusal, and whether an error was told.
    const heard = { accessRefused: null, errors: [] };
    map.on("accessrequired", (refusal) => {
      heard.accessRefused = refusal;
    });
    map.on("error", ({ error }) => {
      heard.errors.push(error);
    });

    let switches = 0;
    const steps = {
      add: ({ slug }) => map.addEnrichment(slug),
      // The renderer's failure of tile 3/4/5 of the first address the map draws the overlay's
      // source from, as MapLibre reports a tile it fetched: the request leaves through the map's
      // own transform, under the credential the client sends, and fails with the case's status.
      fail: ({ source, status }) => {
        const drawn = fake.getSource(sourceOf(source));
        expect(drawn?.tiles?.[0], `an address the map draws ${source} from`).toBeTypeOf("string");
        const url = drawn.tiles[0].replace("{z}", "3").replace("{x}", "4").replace("{y}", "5");
        fake.options.transformRequest(url, "Tile");
        fake.fire("error", {
          error: Object.assign(new Error("the tile failed"), { status, url }),
          sourceId: sourceOf(source),
        });
      },
      instant: ({ at }) => map.setInstant(at === null ? null : new Date(at)),
      overlay: ({ slug }) => map.setOverlay(slug),
      // A base-map switch whose style arrives, a document of its own each time, as
      // `map.basemap.replay` plays one.
      switch: async () => {
        switches += 1;
        fake.failingStyles = 0;
        await map.setStyle({ layers: [], name: `switch-${switches}`, sources: {}, version: 8 });
      },
    };

    const answers = [];
    for (const step of input.steps) {
      heard.accessRefused = null;
      heard.errors.length = 0;
      await wordOf(steps, step.step, "the step")(step);
      await flushMicrotasks();

      // What the map hands its renderer: the classic overlay and the enrichments drawn, and the
      // addresses each one's source holds there.
      const drawn = input.overlays
        .map(({ slug }) => slug)
        .filter((slug) => fake.getLayer(`${slug}-layer`) !== undefined);
      const overlay = drawn.filter((slug) => kinds.classic.includes(slug));
      const enrichments = [...map.getEnrichments()];
      expect(overlay.length, "one classic overlay drawn at most").toBeLessThanOrEqual(1);
      expect(
        drawn.filter((slug) => kinds.enrichment.includes(slug)).sort(),
        "the enrichments drawn",
      ).toEqual([...enrichments].sort());

      answers.push({
        enrichments,
        instant: map.getInstant()?.getTime() ?? null,
        overlay: overlay[0] ?? null,
        tiles: Object.fromEntries(
          drawn.map((slug) => [slug, [...(fake.getSource(sourceOf(slug))?.tiles ?? [])]]),
        ),
        told:
          step.step === "fail"
            ? { accessRefused: heard.accessRefused, error: heard.errors.length > 0 }
            : null,
      });
    }

    return answers;
  },

  "map.basemap.terrain": async ({ input }) => {
    const manifest = {
      overlays: [],
      terrains: input.terrains.map(({ dark, light, slug }) => ({
        id: slug,
        locales: {},
        slug,
        variants: {
          dark: { style: { url: dark }, tiles: {} },
          light: { style: { url: light }, tiles: {} },
        },
      })),
    };
    const { fake, map } = await buildMap({
      prepare: (client) => {
        client.tiles.getTileLayers = async () => ({ data: manifest });
      },
    });
    const steps = {
      terrain: ({ slug }) => map.setTerrain(slug),
      variant: ({ variant }) => map.setTerrainVariant(variant),
    };

    const answers = [];
    for (const step of input.steps) {
      let refused = null;
      try {
        await wordOf(steps, step.step, "the step")(step);
      } catch (error) {
        expect(error?.name, "a refusal of the elements family").toBe(
          "MountayaElementsNotFoundError",
        );
        refused = "not-found";
      }
      await flushMicrotasks();
      answers.push({
        refused,
        style: fake.setStyleCalls.at(-1) ?? null,
        terrain: map.getTerrain(),
        variant: map.getTerrainVariant(),
      });
    }

    return answers;
  },

  "map.basemap.replay": async ({ input }) => {
    // Each base map as a document of its own layers, which the stand-in lays on as the map is
    // built on one and as each document the map asks for commits: it holds no document's layers.
    const documentOf = (base) => ({
      layers: input.bases[base].map((id) => ({ id, type: "background" })),
      name: base,
      sources: {},
      version: 8,
    });
    const { fake, map } = await buildMap({ options: { style: documentOf(input.base) } });
    fake.layers.push(...documentOf(input.base).layers);
    const setStyle = fake.setStyle.bind(fake);
    fake.setStyle = (style, options) => {
      const arrives = fake.failingStyles === 0;
      setStyle(style, options);
      if (arrives) {
        fake.layers.push(...structuredClone(style.layers));
      }
    };
    const steps = {
      // A layer of the caller's own, added as a caller adds one by hand: over a source the caller
      // registers on the renderer itself, through the map at the step's rank.
      addByHand: ({ layer, rank, source }) => {
        fake.addSource(source, {
          data: { features: [], type: "FeatureCollection" },
          type: "geojson",
        });
        map.addLayer({ ...layer, source }, rank);
      },
      clear: ({ content }) => {
        map.removeSpecification(content);
      },
      draw: ({ content, layers }) =>
        map.setSpecification(content, specificationOf(content, layers)),
      hide: ({ layer }) => {
        map.setLayerVisibility(layer, false);
      },
      // The base maps asked for together, in order, and the switch waited out.
      switch: async ({ arrives, to }) => {
        fake.failingStyles = arrives ? 0 : to.length;
        await Promise.all(to.map((base) => map.setStyle(documentOf(base))));
      },
    };

    for (const step of input.steps) {
      await wordOf(steps, step.step, "the step")(step);
      await flushMicrotasks();
    }

    const baseLayers = new Set(Object.values(input.bases).flat());
    const shown = Object.keys(input.bases).filter((base) =>
      input.bases[base].every((id) => fake.getLayer(id) !== undefined),
    );
    expect(shown, "one base map shown").toHaveLength(1);
    const drawn = fake.getLayersOrder().filter((id) => !baseLayers.has(id));

    return {
      base: shown[0],
      drawn,
      hidden: drawn.filter((id) => visibilityOf(fake, id) === "none"),
    };
  },

  "map.slots.latest-request": async ({ input }) => {
    // Every read the map sends for a slot, held open under its name until the case answers it:
    // the id asked for, or the content a toggle reads.
    const reads = [];
    const held = new Map();
    const holdRead = (name, signal) => {
      reads.push(name);
      signal?.throwIfAborted();

      return new Promise((resolve, reject) => {
        held.set(name, () =>
          resolve({
            data: specificationOf(`source-${name}`, [
              { id: `line-${name}`, source_layer: "itinerary_lines", type: "line" },
            ]),
          }),
        );
        signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    };
    const { fake, map } = await buildMap({
      prepare: (client) => {
        client.tiles.getItinerarySpecification = ({ itinerary_id: id }, options = {}) =>
          holdRead(id, options.signal);
        client.tiles.getCollectionSpecification = ({ collection_id: id }, options = {}) =>
          holdRead(id, options.signal);
        client.tiles.getItinerariesSpecification = () => holdRead("itineraries");
        client.tiles.getZonesSpecification = () => holdRead("zones");
      },
    });
    const requests = {
      collection: (name, options) => map.setCollection(name, options),
      itinerary: (name, options) => map.setItinerary(name, options),
    };
    const toggles = {
      itineraries: (on) => map.setItineraries(on),
      zones: (on) => map.setZones(on),
    };
    const clears = {
      collection: () => map.clearCollection(),
      itineraries: () => map.setItineraries(false),
      itinerary: () => map.clearItinerary(),
      zones: () => map.setZones(false),
    };
    // The request each call asked for, so a step withdraws it, and its content.
    const withdrawals = new Map();
    const contentOf = new Map();
    const steps = {
      answer: ({ request }) => {
        held.get(request)?.();
      },
      clear: ({ content }) => {
        wordOf(clears, content, "the content")();
      },
      request: ({ content, request, withdrawable }) => {
        const controller = new AbortController();
        withdrawals.set(request, controller);
        contentOf.set(request, content);
        // Nobody awaits the call: its answer is read off the map. A withdrawn one rejects.
        wordOf(
          requests,
          content,
          "the content",
        )(request, withdrawable === true ? { signal: controller.signal } : {}).catch(
          () => undefined,
        );
      },
      toggle: ({ content, on }) => {
        contentOf.set(content, content);
        wordOf(toggles, content, "the content")(on);
      },
      withdraw: ({ request }) => {
        withdrawals.get(request)?.abort();
      },
    };

    for (const step of input.steps) {
      wordOf(steps, step.step, "the step")(step);
      await flushMicrotasks();
    }

    // The request each slot draws, read off the layer each read's specification draws.
    const drawn = { collection: null, itineraries: null, itinerary: null, zones: null };
    for (const [name, content] of contentOf) {
      if (fake.getLayer(`line-${name}`) !== undefined) {
        expect(drawn[content], `one request drawn for the ${content}`).toBeNull();
        drawn[content] = name;
      }
    }

    return { drawn, reads };
  },
};
