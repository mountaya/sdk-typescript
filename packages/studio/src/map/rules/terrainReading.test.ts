import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

import ts from "@typescript/typescript6";
import { describe, expect, test } from "vite-plus/test";

import { overlaySampleResultSchema, terrainChannelsOf } from "./terrainReading.js";

/**
 * The terrain reading a map client answers under a point, and where its rule lives: under the
 * map topic, whose handlers are the ones that read it.
 */

const MAP_ROOT = join(import.meta.dirname, "..");

/** Every production module of the map topic, as a slash-separated path under `map/`. */
const mapModules = (directory: string = MAP_ROOT): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);

    if (entry.isDirectory()) {
      return mapModules(path);
    }

    const key = relative(MAP_ROOT, path).split(sep).join("/");

    return /\.ts$/.test(key) && !/\.test\.ts$/.test(key) ? [key] : [];
  });

/** The module specifiers a source imports or re-exports from, read through the parser. */
const importedSpecifiers = (path: string, text: string): string[] => {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.ESNext, true);

  return source.statements.flatMap((statement) =>
    (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) &&
    statement.moduleSpecifier !== undefined &&
    ts.isStringLiteral(statement.moduleSpecifier)
      ? [statement.moduleSpecifier.text]
      : [],
  );
};

describe("where the map topic's rules live", () => {
  test("no module of the map topic reads a rule of the video topic", () => {
    // A port lists `video/rules` to learn what the video feature decides, and `map/rules` for
    // the map. A terrain reading is the map's: the terrain samplers and the context menu read it.
    const modules = mapModules();
    const offenders = modules.flatMap((module) =>
      importedSpecifiers(module, readFileSync(join(MAP_ROOT, module), "utf8"))
        .filter((specifier) => /(?:^|\/)video\//.test(specifier))
        .map((specifier) => `${module} imports ${specifier}`),
    );

    // A walk that found no module would pass for any layout.
    expect(modules.length).toBeGreaterThan(10);
    expect(offenders).toEqual([]);
  });
});

describe("terrainChannelsOf", () => {
  test("keeps each channel a reading states as a finite number", () => {
    expect(terrainChannelsOf({ aspect: 200, elevation: 2600, slope: 32 })).toEqual({
      aspect: 200,
      elevation: 2600,
      slope: 32,
    });
  });

  test("drops a channel that holds no number, and keeps the rest", () => {
    expect(terrainChannelsOf({ aspect: Number.NaN, elevation: 1200, slope: null })).toEqual({
      elevation: 1200,
    });
    expect(terrainChannelsOf({ elevation: Number.POSITIVE_INFINITY, slope: 12 })).toEqual({
      slope: 12,
    });
  });

  test("answers null for no reading, and for one that holds no channel", () => {
    expect(terrainChannelsOf(null)).toBeNull();
    expect(terrainChannelsOf({})).toBeNull();
    expect(terrainChannelsOf({ aspect: null, elevation: "high", name: "Col" })).toBeNull();
  });

  test("answers a reading the published schema takes, with nothing the reading held beside", () => {
    const channels = terrainChannelsOf({ elevation: 2143, name: "Col", slope: 9 });

    expect(channels).toEqual({ elevation: 2143, slope: 9 });
    expect(overlaySampleResultSchema.safeParse(channels).success).toBe(true);
  });
});

describe("overlaySampleResultSchema", () => {
  const whole = { aspect: 200, elevation: 2600, slope: 32, steepness_class: "steep" };

  test.each(["aspect", "elevation", "slope", "steepness_class"] as const)(
    "takes a reading that leaves %s out, and answers the rest as stated",
    (channel) => {
      const { [channel]: _absent, ...rest } = whole;

      expect(overlaySampleResultSchema.parse(rest)).toEqual(rest);
    },
  );

  test("takes a reading that states no channel at all", () => {
    expect(overlaySampleResultSchema.parse({})).toEqual({});
  });

  test("drops a key it does not name, and keeps the channels beside it", () => {
    expect(
      overlaySampleResultSchema.parse({ ...whole, name: "Col", tile: [12, 2104, 1458] }),
    ).toEqual(whole);
  });

  test("refuses a channel of another type, and one stated as null", () => {
    expect(overlaySampleResultSchema.safeParse({ elevation: "2600" }).success).toBe(false);
    expect(overlaySampleResultSchema.safeParse({ slope: null }).success).toBe(false);
    expect(overlaySampleResultSchema.safeParse({ steepness_class: 3 }).success).toBe(false);
    expect(overlaySampleResultSchema.safeParse({ aspect: Number.NaN }).success).toBe(false);
  });
});
