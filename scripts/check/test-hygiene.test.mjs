import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";

/**
 * Every vitest config in the repository undoes a test's changes before the next test runs, and
 * loads the module that fails a test on what it printed or requested without saying so.
 *
 * A test that stubs a global, spies on a method or sets an environment variable changes the world
 * every later test in its file runs in. Vitest undoes each of those only when the config asks it
 * to (`restoreMocks`, `unstubGlobals`, `unstubEnvs`), each defaults to off, and leaving one
 * off fails nothing: the next test runs against a stub it never asked for, and passes or fails
 * for a reason its source does not show. An order-dependent test is the most expensive kind to
 * diagnose, because the evidence is in a different test.
 *
 * `scripts/check/vitest-hygiene.mjs` is the other half, and it leans on the first: it fails a test
 * on `console.error` or `console.warn` output the test did not declare and on a request that would
 * leave the machine, and a declaration is a `vi.spyOn` spy that `restoreMocks` ends with its test.
 * A config with the flags and without the module keeps its tests apart and lets them print and dial
 * out; a config with the module and without the flags lets one test's declaration silence the next.
 *
 * ## What it reads
 *
 * Every vitest config in the tree, found rather than listed: a `vitest.config.*` anywhere outside
 * dependencies and build output, and a `vite*.config.*` that declares a `test` block, which vitest
 * reads when no `vitest.config.*` sits beside it. A config added tomorrow is judged the day it
 * exists. A file under any other name runs only when a command names it with `--config`, so it
 * is outside this walk as it is outside vitest's own discovery, and every script in the root
 * manifest runs on the discovered ones. Each one is imported, as `dedupe-specifiers.test.mjs`
 * imports the package configs, because the config is the artifact vitest reads: a spread, a
 * factory or a helper is judged by what it produces rather than by how it is spelled.
 *
 * A config with inline `projects` is judged project by project. An inline project inherits
 * nothing from the root `test` block unless it says `extends`, so the flags on the root would be
 * flags no suite runs under. A `projects` entry that names another config file is that file's to
 * satisfy, and the walk finds it by name.
 *
 * `setupFiles` is resolved against the unit's root, as vitest resolves it: a package config names
 * the module as `../../scripts/check/vitest-hygiene.mjs`, the root config as
 * `scripts/check/vitest-hygiene.mjs`, and both have to land on the same file.
 *
 * ## The options it reads
 *
 * A config passes the module its options through `provide.testHygiene`. The module refuses a
 * malformed option when a file loads it; this gate refuses one before any suite runs, and holds
 * each allowlist entry's test file to existing, so an entry for a file that was moved or deleted
 * fails here rather than going unread.
 *
 * That file also skips no test in its source: no `.skip`, `.todo`, `.skipIf`, `.runIf` or `.only`
 * on `it`, `test` or `describe`. The module judges an entry stale only in a run of its file where
 * every test ran, and it cannot tell a test a filter left out from one the source skips, so a
 * skip written beside an entry would keep that entry from ever being judged.
 *
 * ## A silenced console spy is asserted on
 *
 * The module counts a `vi.spyOn` spy on `console.error` or `console.warn` as the test declaring
 * what prints through it, because a test holding the spy can assert on it. A spy whose mock
 * implementation drops what it is handed, and which nothing asserts on, declares everything and
 * checks nothing: made in a `beforeEach`, it switches the console half off for a whole file, and
 * an error nobody planted passes along with the one somebody did. A direct assignment to either
 * method silences it where the module cannot see at all.
 *
 * So a silencing spy is held under a name that an `expect` in the same file reads, and neither
 * method is assigned directly. `process.emitWarning`, the door a process warning leaves by, is
 * held to both as the console methods are: the module judges it with them, and a spy on it
 * declares a warning as a spy on a method declares a message. A spy that still prints (it has no
 * mock implementation) hides nothing, and one whose implementation reads what it is handed keeps
 * a record for the test to assert on, so neither is held to more. The rule reads every file a
 * suite runs or imports as a helper: a `*.test.*` file anywhere outside dependencies and build
 * output, and every source file under a `test` or `tests` directory, except `tests/browser`,
 * whose suites Playwright runs in a browser this module never loads into. It reads source rather
 * than a run, so a silencer in a skipped test is held to it as well.
 *
 * ## What a unit under happy-dom states
 *
 * A unit runs under happy-dom when its `environment` says so, or when a test file its `include`
 * reaches asks for it in a `@vitest-environment happy-dom` comment. Such a unit states two things
 * the module cannot give it. The settings that keep a document from loading by itself (an
 * iframe's page, a stylesheet, a script, a popup), so a load never starts: the module's
 * interceptor fails a test whose document reached for a host, and names these settings as the
 * fix. And `--no-experimental-webstorage` among its `execArgv`: Node 25 and later define a
 * `localStorage` of their own, which stands in place of the document's and reads as undefined,
 * so a suite passes or fails by the Node it runs on, and the worker raises a process warning,
 * which the module fails a test on.
 *
 * ## No list
 *
 * No rule here keeps an exemption: a config that turns the console half off fails, and so do a
 * unit under happy-dom that leaves a setting or the flag unsaid and a silencer nothing reads. What
 * a suite prints on purpose is declared where it prints, by a spy the test asserts on or by an
 * entry of the config's `consoleAllowlist`, which names one message and not a whole config.
 */

const ROOT = join(import.meta.dirname, "..", "..");

/** The setup module every config loads, by the absolute path a `setupFiles` entry resolves to. */
const MODULE = join(import.meta.dirname, "vitest-hygiene.mjs");

/** The flags that undo a test's spies, stubbed globals and stubbed variables before the next. */
const FLAGS = ["restoreMocks", "unstubEnvs", "unstubGlobals"];

/** The options the module reads under `provide.testHygiene`, which it refuses anything beside. */
const OPTION_NAMES = ["consoleAllowlist", "consoleGuard"];

/** The flag that switches off the `localStorage` Node defines for itself. */
const WEBSTORAGE_FLAG = "--no-experimental-webstorage";

/**
 * The happy-dom settings that keep a document from loading anything by itself, as paths into
 * `environmentOptions.happyDOM.settings`, each with the value a config states it at. A setting
 * whose default already keeps the document quiet is still stated, so a default that changes in
 * a later release changes nothing here.
 */
const LOADING_SETTINGS = {
  disableJavaScriptFileLoading: true,
  enableCSSFileLoading: false,
  enableIframePageLoading: false,
  handleDisabledFileLoadingAsSuccess: true,
  "navigation.disableChildFrameNavigation": true,
  "navigation.disableChildPageNavigation": true,
};

/** The comment a test file asks for happy-dom in, which vitest reads off the file's head. */
const HAPPY_DOM_DOCBLOCK = /^\s*(?:\/\/|\/?\*+)\s*@vitest-environment\s+happy-dom\b/m;

/** Directories the walk never enters: dependencies, build and test output, tool state. */
const SKIP = new Set([
  ".claude",
  ".codegraph",
  ".entire",
  ".git",
  "coverage",
  "dist",
  "node_modules",
  "playwright-report",
  "test-results",
]);

/** A vitest config by name. */
const VITEST_CONFIG = /^vitest\.config\.[cm]?[jt]s$/;

/** A Vite config by name, which is a vitest config when it declares a `test` block. */
const VITE_CONFIG = /^vite(?:\.[\w-]+)?\.config\.[cm]?[jt]s$/;

/** The environment a config factory is called with: the one vitest's own run gives it. */
const CONFIG_ENV = { command: "serve", isPreview: false, isSsrBuild: false, mode: "test" };

/** A repository-relative, slash-separated path. */
const keyOf = (file) => relative(ROOT, file).split(sep).join("/");

/** Whether a Vite config declares a `test` block anywhere in an object literal. */
const declaresTest = (file) => {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.ESNext);
  let found = false;

  const visit = (node) => {
    if (
      (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) &&
      ts.isIdentifier(node.name) &&
      node.name.text === "test"
    ) {
      found = true;
    }

    if (!found) {
      ts.forEachChild(node, visit);
    }
  };

  visit(source);

  return found;
};

/** Every vitest config under a directory. */
const configFiles = (directory) =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);

    if (entry.isDirectory()) {
      return SKIP.has(entry.name) ? [] : configFiles(path);
    }

    if (VITEST_CONFIG.test(entry.name)) {
      return [path];
    }

    return VITE_CONFIG.test(entry.name) && declaresTest(path) ? [path] : [];
  });

/** A config file's default export, called when it is a factory, the way vitest reads it. */
const loadConfig = async (file) => {
  const exported = (await import(pathToFileURL(file).href)).default;

  return (await (typeof exported === "function" ? exported(CONFIG_ENV) : exported)) ?? {};
};

/** A value that may be one item or a list, as a list. */
const listOf = (value) => (value === undefined ? [] : [value].flat());

/**
 * A project's `test` block over the root's, for a project that `extends` it. Vite's own merge
 * joins lists and lets the later side win elsewhere, and these are the keys this gate reads.
 */
const mergeTest = (base, own) => ({
  ...base,
  ...own,
  provide: { ...base.provide, ...own.provide },
  setupFiles: [...listOf(base.setupFiles), ...listOf(own.setupFiles)],
});

/**
 * The units a config runs its suites as: its inline projects, each on its own, or the config
 * itself when it has none. Each carries the key a failure names it by and the root its paths
 * resolve against.
 */
const unitsOf = async (config, file) => {
  const key = keyOf(file);
  const root = resolve(dirname(file), config.root ?? ".");
  const test = config.test ?? {};
  const inline = listOf(test.projects).filter(
    (project) => typeof project === "object" && project !== null,
  );

  if (inline.length === 0) {
    return [{ key, root: resolve(root, test.root ?? "."), test }];
  }

  return Promise.all(
    inline.map(async (project, index) => {
      const own = project.test ?? {};
      let base = {};

      if (project.extends === true) {
        base = test;
      } else if (typeof project.extends === "string") {
        base = (await loadConfig(resolve(dirname(file), project.extends))).test ?? {};
      }

      return {
        key: `${key} [${own.name ?? String(index)}]`,
        root: resolve(root, project.root ?? own.root ?? "."),
        test: mergeTest(base, own),
      };
    }),
  );
};

/** What a unit is missing: each flag it leaves off, and `setupFiles` when it loads no module. */
const missingFrom = ({ root, test }) => {
  const missing = FLAGS.filter((flag) => test[flag] !== true);
  const loads = listOf(test.setupFiles).some(
    (entry) => typeof entry === "string" && resolve(root, entry) === MODULE,
  );

  return loads ? missing : [...missing, "setupFiles"];
};

/**
 * Whether a unit runs a file under happy-dom: its own environment, or one of `sources`, the texts
 * of its test files, that asks for it.
 */
const runsHappyDom = ({ test }, sources) =>
  test.environment === "happy-dom" || sources.some((source) => HAPPY_DOM_DOCBLOCK.test(source));

/**
 * What a unit under happy-dom leaves unsaid: the flag where its `execArgv` lacks it, and each
 * loading setting it does not state at the value {@link LOADING_SETTINGS} gives it.
 */
const quietDocumentMissing = ({ test }) => {
  const settings = test.environmentOptions?.happyDOM?.settings ?? {};
  const unsaid = Object.entries(LOADING_SETTINGS)
    .filter(([path, value]) => path.split(".").reduce((at, key) => at?.[key], settings) !== value)
    .map(([path]) => `environmentOptions.happyDOM.settings.${path}`);

  return listOf(test.execArgv).includes(WEBSTORAGE_FLAG)
    ? unsaid
    : [`execArgv ${WEBSTORAGE_FLAG}`, ...unsaid];
};

/** The shortest reason an entry may give: the same floor the module holds its allowlist to. */
const MIN_REASON_LENGTH = 30;

/** Whether a reason reads as a sentence rather than a label. */
const isSentence = (reason) =>
  typeof reason === "string" && reason.length >= MIN_REASON_LENGTH && reason.endsWith(".");

/** The options a unit passes the module, or undefined. */
const optionsOf = ({ test }) => test.provide?.testHygiene;

/** Whether a unit turns the module's console half off. */
const consoleHalfOff = (unit) => optionsOf(unit)?.consoleGuard === false;

/** The callers a test is declared through, whose `.skip` and its kin leave a test out. */
const DECLARERS = new Set(["bench", "describe", "it", "suite", "test"]);

/** The modifiers that leave a test out of a run, or leave out every test beside it. */
const SKIPPING = new Set(["only", "runIf", "skip", "skipIf", "todo"]);

/**
 * What a link of a declaring chain continues from: the object of an access, the callee of a call
 * or the tag of a template. Null for a node that is no link.
 */
const chainedFrom = (node) => {
  if (
    ts.isPropertyAccessExpression(node) ||
    ts.isElementAccessExpression(node) ||
    ts.isCallExpression(node)
  ) {
    return node.expression;
  }

  return ts.isTaggedTemplateExpression(node) ? node.tag : null;
};

/** The name a link of a chain reads, or null for a call, a template and a computed name. */
const linkNameOf = (node) => {
  if (ts.isPropertyAccessExpression(node)) {
    return node.name.text;
  }

  return ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)
    ? node.argumentExpression.text
    : null;
};

/**
 * The parameter a test's callback takes its context through: the first, or the second where the
 * chain holds `for`, whose callback takes a row first. Undefined under `each`, whose callback
 * takes its rows alone, and for an argument that is no function.
 */
const contextParameterOf = (callback, names) => {
  if (!(ts.isArrowFunction(callback) || ts.isFunctionExpression(callback))) {
    return undefined;
  }

  if (names.includes("each")) {
    return undefined;
  }

  return callback.parameters[names.includes("for") ? 1 : 0];
};

/**
 * The calls a test's callback makes of its context's `skip`, each as the node called: `skip` read
 * off the parameter by its name, or the local name the parameter destructures `skip` to. The
 * runner records such a test as skipped, as it records `it.skip`.
 */
const contextSkipCallsIn = (callback, parameter) => {
  const calls = [];
  const { name } = parameter;
  const member = ts.isObjectBindingPattern(name)
    ? name.elements.find(
        (element) =>
          ts.isIdentifier(element.name) &&
          (element.propertyName ?? element.name).getText() === "skip",
      )
    : undefined;

  const visit = (node) => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const onContext =
        ts.isIdentifier(name) &&
        ts.isPropertyAccessExpression(callee) &&
        ts.isIdentifier(callee.expression) &&
        callee.expression.text === name.text &&
        callee.name.text === "skip";
      const onMember =
        member !== undefined && ts.isIdentifier(callee) && callee.text === member.name.getText();

      if (onContext || onMember) {
        calls.push(callee);
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(callback.body);

  return calls;
};

/**
 * The tests one file leaves out in its own source, each as `<chain> at line <n>`: a chain rooted
 * in `it`, `test` or `describe` that holds a skipping modifier anywhere in it, as in
 * `it.skip(...)`, `describe.skipIf(...)(...)`, `test.concurrent.todo(...)` and
 * `it.skip.each(...)(...)`. The chain is named by its accesses, without its calls.
 *
 * A test whose callback calls `skip` on its context is left out the same way, and is named by
 * the call as written, `context.skip at line <n>`.
 */
const skipsInSource = (file, text) => {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.ESNext, true);
  const found = [];
  const lineOf = (node) =>
    String(source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1);

  const visit = (node) => {
    // The whole chain once, at its outermost link: the one no other link continues from.
    if (chainedFrom(node) !== null && chainedFrom(node.parent) !== node) {
      const names = [];
      let root = node;

      for (let inner = chainedFrom(root); inner !== null; inner = chainedFrom(root)) {
        const name = linkNameOf(root);
        if (name !== null) {
          names.unshift(name);
        }
        root = inner;
      }

      const declares = ts.isIdentifier(root) && DECLARERS.has(root.text);

      if (declares && names.some((name) => SKIPPING.has(name))) {
        found.push(`${[root.text, ...names].join(".")} at line ${lineOf(root)}`);
      } else if (declares && ts.isCallExpression(node)) {
        for (const callback of node.arguments) {
          const parameter = contextParameterOf(callback, names);

          for (const call of parameter === undefined
            ? []
            : contextSkipCallsIn(callback, parameter)) {
            found.push(`${call.getText(source)} at line ${lineOf(call)}`);
          }
        }
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(source);

  return found;
};

/**
 * What is wrong with the options a unit passes the module, one sentence per problem. `sourceOf`
 * answers a test file's text by its absolute path, or null where there is no such file.
 */
const optionProblems = (
  unit,
  sourceOf = (file) => (existsSync(file) ? readFileSync(file, "utf8") : null),
) => {
  const options = optionsOf(unit);

  if (options === undefined) {
    return [];
  }

  if (typeof options !== "object" || options === null || Array.isArray(options)) {
    return [`${unit.key}: provide.testHygiene is not an object`];
  }

  const problems = Object.keys(options)
    .filter((name) => !OPTION_NAMES.includes(name))
    .map((name) => `${unit.key}: provide.testHygiene.${name} is no option the module reads`);

  if (options.consoleGuard !== undefined && typeof options.consoleGuard !== "boolean") {
    problems.push(`${unit.key}: provide.testHygiene.consoleGuard is not true or false`);
  }

  const allowlist = options.consoleAllowlist ?? {};
  if (typeof allowlist !== "object" || allowlist === null || Array.isArray(allowlist)) {
    return [...problems, `${unit.key}: provide.testHygiene.consoleAllowlist is not an object`];
  }

  for (const [key, reason] of Object.entries(allowlist)) {
    const space = key.indexOf(" ");
    const file = space === -1 ? key : key.slice(0, space);
    const fragment = space === -1 ? "" : key.slice(space + 1);

    const source = sourceOf(resolve(unit.root, file));

    if (fragment.trim() === "") {
      problems.push(`${unit.key}: allowlist key "${key}" has no message fragment after the path`);
    } else if (source === null) {
      problems.push(`${unit.key}: allowlist key "${key}" names ${file}, which does not exist`);
    } else {
      const skips = skipsInSource(file, source);

      if (skips.length > 0) {
        problems.push(
          `${unit.key}: allowlist key "${key}" names ${file}, which leaves a test out in its ` +
            `source (${skips.join(", ")}), so the module never judges the entry stale`,
        );
      }
    }

    if (!isSentence(reason)) {
      problems.push(`${unit.key}: allowlist entry "${key}" is valued by a label, not a sentence`);
    }
  }

  return problems;
};

/**
 * The doors whose output the module judges, and so whose silencing this gate reads: the object,
 * the methods of it that are judged, and what a method named by a computed value reads as, since
 * it could be any of them.
 */
const JUDGED_DOORS = [
  { computed: "error or warn", methods: new Set(["error", "warn"]), object: "console" },
  { computed: "emitWarning", methods: new Set(["emitWarning"]), object: "process" },
];

/** The spy methods that hand a judged method an implementation of the test's own. */
const IMPLEMENTING = new Set(["mockImplementation", "mockImplementationOnce"]);

/** The spy methods that answer with a value in place of printing: a silencer whatever the value. */
const ANSWERING = new Set([
  "mockRejectedValue",
  "mockRejectedValueOnce",
  "mockResolvedValue",
  "mockResolvedValueOnce",
  "mockReturnThis",
  "mockReturnValue",
  "mockReturnValueOnce",
]);

/** A file a suite runs, by name. */
const TEST_FILE = /\.test\.[cm]?[jt]sx?$/;

/** A source file, which under a `test` or `tests` directory is a helper a suite imports. */
const SOURCE_FILE = /\.[cm]?[jt]sx?$/;

/** The suites Playwright runs in a browser, where the module is never loaded. */
const BROWSER_SUITES = join(ROOT, "tests", "browser");

/** The kind TypeScript parses a file as, by extension. */
const scriptKindOf = (file) => {
  if (file.endsWith(".tsx")) {
    return ts.ScriptKind.TSX;
  }

  if (file.endsWith(".jsx")) {
    return ts.ScriptKind.JSX;
  }

  return /\.[cm]?js$/.test(file) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
};

/** Every file a suite runs or imports as a helper, under a directory. */
const testSources = (directory, underTests = false) =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);

    if (entry.isDirectory()) {
      return SKIP.has(entry.name) || path === BROWSER_SUITES
        ? []
        : testSources(path, underTests || entry.name === "test" || entry.name === "tests");
    }

    if (entry.name.endsWith(".d.ts")) {
      return [];
    }

    return TEST_FILE.test(entry.name) || (underTests && SOURCE_FILE.test(entry.name)) ? [path] : [];
  });

/**
 * The judged door a node names the object of, or undefined: `console` or `process`, or either as
 * a member of a global object.
 */
const doorObjectOf = (node) => {
  let name = null;

  if (ts.isIdentifier(node)) {
    name = node.text;
  } else if (
    ts.isPropertyAccessExpression(node) &&
    ts.isIdentifier(node.expression) &&
    ["globalThis", "self", "window"].includes(node.expression.text)
  ) {
    name = node.name.text;
  }

  return JUDGED_DOORS.find(({ object }) => object === name);
};

/**
 * The judged method an object and a method name spell, as `console.error`, or null where the
 * object is no door or the method is one the module does not judge. A null `method` is a name
 * the source computes.
 */
const judgedMethodOf = (object, method) => {
  const door = doorObjectOf(object);

  if (door === undefined) {
    return null;
  }

  if (method === null) {
    return `${door.object}.${door.computed}`;
  }

  return door.methods.has(method) ? `${door.object}.${method}` : null;
};

/**
 * The judged method a `vi.spyOn(object, method)` call spies on, or null for any other call. A
 * method named by a computed value could be any the object has, so it is read as each judged one.
 */
const spiedMethodOf = (node) => {
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) {
    return null;
  }

  const { expression: target, name } = node.expression;
  const [object, method] = node.arguments;

  if (
    !ts.isIdentifier(target) ||
    target.text !== "vi" ||
    name.text !== "spyOn" ||
    object === undefined ||
    method === undefined
  ) {
    return null;
  }

  return judgedMethodOf(object, ts.isStringLiteralLike(method) ? method.text : null);
};

/**
 * Whether a mock implementation drops what the console hands it: a function that reads none of
 * its parameters. A function held by name could do anything, so it counts as dropping, and the
 * spy it implements is held to an assertion like any other.
 */
const dropsArguments = (implementation) => {
  if (!ts.isArrowFunction(implementation) && !ts.isFunctionExpression(implementation)) {
    return true;
  }

  const names = new Set();
  const collect = (binding) => {
    if (ts.isIdentifier(binding)) {
      names.add(binding.text);
    } else {
      for (const element of binding.elements) {
        if (ts.isBindingElement(element)) {
          collect(element.name);
        }
      }
    }
  };

  for (const parameter of implementation.parameters) {
    collect(parameter.name);
  }

  // A function expression reads what it was handed through `arguments` as well.
  if (ts.isFunctionExpression(implementation)) {
    names.add("arguments");
  }

  let reads = false;
  const visit = (node) => {
    if (ts.isIdentifier(node) && names.has(node.text)) {
      reads = true;
    }

    if (!reads) {
      ts.forEachChild(node, visit);
    }
  };

  visit(implementation.body);

  return !reads;
};

/** Whether a call on a spy (`.mockImplementation(...)`, `.mockReturnValue(...)`) silences it. */
const silencesThrough = (method, call) =>
  ANSWERING.has(method) ||
  (IMPLEMENTING.has(method) &&
    call.arguments[0] !== undefined &&
    dropsArguments(call.arguments[0]));

/** The outermost call of the chain a spy starts, and whether a link in it silences the method. */
const chainOf = (spy) => {
  let outer = spy;
  let silences = false;

  while (
    ts.isPropertyAccessExpression(outer.parent) &&
    outer.parent.expression === outer &&
    ts.isCallExpression(outer.parent.parent) &&
    outer.parent.parent.expression === outer.parent
  ) {
    silences ||= silencesThrough(outer.parent.name.text, outer.parent.parent);
    outer = outer.parent.parent;
  }

  return { outer, silences };
};

/** The name a chain is held under (a declaration or an assignment), or null when it has none. */
const heldUnder = (outer) => {
  let node = outer;

  while (
    ts.isParenthesizedExpression(node.parent) ||
    ts.isAsExpression(node.parent) ||
    ts.isSatisfiesExpression(node.parent) ||
    ts.isNonNullExpression(node.parent)
  ) {
    node = node.parent;
  }

  const { parent } = node;

  if (ts.isVariableDeclaration(parent) && parent.initializer === node) {
    return ts.isIdentifier(parent.name) ? parent.name.text : null;
  }

  if (
    ts.isBinaryExpression(parent) &&
    parent.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    parent.right === node &&
    ts.isIdentifier(parent.left)
  ) {
    return parent.left.text;
  }

  return null;
};

/** Whether a callee is `expect` or `expect.soft`. */
const isExpect = (callee) =>
  (ts.isIdentifier(callee) && callee.text === "expect") ||
  (ts.isPropertyAccessExpression(callee) &&
    ts.isIdentifier(callee.expression) &&
    callee.expression.text === "expect" &&
    callee.name.text === "soft");

/** The judged method a direct assignment writes, or null for any other node. */
const assignedMethodOf = (node) => {
  if (
    !ts.isBinaryExpression(node) ||
    node.operatorToken.kind !== ts.SyntaxKind.EqualsToken ||
    !(ts.isPropertyAccessExpression(node.left) || ts.isElementAccessExpression(node.left))
  ) {
    return null;
  }

  return judgedMethodOf(node.left.expression, linkNameOf(node.left));
};

/**
 * What one file does to `console.error`, `console.warn` and `process.emitWarning`: how many spies
 * and assignments it makes on them, and a sentence per one that silences a method with nothing
 * asserting on it.
 */
const silencersIn = (key, text) => {
  const source = ts.createSourceFile(key, text, ts.ScriptTarget.Latest, true, scriptKindOf(key));
  const lineOf = (node) =>
    String(source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1);
  const spies = [];
  const assignments = [];
  const read = new Set();
  const laterSilenced = new Set();

  const visit = (node) => {
    const spied = spiedMethodOf(node);
    if (spied !== null) {
      const { outer, silences } = chainOf(node);
      spies.push({ held: heldUnder(outer), line: lineOf(node), method: spied, silences });
    }

    const assigned = assignedMethodOf(node);
    if (assigned !== null) {
      assignments.push({ line: lineOf(node), method: assigned });
    }

    if (ts.isCallExpression(node) && isExpect(node.expression) && node.arguments[0] !== undefined) {
      const collect = (inner) => {
        if (ts.isIdentifier(inner)) {
          read.add(inner.text);
        }
        ts.forEachChild(inner, collect);
      };
      collect(node.arguments[0]);
    }

    // A spy made printing and silenced by a later statement, `error.mockImplementation(...)`.
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      silencesThrough(node.expression.name.text, node)
    ) {
      laterSilenced.add(node.expression.expression.text);
    }

    ts.forEachChild(node, visit);
  };

  visit(source);

  const violations = [
    ...spies
      .filter(({ held, silences }) => silences || (held !== null && laterSilenced.has(held)))
      .filter(({ held }) => held === null || !read.has(held))
      .map(({ held, line, method }) =>
        held === null
          ? `${key}:${line}: silences ${method} with a spy held under no name, so ` +
            "nothing can assert on what it silenced"
          : `${key}:${line}: silences ${method} with ${held}, which no expect in the ` +
            "file reads",
      ),
    ...assignments.map(
      ({ line, method }) =>
        `${key}:${line}: assigns ${method} directly, which silences it where the ` +
        "module cannot see",
    ),
  ];

  return { sites: spies.length + assignments.length, violations };
};

/** Every silencer in the repository, computed once: the file count, the sites, the violations. */
let silencersScanned = null;
const scanSilencers = () => {
  if (silencersScanned === null) {
    const files = testSources(ROOT).map(keyOf).sort();
    const found = files.map((key) => silencersIn(key, readFileSync(join(ROOT, key), "utf8")));

    silencersScanned = {
      files,
      sites: found.reduce((total, { sites }) => total + sites, 0),
      violations: found.flatMap(({ violations }) => violations),
    };
  }

  return silencersScanned;
};

/** Every unit in the repository, computed once: every test over the real tree reads one walk. */
let scanned = null;
const scan = async () => {
  if (scanned === null) {
    const files = configFiles(ROOT).sort();
    const units = (
      await Promise.all(files.map(async (file) => unitsOf(await loadConfig(file), file)))
    ).flat();

    scanned = { files: files.map(keyOf), units };
  }

  return scanned;
};

/** A synthetic unit rooted at a package, as the judge's own controls build them. */
const unitAt = (test, root = join(ROOT, "packages", "client")) => ({
  key: "probe/vitest.config.ts",
  root,
  test,
});

/** The settings a compliant unit carries, relative to a package root. */
const COMPLIANT = {
  restoreMocks: true,
  setupFiles: ["../../scripts/check/vitest-hygiene.mjs"],
  unstubEnvs: true,
  unstubGlobals: true,
};

describe("the judge", () => {
  it("passes a unit that sets restoreMocks, unstubGlobals and unstubEnvs and loads the module", () => {
    expect(missingFrom(unitAt(COMPLIANT))).toEqual([]);
    expect(
      missingFrom(unitAt({ ...COMPLIANT, setupFiles: "../../scripts/check/vitest-hygiene.mjs" })),
    ).toEqual([]);
    expect(missingFrom(unitAt({ ...COMPLIANT, setupFiles: [MODULE] }))).toEqual([]);
  });

  it("names each flag a unit leaves off, and a module it does not load", () => {
    // The positive control: a planted violation fails by name, so an empty list over the tree is
    // evidence rather than a judge that reads nothing.
    expect(missingFrom(unitAt({}))).toEqual([...FLAGS, "setupFiles"]);
    expect(missingFrom(unitAt({ ...COMPLIANT, restoreMocks: "true" }))).toEqual(["restoreMocks"]);
    expect(missingFrom(unitAt({ ...COMPLIANT, unstubGlobals: false }))).toEqual(["unstubGlobals"]);
    expect(missingFrom(unitAt({ ...COMPLIANT, setupFiles: ["./vitest-hygiene.mjs"] }))).toEqual([
      "setupFiles",
    ]);

    // Resolved against the unit's root, as vitest resolves it: the package form at the root is
    // a path to nothing.
    expect(missingFrom(unitAt(COMPLIANT, ROOT))).toEqual(["setupFiles"]);
  });

  it("judges each inline project on its own, and one that extends the root with the root's settings", async () => {
    const units = await unitsOf(
      {
        test: {
          ...COMPLIANT,
          projects: [
            { test: { name: "bare" } },
            { extends: true, test: { name: "extended" } },
            "packages/*",
          ],
        },
      },
      join(ROOT, "packages", "client", "vite.config.ts"),
    );

    expect(units.map(({ key }) => key)).toEqual([
      "packages/client/vite.config.ts [bare]",
      "packages/client/vite.config.ts [extended]",
    ]);
    expect(units.map(missingFrom)).toEqual([[...FLAGS, "setupFiles"], []]);
  });

  it("reads a unit that turns the console half off, and none that leaves it on or says nothing", () => {
    const withOptions = (testHygiene) =>
      consoleHalfOff(unitAt({ ...COMPLIANT, provide: { testHygiene } }));

    expect(withOptions({ consoleGuard: false })).toBe(true);
    expect(withOptions({ consoleGuard: true })).toBe(false);
    expect(withOptions({ consoleAllowlist: {} })).toBe(false);
    expect(withOptions(undefined)).toBe(false);
    expect(consoleHalfOff(unitAt(COMPLIANT))).toBe(false);
  });

  it("reads a unit under happy-dom by its environment or by a file that asks for it", () => {
    const asks = '/**\n * @vitest-environment happy-dom\n */\nimport { it } from "vitest";\n';
    const line = '// @vitest-environment happy-dom\nimport { it } from "vitest";\n';

    expect(runsHappyDom(unitAt({ ...COMPLIANT, environment: "happy-dom" }), [])).toBe(true);
    expect(runsHappyDom(unitAt(COMPLIANT), ["export {};\n", asks])).toBe(true);
    expect(runsHappyDom(unitAt(COMPLIANT), [line])).toBe(true);

    // A node unit whose files ask for nothing, for another environment, or only name the comment.
    expect(runsHappyDom(unitAt({ ...COMPLIANT, environment: "node" }), ["export {};\n"])).toBe(
      false,
    );
    expect(runsHappyDom(unitAt(COMPLIANT), ["// @vitest-environment node\n"])).toBe(false);
    expect(
      runsHappyDom(unitAt(COMPLIANT), [
        'const text = "opt in with @vitest-environment happy-dom";\n',
      ]),
    ).toBe(false);
  });

  it("names the flag and each loading setting a unit under happy-dom leaves unsaid", () => {
    const quiet = {
      environmentOptions: {
        happyDOM: {
          settings: {
            disableJavaScriptFileLoading: true,
            enableCSSFileLoading: false,
            enableIframePageLoading: false,
            handleDisabledFileLoadingAsSuccess: true,
            navigation: { disableChildFrameNavigation: true, disableChildPageNavigation: true },
          },
        },
      },
      execArgv: [WEBSTORAGE_FLAG],
    };

    expect(quietDocumentMissing(unitAt({ ...COMPLIANT, ...quiet }))).toEqual([]);
    expect(
      quietDocumentMissing(unitAt({ ...COMPLIANT, ...quiet, execArgv: WEBSTORAGE_FLAG })),
    ).toEqual([]);

    // The positive control: a planted unit fails by each thing it leaves unsaid.
    expect(quietDocumentMissing(unitAt(COMPLIANT))).toEqual([
      `execArgv ${WEBSTORAGE_FLAG}`,
      ...Object.keys(LOADING_SETTINGS).map(
        (path) => `environmentOptions.happyDOM.settings.${path}`,
      ),
    ]);
    expect(
      quietDocumentMissing(
        unitAt({
          ...COMPLIANT,
          environmentOptions: {
            happyDOM: {
              settings: {
                ...quiet.environmentOptions.happyDOM.settings,
                enableCSSFileLoading: true,
                navigation: { disableChildFrameNavigation: true },
              },
            },
          },
          execArgv: ["--expose-gc"],
        }),
      ),
    ).toEqual([
      `execArgv ${WEBSTORAGE_FLAG}`,
      "environmentOptions.happyDOM.settings.enableCSSFileLoading",
      "environmentOptions.happyDOM.settings.navigation.disableChildPageNavigation",
    ]);
  });

  it("refuses an allowlist entry whose file leaves a test out in its source", () => {
    const planted = (source) =>
      optionProblems(
        unitAt({
          ...COMPLIANT,
          provide: {
            testHygiene: {
              consoleAllowlist: {
                "src/planted.test.ts a fragment":
                  "A sentence long enough to say which change removes it.",
              },
            },
          },
        }),
        () => source,
      );

    expect(planted('import { it } from "vitest";\n\nit("prints", () => undefined);\n')).toEqual([]);

    // The positive control: each way a source leaves a test out, named with its line.
    expect(
      planted(
        'it.skip("prints", () => undefined);\ndescribe.skipIf(CI)("there", () => {\n' +
          '  test.concurrent.todo("later");\n});\nit.only("one", () => undefined);\n',
      ),
    ).toEqual([
      'probe/vitest.config.ts: allowlist key "src/planted.test.ts a fragment" names ' +
        "src/planted.test.ts, which leaves a test out in its source (it.skip at line 1, " +
        "describe.skipIf at line 2, test.concurrent.todo at line 3, it.only at line 5), so the " +
        "module never judges the entry stale",
    ]);

    // A modifier anywhere in the chain leaves the test out, whatever follows it: a table, a
    // template, a call that takes the condition, a name read by a string.
    expect(
      planted(
        'it.skip.each([1, 2])("row %i", () => undefined);\n' +
          'test.only.each([1])("row %i", () => undefined);\n' +
          'describe.skip.each([1])("group %i", () => {\n  it("inside", () => undefined);\n});\n' +
          'it.skip.for([1])("row %i", () => undefined);\n' +
          'it.todo.each([1])("row %i");\n' +
          'describe.skipIf(CI).each([1])("group %i", () => undefined);\n' +
          'it.skip.each`\n  a\n  one\n`("row $a", () => undefined);\n' +
          'it["skip"]("named by a string", () => undefined);\n',
      ),
    ).toEqual([
      'probe/vitest.config.ts: allowlist key "src/planted.test.ts a fragment" names ' +
        "src/planted.test.ts, which leaves a test out in its source (it.skip.each at line 1, " +
        "test.only.each at line 2, describe.skip.each at line 3, it.skip.for at line 6, " +
        "it.todo.each at line 7, describe.skipIf.each at line 8, it.skip.each at line 9, " +
        "it.skip at line 13), so the module never judges the entry stale",
    ]);

    // A test that ends itself through its context is left out too: the runner records it as
    // skipped, and one such test leaves every entry of its file unjudged. The context is the
    // callback's first parameter, or its second under `for`, read by its name or by the `skip`
    // it is destructured to.
    expect(
      planted(
        'it("ends itself", (context) => {\n  context.skip();\n});\n' +
          'test("takes the member", async ({ skip }) => {\n  skip(CI, "no network");\n});\n' +
          'it("renames it", function ({ skip: leave }) {\n  if (CI) {\n    leave();\n  }\n});\n' +
          'it.for([1])("row %i", (row, context) => {\n  context.skip();\n});\n',
      ),
    ).toEqual([
      'probe/vitest.config.ts: allowlist key "src/planted.test.ts a fragment" names ' +
        "src/planted.test.ts, which leaves a test out in its source (context.skip at line 2, " +
        "skip at line 5, leave at line 9, context.skip at line 13), so the module never judges " +
        "the entry stale",
    ]);

    // And what leaves no test out of the file's run: a comment, a property and a method of
    // another object, a table with no modifier before it, a table's row that holds a `skip` of
    // its own, and a `skip` of another object called inside a test.
    expect(
      planted(
        '// it.skip("named")\n' +
          "const options = { skip: true };\nqueue.skip();\n" +
          'it.each([1])("row %i", () => undefined);\ndescribe.concurrent("all", () => undefined);\n' +
          'it.each([queue])("drains", (queue) => {\n  queue.skip();\n});\n' +
          'it("drains", (context) => {\n  queue.skip();\n  context.task.name;\n});\n',
      ),
    ).toEqual([]);
  });

  it("holds provide.testHygiene to the options the module reads", () => {
    const withOptions = (testHygiene) =>
      optionProblems(unitAt({ ...COMPLIANT, provide: { testHygiene } }));

    expect(withOptions(undefined)).toEqual([]);
    expect(
      withOptions({
        consoleAllowlist: {
          "src/boundary.test.ts a fragment":
            "A sentence long enough to say which change removes it.",
        },
        consoleGuard: false,
      }),
    ).toEqual([]);

    expect(withOptions({ consoleAlowlist: {} })).toEqual([
      "probe/vitest.config.ts: provide.testHygiene.consoleAlowlist is no option the module reads",
    ]);
    expect(withOptions({ consoleGuard: "off" })).toEqual([
      "probe/vitest.config.ts: provide.testHygiene.consoleGuard is not true or false",
    ]);
    expect(
      withOptions({
        consoleAllowlist: {
          "src/boundary.test.ts": "A sentence long enough to say which change removes it.",
          "src/missing.test.ts a fragment": "noise",
        },
      }),
    ).toEqual([
      'probe/vitest.config.ts: allowlist key "src/boundary.test.ts" has no message fragment after the path',
      'probe/vitest.config.ts: allowlist key "src/missing.test.ts a fragment" names src/missing.test.ts, which does not exist',
      'probe/vitest.config.ts: allowlist entry "src/missing.test.ts a fragment" is valued by a label, not a sentence',
    ]);
  });
});

describe("the repository's vitest configs", () => {
  it("are all found", async () => {
    const { files, units } = await scan();
    const packages = readdirSync(join(ROOT, "packages")).filter((name) =>
      existsSync(join(ROOT, "packages", name, "src")),
    );

    // Positive controls: a walk that found nothing, or imported configs it could not read,
    // would report a clean tree in a clean tree's words.
    expect(files).toEqual(
      expect.arrayContaining([
        "vitest.config.mts",
        "tests/consumer/vitest.config.mts",
        ...packages.map((name) => `packages/${name}/vite.config.ts`),
      ]),
    );
    expect(units.map(({ key }) => key)).toEqual(
      expect.arrayContaining([
        "tests/consumer/vitest.config.mts [node]",
        "tests/consumer/vitest.config.mts [composition]",
      ]),
    );
    expect(units.every(({ test }) => typeof test === "object")).toBe(true);
  });

  it("set restoreMocks, unstubGlobals and unstubEnvs and load the hygiene module", async () => {
    const { units } = await scan();

    expect(
      units
        .map((unit) => ({ key: unit.key, missing: missingFrom(unit) }))
        .filter(({ missing }) => missing.length > 0)
        .map(({ key, missing }) => `${key}: ${missing.join(", ")}`),
      "these vitest configs leave a test's spies, stubbed globals or stubbed variables in place " +
        "for the next test, or load no hygiene module. Set restoreMocks, unstubGlobals and " +
        "unstubEnvs to true and add scripts/check/vitest-hygiene.mjs to setupFiles, as a path from the " +
        "config's root; on an inline project, set them on the project itself",
    ).toEqual([]);
  });

  it("keep the module's console half on", async () => {
    const { units } = await scan();

    console.log(`test-hygiene (configs): ${String(units.length)} checked, 0 exempt`);

    expect(
      units.filter(consoleHalfOff).map(({ key }) => key),
      "these configs turn the module's console half off. Remove consoleGuard: false, and fix " +
        "what their suites print or declare it: a spy the test asserts on, or an entry of " +
        "consoleAllowlist that names the one message",
    ).toEqual([]);
  });

  it("state the loading settings and the webstorage flag where a unit runs under happy-dom", async () => {
    const { units } = await scan();
    // The test files a unit's include reaches: every one under the directory a pattern opens with.
    const sourcesOf = ({ root, test }) =>
      [
        ...new Set(
          listOf(test.include ?? ["."]).flatMap((pattern) => {
            const opening = pattern.split("/");
            const directory = join(
              root,
              ...opening.slice(
                0,
                opening.findIndex((part) => /[*?{[]/.test(part)),
              ),
            );

            return existsSync(directory) ? testSources(directory) : [];
          }),
        ),
      ].map((path) => readFileSync(path, "utf8"));
    const underHappyDom = units.filter((unit) => runsHappyDom(unit, sourcesOf(unit)));
    const unsaid = underHappyDom
      .map((unit) => ({ key: unit.key, missing: quietDocumentMissing(unit) }))
      .filter(({ missing }) => missing.length > 0);

    console.log(`test-hygiene (happy-dom): ${String(underHappyDom.length)} checked, 0 exempt`);

    // Positive controls: the React packages run under happy-dom by their environment, the
    // elements by the files that ask for it, and the consumer suite's composition project by its
    // own.
    expect(underHappyDom.map(({ key }) => key)).toEqual(
      expect.arrayContaining([
        "packages/elements-react/vite.config.ts",
        "packages/elements/vite.config.ts",
        "packages/studio-react/vite.config.ts",
        "tests/consumer/vitest.config.mts [composition]",
      ]),
    );

    expect(
      unsaid.map(({ key, missing }) => `${key}: ${missing.join(", ")}`),
      "these configs run a file under happy-dom and leave its document free to load by itself, " +
        "or leave Node's own localStorage in place of the document's. State each setting as " +
        "true under environmentOptions.happyDOM.settings, and add the flag to execArgv",
    ).toEqual([]);
  });

  it("pass the module only options it reads, with an allowlist it can hold", async () => {
    const { units } = await scan();

    expect(
      units.flatMap(optionProblems),
      "provide.testHygiene takes consoleAllowlist and consoleGuard. An allowlist key is a test " +
        "file's path from the config's root, a space, and a fragment of the message; its value is " +
        "the sentence naming the change that removes it",
    ).toEqual([]);
  });
});

/** Planted test files, each silencing or declaring a console method one way. */
const PLANTED_SILENCERS = {
  "planted/asserted.test.tsx": `
const error = vi.spyOn(console, "error").mockImplementation(() => {});
render(<Boom />);
expect(error).toHaveBeenCalledOnce();
`,
  "planted/assigned.test.ts": `
console.error = () => undefined;
globalThis.console["warn"] = vi.fn();
`,
  "planted/blanket.test.tsx": `
beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});
`,
  "planted/capturing.test.ts": `
const lines: unknown[] = [];
vi.spyOn(console, "error").mockImplementation((line: unknown) => {
  lines.push(line);
});
`,
  "planted/held-in-a-hook.test.mjs": `
let reported;
beforeEach(() => {
  reported = vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  expect(reported.mock.calls).toEqual([]);
});
`,
  "planted/ignored-parameter.test.ts": `
vi.spyOn(console, "warn").mockImplementation((_message) => undefined);
`,
  "planted/not-judged.test.ts": `
vi.spyOn(console, "log").mockImplementation(() => {});
`,
  "planted/printing.test.mjs": `
vi.spyOn(console, "warn");
console.warn("advice the reader is meant to see");
`,
  "planted/silenced-later.test.ts": `
const warn = vi.spyOn(console, "warn");
warn.mockImplementation(() => {});
`,
  "planted/unread.test.ts": `
const error = vi.spyOn(console, "error").mockReturnValue(undefined);
expect(render).not.toThrow();
`,
  "planted/warning-asserted.test.ts": `
const warned = vi.spyOn(process, "emitWarning").mockImplementation(() => undefined);
emitter.setMaxListeners(1);
expect(warned).toHaveBeenCalledOnce();
`,
  "planted/warning-assigned.test.ts": `
process.emitWarning = () => undefined;
globalThis.process["emitWarning"] = vi.fn();
`,
  "planted/warning-blanket.test.ts": `
beforeEach(() => {
  vi.spyOn(process, "emitWarning").mockImplementation(() => undefined);
});
`,
  "planted/warning-not-judged.test.ts": `
vi.spyOn(process, "exit").mockImplementation(() => undefined);
process.title = "planted";
`,
};

describe("the silencer judge", () => {
  const judged = Object.fromEntries(
    Object.entries(PLANTED_SILENCERS).map(([key, text]) => [key, silencersIn(key, text)]),
  );

  it("names every silencer nothing asserts on, and every direct assignment", () => {
    // The positive control: each planted violation fails by name, so an empty list over the
    // tree is evidence rather than a scan that reads nothing.
    expect(Object.values(judged).flatMap(({ violations }) => violations)).toEqual([
      "planted/assigned.test.ts:2: assigns console.error directly, which silences it where the " +
        "module cannot see",
      "planted/assigned.test.ts:3: assigns console.warn directly, which silences it where the " +
        "module cannot see",
      "planted/blanket.test.tsx:3: silences console.error with a spy held under no name, so " +
        "nothing can assert on what it silenced",
      "planted/ignored-parameter.test.ts:2: silences console.warn with a spy held under no name, " +
        "so nothing can assert on what it silenced",
      "planted/silenced-later.test.ts:2: silences console.warn with warn, which no expect in the " +
        "file reads",
      "planted/unread.test.ts:2: silences console.error with error, which no expect in the file " +
        "reads",
      "planted/warning-assigned.test.ts:2: assigns process.emitWarning directly, which silences " +
        "it where the module cannot see",
      "planted/warning-assigned.test.ts:3: assigns process.emitWarning directly, which silences " +
        "it where the module cannot see",
      "planted/warning-blanket.test.ts:3: silences process.emitWarning with a spy held under no " +
        "name, so nothing can assert on what it silenced",
    ]);
  });

  it("passes a spy an expect reads, one that keeps what it is handed, and one that still prints", () => {
    for (const key of [
      "planted/asserted.test.tsx",
      "planted/capturing.test.ts",
      "planted/held-in-a-hook.test.mjs",
      "planted/printing.test.mjs",
      "planted/warning-asserted.test.ts",
    ]) {
      expect(judged[key], key).toEqual({ sites: 1, violations: [] });
    }

    // console.log is not judged by the module, and neither is another method of the process, so
    // silencing either is nobody's business here.
    expect(judged["planted/not-judged.test.ts"]).toEqual({ sites: 0, violations: [] });
    expect(judged["planted/warning-not-judged.test.ts"]).toEqual({ sites: 0, violations: [] });
  });
});

/**
 * How long a walk over the tree may take. It parses every test file, which takes a few seconds
 * alone; the ceiling catches a walk that never ends, not one running slowly beside other gates.
 */
const SILENCER_SCAN_TIMEOUT_MS = 60_000;

describe("the repository's test files", () => {
  it(
    "are all found",
    () => {
      const { files, sites } = scanSilencers();
      const packages = readdirSync(join(ROOT, "packages")).filter((name) =>
        existsSync(join(ROOT, "packages", name, "src")),
      );

      // Positive controls: every package's own suite, a helper under a package's test directory,
      // the consumer suites and the root gates are read, and at least one spy is found among them.
      for (const name of packages) {
        expect(
          files.some((key) => key.startsWith(`packages/${name}/src/`)),
          `no test file found under packages/${name}/src`,
        ).toBe(true);
      }
      expect(files.some((key) => /^packages\/[^/]+\/test\/[^/]+\.tsx?$/.test(key))).toBe(true);
      expect(files.some((key) => key.startsWith("tests/consumer/"))).toBe(true);
      expect(files).toContain("scripts/check/test-hygiene.test.mjs");
      expect(files.some((key) => key.startsWith("tests/browser/"))).toBe(false);
      expect(sites).toBeGreaterThan(0);
    },
    SILENCER_SCAN_TIMEOUT_MS,
  );

  it(
    "silence console.error, console.warn and process.emitWarning only where an expect reads the spy",
    () => {
      const { sites, violations } = scanSilencers();

      console.log(`test-hygiene (silencers): ${String(sites)} checked, 0 exempt`);

      expect(
        violations,
        "these test files silence console.error, console.warn or process.emitWarning with nothing " +
          "asserting on what was silenced, so an error nobody planted passes with the one " +
          "somebody did. Hold the spy under a name and assert on it, for example that every call " +
          "carries the expected message; drop its mock implementation if the output may print; " +
          "or remove the spy if nothing prints. A direct assignment becomes a vi.spyOn spy",
      ).toEqual([]);
    },
    SILENCER_SCAN_TIMEOUT_MS,
  );
});
