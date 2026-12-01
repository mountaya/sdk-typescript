import { describe, expect, test } from "vite-plus/test";

import {
  PROFILE_MARKER_THROTTLE_MS,
  type ProfileCursorBands,
  profileCursorReadout,
  profileMarkerIcon,
} from "./profileReadout.js";

/** The colour pair a surface paints its activity badge in. */
const badge = { background: "rgba(0, 0, 0, 0.04)", color: "rgb(100, 116, 139)" };

/** A host's artwork resolver that ships a silhouette for hiking and for nothing else. */
const iconUrl = (slug: string): string | undefined =>
  slug === "hiking-and-trail" ? `/activities/${slug}.webp` : undefined;

describe("profileMarkerIcon", () => {
  test("composes the head from the activity's silhouette and the badge's colour pair", () => {
    expect(profileMarkerIcon("hiking-and-trail", iconUrl, badge)).toEqual({
      background: "rgba(0, 0, 0, 0.04)",
      color: "rgb(100, 116, 139)",
      url: "/activities/hiking-and-trail.webp",
    });
  });

  test("answers the plain pin for an itinerary with no activity", () => {
    for (const slug of [null, undefined, ""]) {
      expect(profileMarkerIcon(slug, iconUrl, badge), `${slug}`).toBeNull();
    }
  });

  test("answers the plain pin when the host ships no artwork for the activity", () => {
    expect(profileMarkerIcon("road-cycling", iconUrl, badge)).toBeNull();
  });

  test("never asks the resolver about an activity that is not named", () => {
    let asked = 0;
    profileMarkerIcon(
      null,
      () => {
        asked += 1;

        return "/never.webp";
      },
      badge,
    );

    expect(asked).toBe(0);
  });
});

test("the follow-marker's throttle window is sixty milliseconds", () => {
  // The constant's value alone. The throttle that keeps a surface to it lives with the surface
  // that writes the marker, and is held by that surface's own suite.
  expect(PROFILE_MARKER_THROTTLE_MS).toBe(60);
});

/**
 * A ten-kilometer route in two halves: a gravel path climbing at 12 degrees and 2.4 km/h, then
 * an untagged track descending at 4 degrees and 6.8 km/h.
 */
const bands: ProfileCursorBands = {
  slopeBands: [
    { endKm: 5, startKm: 0, value: 12 },
    { endKm: 10, startKm: 5, value: -4 },
  ],
  speedBands: [
    { endKm: 5, startKm: 0, value: 2.4 },
    { endKm: 10, startKm: 5, value: 6.8 },
  ],
  surfaceBands: [
    { endKm: 5, startKm: 0, value: "gravel" },
    { endKm: 10, startKm: 5, value: "unknown" },
  ],
  totalKm: 10,
  trailDifficultyBands: [
    { endKm: 5, startKm: 0, value: "mountain-hiking" },
    { endKm: 10, startKm: 5, value: "unknown" },
  ],
  waytypeBands: [
    { endKm: 5, startKm: 0, value: "path" },
    { endKm: 10, startKm: 5, value: "track" },
  ],
};

/** A route with no analysis at all, the length of {@link bands}. */
const bare: ProfileCursorBands = {
  slopeBands: [],
  speedBands: [],
  surfaceBands: [],
  totalKm: 10,
  trailDifficultyBands: [],
  waytypeBands: [],
};

/** The terrain read under the cursor: 1,840 m, a 21 degree slope facing south-east. */
const sample = { aspect: 135, elevation: 1840, slope: 21 };

describe("profileCursorReadout", () => {
  test("states every cell over analyzed ground, for a reader shown the analysis", () => {
    expect(profileCursorReadout({ distance: 2500, elevation: 1800 }, sample, bands, true)).toEqual({
      aspect: "SE",
      distanceMeters: 2500,
      elevationMeters: 1840,
      progressPercent: 25,
      slopeDegrees: 12,
      speedKmh: 2.4,
      surface: "gravel",
      trailDifficulty: "mountain-hiking",
      waytype: "path",
    });
  });

  test("withholds the analysis cells, and only those, from a reader not shown the analysis", () => {
    expect(profileCursorReadout({ distance: 2500, elevation: 1800 }, sample, bands, false)).toEqual(
      {
        aspect: null,
        distanceMeters: 2500,
        elevationMeters: 1840,
        progressPercent: 25,
        slopeDegrees: null,
        speedKmh: 2.4,
        surface: null,
        trailDifficulty: null,
        waytype: null,
      },
    );
  });

  test("the slope is the route's signed gradient, which a descent needs, over the terrain's", () => {
    const descent = profileCursorReadout({ distance: 7500, elevation: 1800 }, sample, bands, true);

    expect(descent.slopeDegrees).toBe(-4);
  });

  test("the slope falls back to the terrain's where no band covers the point", () => {
    const readout = profileCursorReadout({ distance: 2500, elevation: 1800 }, sample, bare, true);

    expect(readout.slopeDegrees).toBe(21);
  });

  test("the slope is absent where neither the route nor the terrain states one", () => {
    const readout = profileCursorReadout({ distance: 2500, elevation: 1800 }, null, bare, true);

    expect(readout.slopeDegrees).toBeNull();
    expect(readout.aspect).toBeNull();
  });

  test("the elevation is the terrain's, and the route's own where no terrain is loaded", () => {
    const point = { distance: 2500, elevation: 1800 };

    expect(profileCursorReadout(point, sample, bands, false).elevationMeters).toBe(1840);
    expect(profileCursorReadout(point, null, bands, false).elevationMeters).toBe(1800);
  });

  test("a terrain member that is not a number is read as absent", () => {
    const readout = profileCursorReadout(
      { distance: 2500, elevation: 1800 },
      { aspect: null, elevation: "1840", slope: true },
      bare,
      true,
    );

    expect(readout.elevationMeters).toBe(1800);
    expect(readout.slopeDegrees).toBeNull();
    expect(readout.aspect).toBeNull();
  });

  test("a terrain member that is not finite is read as absent", () => {
    const point = { distance: 2500, elevation: 1800 };

    for (const hole of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const readout = profileCursorReadout(
        point,
        { aspect: hole, elevation: hole, slope: hole },
        bare,
        true,
      );

      // The route's own elevation answers, and no slope or aspect is stated.
      expect(readout.elevationMeters).toBe(1800);
      expect(readout.slopeDegrees).toBeNull();
      expect(readout.aspect).toBeNull();
    }
  });

  test("an untagged surface and an unclassified grade empty their cells, and the way type stays", () => {
    const readout = profileCursorReadout({ distance: 7500, elevation: 1800 }, sample, bands, true);

    expect(readout.surface).toBeNull();
    expect(readout.trailDifficulty).toBeNull();
    expect(readout.waytype).toBe("track");
  });

  test("the speed is the band's alone: no band, no speed", () => {
    const readout = profileCursorReadout({ distance: 2500, elevation: 1800 }, sample, bare, true);

    expect(readout.speedKmh).toBeNull();
  });

  test("the progress is the point's share of the axis as a whole percent", () => {
    const at = (distance: number): number =>
      profileCursorReadout({ distance, elevation: 0 }, null, bands, false).progressPercent;

    expect(at(0)).toBe(0);
    expect(at(49)).toBe(0);
    expect(at(50)).toBe(1);
    expect(at(3333)).toBe(33);
    expect(at(5449)).toBe(54);
    expect(at(5450)).toBe(55);
    expect(at(10_000)).toBe(100);
  });

  test("the progress stays within the axis for a point before its start or past its end", () => {
    const at = (distance: number): number =>
      profileCursorReadout({ distance, elevation: 0 }, null, bands, false).progressPercent;

    expect(at(-200)).toBe(0);
    expect(at(12_000)).toBe(100);
  });

  test("the progress is zero on an axis of no length", () => {
    const readout = profileCursorReadout(
      { distance: 2500, elevation: 0 },
      null,
      { ...bare, totalKm: 0 },
      false,
    );

    expect(readout.progressPercent).toBe(0);
  });
});
