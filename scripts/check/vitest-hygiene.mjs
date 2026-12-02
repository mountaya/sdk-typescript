import { fileURLToPath } from "node:url";
import { format } from "node:util";

import { afterAll, beforeEach, expect, inject, vi } from "vite-plus/test";

/**
 * The setup module every vitest config in this repository loads, and what it makes a test fail on
 * that no assertion in the test would.
 *
 * A suite that passes while it prints a warning, or while it asks a real host for a resource,
 * proves less than it says. The warning is usually a defect the test rendered and nobody read: an
 * update outside `act`, a key missing from a list, a prop React refused. The request answers
 * differently on every machine: a lookup that fails offline, a host that answers in CI and not on
 * a train, a body the test never pinned. Neither fails a run by itself, so both scroll past in
 * stderr, and a stderr nobody reads hides the next one as well.
 *
 * ## What fails a test
 *
 * 1. Output on `console.error` or `console.warn` that the test did not declare. `console.trace`
 *    and `console.assert` print through them and count as them; `log`, `info` and `debug`
 *    are not judged. A process warning counts with them: `process.emitWarning` is the door a
 *    deprecation, a listener past an emitter's limit and an experimental API leave by, and the
 *    runtime writes one to stderr itself, past both console methods.
 * 2. A request that would leave the machine. `fetch`, and `XMLHttpRequest`, `WebSocket` and
 *    `EventSource` where the environment defines them, refuse an `http`, `https`, `ws` or `wss`
 *    address with an error naming it. happy-dom's own loading (an iframe's page, a stylesheet, a
 *    script, a popup, a beacon) is caught through its fetch interceptor and answered with an
 *    empty body. Every refusal is recorded as well as thrown, so a caller that swallows it (a
 *    retry loop, an error boundary, a `.catch` that renders "offline") still fails the test.
 * 3. Nothing else. Timers, randomness, dates and the DOM a test leaves behind are each test's
 *    own business, and a guard that reached for them would be a second test framework.
 *
 * An address in `127.0.0.0/8` or `[::1]` is not the network: it is a server the suite started on
 * this machine, which is the double `tests/consumer/client/server.ts` exists to be. `localhost`
 * is a name rather than an address, and it is happy-dom's default origin, so a relative
 * `fetch("/x")` under happy-dom resolves to it and is refused rather than dialled.
 *
 * ## Declaring an expected message
 *
 * A test that expects a message spies on the method, silences it, and asserts on the spy:
 *
 *     const error = vi.spyOn(console, "error").mockImplementation(() => {});
 *     render(<Boom />);
 *     expect(error).toHaveBeenCalledWith(expect.stringContaining("the view is broken"));
 *
 * While a `vi.spyOn` spy sits on the method, the test owns everything printed through it, in the
 * test body and in its hooks alike. Nothing is recorded; a spy with no mock implementation still
 * prints, because it calls through to the guard. `restoreMocks` takes the spy off before the next
 * test, so a declaration lasts one test. A process warning is declared the same way, by a spy
 * on `process.emitWarning`.
 *
 * A spy that silences owns the messages nobody expected as well, so the test asserts on it: the spy
 * is held under a name an `expect` in the same file reads. `scripts/check/test-hygiene.test.mjs`
 * holds every test file to that, and to assigning neither a console method nor
 * `process.emitWarning` directly.
 *
 * A spy rather than an exported helper, because a helper is an import, and a package test reaching
 * this file would be a relative path out of its package: outside the `rootDir` its
 * `tsconfig.test.json` compiles, into a `.mjs` its strict compiler has no types for. The spy is
 * vitest's own API, the packages already use it this way, and it needs no import at all.
 *
 * ## The allowlist a config passes in
 *
 * Noise no test can remove yet (a library warning with no switch, a defect another change owns)
 * goes in the config, through vitest's `provide`:
 *
 *     provide: {
 *       testHygiene: {
 *         consoleAllowlist: {
 *           "src/probe/components/Probe.test.tsx flushSync was called from inside a lifecycle":
 *             "Mantine's popover flushes inside a layout effect. The fix that stops the flush " +
 *             "deletes this entry.",
 *         },
 *       },
 *     },
 *
 * A key is the test file's path from the config's root, a space, and a fragment of the message,
 * matched as plain text against the message as it prints (arguments substituted into the format
 * string). A value is a sentence naming the change that removes the entry. A matching message is
 * silenced. An entry that matches nothing in a run of its file where every test ran fails that
 * file as stale, so the list only shrinks. A run filtered to some of a file's tests judges no
 * staleness in it, because the test that prints may be one the filter skipped.
 *
 * `testHygiene.consoleGuard: false` turns the console half off for a whole config, process warnings
 * included. No config of this repository does: `scripts/check/test-hygiene.test.mjs` refuses one
 * that turns it off, and holds every allowlist to the shape above.
 *
 * ## Where it sits in vitest's lifecycle
 *
 * The guards are installed when this file is evaluated, which vitest does once per test file,
 * before it imports the file, so the code under test only ever sees them. Every guard is a plain
 * function or class assigned in place, never a `vi.spyOn` spy or a `vi.stubGlobal` stub. The
 * runner calls `vi.restoreAllMocks()`, `vi.unstubAllGlobals()` and `vi.unstubAllEnvs()` before
 * every test when `restoreMocks`, `unstubGlobals` and `unstubEnvs` are on, and a guard made of
 * either would come down with the first of them. A test's own spy or stub wraps the guard instead,
 * and restoring it puts the guard back.
 *
 * The first `beforeEach` of every test is this file's, because a setup file registers its hooks
 * before the test file registers any. It re-asserts every guard, which undoes the one replacement
 * the flags cannot see (a direct assignment such as `console.error = vi.fn()` in an earlier
 * test), and opens the test's window. The window closes in an `onTestFinished` callback registered
 * there, which the runner calls after every `afterEach` hook, every cleanup a `beforeEach`
 * returned, and every `onTestFinished` callback the test registered itself, so a warning printed
 * while a test tears down belongs to that test. An error thrown there fails that test under its
 * own name, quoting what it printed or requested, pointing at the line that did, and naming the
 * fix.
 *
 * What arrives outside every window (while the file is collected, in a `beforeAll` or `afterAll`
 * hook, or from something a test left running) fails the file from this file's `afterAll` hook,
 * which runs after the test file's own under vitest's default `sequence.hooks`, since `afterAll`
 * hooks run in reverse order of registration. A window is a span of time rather than an owner: a
 * timer one test starts that fires while a later test runs is judged in the later test's window,
 * and the stack its failure quotes names the line that printed.
 *
 * Before it judges, that hook drains what the file left pending, because vitest runs a file's
 * synchronous tests and hooks without yielding to the event loop, and a timer the last test
 * started would otherwise fire after the judging, printed and never failed. The drain waits one
 * turn of the event loop, on a timer taken when this file is evaluated so that a test's fake
 * timers cannot hold it, which runs every timer a test scheduled for the next turn: a component
 * library deferring a warning past a render is that kind. Under happy-dom it also waits for the
 * document's own pending work (animation frames, loads, the document's timers) for at most
 * {@link DRAIN_BOUND_MS}. What arrives after the drain is not judged, because nothing of the file
 * is left running to fail: a timer longer than one turn, or document work that outlasts the
 * bound. A test that starts such a timer owns stopping it.
 */

/** The error this module raises, so a failure it causes is recognisable by name. */
class TestHygieneError extends Error {
  name = "TestHygieneError";
}

/** The console methods whose output fails a test. */
const CONSOLE_METHODS = ["error", "warn"];

/** The schemes that leave the machine. */
const NETWORK_PROTOCOLS = new Set(["http:", "https:", "ws:", "wss:"]);

/** The loopback addresses a suite's own server listens on, as `URL#hostname` spells them. */
const LOOPBACK = /^(?:127(?:\.\d{1,3}){3}|\[::1\])$/;

/** The options a config may pass under `provide.testHygiene`. */
const OPTION_NAMES = ["consoleAllowlist", "consoleGuard"];

/** The shortest reason an allowlist entry may give: a label is not a sentence. */
const MIN_REASON_LENGTH = 30;

/** How much of a message a failure quotes: its first line, cut to this many characters. */
const QUOTE_LENGTH = 240;

/** How many stack frames a call site keeps: enough to climb out of React into the test file. */
const CALL_SITE_FRAMES = 60;

/**
 * How long the file's closing drain waits for happy-dom's own pending work before it judges the
 * file anyway, in milliseconds.
 *
 * A document settles within a few milliseconds when nothing keeps it busy. One that never
 * settles (an animation loop a test left running, or a request's timeout, which happy-dom's
 * `AbortSignal.timeout` counts as the document's own work) costs its file this much once, and a
 * warning its work prints later than this goes unjudged.
 */
const DRAIN_BOUND_MS = 500;

/**
 * The runtime's timers as this file finds them when it is evaluated, before any test of the file
 * runs, so a test that leaves `vi.useFakeTimers()` installed cannot stop the closing drain from
 * ending.
 */
const REAL_TIMERS = {
  clearTimeout: globalThis.clearTimeout.bind(globalThis),
  setTimeout: globalThis.setTimeout.bind(globalThis),
};

/** The fix a console failure names. */
const CONSOLE_FIX =
  "Remove the cause. A test that expects a message declares it: it spies on the method, " +
  'silences it and asserts on the spy, as in vi.spyOn(console, "error").mockImplementation(' +
  '() => {}), or vi.spyOn(process, "emitWarning") for a process warning. Noise no test can ' +
  "remove yet goes in the config's " +
  "provide.testHygiene.consoleAllowlist, keyed by the test file and a fragment of the message, " +
  "and valued by a sentence naming the change that removes it.";

/** The fix a refused request names. */
const NETWORK_FIX =
  'Stub it for this test with vi.stubGlobal("fetch", ...) in the test or its beforeEach, or ' +
  "hand the code under test a fetch of its own (the client takes a fetch option). A server " +
  "the suite listens on at 127.0.0.1 or [::1] is not the network.";

/** The fix a request happy-dom made by itself names: the settings that stop it starting. */
const HAPPY_DOM_FIX =
  "happy-dom requested it by itself: an iframe's page, a stylesheet, a script, a popup or a " +
  "beacon. Turn that loading off in the config, with environmentOptions.happyDOM.settings " +
  "setting disableJavaScriptFileLoading and handleDisabledFileLoadingAsSuccess to true, " +
  "enableCSSFileLoading and enableIframePageLoading to false, and " +
  "navigation.disableChildFrameNavigation and navigation.disableChildPageNavigation to true. " +
  "A beacon has no setting: stub " +
  "navigator.sendBeacon in the test that sends one.";

/** The fix a stale allowlist entry names. */
const STALE_FIX =
  "Delete each: the message it names does not print, and an entry with nothing to excuse is a " +
  "sentence nobody can check.";

/** Who a window's violations belong to, and when, in the words each failure heading uses. */
const WHERE = {
  file: {
    subject: "this file",
    when:
      " outside any test (while it was collected, in a beforeAll or afterAll hook, or from " +
      "something a test left running after its last test finished)",
  },
  test: { subject: "this test", when: "" },
};

/** This file, whose frames a call site leaves out: they are the guard, never the caller. */
const SELF = fileURLToPath(import.meta.url);

/**
 * The key a guard keeps the value it replaced under.
 *
 * A registered symbol, so a second evaluation of this file in the same globals (vitest evaluates
 * a setup file again for every test file, into the same worker under `isolate: false`) wraps the
 * original rather than the first evaluation's guard.
 */
const ORIGINAL = Symbol.for("mountaya.vitest-hygiene.original");

/** The value a guard replaced, or the value itself when it is no guard of this file's. */
const unwrap = (value) =>
  typeof value === "function" && Object.hasOwn(value, ORIGINAL) ? value[ORIGINAL] : value;

/** Whether a reason reads as a sentence rather than a label. */
const isSentence = (reason) =>
  typeof reason === "string" && reason.length >= MIN_REASON_LENGTH && reason.endsWith(".");

/**
 * The options a config passed, validated, so a typo fails the file that reads it rather than
 * turning a rule off in silence.
 */
const readOptions = (provided) => {
  if (provided === undefined) {
    return { allowlist: [], consoleGuard: true };
  }

  if (typeof provided !== "object" || provided === null || Array.isArray(provided)) {
    throw new TestHygieneError(
      "provide.testHygiene is an object with consoleAllowlist and consoleGuard, or absent.",
    );
  }

  const unknown = Object.keys(provided).filter((name) => !OPTION_NAMES.includes(name));
  if (unknown.length > 0) {
    throw new TestHygieneError(
      `provide.testHygiene has no option named ${unknown.join(" or ")}. The options are ` +
        `${OPTION_NAMES.join(" and ")}.`,
    );
  }

  const { consoleAllowlist = {}, consoleGuard = true } = provided;

  if (typeof consoleGuard !== "boolean") {
    throw new TestHygieneError("provide.testHygiene.consoleGuard is true or false.");
  }

  if (
    typeof consoleAllowlist !== "object" ||
    consoleAllowlist === null ||
    Array.isArray(consoleAllowlist)
  ) {
    throw new TestHygieneError(
      "provide.testHygiene.consoleAllowlist maps a key to a sentence: an object, not a list.",
    );
  }

  const allowlist = Object.entries(consoleAllowlist).map(([key, reason]) => {
    const space = key.indexOf(" ");
    const file = space === -1 ? key : key.slice(0, space);
    const fragment = space === -1 ? "" : key.slice(space + 1);

    if (file === "" || fragment.trim() === "") {
      throw new TestHygieneError(
        `provide.testHygiene.consoleAllowlist has the key "${key}". A key is the test file's ` +
          "path from the config's root, a space, and a fragment of the message it excuses.",
      );
    }

    if (!isSentence(reason)) {
      throw new TestHygieneError(
        `provide.testHygiene.consoleAllowlist["${key}"] needs a reason, not a label: a ` +
          "sentence naming the change that removes the entry.",
      );
    }

    return { file, fragment, key };
  });

  return { allowlist, consoleGuard };
};

/** The options this file's config passed, read once per test file. */
const OPTIONS = readOptions(inject("testHygiene"));

/** What arrived in one window: the running test's, or the file's own outside every test. */
const newWindow = () => ({ console: [], network: [] });

/** What this file's run has seen so far. */
const state = {
  /** The file task, known from the first test's `beforeEach`. */
  file: null,
  /** The allowlist keys some message matched in this file's run. */
  hits: new Set(),
  /** What arrived outside every test's window. */
  outside: newWindow(),
  /** The running test's window, or null between tests. */
  window: null,
};

/** The frames above this file at the moment of a violation: where it came from. */
const callSite = () => {
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = CALL_SITE_FRAMES;
  const { stack = "" } = new Error();
  Error.stackTraceLimit = limit;

  return stack
    .split("\n")
    .filter((line) => line.startsWith("    at ") && !line.includes(SELF))
    .join("\n");
};

/** Records one violation in the window it happened in. */
const record = (kind, entry) => {
  (state.window ?? state.outside)[kind].push(entry);
};

/**
 * The allowlist entry that excuses a message printed by a file, or undefined.
 *
 * `file` is the root-relative name vitest gives the file, or its absolute path when no test has
 * run to say the name; a key's path is equal to the first and a suffix of the second.
 */
const excuseFor = (file, text) =>
  OPTIONS.allowlist.find(
    (entry) =>
      (file === entry.file || file.endsWith(`/${entry.file}`)) && text.includes(entry.fragment),
  );

/** A console call's arguments as the console prints them, whatever they are. */
const render = (args) => {
  try {
    return format(...args);
  } catch {
    // An argument whose inspection throws (a revoked proxy, a getter that throws) still has to
    // be judged, and the guard must never be what breaks the code that printed it.
    return args.map((arg) => typeof arg).join(" ");
  }
};

/**
 * A guard for one console method.
 *
 * A message reached through a `vi.spyOn` spy on the method is the test's: the spy's mock
 * implementation decided what to do with it or, having none, called through to here, and either
 * way the test declared it. Anything else is judged, and still printed, so the output a failure
 * quotes is there to read in full.
 */
const guardConsole = (method) => {
  const original = unwrap(console[method]);

  const guard = function (...args) {
    const current = console[method];
    if (current !== guard && vi.isMockFunction(current)) {
      return Reflect.apply(original, this, args);
    }

    const text = render(args);
    const file = state.file?.name;
    const excuse = file === undefined ? undefined : excuseFor(file, text);

    if (excuse !== undefined) {
      state.hits.add(excuse.key);

      return undefined;
    }

    record("console", { stack: callSite(), text, through: `console.${method}` });

    return Reflect.apply(original, this, args);
  };

  guard[ORIGINAL] = original;

  return guard;
};

/** The name a failure gives the door a process warning leaves by. */
const WARNING_DOOR = "process.emitWarning";

/**
 * A process warning as the runtime prints it: its name, then its message. `process.emitWarning`
 * takes the warning as an Error or as a string, with its name in the second argument or in that
 * argument's `type`.
 */
const renderWarning = (warning, options) => {
  if (warning instanceof Error) {
    return `${warning.name}: ${warning.message}`;
  }

  const type = typeof options === "string" ? options : options?.type;

  return `${typeof type === "string" ? type : "Warning"}: ${String(warning)}`;
};

/**
 * A guard for `process.emitWarning`, on the terms {@link guardConsole} states for a console
 * method: a warning reached through a `vi.spyOn` spy is the test's, a warning the allowlist
 * excuses is silenced, and anything else is judged and still emitted.
 */
const guardWarning = () => {
  const original = unwrap(process.emitWarning);

  const guard = function emitWarning(...args) {
    const current = process.emitWarning;
    if (current !== guard && vi.isMockFunction(current)) {
      return Reflect.apply(original, this, args);
    }

    const text = renderWarning(...args);
    const file = state.file?.name;
    const excuse = file === undefined ? undefined : excuseFor(file, text);

    if (excuse !== undefined) {
      state.hits.add(excuse.key);

      return undefined;
    }

    record("console", { stack: callSite(), text, through: WARNING_DOOR });

    return Reflect.apply(original, this, args);
  };

  guard[ORIGINAL] = original;

  return guard;
};

/** The address a `fetch` input names: a string, a URL, or a Request's `url`. */
const addressOf = (input) =>
  typeof input === "object" && input !== null && typeof input.url === "string"
    ? input.url
    : String(input);

/**
 * An address resolved the way the environment resolves it, or null when it resolves to nothing
 * (the real API then rejects it with its own error, which is the test's to see).
 */
const resolveTarget = (address) => {
  try {
    return new URL(address, globalThis.location?.href);
  } catch {
    return null;
  }
};

/** Whether a resolved address leaves the machine. */
const reachesNetwork = (target) =>
  target !== null && NETWORK_PROTOCOLS.has(target.protocol) && !LOOPBACK.test(target.hostname);

/** Records a refused request and returns the error its caller receives. */
const refuse = (api, request, fix) => {
  record("network", { api, fix, request, stack: callSite() });

  return new TestHygieneError(`${api} reached for the network: ${request}. ${fix}`);
};

/** The method a `fetch` call names, upper-cased, and GET when it names none, as fetch does. */
const methodOf = (input, init) =>
  String(
    init?.method ??
      (typeof input === "object" && input !== null && typeof input.method === "string"
        ? input.method
        : "GET"),
  ).toUpperCase();

/** A guard for `fetch`: a network address rejects, anything else (`data:`, `blob:`) passes. */
const guardFetch = (original) => {
  const guard = function fetch(...args) {
    const [input, init] = args;
    const target = resolveTarget(addressOf(input));

    if (reachesNetwork(target)) {
      return Promise.reject(
        refuse("fetch", `${methodOf(input, init)} ${target.href}`, NETWORK_FIX),
      );
    }

    return Reflect.apply(original, this, args);
  };

  guard[ORIGINAL] = original;

  return guard;
};

/** A guard for `XMLHttpRequest`: `open` refuses a network address before anything is sent. */
const guardXMLHttpRequest = (Original) => {
  class XMLHttpRequest extends Original {
    open(method, url, ...rest) {
      const target = resolveTarget(String(url));

      if (reachesNetwork(target)) {
        throw refuse(
          "XMLHttpRequest",
          `${String(method).toUpperCase()} ${target.href}`,
          NETWORK_FIX,
        );
      }

      return super.open(method, url, ...rest);
    }
  }

  XMLHttpRequest[ORIGINAL] = Original;

  return XMLHttpRequest;
};

/** A guard for a class whose constructor opens a connection: `WebSocket`, `EventSource`. */
const guardConnection = (api, Original) => {
  const Guard = class extends Original {
    constructor(url, ...rest) {
      const target = resolveTarget(String(url));

      if (reachesNetwork(target)) {
        throw refuse(api, target.href, NETWORK_FIX);
      }

      super(url, ...rest);
    }
  };

  Object.defineProperty(Guard, "name", { value: api });
  Guard[ORIGINAL] = Original;

  return Guard;
};

/** The network globals this environment defines, each with the guard that replaces it. */
const networkGuards = () => {
  const guards = {};
  const fetchOriginal = unwrap(globalThis.fetch);

  if (typeof fetchOriginal === "function") {
    guards.fetch = guardFetch(fetchOriginal);
  }

  const xhrOriginal = unwrap(globalThis.XMLHttpRequest);
  if (typeof xhrOriginal === "function") {
    guards.XMLHttpRequest = guardXMLHttpRequest(xhrOriginal);
  }

  for (const api of ["WebSocket", "EventSource"]) {
    const original = unwrap(globalThis[api]);

    if (typeof original === "function") {
      guards[api] = guardConnection(api, original);
    }
  }

  return guards;
};

/**
 * happy-dom's fetch interceptor, which sees every request the document makes by itself: an
 * iframe's page, a stylesheet, a script, a popup, `navigator.sendBeacon`. The settings that
 * {@link HAPPY_DOM_FIX} names stop those requests from starting; this catches one they let
 * through, records it, and answers it with an empty body, so nothing leaves the machine and
 * happy-dom prints nothing of its own about it.
 *
 * It has two halves because happy-dom fetches two ways. A script with no `async` and no `defer`
 * is fetched in step with the parser, from a process of its own that no global of this one
 * guards, and only the synchronous half sees that request before it leaves.
 */
const happyDomInterceptor = {
  beforeAsyncRequest: async ({ request, window: page }) => {
    const target = resolveTarget(request.url);

    if (!reachesNetwork(target)) {
      return undefined;
    }

    refuse("happy-dom", `${request.method} ${target.href}`, HAPPY_DOM_FIX);

    return new page.Response("", { status: 200 });
  },
  beforeSyncRequest: ({ request, window: page }) => {
    const target = resolveTarget(request.url);

    if (!reachesNetwork(target)) {
      return undefined;
    }

    refuse("happy-dom", `${request.method} ${target.href}`, HAPPY_DOM_FIX);

    // The shape happy-dom's synchronous fetch answers with: an empty body, read as an empty file.
    return {
      body: null,
      headers: new page.Headers(),
      ok: true,
      redirected: false,
      status: 200,
      statusText: "OK",
      url: target.href,
    };
  },
};

/** The console guards, or none when the config turned the console half off. */
const consoleGuards = OPTIONS.consoleGuard
  ? Object.fromEntries(CONSOLE_METHODS.map((method) => [method, guardConsole(method)]))
  : {};

/** The guard for process warnings, which the console half holds, or none when it is off. */
const warningGuard =
  OPTIONS.consoleGuard && typeof globalThis.process?.emitWarning === "function"
    ? guardWarning()
    : null;

/** The network guards, for the globals this environment defines. */
const globalGuards = networkGuards();

/** happy-dom's live browser settings, present only under the happy-dom environment. */
const happyDomSettings = globalThis.happyDOM?.settings;

/** Puts every guard in place, leaving alone any that already is. */
const install = () => {
  for (const [method, guard] of Object.entries(consoleGuards)) {
    if (console[method] !== guard) {
      console[method] = guard;
    }
  }

  if (warningGuard !== null && process.emitWarning !== warningGuard) {
    process.emitWarning = warningGuard;
  }

  for (const [name, guard] of Object.entries(globalGuards)) {
    if (globalThis[name] !== guard) {
      globalThis[name] = guard;
    }
  }

  if (happyDomSettings?.fetch !== undefined) {
    happyDomSettings.fetch.interceptor = happyDomInterceptor;
  }
};

install();

/** The first line of a message, cut short: enough to recognise it, never a page of stack. */
const quote = (text) => {
  const [line = ""] = text.split("\n");

  return line.length > QUOTE_LENGTH ? `${line.slice(0, QUOTE_LENGTH)}...` : line;
};

/** Each distinct line once, with how often it happened when that was more than once. */
const tally = (lines) => {
  const counts = new Map();

  for (const line of lines) {
    counts.set(line, (counts.get(line) ?? 0) + 1);
  }

  return [...counts].map(([line, count]) =>
    count > 1 ? `${line} (${String(count)} times)` : line,
  );
};

/** The sections a window's violations fail with, each naming its own fix. */
const sectionsOf = (seen, { subject, when }) => {
  const sections = [];

  // One section a door, so a failure says which of the two the output left by.
  for (const [warned, heading] of [
    [false, `${subject} printed on console.error or console.warn${when} without declaring it:`],
    [true, `${subject} raised a process warning${when} without declaring it:`],
  ]) {
    const entries = seen.console.filter(({ through }) => (through === WARNING_DOOR) === warned);

    if (entries.length > 0) {
      sections.push({
        fix: CONSOLE_FIX,
        heading,
        lines: tally(entries.map(({ text, through }) => `${through}: ${quote(text)}`)),
        stack: entries[0]?.stack ?? "",
      });
    }
  }

  for (const fix of new Set(seen.network.map((entry) => entry.fix))) {
    const entries = seen.network.filter((entry) => entry.fix === fix);

    sections.push({
      fix,
      heading: `${subject} reached for the network${when}, which no test may do:`,
      lines: tally(entries.map(({ api, request }) => `${api} ${request}`)),
      stack: entries[0]?.stack ?? "",
    });
  }

  return sections;
};

/**
 * One error holding every section, rather than an `AggregateError` of one per section: the JSON
 * reporter keeps only an aggregate's first member as a file's message, and a failure that shows
 * half of itself reads as fixed once that half is.
 *
 * Its stack is the call site of the first violation, so the reporter's code frame points at the
 * line that printed or requested rather than at this file.
 */
const failureOf = (sections) => {
  const message = sections
    .map(({ fix, heading, lines }) =>
      [heading, ...lines.map((line) => `  ${line}`), fix].join("\n"),
    )
    .join("\n\n");
  const error = new TestHygieneError(message);
  const stack = sections.find((section) => section.stack !== "")?.stack;

  if (stack !== undefined) {
    error.stack = `${error.name}: ${message}\n${stack}`;
  }

  return error;
};

/** Every test in a suite, through nested `describe` blocks. */
const testsIn = (suite) =>
  suite.tasks.flatMap((task) => (task.type === "suite" ? testsIn(task) : [task]));

/**
 * Lets what the file left pending run before its outside window is judged: one turn of the event
 * loop, then, under happy-dom, the document's own pending work for at most
 * {@link DRAIN_BOUND_MS}. The lifecycle section of the module header says what that catches and
 * what it cannot.
 */
const drain = async () => {
  await new Promise((resolve) => {
    REAL_TIMERS.setTimeout(resolve, 0);
  });

  const settled = globalThis.happyDOM?.waitUntilComplete?.();
  if (settled === undefined) {
    return;
  }

  let bound;
  await Promise.race([
    // happy-dom rejects only when its own debug tracing stops waiting, which the bound does here.
    settled.catch(() => undefined),
    new Promise((resolve) => {
      bound = REAL_TIMERS.setTimeout(resolve, DRAIN_BOUND_MS);
    }),
  ]);
  REAL_TIMERS.clearTimeout(bound);
};

beforeEach((context) => {
  install();
  state.file = context.task.file;

  const opened = newWindow();
  state.window = opened;

  context.onTestFinished(() => {
    if (state.window === opened) {
      state.window = null;
    }

    const sections = sectionsOf(opened, WHERE.test);
    if (sections.length > 0) {
      throw failureOf(sections);
    }
  });
});

afterAll(async () => {
  await drain();

  // A file whose every test was filtered out never told a hook its name, so its path stands in.
  const file = state.file?.name ?? expect.getState().testPath ?? "";

  // A message that arrived before the first test had no file name to look its excuse up by.
  state.outside.console = state.outside.console.filter(({ text }) => {
    const excuse = excuseFor(file, text);

    if (excuse !== undefined) {
      state.hits.add(excuse.key);
    }

    return excuse === undefined;
  });

  const sections = sectionsOf(state.outside, WHERE.file);

  // Staleness is judged only on a run in which every test of the file ran.
  const complete = state.file !== null && testsIn(state.file).every((test) => test.mode === "run");
  const stale = complete
    ? OPTIONS.allowlist.filter((entry) => entry.file === file && !state.hits.has(entry.key))
    : [];

  if (stale.length > 0) {
    sections.push({
      fix: STALE_FIX,
      heading:
        "these provide.testHygiene.consoleAllowlist entries matched nothing in a run of " +
        `${file} where every test ran:`,
      lines: stale.map(({ key }) => `"${key}"`),
      stack: "",
    });
  }

  if (sections.length > 0) {
    throw failureOf(sections);
  }
});
