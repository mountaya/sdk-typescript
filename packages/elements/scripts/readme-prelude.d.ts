/**
 * Ambient scope for the README's snippets, compiled alongside them by
 * scripts/check/readme/check-readme-snippets.mjs. Nothing else reads this file.
 *
 * A README is a sequence of excerpts, and an excerpt names things the page established
 * earlier: the map from the first fence, the itinerary under discussion. Rewriting each
 * fence into a program that declares all of them would cost the reader far more than it
 * costs the gate, so they are declared here instead.
 *
 * Every type below is read out of this package's real exports, or out of the two packages
 * it already depends on. Widening any of them to `any` would leave the gate green on
 * exactly the mistakes it exists to catch: a `slope` typed `any` accepts the unit spelling
 * that does not exist.
 */

/** A stylesheet import has no type to resolve, and is a side effect rather than a value. */
declare module "*.css";

type ReadmeMap = import("@mountaya/elements").MountayaMap;
type ReadmeClient = import("@mountaya/client").Mountaya;
type ReadmeSearch = Parameters<ReadmeMap["search"]>;

/** The map the first fence constructs, which every later snippet is written as holding. */
declare const map: ReadmeMap;

/** The client that map holds, for the fences that read through it directly. */
declare const mountaya: ReadmeClient;

/** The two spellings of an itinerary's id: the façade takes one, the Tile API takes the other. */
declare const itineraryId: Extract<Parameters<ReadmeMap["setItinerary"]>[0], string>;
declare const itinerary_id: Parameters<
  ReadmeClient["tiles"]["getItinerarySpecification"]
>[0]["itinerary_id"];

/** A specification the reader already holds, in the fences about drawing one. */
declare const specification: import("@mountaya/elements").TileSpecification;

/** Imported once, in the fence that constructs a MapLibre map, and used in two more below. */
declare const createTransformRequest: typeof import("@mountaya/elements").createTransformRequest;

/** The façade's constructor, imported in the first fence and named again where it derives. */
declare const MountayaMap: typeof import("@mountaya/elements").MountayaMap;

/** The stacking bands, named in the fence that re-bands a consumer's own source-layer. */
declare const LayerRank: typeof import("@mountaya/elements").LayerRank;

/**
 * The itinerary geometry under discussion. Deliberately not `ItineraryWithDetails`: the
 * Tile API carries geometry per segment, and `buildGeometryCollection` composes the whole,
 * so what these fences hold is one geometry rather than a resource straight off the wire.
 */
declare const itinerary: {
  readonly geojson: Parameters<typeof import("@mountaya/elements").boundsOf>[0][number];
};

/** The reader's own MapLibre inputs: the element to mount into, and a DEM source to inject. */
declare const container: import("maplibre-gl").MapOptions["container"];
declare const dem: import("maplibre-gl").SourceSpecification;

/** The reader's own search input, and the abort signal their component already owns. */
declare const query: ReadmeSearch[0]["query"];
declare const signal: NonNullable<NonNullable<ReadmeSearch[1]>["signal"]>;
