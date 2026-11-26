/**
 * The Data API results a map draws, as a table per kind: the client call that answers each, the
 * converter and the layers that draw it, the rank it bands at, and the members that tell a result
 * from an input.
 *
 * A table rather than a switch per verb, so the map's `add`, `edit`, `remove` and `clear` verbs
 * of every kind are one code path, and a kind is added as one row of each table.
 */

import type { Feature, FeatureCollection, Geometry } from "geojson";
import type { AddLayerObject } from "maplibre-gl";

import { MountayaElementsError, MountayaElementsNotFoundError } from "../../errors/rules/errors.js";
import {
  directionsToGeoJson,
  isochronesToGeoJson,
  matrixToGeoJson,
  placesToGeoJson,
  poisToGeoJson,
  suggestionsToGeoJson,
} from "../../layers/rules/geoJson.js";
import { LayerRank } from "../../layers/rules/order.js";
import type { MapPaint } from "../../style/rules/paint.js";
import {
  directionsLayers,
  isochroneLayers,
  matrixLayers,
  pointLayers,
  suggestionLayers,
} from "./analysisLayers.js";
import type { MountayaMapOptions } from "./mapOptions.js";
import { statedMembers } from "./patch.js";
import type {
  DirectionsInput,
  DirectionsResult,
  GeocodeInput,
  GeocodeResult,
  IsochronesInput,
  IsochronesResult,
  MatrixInput,
  MatrixResult,
  PoisInput,
  PoisResult,
  SuggestionDrawOptions,
  SuggestionsInput,
  SuggestionsResult,
} from "./types.js";

/** Slots holding a Data API result, so `clear*` and the replay can find their own. */
const ANALYSIS_SLOT_PREFIX = "analysis:";

/** The one fixed analysis slot: points of interest is a `set`, so it needs no counter. */
export const POI_QUERY_SLOT = `${ANALYSIS_SLOT_PREFIX}pois`;

/** The operations a map draws the answers of. */
export type AnalysisKind =
  | "directions"
  | "suggestions"
  | "isochrones"
  | "places"
  | "matrix"
  | "pois";

/**
 * analysisSlotPrefix is how every slot an `add` of one kind draws into begins, a counter after it,
 * so `clear*` finds an add of its kind before its query has answered.
 */
export const analysisSlotPrefix = (kind: AnalysisKind): string => `${ANALYSIS_SLOT_PREFIX}${kind}:`;

/** The method that draws each kind and the one that redraws it, as a refusal names them. */
export const analysisMethods: Readonly<
  Record<AnalysisKind, { readonly add: string; readonly edit: string }>
> = {
  directions: { add: "addDirections", edit: "editDirections" },
  isochrones: { add: "addIsochrones", edit: "editIsochrones" },
  matrix: { add: "addMatrix", edit: "editMatrix" },
  places: { add: "addPlaces", edit: "editPlaces" },
  pois: { add: "setPointsOfInterest", edit: "editPointsOfInterest" },
  suggestions: { add: "addSuggestions", edit: "editSuggestions" },
};

interface AnalysisInputs {
  directions: DirectionsInput;
  isochrones: IsochronesInput;
  matrix: MatrixInput;
  places: GeocodeInput;
  pois: PoisInput;
  suggestions: SuggestionsInput;
}

interface AnalysisResults {
  directions: DirectionsResult;
  isochrones: IsochronesResult;
  matrix: MatrixResult;
  places: GeocodeResult;
  pois: PoisResult;
  suggestions: SuggestionsResult;
}

export type AnalysisInput<K extends AnalysisKind> = AnalysisInputs[K];
export type AnalysisResult<K extends AnalysisKind> = AnalysisResults[K];

/** What is remembered per drawn analysis: enough for `edit` to merge and redraw. */
export interface HeldAnalysis<K extends AnalysisKind = AnalysisKind> {
  readonly kind: K;
  /** Undefined when the caller passed a result they had already fetched. */
  readonly input: AnalysisInput<K> | undefined;
  readonly result: AnalysisResult<K>;
  readonly options: SuggestionDrawOptions;
}

/**
 * analysisOperations maps a kind onto the client call that answers it.
 *
 * A table rather than a switch so adding an operation is one row, and so the `add`
 * methods stay two lines each: the shape of the thing being obvious is what stops the
 * next one from being written differently.
 */
export const analysisOperations: {
  [K in AnalysisKind]: (
    client: MountayaMapOptions["client"],
    input: AnalysisInput<K>,
    signal: AbortSignal,
  ) => Promise<AnalysisResults[K]>;
} = {
  directions: (client, input, signal) => client.data.directions(input, { signal }),
  isochrones: (client, input, signal) => client.data.isochrones(input, { signal }),
  matrix: (client, input, signal) => client.data.matrix(input, { signal }),
  places: (client, input, signal) => client.data.geocode(input, { signal }),
  pois: (client, input, signal) => client.data.pois(input, { signal }),
  suggestions: (client, input, signal) => client.data.suggestions(input, { signal }),
};

/**
 * drawnFeatures keeps the features of a collection that have a geometry to draw.
 *
 * A place, a POI or a matrix location whose point names no place is a feature with no geometry,
 * which a renderer draws nothing for; the source a map is handed holds what it draws, and each
 * feature it keeps carries its own `mtyaIndex`, so a click still names its datum.
 */
const drawnFeatures = <G extends Geometry>(
  collection: FeatureCollection<G | null>,
): FeatureCollection<G> => ({
  features: collection.features.filter(
    (feature): feature is Feature<G> => feature.geometry !== null,
  ),
  type: "FeatureCollection",
});

/** How each kind converts to GeoJSON, which layers draw it, and where it bands. */
export const analysisSpecs: {
  [K in AnalysisKind]: {
    readonly rank: LayerRank;
    readonly layers: (sourceId: string, paint: MapPaint) => AddLayerObject[];
    readonly toGeoJson: (
      result: AnalysisResults[K],
      input: AnalysisInput<K> | undefined,
      chosen: number,
    ) => FeatureCollection;
  };
} = {
  directions: {
    layers: directionsLayers,
    rank: LayerRank.ITINERARY_LINE,
    toGeoJson: (result) => directionsToGeoJson(result),
  },
  // Isochrones band at ZONE because an isochrone IS a zone, an area drawn beneath
  // anything routed. The rank is shared with the zones overlay; the paint is not, because
  // zoneLevelColors is a semantic palette and these are a sequential scale.
  isochrones: {
    layers: isochroneLayers,
    rank: LayerRank.ZONE,
    toGeoJson: (result) => isochronesToGeoJson(result),
  },
  matrix: {
    layers: matrixLayers,
    rank: LayerRank.ZONE,
    // A matrix is always held with its input, which addMatrix takes and never a bare result.
    // The fallback is for the type the kinds share, and draws no connector.
    toGeoJson: (result, input) =>
      drawnFeatures(matrixToGeoJson(input ?? { locations: [], metrics: [] }, result)),
  },
  places: {
    layers: pointLayers,
    rank: LayerRank.POI,
    toGeoJson: (result) => drawnFeatures(placesToGeoJson(result)),
  },
  pois: {
    layers: pointLayers,
    rank: LayerRank.POI,
    toGeoJson: (result) => drawnFeatures(poisToGeoJson(result)),
  },
  suggestions: {
    layers: suggestionLayers,
    rank: LayerRank.ITINERARY_LINE,
    toGeoJson: (result, _input, chosen) => suggestionsToGeoJson(result, chosen),
  },
};

/**
 * analysisResultMembers names, per kind, the members that tell a result from an input: each is a
 * member of the operation's result and of no input to it. Typed by the client's own result
 * types, so a member the contract renames fails to compile here.
 *
 * A matrix names two, since its result carries one grid per metric asked for and may hold either
 * alone.
 */
const analysisResultMembers: {
  readonly [K in AnalysisKind]: readonly (keyof AnalysisResults[K])[];
} = {
  directions: ["routes"],
  isochrones: ["isochrones"],
  matrix: ["durations", "distances"],
  places: ["places"],
  pois: ["pois"],
  suggestions: ["routes"],
};

/**
 * isAnalysisResult tells a result the caller already fetched from an input to run.
 *
 * Read off the value's own members ({@link analysisResultMembers}) and never off a wrapper the
 * caller has to remember, so the answer of `client.data.directions(input)` is drawn as it is
 * handed over, with no second request.
 */
export const isAnalysisResult = <K extends AnalysisKind>(
  kind: K,
  value: AnalysisInput<K> | AnalysisResult<K>,
): value is AnalysisResult<K> => analysisResultMembers[kind].some((member) => member in value);

/** article answers the indefinite article an analysis kind takes in a sentence. */
export const article = (kind: AnalysisKind): "a" | "an" => (kind === "isochrones" ? "an" : "a");

/**
 * heldAnalysisOf reads the analysis of one kind a map holds under an id, which an edit merges its
 * patch onto.
 *
 * @param analyses What the map holds, by the id each analysis is drawn under.
 * @param kind The kind the edit is for.
 * @param id The id the analysis is drawn under.
 * @returns The analysis held.
 * @throws {MountayaElementsNotFoundError} When nothing is held under the id, and when what is held
 *   is of another kind, whose input a patch of this kind cannot merge onto.
 */
export const heldAnalysisOf = <K extends AnalysisKind>(
  analyses: ReadonlyMap<string, HeldAnalysis>,
  kind: K,
  id: string,
): HeldAnalysis<K> => {
  const held = analyses.get(id);
  if (held === undefined) {
    throw new MountayaElementsNotFoundError(
      `No analysis is drawn under "${id}". It was either never added or already removed.`,
    );
  }

  if (held.kind !== kind) {
    throw new MountayaElementsNotFoundError(
      `No ${kind} analysis is drawn under "${id}": it holds ${article(held.kind)} ` +
        `${held.kind} one. Edit it with the method of its own kind.`,
    );
  }

  // The kind was compared on the line above, which is the one fact the map's own type cannot
  // carry from a key to its value.
  return held as HeldAnalysis<K>;
};

/**
 * analysisEditOf answers what an edit of a held analysis does: a patch that states a member asks
 * again with that member merged onto the input the analysis was drawn from, and one that states
 * none restyles the result held under its options merged onto the held ones, asking nothing. A
 * member stated as `undefined` names nothing, in the patch and in the options alike.
 *
 * @param held The analysis held ({@link heldAnalysisOf}).
 * @param id The id it is drawn under, which a refusal names.
 * @param patch The members of its input to change.
 * @param options The draw options the edit states.
 * @returns `input`, the input to ask again with, or undefined for a restyle; `options`, the draw
 *   options merged onto the held ones; and `restyle`, the options the edit itself states.
 * @throws {MountayaElementsError} When the patch states a member and the analysis was drawn from a
 *   result, which holds no input to merge it onto.
 */
export const analysisEditOf = <K extends AnalysisKind>(
  held: HeldAnalysis<K>,
  id: string,
  patch: Partial<AnalysisInput<K>>,
  options: SuggestionDrawOptions,
): {
  readonly input: AnalysisInput<K> | undefined;
  readonly options: SuggestionDrawOptions;
  readonly restyle: SuggestionDrawOptions;
} => {
  const stated = statedMembers(patch);
  const restyle = statedMembers(options);
  const merged = { ...held.options, ...restyle };
  if (Object.keys(stated).length === 0) {
    return { input: undefined, options: merged, restyle };
  }

  if (held.input === undefined) {
    throw new MountayaElementsError(
      `The analysis drawn under "${id}" was drawn from a result, so it holds no input to ` +
        "merge a patch onto. Remove it and add the query with its whole input, or pass an " +
        "empty patch to restyle it.",
    );
  }

  return { input: { ...held.input, ...stated }, options: merged, restyle };
};

/**
 * analysisSlotsOfKind answers the slots a clear of one kind removes: every slot holding a result
 * of that kind, and every slot of that kind an add still waits on its query for.
 *
 * @param kind The kind cleared.
 * @param slots The slots held or asked for.
 * @param analyses What the map holds, by slot.
 * @returns The slots to remove.
 */
export const analysisSlotsOfKind = (
  kind: AnalysisKind,
  slots: Iterable<string>,
  analyses: ReadonlyMap<string, HeldAnalysis>,
): string[] => {
  const prefix = analysisSlotPrefix(kind);

  return [...new Set(slots)].filter(
    (slot) => analyses.get(slot)?.kind === kind || slot.startsWith(prefix),
  );
};
