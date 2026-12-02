/**
 * What a consumer compiling with `exactOptionalPropertyTypes` writes against the generated half
 * of `@mountaya/client`: the types and the methods written from the contract.
 *
 * Nothing here runs. `scripts/check/source/optional-members.test.mjs` compiles this module with the
 * flag on, against source, and it must report nothing. Each `undefined` below stands for a value a
 * caller forwards without knowing whether it holds one: a filter a form left empty, a field a patch
 * leaves as it is.
 *
 * It sits beside `client.ts`, which covers the hand-written half, because the two halves are
 * written by different hands: a generator in `mountaya/platform` writes every type named
 * here, and a regeneration that drops `| undefined` from a member fails this module by name.
 *
 * `oxc.config.mjs` excuses it from the undeclared-dependency rule, as a consumer's module with no
 * manifest of its own. The workspace links every `@mountaya/*` package at the root, as it does
 * for the suites beside this directory, which the rule's override for tests covers by name.
 */

import type {
  DataSchema,
  ItineraryUpdateParams,
  Mountaya,
  RestSchema,
  TileSchema,
} from "@mountaya/client";

/** A listing whose query is forwarded whole from a caller that holds none. */
export const listEverything = (mountaya: Mountaya) =>
  mountaya.studio.itineraries.getItineraries({ query: undefined });

/** The same listing with each filter forwarded on its own. */
export const listFiltered = (mountaya: Mountaya) =>
  mountaya.studio.itineraries.getItineraries({
    query: { cursor: undefined, limit: undefined, organization_id: undefined, sort: undefined },
  });

/** A request body whose optional fields come from a form that changed none of them. */
export const unchanged: ItineraryUpdateParams = {
  description: undefined,
  is_private: undefined,
  name: undefined,
};

/** The same body at the call a consumer makes, with a name it may not hold. */
export const rename = (mountaya: Mountaya, itineraryId: string, name: string | undefined) =>
  mountaya.studio.itineraries.patchItinerary({ body: { name }, itinerary_id: itineraryId });

/**
 * An operation's parameters as the contract types them. The places this operation takes nothing
 * are stated as absent, which a caller assembling them from a settings object does.
 */
export const parameters: RestSchema.operations["getItineraries"]["parameters"] = {
  cookie: undefined,
  header: undefined,
  path: undefined,
  query: undefined,
};

/** A Tile API read whose query is forwarded the same way. */
export const specification = (mountaya: Mountaya, collectionId: string) =>
  mountaya.tiles.getCollectionSpecification({ collection_id: collectionId, query: undefined });

/** A Tile API query with each member forwarded on its own. */
export const tileQuery: NonNullable<
  TileSchema.operations["getCollectionSpecification"]["parameters"]["query"]
> = { with_itineraries: undefined, with_zones: undefined };

/** A Data API input whose optional members come from settings that state neither. */
export const directions: DataSchema.DirectionsInput = {
  activity: "GRAVEL_BIKE",
  avoid: undefined,
  speed: undefined,
  waypoints: [
    [6.8652, 45.8326],
    [6.8694, 45.9237],
  ],
};

/** A Data API result a consumer builds for a test of its own, with nothing computed. */
export const emptyMatrix: DataSchema.MatrixResult = { distances: undefined, durations: undefined };
