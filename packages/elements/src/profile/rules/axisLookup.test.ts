import { readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";

import {
  bandValueAt,
  type InfoBand,
  nearestIndexAt,
  nearestRoutePointIndexAt,
} from "./axisLookup.js";
import * as routeProfile from "./routeProfile.js";

const SRC = resolve(import.meta.dirname, "..", "..");

/**
 * The modules an entry's bundle carries, read off the source: every module a module names in an
 * `import` or an `export … from` that is not type-only as a whole, followed to a fixed point.
 *
 * A declaration that names only inline `type` specifiers still counts. Under
 * `verbatimModuleSyntax` it is emitted as an import of the module, so the bundler reaches the
 * module through it, and the bundler groups modules into chunks by which entries reach them.
 */
const modulesReachedFrom = (entry: string): Set<string> => {
  const reached = new Set<string>();
  const pending = [join(SRC, entry)];

  while (pending.length > 0) {
    const file = pending.pop();
    if (file === undefined || reached.has(file)) {
      continue;
    }

    reached.add(file);
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.ES2023);
    for (const statement of source.statements) {
      const typeOnly =
        (ts.isImportDeclaration(statement) && statement.importClause?.isTypeOnly === true) ||
        (ts.isExportDeclaration(statement) && statement.isTypeOnly);
      if (
        (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) &&
        !typeOnly &&
        statement.moduleSpecifier !== undefined &&
        ts.isStringLiteral(statement.moduleSpecifier) &&
        statement.moduleSpecifier.text.startsWith(".")
      ) {
        pending.push(
          resolve(dirname(file), statement.moduleSpecifier.text.replace(/\.js$/, ".ts")),
        );
      }
    }
  }

  return new Set([...reached].map((file) => relative(SRC, file).split(sep).join("/")));
};

describe("the camera entry's graph", () => {
  const reached = modulesReachedFrom("camera/index.ts");

  it("walks a real graph, so the absences below mean something", () => {
    expect(reached.size).toBeGreaterThan(10);
    expect(reached).toContain("camera/rules/profileSamples.ts");
    expect(reached).toContain("profile/rules/axisLookup.ts");
  });

  it("reads a frame's place on the axis without the elevation series or the route's walk", () => {
    // A flight reads two lookups of the profile: the point nearest a distance and the band over
    // it. Reached through the module that also walks an itinerary and projects its waypoints,
    // they bring the whole of the series' maths into `./camera`, and into `./video` behind it.
    expect([...reached].filter((file) => file.startsWith("profile/")).sort()).toEqual([
      "profile/rules/axisLookup.ts",
      "profile/rules/climbs.ts",
    ]);
  });
});

describe("the video entry's graph", () => {
  const reached = modulesReachedFrom("video/index.ts");

  it("walks a real graph, so the absences below mean something", () => {
    expect(reached.size).toBeGreaterThan(20);
    expect(reached).toContain("video/profileOverlay/rules/curve.ts");
    expect(reached).toContain("profile/rules/scaleFrame.ts");
  });

  it("frames an overlay's curve and labels its axis without the elevation series", () => {
    // The overlay reads two rules of the scale: the domain of a stated extent and the stops of
    // a distance range. Reached through the module that also draws a series, they bring the
    // series' maths into `./video`. Its labels are measurements, so the unit formatters come
    // with them, and the table of unit patterns they write a unit in.
    expect([...reached].filter((file) => file.startsWith("profile/")).sort()).toEqual([
      "profile/rules/intl.ts",
      "profile/rules/scaleFrame.ts",
      "profile/rules/steepness.ts",
      "profile/rules/unitPatterns.ts",
      "profile/rules/units.ts",
    ]);
  });
});

describe("the lookups, wherever they are read from", () => {
  it("are one declaration: the route profile's module publishes the ones declared here", () => {
    expect(routeProfile.bandValueAt).toBe(bandValueAt);
    expect(routeProfile.nearestRoutePointIndexAt).toBe(nearestRoutePointIndexAt);
  });

  it("find the item nearest a distance, the lower one on a tie, and no item in an empty list", () => {
    const at = (value: number): number => value;

    expect(nearestIndexAt([], 5, at)).toBe(-1);
    expect(nearestIndexAt([0, 10, 20], 4, at)).toBe(0);
    expect(nearestIndexAt([0, 10, 20], 5, at)).toBe(0);
    expect(nearestIndexAt([0, 10, 20], 6, at)).toBe(1);
    expect(nearestIndexAt([0, 10, 20], -3, at)).toBe(0);
    expect(nearestIndexAt([0, 10, 20], 99, at)).toBe(2);
  });

  it("read the band over a distance, and none in a gap", () => {
    const bands: InfoBand<string>[] = [
      { endKm: 1, startKm: 0, value: "paved" },
      { endKm: 3, startKm: 2, value: "gravel" },
    ];

    expect(bandValueAt(bands, 0.5)).toBe("paved");
    expect(bandValueAt(bands, 1.5)).toBeNull();
    expect(bandValueAt(bands, 3)).toBe("gravel");
  });
});
