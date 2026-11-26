import { useMemo } from "react";

import {
  createTransformRequest,
  type MountayaMapOptions,
  type RequestTransform,
} from "@mountaya/elements";
import type { TileRequestTransform } from "@mountaya/elements/map-client";

/**
 * withPublishedSurface asks the Tile API for the published snapshot of what a URL names, keeping
 * the query the URL already carries (a revision token, a collection's content toggles) rather
 * than replacing it.
 */
const withPublishedSurface = (url: string): string =>
  `${url}${url.includes("?") ? "&" : "?"}surface=published`;

/**
 * publishedTileTransform derives the transform the video preview's requests ride from the client
 * the preview draws through, answering for the request it claims with `surface=published`.
 *
 * A video is a published artifact: the Tile API serves an itinerary's draft unless a request asks
 * for the published snapshot, and a recording of the draft would hold geometry no embed or share
 * link serves. A map handed a transform of its own replaces the credential transform it derives
 * from its client, so this one derives that credential transform first, from the same three
 * members of the client's transport and in the same way: its browser-safe credential with the
 * session token read at each request, its language, and `*` where it states none, as every
 * request the client makes for itself asks, and its Tile API origin as the one place the
 * credential goes. A request that origin does not hold is left to the map as it is.
 *
 * The parameter rides every request the transform claims, so the itinerary lines, a collection's
 * content and the aggregate sources resolve one surface, and a route that serves one surface
 * alone (a terrain, an overlay) does not read it.
 *
 * Where the client's Tile API address names no place, it answers `undefined`, which leaves the
 * map to derive its own transform from the same client: the map refuses that address in its own
 * words, naming the client's address and the remedy.
 */
export const publishedTileTransform = (
  client: MountayaMapOptions["client"],
): TileRequestTransform | undefined => {
  const transport = client.transport;

  let claim: RequestTransform;
  try {
    claim = createTransformRequest({
      ...transport.mapCredential,
      language: transport.requestLanguage ?? "*",
      origins: [transport.tilesBaseUrl],
      sessionToken: () => transport.mapCredential.sessionToken,
    });
  } catch {
    // The one refusal this call makes of a client the map can draw through is of its Tile API
    // address, which the map refuses as well, and in its own words. See the docblock.
    return undefined;
  }

  return (url) => {
    const request = claim(url);

    // A request the transform claims always states whether the page's cookies ride it; one it
    // does not claim comes back as it went, with no cookie policy at all.
    return request.credentials === undefined
      ? undefined
      : { ...request, url: withPublishedSurface(request.url) };
  };
};

/**
 * useVideoTileTransform answers the transform the video preview's map rides: the host's, where it
 * states one, and otherwise {@link publishedTileTransform} over the client the preview draws
 * through, derived once per client.
 *
 * Nothing is derived while the host states a transform, so a client whose Tile API address names
 * no place costs nothing until the host stops stating one.
 */
export const useVideoTileTransform = (
  mapClient: MountayaMapOptions["client"],
  transformRequest: TileRequestTransform | undefined,
): TileRequestTransform | undefined => {
  const stated = transformRequest !== undefined;
  const derived = useMemo(
    () => (stated ? undefined : publishedTileTransform(mapClient)),
    [mapClient, stated],
  );

  return transformRequest ?? derived;
};
