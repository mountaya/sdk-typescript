import type { Position } from "geojson";
import type { Map as MapLibreMap } from "maplibre-gl";
import type {
  GeoJSONStoreFeatures,
  GeoJSONStoreGeometries,
  IdStrategy,
  TerraDraw,
  TerraDrawEventListeners,
} from "terra-draw";

import { MountayaElementsError } from "../../errors/rules/errors.js";
import { surfaceFault } from "../../rules/listeners.js";
import { localId } from "../../rules/uuid.js";

/**
 * This module holds the small surface the TerraDraw-backed edit engines share: the
 * {@link DrawFactory} seam an engine constructs its TerraDraw through (injected so a unit test
 * can drive the orchestration against a fake without a WebGL context),
 * {@link isProgrammaticChange}, which tells a store-API write from an interactive edit on the
 * `change` event every engine subscribes to, {@link drawIdStrategy}, the one id strategy they
 * all hand the library, the two store writes that turn the library's refusal of a shape
 * into this package's error, {@link addDrawFeature} and {@link updateDrawGeometry},
 * {@link applyHeldWrite}, which lands a write made while the library was stopped, and
 * {@link copyPositions}, which reads what an engine holds meanwhile, and the names the library
 * registers its select mode and marks a midpoint under. Everything else an engine
 * needs is private to that engine's file: only what more than one of them imports lives here.
 *
 * Nothing here is published. The engines are reached through `MapLibreClient` of
 * `@mountaya/elements/editor` alone, so a consumer who never edits never installs terra-draw and
 * never pulls the engines into their graph.
 */

/**
 * SELECT_MODE is the name TerraDraw registers its select mode under: the mode an engine selects
 * its feature in so the vertices, the midpoints and the drag and delete handles render.
 */
export const SELECT_MODE = "select";

/**
 * TERRA_DRAW_MID_POINT_PROPERTY is the property TerraDraw tags an insert-midpoint feature with
 * (the handle between two vertices a click splits the geometry at); a point feature without it
 * is a draggable vertex. The library does not export the constant, so it is mirrored here: it is
 * the one signal that tells a vertex (drag, "move") from a midpoint (click to insert, "pointer")
 * apart on the point layer the adapter shares between them.
 */
export const TERRA_DRAW_MID_POINT_PROPERTY = "midPoint";

/**
 * DrawFactory builds a TerraDraw instance for an engine. It is injected so a
 * unit test can drive the engine's orchestration (the draft seam, the
 * placement seam, the style updates) against a fake TerraDraw without a
 * WebGL context, while production passes the real construction. The factory
 * receives the map, the id prefix, and the start-vertex validation so the
 * engine keeps a single source of truth for those.
 */
export type DrawFactory = (config: {
  map: MapLibreMap;
  prefixId: string;
  validation: (feature: GeoJSONStoreFeatures) => { valid: boolean; reason?: string | undefined };
}) => TerraDraw;

/**
 * isProgrammaticChange reports whether a TerraDraw `change` came from a store-API write
 * (`addFeatures`, `updateFeatureGeometry`, `removeFeatures`) and not from an interactive edit (a
 * drag, a draw, a midpoint insert).
 *
 * TerraDraw tags every store-API write's context with `{ origin: "api" }` and hands an
 * interactive edit a context with no origin, or none at all. The change is programmatic exactly
 * when the origin is there and reads `"api"`, which is what keeps a programmatic draft
 * replacement out of an editor's history with no flag to raise and lower around the write.
 *
 * @param context The third argument of a `change` listener, typed as TerraDraw's own listener
 * table types it, so a handler declared as `TerraDrawEventListeners["change"]` passes it on as
 * it arrives.
 */
export const isProgrammaticChange = (
  context: Parameters<TerraDrawEventListeners["change"]>[2],
): boolean =>
  // The kind is read first for a caller the compiler does not check: `in` throws on null and on
  // every primitive.
  typeof context === "object" &&
  context !== null &&
  "origin" in context &&
  context.origin === "api";

/**
 * drawIdStrategy is the id strategy every edit engine hands TerraDraw.
 *
 * `getId` mints the id of a shape TerraDraw creates itself, one a user draws, through
 * {@link localId}: `crypto.randomUUID` exists in a secure context only, and a studio served
 * over plain HTTP, or on a runtime with no cryptographic source at all, still has to draw. `isValidId` admits any string or number, because a seeded
 * shape lives under the caller's own id and TerraDraw refuses everything but a version 4 UUID
 * by default.
 */
export const drawIdStrategy: IdStrategy<string | number> = {
  getId: () => localId(),
  isValidId: (id) => typeof id === "string" || typeof id === "number",
};

/**
 * DRAW_REFUSAL_PREFIX is what TerraDraw's `updateFeatureGeometry` leads its message with when
 * the mode refuses the geometry. The library validates before it writes, so an error under this
 * prefix is its verdict on the shape and nothing was written.
 */
const DRAW_REFUSAL_PREFIX = "Feature validation failed: ";

/**
 * DRAW_REFUSAL_REMEDY is the next step an engine's refusal names when its subject states none:
 * what TerraDraw holds, for an engine that writes world positions into it as they are.
 */
const DRAW_REFUSAL_REMEDY =
  "Pass positions of two finite numbers, a longitude from -180 to 180 and a latitude from " +
  "-90 to 90, and for an area one closed ring with no hole.";

/** DrawRefusalSubject names who was refused what: the engine, and the shape in its own word. */
export interface DrawRefusalSubject {
  readonly engine: string;
  /**
   * The next step the refusal names, as one sentence, for an engine whose shapes are held to
   * something else than the library's own range.
   *
   * @default {@link DRAW_REFUSAL_REMEDY}
   */
  readonly remedy?: string | undefined;
  readonly shape: string;
}

/** refusalOf builds the error an engine throws for a shape TerraDraw does not hold. */
const refusalOf = (
  { engine, remedy = DRAW_REFUSAL_REMEDY, shape }: DrawRefusalSubject,
  reason: string | undefined,
  cause?: Error,
): MountayaElementsError =>
  new MountayaElementsError(
    `${engine}: TerraDraw refuses the ${shape} (${reason ?? "no reason given"}). ${remedy}`,
    cause === undefined ? undefined : { cause },
  );

/**
 * addDrawFeature adds one feature to a TerraDraw store, and throws for the one TerraDraw refuses.
 *
 * `addFeatures` refuses by answering: it adds nothing, throws nothing, and reports `valid: false`
 * with its reason. An engine that dropped the answer would go on to select a feature the store
 * does not hold, and the failure would surface as TerraDraw's own error from that call.
 *
 * @throws {MountayaElementsError} When TerraDraw answers the feature invalid, with its reason in
 * the message.
 */
export const addDrawFeature = (
  draw: TerraDraw,
  feature: GeoJSONStoreFeatures,
  subject: DrawRefusalSubject,
): void => {
  const [verdict] = draw.addFeatures([feature]);
  if (verdict !== undefined && !verdict.valid) {
    throw refusalOf(subject, verdict.reason);
  }
};

/**
 * updateDrawGeometry writes a geometry onto a feature a TerraDraw store holds, and throws this
 * package's error for the one TerraDraw refuses.
 *
 * An error that is not the library's verdict on the geometry is rethrown as it came: the write
 * fires its `change` synchronously, so a listener of the engine's draft can throw through here,
 * and that failure is the listener's to report.
 *
 * @throws {MountayaElementsError} When TerraDraw refuses the geometry, with its reason in the
 * message and its own error as the cause. Nothing was written.
 */
export const updateDrawGeometry = (
  draw: TerraDraw,
  id: string | number,
  geometry: GeoJSONStoreGeometries,
  subject: DrawRefusalSubject,
): void => {
  try {
    draw.updateFeatureGeometry(id, geometry);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith(DRAW_REFUSAL_PREFIX)) {
      throw refusalOf(subject, error.message.slice(DRAW_REFUSAL_PREFIX.length), error);
    }

    throw error;
  }
};

/**
 * applyHeldWrite runs a write an engine held while TerraDraw was stopped for a style reload,
 * once the replay has rebuilt the scene.
 *
 * It never throws. The call that asked for the write returned before the library could judge
 * it, so a refusal has no caller left to reach: the write changes nothing, the replay ends as
 * it would have without it, and the refusal is handed to the runtime as an uncaught error, on a
 * microtask.
 */
export const applyHeldWrite = (write: () => void): void => {
  try {
    write();
  } catch (error) {
    surfaceFault(error);
  }
};

/**
 * copyPositions answers positions an engine holds as a list of the caller's own, each position
 * copied with it.
 *
 * A read off TerraDraw's store is a copy. What an engine holds itself while the library is
 * stopped for a style reload is read the same way, so a caller that changes what it read changes
 * nothing the replay writes.
 */
export const copyPositions = (positions: readonly Position[]): Position[] =>
  positions.map((position) => [...position]);
