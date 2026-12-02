import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, sep } from "node:path";

import ts from "@typescript/typescript6";
import { expect, test } from "vite-plus/test";

import {
  factorsOf,
  isOutermostStep,
  isProductStep,
  judgeWriters,
  parseModule,
  unwrapped,
  writtenAt,
} from "./writers.mjs";

/**
 * One home for every unit conversion, and the gate that keeps it the only one.
 *
 * `@mountaya/elements/units` states every factor between two units of one quantity (a foot in
 * meters, an hour in seconds, a degree in radians, a byte in bits, a ratio in percent) and every
 * formula that converts through one (a rate into a pace, Celsius into Fahrenheit, a rise over a
 * run into degrees), and every package that converts a measurement reads them from there. The
 * transport converts none: its arithmetic scales protocol time, such as an HTTP date into epoch
 * milliseconds, which is not a measurement. A conversion written anywhere else is a second
 * decision wearing the first one's number, and each kind of copy costs something a reader can see:
 *
 *  - A copy carries its own rounding. A foot of `1 / 3.28084` meters beside a mile of 1,609.344
 *    meters makes a mile 5,280.00017 feet and turns 5,280 feet back into 1,609.3439 meters, where
 *    the defining values (a foot is 0.3048 m, an inch 2.54 cm) make both exact. A port that copies
 *    the figure copies the error.
 *  - A copy carries its own guard. km/h and m/s, written out at each site that needs them, answer
 *    a speed of zero or a missing duration each their own way (null at one, a fallback to meters
 *    over seconds at another, nothing at a third), so one speed reads differently on two surfaces.
 *    The home converts as IEEE arithmetic does, and deciding that a value is absent stays with the
 *    display that shows it.
 *  - A copy under the home's own name is invisible to `one-declaration.test.mjs`, whose
 *    near-identical-name rule compares two DIFFERENT names that share a stem. A private
 *    `SECONDS_PER_MINUTE = 60` beside the published one, or a private milliseconds factor under
 *    the name a published one carries, is one name twice, which that rule skips by construction.
 *
 * The readers each go through the TypeScript parser, so a comment or a string never matches:
 *
 *  1. {@link factorLiteralsIn}: a numeric literal whose value is a unit factor in one of the
 *     spellings a copy takes, compared by value, so `3_600` and `3600` read alike.
 *  2. {@link formulasIn}: degrees and radians in either direction however the chain is grouped,
 *     with the turn written as `180`, `360` or the home's `DEGREES_PER_TURN`; km/h and m/s as a
 *     thousand on one side of the line and 3,600 on the other, written as literals or as the
 *     home's names; the Fahrenheit ratio beside an added or subtracted 32; any call of
 *     `Math.atan` or `Math.tan`, which in this tree is always a slope between a ratio and an
 *     angle; and, through {@link scaleConversions}, a hundred that multiplies or divides a value
 *     (a ratio stated in percent, or back), eight beside a quantity named in bits or bytes (a
 *     byte's bits), and a million that multiplies or divides a value (the mega prefix a megabit
 *     carries). A home's name reads as itself off a namespace and under whatever name an import
 *     gives it.
 *  3. {@link unitDeclarationsIn}: a CONSTANT_CASE name made only of units of one quantity and the
 *     words that join them, such as `SECONDS_PER_MINUTE`, an `HOUR_MS`, a `FULL_TURN_DEGREES` or a
 *     `BITS_PER_BYTE`; `TO_` before one unit, such as a `TO_DEG`; and a camelCase converter, such
 *     as a `toRadians`, a `toMinutes` or a `toPercent`.
 *
 * What is not read, and why:
 *
 *  - A bare `1000`, `60`, `24`, `100` or `360` that multiplies nothing. The literal says nothing
 *    about its meaning; the operand does. A thousand is also a debounce, a frame budget, a pixel
 *    count and a retry cap in this tree, so a literal rule would fail most of it and teach people
 *    to exempt. A hundred and a million are read only as a factor, where the fields they could
 *    otherwise be (a width, a cap, a range) do not reach.
 *  - A value scaled up, rounded and scaled back down by the same factor, such as
 *    `Math.round(x * 100) / 100`. It rounds to a decimal place and converts nothing.
 *  - An eight beside a name that says nothing about data. `8 * scale` is an inset in pixels, and
 *    eight is a byte's bits only where the operand says it holds some.
 *  - A binary prefix, such as `64 * 1024`. It is a buffer cap somebody chose in kibibytes, as
 *    `60_000` is a minute somebody chose. The home states a kibibyte and a mebibyte for a ceiling
 *    the contract states in one, and these caps sit in the transport, which imports no measurement
 *    conversion.
 *  - An integer factor that is also data: `1609` is an elevation in `examples/elements-video`, and
 *    `1440` is "1440p".
 *  - `60_000`. Most of its writers mean a minute somebody chose (a refresh margin, a cache age, a
 *    retry cap), which is free to become ninety seconds without the others moving.
 *  - `Math.atan2`. Bearings, headings, aspects and great-circle maths call it for the angle between
 *    two vectors; a slope written through it still multiplies by 180 over pi, which
 *    {@link formulasIn} reads.
 *  - A name that joins two quantities. `METERS_PER_DEGREE_WEB_MERCATOR` and
 *    `METERS_PER_DEGREE_MEAN_SPHERE` are model constants of one sphere each,
 *    `MARQUEE_SPEED_PX_PER_SEC` is a tuning speed, and the local `toMeters` helpers project a
 *    coordinate.
 *
 * A bare thousand between kilometers and meters falls through the readers, and a review is what
 * finds it. A hundredth that is not a proportion, such as the pace clock's `mm.ss` number, is read
 * and then named in {@link EXCUSED_READINGS} with the reason the home does not make it. The rule
 * holds no list of modules waiting for the home, so a conversion written outside it fails.
 *
 * Read in each package's tree outside `node_modules` and `dist` (its `src`, test helpers, scripts
 * and bench), in `examples/<name>/src`, and in `tests/browser/fixtures`, the in-page code the
 * browser suites load, which uses the packages as an application does. The rest of `tests/` is
 * suites and the harness they run on (which Playwright projects run, the Vite shape a page is
 * served with, the scripted origin the transport's consumer suites answer from), and none of it
 * is read. A suite anywhere (`*.test.*`, `*.spec.*`) pins an expected number on purpose, a
 * `*.gen.ts` module is the contract's to write, and a `.d.ts` file declares no value.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");

/**
 * The one module that writes a unit conversion. `@mountaya/elements/units` publishes what it
 * declares and the root of `@mountaya/elements` mirrors it; a module inside `@mountaya/elements`
 * imports it by path.
 */
const UNITS_HOME = "packages/elements/src/units/rules/conversions.ts";

/**
 * How long the walk over the tree may take.
 *
 * It parses every module in scope with the TypeScript parser and runs each reader over it, which
 * takes a couple of seconds alone, and `mountaya/platform`'s `make test` runs these suites
 * concurrently with its own. The ceiling catches a walk that never terminates, not one running
 * slowly under load.
 */
const UNITS_SCAN_TIMEOUT_MS = 60_000;

/** Every package directory. */
const packages = () =>
  readdirSync(join(ROOT, "packages"))
    .map((name) => join(ROOT, "packages", name))
    .filter((dir) => statSync(dir).isDirectory());

/**
 * Every hand-written TypeScript module under a directory, which may not exist: no suite, no
 * declaration file and nothing generated, and nothing under `node_modules` or `dist`.
 */
const sources = (dir, acc = []) => {
  if (!existsSync(dir)) {
    return acc;
  }

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist") {
      continue;
    }

    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      sources(full, acc);
    } else if (
      /\.tsx?$/.test(entry.name) &&
      !/\.d\.ts$|\.(?:spec|test)\.tsx?$|\.gen\.ts$/.test(entry.name)
    ) {
      acc.push(full);
    }
  }

  return acc;
};

/** The modules the gate reads: every package's tree, each example's source, and the fixtures. */
const scope = () => [
  ...packages().flatMap((dir) => sources(dir)),
  ...readdirSync(join(ROOT, "examples")).flatMap((name) =>
    sources(join(ROOT, "examples", name, "src")),
  ),
  ...sources(join(ROOT, "tests", "browser", "fixtures")),
];

/** A module's path from the repository root, with forward slashes on every platform. */
const relative = (file) =>
  file
    .slice(ROOT.length + 1)
    .split(sep)
    .join("/");

/** literalValue reads a numeric literal's value, however its digits are grouped, and nothing else. */
const literalValue = (node) =>
  ts.isNumericLiteral(node) ? Number(node.text.replaceAll("_", "")) : undefined;

/**
 * The unit factors a copy writes as a literal, by value, each with what it is.
 *
 * Every factor in the spellings a copy takes: the exact value, and the roundings people reach for
 * (`3.28084`, `0.621371`, `57.2958`). Fractional values only, apart from the time factors: an
 * integer such as `1609` or `5280` is as often data as a factor, while `3_600` and its multiples
 * are the seconds and milliseconds of an hour, a day and a week wherever they are written.
 */
const FACTOR_LITERALS = new Map([
  [0.3048, "meters per foot"],
  [3.28084, "feet per meter"],
  [3.2808, "feet per meter"],
  [3.281, "feet per meter"],
  [1609.344, "meters per mile"],
  [1609.34, "meters per mile"],
  [1609.3, "meters per mile"],
  [1.609344, "kilometers per mile"],
  [1.60934, "kilometers per mile"],
  [0.621371, "miles per kilometer"],
  [0.62137, "miles per kilometer"],
  [0.6214, "miles per kilometer"],
  [0.000621371, "miles per meter"],
  [2.54, "centimeters per inch"],
  [0.393701, "inches per centimeter"],
  [0.3937, "inches per centimeter"],
  [25.4, "millimeters per inch"],
  [0.0254, "meters per inch"],
  [0.0393701, "inches per millimeter"],
  [39.3701, "inches per meter"],
  [0.9144, "meters per yard"],
  [1.09361, "yards per meter"],
  [3.6, "km/h per m/s"],
  [0.277778, "m/s per km/h"],
  [2.23694, "mph per m/s"],
  [0.44704, "m/s per mph"],
  [1.852, "kilometers per nautical mile"],
  [0.514444, "m/s per knot"],
  [1.94384, "knots per m/s"],
  [273.15, "the Kelvin offset"],
  [57.29577951308232, "degrees per radian"],
  [57.2958, "degrees per radian"],
  [57.29578, "degrees per radian"],
  [0.017453292519943295, "radians per degree"],
  [0.0174533, "radians per degree"],
  [3_600, "seconds per hour"],
  [3_600_000, "milliseconds per hour"],
  [86_400, "seconds per day"],
  [86_400_000, "milliseconds per day"],
  [604_800, "seconds per week"],
  [604_800_000, "milliseconds per week"],
]);

/** The unit factors one module writes as a literal, each as `<line>: <literal> (<what>)`. */
const factorLiteralsIn = (path, text) => {
  const source = parseModule(path, text);
  const found = [];

  const visit = (node) => {
    const what = FACTOR_LITERALS.get(literalValue(node));
    if (what !== undefined) {
      found.push(`${writtenAt(source, node)} (${what})`);
    }

    ts.forEachChild(node, visit);
  };

  visit(source);

  return found;
};

/** Whether a factor is `Math.PI`. */
const isPi = (node) =>
  ts.isPropertyAccessExpression(node) &&
  ts.isIdentifier(node.expression) &&
  node.expression.text === "Math" &&
  node.name.text === "PI";

/**
 * The names a module imports under a name of its own, each keyed by that local name and valued by
 * the name it is declared under: `import { DEGREES_PER_TURN as TURN }` keys `TURN`.
 */
const renamedImportsIn = (source) =>
  new Map(
    source.statements.flatMap((statement) => {
      const bindings = ts.isImportDeclaration(statement)
        ? statement.importClause?.namedBindings
        : undefined;

      return bindings !== undefined && ts.isNamedImports(bindings)
        ? bindings.elements
            .filter((element) => element.propertyName !== undefined)
            .map((element) => [element.name.text, element.propertyName.text])
        : [];
    }),
  );

/**
 * Whether a factor is named `name`: bare, read off a namespace (`units.SECONDS_PER_HOUR`), or
 * under the name its import gives it (`import { SECONDS_PER_HOUR as HOUR }`).
 */
const isNamed = (node, name) =>
  (ts.isIdentifier(node) &&
    (node.text === name || renamedImportsIn(node.getSourceFile()).get(node.text) === name)) ||
  (ts.isPropertyAccessExpression(node) && node.name.text === name);

/**
 * Whether a factor is the degrees in a half turn or a whole one: `180` or `360` as a literal, or
 * the `DEGREES_PER_TURN` that `@mountaya/elements/units` publishes.
 */
const isTurnDegrees = (node) =>
  literalValue(node) === 180 || literalValue(node) === 360 || isNamed(node, "DEGREES_PER_TURN");

/** Whether a factor is the meters in a kilometer. */
const isKilometerFactor = (node) =>
  literalValue(node) === 1_000 || isNamed(node, "METERS_PER_KILOMETER");

/** Whether a factor is the seconds in an hour. */
const isHourFactor = (node) => literalValue(node) === 3_600 || isNamed(node, "SECONDS_PER_HOUR");

/** Whether a chain holds a factor passing `test`, above the line or below it. */
const holds = (factors, test, below) =>
  factors.some((factor) => factor.below === below && test(factor.node));

/** Whether a factor is the literal `value`. */
const isLiteral = (value) => (node) => literalValue(node) === value;

/**
 * The conversions one chain of multiplications and divisions writes: pi over a half or whole
 * turn's degrees, its inverse, and a kilometer's meters on one side of the line with an hour's
 * seconds on the other.
 */
const chainConversions = (factors) => [
  ...(holds(factors, isPi, false) && holds(factors, isTurnDegrees, true)
    ? ["degrees to radians"]
    : []),
  ...(holds(factors, isTurnDegrees, false) && holds(factors, isPi, true)
    ? ["radians to degrees"]
    : []),
  ...((holds(factors, isKilometerFactor, false) && holds(factors, isHourFactor, true)) ||
  (holds(factors, isKilometerFactor, true) && holds(factors, isHourFactor, false))
    ? ["km/h and m/s"]
    : []),
];

/** Whether a node is an addition or a subtraction. */
const isSumStep = (node) =>
  ts.isBinaryExpression(node) &&
  (node.operatorToken.kind === ts.SyntaxKind.PlusToken ||
    node.operatorToken.kind === ts.SyntaxKind.MinusToken);

/** The terms of a chain of additions and subtractions, parentheses aside. */
const termsOf = (node, found = []) => {
  const bare = unwrapped(node);

  if (isSumStep(bare)) {
    termsOf(bare.left, found);
    termsOf(bare.right, found);
  } else {
    found.push(bare);
  }

  return found;
};

/** Whether a sum starts its chain: its parent, parentheses aside, is not a sum. */
const isOutermostSum = (node) => {
  let parent = node.parent;
  while (parent !== undefined && ts.isParenthesizedExpression(parent)) {
    parent = parent.parent;
  }

  return !(parent !== undefined && isSumStep(parent));
};

/**
 * The outermost chain of multiplications and divisions a node is a factor of, or `undefined`
 * when it is a factor of none: `((f - 32) * 5) / 9` for the `f - 32` inside it.
 */
const chainAround = (node) => {
  let current = node;
  while (
    current.parent !== undefined &&
    (ts.isParenthesizedExpression(current.parent) || isProductStep(current.parent))
  ) {
    current = current.parent;
  }

  const bare = unwrapped(current);

  return isProductStep(bare) ? bare : undefined;
};

/** Whether a chain holds the Fahrenheit ratio: nine over five, five over nine, or 1.8. */
const holdsFahrenheitRatio = (factors) =>
  factors.some(({ node }) => literalValue(node) === 1.8) ||
  (holds(factors, isLiteral(9), false) && holds(factors, isLiteral(5), true)) ||
  (holds(factors, isLiteral(5), false) && holds(factors, isLiteral(9), true));

/** Whether a node calls `Math.atan` or `Math.tan`. */
const isTangentCall = (node) =>
  ts.isCallExpression(node) &&
  ts.isPropertyAccessExpression(node.expression) &&
  ts.isIdentifier(node.expression.expression) &&
  node.expression.expression.text === "Math" &&
  (node.expression.name.text === "atan" || node.expression.name.text === "tan");

/** Whether a node calls one of `Math`'s rounding functions. */
const isRoundingCall = (node) =>
  ts.isCallExpression(node) &&
  ts.isPropertyAccessExpression(node.expression) &&
  ts.isIdentifier(node.expression.expression) &&
  node.expression.expression.text === "Math" &&
  ["ceil", "floor", "round", "trunc"].includes(node.expression.name.text);

/** Whether a node rounds a chain that holds the literal `value` above the line. */
const roundsScaledUp = (node, value) =>
  isRoundingCall(node) &&
  node.arguments.length === 1 &&
  isProductStep(unwrapped(node.arguments[0])) &&
  holds(factorsOf(node.arguments[0]), isLiteral(value), false);

/** Whether a chain divides by `value` a rounding of a chain that multiplies by it. */
const isRoundedDown = (chain, value) => {
  const factors = factorsOf(chain);

  return (
    holds(factors, isLiteral(value), true) &&
    factors.some(({ below, node }) => !below && roundsScaledUp(node, value))
  );
};

/**
 * Whether a chain is half of a rounding to a decimal place: `Math.round(x * 100) / 100` scales a
 * value up by a factor, rounds it and scales it back down by the same factor, so both the outer
 * chain and the `x * 100` inside the rounding convert nothing.
 */
const isRoundTrip = (chain, value) => {
  if (isRoundedDown(chain, value)) {
    return true;
  }

  let call = chain.parent;
  while (call !== undefined && ts.isParenthesizedExpression(call)) {
    call = call.parent;
  }

  if (call === undefined || !roundsScaledUp(call, value)) {
    return false;
  }

  const around = chainAround(call);

  return around !== undefined && isRoundedDown(around, value);
};

/**
 * The words a name spells an amount of data or a data rate with, lowercased: the units, their
 * rates and the abbreviations a name takes, such as the bitrate and the megabits per second of a
 * `bitrateMbps`.
 */
const DATA_WORDS = new Set([
  "bit",
  "bitrate",
  "bitrates",
  "bits",
  "bps",
  "byte",
  "bytes",
  "gb",
  "gbps",
  "gigabit",
  "gigabits",
  "gigabyte",
  "gigabytes",
  "kb",
  "kbps",
  "kilobit",
  "kilobits",
  "kilobyte",
  "kilobytes",
  "mb",
  "mbps",
  "megabit",
  "megabits",
  "megabyte",
  "megabytes",
]);

/**
 * The words of a name, lowercased, split at each camelCase hump and underscore: `bitrateMbps` is
 * the words bitrate and mbps.
 */
const wordsOf = (name) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[\s_]+/)
    .filter((word) => word.length > 0)
    .map((word) => word.toLowerCase());

/** Whether a factor is a value named in bits or bytes, read bare or off an object. */
const isNamedData = (node) => {
  const name = ts.isIdentifier(node)
    ? node.text
    : ts.isPropertyAccessExpression(node)
      ? node.name.text
      : undefined;

  return name !== undefined && wordsOf(name).some((word) => DATA_WORDS.has(word));
};

/**
 * The conversions one chain writes by scaling a value by a factor that means one only beside a
 * value: a hundred between a ratio and its percent, eight between an amount named in bits or bytes
 * and the other, and a million, the mega prefix a megabit or a megabyte carries. A rounding to a
 * decimal place is none of them; see {@link isRoundTrip}.
 */
const scaleConversions = (chain) => {
  const factors = factorsOf(chain);
  const scales = (value) =>
    factors.some(({ node }) => literalValue(node) === value) && !isRoundTrip(chain, value);

  return [
    ...(scales(100) ? ["a ratio and a percent"] : []),
    ...(scales(8) && factors.some(({ node }) => isNamedData(node)) ? ["bits and bytes"] : []),
    ...(scales(1_000_000) ? ["a mega prefix"] : []),
  ];
};

/**
 * The unit conversions one module writes as a formula, each as `<line>: <expression> (<what>)`.
 *
 * A chain is read from its outermost step only, so `(a * Math.PI) / 180` is one conversion rather
 * than a conversion and the product inside it. The Fahrenheit pair is read from the outermost sum
 * that adds or subtracts 32: its ratio sits either in one of the sum's terms (`c * 9 / 5 + 32`) or
 * in the chain the sum is a factor of (`((f - 32) * 5) / 9`), and the reading names whichever
 * expression holds both.
 */
const formulasIn = (path, text) => {
  const source = parseModule(path, text);
  const found = [];

  const visit = (node) => {
    if (isOutermostStep(node)) {
      for (const what of [...chainConversions(factorsOf(node)), ...scaleConversions(node)]) {
        found.push(`${writtenAt(source, node)} (${what})`);
      }
    }

    if (isSumStep(node) && isOutermostSum(node)) {
      const terms = termsOf(node);

      if (terms.some(isLiteral(32))) {
        const chain = chainAround(node);

        if (chain !== undefined && holdsFahrenheitRatio(factorsOf(chain))) {
          found.push(`${writtenAt(source, chain)} (Celsius and Fahrenheit)`);
        } else if (
          terms.some((term) => isProductStep(term) && holdsFahrenheitRatio(factorsOf(term)))
        ) {
          found.push(`${writtenAt(source, node)} (Celsius and Fahrenheit)`);
        }
      }
    }

    if (isTangentCall(node)) {
      found.push(`${writtenAt(source, node)} (a slope between a ratio and an angle)`);
    }

    ts.forEachChild(node, visit);
  };

  visit(source);

  return found;
};

/**
 * The words a CONSTANT_CASE name spells a unit with, by the quantity each measures.
 *
 * `MIN` is left out on purpose: in a name it is a minimum as often as a minute, and a
 * `MIN_SECONDS` is a threshold somebody chose. `IN` joins two units, as in an `INCHES_IN_FOOT`,
 * rather than naming an inch.
 */
const UNIT_WORDS = {
  angle: ["DEG", "DEGREE", "DEGREES", "RAD", "RADIAN", "RADIANS", "TURN", "TURNS"],
  data: [
    "BIT",
    "BITS",
    "BPS",
    "BYTE",
    "BYTES",
    "GB",
    "GBPS",
    "GIGABIT",
    "GIGABITS",
    "GIGABYTE",
    "GIGABYTES",
    "KB",
    "KBPS",
    "KILOBIT",
    "KILOBITS",
    "KILOBYTE",
    "KILOBYTES",
    "MB",
    "MBPS",
    "MEGABIT",
    "MEGABITS",
    "MEGABYTE",
    "MEGABYTES",
  ],
  length: [
    "CENTIMETER",
    "CENTIMETERS",
    "CM",
    "FEET",
    "FOOT",
    "FT",
    "INCH",
    "INCHES",
    "KILOMETER",
    "KILOMETERS",
    "KM",
    "M",
    "METER",
    "METERS",
    "MI",
    "MILE",
    "MILES",
    "MILLIMETER",
    "MILLIMETERS",
    "MM",
    "YARD",
    "YARDS",
    "YD",
  ],
  speed: ["KMH", "KNOT", "KNOTS", "KPH", "MPH", "MPS"],
  temperature: ["CELSIUS", "FAHRENHEIT", "KELVIN"],
  time: [
    "DAY",
    "DAYS",
    "H",
    "HOUR",
    "HOURS",
    "HR",
    "HRS",
    "MILLISECOND",
    "MILLISECONDS",
    "MINUTE",
    "MINUTES",
    "MS",
    "S",
    "SEC",
    "SECOND",
    "SECONDS",
    "SECS",
    "WEEK",
    "WEEKS",
  ],
};

/** Each unit word with its quantity. */
const QUANTITY_OF = new Map(
  Object.entries(UNIT_WORDS).flatMap(([quantity, words]) => words.map((word) => [word, quantity])),
);

/** The words a factor's name joins its units with. */
const JOINERS = new Set(["FULL", "IN", "OFFSET", "PER", "RATIO", "TO"]);

/** The camelCase names a local converter takes. */
const CONVERTERS = new Set([
  "toBits",
  "toBytes",
  "toDeg",
  "toDegrees",
  "toHours",
  "toKilobytes",
  "toMegabits",
  "toMegabytes",
  "toMilliseconds",
  "toMinutes",
  "toPercent",
  "toPercentage",
  "toRad",
  "toRadians",
  "toSeconds",
]);

/**
 * Whether a declared name is a unit factor or a converter: a CONSTANT_CASE name made only of unit
 * words and joiners, with two or more units of one quantity (`SECONDS_PER_MINUTE`, or an
 * `HOUR_MS`) or `TO_` before one (a `TO_DEG`), or one of {@link CONVERTERS}.
 */
const isUnitFactorName = (name) => {
  if (CONVERTERS.has(name)) {
    return true;
  }

  if (!/^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/.test(name)) {
    return false;
  }

  const words = name.split("_");
  if (words.some((word) => !QUANTITY_OF.has(word) && !JOINERS.has(word))) {
    return false;
  }

  const quantities = words.flatMap((word) => QUANTITY_OF.get(word) ?? []);

  return quantities.length === 1
    ? words.length === 2 && words[0] === "TO"
    : quantities.length > 1 && new Set(quantities).size === 1;
};

/**
 * The unit factors and converters one module declares, each as `<line>: <name> (<what>)`: a
 * variable, a function or a class field. An import, a re-export and a parameter declare nothing.
 */
const unitDeclarationsIn = (path, text) => {
  const source = parseModule(path, text);
  const found = [];

  const visit = (node) => {
    if (
      (ts.isVariableDeclaration(node) ||
        ts.isFunctionDeclaration(node) ||
        ts.isPropertyDeclaration(node)) &&
      node.name !== undefined &&
      ts.isIdentifier(node.name) &&
      isUnitFactorName(node.name.text)
    ) {
      const what = CONVERTERS.has(node.name.text) ? "a unit converter" : "a unit factor";
      found.push(`${writtenAt(source, node.name)} (${what})`);
    }

    ts.forEachChild(node, visit);
  };

  visit(source);

  return found;
};

/** The readers, each by the name a failure reports it under. */
const READERS = {
  declarations: unitDeclarationsIn,
  "factor literals": factorLiteralsIn,
  formulas: formulasIn,
};

/**
 * The readings the rule excuses, each keyed by its module's path and the expression a reading
 * quotes, and valued by the sentence saying why the home does not make it.
 *
 * A reading rather than a module, so the module stays read: a conversion written beside an
 * excused expression still fails by name. An entry that excuses nothing fails as stale, so an
 * expression that is rewritten or moved takes its excuse with it.
 */
const EXCUSED_READINGS = {
  "packages/client/bench/dates.bench.ts text.length / 1e6":
    "The transport's benchmark titles its payload in megabytes, one byte to a character of JSON. " +
    "@mountaya/client takes no dependency on @mountaya/elements, where the home is, and a " +
    "benchmark's title is no measurement a reader is shown.",
  "packages/client/bench/sse.bench.ts LARGE_RECORD_CHARS / 1_000_000":
    "The transport's benchmark titles its record in millions of characters, a count rather than " +
    "an amount of data, and @mountaya/client takes no dependency on @mountaya/elements.",
  "packages/elements/src/profile/rules/units.ts (totalSeconds % SECONDS_PER_MINUTE) / 100":
    "The pace clock's mm.ss number puts the seconds in the hundredths, a positional encoding a " +
    "numeric input renders as a clock: 13:20 is carried as 13.2, which is no proportion.",
  "packages/elements/src/profile/rules/units.ts (value - minutes) * 100":
    "The same mm.ss number read back: its hundredths are the seconds past the minute, not a " +
    "percent of anything.",
  "packages/studio/src/time/rules/sun.ts Math.tan(held + 0.00312536 / (held + 0.08901179))":
    "Meeus's refraction formula 16.4, which the sun library evaluates and the studio takes back " +
    "off: an angle in radians corrected by empirical constants, no conversion between units.",
  "packages/studio-react/src/primitives/components/SpeedInput.tsx PACE_STEP_SECONDS / 100":
    "The pace field steps in the mm.ss number its input carries, where five seconds sit in the " +
    "hundredths as paceMinutesToClockNumber in @mountaya/elements/profile places them.",
};

/**
 * excuse takes the readings a list names out of each module's findings, and answers the modules
 * with what is left (`writers`) and the list's entries that named no reading (`stale`), sorted.
 */
const excuse = (writers, list) => {
  const named = new Set();
  const left = new Map();

  for (const [path, found] of writers) {
    const kept = found.filter((entry) => {
      const key = `${path} ${entry.replace(/^\d+: | \([^()]*\)$/g, "")}`;
      if (key in list) {
        named.add(key);

        return false;
      }

      return true;
    });

    if (kept.length > 0) {
      left.set(path, kept);
    }
  }

  return {
    stale: Object.keys(list)
      .filter((key) => !named.has(key))
      .sort(),
    writers: left,
  };
};

test("the factor reader knows every spelling of a unit factor, and nothing else", () => {
  const read = (text) =>
    factorLiteralsIn("probe.ts", text).map((entry) => entry.replace(/^\d+: | \(.*\)$/g, ""));

  // The positive control: every factor, written as the plain literal a copy takes.
  for (const value of FACTOR_LITERALS.keys()) {
    expect(read(`export const x = ${value};\n`), String(value)).toEqual([String(value)]);
  }

  // Grouped digits, an exponent, and a factor inside an expression.
  for (const literal of ["1_609.344", "3_600", "86_400_000", "3.6e0", "2.7315e2"]) {
    expect(read(`export const x = ${literal};\n`), literal).toEqual([literal]);
  }

  expect(read("export const f = (k: number): number => k - 273.15;\n")).toEqual(["273.15"]);

  // And what is not a factor: an integer that is data, a bare thousand, a minute somebody chose, a
  // near value, a comment and a string.
  expect(
    read(
      "export const elevation = 1609;\nexport const height = 1440;\n" +
        "export const turn = 360;\nexport const maximumAge = 60_000;\n" +
        "export const second = 1000;\nexport const near = 3.61;\n" +
        '// 3.28084 feet to the meter\n/** 0.3048 */\nexport const s = "0.3048";\n',
    ),
  ).toEqual([]);
});

test("the formula reader knows each conversion however it is grouped, and nothing else", () => {
  const read = (text) => formulasIn("probe.ts", text).map((entry) => entry.replace(/^\d+: /, ""));

  // The positive control: every grouping each conversion takes today, and the ones it could.
  for (const [what, expressions] of Object.entries({
    "Celsius and Fahrenheit": [
      "(celsius * 9) / 5 + 32",
      "celsius * 9 / 5 + 32",
      "32 + celsius * 1.8",
      "((fahrenheit - 32) * 5) / 9",
      "(fahrenheit - 32) / 1.8",
      "(5 / 9) * (fahrenheit - 32)",
    ],
    "a mega prefix": ["clamped * 1_000_000", "bits / 1e6", "(rate * 1000000) / fps"],
    "a ratio and a percent": [
      "at * 100",
      "value / 100",
      "100 * fraction",
      "(row.total / maxTotal) * 100",
      "shot.at * 1_00",
    ],
    "a slope between a ratio and an angle": [
      "Math.atan(rise / run)",
      "Math.tan(degrees * DEGREES_TO_RADIANS)",
    ],
    "bits and bytes": [
      "megabits / 8",
      "(bitrateMbps * seconds) / 8",
      "sizeBytes * 8",
      "output.totalBits / 8",
      "8 * MEGABYTES",
    ],
    "degrees to radians": [
      "Math.PI / 180",
      "(latitude * Math.PI) / 180",
      "latitude * Math.PI / 180",
      "(Math.PI * latitude) / 180",
      "latitude * (Math.PI / 180)",
      "(Math.PI / 180) * latitude",
      "latitude / 180 * Math.PI",
      "(2 * latitude * Math.PI) / 1_80",
      "(2 * Math.PI) / 360",
      "(degrees * 2 * Math.PI) / DEGREES_PER_TURN",
      "latitude * (Math.PI / (units.DEGREES_PER_TURN / 2))",
    ],
    "km/h and m/s": [
      "(kmh * 1000) / 3600",
      "(mps * 3_600) / 1_000",
      "(speed * METERS_PER_KILOMETER) / SECONDS_PER_HOUR",
      "(mps * SECONDS_PER_HOUR) / METERS_PER_KILOMETER",
      "meters / METERS_PER_KILOMETER / (seconds / SECONDS_PER_HOUR)",
      "(kmh * units.METERS_PER_KILOMETER) / units.SECONDS_PER_HOUR",
    ],
    "radians to degrees": [
      "180 / Math.PI",
      "(radians * 180) / Math.PI",
      "radians * (180 / Math.PI)",
      "radians / Math.PI * 180",
      "360 / (2 * Math.PI)",
      "(Math.atan2(y, x) * 180) / Math.PI",
      "(radians * DEGREES_PER_TURN) / (2 * Math.PI)",
    ],
  })) {
    for (const expression of expressions) {
      expect(read(`export const x = ${expression};\n`), expression).toEqual([
        `${expression} (${what})`,
      ]);
    }
  }

  // A factor the home declares reads as the home's name under whatever name its import gives it.
  expect(
    read(
      'import { DEGREES_PER_TURN as TURN } from "@mountaya/elements/units";\n' +
        'import { METERS_PER_KILOMETER as KM, SECONDS_PER_HOUR as HOUR } from "./units.js";\n' +
        "export const r = (degrees * 2 * Math.PI) / TURN;\n" +
        "export const v = (kmh * KM) / HOUR;\n",
    ),
  ).toEqual([
    "(degrees * 2 * Math.PI) / TURN (degrees to radians)",
    "(kmh * KM) / HOUR (km/h and m/s)",
  ]);

  // A slope written through Math.atan and 180 over pi is two readings of one line, and both are
  // true: the tangent and the radians it answers in.
  expect(read("export const g = (Math.atan(rise / run) * 180) / Math.PI;\n")).toEqual([
    "(Math.atan(rise / run) * 180) / Math.PI (radians to degrees)",
    "Math.atan(rise / run) (a slope between a ratio and an angle)",
  ]);

  // So is a megabit rate over a byte's bits with the mega prefix beside it: bytes, and a million.
  expect(read("export const b = (bitrateMbps * 1_000_000) / 8;\n")).toEqual([
    "(bitrateMbps * 1_000_000) / 8 (bits and bytes)",
    "(bitrateMbps * 1_000_000) / 8 (a mega prefix)",
  ]);

  // A percent rounded to a whole number is still a percent: the rounding does not scale back down.
  expect(read("export const p = Math.round(shot.at * 100);\n")).toEqual([
    "shot.at * 100 (a ratio and a percent)",
  ]);

  // And what a scaling reader leaves alone: an inset in pixels, a rounding to hundredths and to
  // millionths however it rounds, a binary prefix, a sum, a remainder, a bare hundred and a bare
  // million, and eight beside names that hold no data.
  expect(
    read(
      "export const m = 8 * scale;\nexport const n = 2 * 8 * scale;\n" +
        "export const o = Math.round(value * 100) / 100;\n" +
        "export const q = Math.floor((6.8 + offset) * 1e6) / 1e6;\n" +
        "export const r = 64 * 1024;\nexport const s = bytes + 8;\n" +
        "export const t = width + 100;\nexport const u = offset % 100;\n" +
        "export const v = 1_000_000;\nexport const w = 100;\n" +
        "export const x = (seconds * 8) / frames;\n",
    ),
  ).toEqual([]);

  // And what is not a conversion: a bearing, a pi with no turn, a turn with no pi, a sum, a frame
  // budget, milliseconds with no hour, an offset with no ratio, a ratio with no offset, a fold, a
  // half turn and a fold by the home's name, a renamed import of something else, a comment and a
  // string.
  expect(
    read(
      'import { DEGREES_PER_TURN as TURN } from "@mountaya/elements/units";\n' +
        'import { columns as HOUR } from "./grid.js";\n' +
        "export const k = (bearing + DEGREES_PER_TURN / 2) % TURN;\n" +
        "export const l = (width * 1000) / HOUR;\n" +
        "export const a = Math.atan2(y, x);\nexport const b = Math.PI / 2;\n" +
        "export const c = x / 180;\nexport const d = Math.PI + 180;\n" +
        "export const e = 1000 / fps;\nexport const f = (seconds * 1000) / frames;\n" +
        "export const g = width + 32;\nexport const h = (value * 9) / 5;\n" +
        "export const i = angle % 360;\n// (latitude * Math.PI) / 180\n" +
        'export const j = "(kmh * 1000) / 3600";\n',
    ),
  ).toEqual([]);
});

test("the declaration reader knows a unit factor or a converter by its name, and nothing else", () => {
  const read = (text) =>
    unitDeclarationsIn("probe.ts", text).map((entry) => entry.replace(/^\d+: | \(.*\)$/g, ""));

  // The positive control: every form a copy of a factor's name takes, and the forms beside it.
  for (const name of [
    "BITS_PER_BYTE",
    "BYTES_PER_MB",
    "CELSIUS_TO_FAHRENHEIT_OFFSET",
    "CELSIUS_TO_FAHRENHEIT_RATIO",
    "DEGREES_PER_TURN",
    "FULL_TURN_DEGREES",
    "HOUR_MS",
    "HOURS_PER_DAY",
    "INCHES_IN_FOOT",
    "KILOMETERS_PER_METER",
    "KM_TO_M",
    "MBPS_TO_BPS",
    "MEGABITS_PER_MEGABYTE",
    "MS_PER_SECOND",
    "RAD_TO_DEG",
    "RADIANS_TO_DEGREE",
    "SECONDS_PER_MINUTE",
    "TO_DEG",
    "TO_RAD",
  ]) {
    expect(read(`const ${name} = 1;\n`), name).toEqual([name]);
  }

  for (const name of CONVERTERS) {
    expect(read(`const ${name} = (value: number): number => value;\n`), name).toEqual([name]);
  }

  // Every declaration a factor takes: exported, a function, a class field.
  expect(
    read(
      "export const MS_PER_MINUTE = 60_000;\n" +
        "export function toRadians(degrees: number): number { return degrees; }\n" +
        "class Clock { static readonly MS_PER_SECOND = 1_000; }\n",
    ),
  ).toEqual(["MS_PER_MINUTE", "toRadians", "MS_PER_SECOND"]);

  // And what is not a factor: a name joining two quantities, a tuning speed, a quota, a minimum,
  // a chosen duration, one unit alone, a cap in bytes and a bound in megabits per second that
  // somebody chose, a projection helper, an import, a re-export and a parameter.
  expect(
    read(
      'import { SECONDS_PER_HOUR } from "@mountaya/elements/units";\n' +
        'export { MS_PER_SECOND } from "./format.js";\n' +
        "const METERS_PER_DEGREE_WEB_MERCATOR = 111_319.49;\n" +
        "const METERS_PER_DEGREE_MEAN_SPHERE = 111_194.93;\n" +
        "const METERS_PER_DEGREE_LAT = 111_320;\nconst METERS_PER_PIXEL_AT_EQUATOR = 1;\n" +
        "const METERS_PER_SECOND = 1;\nconst MARQUEE_SPEED_PX_PER_SEC = 40;\n" +
        "const SURFACE_QUOTA_PER_MINUTE = 6;\nconst MIN_SECONDS = 5;\n" +
        "const DEFAULT_MAXIMUM_AGE_MS = 60_000;\nconst DEGREES = 360;\nconst FULL_TURN = 360;\n" +
        "const MAX_REFUSAL_BYTES = 65_536;\nconst BITRATE_MBPS_MAX = 45;\nconst MEGABYTES = 1;\n" +
        "const toMeters = (point: number): number => point;\n" +
        "const f = (HOURS_PER_DAY: number): number => HOURS_PER_DAY + SECONDS_PER_HOUR;\n",
    ),
  ).toEqual([]);
});

test("the units judge fails a new copy by name, excuses a listed one, and finds a stale entry", () => {
  const COPY = "packages/probe/src/rules/probe.ts";
  const LISTED = "packages/probe/src/rules/listed.ts";
  const GONE = "packages/probe/src/rules/gone.ts";
  const writers = new Map([
    [UNITS_HOME, ["77: 3_600 (seconds per hour)"]],
    [COPY, factorLiteralsIn(COPY, "export const feet = (meters: number) => meters * 3.28084;\n")],
    [LISTED, ["7: SECONDS_PER_MINUTE (a unit factor)"]],
  ]);
  const { exempt, stale, unlisted } = judgeWriters(writers, UNITS_HOME, {
    [GONE]: "A copy the tree does not hold, which the stale check reports.",
    [LISTED]: "A copy the ratchet excuses while its module keeps it.",
  });

  expect(unlisted).toEqual([`${COPY} 1: 3.28084 (feet per meter)`]);
  expect(exempt).toEqual([LISTED]);
  expect(stale).toEqual([GONE]);
});

test("an excused reading leaves its module read, and an excuse that names nothing is stale", () => {
  const CLOCK = "packages/probe/src/rules/clock.ts";
  const writers = new Map([
    [
      CLOCK,
      formulasIn(
        CLOCK,
        "export const encode = (s: number): number => (s % 60) / 100;\n" +
          "export const percent = (at: number): number => at * 100;\n",
      ),
    ],
  ]);
  const { stale, writers: left } = excuse(writers, {
    [`${CLOCK} (s % 60) / 100`]: "A positional encoding the probe excuses by its expression.",
    [`${CLOCK} gone * 100`]: "An expression the module does not hold, which is reported stale.",
  });

  // The excused hundredth is gone and the percent beside it is not: the module is still read.
  expect([...left]).toEqual([[CLOCK, ["2: at * 100 (a ratio and a percent)"]]]);
  expect(stale).toEqual([`${CLOCK} gone * 100`]);
});

test("every excuse says why in a sentence", () => {
  for (const [key, reason] of Object.entries(EXCUSED_READINGS)) {
    expect(reason.length, `${key}: the reason is too short to say why`).toBeGreaterThanOrEqual(30);
    expect(reason, `${key}: the reason is not a sentence`).toMatch(/^[A-Z@].*\.$/s);
  }
});

test("the walk reads every package's tree, the examples and the browser fixtures, and no suite", () => {
  const read = new Set(scope().map(relative));

  // A walk that stopped reaching one of its roots would report that root clean: one module from
  // each, and the home.
  for (const path of [
    UNITS_HOME,
    "packages/studio/test/itineraryTestHelpers.ts",
    "packages/client/bench/dates.bench.ts",
    "examples/studio-headless/src/App.tsx",
    "tests/browser/fixtures/testMap.ts",
  ]) {
    expect(read.has(path), `${path} is not read`).toBe(true);
  }

  // A suite pins an expected number on purpose, a generated module is the contract's, and a
  // declaration file declares no value.
  for (const path of read) {
    expect(path, "a suite, a declaration file or a generated module is read").not.toMatch(
      /\.(?:spec|test)\.tsx?$|\.d\.ts$|\.gen\.ts$/,
    );
  }
});

test(
  "a unit is converted only in the units home",
  () => {
    const files = scope();
    const writers = new Map();

    for (const file of files) {
      const text = readFileSync(file, "utf8");
      const found = Object.values(READERS).flatMap((reader) => reader(file, text));

      if (found.length > 0) {
        writers.set(relative(file), found);
      }
    }

    // An excused reading leaves its module's other readings to the judge. The rule holds no list
    // of modules waiting for the home, so a conversion outside it is a failure rather than an
    // exemption; the judge's probe above keeps the shape such a list takes if one is ever needed.
    const excused = excuse(writers, EXCUSED_READINGS);
    const { unlisted } = judgeWriters(excused.writers, UNITS_HOME, {});
    const readings = Object.keys(EXCUSED_READINGS).length;

    // Printed before the assertions, in the form every gate prints.
    console.log(
      `unit-conversions: ${files.length} checked, ${readings} exempt (EXCUSED_READINGS ${readings})`,
    );

    // The walk's control, in both halves: a walk that read nothing, and a reader that stopped
    // matching, would each report a clean tree. The home writes something every reader reads, so it
    // is the second control, reader by reader.
    expect(files.length).toBeGreaterThan(500);
    expect(
      existsSync(join(ROOT, UNITS_HOME)),
      `${UNITS_HOME} does not exist: point UNITS_HOME at the module that declares convertLength now`,
    ).toBe(true);

    const home = readFileSync(join(ROOT, UNITS_HOME), "utf8");
    for (const [name, reader] of Object.entries(READERS)) {
      expect(
        reader(UNITS_HOME, home),
        `the ${name} reader finds nothing in ${UNITS_HOME}, which writes every kind of conversion: ` +
          "the reader stopped matching",
      ).not.toEqual([]);
    }

    expect(
      unlisted,
      "these modules convert units themselves. Read the factor or the conversion from " +
        "@mountaya/elements/units, or from units/rules/conversions.ts inside @mountaya/elements; a " +
        "unit or a factor the home lacks is added there",
    ).toEqual([]);
    expect(
      excused.stale,
      "these EXCUSED_READINGS entries name an expression no module writes any more: delete them",
    ).toEqual([]);
  },
  UNITS_SCAN_TIMEOUT_MS,
);
