import { describe, expect, test } from "vite-plus/test";

import { googleMapsLinks, inertStudioLinks, openStreetMapLinks } from "./links.js";

/**
 * The address of a place on another map. A position is `[longitude, latitude]` as everywhere in
 * this package, and both sites write the latitude first, so each case names a place whose two
 * numbers cannot be read for one another.
 */

/** Chamonix: a longitude and a latitude no transposition leaves as they are. */
const chamonix: [number, number] = [6.8694, 45.9237];

describe("googleMapsLinks", () => {
  test("with no name, writes the latitude before the longitude and then the zoom", () => {
    expect(googleMapsLinks.placeAt(chamonix)).toBe(
      "https://www.google.com/maps/@45.9237,6.8694,17z",
    );
  });

  test("with an empty name, falls back to the address of the coordinate", () => {
    expect(googleMapsLinks.placeAt(chamonix, "")).toBe(googleMapsLinks.placeAt(chamonix));
  });

  test("with a name, searches for it at the coordinate", () => {
    expect(googleMapsLinks.placeAt(chamonix, "Brévent")).toBe(
      "https://www.google.com/maps/search/Br%C3%A9vent/@45.9237,6.8694,17z",
    );
  });

  test("encodes a name once: a space, a slash, a question mark and a percent sign each stay in the path", () => {
    const link = googleMapsLinks.placeAt(chamonix, "Refuge du Lac Blanc / 100% ?");

    expect(link).toBe(
      "https://www.google.com/maps/search/Refuge%20du%20Lac%20Blanc%20%2F%20100%25%20%3F/@45.9237,6.8694,17z",
    );
    // Read back, the name is the one handed over.
    const [, encoded = ""] = /\/search\/([^/]+)\//.exec(link ?? "") ?? [];
    expect(decodeURIComponent(encoded)).toBe("Refuge du Lac Blanc / 100% ?");
  });

  test("writes a position south of the equator and west of Greenwich with its signs", () => {
    expect(googleMapsLinks.placeAt([-70.0109, -32.6532])).toBe(
      "https://www.google.com/maps/@-32.6532,-70.0109,17z",
    );
  });
});

describe("openStreetMapLinks", () => {
  test("writes the marker's latitude, its longitude, then the map fragment in zoom, latitude, longitude", () => {
    expect(openStreetMapLinks.placeAt(chamonix)).toBe(
      "https://www.openstreetmap.org/?mlat=45.9237&mlon=6.8694#map=17/45.9237/6.8694",
    );
  });

  test("names no place: the address is the coordinate's, whatever name is handed over", () => {
    expect(openStreetMapLinks.placeAt(chamonix, "Brévent")).toBe(
      openStreetMapLinks.placeAt(chamonix),
    );
  });
});

describe("inertStudioLinks", () => {
  test("answers no address, so a surface offers no link", () => {
    expect(inertStudioLinks.placeAt(chamonix)).toBeNull();
    expect(inertStudioLinks.placeAt(chamonix, "Brévent")).toBeNull();
  });
});
