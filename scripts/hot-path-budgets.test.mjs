import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

import ts from "@typescript/typescript6";
import { describe, expect, it } from "vitest";

import { parseModule } from "./lib/proseSources.mjs";

/**
 * Every registered hot path keeps a test that counts what it costs.
 *
 * A hot path is work that runs per pointer frame, per camera frame or per dispatch: a store bump
 * that re-runs a pipeline, a hit-test per layer, a re-render per event. Its failure mode is the
 * one no correctness test sees. The output is right; only the count is wrong, and a count grows
 * one reasonable change at a time. So each one gets a BUDGET test beside its subject: it drives
 * the path through a realistic burst (sixty drag frames, a pan, a run of dispatches) and asserts
 * the count against a named `<NAME>_BUDGET` constant, the number a reader can argue with.
 *
 * A budget test guards only while it exists, and nothing else notices when it stops existing. A
 * refactor that renames the file, rewrites the suite or deletes a test that "only counts" removes
 * the guard with every gate still green. This gate is the registry that makes the absence loud.
 *
 * ## The convention it reads
 *
 * A budget test is a `test` or `it` whose title starts `hot-path budget <name>:`, where `<name>` is
 * the hot path's kebab-case name. Its body passes `<NAME>_BUDGET` (the name in capitals, its
 * hyphens as underscores) to a matcher on an `expect` chain, and the same file declares that
 * constant at module scope, so the number sits beside the subject it
 * budgets. The walk reads every test and spec file under `packages/<name>/src` and
 * `tests/browser/specs`, parsed with TypeScript rather than matched as text, so a title in a
 * comment or a constant named only in prose counts for nothing.
 *
 * ## The list
 *
 * `REGISTRY` names every hot path, valued by the sentence saying what its budget holds. It has no
 * exemption beside it: a hot path is registered with the change that budgets it.
 *
 * A registered hot path with no budget test fails. So does a budget test that names a hot path the
 * registry does not hold, one that asserts nothing against its constant, one whose file declares
 * no such constant, and one switched off with a modifier. The count is printed on every run.
 *
 * ## What it does not check
 *
 * - Whether a budget is tight. The number is the reviewer's to argue, and the before and after
 *   counts of the change that set it are recorded in that change's commit.
 * - Whether the burst a test drives is realistic, or whether it reaches the path at all. A test
 *   that asserts a count of zero against a path it never exercised passes here, which is why each
 *   budget test also asserts that the work it budgets still happened.
 */

const ROOT = join(import.meta.dirname, "..");

/** Every hot path by its kebab-case name, valued by the sentence saying what its budget holds. */
const REGISTRY = {
  "dirty-tick":
    "A segment drag in the studio bumps editDirtyTick once per throttled live-segment write " +
    "and once when the gesture settles, never once per pointer frame, since every bump re-runs " +
    "the elevation profile's whole pipeline.",
  "hover-hit-test":
    "A pointer moving over the editor map costs one map-level listener and one hit-test per " +
    "frame, never one per hover layer, since MapLibre hit-tests every layer-scoped listener on " +
    "every mousemove. The map facade's featurehover costs one hit-test per frame over the " +
    "itinerary's layers, never one per pointer move over every ranked layer.",
  "minute-turn":
    "Panning the studio map rewrites the zone time filter and the hillshade illumination when " +
    "their values change, never once per camera frame, since each zone filter write reloads " +
    "the zone source.",
  "dispatch-renders":
    "A studio dispatch re-renders its caller when the answer it is waiting on changes, never " +
    "twice per dispatch for an in-flight count held in React state.",
  "profile-cursor":
    "Scrubbing the elevation profile redraws the cursor and what reads it, never the curve's " +
    "path or a part the cursor does not move, since the curve is a function of the itinerary " +
    "and the window alone.",
  "zoom-threshold":
    "A panel comparing the live zoom with a threshold re-renders when the comparison flips, " +
    "never once per zoom frame and never once per settle of a camera driven frame by frame.",
  "lock-holders":
    "A store notification costs a list of lock holders one read of the collaboration slice, " +
    "never one per entity of the chain, since every notification of the store reaches every " +
    "mounted list.",
  "named-dispatch-renders":
    "A studio dispatch by name re-renders its caller when the answer it is waiting on changes, " +
    "never twice per dispatch for an in-flight count held in React state, since every row, list " +
    "and action hook of the headless entry is built on it.",
  "streaming-parse":
    "A streaming reply parses each block a blank line has closed once, from the delta that " +
    "closed it, never the whole reply per token, since a whole parse per delta is quadratic in " +
    "the reply's length.",
  "resting-hover":
    "A pointer resting on a marker that stands on its leg dispatches studio.itinerary.hover.set " +
    "once for the marker, never once per hit-test: the map's hover seam reports again on every " +
    "frame, and two subscriptions sharing the slot would each report their own feature.",
  "panel-rows":
    "A render of the POI panel or of the layers panel that changes no row re-renders no row: " +
    "each row is a memoized part handed stable handlers, since a panel renders for a zoom note, " +
    "a sibling's press and a host's own render.",
  "scrub-wrapper":
    "A scrub over the studio's elevation profile renders the header readout and the analysis " +
    "bars, never the profile's wrapper: the hovered point is held outside the wrapper's state " +
    "and read by the two surfaces that draw it, since a render of the wrapper re-runs its body " +
    "and every layout shell it mounts for each pointer position.",
  "scrub-root":
    "A scrub over the elevation profile re-renders the parts the cursor moves and never the " +
    "profile's root: the cursor is a store the dot, the readout, the stat strip and the map pin " +
    "subscribe to, since a render of the root re-runs the whole element for every pointer " +
    "position.",
  "host-rebuild":
    "A render of the host that restates equal handlers, recognizers and seams keeps its bus and " +
    "its tool context and dispatches no activation, never a rebuild per render, since each " +
    "activation refits the camera and re-renders every reader of the studio context.",
  "viewer-lazy-dialogs":
    "The viewer reaches the export dialog and the context menu through import() alone, never " +
    "through a static import, since a viewer is an iframe on another page and a visitor who " +
    "never exports pays for neither.",
  "token-identity":
    "useStudioTokens answers one object per token set, never one per call, since a memoized " +
    "element handed it as style renders with its parent otherwise.",
  "route-measure":
    "A navigation reading fix after fix along the route it follows measures the route's line " +
    "once, when the first position is read along it, never once per fix, since a measurement is " +
    "a haversine per vertex of the whole route.",
};

/** The start of a budget test's title, with the name of the hot path it budgets captured. */
const TITLE = /^hot-path budget ([a-z][a-z0-9]*(?:-[a-z0-9]+)*):/;

/** constantOf names the module-scope constant a budget test of `name` asserts against. */
const constantOf = (name) => `${name.toUpperCase().replaceAll("-", "_")}_BUDGET`;

/** A test or spec file, in the extensions the packages and the browser suite write them in. */
const TEST_FILE = /\.(?:spec|test)\.tsx?$/;

/** The modifiers that switch a test off, which leave a budget test asserting nothing. */
const SWITCHED_OFF = new Set(["fixme", "skip", "todo"]);

/**
 * The directories a budget test may live in: each package's sources, where it sits beside its
 * subject, and the browser specs, for a hot path only a real renderer runs.
 */
const SCOPES = [
  ...readdirSync(join(ROOT, "packages"))
    .map((name) => join(ROOT, "packages", name, "src"))
    .filter((directory) => {
      try {
        return statSync(directory).isDirectory();
      } catch {
        return false;
      }
    }),
  join(ROOT, "tests", "browser", "specs"),
];

/** testFiles lists every test and spec file under a directory, skipping builds and installs. */
const testFiles = (directory) => {
  const found = [];

  const walk = (current) => {
    for (const entry of readdirSync(current)) {
      if (entry === "node_modules" || entry === "dist" || entry.startsWith(".")) continue;

      const path = join(current, entry);

      if (statSync(path).isDirectory()) {
        walk(path);

        continue;
      }

      if (TEST_FILE.test(entry)) found.push(path);
    }
  };

  walk(directory);

  return found;
};

/**
 * rootOf follows a matcher chain back to the expression it starts from, so
 * `expect(count, "why").not.toBeGreaterThan(DIRTY_TICK_BUDGET)` reads as a call on `expect`.
 */
const rootOf = (expression) => {
  let current = expression;
  while (
    ts.isPropertyAccessExpression(current) ||
    ts.isCallExpression(current) ||
    ts.isElementAccessExpression(current)
  ) {
    current = current.expression;
  }

  return current;
};

/**
 * assertsAgainst reports whether a test body passes the named constant to a matcher on an
 * `expect` chain: an argument of a call whose callee is a property of something rooted in
 * `expect`.
 */
const assertsAgainst = (body, constant) => {
  let asserts = false;

  const visit = (node) => {
    if (asserts) return;

    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.arguments.some((argument) => ts.isIdentifier(argument) && argument.text === constant)
    ) {
      const root = rootOf(node.expression);
      if (ts.isIdentifier(root) && root.text === "expect") {
        asserts = true;

        return;
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(body);

  return asserts;
};

/**
 * runnerOf splits a call's callee into a runner and a modifier: `test(...)` reads as `test` with
 * no modifier, and `it.skip(...)` as `it` with `skip`. A callee of any other shape answers null.
 */
const runnerOf = (call) => {
  const callee = call.expression;
  if (ts.isIdentifier(callee)) {
    return { modifier: null, runner: callee.text };
  }

  if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression)) {
    return { modifier: callee.name.text, runner: callee.expression.text };
  }

  return null;
};

/**
 * switchesOff reports whether a call is one a runner leaves out: its callee ends in a modifier of
 * {@link SWITCHED_OFF}, as `test.skip(...)`, `describe.todo(...)` and `test.describe.fixme(...)`
 * do. A block written that way runs none of the tests inside it.
 */
const switchesOff = (call) =>
  ts.isPropertyAccessExpression(call.expression) && SWITCHED_OFF.has(call.expression.name.text);

/**
 * budgetTestsIn reads the budget tests of one file: each test titled `hot-path budget <name>:`,
 * the name its title gives, whether its body asserts against `<NAME>_BUDGET`, whether the file
 * declares that constant at module scope, and whether a modifier switches it off, on its own
 * call or on a block around it.
 */
const budgetTestsIn = (text, path) => {
  // Most files hold no budget test, and the text check spares parsing every one of them.
  if (!text.includes("hot-path budget")) {
    return [];
  }

  const source = parseModule(path, text);

  const declared = new Set();
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue;

    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name)) declared.add(declaration.name.text);
    }
  }

  const found = [];

  // `enclosingOff` is whether a block above the node is switched off, which switches off every
  // test under it whatever its own call says.
  const visit = (node, enclosingOff) => {
    let off = enclosingOff;

    if (ts.isCallExpression(node)) {
      off ||= switchesOff(node);

      const call = runnerOf(node);
      const [title, body] = node.arguments;
      const titled =
        call !== null &&
        (call.runner === "test" || call.runner === "it") &&
        title !== undefined &&
        (ts.isStringLiteral(title) || ts.isNoSubstitutionTemplateLiteral(title));
      const match = titled ? TITLE.exec(title.text) : null;

      if (match) {
        const id = match[1];
        const constant = constantOf(id);
        found.push({
          asserted: body !== undefined && assertsAgainst(body, constant),
          declared: declared.has(constant),
          id,
          line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
          path,
          switchedOff: off,
          title: title.text,
        });
      }
    }

    ts.forEachChild(node, (child) => visit(child, off));
  };

  visit(source, false);

  return found;
};

const files = SCOPES.flatMap(testFiles);

const budgets = files.flatMap((path) =>
  budgetTestsIn(readFileSync(path, "utf8"), relative(ROOT, path).split(sep).join("/")),
);

/** A budget test as a failure names it: where it is, and its title. */
const located = ({ line, path, title }) => `${path}:${line} ${title}`;

/** Whether a budget test holds its hot path: it asserts against a declared constant, and runs. */
const holds = ({ asserted, declared, switchedOff }) => asserted && declared && !switchedOff;

describe("hot-path budgets", () => {
  it("keeps a budget test for every registered hot path", () => {
    const held = new Set(budgets.filter(holds).map(({ id }) => id));
    const checked = Object.keys(REGISTRY);

    // Printed before the assertions, so the registry's size is something a reader SEES on a red
    // run as well as a green one.
    console.log(
      `hot-path-budgets: ${checked.length} checked, 0 exempt ` +
        `(${budgets.length} budget test(s) in ${files.length} test files)`,
    );

    expect(
      checked.filter((id) => !held.has(id)),
      "these hot paths have no budget test. Write one beside the subject, titled " +
        "`hot-path budget <name>:`, asserting a count against a module-scope `<NAME>_BUDGET`",
    ).toEqual([]);
  });

  it("holds every budget test to a declared constant, in a test that runs", () => {
    expect(
      budgets.filter((budget) => !budget.asserted).map(located),
      "these budget tests assert nothing against their <NAME>_BUDGET: pass the constant to a " +
        "matcher on expect, so the title's promise is the assertion's",
    ).toEqual([]);
    expect(
      budgets.filter((budget) => !budget.declared).map(located),
      "these budget tests sit in a file that declares no <NAME>_BUDGET at module scope: declare " +
        "the number beside the subject it budgets",
    ).toEqual([]);
    expect(
      budgets.filter((budget) => budget.switchedOff).map(located),
      "these budget tests are switched off, and a budget that does not run holds nothing",
    ).toEqual([]);
  });

  it("names only registered hot paths", () => {
    expect(
      budgets.filter(({ id }) => !(id in REGISTRY)).map(located),
      "these budget tests name a hot path the registry does not hold: add it to REGISTRY with " +
        "the sentence saying what the budget holds, or title the test with the name it budgets",
    ).toEqual([]);
  });
});

describe("the registry", () => {
  it("values every entry by a sentence of its own", () => {
    for (const [id, reason] of Object.entries(REGISTRY)) {
      expect(`hot-path budget ${id}:`, `REGISTRY ${id} is not keyed by a kebab-case name`).toMatch(
        TITLE,
      );
      expect(
        reason.length,
        `REGISTRY ${id} needs a reason, not a label: say what the budget holds`,
      ).toBeGreaterThanOrEqual(40);
      expect(reason, `REGISTRY ${id} is not a sentence`).toMatch(/\.$/);
    }
  });
});

describe("the scanner", () => {
  it("finds a planted budget test with its assertion against its constant", () => {
    // The positive control. Every rule above is a filter over what the scanner returns, and a
    // scanner that returned nothing would agree with any registry at all.
    const planted = [
      "const DIRTY_TICK_BUDGET = 3;",
      'test("hot-path budget dirty-tick: a planted drag", () => {',
      '  expect(bumps, "why").not.toBeGreaterThan(DIRTY_TICK_BUDGET);',
      "});",
    ].join("\n");

    expect(budgetTestsIn(planted, "planted.test.ts")).toEqual([
      {
        asserted: true,
        declared: true,
        id: "dirty-tick",
        line: 2,
        path: "planted.test.ts",
        switchedOff: false,
        title: "hot-path budget dirty-tick: a planted drag",
      },
    ]);
  });

  it("reports a planted budget test that asserts nothing, names another constant, or is off", () => {
    const planted = [
      "const HOVER_HIT_TEST_BUDGET = 1;",
      'it("hot-path budget dirty-tick: counts but asserts nothing", () => {',
      "  const bumps = DIRTY_TICK_BUDGET;",
      "});",
      'it("hot-path budget hover-hit-test: asserts another path\'s constant", () => {',
      "  expect(hits).toBeLessThanOrEqual(MINUTE_TURN_BUDGET);",
      "});",
      'test.skip("hot-path budget hover-hit-test: switched off", () => {',
      "  expect(hits).toBeLessThanOrEqual(HOVER_HIT_TEST_BUDGET);",
      "});",
      '// test("hot-path budget dispatch-renders: a title in a comment is no test", () => {});',
    ].join("\n");

    expect(
      budgetTestsIn(planted, "planted.test.tsx").map(({ asserted, declared, id, switchedOff }) => ({
        asserted,
        declared,
        id,
        switchedOff,
      })),
    ).toEqual([
      { asserted: false, declared: false, id: "dirty-tick", switchedOff: false },
      { asserted: false, declared: true, id: "hover-hit-test", switchedOff: false },
      { asserted: true, declared: true, id: "hover-hit-test", switchedOff: true },
    ]);
  });

  it("reads a budget test as switched off under a block that is, at any depth", () => {
    const planted = [
      "const DIRTY_TICK_BUDGET = 1;",
      'describe.skip("budgets", () => {',
      '  it("hot-path budget dirty-tick: under a skipped block", () => {',
      "    expect(hits).toBeLessThanOrEqual(DIRTY_TICK_BUDGET);",
      "  });",
      "});",
      'describe.todo("later", () => {',
      '  describe("nested", () => {',
      '    test("hot-path budget dirty-tick: two blocks under a todo", () => {',
      "      expect(hits).toBeLessThanOrEqual(DIRTY_TICK_BUDGET);",
      "    });",
      "  });",
      "});",
      'test.describe.fixme("a browser block", () => {',
      '  test("hot-path budget dirty-tick: under a block a spec switched off", () => {',
      "    expect(hits).toBeLessThanOrEqual(DIRTY_TICK_BUDGET);",
      "  });",
      "});",
      'describe("running", () => {',
      '  it("hot-path budget dirty-tick: under a block that runs", () => {',
      "    expect(hits).toBeLessThanOrEqual(DIRTY_TICK_BUDGET);",
      "  });",
      "});",
    ].join("\n");

    expect(
      budgetTestsIn(planted, "planted.test.ts").map(({ switchedOff, title }) => [
        title.slice("hot-path budget dirty-tick: ".length),
        switchedOff,
      ]),
    ).toEqual([
      ["under a skipped block", true],
      ["two blocks under a todo", true],
      ["under a block a spec switched off", true],
      ["under a block that runs", false],
    ]);
  });

  it("reads every scope it claims to", () => {
    // The walk's own control: a scope that resolved to nothing would leave the registry rule
    // judging an empty set, and an empty set holds no budget and no violation.
    expect(SCOPES.length).toBeGreaterThan(1);
    for (const scope of SCOPES) {
      expect(
        files.some((path) => path.startsWith(`${scope}${sep}`)),
        `no test file found under ${relative(ROOT, scope)}`,
      ).toBe(true);
    }
  });
});
