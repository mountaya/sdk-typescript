import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import ts from "@typescript/typescript6";
import { afterAll, expect, test, vi } from "vite-plus/test";
import { parse } from "yaml";

import { geoRunners } from "./lib/conformanceGeo.mjs";
import { mapRunners } from "./lib/conformanceMap.mjs";
import { studioEngineRunners } from "./lib/conformanceStudioEngines.mjs";
import { studioMapRunners } from "./lib/conformanceStudioMap.mjs";
import { studioRuleRunners } from "./lib/conformanceStudioRules.mjs";
import { transportRunners } from "./lib/conformanceTransport.mjs";
import { publishedLookup, verifiedNames } from "./lib/publishedNames.mjs";
import { SCHEMAS_VARIABLE, schemasCheckout } from "./lib/schemasCheckout.mjs";

/**
 * Every capability the contract declares, run against this SDK's own implementation.
 *
 * `mountaya/schemas` carries a `sdk/` tree beside the bundles: `SPEC.md` states the
 * behaviour every Mountaya SDK must reproduce identically, `registry.yaml` names each
 * capability, and `fixtures/**.json` holds golden inputs and their exact outputs. This file is
 * the half of the coverage pair that cannot live in `schemas`: that repository cannot see
 * whether an entry has a test here, and this repository cannot see whether a fixture there is
 * orphaned.
 *
 * **The direction of derivation is the point.** A listing generated from this tree would make
 * TypeScript the specification: every other SDK becomes a translation of a TypeScript module
 * list rather than an implementation of a contract, which is the soft form of the dependency
 * the "no bridges" rule exists to forbid. A fixture is a JSON file. A Swift test reads it, a
 * Kotlin test reads it, and neither one knows this package exists.
 *
 * The expected values are the contract's, whoever first computed them: `sdk-typescript`
 * implements the contract and does not define it, which is what `PARITY.md` says of its column.
 * A fixture is the contract and this package is a claim about it: a disagreement is fixed here,
 * or fixed in `schemas` under a new tag, and never by editing the fixture to make the test pass.
 *
 * **A missing runner fails.** Not a skip: an entry with no runner is exactly the gap this
 * file exists to report, and a skipped test is printed beside the passing ones.
 */

/**
 * This repository's root: the nearest ancestor whose manifest declares the workspaces.
 *
 * Walked for rather than counted to, for the reason `version.test.ts` gives at length: a hop
 * count that is one segment short resolves to a file that does not exist, which is
 * indistinguishable from an absent checkout, and the gate then tolerates its own breakage.
 */
const repositoryRoot = () => {
  let directory = import.meta.dirname;

  for (;;) {
    const manifest = join(directory, "package.json");

    if (existsSync(manifest) && "workspaces" in JSON.parse(readFileSync(manifest, "utf8"))) {
      return directory;
    }

    const parent = dirname(directory);

    if (parent === directory) {
      throw new Error(
        `conformance.test.mjs found no workspace root above ${import.meta.dirname}, so it cannot locate the schemas checkout beside this repository.`,
      );
    }

    directory = parent;
  }
};

/**
 * The contract checkout the fixtures are read from: `../schemas`, or the one `MOUNTAYA_SCHEMAS_DIR`
 * names ({@link schemasCheckout}).
 */
const CHECKOUT = schemasCheckout(repositoryRoot());
const SDK = join(CHECKOUT.directory, "sdk");
const REGISTRY = join(SDK, "registry.yaml");

/**
 * The registry, or null where there is no sibling checkout.
 *
 * Absence is tolerated LOCALLY and is a failure in CI, which is the same call `version.test.ts`
 * makes about the same checkout: this repository clones on its own as a public one, and a
 * contributor fixing a hook has no reason to have the contract beside it. `npm run ci` sets `CI`
 * and checks for the checkout before it starts, so under it an absence means the conformance
 * gate is not running at all. A checkout `MOUNTAYA_SCHEMAS_DIR` names is never absent by choice,
 * so its absence fails wherever the run is.
 */
const registry = existsSync(REGISTRY) ? parse(readFileSync(REGISTRY, "utf8")) : null;

/** The numbers JSON cannot carry, by the spelling `SPEC.md` §10 gives each under `$number`. */
const NON_FINITE = {
  "-Infinity": Number.NEGATIVE_INFINITY,
  Infinity: Number.POSITIVE_INFINITY,
  NaN: Number.NaN,
};

/**
 * A fixture's text as data, with every number JSON cannot carry decoded from its spelling.
 *
 * Only an object whose one member is `$number`, holding one of the spellings {@link NON_FINITE}
 * names, is a number; `check:sdk` in `schemas` refuses any other value under the key, so
 * anything else is data.
 */
const readFixtureText = (text) =>
  JSON.parse(text, (_key, value) => {
    if (value === null || typeof value !== "object" || Array.isArray(value)) return value;

    const keys = Object.keys(value);

    return keys.length === 1 && keys[0] === "$number" && Object.hasOwn(NON_FINITE, value.$number)
      ? NON_FINITE[value.$number]
      : value;
  });

const fixture = (name) => readFixtureText(readFileSync(join(SDK, "fixtures", name), "utf8"));

/**
 * The kinds of tolerance the contract defines (`SPEC.md` §10), each as the distance between two
 * numbers and the widest distance it accepts for an expected one.
 *
 * `absolute` accepts the stated value. `relative` accepts the value times the expected magnitude,
 * so an expected zero under a relative tolerance accepts only zero: a floor of one unit under it
 * would give a figure near zero the room a figure near one has, which is a second rule no fixture
 * states and the Swift and Kotlin harnesses do not apply. `angular` measures the difference the
 * short way round a circle of 360 degrees, so an azimuth either side of north is held at all.
 */
const toleranceBounds = {
  absolute: {
    bound: (value) => value,
    distance: (actual, expected) => Math.abs(actual - expected),
  },
  angular: {
    bound: (value) => value,
    distance: (actual, expected) => {
      const around = Math.abs(actual - expected) % 360;

      return Math.min(around, 360 - around);
    },
  },
  relative: {
    bound: (value, expected) => value * Math.abs(expected),
    distance: (actual, expected) => Math.abs(actual - expected),
  },
};

/**
 * Compares one member within the tolerance where both sides are numbers, and exactly otherwise.
 *
 * A number that is not finite agrees with itself alone (NaN with NaN, an infinity with the same
 * infinity), since the distance from one is NaN, which no bound accepts.
 */
const agrees = (actual, expected, { bound, distance }) => {
  if (
    typeof expected !== "number" ||
    typeof actual !== "number" ||
    !Number.isFinite(expected) ||
    !Number.isFinite(actual)
  ) {
    expect(actual).toStrictEqual(expected);

    return;
  }

  expect(distance(actual, expected)).toBeLessThanOrEqual(bound(expected));
};

/** Walks arrays and objects, so a tolerance reaches every number a case nests. */
const agreesWithin = (actual, expected, measure) => {
  if (Array.isArray(expected)) {
    expect(Array.isArray(actual)).toBe(true);
    expect(actual.length).toBe(expected.length);
    expected.forEach((member, index) => {
      agreesWithin(actual[index], member, measure);
    });

    return;
  }

  if (expected !== null && typeof expected === "object") {
    expect(Object.keys(actual ?? {}).sort()).toStrictEqual(Object.keys(expected).sort());
    for (const [key, member] of Object.entries(expected)) {
      agreesWithin(actual[key], member, measure);
    }

    return;
  }

  agrees(actual, expected, measure);
};

/**
 * Compares a whole case within its fixture's stated tolerance, and exactly where it states none.
 *
 * A kind this harness does not know fails the case, whether or not the case holds a number:
 * read as one of those it knows, it would hold a fixture to a rule its author never wrote.
 */
const compare = (actual, expected, tolerance) => {
  if (tolerance === undefined) {
    expect(actual).toStrictEqual(expected);

    return;
  }

  if (!Object.hasOwn(toleranceBounds, tolerance.kind)) {
    throw new Error(
      `The fixture states a tolerance of kind ${JSON.stringify(tolerance.kind)}, and the contract defines ${Object.keys(
        toleranceBounds,
      )
        .map((kind) => JSON.stringify(kind))
        .join(
          ", ",
        )}. Correct the fixture's tolerance, or teach this harness the new kind once SPEC.md §10 defines it.`,
    );
  }

  const { bound, distance } = toleranceBounds[tolerance.kind];

  agreesWithin(actual, expected, {
    bound: (member) => bound(tolerance.value, member),
    distance,
  });
};

/**
 * One runner per capability id, each rebuilding the call from the fixture's own `input`.
 *
 * Rebuilding from `input` rather than closing over a value is what makes the fixture the
 * subject: a runner that ignored `input` would pass against any file at all, which is the
 * failure mode a conformance suite has and an ordinary test does not. Each layer's runners live
 * in a module of their own under `lib/` ({@link RUNNER_MODULES}), and the coverage tests below
 * read the merged object.
 */
const RUNNERS = {
  ...transportRunners,
  ...geoRunners,
  ...mapRunners,
  ...studioEngineRunners,
  ...studioRuleRunners,
  ...studioMapRunners,
};

test("a tolerance is absolute, relative or angular, and a kind this harness does not know fails", () => {
  // The comparison every case goes through, held to the contract's own definition of each
  // kind. It is driven here with numbers no fixture states, because a harness that read
  // `relative` as a floor of one unit, or an unknown kind as `absolute`, passes every case the
  // fixtures hold today and would go on passing one it should fail.
  const relative = { kind: "relative", value: 1e-9 };
  const absolute = { kind: "absolute", value: 0.5 };

  // Relative is the value times the expected magnitude: room in proportion for a large number,
  // none borrowed from a unit for a small one, and none at all for an expected zero.
  expect(() => compare(1_000_000.0005, 1_000_000, relative)).not.toThrow();
  expect(() => compare(1_000_000.002, 1_000_000, relative)).toThrow();
  expect(() => compare(0.001_000_000_1, 0.001, relative)).toThrow();
  expect(() => compare(1e-12, 0, relative)).toThrow();
  expect(() => compare(0, 0, relative)).not.toThrow();

  // Absolute is the value itself, whatever the magnitude.
  expect(() => compare(1.4, 1, absolute)).not.toThrow();
  expect(() => compare(1.6, 1, absolute)).toThrow();
  expect(() => compare({ points: [1_000_000.4] }, { points: [1_000_000] }, absolute)).not.toThrow();

  // Angular is the difference the short way round a circle of 360 degrees, so an azimuth just
  // west of north agrees with one just east of it, and one a half-turn away agrees with nothing.
  const angular = { kind: "angular", value: 0.1 };
  expect(() => compare(359.97, 0.02, angular)).not.toThrow();
  expect(() => compare(0.02, 359.97, angular)).not.toThrow();
  expect(() => compare(719.98, 0.02, angular)).not.toThrow();
  expect(() => compare(359.5, 0.02, angular)).toThrow();
  expect(() => compare(180.02, 0.02, angular)).toThrow();

  // A kind nobody defined fails the fixture, a case that compares no number included.
  expect(() => compare(1, 1, { kind: "percent", value: 1 })).toThrow(/"percent"/);
  expect(() => compare("a", "a", { kind: "percent", value: 1 })).toThrow(/"percent"/);
  expect(() => compare(1, 1, { value: 1 })).toThrow(/tolerance/);
});

test("a number JSON cannot carry is spelled as $number, and compares as itself", () => {
  // SPEC.md §10's spelling, decoded before a case runs or compares. NaN agrees with NaN and an
  // infinity with the same infinity, under a tolerance or none, and with nothing else: a
  // difference between two of them is NaN, which no bound accepts.
  const revived = readFixtureText(
    '{"a":{"$number":"NaN"},"b":[{"$number":"Infinity"},{"$number":"-Infinity"}],"c":{"$number":"x","d":1}}',
  );

  expect(Object.is(revived.a, Number.NaN)).toBe(true);
  expect(revived.b).toStrictEqual([Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]);
  // Only the one-key spelling is a number: anything else under the key is data, left as written.
  expect(revived.c).toStrictEqual({ $number: "x", d: 1 });

  const absolute = { kind: "absolute", value: 0.5 };
  expect(() => compare(Number.NaN, Number.NaN, absolute)).not.toThrow();
  expect(() => compare(Number.NaN, Number.NaN, undefined)).not.toThrow();
  expect(() => compare(Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, absolute)).not.toThrow();
  expect(() => compare(Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY, absolute)).toThrow();
  expect(() => compare(1, Number.NaN, absolute)).toThrow();
  expect(() => compare(Number.NaN, 1, absolute)).toThrow();
  expect(() => compare(1e308, Number.POSITIVE_INFINITY, { kind: "relative", value: 1 })).toThrow();
});

test("the contract is beside this repository", () => {
  // The control on every rule below: with no checkout, `capabilities` is empty and
  // `test.each` over it runs nothing at all, reporting a clean suite for a gate that did not
  // execute. Tolerated locally, refused in CI, exactly as the SCHEMA_VERSION gate is.
  if (registry === null) {
    expect(
      CHECKOUT.named,
      `${SCHEMAS_VARIABLE} names ${CHECKOUT.directory}, which holds no sdk/registry.yaml`,
    ).toBe(false);
    expect(
      process.env.CI,
      "no sibling schemas checkout: clone it beside this repository, or the conformance gate never runs",
    ).not.toBe("true");

    return;
  }

  expect(registry.version).toBe(21);
  expect(registry.capabilities.length).toBeGreaterThan(0);
});

const capabilities = registry?.capabilities ?? [];

test("every capability in the registry has a runner here", () => {
  // The half of the coverage pair `schemas` cannot write. Its own gate fails on a fixture no
  // entry names; this one fails on an entry no SDK implements, which is the direction that
  // catches a rule added to the contract and never ported.
  if (registry === null) return;

  const missing = capabilities.map(({ id }) => id).filter((id) => RUNNERS[id] === undefined);

  expect(missing, `no conformance runner for ${missing.join(", ")}`).toEqual([]);
});

test("no runner here names a capability the registry dropped", () => {
  // The other way round. A runner for an id nobody declares is dead code that reports a green
  // conformance run for a capability the contract no longer has.
  if (registry === null) return;

  const declared = new Set(capabilities.map(({ id }) => id));
  const stale = Object.keys(RUNNERS).filter((id) => !declared.has(id));

  expect(stale, `runner without a registry entry: ${stale.join(", ")}`).toEqual([]);
});

/** The modules that declare a runner, as paths from this directory. */
const RUNNER_MODULES = [
  "lib/conformanceGeo.mjs",
  "lib/conformanceMap.mjs",
  "lib/conformanceStudioEngines.mjs",
  "lib/conformanceStudioMap.mjs",
  "lib/conformanceStudioRules.mjs",
  "lib/conformanceTransport.mjs",
];

/**
 * The runners one module declares, by capability id (`runners`), and the words of a case they
 * compare and hold to no table, each as `<capability>: <member>` (`compared`).
 *
 * A runner is a function under a capability id in an object literal. Inside one, a member of the
 * case's input (`input.stream`) on either side of `===` or `!==` against a string is a word
 * read by comparison. It is held when the same runner hands that member to {@link wordOf}, or to
 * an `expect(...).toContain(...)` over the words it knows. Read through the parser, so a comment
 * is no comparison, and by syntax alone: a member read through a local name
 * (`const { kind } = input`) is out of reach, and so is a word of the fixture's own tables. The
 * case's `name` is no word of the contract's vocabulary and is left alone: a runner that picks
 * its branch by it answers a renamed case with its last branch.
 */
const comparedWordsIn = (path, text) => {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.ESNext, true, ts.ScriptKind.JS);
  const found = [];
  const runners = [];

  // Whether a function between a node and its runner binds `name` again as a parameter.
  const rebound = (node, name, runner) => {
    for (let current = node.parent; current !== runner; current = current.parent) {
      if (ts.isFunctionLike(current)) {
        const binds = (binding) =>
          ts.isIdentifier(binding)
            ? binding.text === name
            : binding.elements.some(
                (element) => !ts.isOmittedExpression(element) && binds(element.name),
              );

        if (current.parameters.some((parameter) => binds(parameter.name))) {
          return true;
        }
      }
    }

    return false;
  };

  // The member of the case an expression reads, as written, or null.
  const memberOf = (node, runner) => {
    let root = node;
    while (ts.isPropertyAccessExpression(root)) {
      root = root.expression;
    }

    if (!ts.isIdentifier(root) || rebound(root, root.text, runner)) {
      return null;
    }

    return root.text === "input" && root !== node ? node.getText() : null;
  };

  const judge = (id, runner) => {
    const compared = new Set();
    const held = new Set();

    const visit = (node) => {
      if (
        ts.isBinaryExpression(node) &&
        [
          ts.SyntaxKind.EqualsEqualsEqualsToken,
          ts.SyntaxKind.ExclamationEqualsEqualsToken,
          ts.SyntaxKind.EqualsEqualsToken,
          ts.SyntaxKind.ExclamationEqualsToken,
        ].includes(node.operatorToken.kind)
      ) {
        const [word, other] = ts.isStringLiteralLike(node.right)
          ? [node.right, node.left]
          : [node.left, node.right];
        const member = ts.isStringLiteralLike(word) ? memberOf(other, runner) : null;

        if (member !== null) {
          compared.add(member);
        }
      }

      if (ts.isCallExpression(node)) {
        const callee = node.expression;
        const checked =
          ts.isIdentifier(callee) && callee.text === "wordOf"
            ? node.arguments[1]
            : ts.isPropertyAccessExpression(callee) && callee.name.text === "toContain"
              ? node.arguments[0]
              : undefined;
        const member = checked === undefined ? null : memberOf(checked, runner);

        if (member !== null) {
          held.add(member);
        }
      }

      ts.forEachChild(node, visit);
    };

    visit(runner.body);

    for (const member of [...compared].filter((entry) => !held.has(entry)).sort()) {
      found.push(`${id}: ${member}`);
    }
  };

  const visit = (node) => {
    if (
      ts.isPropertyAssignment(node) &&
      ts.isStringLiteral(node.name) &&
      /^[a-z]+(?:\.[a-z0-9-]+)+$/.test(node.name.text) &&
      (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))
    ) {
      runners.push(node.name.text);
      judge(node.name.text, node.initializer);

      return;
    }

    ts.forEachChild(node, visit);
  };

  visit(source);

  return { compared: found, runners };
};

test("the word reader finds a member compared and held to no table, and passes one that is held", () => {
  const read = (...rows) => comparedWordsIn("probe.mjs", `${rows.join("\n")}\n`).compared;

  // The positive control: a member of the input, on either side, with either operator, in a
  // runner written as an arrow or as a function.
  expect(
    read(
      "export const runners = {",
      '  "probe.words.compared": async ({ input, name }) => {',
      '    if (input.stream === "agent") return 1;',
      '    if ("data" !== input.surface) return 2;',
      '    return input.options.kind != "number" ? 3 : 4;',
      "  },",
      '  "probe.words.function": async function ({ input }) {',
      '    return input.abort === "none";',
      "  },",
      "};",
    ),
  ).toEqual([
    "probe.words.compared: input.options.kind",
    "probe.words.compared: input.stream",
    "probe.words.compared: input.surface",
    "probe.words.function: input.abort",
  ]);

  // Held: the member goes through the table, or through a list of the words the runner knows.
  expect(
    read(
      "export const runners = {",
      '  "probe.words.table": async ({ input }) => {',
      '    const reader = wordOf(readers, input.stream, "the stream");',
      '    return input.stream === "agent" ? reader() : null;',
      "  },",
      '  "probe.words.listed": async ({ input }) => {',
      '    expect([undefined, "rejected"], "a digest").toContain(input.digest);',
      '    return input.digest === "rejected";',
      "  },",
      "};",
    ),
  ).toEqual([]);

  // And what is no word of the case: a local, the case's name, a type test, an input a callback
  // binds again, a comparison against a number, a comment, and a function that is no runner.
  expect(
    read(
      'const helper = (input) => input.stream === "agent";',
      "export const runners = {",
      '  "probe.words.none": async ({ input, name }) => {',
      '    // if (input.stream === "agent")',
      '    const outcome = input.ok ? "ended" : "open";',
      '    const kept = input.headers.filter((input) => input.name !== "Accept");',
      '    if (name === "length") return 0;',
      '    return outcome === "ended" && typeof input.value === "string" && input.count === 2 && kept;',
      "  },",
      "};",
    ),
  ).toEqual([]);
});

test("the runners read each word of a case through a table", () => {
  const read = RUNNER_MODULES.map((path) =>
    comparedWordsIn(path, readFileSync(join(import.meta.dirname, path), "utf8")),
  );
  const runners = read.flatMap((module) => module.runners);

  console.log(`conformance (words): ${runners.length} runners checked, 0 exempt`);

  // The reader's control over the real modules: the runners it read are the runners the suite
  // registers, so a runner declared in a shape or a module the reader misses fails here.
  expect(runners.sort()).toEqual(Object.keys(RUNNERS).sort());

  expect(
    read.flatMap((module) => module.compared),
    "these runners compare a word of their case, so a word they do not know runs as their last " +
      "branch. Read the member through wordOf, over a table whose keys are the words the " +
      "runner knows",
  ).toEqual([]);
});

test.each([
  ["transport.retry.interruptible", { abort: "after", delayMs: 5 }, 'the abort "after"'],
  ["geo.format.locale-services", { kind: "nmber", locale: "en-US", value: 1 }, 'the kind "nmber"'],
  ["transport.events.terminal", { frames: [], stream: "feed" }, 'the stream "feed"'],
  [
    "transport.events.open-errors",
    { code: null, status: 500, stream: "feed" },
    'the stream "feed"',
  ],
  ["transport.events.reconnect", { opens: [], random: 0, stream: "feed" }, 'the stream "feed"'],
  [
    "transport.events.reconnect",
    { opens: ["stalls"], random: 0, stream: "agent" },
    'the open "stalls"',
  ],
])("%s fails a case whose word it does not know, by name", async (id, input, named) => {
  // The planted half of the rule above: each of these words ran as its runner's last branch,
  // and answered as a real word of the contract would.
  if (registry === null) return;

  const fixtureBody = fixture(capabilities.find((entry) => entry.id === id).fixture);

  await expect(RUNNERS[id]({ fixtureBody, input, name: "a planted word" })).rejects.toThrow(named);
});

/**
 * What this run proved, keyed on capability id.
 *
 * `PARITY.md` says of itself that it is derived rather than authored, and that each SDK's suite
 * "writes a report keyed on the capability ids in `registry.yaml`". This is that report. Without
 * it the sentence describes a machine nobody built, and the table reads 🚧 for every capability
 * while a runner for each one passes, which is wrong in the one direction it is written to be
 * right in.
 *
 * Only the ids this suite RAN appear. A capability with no runner fails the coverage test above
 * and is absent here, which is the same claim the table's 🚧 makes.
 *
 * A run that skipped a case writes nothing. Under `-t` or `.only` the cases left out never
 * start, and a report from such a run would call their capabilities failed when nothing was
 * asked of them, which `generate:parity --check` in `schemas` then reads as drift.
 */
const declaredCases = new Map();
const passedCases = new Map();
let startedCases = 0;

/**
 * The files the contract's `modelDigest` is taken over, each a path from the checkout's root, in
 * the order the digest reads them (`SPEC.md` §11): the model every printer reads, and the
 * elements' words, design tokens, glyph table and the notice the glyphs carry.
 */
const MODEL_DIGEST_INPUTS = [
  "sdk/model.json",
  "sdk/elements/words.json",
  "sdk/elements/tokens.json",
  "sdk/elements/glyphs.json",
  "sdk/elements/NOTICE",
];

/**
 * modelDigestOf answers the contract's `modelDigest` of the checkout at `root`: the lowercase
 * hexadecimal SHA-256 of each input in order, written as its path, a line feed, its length in
 * bytes in decimal digits, a line feed, and then its bytes as the checkout holds them
 * (`SPEC.md` §11). The length frames each file, so no file's bytes read as the next one's
 * path.
 *
 * It is computed here from the definition, never imported from the contract's own script: the
 * report names the files this run read, and a definition a second implementation could not
 * reproduce fails here before it fails in a language with no Node to borrow from.
 */
const modelDigestOf = (root) => {
  const hash = createHash("sha256");

  for (const path of MODEL_DIGEST_INPUTS) {
    const bytes = readFileSync(join(root, ...path.split("/")));

    hash.update(`${path}\n${bytes.length}\n`, "utf8");
    hash.update(bytes);
  }

  return hash.digest("hex");
};

test("a report names the model it ran against by the contract's digest", () => {
  const root = mkdtempSync(join(tmpdir(), "conformance-model-digest-"));

  try {
    // One file holds a character of two bytes, so the length that frames it is counted in bytes
    // and not in characters, and one is empty, which is framed like any other.
    const files = {
      "sdk/elements/glyphs.json": "",
      "sdk/elements/NOTICE": "notice\n",
      "sdk/elements/tokens.json": "[]",
      "sdk/elements/words.json": '{"é":1}',
      "sdk/model.json": "{}",
    };
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }

    // The digest Python's hashlib gives the same tree, framed by the definition in the
    // contract's order rather than the order the files were written in.
    expect(modelDigestOf(root)).toBe(
      "30b23f31cc22936818f4da6951cbafdddd9dc482ebe339aa3a5c5d1050f92b0f",
    );

    // Every input is read: one changed byte in the last of them is another digest.
    writeFileSync(join(root, "sdk/elements/NOTICE"), "notice.");
    expect(modelDigestOf(root)).not.toBe(
      "30b23f31cc22936818f4da6951cbafdddd9dc482ebe339aa3a5c5d1050f92b0f",
    );
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

/** The environment variable a run is asked for its report through. */
const REPORT_VARIABLE = "CONFORMANCE_REPORT";

/** The value of {@link REPORT_VARIABLE} that asks for the report. */
const REPORT_ASKED = "write";

/**
 * The report a run leaves in the contract's checkout, or null where it leaves none.
 *
 * The report is written into another repository, so a run writes it only when it was asked to,
 * with `CONFORMANCE_REPORT=write`, which `npm run conformance` sets. A run nobody asked proves
 * what it proves and touches nothing: the root suite on every `npm test`, and a run from a
 * private copy of this tree whose source somebody changed to watch a case fail, which would
 * otherwise record a capability as failing in the contract until a clean run replaced it.
 *
 * A run that skipped a case writes nothing either, asked or not: under `-t` or `.only` the cases
 * left out never start, and their capabilities would read as failed.
 *
 * Beside the capabilities it lists the names of each capability's TypeScript column that
 * `published-names.test.mjs` holds to the entry points and finds declared ({@link verifiedNames}),
 * so the contract reads what this SDK publishes as well as what it passes, and it names the model
 * the run read by its `modelDigest` ({@link modelDigestOf}), which `check:sdk` in `schemas` holds
 * to the files there.
 *
 * `declared` and `passed` map a capability id to its case count, and `started` is the cases the
 * run started. `published` answers the names verified and `digest` the model's digest, and each
 * is called for a report alone: the first compiles every published entry point and the second
 * reads the model, which a run that writes no report has no use for.
 */
const reportOf = ({ asked, declared, digest, passed, published, started, version }) => {
  const total = [...declared.values()].reduce((sum, count) => sum + count, 0);

  if (!asked || started < total) {
    return null;
  }

  return {
    capabilities: Object.fromEntries(
      [...declared]
        .map(([id, count]) => [id, passed.get(id) === count ? "pass" : "fail"])
        .sort(([a], [b]) => a.localeCompare(b)),
    ),
    modelDigest: digest(),
    published: published(),
    registryVersion: version,
    sdk: "typescript",
  };
};

test("a run leaves its report only where it was asked for one and ran every case", () => {
  const declared = new Map([
    ["geo.units.convert", 2],
    ["geo.format.lnglat", 1],
  ]);
  const published = vi.fn(() => ({ "geo.format.lnglat": ["formatLngLat"] }));
  const digest = vi.fn(() => "0".repeat(64));
  const whole = {
    asked: true,
    declared,
    digest,
    passed: new Map([["geo.units.convert", 2]]),
    published,
    started: 3,
    version: 1,
  };

  expect(reportOf(whole)).toEqual({
    capabilities: { "geo.format.lnglat": "fail", "geo.units.convert": "pass" },
    modelDigest: "0".repeat(64),
    published: { "geo.format.lnglat": ["formatLngLat"] },
    registryVersion: 1,
    sdk: "typescript",
  });
  expect(published).toHaveBeenCalledTimes(1);
  expect(digest).toHaveBeenCalledTimes(1);

  // A whole run nobody asked a report of writes none: the root suite, and a copy of this tree
  // run against a changed source. Neither compiles the entry points for the names it would list.
  expect(reportOf({ ...whole, asked: false })).toBeNull();

  // A filtered run reports on none of the contract, asked or not.
  expect(reportOf({ ...whole, started: 2 })).toBeNull();
  expect(reportOf({ ...whole, asked: false, started: 2 })).toBeNull();
  expect(published).toHaveBeenCalledTimes(1);
  expect(digest).toHaveBeenCalledTimes(1);
});

test("a report lists each TypeScript column's names the gate verified, in the registry's order", () => {
  const contract = {
    capabilities: [
      {
        id: "map.second",
        published: {
          dart: ["MapEngine.b"],
          typescript: ["MountayaMap.b", "Undeclared", "MountayaMap.a"],
        },
      },
      { id: "geo.first", published: { dart: ["convert"], typescript: ["convert"] } },
      { id: "geo.undeclared", published: { typescript: ["Undeclared"] } },
      { id: "geo.empty", published: { typescript: [] } },
      { id: "geo.scoped", published: { typescript: "scoped" } },
      { id: "studio.rule" },
    ],
  };
  const declares = (name) => name !== "Undeclared";

  // By capability id, each list in the registry's order with the names the gate found declared,
  // and an empty one where it found none. A column that is no list adds no entry, and neither does
  // a capability with no published names.
  expect(Object.entries(verifiedNames(contract, declares))).toEqual([
    ["geo.empty", []],
    ["geo.first", ["convert"]],
    ["geo.undeclared", []],
    ["map.second", ["MountayaMap.b", "MountayaMap.a"]],
  ]);

  // A registry from before the column per SDK names no TypeScript spelling, so a run verifies none.
  expect(verifiedNames({ capabilities: [{ id: "geo.flat", published: ["A"] }] }, declares)).toEqual(
    {},
  );
});

/**
 * How long one case may run. A runner imports what it drives inside its own body, so the first
 * case of a run that reaches a package's root entry loads that entry's whole graph from source,
 * which takes seconds on a busy machine; a case itself settles in milliseconds.
 */
const CASE_TIMEOUT_MS = 30_000;

/**
 * How long writing the report may take: it compiles every published entry point from source for
 * the names it lists, which is seconds alone and tens of seconds on a loaded machine.
 */
const REPORT_TIMEOUT_MS = 180_000;

for (const entry of capabilities) {
  const body = fixture(entry.fixture);

  declaredCases.set(entry.id, body.cases.length);

  for (const kase of body.cases) {
    test(
      `${entry.id} · ${kase.name}`,
      async () => {
        startedCases += 1;

        const actual = await RUNNERS[entry.id]({
          fixtureBody: body,
          input: kase.input,
          name: kase.name,
        });

        compare(actual, kase.expect, body.tolerance);
        // Counted rather than flagged, and counted only on the far side of the assertion. A flag
        // set by the last case to run would let one passing case speak for a capability whose
        // earlier case threw; the count can only reach the total if every case did.
        passedCases.set(entry.id, (passedCases.get(entry.id) ?? 0) + 1);
      },
      CASE_TIMEOUT_MS,
    );
  }
}

afterAll(() => {
  // No checkout, nothing to write into. Local absence is tolerated for the reason the first
  // test states, and a report written into a directory that is not the contract's is worse
  // than none.
  if (registry === null) return;

  const declared = [...declaredCases.values()].reduce((total, count) => total + count, 0);

  // The line every gate prints, so a run is quoted rather than counted by hand from the registry
  // and the fixtures. `checked` is the cases this run started, which under a filter is fewer
  // than the cases the fixtures declare. Nothing is exempt: an entry with no runner fails, and
  // this SDK scopes no capability.
  const layers = new Map();
  for (const { layer } of capabilities) {
    layers.set(layer, (layers.get(layer) ?? 0) + 1);
  }
  console.log(
    `conformance: ${startedCases} checked, 0 exempt (${declared} cases over ${capabilities.length} capabilities: ${[
      ...layers,
    ]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([layer, count]) => `${count} ${layer}`)
      .join(", ")})`,
  );

  const report = reportOf({
    asked: process.env[REPORT_VARIABLE] === REPORT_ASKED,
    declared: declaredCases,
    digest: () => modelDigestOf(CHECKOUT.directory),
    passed: passedCases,
    published: () => verifiedNames(registry, publishedLookup(repositoryRoot()).declares),
    started: startedCases,
    version: registry.version,
  });

  if (report === null) return;

  const reports = join(SDK, "reports");

  mkdirSync(reports, { recursive: true });
  writeFileSync(join(reports, "typescript.json"), `${JSON.stringify(report, null, 2)}\n`);
}, REPORT_TIMEOUT_MS);
