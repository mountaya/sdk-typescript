import { expect, test } from "vite-plus/test";

import { Mountaya } from "@mountaya/client";
import { createTransformRequest } from "@mountaya/elements";

import { publishedTileTransform } from "./useVideoTileTransform.js";

/**
 * The transform the video preview rides where its host states none.
 *
 * It stands where the map's own credential transform would, so what it owes is that transform's
 * answer for every request it claims, with the published snapshot asked for, and the map's answer
 * of no transform for every request it does not. Each case reads a real client, because the
 * derivation is FROM the client's transport, and a shape cast to one would assert a projection
 * the client never makes.
 */

/** The Tile API address every client below is built against, so a claim has an origin to match. */
const TILES = "https://tiles.example.test";

/** A tile of the Tile API's, as an itinerary layer requests one. */
const ITINERARY_TILE = `${TILES}/v1/itineraries/itinerary-id/12/2093/1425.pbf`;

const keyClient = (sessionToken: () => string | undefined, language?: string) =>
  new Mountaya({
    baseUrls: { tiles: TILES },
    credential: { publishableKey: "pk_test_video", sessionToken },
    ...(language === undefined ? {} : { language }),
  });

/** Every client below holds its token as a function, so a case reads which one a request took. */
const token = (name: string) => `sess_${name}.sig`;

test("a Tile API request asks for the published snapshot, keeping the query it carries", () => {
  const transform = publishedTileTransform(keyClient(() => token("a")));

  expect(transform?.(ITINERARY_TILE)?.url).toBe(`${ITINERARY_TILE}?surface=published`);
  expect(transform?.(`${TILES}/v1/collections/collection-id/3/4/5.pbf?rev=7`)?.url).toBe(
    `${TILES}/v1/collections/collection-id/3/4/5.pbf?rev=7&surface=published`,
  );
});

test("a claimed request carries the client's credential, as the map's own transform does", () => {
  let current = token("first");
  const client = keyClient(() => current, "fr");
  const transform = publishedTileTransform(client);

  // The map's own transform, as `MountayaMap` derives it from the same transport: what the
  // preview's map would have sent had the wizard handed it nothing.
  const transport = client.transport;
  const mapOwn = createTransformRequest({
    ...transport.mapCredential,
    language: transport.requestLanguage ?? "*",
    origins: [transport.tilesBaseUrl],
    sessionToken: () => transport.mapCredential.sessionToken,
  });

  const first = transform?.(ITINERARY_TILE);
  expect(first?.headers).toEqual(mapOwn(ITINERARY_TILE).headers);
  expect(first?.credentials).toBe(mapOwn(ITINERARY_TILE).credentials);
  expect(first?.headers?.["X-API-Key"]).toBe("pk_test_video");
  expect(first?.headers?.["X-Session-Token"]).toBe(token("first"));
  expect(first?.headers?.["Accept-Language"]).toBe("fr");

  // The token is read at each request, so one the client rotates reaches the next tile.
  current = token("second");
  expect(transform?.(ITINERARY_TILE)?.headers?.["X-Session-Token"]).toBe(token("second"));
});

test("a client stating no language asks for none in particular", () => {
  const transform = publishedTileTransform(keyClient(() => token("a")));

  expect(transform?.(ITINERARY_TILE)?.headers?.["Accept-Language"]).toBe("*");
});

test("a client riding the browser's session sends its cookies with the request, and no key", () => {
  const transform = publishedTileTransform(
    new Mountaya({ baseUrls: { tiles: TILES }, credential: { cookie: true } }),
  );
  const request = transform?.(ITINERARY_TILE);

  expect(request?.url).toBe(`${ITINERARY_TILE}?surface=published`);
  expect(request?.credentials).toBe("include");
  expect(request?.headers?.["X-API-Key"]).toBeUndefined();
});

test("a request the client's Tile API does not hold is left to the map as it is", () => {
  const transform = publishedTileTransform(keyClient(() => token("a")));

  // A third party's tile, a host that only starts like the Tile API's, the Mountaya API beside
  // it, and a request no origin holds: none is claimed, so none carries the key or the parameter.
  for (const url of [
    "https://basemaps.example.org/tiles/3/4/5.png",
    "https://tiles.example.test.evil.example/v1/itineraries/itinerary-id/1/2/3.pbf",
    "https://api.example.test/v1/itineraries/itinerary-id",
    "data:image/png;base64,AAAA",
  ]) {
    expect(transform?.(url), url).toBeUndefined();
  }
});
