import { execFile } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { promisify } from "node:util";

import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

/**
 * `vitest-hygiene.mjs` is judged by running it: a real vitest, in a directory of its own, over
 * planted suites that each break or keep one of its rules.
 *
 * The module's whole subject is vitest's lifecycle (when a setup file is evaluated, when
 * `restoreMocks` restores, which hook runs last and whose failure an error thrown there becomes),
 * so a unit test of its functions would prove the functions and nothing about the part that can
 * be wrong. A planted suite is the only witness that sees what a package suite will see: a test
 * that failed, under its own name, with the message and the fix in the failure.
 *
 * Every planted test's title states its outcome: one that starts with "fails" must fail and one
 * that starts with "passes" must pass. The rule reads every title, so a planted case added
 * tomorrow is judged the moment it exists, and a guard that stopped firing turns its "fails"
 * cases green, which fails here by name. The messages are asserted separately, for the cases
 * whose value is the sentence a reader acts on.
 *
 * The directory lives under the system's temporary directory, outside the repository, so no gate
 * that walks the tree (`mock-paths-resolve.test.mjs`, the root config's own `include`) ever
 * mistakes a planted suite for a real one. It reaches this repository's `vitest` and `happy-dom`
 * through a `node_modules` link, and loads the module by its absolute path, exactly as a package
 * config loads it by a relative one.
 */

const ROOT = join(import.meta.dirname, "..", "..");
const MODULE = join(import.meta.dirname, "vitest-hygiene.mjs");
const VITEST = join(
  dirname(createRequire(import.meta.url).resolve("vitest/package.json")),
  "vitest.mjs",
);

/**
 * How long the planted run may take. It starts vitest, a worker per planted file and happy-dom
 * where a project asks for it, and `mountaya/platform`'s `make test` runs these suites
 * concurrently with its own; the ceiling catches a run that never ends, not a slow one.
 */
const RUN_TIMEOUT_MS = 120_000;

/** The happy-dom settings the module's failure message names, which a package config sets. */
const QUIET_HAPPY_DOM = {
  disableJavaScriptFileLoading: true,
  enableCSSFileLoading: false,
  enableIframePageLoading: false,
  handleDisabledFileLoadingAsSuccess: true,
  navigation: {
    disableChildFrameNavigation: true,
    disableChildPageNavigation: true,
  },
};

/** The flags and the module, as every config in the repository sets them. */
const hygiene = (provide) => ({
  provide: provide === undefined ? {} : { testHygiene: provide },
  restoreMocks: true,
  setupFiles: [MODULE],
  unstubEnvs: true,
  unstubGlobals: true,
});

/**
 * One planted project: the files under its own directory, the flags and the module, and the roots
 * Vite may read from, which include this repository, where the module and `node_modules` really
 * live: under happy-dom, Vite's client environment refuses a file outside `server.fs.allow`,
 * whose default is the workspace around the root, and the planted root has none.
 */
const project = (plantedRoot, name, test) => ({
  server: { fs: { allow: [plantedRoot, ROOT] } },
  test: { include: [`${name}/**/*.test.mjs`], name, ...test },
});

/** The planted config: one project per arrangement a config can choose. */
const plantedConfig = (plantedRoot) => ({
  test: {
    projects: [
      project(plantedRoot, "node", {
        environment: "node",
        ...hygiene({
          consoleAllowlist: {
            "node/allowlist.test.mjs excused noise":
              "A library prints it with no switch to stop it, and the fix that removes it " +
              "deletes this entry.",
            "node/allowlist.test.mjs a message nothing prints":
              "Planted stale, so the file fails naming it as an entry to delete.",
            "node/filtered.test.mjs printed only by the skipped test":
              "Planted in a file that skips a test, where staleness is not judged.",
            "node/scoped.test.mjs scoped noise":
              "Excused in scoped.test.mjs alone, and judged as a violation anywhere else.",
          },
        }),
      }),
      project(plantedRoot, "dom", { environment: "happy-dom", ...hygiene() }),
      project(plantedRoot, "dom-quiet", {
        environment: "happy-dom",
        environmentOptions: { happyDOM: { settings: QUIET_HAPPY_DOM } },
        ...hygiene(),
      }),
      project(plantedRoot, "console-off", {
        environment: "node",
        ...hygiene({ consoleGuard: false }),
      }),
      project(plantedRoot, "misconfigured-key", {
        environment: "node",
        ...hygiene({ consoleAllowlist: { "no-fragment": "Planted without a fragment." } }),
      }),
      project(plantedRoot, "misconfigured-option", {
        environment: "node",
        ...hygiene({ consoleAlowlist: {} }),
      }),
    ],
  },
});

/** The planted suites, by path from the planted root. */
const SUITES = {
  "console-off/quiet.test.mjs": `
import { expect, it } from "vitest";

it("passes console output and a process warning when the config turns the console half off", () => {
  console.error("printed on purpose");
  console.warn("printed on purpose");
  process.emitWarning("raised on purpose");
});

it("fails on the network when only the console half is off", async () => {
  await expect(fetch("https://api.example.test/console-off")).rejects.toThrow("reached for the network");
});
`,
  "dom-quiet/loading.test.mjs": `
import { expect, it } from "vitest";

it("passes an iframe, a stylesheet and a popup once the settings turn happy-dom's loading off", async () => {
  const frame = document.createElement("iframe");
  frame.src = "https://app.example.test/embed";
  document.body.append(frame);

  const sheet = document.createElement("link");
  sheet.rel = "stylesheet";
  sheet.href = "https://cdn.example.test/styles.css";
  document.head.append(sheet);

  window.open("https://popup.example.test/");

  await happyDOM.waitUntilComplete();
  frame.remove();
  sheet.remove();
  expect(document.body.children).toHaveLength(0);
});
`,
  "dom/late.test.mjs": `
import { it } from "vitest";

it("passes itself, while its file fails for what a document timer it left behind printed", () => {
  // A frame has a window of its own only where the settings let its page load.
  happyDOM.settings.enableIframePageLoading = true;
  const frame = document.createElement("iframe");
  document.body.append(frame);

  // happy-dom's own timer, which it counts as the document's work, and longer than one turn.
  frame.contentWindow.setTimeout(() => {
    console.warn("printed by a document timer the last test left behind");
  }, 20);
});
`,
  "dom/network.test.mjs": `
import { expect, it, vi } from "vitest";

it("fails on a relative fetch, which resolves to happy-dom's localhost origin", async () => {
  await fetch("/api/relative").catch(() => undefined);
});

it("fails on an XMLHttpRequest, refused when it opens", () => {
  const request = new XMLHttpRequest();

  expect(() => request.open("GET", "https://api.example.test/xhr")).toThrow(
    "XMLHttpRequest reached for the network: GET https://api.example.test/xhr",
  );
});

it("fails on a WebSocket under happy-dom", () => {
  expect(() => new WebSocket("wss://stream.example.test/dom")).toThrow("WebSocket reached for the network");
});

it("fails on an iframe happy-dom loads by itself, once a test lets frames load", async () => {
  happyDOM.settings.enableIframePageLoading = true;

  try {
    const frame = document.createElement("iframe");
    frame.src = "https://app.example.test/embed?itinerary_id=planted";
    document.body.append(frame);

    await happyDOM.waitUntilComplete();
    frame.remove();
  } finally {
    happyDOM.settings.enableIframePageLoading = false;
  }
});

it("fails on a stylesheet happy-dom loads by itself, once a test lets stylesheets load", async () => {
  happyDOM.settings.enableCSSFileLoading = true;

  try {
    const sheet = document.createElement("link");
    sheet.rel = "stylesheet";
    sheet.href = "https://cdn.example.test/planted.css";
    document.head.append(sheet);

    await happyDOM.waitUntilComplete();
    sheet.remove();
  } finally {
    happyDOM.settings.enableCSSFileLoading = false;
  }
});

it("fails on a script happy-dom loads in step with the parser, once a test lets scripts run", () => {
  happyDOM.settings.enableJavaScriptEvaluation = true;

  try {
    const script = document.createElement("script");
    script.src = "https://cdn.example.test/analytics.js";
    document.head.append(script);
  } finally {
    happyDOM.settings.enableJavaScriptEvaluation = false;
  }
});

it("fails on a popup happy-dom opens by itself", async () => {
  window.open("https://popup.example.test/planted");

  await happyDOM.waitUntilComplete();
});

it("fails on a beacon, which happy-dom sends past the global fetch", async () => {
  navigator.sendBeacon("https://beacon.example.test/planted", "payload");

  await happyDOM.waitUntilComplete();
});

it("passes a beacon the test stubbed", () => {
  const beacon = vi.spyOn(navigator, "sendBeacon").mockReturnValue(true);
  navigator.sendBeacon("https://beacon.example.test/stubbed", "payload");

  expect(beacon).toHaveBeenCalledOnce();
});

it("passes a data: fetch under happy-dom, which never leaves the machine", async () => {
  const response = await fetch("data:text/plain,planted");

  expect(await response.text()).toBe("planted");
});

it("passes a console.error the test declared under happy-dom", () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  console.error("declared under happy-dom");

  expect(error).toHaveBeenCalledWith("declared under happy-dom");
});
`,
  "misconfigured-key/any.test.mjs": `
import { it } from "vitest";

it("never runs, because the config's allowlist is malformed", () => undefined);
`,
  "misconfigured-option/any.test.mjs": `
import { it } from "vitest";

it("never runs, because the config names an option that does not exist", () => undefined);
`,
  "node/allowlist.test.mjs": `
import { it } from "vitest";

it("passes a message the allowlist excuses for this file", () => {
  console.error("an excused noise from a library, %s", "formatted");
});

it("fails on a message an entry keyed to another file excuses", () => {
  console.warn("scoped noise");
});
`,
  "node/console.test.mjs": `
import { afterEach, describe, expect, it, vi } from "vitest";

it("fails on an undeclared console.error", () => {
  console.error("undeclared error %s", "E1");
});

it("fails on an undeclared console.warn", () => {
  console.warn("undeclared warning");
});

it("fails on console.trace, which prints through console.error", () => {
  console.trace("traced");
});

it("passes a message the test declared with a silenced spy", () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  console.error("declared and silenced");

  expect(error).toHaveBeenCalledWith("declared and silenced");
});

it("passes a message the test declared with a spy that still prints", () => {
  const warn = vi.spyOn(console, "warn");
  console.warn("declared and printed");

  expect(warn).toHaveBeenCalledOnce();
});

it("passes console.log, console.info and console.debug, which are not judged", () => {
  console.log("log");
  console.info("info");
  console.debug("debug");
});

it("passes while its own spy owns console.error", () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  console.error("owned by the spy");
});

it("fails after the previous test's spy, which restoreMocks takes off", () => {
  console.error("after the spy");
});

it("passes while a direct assignment silences console.error", () => {
  console.error = () => undefined;
  console.error("silenced by assignment");
});

it("fails after the previous test's direct assignment, which the guard undoes", () => {
  console.error("after the assignment");
});

it("passes fake timers, which stay the test's own business", () => {
  vi.useFakeTimers();
  let fired = false;
  setTimeout(() => {
    fired = true;
  }, 1_000);
  vi.advanceTimersByTime(1_000);
  vi.useRealTimers();

  expect(fired).toBe(true);
});

describe("teardown", () => {
  afterEach(() => {
    console.error("printed while the test tears down");
  });

  it("fails on a message printed in the test's own afterEach", () => undefined);
});
`,
  "node/filtered.test.mjs": `
import { it } from "vitest";

it("passes with a stale entry, because a run that skips a test judges no staleness", () => undefined);

it.skip("is skipped, so the run is not complete", () => {
  console.error("printed only by the skipped test");
});
`,
  "node/late.test.mjs": `
import { it } from "vitest";

it("passes itself, while its file fails for what a timer it left behind printed", () => {
  setTimeout(() => {
    console.error("printed by a timer the last test left behind");
  }, 0);
});
`,
  "node/network.test.mjs": `
import { createServer } from "node:http";

import { expect, it, vi } from "vitest";

it("fails on a fetch the code under test swallows", async () => {
  await fetch("https://api.example.test/swallowed").catch(() => undefined);
});

it("fails on a fetch, whose rejection names the address and the fix", async () => {
  await expect(fetch("https://api.example.test/named", { method: "post" })).rejects.toThrow(
    'fetch reached for the network: POST https://api.example.test/named. Stub it for this test with vi.stubGlobal("fetch"',
  );
});

it("passes a fetch the test stubbed with vi.stubGlobal", async () => {
  vi.stubGlobal("fetch", async () => new Response("stubbed"));

  expect(await (await fetch("https://api.example.test/stubbed")).text()).toBe("stubbed");
});

it("fails on fetch after the previous test's stub, which unstubGlobals takes down", async () => {
  await fetch("https://api.example.test/after-stub").catch(() => undefined);
});

it("passes a fetch of the test's own that the code under test was handed", async () => {
  const own = async () => new Response("handed");
  const read = async (fetchImpl) => (await fetchImpl("https://api.example.test/handed")).text();

  expect(await read(own)).toBe("handed");
});

it("passes a data: fetch, which never leaves the machine", async () => {
  expect(await (await fetch("data:text/plain,local")).text()).toBe("local");
});

it("passes a server the suite listens on at 127.0.0.1", async () => {
  const server = createServer((_request, response) => response.end("loopback"));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

  try {
    const { port } = server.address();

    expect(await (await fetch(\`http://127.0.0.1:\${port}/\`)).text()).toBe("loopback");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

it("fails on localhost, which is a name and not a loopback address", async () => {
  await fetch("http://localhost:9/").catch(() => undefined);
});

it("fails on a WebSocket, refused when it is constructed", () => {
  expect(() => new WebSocket("wss://stream.example.test/node")).toThrow(
    "WebSocket reached for the network: wss://stream.example.test/node",
  );
});
`,
  "node/warning.test.mjs": `
import { EventEmitter } from "node:events";

import { expect, it, vi } from "vitest";

it("fails on an undeclared process warning, which the runtime prints past both console methods", () => {
  process.emitWarning("an undeclared warning W1");
});

it("fails on a warning the runtime raises by itself, a listener past an emitter's limit", () => {
  const emitter = new EventEmitter();
  emitter.setMaxListeners(1);
  emitter.on("tick", () => undefined);
  emitter.on("tick", () => undefined);
});

it("passes a process warning the test declared with a silenced spy", () => {
  const warned = vi.spyOn(process, "emitWarning").mockImplementation(() => undefined);
  process.emitWarning("declared and silenced", "DeprecationWarning");

  expect(warned).toHaveBeenCalledWith("declared and silenced", "DeprecationWarning");
});

it("fails on a process warning after the previous test's spy, which restoreMocks takes off", () => {
  process.emitWarning("after the spy", { type: "DeprecationWarning" });
});

it("passes while a direct assignment silences process.emitWarning", () => {
  process.emitWarning = () => undefined;
  process.emitWarning("silenced by assignment");
});

it("fails on a process warning after the previous test's direct assignment, which the guard undoes", () => {
  process.emitWarning(new RangeError("after the assignment"));
});
`,
  "node/after-all.test.mjs": `
import { afterAll, it } from "vitest";

afterAll(() => {
  console.error("printed in the file's own afterAll");
});

it("passes itself, while its file fails for what its own afterAll printed", () => undefined);
`,
  "node/outside.test.mjs": `
import { it } from "vitest";

console.error("printed while the file is collected");

it("passes itself, while its file fails for what printed outside it", () => undefined);
`,
  "node/scoped.test.mjs": `
import { it } from "vitest";

it("passes the allowlist entry keyed to its own file", () => {
  console.warn("scoped noise, excused here");
});
`,
};

/**
 * One planted run, read back from vitest's JSON report: every test by `file > title`, and every
 * file with the message a hook outside its tests failed it with.
 */
let run = null;
let plantedRoot = "";

/** The planted run's environment: this run's own, minus what marks a process as vitest's worker. */
const childEnvironment = () =>
  Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("VITEST")));

beforeAll(async () => {
  plantedRoot = mkdtempSync(join(tmpdir(), "vitest-hygiene-"));
  symlinkSync(join(ROOT, "node_modules"), join(plantedRoot, "node_modules"), "dir");
  writeFileSync(
    join(plantedRoot, "vitest.config.mjs"),
    `export default ${JSON.stringify(plantedConfig(plantedRoot), null, 2)};\n`,
  );

  for (const [path, source] of Object.entries(SUITES)) {
    mkdirSync(dirname(join(plantedRoot, path)), { recursive: true });
    writeFileSync(join(plantedRoot, path), source.trimStart());
  }

  const report = join(plantedRoot, "report.json");

  // The run exits non-zero by design (half its tests fail), so the exit code says nothing; the
  // report is the result, and its absence is the failure worth reporting, with what vitest said.
  const { stderr = "" } = await promisify(execFile)(
    process.execPath,
    [VITEST, "run", "--root", plantedRoot, "--reporter=json", `--outputFile=${report}`],
    { cwd: plantedRoot, env: childEnvironment(), maxBuffer: 64 * 1024 * 1024 },
  ).catch((error) => error);

  if (!existsSync(report)) {
    throw new Error(`the planted vitest run wrote no report. It printed:\n${stderr}`);
  }

  const json = JSON.parse(readFileSync(report, "utf8"));
  const base = realpathSync(plantedRoot);

  run = {
    files: Object.fromEntries(
      json.testResults.map((file) => [
        relative(base, realpathSync(file.name)),
        { message: file.message, status: file.status },
      ]),
    ),
    tests: Object.fromEntries(
      json.testResults.flatMap((file) =>
        file.assertionResults.map((test) => [
          `${relative(base, realpathSync(file.name))} > ${test.fullName}`,
          { failures: test.failureMessages.join("\n"), status: test.status },
        ]),
      ),
    ),
  };
}, RUN_TIMEOUT_MS);

afterAll(() => {
  if (plantedRoot !== "") {
    // The link first, so removing the directory can never walk into the real node_modules.
    unlinkSync(join(plantedRoot, "node_modules"));
    rmSync(plantedRoot, { force: true, recursive: true });
  }
});

/** The failure text of one planted test, which must exist. */
const failuresOf = (key) => {
  expect(run.tests, `the planted run has no test ${key}`).toHaveProperty([key]);

  return run.tests[key].failures;
};

describe("the planted run", () => {
  it("ran every planted file and read back its tests", () => {
    // Positive controls: a run that collected nothing, or a report read from the wrong place,
    // would pass every rule below by having nothing in it.
    expect(Object.keys(run.files).sort()).toEqual(Object.keys(SUITES).sort());
    expect(Object.keys(run.tests).filter((key) => / > fails /.test(key)).length).toBeGreaterThan(
      10,
    );
    expect(Object.keys(run.tests).filter((key) => / > passes /.test(key)).length).toBeGreaterThan(
      10,
    );
  });

  it("fails every test whose title says it fails, and passes every one whose title says it passes", () => {
    const wrong = Object.entries(run.tests)
      .filter(([key]) => / > (fails|passes) /.test(key))
      .filter(([key, { status }]) =>
        / > fails /.test(key) ? status !== "failed" : status !== "passed",
      )
      .map(
        ([key, { failures, status }]) =>
          `${key}: ${status}${failures === "" ? "" : `\n${failures}`}`,
      );

    expect(
      wrong,
      "a planted test ended the other way from what its title says: the guard it plants stopped " +
        "firing, or fires where it must not",
    ).toEqual([]);
  });
});

describe("a console failure", () => {
  it("quotes the message as it prints, names the method, and gives the fix", () => {
    const failures = failuresOf("node/console.test.mjs > fails on an undeclared console.error");

    expect(failures).toContain(
      "TestHygieneError: this test printed on console.error or console.warn",
    );
    expect(failures).toContain("console.error: undeclared error E1");
    expect(failures).toContain('vi.spyOn(console, "error").mockImplementation(() => {})');
    expect(failures).toContain("provide.testHygiene.consoleAllowlist");
  });

  it("names a process warning by its door and its name, at the line that raised it", () => {
    const own = failuresOf(
      "node/warning.test.mjs > fails on an undeclared process warning, which the runtime prints past both console methods",
    );

    expect(own).toContain("TestHygieneError: this test raised a process warning");
    expect(own).toContain("process.emitWarning: Warning: an undeclared warning W1");
    expect(own).toContain('vi.spyOn(process, "emitWarning")');
    expect(own).toMatch(/at .*node\/warning\.test\.mjs:\d+:\d+/);

    // The runtime's own warning is named as the runtime names it, and each form of the call
    // keeps its name: a type in the options, and an Error's own.
    expect(
      failuresOf(
        "node/warning.test.mjs > fails on a warning the runtime raises by itself, a listener past an emitter's limit",
      ),
    ).toContain("process.emitWarning: MaxListenersExceededWarning: ");
    expect(
      failuresOf(
        "node/warning.test.mjs > fails on a process warning after the previous test's spy, which restoreMocks takes off",
      ),
    ).toContain("process.emitWarning: DeprecationWarning: after the spy");
    expect(
      failuresOf(
        "node/warning.test.mjs > fails on a process warning after the previous test's direct assignment, which the guard undoes",
      ),
    ).toContain("process.emitWarning: RangeError: after the assignment");
  });

  it("points its stack at the line that printed, not at the guard", () => {
    const failures = failuresOf("node/console.test.mjs > fails on an undeclared console.warn");

    expect(failures).toMatch(/at .*node\/console\.test\.mjs:\d+:\d+/);
    expect(failures).not.toContain("vitest-hygiene.mjs");
  });

  it("belongs to the test whose teardown printed it", () => {
    expect(
      failuresOf(
        "node/console.test.mjs > teardown fails on a message printed in the test's own afterEach",
      ),
    ).toContain("console.error: printed while the test tears down");
  });

  it("fails the file for what its own afterAll printed, because the module's afterAll runs last", () => {
    expect(run.files["node/after-all.test.mjs"]?.status).toBe("failed");
    expect(run.files["node/after-all.test.mjs"]?.message).toContain(
      "console.error: printed in the file's own afterAll",
    );
  });

  it("fails the file for what a timer the last test left behind printed, one turn later", () => {
    // vitest runs a synchronous test and every hook after it without yielding to the event
    // loop, so this timer fires only because the module's afterAll waits a turn before judging.
    expect(run.files["node/late.test.mjs"]?.status).toBe("failed");
    expect(run.files["node/late.test.mjs"]?.message).toContain(
      "console.error: printed by a timer the last test left behind",
    );
    expect(run.files["node/late.test.mjs"]?.message).toContain(
      "from something a test left running after its last test finished",
    );
  });

  it("fails the file for what the document's own pending work printed, turns after the last test", () => {
    expect(run.files["dom/late.test.mjs"]?.status).toBe("failed");
    expect(run.files["dom/late.test.mjs"]?.message).toContain(
      "console.warn: printed by a document timer the last test left behind",
    );
  });

  it("fails the file, outside any test, for what printed while it was collected", () => {
    expect(run.files["node/outside.test.mjs"]?.status).toBe("failed");
    expect(run.files["node/outside.test.mjs"]?.message).toContain(
      "this file printed on console.error or console.warn outside any test",
    );
    expect(run.files["node/outside.test.mjs"]?.message).toContain(
      "console.error: printed while the file is collected",
    );
  });
});

describe("the allowlist", () => {
  it("excuses its own file's message, silenced, and fails a file whose entry matched nothing", () => {
    expect(
      run.tests["node/allowlist.test.mjs > passes a message the allowlist excuses for this file"]
        ?.status,
    ).toBe("passed");
    expect(run.files["node/allowlist.test.mjs"]?.message).toContain(
      '"node/allowlist.test.mjs a message nothing prints"',
    );
    expect(run.files["node/allowlist.test.mjs"]?.message).toContain("Delete each");
    expect(run.files["node/allowlist.test.mjs"]?.message).not.toContain("excused noise");
  });

  it("judges no staleness in a run that skipped a test, and none in a file whose entry matched", () => {
    expect(run.files["node/filtered.test.mjs"]?.status).toBe("passed");
    expect(run.files["node/scoped.test.mjs"]?.status).toBe("passed");
  });

  it("refuses a malformed key or an unknown option before a test runs", () => {
    expect(run.files["misconfigured-key/any.test.mjs"]?.status).toBe("failed");
    expect(run.files["misconfigured-key/any.test.mjs"]?.message).toContain(
      'provide.testHygiene.consoleAllowlist has the key "no-fragment"',
    );
    expect(run.files["misconfigured-option/any.test.mjs"]?.status).toBe("failed");
    expect(run.files["misconfigured-option/any.test.mjs"]?.message).toContain(
      "provide.testHygiene has no option named consoleAlowlist",
    );
  });
});

describe("a network failure", () => {
  it("names each request and the fix, even when the code under test swallowed the refusal", () => {
    const failures = failuresOf(
      "node/network.test.mjs > fails on a fetch the code under test swallows",
    );

    expect(failures).toContain("this test reached for the network, which no test may do");
    expect(failures).toContain("fetch GET https://api.example.test/swallowed");
    expect(failures).toContain('vi.stubGlobal("fetch", ...)');
    expect(failures).toContain("127.0.0.1 or [::1] is not the network");
  });

  it("resolves a relative address against happy-dom's origin", () => {
    expect(
      failuresOf(
        "dom/network.test.mjs > fails on a relative fetch, which resolves to happy-dom's localhost origin",
      ),
    ).toContain("fetch GET http://localhost:3000/api/relative");
  });

  it("refuses a script the document fetches in step with the parser, as a load of happy-dom's own", () => {
    const failures = failuresOf(
      "dom/network.test.mjs > fails on a script happy-dom loads in step with the parser, once a test lets scripts run",
    );

    expect(failures).toContain("this test reached for the network");
    expect(failures).toContain("happy-dom GET https://cdn.example.test/analytics.js");
    expect(failures).toContain("disableJavaScriptFileLoading");
    // Answered here with an empty file, so happy-dom reports no failed request of its own.
    expect(failures).not.toContain("printed on console.error");
  });

  it("names the happy-dom settings when the document loads something by itself", () => {
    const failures = failuresOf(
      "dom/network.test.mjs > fails on an iframe happy-dom loads by itself, once a test lets frames load",
    );

    expect(failures).toContain("happy-dom GET https://app.example.test/embed?itinerary_id=planted");
    expect(failures).toContain("navigation.disableChildFrameNavigation");
    expect(failures).toContain("enableCSSFileLoading");
  });
});
