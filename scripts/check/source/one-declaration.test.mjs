import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, sep } from "node:path";

import ts from "@typescript/typescript6";
import { expect, test } from "vite-plus/test";

import { judgeWriters, parseModule, writtenAt } from "./writers.mjs";

/**
 * One declaration per fact, across every package at once: a published name, a shared physical
 * constant, the Web Mercator scale, a number restated under a near-identical name, a constant
 * restated under its own name, and a published interface each live in one module. The accent's
 * default is the one value held equal instead, since a stylesheet reads no constant.
 *
 * Each package holds its own surface to rules of its own: `barrelParity` checks that an entry
 * point publishes what its manifest claims, and `boundary` that a graph reaches nothing it should
 * not. None of them sees the failure this file exists for, because it is not inside any one
 * package: two packages declaring the same name and publishing both. Each copy of that kind is a
 * second decision wearing the first one's name, and costs something a reader can see:
 *
 *  - `LIVE_SEGMENT_THROTTLE_MS` declared as `60` in both `@mountaya/elements/collab` and
 *    `@mountaya/studio-react/map` makes two halves of one wire cadence free to drift apart, with
 *    a parity test doing the job an import does for nothing.
 *  - `slopeColor` declared as a symmetric steepness-band lookup in `@mountaya/elements/video` and
 *    as an asymmetric continuous ramp in `@mountaya/studio-react` publishes two palettes under
 *    one name, neither of them wrong.
 *  - `WAYPOINT_GLYPHS` declared as a tuple of glyph NAMES in `@mountaya/elements/icons` and as a
 *    `Record<WaypointIcon, GlyphComponent>` in `@mountaya/studio-react` publishes two types under
 *    one name, and a consumer importing the wrong one gets a type error several frames from the
 *    import.
 *
 * `studio-react`'s own barrel states the rule this breaks: one declaration, two spellings, never
 * two declarations. A RE-EXPORT is therefore fine and is the intended repair: it gives one
 * declaration a second address, which is what a facade is for. What this refuses is the second
 * `export const`.
 *
 * Read off the source rather than the built declarations, because the question is where a name is
 * DECLARED and a `.d.ts` rollup has inlined that away by the time it exists.
 *
 * **Values only, and that line is the whole reason this is a usable rule rather than a list of
 * exemptions.** A TYPE repeats across these packages by design: `SurfaceType`, `UnitLength`,
 * `WaypointIcon` and dozens more are aliases of one generated wire shape, declared once per
 * package because the rendering family may not name `@mountaya/client` even for a type. Those
 * aliases cannot drift, since `tsc` fails the moment one stops matching the shape it aliases, so
 * they are repetition without risk. A VALUE has no such anchor: two `60`s, two palettes and two
 * `WAYPOINT_GLYPHS` all compile.
 *
 * A unit conversion is the one fact this file does not hold. The seconds in an hour, the radians
 * in a degree and every other factor between two units of one quantity are
 * `unit-conversions.test.mjs`'s, which holds each to `@mountaya/elements/units`; the readers and
 * the judge the two gates share live in `writers.mjs`.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");
const PACKAGES = join(ROOT, "packages");

/**
 * Names a package may declare while another package declares them too, each with the reason.
 *
 * Empty, and it should be argued down rather than grown. The two shapes that legitimately repeat
 * a name are a re-export (one declaration, two addresses, and not matched here at all) and a name
 * that is private to both, which is also not matched: only what reaches a barrel is.
 */
const DELIBERATE = {};

/** Every package directory with a `src/`. */
const packages = () =>
  readdirSync(PACKAGES)
    .map((name) => join(PACKAGES, name))
    .filter((dir) => statSync(dir).isDirectory());

/** Every `.ts`/`.tsx` production module under a directory. */
const sources = (dir, acc = []) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist") {
      continue;
    }

    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      sources(full, acc);
    } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
      acc.push(full);
    }
  }

  return acc;
};

const withoutComments = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");

/**
 * Every name a module DECLARES and exports in the same breath, which is the only form this rule
 * is about.
 *
 * `export { X } from "…"` and `export { X }` are both skipped, and deliberately: the first is a
 * re-export and the second is one too, one statement later. Neither is a second declaration, and
 * counting them would make the intended repair fail the rule it repairs.
 */
const declarations = (source) => {
  const body = withoutComments(source);

  return [...body.matchAll(/^export (?:const|let|function|class|abstract class) (\w+)/gm)].flatMap(
    (match) => match[1] ?? [],
  );
};

/**
 * The names one package's barrels publish, read off every entry point in its manifest.
 *
 * A barrel is the source module an entry point's `@mountaya/source` condition names. The `types`
 * condition's declaration file is the same barrel after a build, so it publishes no name the
 * source does not, and reading it would hold this gate to whatever `dist/` the last build left:
 * the gate runs at the commit, before any build.
 */
const publishedBy = (dir) => {
  const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  const barrels = new Set();

  const walk = (node) => {
    if (typeof node === "string") {
      if (/\.tsx?$/.test(node) && !/\.d\.tsx?$/.test(node)) {
        barrels.add(join(dir, node));
      }

      return;
    }

    for (const value of Object.values(node ?? {})) {
      walk(value);
    }
  };

  walk(manifest.exports ?? {});

  const names = new Set();
  for (const barrel of barrels) {
    const body = withoutComments(readFileSync(barrel, "utf8"));
    for (const match of body.matchAll(/\{([^}]*)\}\s*(?:from|;)/g)) {
      for (const raw of (match[1] ?? "").split(",")) {
        const name = raw
          .trim()
          .replace(/^type\s+/, "")
          .split(/\s+as\s+/)
          .at(-1)
          ?.trim();
        if (name) {
          names.add(name);
        }
      }
    }
  }

  return names;
};

test("no name is declared in two packages and published from both", () => {
  const owners = new Map();

  for (const dir of packages()) {
    const published = publishedBy(dir);
    const name = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).name;

    for (const file of sources(dir)) {
      for (const declared of declarations(readFileSync(file, "utf8"))) {
        if (!published.has(declared)) {
          continue;
        }

        const seen = owners.get(declared) ?? [];
        if (!seen.some((entry) => entry.package === name)) {
          seen.push({ file: file.slice(ROOT.length + 1), package: name });
        }
        owners.set(declared, seen);
      }
    }
  }

  // The walk's control, in both halves: a declaration reader that matched nothing and a barrel
  // reader that published nothing would each report a clean tree.
  expect([...owners.keys()].length).toBeGreaterThan(200);

  const collisions = [...owners]
    .filter(([name, seen]) => seen.length > 1 && !(name in DELIBERATE))
    .map(([name, seen]) => `${name}: ${seen.map((entry) => entry.file).join(" + ")}`)
    .sort();

  expect(
    collisions,
    "Re-export the one declaration instead, or give the newcomer a name that says what it is.",
  ).toEqual([]);
});

test("the reader counts a value declaration and skips everything else", () => {
  // The predicate's control, and the half that matters: the repair for a collision is to import
  // the name and republish it, so a reader that counted `export { X }` as a declaration would
  // fail every fix it demanded.
  expect(declarations("export const X = 1;\n")).toEqual(["X"]);
  expect(declarations("export function X(): void {}\n")).toEqual(["X"]);
  expect(declarations("export class X {}\n")).toEqual(["X"]);
  expect(declarations('export { X } from "./x.js";\n')).toEqual([]);
  expect(declarations("export { X };\n")).toEqual([]);
  expect(declarations("// export const X = 1;\n")).toEqual([]);
  expect(declarations("/** export const X = 1; */\n")).toEqual([]);

  // And the line the rule is drawn on, asserted so it cannot be widened back by anyone who reads
  // it as an oversight: a type alias of a shared wire shape is repetition `tsc` already anchors.
  expect(declarations("export interface X {\n  a: 1;\n}\n")).toEqual([]);
  expect(declarations("export type X = 1;\n")).toEqual([]);
});

/**
 * The shared physical constants, and the one module each is allowed to live in.
 *
 * The rule above needs a name published from TWO barrels, which is a narrow window: a constant
 * private to the module that holds it is invisible to it, and a private constant is exactly as
 * free to drift as a published one, more so, since nothing enumerates it. The mean Earth radius
 * written in three modules under three names, or the length of a degree written as `111_320` in
 * six modules under three names, compiles everywhere and agrees with its home by coincidence only.
 *
 * A repeated constant is a repeated DECISION. A comment saying that one module's radius "matches
 * the value the elevation profile geodesy uses" does an import's job with a sentence, across a
 * package boundary, with nothing to fail if one of the two is ever improved.
 *
 * The set is the constants with a physical answer rather than a chosen one: the mean Earth radius,
 * and the length of one degree of arc on each of the two spheres the family measures on. The Web
 * Mercator degree, `METERS_PER_DEGREE_WEB_MERCATOR`, is the equatorial circumference over a turn
 * (about 111,319.49 m) and the degree the camera frames in; the mean-sphere degree,
 * `METERS_PER_DEGREE_MEAN_SPHERE`, is the radius times pi over 180 (about 111,194.93 m) and the
 * degree the elevation profile measures a span across a leg in. Each is derived in its home, so a
 * literal of either is a copy that rounds (111,320 is the Web Mercator degree to the nearest ten
 * meters) and names no sphere, and a reader cannot tell which of the two it means. Each pattern
 * reads a value by its integer part in any digit grouping, so the rounded forms match too.
 *
 * A tuning number, such as a threshold, a duration or a pixel budget, is a judgement each surface
 * is entitled to make for itself, and a rule that forced those into one file would collapse
 * decisions rather than de-duplicate facts. A unit factor is a conversion, which
 * `unit-conversions.test.mjs` holds to the units home.
 *
 * The longest delay a timer honours is the one fact here with a home in each of three packages.
 * It is the runtime's answer and nobody's choice (a timer handed a delay past the largest
 * signed 32-bit integer fires at once), and `@mountaya/client`, `@mountaya/elements` and
 * `@mountaya/studio` each refuse a delay past it: the client is read by neither renderer, and
 * the elements publish no such name for the studio to read. So each of the three states it once,
 * in the module `homes` names, and a fourth statement anywhere fails.
 */
const SHARED_CONSTANTS = [
  {
    homes: [{ module: join("geo", "rules", "geodesy.ts"), name: "EARTH_RADIUS_METERS" }],
    pattern: /\b6[_,]?371[_,]?000\b|\b6371\b/,
    what: "the mean Earth radius",
  },
  {
    homes: [{ module: join("camera", "rules", "zoom.ts"), name: "METERS_PER_DEGREE_WEB_MERCATOR" }],
    pattern: /(?<![\w#.])111[_,]?3(?:19|20)\b/,
    what: "the length of a degree on the Web Mercator sphere",
  },
  {
    homes: [{ module: join("geo", "rules", "geodesy.ts"), name: "METERS_PER_DEGREE_MEAN_SPHERE" }],
    pattern: /(?<![\w#.])111[_,]?19[45]\b/,
    what: "the length of a degree on the mean sphere",
  },
  {
    homes: [
      { module: join("client", "src", "core", "rules", "retry.ts"), name: "MAX_TIMER_DELAY_MS" },
      { module: join("elements", "src", "rules", "timers.ts"), name: "MAX_TIMER_MS" },
      { module: join("studio", "src", "seams", "rules", "clock.ts"), name: "MAX_TIMER_MS" },
    ],
    pattern: /\b2\s*\*\*\s*31\s*-\s*1\b|(?<![\w#.])2[_,]?147[_,]?483[_,]?647\b|\b0x7fff_?ffff\b/i,
    what: "the longest delay a timer honours",
  },
];

/**
 * The shared constants one module writes outside their homes, each as `<what>` with every home
 * it has.
 */
const sharedConstantsIn = (file, text) => {
  const body = withoutComments(text);

  return SHARED_CONSTANTS.filter(
    ({ homes, pattern }) => !homes.some((home) => file.endsWith(home.module)) && pattern.test(body),
  ).map(
    ({ homes, what }) =>
      `${what}, which is ${homes.map((home) => `${home.name} in ${home.module}`).join(" or ")}`,
  );
};

test("the shared-constant patterns know each degree in every spelling, and nothing else", () => {
  const read = (text) => sharedConstantsIn("probe.ts", text).map((entry) => entry.split(",")[0]);
  const MERCATOR = "the length of a degree on the Web Mercator sphere";
  const MEAN = "the length of a degree on the mean sphere";
  const TIMER = "the longest delay a timer honours";

  // The positive control: every form a copy of either degree takes today, and the ones it could,
  // rounded or exact, however its digits are grouped, in code or in a message.
  for (const literal of ["111320", "111_320", "111319.49", "111_319.490_8", "-111_320"]) {
    expect(read(`export const x = ${literal};\n`), literal).toEqual([MERCATOR]);
  }

  for (const literal of ["111194.93", "111_194.93", "111_194.926_644_558_73", "111195"]) {
    expect(read(`export const x = ${literal};\n`), literal).toEqual([MEAN]);
  }

  expect(read('export const note = "a degree is 111,320 m";\n')).toEqual([MERCATOR]);

  // The timer ceiling as an engine would restate it: the power, the integer and the hexadecimal.
  for (const literal of ["2 ** 31 - 1", "2**31-1", "2147483647", "2_147_483_647", "0x7fffffff"]) {
    expect(read(`const MAX_DELAY_MS = ${literal};\n`), literal).toEqual([TIMER]);
  }

  // And what is not a copy: a longer number, a fraction, a color, an identifier and a comment.
  expect(
    read(
      "export const a = 1113200;\nexport const b = 0.11132;\nexport const c = 0.111194;\n" +
        'export const d = "#111320";\nexport const e = { x111194: 1 };\n// 111_320\n' +
        "/** 111194.93 */\n",
    ),
  ).toEqual([]);

  // Nor a neighbour of the timer ceiling: another power, another offset, a longer integer.
  expect(
    read(
      "export const a = 2 ** 32 - 1;\nexport const b = 2 ** 31;\nexport const c = 21474836470;\n" +
        "/** From 0 to 2 ** 31 - 1. */\n",
    ),
  ).toEqual([]);

  // A home writes its own constant, and only its own. The timer ceiling has a home a package, and
  // a module of the same name in a fourth package is not one of them.
  for (const home of [
    join("packages", "client", "src", "core", "rules", "retry.ts"),
    join("packages", "elements", "src", "rules", "timers.ts"),
    join("packages", "studio", "src", "seams", "rules", "clock.ts"),
  ]) {
    expect(sharedConstantsIn(home, "export const MAX_TIMER_MS = 2 ** 31 - 1;\n")).toEqual([]);
  }
  expect(
    sharedConstantsIn(
      join("packages", "studio-react", "src", "rules", "timers.ts"),
      "export const MAX_TIMER_MS = 2 ** 31 - 1;\n",
    ).map((entry) => entry.split(",")[0]),
  ).toEqual([TIMER]);
  expect(
    sharedConstantsIn(join("src", "camera", "rules", "zoom.ts"), "const d = 111_320;\n"),
  ).toEqual([]);
  expect(
    sharedConstantsIn(join("src", "geo", "rules", "geodesy.ts"), "const d = 111_320;\n").map(
      (entry) => entry.split(",")[0],
    ),
  ).toEqual([MERCATOR]);
});

test("a shared physical constant is written in exactly one place", () => {
  const offenders = [];
  let scanned = 0;

  for (const dir of packages()) {
    for (const file of sources(dir)) {
      scanned += 1;

      for (const found of sharedConstantsIn(file, readFileSync(file, "utf8"))) {
        offenders.push(`${file.slice(ROOT.length + 1)} writes ${found}`);
      }
    }
  }

  expect(scanned).toBeGreaterThan(500);
  expect(
    offenders.sort(),
    "Import the constant rather than restating it: two spellings of one fact are two facts the " +
      "day somebody improves one of them.",
  ).toEqual([]);
});

/**
 * The Web Mercator scale, and the one module that writes it.
 *
 * MapLibre's world is 512 pixels wide at zoom 0, so one pixel spans
 * `40,075,016.686 m * cos(latitude) / (512 * 2 ** zoom)` of ground. That is the rule
 * `groundMetersPerPixel` states on `@mountaya/elements/camera`, and the one the contract's
 * `geo.camera.zoom-altitude` fixture proves. Written anywhere else it is a second decision wearing
 * the first one's number: a copy at the 256-pixel scale covers twice the ground a pixel does, so a
 * pan lock padded through it is padded by twice the degrees it means, and a copy that agrees with
 * the rule has nothing keeping it agreeing.
 *
 * So the constants have one home, `geo/rules/webMercator.ts` in `@mountaya/elements`, and every
 * other site calls `groundMetersPerPixel`, the one published name for the rule, rather than keeping
 * a copy under a name of its own. The set is the ground resolution in every form a copy writes it:
 * the equatorial circumference, and the zoom-0 resolution for 512-pixel and for 256-pixel tiles.
 * The WGS 84 semi-major axis and the half extent of EPSG:3857 stay out of it: an ellipsoidal
 * distance or an ECEF conversion writes the first, a projection into EPSG:3857 meters the second,
 * and neither is a ground resolution `groundMetersPerPixel` could replace.
 *
 * A literal is matched through the parser, which normalizes it: `40_075_016.686`, `40075016` and
 * `4.0075016e7` read alike, and a comment or a string is never a literal. Read in shipped
 * hand-written source only, `packages/<name>/src` without its suites (a test pins a value on
 * purpose) and without `*.gen.ts` (the contract's to write).
 */
const WEB_MERCATOR_HOME = "packages/elements/src/geo/rules/webMercator.ts";

/** The Web Mercator constants, keyed by the integer part a literal of each carries. */
const WEB_MERCATOR_CONSTANTS = {
  156543: "the zoom-0 resolution for 256-pixel tiles",
  40075016: "the equatorial circumference",
  78271: "the zoom-0 resolution for 512-pixel tiles",
};

/** The Web Mercator constants one module writes, each as `<line>: <literal as written> (<what>)`. */
const mercatorLiteralsIn = (path, text) => {
  const source = parseModule(path, text);
  const found = [];

  const visit = (node) => {
    if (ts.isNumericLiteral(node)) {
      const what = WEB_MERCATOR_CONSTANTS[node.text.split(".")[0] ?? ""];

      if (what !== undefined) {
        found.push(`${writtenAt(source, node)} (${what})`);
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(source);

  return found;
};

test("the Mercator judge fails every copy outside the home by name, and excuses none", () => {
  const COPY = "packages/probe/src/rules/probe.ts";
  const SECOND = "packages/probe/src/rules/second.ts";
  const writers = new Map([
    [WEB_MERCATOR_HOME, ["31: 40_075_016.686 (the equatorial circumference)"]],
    [COPY, mercatorLiteralsIn(COPY, "export const scale = 78_271.517;\n")],
    [SECOND, ["7: 40075016.686 (the equatorial circumference)"]],
  ]);

  // The rule keeps no list: the shape one takes, if a copy ever has to wait, is the one the
  // judge's probe in `unit-conversions.test.mjs` holds.
  expect(judgeWriters(writers, WEB_MERCATOR_HOME, {}).unlisted).toEqual([
    `${COPY} 1: 78_271.517 (the zoom-0 resolution for 512-pixel tiles)`,
    `${SECOND} 7: 40075016.686 (the equatorial circumference)`,
  ]);
});

test("the Mercator reader knows every spelling of the scale, and nothing else", () => {
  const read = (text) =>
    mercatorLiteralsIn("probe.ts", text).map((entry) => entry.replace(/^\d+: | \(.*\)$/g, ""));

  // The positive control: every form a copy of the scale takes today, and the ones it could.
  for (const literal of [
    "40075016.686",
    "40_075_016.686",
    "40075016",
    "4.0075016e7",
    "78271.517",
    "78_271.517",
    "78271.51696484375",
    "156543.03392",
    "156_543.033_92",
  ]) {
    expect(read(`export const x = ${literal};\n`), literal).toEqual([literal]);
  }

  expect(read("export const tsx = (): number => -78_271.517;\n")).toEqual(["78_271.517"]);

  // And what is not a copy: a longer number, a fraction, an identifier, a comment, a string.
  expect(
    read(
      "export const a = 400750160;\nexport const b = 0.40075016;\nexport const c = 140075016;\n" +
        'export const d = { x78271: 1 };\n// 40075016\n/** 78271.517 */\nexport const e = "156543.03392";\n',
    ),
  ).toEqual([]);

  // Nor the neighbours the header leaves out on purpose, asserted so the line is not widened back
  // by anyone who reads it as an oversight: the WGS 84 semi-major axis an ellipsoidal distance
  // writes, and the EPSG:3857 half extent a projection into its meters writes.
  expect(
    read(
      "export const a = 6378137;\nexport const b = 6_378_137.0;\n" +
        "export const c = 20037508.342789244;\n",
    ),
  ).toEqual([]);
});

/**
 * How long a walk over the tree may take. Each one parses every shipped source file, which takes
 * a few seconds alone: the ceiling catches a walk that never ends, and no walk running slowly
 * beside the other gates.
 */
const TREE_WALK_TIMEOUT_MS = 60_000;

test(
  "the Web Mercator scale is written only where groundMetersPerPixel lives",
  () => {
    const writers = new Map();
    let scanned = 0;

    for (const dir of packages()) {
      if (!existsSync(join(dir, "src"))) {
        continue;
      }

      for (const file of sources(join(dir, "src")).filter((path) => !path.endsWith(".gen.ts"))) {
        scanned += 1;
        const found = mercatorLiteralsIn(file, readFileSync(file, "utf8"));

        if (found.length > 0) {
          writers.set(
            file
              .slice(ROOT.length + 1)
              .split(sep)
              .join("/"),
            found,
          );
        }
      }
    }

    const { unlisted } = judgeWriters(writers, WEB_MERCATOR_HOME, {});

    console.log(`one-declaration (Web Mercator): ${scanned} checked, 0 exempt`);

    // The walk's control, in both halves: a walk that read nothing, and a reader that stopped
    // matching, would each report a clean tree. The home's own constant is the second control.
    expect(scanned).toBeGreaterThan(500);
    expect(
      writers.has(WEB_MERCATOR_HOME),
      `${WEB_MERCATOR_HOME} writes no Web Mercator constant: point WEB_MERCATOR_HOME at the module ` +
        "that declares groundMetersPerPixel now",
    ).toBe(true);

    expect(
      unlisted,
      "these modules restate the Web Mercator scale. Call groundMetersPerPixel(zoom, latitude) from " +
        "@mountaya/elements/camera, or from geo/rules/webMercator.ts inside @mountaya/elements; the " +
        "zoom comes first",
    ).toEqual([]);
  },
  TREE_WALK_TIMEOUT_MS,
);

/**
 * A `const` that restates an exported number AND shares its naming stem.
 *
 * The rule at the top of this file compares NAMES, so a `METERS_PER_KM` beside the published
 * `METERS_PER_KILOMETER` is invisible to it: two names, one number, and a rename is all it takes
 * to hide any collision it does catch.
 *
 * Comparing values alone is the obvious widening and it does not work. `PITCH_FLOOR = 20` and
 * `WATERMARK_INSET_PX = 20` are both twenty and are not the same fact; so are a reconnect
 * backoff and a profile-point cap. Measured rather than guessed, a pure value comparison reports
 * around a hundred of those, which is a list nobody reads and an allowlist nobody maintains.
 *
 * So the rule needs BOTH halves: the same literal, and a shared naming stem long enough that the
 * two names are about the same quantity. `METERS_PER_KM` and `METERS_PER_KILOMETER` share twelve
 * characters; `PITCH_FLOOR` and `WATERMARK_INSET_PX` share none. That is the signal, and it is
 * the one an author actually leaves behind when they restate a constant: they reach for the
 * name they would have imported.
 *
 * Literals only, and short ones. A constant whose value is a call, an object or a template is one
 * whose identity is its expression rather than its result.
 */
const valueConstants = (source) =>
  [...withoutComments(source).matchAll(/^(export )?const (\w+)(?::[^=]+)? = (-?[\d_.]+);$/gm)].map(
    (match) => ({
      exported: match[1] !== undefined,
      name: match[2] ?? "",
      value: (match[3] ?? "").replaceAll("_", ""),
    }),
  );

/**
 * How alike two names must be to be about the same quantity.
 *
 * A FRACTION of the shorter name rather than a character count, and that is what separates a
 * restatement from a neighbour. `METERS_PER_KM` and `METERS_PER_KILOMETER` diverge only where
 * one abbreviates the other, so the shared stem covers almost the whole of the shorter name.
 * `DIRECTION_FLOW_DASH` and `DIRECTION_FLOW_OPACITY` share a long prefix because they describe
 * two properties of one thing, and the part that differs is the part that matters, which shows
 * up as a much smaller fraction. A plain character threshold cannot tell those apart at any
 * setting: the false pair shares MORE characters than the true one.
 *
 * The floor is there so a pair of two- and three-letter names cannot clear the ratio by accident.
 */
const STEM_FLOOR = 8;
const STEM_RATIO = 0.85;

const sharedStem = (a, b) => {
  let shared = 0;
  while (shared < a.length && shared < b.length && a[shared] === b[shared]) {
    shared += 1;
  }

  return shared;
};

/** Whether two names are one quantity spelled two ways. */
const restates = (a, b) => {
  const shared = sharedStem(a, b);

  return shared >= STEM_FLOOR && shared / Math.min(a.length, b.length) >= STEM_RATIO;
};

test("no constant restates an exported number under a near-identical name", () => {
  const exported = [];
  const all = [];

  for (const dir of packages()) {
    for (const file of sources(dir)) {
      for (const entry of valueConstants(readFileSync(file, "utf8"))) {
        const record = { ...entry, file: file.slice(ROOT.length + 1) };
        all.push(record);
        if (entry.exported) {
          exported.push(record);
        }
      }
    }
  }

  const collisions = all
    .flatMap((entry) => {
      if (entry.exported) {
        return [];
      }

      const owner = exported.find(
        (candidate) =>
          candidate.value === entry.value &&
          candidate.name !== entry.name &&
          restates(candidate.name, entry.name),
      );

      return owner === undefined
        ? []
        : [`${entry.file}: ${entry.name} = ${entry.value} restates ${owner.name} (${owner.file})`];
    })
    .sort();

  // Both controls: a reader that matched nothing, and an exported set that was empty, would each
  // report a clean tree.
  expect(all.length).toBeGreaterThan(100);
  expect(exported.length).toBeGreaterThan(20);
  expect(
    collisions,
    "Import the exported one. A second name for one number is a second thing to keep right.",
  ).toEqual([]);

  // The rule's own control: the collision it was written for, and the three near-misses that
  // calibrated it. Without these, tightening the ratio until nothing matches would look exactly
  // like a clean tree.
  expect(restates("METERS_PER_KM", "METERS_PER_KILOMETER")).toBe(true);
  expect(restates("PITCH_FLOOR", "WATERMARK_INSET_PX")).toBe(false);
  expect(restates("DIRECTION_FLOW_DASH", "DIRECTION_FLOW_OPACITY")).toBe(false);
  expect(restates("SEGMENT_MIN_VIAS", "SEGMENT_GROUP_MIN_MEMBERS")).toBe(false);
  expect(restates("DEFAULT_POSE_CACHE_SIZE", "DEFAULT_PROFILE_AMENITY_MAX")).toBe(false);
});

/** The tokens that close a list, before which a comma ends nothing. */
const CLOSING_TOKENS = new Set([")", "]", "}"]);

/**
 * What two spellings of one value share: the tokens of an initializer in order, a space between
 * them. No comment and no line break is a token, a number is read without its digit separators,
 * and the comma a formatter ends a broken list with is left out. A string and a template keep
 * every character they hold, so two addresses differ past the slashes they share.
 */
const spellingOf = (source, initializer) => {
  const tokens = [];

  const visit = (node) => {
    // A docblock inside an initializer hangs off the node it documents, and is no token.
    if (ts.isJSDoc(node)) {
      return;
    }

    const children = node.getChildren(source);

    if (children.length > 0) {
      for (const child of children) {
        visit(child);
      }

      return;
    }

    // An empty list is a node with no width, whose text would be the trivia it sits in.
    if (node.getStart(source) >= node.end) {
      return;
    }

    const text = node.getText(source);

    if (CLOSING_TOKENS.has(text) && tokens.at(-1) === ",") {
      tokens.pop();
    }

    tokens.push(
      ts.isNumericLiteral(node) || ts.isBigIntLiteral(node) ? text.replaceAll("_", "") : text,
    );
  };

  visit(initializer);

  return tokens.join(" ");
};

/**
 * A constant declared a second time under its own name.
 *
 * The rule above skips a pair of identical names, and the first rule of this file needs both
 * declarations published. Between the two sits the copy an author makes most easily: the constant
 * another module already declares, written again under the same name because the first one is
 * private, or sits one package down behind no export. `TIME_OFFSET_MIN_MINUTES` derived from one
 * window in the studio's search parameters and again in studio-react's URL state is two
 * statements of one bound, and nothing fails the day one of them moves.
 *
 * So a module-scope `const` in CONSTANT_CASE is read with its initializer, whatever that is (a
 * literal, an expression, a call), and a name bound to one initializer in two modules is a second
 * statement. The name is the signal, as it is above: two modules reach for one name when they
 * mean one thing. One name bound to two values is two facts that share a word
 * (`DEFAULT_TIMEOUT_MS` for a request and for a position fix), which is a naming question and no
 * copy. An array or an object literal is left out: the string sections a component reads, or its
 * stable empty array, is a list a module keeps for itself.
 *
 * Read through the parser in shipped hand-written source, as the Web Mercator rule is. A name
 * {@link SHARED_CONSTANTS} gives a home in each of several packages is declared once in each, and
 * those declarations are no copy.
 */
const namedConstantsIn = (path, text) => {
  const source = parseModule(path, text);

  return source.statements.flatMap((statement) => {
    if (
      !ts.isVariableStatement(statement) ||
      (statement.declarationList.flags & ts.NodeFlags.Const) === 0
    ) {
      return [];
    }

    const exported =
      statement.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword) ?? false;

    return statement.declarationList.declarations.flatMap(({ initializer, name }) => {
      if (!ts.isIdentifier(name) || !/^[A-Z][A-Z0-9_]*$/.test(name.text)) {
        return [];
      }

      let value = initializer;
      while (
        value !== undefined &&
        (ts.isParenthesizedExpression(value) ||
          ts.isAsExpression(value) ||
          ts.isSatisfiesExpression(value))
      ) {
        value = value.expression;
      }

      if (
        value === undefined ||
        ts.isArrayLiteralExpression(value) ||
        ts.isObjectLiteralExpression(value)
      ) {
        return [];
      }

      return [
        {
          exported,
          name: name.text,
          value: spellingOf(source, value),
          written: initializer.getText(source).replace(/\s+/g, " "),
        },
      ];
    });
  });
};

/**
 * The names bound to one value in more than one module, keyed by name and valued by each such
 * value: the initializer as `written` first, and the sorted `files` that declare it.
 *
 * `constants` is every constant {@link namedConstantsIn} read, each with the repository-relative
 * `file` it was read from.
 */
const copiesUnderOneName = (constants) => {
  const sites = new Map();

  for (const { file, name, value, written } of constants) {
    const key = `${name}\u0000${value}`;
    const site = sites.get(key) ?? { files: new Set(), name, written };
    site.files.add(file);
    sites.set(key, site);
  }

  const copies = new Map();

  for (const { files, name, written } of sites.values()) {
    const homes = SHARED_CONSTANTS.flatMap((constant) => constant.homes).filter(
      (home) => home.name === name,
    );
    const atHome = [...files].every((file) => homes.some((home) => file.endsWith(home.module)));

    if (files.size > 1 && !atHome) {
      copies.set(name, [...(copies.get(name) ?? []), { files: [...files].sort(), written }]);
    }
  }

  return new Map([...copies].sort(([left], [right]) => left.localeCompare(right)));
};

/** One copy as a failure names it: `<initializer as first written>: <path> + <path>`. */
const copySpelled = ({ files, written }) => `${written}: ${files.join(" + ")}`;

test("the one-name reader takes a constant with any initializer, and leaves a list alone", () => {
  const read = (text) =>
    namedConstantsIn("probe.ts", text).map(
      ({ exported, name, value }) => `${exported ? "export " : ""}${name}=${value}`,
    );

  // The positive control: a literal, an expression and a call, exported or not, read as one
  // spelling whatever its digit grouping, its line breaks, its comments and its last comma.
  expect(
    read(
      'const A_MAX = 60_000;\nexport const B_SLUG = "hillshade";\n' +
        "export const C_MS = /*#__PURE__*/ convertDuration(\n  1, // one turn\n" +
        '  "minute",\n  "millisecond",\n);\nconst D_MS = 2 ** 31 - 1;\nconst E_MIN = -(60 as number);\n' +
        // A string keeps what it holds: two slashes, a run of spaces, a mark of a comment and an
        // underscore between two digits.
        'const F_URL = "https://one.example/docs"; // the reference\n' +
        'const G_LABEL = "1_000 a  b /* c */";\n' +
        // A value is spelled without what wraps the whole of it: a `satisfies`, an `as` and a
        // parenthesis say what the value is checked against and nothing of what it is. A cast
        // inside an expression is part of the expression, as E_MIN keeps its own.
        'export const H_GLYPH = "map-pin" satisfies string;\n' +
        'const I_SLUG = ("hut" as string);\n',
    ),
  ).toEqual([
    "A_MAX=60000",
    'export B_SLUG="hillshade"',
    'export C_MS=convertDuration ( 1 , "minute" , "millisecond" )',
    "D_MS=2 ** 31 - 1",
    "E_MIN=- ( 60 as number )",
    'F_URL="https://one.example/docs"',
    'G_LABEL="1_000 a  b /* c */"',
    'export H_GLYPH="map-pin"',
    'I_SLUG="hut"',
  ]);

  // And what the rule leaves alone: a list a module keeps, a name in another case, a binding that
  // can be assigned again, a constant inside a function, and a declaration with no value.
  expect(
    read(
      'const SECTIONS = ["failure"] as const;\nconst NO_SEGMENTS: readonly string[] = [];\n' +
        "const LIMITS = { name: 30 } satisfies Record<string, number>;\n" +
        "const inert = 1;\nconst Pascal = 1;\nlet COUNTER = 0;\n" +
        "const run = (): number => {\n  const INNER_MAX = 4;\n\n  return INNER_MAX;\n};\n" +
        "declare const AMBIENT_MAX: number;\nconst [FIRST] = [1];\n",
    ),
  ).toEqual([]);
});

test("the one-name judge reports one name bound to one value in two modules, and nothing else", () => {
  const constants = Object.entries({
    // A private copy under a published name, in another package and in another digit grouping.
    "packages/studio-react/src/map/hooks/useStudioTimestamp.ts":
      'const HILLSHADE_OVERLAY_SLUG = "hillshade";\nconst ZONE_TIME_REFERENCE_INTERVAL_MS = 60000;\n',
    "packages/studio/src/layers/rules/layers.ts":
      'export const HILLSHADE_OVERLAY_SLUG = "hillshade";\n',
    "packages/studio/src/map/rules/mapProjection.ts":
      "export const ZONE_TIME_REFERENCE_INTERVAL_MS = 60_000;\n",
    // Two private derivations of one bound, which no export ties: one on a line, one over
    // several with the comma a formatter ends the last argument with.
    "packages/studio-react/src/map/hooks/useStudioUrlState.ts":
      'const TIME_OFFSET_MAX_MINUTES = convertDuration(TIME_WINDOW_FUTURE_HOURS, "hour", "minute");\n',
    "packages/studio/src/search/rules/params.ts":
      "const TIME_OFFSET_MAX_MINUTES = convertDuration(\n  TIME_WINDOW_FUTURE_HOURS,\n" +
      '  "hour",\n  "minute",\n);\n',
    // One name for two facts: no copy. Two addresses differ past the slashes they share.
    "packages/client/src/core/rules/transport.ts":
      'const DEFAULT_TIMEOUT_MS = 30_000;\nconst DOCS_URL = "https://one.example/docs";\n',
    "packages/elements/src/seams/rules/geolocation.ts":
      'const DEFAULT_TIMEOUT_MS = 10_000;\nconst DOCS_URL = "https://two.example/docs";\n',
    // The timer ceiling in two of its homes is one declaration a package.
    "packages/elements/src/rules/timers.ts": "export const MAX_TIMER_MS = 2 ** 31 - 1;\n",
    "packages/studio/src/seams/rules/clock.ts": "export const MAX_TIMER_MS = 2 ** 31 - 1;\n",
    // A private copy written bare under a name whose published declaration checks its value
    // with `satisfies`: one value, whatever it is checked against.
    "packages/studio-react/src/rows/components/PlantedRow.tsx":
      'const PLANTED_FALLBACK_GLYPH = "map-pin";\n',
    "packages/elements/src/icons/rules/plantedGlyphs.ts":
      'export const PLANTED_FALLBACK_GLYPH = "map-pin" satisfies string;\n',
  }).flatMap(([file, text]) =>
    namedConstantsIn(file, text).map((constant) => ({ ...constant, file })),
  );

  const spelled = (copies) => [...copies].map(([name, values]) => [name, values.map(copySpelled)]);

  expect(spelled(copiesUnderOneName(constants))).toEqual([
    [
      "HILLSHADE_OVERLAY_SLUG",
      [
        '"hillshade": packages/studio-react/src/map/hooks/useStudioTimestamp.ts + ' +
          "packages/studio/src/layers/rules/layers.ts",
      ],
    ],
    [
      "PLANTED_FALLBACK_GLYPH",
      [
        '"map-pin": packages/elements/src/icons/rules/plantedGlyphs.ts + ' +
          "packages/studio-react/src/rows/components/PlantedRow.tsx",
      ],
    ],
    [
      "TIME_OFFSET_MAX_MINUTES",
      [
        'convertDuration(TIME_WINDOW_FUTURE_HOURS, "hour", "minute"): ' +
          "packages/studio-react/src/map/hooks/useStudioUrlState.ts + " +
          "packages/studio/src/search/rules/params.ts",
      ],
    ],
    [
      "ZONE_TIME_REFERENCE_INTERVAL_MS",
      [
        "60000: packages/studio-react/src/map/hooks/useStudioTimestamp.ts + " +
          "packages/studio/src/map/rules/mapProjection.ts",
      ],
    ],
  ]);

  // A third statement of the timer ceiling under the homes' name is a copy of both.
  const third = "packages/studio-react/src/rules/timers.ts";
  expect(
    copiesUnderOneName([
      ...constants,
      ...namedConstantsIn(third, "const MAX_TIMER_MS = 2 ** 31 - 1;\n").map((constant) => ({
        ...constant,
        file: third,
      })),
    ])
      .get("MAX_TIMER_MS")
      ?.map(copySpelled),
  ).toEqual([
    "2 ** 31 - 1: packages/elements/src/rules/timers.ts + " +
      "packages/studio-react/src/rules/timers.ts + packages/studio/src/seams/rules/clock.ts",
  ]);
});

test(
  "no constant is declared in two modules under one name",
  () => {
    const constants = [];

    for (const dir of packages()) {
      if (!existsSync(join(dir, "src"))) {
        continue;
      }

      for (const file of sources(join(dir, "src")).filter((path) => !path.endsWith(".gen.ts"))) {
        const path = file
          .slice(ROOT.length + 1)
          .split(sep)
          .join("/");

        for (const constant of namedConstantsIn(path, readFileSync(file, "utf8"))) {
          constants.push({ ...constant, file: path });
        }
      }
    }

    const copies = copiesUnderOneName(constants);

    // Printed before the assertions, so the reach of the walk is seen on a red run as well.
    console.log(`one-declaration (one name): ${constants.length} checked, 0 exempt`);

    // The walk's control: a reader that matched nothing would report a clean tree.
    expect(constants.length).toBeGreaterThan(500);

    expect(
      [...copies].flatMap(([name, values]) =>
        values.map((value) => `${name} = ${copySpelled(value)}`),
      ),
      "these constants are declared in two modules under one name and one value. Export the one " +
        "declaration and import it, or give each a name that says which fact it is",
    ).toEqual([]);
  },
  TREE_WALK_TIMEOUT_MS,
);

/**
 * The accent's default, and every place that states it again.
 *
 * `--mtya-accent` is the one colour a host changes to make the elements its own, and its default
 * is stated where no import reaches: a stylesheet cannot read a constant, so every element root
 * declares the default for itself, the studio's root does, the theme's token table does, and the
 * map's marker falls back to it where a marker names no colour. The editor paints with the same
 * default wherever it is mounted under no root that declares the token, and reads it from
 * `DEFAULT_ACCENT`, which is its home here.
 *
 * Those statements cannot become one declaration, so they are held equal instead. A root that
 * moved its default alone would draw one element in another blue than the map beside it, and
 * nothing would fail: each of the values is a valid colour.
 *
 * A stylesheet states the default as a `--mtya-accent` declaration or as the fallback of a
 * `var(--mtya-accent, ...)`. A module states it as the value of a `"--mtya-accent"` property, or
 * as the colour the map's marker takes when it is given none. Every other use of the same blue (a
 * zone's information tone, a directions line) is another decision that agrees with it today, and
 * is not read.
 */
const ACCENT_HOME = "packages/elements/src/editing/rules/accent.ts";

/** The custom property the accent is set through, and the one a marker's colour is. */
const ACCENT_PROPERTY = "--mtya-accent";
const MARKER_PROPERTY = "--mountaya-marker-color";

/** The accent's default as its home declares it, or null where the home declares none. */
const accentDefaultIn = (text) =>
  /^(?:export )?const DEFAULT_ACCENT = "([^"]+)";$/m.exec(withoutComments(text))?.[1] ?? null;

/**
 * The statements of the accent's default one file makes, each as `{ line, value, what }`.
 *
 * A stylesheet is read by pattern, comments taken out. A module is read through the parser, so a
 * comment or a message naming the token states nothing.
 */
const accentStatementsIn = (path, text) => {
  const lineAt = (offset) => text.slice(0, offset).split("\n").length;

  if (path.endsWith(".css")) {
    // Comments are blanked in place, so an offset still falls on the line it falls on in the file.
    const body = text.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, " "));

    return [
      ...[...body.matchAll(/--mtya-accent\s*:\s*([^;}]+)/g)].map((match) => ({
        line: lineAt(match.index),
        value: match[1].trim(),
        what: "the declared default",
      })),
      ...[...body.matchAll(/var\(\s*--mtya-accent\s*,\s*([^)]+)\)/g)].map((match) => ({
        line: lineAt(match.index),
        value: match[1].trim(),
        what: "a var() fallback",
      })),
    ];
  }

  const source = parseModule(path, text);
  const found = [];
  const record = (node, what) => {
    found.push({
      line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
      value: node.text,
      what,
    });
  };

  const visit = (node) => {
    if (
      ts.isPropertyAssignment(node) &&
      ts.isStringLiteral(node.name) &&
      node.name.text === ACCENT_PROPERTY &&
      ts.isStringLiteral(node.initializer)
    ) {
      record(node.initializer, "the token's default");
    }

    // `setProperty("--mountaya-marker-color", marker.color ?? "<default>")`.
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "setProperty" &&
      node.arguments.length === 2 &&
      ts.isStringLiteral(node.arguments[0]) &&
      node.arguments[0].text === MARKER_PROPERTY &&
      ts.isBinaryExpression(node.arguments[1]) &&
      node.arguments[1].operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken &&
      ts.isStringLiteral(node.arguments[1].right)
    ) {
      record(node.arguments[1].right, "the marker's fallback");
    }

    ts.forEachChild(node, visit);
  };

  visit(source);

  return found;
};

test("the accent reader finds each way a file states the default, and nothing that only names it", () => {
  const read = (path, text) =>
    accentStatementsIn(path, text).map(({ line, value, what }) => `${line} ${value} ${what}`);

  expect(
    read(
      "packages/probe/src/styles.css",
      ".mtya-probe {\n  --mtya-accent: #1c7ed6;\n  color: var(--mtya-accent, #228BE6);\n}\n" +
        "/* --mtya-accent: #000000; */\n.other { --mtya-accent:#1C7ED6 }\n",
    ),
  ).toEqual([
    "2 #1c7ed6 the declared default",
    "6 #1C7ED6 the declared default",
    "3 #228BE6 a var() fallback",
  ]);

  expect(
    read(
      "packages/probe/src/rules/tokens.ts",
      'export const tokens = {\n  "--mtya-accent": "#1c7ed6",\n  "--mtya-dimmed": "#868e96",\n};\n' +
        "export const paint = (element: HTMLElement, marker: { color?: string }): void => {\n" +
        '  element.style.setProperty("--mountaya-marker-color", marker.color ?? "#1c7ed6");\n};\n',
    ),
  ).toEqual(["2 #1c7ed6 the token's default", "6 #1c7ed6 the marker's fallback"]);

  // What states no default: a comment, a message, another property, a marker colour given whole,
  // and the same blue under another name.
  expect(
    read(
      "packages/probe/src/rules/other.ts",
      '// "--mtya-accent": "#000000"\nexport const note = "set --mtya-accent to change it";\n' +
        'export const INFO_COLOR = "#1c7ed6";\nexport const other = { "--mtya-dimmed": "#1c7ed6" };\n' +
        "export const paint = (element: HTMLElement, color: string): void => {\n" +
        '  element.style.setProperty("--mountaya-marker-color", color);\n};\n',
    ),
  ).toEqual([]);

  expect(accentDefaultIn('// The default.\nconst DEFAULT_ACCENT = "#1c7ed6";\n')).toBe("#1c7ed6");
  expect(accentDefaultIn('// const DEFAULT_ACCENT = "#000000";\nconst other = 1;\n')).toBeNull();
  expect(accentDefaultIn('export const DEFAULT_ACCENT = "#1c7ed6";\n')).toBe("#1c7ed6");
});

test(
  "the accent's default is one value wherever a stylesheet or a module states it",
  async () => {
    const home = accentDefaultIn(readFileSync(join(ROOT, ACCENT_HOME), "utf8"));
    const statements = [];
    const stylesheets = (dir, acc = []) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          stylesheets(join(dir, entry.name), acc);
        } else if (entry.name.endsWith(".css")) {
          acc.push(join(dir, entry.name));
        }
      }

      return acc;
    };

    for (const dir of packages()) {
      if (!existsSync(join(dir, "src"))) {
        continue;
      }

      for (const file of [
        ...sources(join(dir, "src")).filter((path) => !path.endsWith(".gen.ts")),
        ...stylesheets(join(dir, "src")),
      ]) {
        const path = file
          .slice(ROOT.length + 1)
          .split(sep)
          .join("/");

        for (const statement of accentStatementsIn(path, readFileSync(file, "utf8"))) {
          statements.push({ ...statement, path });
        }
      }
    }

    console.log(`one-declaration (accent): ${statements.length} checked, 0 exempt`);

    // The controls: the home declares the default, and the walk reaches each kind of statement,
    // so a reader that stopped matching one of them reports it here and not as a clean tree.
    expect(
      home,
      `${ACCENT_HOME} declares no DEFAULT_ACCENT: point ACCENT_HOME at its module`,
    ).toMatch(/^#[0-9a-f]{6}$/i);
    for (const [what, place] of [
      ["the declared default", "packages/elements-react/src/styles.css"],
      ["the declared default", "packages/studio-react/src/styles.css"],
      // The map's marker states no fallback of its own: its pin reads the token, and the
      // token's fallback is DEFAULT_ACCENT itself (`compose/rules/markerPin.ts`).
    ]) {
      expect(
        statements.some((statement) => statement.what === what && statement.path === place),
        `${place} states ${what} nowhere the reader finds`,
      ).toBe(true);
    }

    // The token's default is the contract's, printed from its tokens table (`tokens.gen.ts`, which
    // the walk above leaves to its printer), so it is read where a consumer reads it: the published
    // `--mtya-accent`, which has to be the default the home declares.
    const { elementsTokens } =
      await import("../../../packages/elements-react/src/theme/rules/tokens.ts");
    expect(
      elementsTokens["--mtya-accent"].toLowerCase(),
      `the published --mtya-accent is not ${home}, which DEFAULT_ACCENT declares in ${ACCENT_HOME}`,
    ).toBe(home?.toLowerCase());

    expect(
      statements
        .filter(({ value }) => value.toLowerCase() !== home?.toLowerCase())
        .map(({ line, path, value, what }) => `${path}:${line} states ${what} as ${value}`),
      `the accent's default is ${home}, which DEFAULT_ACCENT declares in ${ACCENT_HOME}. A root, a ` +
        "token table or a fallback that states another value draws in another colour than the " +
        "map beside it",
    ).toEqual([]);
  },
  TREE_WALK_TIMEOUT_MS,
);

/**
 * A TYPE published from two packages, which the value rule above exempts by design.
 *
 * That exemption is right and this is its one hole. A type alias repeats across these packages
 * deliberately: `SurfaceType`, `UnitLength`, `WaypointIcon` and dozens more alias one generated
 * wire shape, declared once per package because the rendering family may not name
 * `@mountaya/client` even for a type, and those cannot drift, because `tsc` fails the moment one
 * stops matching the shape it aliases.
 *
 * An INTERFACE has no such anchor. `StudioSeams` declared twice, as the six-capability host
 * contract in `@mountaya/studio` (whose own docblock calls it "the port's checklist") and as
 * `{ bus, context }` in `@mountaya/studio-react/map`, publishes two types under one name, the
 * React one from the root barrel, and when neither is the type the `seams` prop takes, a consumer
 * reaching for the obvious name to type their override gets the other one and a type error
 * several frames from the import.
 *
 * So: an interface declared in two packages and published from both fails. An ALIAS of one does
 * not, which keeps the wire-shape repetition exactly as exempt as it was.
 */
const interfaceDeclarations = (source) =>
  [...withoutComments(source).matchAll(/^export interface (\w+)/gm)].flatMap(
    (match) => match[1] ?? [],
  );

test("no interface is declared in two packages and published from both", () => {
  const owners = new Map();

  for (const dir of packages()) {
    const published = publishedBy(dir);
    const name = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).name;

    for (const file of sources(dir)) {
      for (const declared of interfaceDeclarations(readFileSync(file, "utf8"))) {
        if (!published.has(declared)) {
          continue;
        }

        const seen = owners.get(declared) ?? [];
        if (!seen.some((entry) => entry.package === name)) {
          seen.push({ file: file.slice(ROOT.length + 1), package: name });
        }
        owners.set(declared, seen);
      }
    }
  }

  // The walk's control, in both halves, as the value rule above has.
  expect([...owners.keys()].length).toBeGreaterThan(100);

  const collisions = [...owners]
    .filter(([, seen]) => seen.length > 1)
    .map(([name, seen]) => `${name}: ${seen.map((entry) => entry.file).join(" + ")}`)
    .sort();

  expect(
    collisions,
    "Re-export the one declaration, or give the newcomer a name that says which it is, as " +
      "`StudioMapSeams` does beside `StudioSeams`.",
  ).toEqual([]);

  // The reader's control. `export type X = …` is the shape this rule deliberately does NOT
  // match, and a pattern that had quietly widened to cover it would report the wire-shape
  // aliases as collisions and get turned off.
  expect(interfaceDeclarations("export interface X {\n  a: 1;\n}\n")).toEqual(["X"]);
  expect(interfaceDeclarations("export type X = 1;\n")).toEqual([]);
  expect(interfaceDeclarations("interface X {}\n")).toEqual([]);
});
