import { describe, expect, test } from "vite-plus/test";

import { READY_MESSAGE, readyMessageSchema } from "./bridgeMessages.js";
import { buildReadyPayload, EMBED_COVER_MAX_MS, resolveFramedError } from "./readyProtocol.js";

/**
 * The embed's side of its ready handshake: the event a host receives, and the error a settle
 * reports. The machine that decides WHEN it is posted is `EmbedReadyEngine`, whose own suite
 * holds the cover and the deadline.
 */

describe("buildReadyPayload", () => {
  test("assembles the framed bounds, the active id and the terrain the surface shows", () => {
    expect(
      buildReadyPayload({
        activeItineraryId: "itin-1",
        activeTerrain: "satellite",
        bounds: [1, 2, 3, 4],
        configTerrain: "topo",
        error: null,
      }),
    ).toEqual({ bounds: [1, 2, 3, 4], error: null, itineraryId: "itin-1", terrain: "satellite" });
  });

  test("falls back to the configured terrain while the store's is still empty", () => {
    // Before the display seed lands the store's terrain is empty; the payload must still carry
    // a terrain, so it reads the configured slug rather than posting an empty string.
    expect(
      buildReadyPayload({
        activeItineraryId: null,
        activeTerrain: "",
        bounds: null,
        configTerrain: "topo",
        error: null,
      }).terrain,
    ).toBe("topo");
  });

  test("is the ready message the bridge posts, once the bridge stamps its type", () => {
    const payload = buildReadyPayload({
      activeItineraryId: null,
      activeTerrain: "topo",
      bounds: null,
      configTerrain: "topo",
      error: "timeout",
    });

    expect(readyMessageSchema.safeParse({ ...payload, type: READY_MESSAGE }).success).toBe(true);
  });
});

describe("resolveFramedError", () => {
  test("reports not_found only for a configured itinerary that failed to load", () => {
    expect(resolveFramedError("itin-1", true)).toBe("not_found");
    // A configured itinerary that loaded cleanly, or a base-map embed with no configured
    // itinerary, is a clean load.
    expect(resolveFramedError("itin-1", false)).toBeNull();
    expect(resolveFramedError(null, true)).toBeNull();
    expect(resolveFramedError(null, false)).toBeNull();
  });
});

test("the cover's deadline is eight seconds", () => {
  expect(EMBED_COVER_MAX_MS).toBe(8000);
});
