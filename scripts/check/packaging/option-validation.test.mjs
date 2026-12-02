import { join } from "node:path";

import ts from "@typescript/typescript6";
import { beforeAll, describe, expect, it, vi } from "vite-plus/test";

import { EVERY_KIND, optionMembers, packageProgram } from "./structureOptions.mjs";

/**
 * A client refuses an option that cannot work when it is given, with a
 * `MountayaConfigurationError` that names the option and the value.
 *
 * A numeric option is a number a caller can get wrong without the compiler noticing, and nothing
 * reads one until a request is in flight. A `NaN` `retry.maxRetries` never reaches
 * `attempt >= maxRetries`, so a 429 is retried without end. A bad delay reaches `setTimeout`, and
 * the backoff disappears. A `timeoutMs` of `NaN`, a negative or `Infinity` rejects the first call
 * with Node's `RangeError`, raised outside the retry's `try`, and `0` aborts every attempt. A
 * `baseUrls` entry without a scheme is joined as a path on the page's own origin, so
 * `api.example.com` sends every request to the application itself, where it fails as a 404 or as
 * a connection error: the application's own page is not JSON, and in Node there is no origin to
 * reach. Each of these fails late, at a call that did nothing wrong, and names at most the
 * `baseUrls` entry, never the value the caller set. Refused at construction, the same mistake
 * fails at the line that made it and says which option and which value.
 *
 * ## What is derived
 *
 * `structureOptions.mjs` reads `@mountaya/client`'s source with the TypeScript checker: every
 * class an entry point publishes, and within what its constructor takes, every numeric member,
 * every `baseUrls` entry, every string member and every function member, through `Omit`,
 * `Partial`, `extends` and unions alike. A client is built with `Mountaya` from `.` or from
 * `./browser`, or with `MountayaTransport`, and each has a recipe below, as the session token
 * engine has. The per-call options are `RequestOptions`, which every generated operation takes last,
 * and every published interface that extends it (`DataOptions`, and `PaginateOptions`, which
 * `paginate` takes), for the members it declares itself. The object an option nests in (`retry`,
 * `baseUrls`) is derived from the paths of the members it holds.
 *
 * ## The cases
 *
 * One rule per member. `timeoutMs` is a whole number from 1 to 2 ** 31 - 1, the longest delay a
 * timer honours; `retry.maxRetries` is a whole number of 0 or more, with no upper bound;
 * `retry.baseDelayMs`, `retry.maxDelayMs` and `retry.maxWaitMs` are finite, from 0 to 2 ** 31 - 1,
 * fractions included; `onResponse` is a function; a `baseUrls` entry is an `http:` or `https:` URL
 * the join can parse, with no query, no fragment, no whitespace at either end, and no username or
 * password before its host, or, where a page names an `http` or `https` origin, `""` or a path
 * starting with one `/` that the join does not resolve to `//host`. This gate runs in Node, where
 * no page names one, so a path is refused here. A walk's `pageSize` is a
 * whole number from 1 to 100, the ceiling the contract sets on a page, and its `maxPages` a whole
 * number of 1 or more, with no upper bound. The event-stream parser's `maxBufferChars` is a whole
 * number of 1 or more.
 *
 * Each invalid value must throw at construction, or, for a per-call member, reject the call
 * before its first request leaves, with a `MountayaConfigurationError` whose message names the
 * option by the path a caller writes it at (`retry.maxRetries`, `baseUrls.rest`) and the value as
 * the client prints it: a string in quotes, anything else as `String` prints it. A value that may
 * hold a secret is the exception, written `withheld(...)` in its rule: a base URL with a password
 * in it and a credential's member are refused by the option's name alone, and the case fails a
 * message that quotes them.
 *
 * Each valid value must construct, and carry one request to the `fetch` the client was given.
 * That half is the other edge of the same rule: a validation that refused a `0` delay, a large
 * retry count or a relative base URL would pass every invalid case and break a real
 * configuration. `undefined` is valid for every member and for every object an option nests in,
 * because an `undefined` member is an omitted one, which callers that forward an optional value
 * rely on.
 *
 * A derived member with no rule, or on a constructor this file has no recipe for, fails. So a new
 * option, or a new public constructor that takes one, is a red run that names it, never a surface
 * that validates nothing while the gate reports green.
 *
 * ## The strings and the functions
 *
 * A string and a function are options as a number is: a language no request header carries, a
 * `fetch` that cannot be called, a key in the slot of another. Each is derived with the numbers
 * and held to a rule of `STRING_AND_FUNCTION_RULES` by the path a caller writes. A credential's
 * member is refused by its name alone, since its value is a secret whatever was pasted there, and
 * its rule says what the member stands beside: a secret key is a credential with no publishable
 * key in it.
 *
 * `AWAITING_REFUSAL` names a derived member its owner does not refuse yet, valued by what the
 * owner does with it today. Its cases run as every other member's do. The entry exempts the
 * invalid values alone, so a valid value its owner refuses fails the run, and the entry fails as
 * stale the day every invalid value is refused.
 *
 * ## The elements, where this process builds the owner
 *
 * The same reader derives the options of `@mountaya/elements`, and the same runner holds them:
 * an invalid value throws a `MountayaElementsError` naming the option and the value, and a valid
 * one constructs. The gate asks the reader for numbers there and for no other kind: a string or
 * a function an element takes is held by that package's own suites. An owner is a published class or a published factory, a function named
 * `create…`, which the reader reads as it reads a constructor. The gate runs on Node with no
 * document and no renderer, so it builds the owners that need neither: the search engine, the
 * trailing throttle, the fly-through engine, the icon set and the camera plan. An owner built
 * over a MapLibre map or in a document is listed in `AWAITING_RENDERER_DOUBLE` by its name, and
 * the package's own suites hold its refusals until this gate builds it over a double. A derived
 * owner with neither a recipe nor an entry fails by name, so a new public constructor or factory
 * is seen the day it is published.
 *
 * ## No list a new failing case can wait on
 *
 * `AWAITING_REFUSAL` grows only in a change that widens what the reader reads, and holds what
 * that change found. Every other case holds, so a case that fails is a red run naming it. An
 * option is validated in the change that adds it.
 *
 * ## How it runs
 *
 * Against source, through the root vitest config's `@mountaya/source` condition, the route
 * `conformance.test.mjs` takes, so it reads no build. Every client gets a publishable key and a
 * stub `fetch` answering `{}` at once, so no case reaches a network and none waits on a timer.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");
const CLIENT = join(ROOT, "packages", "client");
const ELEMENTS = join(ROOT, "packages", "elements");

/** The interfaces a caller passes per call: every generated operation takes `RequestOptions` last. */
const PER_CALL = ["RequestOptions"];

/** The longest delay a timer honours: past it, Node and the browsers fire at once. */
const MAX_TIMER_MS = 2 ** 31 - 1;

/**
 * The bounds each numeric option is held to, as values a gate can run: every `invalid` value is
 * refused and every `valid` one accepted. `undefined` joins every `valid` list below.
 */
const NUMBER_RULES = {
  // The most requests one walk makes. A count and no timer, as a retry count is, so it has no
  // ceiling; a walk of no request reads nothing, so zero is refused where a retry count takes it.
  maxPages: {
    invalid: [Number.NaN, -1, Number.POSITIVE_INFINITY, 1.5, 0],
    valid: [1, 40, 2 ** 31, Number.MAX_SAFE_INTEGER],
  },
  // The characters the event-stream parser holds before a record ends. A count and no timer.
  maxBufferChars: {
    invalid: [Number.NaN, -1, Number.POSITIVE_INFINITY, 1.5, 0],
    valid: [1, 65_536, 2 ** 31, Number.MAX_SAFE_INTEGER],
  },
  // The rows one request asks for, held to the ceiling the contract sets on a page.
  pageSize: {
    invalid: [Number.NaN, -1, Number.POSITIVE_INFINITY, 1.5, 0, 101],
    valid: [1, 25, 50, 100],
  },
  "retry.baseDelayMs": {
    invalid: [Number.NaN, -1, Number.POSITIVE_INFINITY, 2 ** 31],
    valid: [0, 0.5, MAX_TIMER_MS],
  },
  "retry.maxDelayMs": {
    invalid: [Number.NaN, -1, Number.POSITIVE_INFINITY, 2 ** 31],
    valid: [0, 0.5, MAX_TIMER_MS],
  },
  // A call's budget for its waits, all of them together.
  "retry.maxWaitMs": {
    invalid: [Number.NaN, -1, Number.POSITIVE_INFINITY, 2 ** 31],
    valid: [0, 0.5, 60_000, MAX_TIMER_MS],
  },
  // A retry count is no timer, so the delays' bound is not its own: the valid half holds a count
  // past that bound, and the largest whole number a double keeps exact.
  "retry.maxRetries": {
    invalid: [Number.NaN, -1, Number.POSITIVE_INFINITY, 1.5],
    valid: [0, 5, 2 ** 31, Number.MAX_SAFE_INTEGER],
  },
  timeoutMs: {
    invalid: [Number.NaN, -1, Number.POSITIVE_INFINITY, 1.5, 0, 2 ** 31],
    valid: [1, MAX_TIMER_MS],
  },
};

/**
 * An invalid value its refusal names without quoting: one that may hold a secret. The case fails
 * a message that carries it.
 */
const withheld = (value) => ({ value, withheld: true });

/** The rule for a `baseUrls` entry, whichever surface it names. */
const BASE_URL_RULE = {
  invalid: [
    // A username or a password before the host, which fetch refuses in a request's URL, and an
    // "@" in a value no URL parser reads: either may be a password, so neither is quoted.
    withheld("https://ada:s3cret@api.example.com"),
    withheld("https://ada@api.example.com"),
    withheld("ada:s3cret@api.example.com"),
    "api.example.com",
    "https://api.example.com?region=eu",
    "https://api.example.com#top",
    "//api.example.com",
    "ftp://api.example.com",
    // A path the join resolves to `//host`, which `fetch` reads as another origin.
    "/.//api.example.com",
    "/api/../..//api.example.com",
    // Whitespace the join reads differently from how it is written.
    " https://api.example.com",
    "https://api.example.com ",
    "/api ",
    // A base the join cannot parse: a port out of range, a scheme with no host.
    "https://api.example.com:99999",
    "http://",
    // A path, read against the page's own origin, where no page names one: Node, where this runs.
    "",
    "/",
    "/api",
    "/gateway/../api",
  ],
  valid: ["https://api.example.com", "http://localhost:8080/v1/"],
};

/** The rule for an object an option nests in: its absence is the one case, and it is valid. */
const NESTING_RULE = { invalid: [], valid: [] };

/** The valid value of `fetch` that stands for the stub the case counts its requests on. */
const THE_STUB = Symbol("the stub fetch of the case");

/** What every key and token is refused for, whichever slot it stands in: its type, then its text. */
const refusedInAnySlot = (prefix) => [
  withheld(42),
  // What an environment variable nobody set leaves in the slot.
  withheld(""),
  // A line break no request header carries, after a prefix the slot takes.
  withheld(`${prefix}line\nbreak`),
];

/**
 * The rule each string and each function option of a client is held to, by the path a caller
 * writes. `required` marks a member the case's owner cannot be built without, which takes no
 * `undefined` case. `beside` is what a case writes around its option, and `request` what the one
 * request of a valid case states of its operation, where the credential reaches some alone.
 *
 * A key and a token are held to the prefix their slot takes, so a value pasted into the slot of
 * another is refused where it is given, and to a text a request header carries. A language is
 * refused where no request header carries it, or where a request carries it as nothing, and a
 * `fetch` and a `mint` where they cannot be called. Every member of a credential is written
 * `withheld`: its refusal names the member and never the value.
 */
const STRING_AND_FUNCTION_RULES = {
  "credential.publishableKey": {
    invalid: [
      ...refusedInAnySlot("pk_"),
      withheld("sk_option_validation"),
      withheld("option_validation"),
    ],
    // The one key the case's credential holds, so its absence is a credential with no key.
    required: true,
    valid: ["pk_another_key"],
  },
  "credential.secretKey": {
    // A secret key is a credential of its own: the publishable key every case carries leaves.
    beside: { credential: { publishableKey: undefined } },
    invalid: [
      ...refusedInAnySlot("sk_"),
      withheld("pk_option_validation"),
      withheld("option_validation"),
    ],
    // A secret key authenticates the operations that require one, and no other.
    request: { requiresSecretKey: true },
    required: true,
    valid: ["sk_option_validation"],
  },
  "credential.sessionToken": {
    invalid: [...refusedInAnySlot("sess_"), withheld("pk_option_validation")],
    // A string, or a function read at each request, which answers `undefined` while it has none.
    valid: ["sess_option_validation", () => "sess_option_validation", () => undefined],
  },
  // The two members of a session token source, each refused by its name where it is no function.
  // A case writes the one member under test, and the other beside it as a working source states.
  "credential.sessionToken.getSnapshot": {
    beside: { credential: { sessionToken: { subscribe: () => () => undefined } } },
    invalid: [withheld("not a function"), withheld(42), null],
    required: true,
    valid: [() => ({ error: undefined, isLoading: false, token: "sess_option_validation" })],
  },
  "credential.sessionToken.subscribe": {
    beside: {
      credential: {
        sessionToken: {
          getSnapshot: () => ({
            error: undefined,
            isLoading: false,
            token: "sess_option_validation",
          }),
        },
      },
    },
    invalid: [withheld("not a function"), withheld(42), null],
    required: true,
    valid: [() => () => undefined],
  },
  "credential.shareToken": {
    // A share token is a credential of its own, as a secret key is: the publishable key every case
    // carries leaves, so an empty one is refused as the missing credential it reads as.
    beside: { credential: { publishableKey: undefined } },
    invalid: [...refusedInAnySlot("share_"), withheld("pk_option_validation")],
    // A share token reaches the operations that declare it, and no other.
    request: { acceptsShareToken: true },
    required: true,
    valid: ["share_option_validation"],
  },
  fetch: { invalid: ["not a function", 42, null], valid: [THE_STUB] },
  language: {
    invalid: ["fr\nX-Injected: 1", "日本語", 42, "", "   "],
    valid: ["fr", "pt-BR"],
  },
  mint: {
    invalid: ["not a function", 42, null],
    required: true,
    valid: [async () => ({ expiresAt: new Date(Date.now() + 60_000), token: "sess_minted" })],
  },
  // A hook told of each answer, which is for observing and never refuses a request.
  onResponse: { invalid: ["not a function", 42, null], valid: [() => undefined] },
};

/**
 * The derived members whose owner does not refuse an invalid value yet, keyed as the reader keys
 * a member and valued by what the owner does with one today. A ratchet over the invalid values
 * and no other: a valid value of a member it names is held. An entry leaves when the owner
 * refuses, and the staleness check fails an entry whose every invalid value is refused.
 */
const AWAITING_REFUSAL = {};

/** The rule a member is held to, or undefined when none is written. */
const ruleFor = ({ kind, path }) => {
  if (kind === "url") {
    return BASE_URL_RULE;
  }

  if (kind === "nesting") {
    return NESTING_RULE;
  }

  return kind === "number" ? NUMBER_RULES[path] : STRING_AND_FUNCTION_RULES[path];
};

/**
 * The rules of the elements' options this process builds an owner for, by the path a caller
 * writes. `required` marks a member its owner cannot be built without, which takes no
 * `undefined` case.
 *
 * A delay is held to the bound a timer honours, as the client's are. A plan's members are the
 * ones no flight can be planned with: a version other than 1, a duration that is not a finite
 * number above 0, a frame rate no plan records at, and a stated bitrate that is not above 0.
 */
const ELEMENTS_RULES = {
  debounceMs: {
    invalid: [Number.NaN, -1, Number.POSITIVE_INFINITY, 2 ** 31],
    valid: [0, 150, MAX_TIMER_MS],
  },
  intervalMs: {
    invalid: [Number.NaN, -1, Number.POSITIVE_INFINITY, 2 ** 31],
    required: true,
    valid: [0, 50, MAX_TIMER_MS],
  },
  limit: { invalid: [Number.NaN, -1, Number.POSITIVE_INFINITY, 0, 1.5, 51], valid: [1, 50] },
  // The camera plan's own members, as `createCameraPlan` takes them: the bounds a flight's plan
  // is held to under `plan.` below.
  "output.bitrateMbps": {
    invalid: [Number.NaN, -1, Number.POSITIVE_INFINITY, 0],
    valid: [0.5, 8],
  },
  "output.fps": {
    invalid: [Number.NaN, -1, Number.POSITIVE_INFINITY, 0, 1.5],
    required: true,
    valid: [30],
  },
  "plan.output.bitrateMbps": {
    invalid: [Number.NaN, -1, Number.POSITIVE_INFINITY, 0],
    valid: [0.5, 8],
  },
  "plan.output.fps": {
    invalid: [Number.NaN, -1, Number.POSITIVE_INFINITY, 0, 1.5],
    required: true,
    valid: [30],
  },
  "plan.targetDurationMs": {
    invalid: [Number.NaN, -1, Number.POSITIVE_INFINITY, 0],
    required: true,
    valid: [1, 30_000],
  },
  "plan.version": {
    invalid: [Number.NaN, -1, Number.POSITIVE_INFINITY, 0, 2],
    required: true,
    valid: [1],
  },
  poseCacheSize: {
    invalid: [Number.NaN, -1, Number.POSITIVE_INFINITY, 1.5],
    valid: [0, 4, 2 ** 31],
  },
  strokeWidth: { invalid: [Number.NaN, -1, Number.POSITIVE_INFINITY, 0], valid: [1.5, 2] },
  targetDurationMs: {
    invalid: [Number.NaN, -1, Number.POSITIVE_INFINITY, 0],
    valid: [1, 30_000],
  },
  // Taken so a plan can be handed back whole, and never read: the plan `createCameraPlan`
  // answers states its own version, so no value a caller hands over is refused.
  version: { invalid: [], valid: [1] },
  viewBox: { invalid: [Number.NaN, -1, Number.POSITIVE_INFINITY, 0], valid: [16, 24] },
  viewportRefreshMs: {
    invalid: [Number.NaN, -1, Number.POSITIVE_INFINITY, 2 ** 31],
    valid: [0, 350, MAX_TIMER_MS],
  },
};

/** The error the elements refuse an option with. */
const elementsRefusal = ({ errors }) => errors.MountayaElementsError;

/** A plan a flight can be planned with, which a case lays its one member over. */
const PLAN = { output: { fps: 30 }, shots: [], targetDurationMs: 30_000, version: 1 };

/**
 * How this process builds each owner of the elements it can, keyed as the reader keys an owner.
 * Every recipe is a `build`: nothing here sends a request.
 */
const ELEMENTS_RECIPES = {
  // The reader names the engine by the first entry that publishes it. It is built from the
  // renderer-free entry, which publishes the same class.
  'SearchEngine from "@mountaya/elements"': {
    build: ({ search }, options) => new search.SearchEngine({ sources: {}, ...options }),
    refusal: elementsRefusal,
  },
  'TrailingThrottle from "@mountaya/elements/collab"': {
    // The interval is the throttle's first parameter, which the reader names by itself.
    build: ({ collab }, options) => new collab.TrailingThrottle(options.intervalMs, () => {}),
    refusal: elementsRefusal,
  },
  'createCameraPlan from "@mountaya/elements/camera"': {
    // A stated output is laid over one a plan can be built with, so a case states one member.
    build: ({ camera }, options) =>
      camera.createCameraPlan({
        mode: "smart",
        ...options,
        ...(options.output === undefined ? {} : { output: { ...PLAN.output, ...options.output } }),
      }),
    refusal: elementsRefusal,
  },
  // The reader names the factory by the first entry that publishes it. It is called from the
  // renderer-free entry, which publishes the same function. The set is stroked, so the stroke's
  // width is read.
  'createIconProvider from "@mountaya/elements"': {
    build: ({ icons }, options) =>
      icons.createIconProvider({
        markup: { pin: '<path d="M0 0h24v24H0z"/>' },
        name: "option-validation",
        paint: "stroke",
        ...options,
      }),
    refusal: elementsRefusal,
  },
  'VideoFlightEngine from "@mountaya/elements/camera"': {
    // Built with no map, which the engine takes: a flight is planned before a map is handed over.
    build: ({ camera }, options) =>
      new camera.VideoFlightEngine({
        ...options,
        plan: {
          ...PLAN,
          ...options.plan,
          output: { ...PLAN.output, ...options.plan?.output },
        },
      }),
    refusal: elementsRefusal,
  },
};

/**
 * The owners of the elements this process cannot build, keyed as the reader keys an owner and
 * valued by what each is built over. A ratchet: an entry leaves when the gate builds its owner
 * over a renderer double, and the staleness check fails an entry whose owner the reader no
 * longer derives or a recipe builds.
 */
const AWAITING_RENDERER_DOUBLE = {
  'createCanvasSurface from "@mountaya/elements/video"':
    "Creates its canvases in a document, and this process holds none. " +
    "packages/elements/src/video/rules/videoRecorderSurface.test.ts holds the refusals of its " +
    "sides and of its frame rate until the gate builds the surface in a document's double.",
  'MountayaMap from "@mountaya/elements"':
    "Builds a MapLibre map in a container element, and this process holds no document. " +
    "packages/elements/src/compose/engines/mountayaMap.test.ts holds the view options' " +
    "refusals until the gate builds the map over a renderer double.",
};

/** A publishable key, which is all a constructor checks of a credential. */
const CREDENTIAL = { publishableKey: "pk_option_validation" };

/** The one request a valid case sends, on the surface a `baseUrls` case configured. */
const probeArgs = (surface) => ({
  idempotent: true,
  method: "GET",
  operationId: "optionValidation",
  path: "/option-validation",
  read: true,
  surface,
});

/**
 * How each owner is exercised, keyed by the owner `structureOptions.mjs` names.
 *
 * A `construct` recipe builds the owner around one option and returns the transport a valid
 * case sends its request through. A `call` recipe makes the call itself, since a per-call option
 * is only read by a call. Both take the modules imported from source, the option, and the stub
 * `fetch` the case counts requests on. A `build` recipe constructs an owner that is no client
 * and sends nothing: a valid value constructs, and that is the whole of its case.
 *
 * A client's recipe lays the case's credential over the publishable key every case carries, so a
 * case about one member of the credential still builds a client that has a key.
 */
const RECIPES = {
  'Mountaya from "@mountaya/client"': {
    construct: ({ client }, options, fetch) =>
      new client.Mountaya({
        fetch,
        ...options,
        credential: { ...CREDENTIAL, ...options.credential },
      }).transport,
  },
  'Mountaya from "@mountaya/client/browser"': {
    construct: ({ browser }, options, fetch) =>
      new browser.Mountaya({
        fetch,
        ...options,
        credential: { ...CREDENTIAL, ...options.credential },
      }).transport,
  },
  'MountayaTransport from "@mountaya/client"': {
    construct: ({ client }, options, fetch) =>
      new client.MountayaTransport({
        fetch,
        ...options,
        credential: { ...CREDENTIAL, ...options.credential },
      }),
  },
  'SessionTokenEngine from "@mountaya/client"': {
    // An engine mints nothing until something subscribes to it, so building one sends nothing.
    build: ({ client }, options) => new client.SessionTokenEngine(options),
  },
  'SseFrameParser from "@mountaya/client/events"': {
    // The cap is the parser's one parameter, which the reader names by itself.
    build: ({ events }, options) => new events.SseFrameParser(options.maxBufferChars),
  },
  'PaginateOptions from "@mountaya/client"': {
    // A walk reads its options where it is called and sends nothing until it is iterated, so the
    // recipe asks it for its first row. The stub answers `{}`, which is no page, so the listing
    // hands back the empty page that ends a walk after the one request it carried.
    call: async ({ client }, options, fetch) => {
      const transport = new client.MountayaTransport({ credential: CREDENTIAL, fetch });
      const listing = async (args, callOptions) => {
        await transport.request({ ...probeArgs("rest"), query: args.query, ...callOptions });

        return {
          data: [],
          extensions: { metadata: { pagination: { limit: 50, next_cursor: null } } },
        };
      };

      await client.paginate(listing, {}, options)[Symbol.asyncIterator]().next();
    },
  },
  'DataOptions from "@mountaya/client"': {
    // A Data API call reads its options where it is made. Every Data API operation requires a
    // session, so the client carries a token beside the key, and the case's `fetch` is counted
    // and answered with the operation's own field, which the call unwraps.
    call: async ({ client }, options, fetch) => {
      const answering = async (input, init) => {
        await fetch(input, init);

        return new Response(JSON.stringify({ data: { geocode: { count: 0, places: [] } } }), {
          headers: { "Content-Type": "application/json" },
          status: 200,
        });
      };
      const mountaya = new client.Mountaya({
        credential: { ...CREDENTIAL, sessionToken: "sess_option_validation" },
        fetch: answering,
      });

      await mountaya.data.geocode({ text: "Annecy" }, options);
    },
  },
  'RequestOptions from "@mountaya/client"': {
    call: ({ client }, options, fetch) =>
      new client.MountayaTransport({ credential: CREDENTIAL, fetch }).request({
        ...probeArgs("rest"),
        ...options,
      }),
  },
};

/** An option object holding one value at a dotted path: `retry.maxRetries` nests once. */
const optionAt = (path, value) =>
  path.split(".").reduceRight((inner, key) => ({ [key]: inner }), value);

/** Whether a value is an object written as a literal, which {@link laidOver} merges into. */
const isLiteralObject = (value) =>
  typeof value === "object" && value !== null && Object.getPrototypeOf(value) === Object.prototype;

/**
 * One options object laid over another, member by member at every depth: what a rule writes
 * `beside` its option, with the option itself on top.
 */
const laidOver = (under, over) => {
  const merged = { ...under };

  for (const [key, value] of Object.entries(over)) {
    merged[key] =
      isLiteralObject(value) && isLiteralObject(under[key]) ? laidOver(under[key], value) : value;
  }

  return merged;
};

/**
 * A value as the client prints it in a refusal, and as a case key prints it: a string quoted,
 * anything else as `String` prints it.
 */
const labelOf = (value) => (typeof value === "string" ? JSON.stringify(value) : String(value));

/** An error as a failure message names it. */
const nameOf = (error) =>
  error instanceof Error ? `${error.name}: ${error.message}` : `a thrown ${typeof error}`;

/** A `fetch` that answers every request with `{}` at once, and the requests it saw. */
const stubFetch = () => {
  const requests = [];

  return {
    fetch: async (input) => {
      requests.push(String(input));

      return new Response("{}", { headers: { "Content-Type": "application/json" }, status: 200 });
    },
    requests,
  };
};

/**
 * What one case does wrong, or null when it keeps the rule.
 *
 * `valid` says which half of the rule the value tests: a valid value must construct and carry
 * one request, and an invalid one must be refused, by name, before anything is sent. `secret`
 * says the refusal names the option alone, and fails a message that carries the value. `around`
 * is what the member's rule writes `beside` the option and states of the valid case's `request`.
 */
const problemWith = async (modules, recipe, member, value, valid, secret = false, around = {}) => {
  const { fetch, requests } = stubFetch();
  const options = laidOver(
    around.beside ?? {},
    optionAt(member.path, value === THE_STUB ? fetch : value),
  );
  let failure;

  // A client left without a `fetch` of its own calls the global one, which is the stub for the
  // length of this case.
  if (member.path === "fetch") {
    vi.stubGlobal("fetch", fetch);
  }

  try {
    if (recipe.call !== undefined) {
      await recipe.call(modules, options, fetch);
    } else if (recipe.build !== undefined) {
      recipe.build(modules, options);
    } else {
      const transport = recipe.construct(modules, options, fetch);

      if (valid) {
        const surface = member.kind === "url" ? member.path.split(".").at(-1) : "rest";
        await transport.request({ ...probeArgs(surface), ...around.request });
      }
    }
  } catch (error) {
    failure = error;
  } finally {
    if (member.path === "fetch") {
      vi.unstubAllGlobals();
    }
  }

  if (valid) {
    if (failure !== undefined) {
      return `refuses a valid value: ${nameOf(failure)}`;
    }

    const sent = recipe.build === undefined ? 1 : 0;

    return requests.length === sent ? null : `sends ${requests.length} requests for one call`;
  }

  if (failure === undefined) {
    return "accepts it";
  }

  const Refusal = recipe.refusal?.(modules) ?? modules.client.MountayaConfigurationError;

  if (!(failure instanceof Refusal)) {
    return `throws ${nameOf(failure)}, not a ${Refusal.name}`;
  }

  if (secret) {
    // Quoted as the client quotes a value, and bare. A string that is empty, or whitespace
    // alone, holds nothing to withhold: a message may say it received `""`.
    const blank = typeof value === "string" && value.trim() === "";
    const carried = (
      blank ? [] : [labelOf(value), ...(typeof value === "string" ? [value] : [])]
    ).filter((part) => failure.message.includes(part));

    if (carried.length > 0) {
      return `refuses it, and its message carries a value it withholds: "${failure.message}"`;
    }

    if (!failure.message.includes(member.path)) {
      return `refuses it, but its message does not name ${member.path}: "${failure.message}"`;
    }

    return requests.length > 0 ? "refuses it only after sending a request" : null;
  }

  const missing = [member.path, labelOf(value)].filter((part) => !failure.message.includes(part));

  if (missing.length > 0) {
    return `refuses it, but its message does not name ${missing.join(" or ")}: "${failure.message}"`;
  }

  return requests.length > 0 ? "refuses it only after sending a request" : null;
};

/**
 * Every case a member takes under its rule, each with the half of the rule it tests, what the
 * rule writes around it and, for an invalid value its rule writes `withheld`, that its refusal
 * names no value. `undefined` is a valid case of every member but one its rule marks `required`.
 */
const casesOf = (member, rule = ruleFor(member)) => {
  const around = { beside: rule.beside ?? {}, request: rule.request ?? {} };

  return [
    ...rule.invalid.map((entry) =>
      entry !== null && typeof entry === "object" && entry.withheld === true
        ? { around, secret: true, valid: false, value: entry.value }
        : { around, secret: false, valid: false, value: entry },
    ),
    ...[...rule.valid, ...(rule.required === true ? [] : [undefined])].map((value) => ({
      around,
      secret: false,
      valid: true,
      value,
    })),
  ];
};

/** Whether a member takes cases: its owner has a recipe and its path a rule. */
const isCovered = (member, recipes = RECIPES) =>
  member.owner in recipes && ruleFor(member) !== undefined;

/**
 * Every case of the members given, run under its owner's recipe: the member's key, the case as
 * a line names it, the half of the rule it tests, and what it does wrong or null. `recipes` and
 * `ruleOf` are parameters so the control below can run a planted owner under a planted rule.
 */
const resultsOf = async (members, recipes = RECIPES, ruleOf = ruleFor) => {
  const results = [];

  for (const member of members) {
    for (const { around, secret, valid, value } of casesOf(member, ruleOf(member))) {
      const problem = await problemWith(
        modules,
        recipes[member.owner],
        member,
        value,
        valid,
        secret,
        around,
      );
      const label = value === THE_STUB ? "the case's own fetch" : labelOf(value);

      results.push({ key: member.key, label: `${member.key} = ${label}`, problem, valid });
    }
  }

  return results;
};

/**
 * The results a ratchet exempts, as `awaited`, and every other one, as `held`.
 *
 * An entry of `awaiting` exempts the invalid values of the member it names and nothing else.
 * What the entry waits on is a refusal, so a valid value of the same member is held as any
 * member's is: an owner that stopped building with one is a defect no entry describes.
 */
const heldAndAwaited = (results, awaiting = AWAITING_REFUSAL) => {
  const exempt = ({ key, valid }) => key in awaiting && !valid;

  return { awaited: results.filter(exempt), held: results.filter((result) => !exempt(result)) };
};

/**
 * The entries of a ratchet that exempt nothing: no result it exempts reports a problem, so the
 * owner refuses and the entry is deleted.
 */
const staleEntries = (awaited, awaiting = AWAITING_REFUSAL) =>
  Object.keys(awaiting).filter(
    (key) => !awaited.some((result) => result.key === key && result.problem !== null),
  );

/**
 * The objects the members' options nest in, one record per owner and path: `retry` from
 * `retry.maxRetries`, `baseUrls` from `baseUrls.rest`, and every level of a deeper path. Each
 * takes the one case `undefined`, which a caller forwarding an optional object writes and which
 * must read as the object omitted.
 */
const nestingsOf = (members) => {
  const nestings = new Map();

  for (const { owner, path } of members) {
    const segments = path.split(".");

    for (let end = 1; end < segments.length; end += 1) {
      const nested = segments.slice(0, end).join(".");
      const key = `${owner} ${nested}`;

      nestings.set(key, { key, kind: "nesting", owner, path: nested });
    }
  }

  return [...nestings.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
};

/**
 * The derived members that take no case. `recipes` is a parameter so the control below can run
 * the same check over a synthetic program.
 */
const uncovered = (members, recipes = RECIPES) =>
  members.filter((member) => !isCovered(member, recipes)).map(({ key }) => key);

/**
 * How long a derivation may take. It builds a type-checked program over the client's source,
 * which takes well under a second alone, and `mountaya/platform`'s `make test` runs these
 * suites concurrently with its own. The ceiling catches a hang, not a slow run under load.
 */
const DERIVATION_TIMEOUT_MS = 60_000;

/** A program over one synthetic module, so the reader can be held to a known answer. */
const probeProgram = (text) => {
  const file = join(ROOT, "option-validation-probe", "index.ts");
  const options = {
    lib: ["lib.es2023.d.ts", "lib.dom.d.ts"],
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    noEmit: true,
    strict: true,
    target: ts.ScriptTarget.ES2023,
    types: [],
  };
  const host = ts.createCompilerHost(options);
  const { fileExists, getSourceFile, readFile } = host;

  host.fileExists = (name) => name === file || fileExists.call(host, name);
  host.readFile = (name) => (name === file ? text : readFile.call(host, name));
  host.getSourceFile = (name, version, ...rest) =>
    name === file
      ? ts.createSourceFile(name, text, version, true)
      : getSourceFile.call(host, name, version, ...rest);

  return {
    entries: [{ file, specifier: "@probe" }],
    program: ts.createProgram({ host, options, rootNames: [file] }),
  };
};

/** The client, imported from source; filled before any test runs. */
const modules = {};

beforeAll(async () => {
  modules.browser = await import("@mountaya/client/browser");
  modules.client = await import("@mountaya/client");
  modules.events = await import("@mountaya/client/events");
  // The elements' renderer-free entries, which load with no document.
  modules.camera = await import("@mountaya/elements/camera");
  modules.collab = await import("@mountaya/elements/collab");
  modules.errors = await import("@mountaya/elements/errors");
  modules.icons = await import("@mountaya/elements/icons");
  modules.search = await import("@mountaya/elements/search");
  modules.video = await import("@mountaya/elements/video");
}, DERIVATION_TIMEOUT_MS);

/** What a case carries around its option where its rule writes nothing there. */
const NOTHING_AROUND = { beside: {}, request: {} };

/** A derived member as the pair a reading is asserted by: its key and its kind. */
const pairOf = ({ key, kind }) => [key, kind];

describe("the option reader", () => {
  const PROBE = `
export interface ProbeRetry {
  readonly jitter?: "full" | "none";
  readonly maxRetries?: number;
}
export interface ProbeOptions {
  readonly baseUrls?: Partial<Record<"rest" | "tiles", string>>;
  readonly bounds?: readonly [number, number];
  readonly fetch?: typeof fetch;
  readonly label?: string;
  readonly mode?: 1 | 2;
  readonly onRetry?: ((attempt: { readonly count: number }) => void) | undefined;
  readonly pollIntervalMs?: number;
  readonly retry?: ProbeRetry;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number | undefined;
  readonly token?: string | (() => string | undefined) | undefined;
}
export class ProbeCollaborator {
  readonly size: number = 1;
}
export class Probe {
  constructor(options: Omit<ProbeOptions, "label">, collaborator?: ProbeCollaborator) {
    void options;
    void collaborator;
  }
}
export class ProbeParser {
  constructor(readonly maxChars: number = 1) {}
}
export class ProbeError extends Error {
  constructor(readonly limit: number) {
    super("probe");
  }
}
export interface ProbeCallOptions {
  readonly retry?: ProbeRetry;
  readonly signal?: AbortSignal;
}
export interface ProbeQueryOptions<S> extends ProbeCallOptions {
  readonly pageSize?: number;
  readonly select?: S;
}
export const createProbe = (
  options: { readonly label?: string; readonly size?: number },
  limit = 1,
): Probe => {
  void limit;

  return new Probe(options);
};
export function createProbeParser(maxChars: number): ProbeParser {
  return new ProbeParser(maxChars);
}
export const createProbeCollaborator = (): ProbeCollaborator => new ProbeCollaborator();
export const createProbeTransform = (options: { readonly baseUrls?: readonly string[] }): void => {
  void options;
};
export const probeLength = (meters: number): number => meters;
`;

  it(
    "derives every numeric and base-URL member, through Omit, Partial, extends and unions",
    () => {
      const { entries, program } = probeProgram(PROBE);

      expect(
        optionMembers(program, entries, ["ProbeCallOptions"]).map(({ key, kind }) => [key, kind]),
      ).toEqual([
        ['Probe from "@probe" baseUrls.rest', "url"],
        ['Probe from "@probe" baseUrls.tiles', "url"],
        ['Probe from "@probe" bounds[]', "number"],
        ['Probe from "@probe" mode', "number"],
        ['Probe from "@probe" pollIntervalMs', "number"],
        ['Probe from "@probe" retry.maxRetries', "number"],
        ['Probe from "@probe" timeoutMs', "number"],
        ['ProbeCallOptions from "@probe" retry.maxRetries', "number"],
        ['ProbeParser from "@probe" maxChars', "number"],
        ['ProbeQueryOptions from "@probe" pageSize', "number"],
        // A factory is read as a constructor is: the object its first parameter is, member by
        // member, and any other parameter by its name. A function that builds nothing (the
        // planted module's last one) takes a measure and no option, and is passed over, and a
        // list named `baseUrls` is a list of strings, where the record of that name is one URL
        // a surface.
        ['createProbe from "@probe" limit', "number"],
        ['createProbe from "@probe" size', "number"],
        ['createProbeParser from "@probe" maxChars', "number"],
      ]);
    },
    DERIVATION_TIMEOUT_MS,
  );

  it(
    "derives every string and every function member too, for a caller that asks for each kind",
    () => {
      const { entries, program } = probeProgram(PROBE);
      const numeric = optionMembers(program, entries, ["ProbeCallOptions"]);
      const every = optionMembers(program, entries, ["ProbeCallOptions"], EVERY_KIND);

      // What the wider reading adds, and nothing it changes: each numeric record stands as it was.
      expect(every).toEqual(expect.arrayContaining(numeric));
      expect(
        every.filter(({ key }) => !numeric.some((member) => member.key === key)).map(pairOf),
      ).toEqual([
        // A function is one value: what `onRetry` is called with is no option of the caller's.
        ['Probe from "@probe" fetch', "function"],
        ['Probe from "@probe" onRetry', "function"],
        // A union of literals is a string a caller of JavaScript can get wrong.
        ['Probe from "@probe" retry.jitter', "string"],
        // One member under both kinds is one record.
        ['Probe from "@probe" token', "function|string"],
        ['ProbeCallOptions from "@probe" retry.jitter', "string"],
        ['createProbe from "@probe" label', "string"],
        // A list of strings, where the record of that name is one URL a surface.
        ['createProbeTransform from "@probe" baseUrls[]', "string"],
      ]);

      // `label` is the member `Omit` takes out of what `Probe` is built with, and a signal is
      // the standard library's to validate.
      expect(
        every
          .map(({ key }) => key)
          .filter((key) => /^Probe\w* from .* (?:label|signal)$/.test(key)),
      ).toEqual([]);
    },
    DERIVATION_TIMEOUT_MS,
  );

  it(
    "fails a new option by name until it has a rule and a recipe",
    () => {
      const { entries, program } = probeProgram(PROBE);
      const members = optionMembers(program, entries, ["ProbeCallOptions"]);

      // A constructor with no recipe leaves every member it takes uncovered.
      expect(uncovered(members, {})).toEqual(members.map(({ key }) => key));

      // With a recipe, the members the rules already describe are covered, and the new ones are
      // named: the positive control for a new option that would otherwise take no case.
      const recipes = { 'Probe from "@probe"': RECIPES['Mountaya from "@mountaya/client"'] };

      expect(uncovered(members, recipes)).toEqual([
        'Probe from "@probe" bounds[]',
        'Probe from "@probe" mode',
        'Probe from "@probe" pollIntervalMs',
        'ProbeCallOptions from "@probe" retry.maxRetries',
        'ProbeParser from "@probe" maxChars',
        'ProbeQueryOptions from "@probe" pageSize',
        'createProbe from "@probe" limit',
        'createProbe from "@probe" size',
        'createProbeParser from "@probe" maxChars',
      ]);
    },
    DERIVATION_TIMEOUT_MS,
  );

  it("derives every object an option nests in from the paths of the members it holds", () => {
    const member = (owner, path) => ({ key: `${owner} ${path}`, kind: "number", owner, path });
    const nestings = nestingsOf([
      member("Probe", "constraints.zoom.min"),
      member("Probe", "constraints.zoom.max"),
      member("Probe", "retry.maxRetries"),
      member("Probe", "timeoutMs"),
      member("Probe", "bounds[]"),
      member("ProbeCall", "retry.maxRetries"),
    ]);

    expect(nestings.map(({ key }) => key)).toEqual([
      "Probe constraints",
      "Probe constraints.zoom",
      "Probe retry",
      "ProbeCall retry",
    ]);

    // Its one case is its absence, and absence is valid.
    for (const nesting of nestings) {
      expect(casesOf(nesting), nesting.key).toEqual([
        { around: NOTHING_AROUND, secret: false, valid: true, value: undefined },
      ]);
    }

    expect(optionAt("constraints.zoom", undefined)).toEqual({ constraints: { zoom: undefined } });
  });
});

describe("the case runner", () => {
  const MEMBER = { key: "Probe timeoutMs", kind: "number", owner: "Probe", path: "timeoutMs" };

  /** A transport stand-in whose one request goes through the stub it was handed. */
  const transportOver = (fetch) => ({
    request: async (args) => {
      await fetch(`https://probe.invalid${args.path}`);

      return {};
    },
  });

  it("reports an invalid value that is accepted, refused wrongly, or refused unnamed", async () => {
    const { MountayaConfigurationError } = modules.client;
    const planted = {
      accepts: { construct: (_modules, _options, fetch) => transportOver(fetch) },
      namesNothing: {
        construct: () => {
          throw new MountayaConfigurationError("an option is wrong");
        },
      },
      namesOnlyTheOption: {
        construct: () => {
          throw new MountayaConfigurationError("timeoutMs is wrong");
        },
      },
      refuses: {
        construct: (_modules, options) => {
          throw new MountayaConfigurationError(`timeoutMs is ${options.timeoutMs}`);
        },
      },
      throwsTypeError: {
        construct: () => {
          throw new TypeError("probe");
        },
      },
    };
    const run = (name, value) => problemWith(modules, planted[name], MEMBER, value, false);

    expect(await run("accepts", Number.NaN)).toBe("accepts it");
    expect(await run("throwsTypeError", Number.NaN)).toBe(
      "throws TypeError: probe, not a MountayaConfigurationError",
    );
    expect(await run("namesNothing", Number.NaN)).toMatch(/does not name timeoutMs or NaN/);
    expect(await run("namesOnlyTheOption", -1)).toMatch(/does not name -1:/);
    expect(await run("refuses", Number.NaN)).toBe(null);
  });

  it("writes what a rule states around its option, under the option and on the one request", async () => {
    // A secret key is a credential with no publishable key in it, and it reaches the
    // operations that require one. A case that could not say so would refuse every valid key.
    const seen = { options: [], requests: [] };
    const recipe = {
      construct: (_modules, options, fetch) => {
        seen.options.push(options);

        return {
          request: async (args) => {
            seen.requests.push(args);
            await fetch(`https://probe.invalid${args.path}`);

            return {};
          },
        };
      },
    };
    const member = {
      key: "Probe credential.secretKey",
      kind: "string",
      owner: "Probe",
      path: "credential.secretKey",
    };
    const around = {
      beside: { credential: { publishableKey: undefined, secretKey: "overwritten" }, timeoutMs: 5 },
      request: { requiresSecretKey: true },
    };

    expect(await problemWith(modules, recipe, member, "sk_probe", true, false, around)).toBe(null);
    expect(seen.options).toEqual([
      { credential: { publishableKey: undefined, secretKey: "sk_probe" }, timeoutMs: 5 },
    ]);
    expect(seen.requests).toHaveLength(1);
    expect(seen.requests[0]).toMatchObject({ requiresSecretKey: true, surface: "rest" });

    // A rule that writes nothing around its option leaves the option alone.
    expect(await problemWith(modules, recipe, MEMBER, 5, true)).toBe(null);
    expect(seen.options.at(-1)).toEqual({ timeoutMs: 5 });
    expect(seen.requests.at(-1)).not.toHaveProperty("requiresSecretKey");
  });

  it("holds a blank value to its refusal by name, since it holds nothing to withhold", async () => {
    const { MountayaConfigurationError } = modules.client;
    const member = {
      key: "Probe credential.publishableKey",
      kind: "string",
      owner: "Probe",
      path: "credential.publishableKey",
    };
    const refusing = (message) => ({
      construct: () => {
        throw new MountayaConfigurationError(message);
      },
    });
    const run = (message, value) =>
      problemWith(modules, refusing(message), member, value, false, true);

    expect(await run('credential.publishableKey received a value starting with "".', "")).toBe(
      null,
    );
    expect(await run('the key received a value starting with "".', "")).toMatch(
      /does not name credential\.publishableKey/,
    );
    // A value that holds text is still withheld whole.
    expect(await run('credential.publishableKey is "sk_secret"', "sk_secret")).toMatch(
      /carries a value it withholds/,
    );
  });

  it("exempts the invalid values of a member that awaits its refusal, and holds its valid ones", async () => {
    const { MountayaConfigurationError } = modules.client;
    const member = { key: "Probe mint", kind: "function", owner: "Probe", path: "mint" };
    const mint = () => undefined;
    const rule = { invalid: [42, null], required: true, valid: [mint] };
    const awaiting = { "Probe mint": "Keeps what it is given." };
    const planted = {
      // An owner that builds with nothing, a valid value included.
      buildsNothing: {
        build: () => {
          throw new TypeError("probe");
        },
      },
      // The owner the entry describes: it keeps a value that is no function.
      keeps: { build: () => ({}) },
      // The owner once it refuses, which leaves the entry nothing to exempt.
      refuses: {
        build: (_modules, options) => {
          if (typeof options.mint !== "function") {
            throw new MountayaConfigurationError(`mint is ${labelOf(options.mint)}`);
          }

          return {};
        },
      },
    };
    const run = async (name) =>
      heldAndAwaited(await resultsOf([member], { Probe: planted[name] }, () => rule), awaiting);
    const reported = (results) =>
      results
        .filter(({ problem }) => problem !== null)
        .map(({ label, problem }) => `${label}: ${problem}`);

    const kept = await run("keeps");

    expect(reported(kept.awaited)).toEqual([
      "Probe mint = 42: accepts it",
      "Probe mint = null: accepts it",
    ]);
    expect(kept.held.map(({ label, problem }) => [label, problem])).toEqual([
      [`Probe mint = ${mint}`, null],
    ]);
    expect(staleEntries(kept.awaited, awaiting)).toEqual([]);

    // The valid half is no part of what the entry waits on: an owner that stopped building
    // with a valid value is reported, entry or no entry.
    const broken = await run("buildsNothing");

    expect(reported(broken.held)).toEqual([
      `Probe mint = ${mint}: refuses a valid value: TypeError: probe`,
    ]);
    expect(staleEntries(broken.awaited, awaiting)).toEqual([]);

    const refused = await run("refuses");

    expect(reported([...refused.awaited, ...refused.held])).toEqual([]);
    expect(staleEntries(refused.awaited, awaiting)).toEqual(["Probe mint"]);

    // A member no entry names is held whole.
    expect(
      heldAndAwaited(await resultsOf([member], { Probe: planted.keeps }, () => rule), {}),
    ).toMatchObject({ awaited: [], held: [{ valid: false }, { valid: false }, { valid: true }] });
  });

  it("reports a refusal that quotes a value its rule withholds, or names no option", async () => {
    const { MountayaConfigurationError } = modules.client;
    const member = {
      key: "Probe baseUrls.rest",
      kind: "url",
      owner: "Probe",
      path: "baseUrls.rest",
    };
    const refusing = (message) => ({
      construct: (_modules, options) => {
        throw new MountayaConfigurationError(message(options.baseUrls.rest));
      },
    });
    const secret = "https://ada:s3cret@api.example.com";
    const run = (message, value = secret) =>
      problemWith(modules, refusing(message), member, value, false, true);

    expect(await run((value) => `baseUrls.rest is "${value}"`)).toMatch(
      /its message carries a value it withholds/,
    );
    expect(await run((value) => `baseUrls.rest is ${value}; pass a URL`)).toMatch(
      /its message carries a value it withholds/,
    );
    expect(await run(() => "a base URL carries a password")).toMatch(
      /does not name baseUrls\.rest/,
    );
    expect(await run(() => "baseUrls.rest carries a username or a password")).toBe(null);

    // An empty value has nothing to carry, and a message that names its option keeps the rule.
    expect(await run(() => "baseUrls.rest is an empty string", "")).toBe(null);
    expect(await run((value) => `baseUrls.rest is ${String(value)}`, 42)).toMatch(
      /its message carries a value it withholds/,
    );

    // The rule's own half: a withheld value is a case that is told so.
    expect(
      casesOf(member)
        .filter(({ secret: told }) => told)
        .map(({ value }) => value),
    ).toEqual([
      "https://ada:s3cret@api.example.com",
      "https://ada@api.example.com",
      "ada:s3cret@api.example.com",
    ]);
  });

  it("reports an owner that is no client by what it constructs, and asks it for no request", async () => {
    const { MountayaConfigurationError } = modules.client;
    const member = { key: "Probe maxChars", kind: "number", owner: "Probe", path: "maxChars" };
    const parser = {
      build: (_modules, options) => {
        if (options.maxChars !== undefined && !(options.maxChars >= 1)) {
          throw new MountayaConfigurationError(`maxChars is ${options.maxChars}`);
        }
      },
    };

    expect(await problemWith(modules, parser, member, 4, true)).toBe(null);
    expect(await problemWith(modules, parser, member, undefined, true)).toBe(null);
    expect(await problemWith(modules, parser, member, 0, false)).toBe(null);
    expect(await problemWith(modules, parser, member, 0, true)).toMatch(/^refuses a valid value/);
    expect(await problemWith(modules, { build: () => undefined }, member, 0, false)).toBe(
      "accepts it",
    );
  });

  it("holds a refusal to the error its recipe names, and gives a required member no absent case", async () => {
    const { MountayaConfigurationError } = modules.client;
    const { MountayaElementsError } = modules.errors;
    const member = { key: "Probe intervalMs", kind: "number", owner: "Probe", path: "intervalMs" };
    const throwing = (Refusal) => ({
      build: (_modules, options) => {
        throw new Refusal(`intervalMs is ${options.intervalMs}`);
      },
      refusal: ({ errors }) => errors.MountayaElementsError,
    });

    expect(
      await problemWith(modules, throwing(MountayaElementsError), member, Number.NaN, false),
    ).toBe(null);
    expect(
      await problemWith(modules, throwing(MountayaConfigurationError), member, Number.NaN, false),
    ).toBe("throws MountayaConfigurationError: intervalMs is NaN, not a MountayaElementsError");

    const rule = { invalid: [-1], required: true, valid: [0] };

    expect(casesOf(member, rule)).toEqual([
      { around: NOTHING_AROUND, secret: false, valid: false, value: -1 },
      { around: NOTHING_AROUND, secret: false, valid: true, value: 0 },
    ]);
    expect(casesOf(member, { ...rule, required: undefined }).at(-1)).toEqual({
      around: NOTHING_AROUND,
      secret: false,
      valid: true,
      value: undefined,
    });
  });

  it("reports a per-call refusal that sends a request first", async () => {
    const { MountayaConfigurationError } = modules.client;
    const member = { ...MEMBER, path: "retry.maxRetries" };
    const sendsFirst = {
      call: async (_modules, options, fetch) => {
        await fetch("https://probe.invalid/");
        throw new MountayaConfigurationError(`retry.maxRetries is ${options.retry.maxRetries}`);
      },
    };

    expect(await problemWith(modules, sendsFirst, member, -1, false)).toBe(
      "refuses it only after sending a request",
    );
  });

  it("reports a valid value that is refused, and passes one that is carried", async () => {
    const { MountayaConfigurationError } = modules.client;
    const refusesEverything = {
      construct: () => {
        throw new MountayaConfigurationError("timeoutMs is 1");
      },
    };
    const carries = { construct: (_modules, _options, fetch) => transportOver(fetch) };

    expect(await problemWith(modules, refusesEverything, MEMBER, 1, true)).toMatch(
      /^refuses a valid value: MountayaConfigurationError/,
    );
    expect(await problemWith(modules, carries, MEMBER, 1, true)).toBe(null);
  });

  it("reports a validation stricter than the rule, through the valid half", async () => {
    const { MountayaConfigurationError } = modules.client;
    const member = {
      key: "Probe retry.maxRetries",
      kind: "number",
      owner: "Probe",
      path: "retry.maxRetries",
    };
    // Holds the retry count to the delays' timer bound, which refuses every invalid value by
    // name and a real configuration besides.
    const borrowsTheTimerBound = {
      construct: (_modules, options, fetch) => {
        const value = options.retry?.maxRetries;

        if (
          value !== undefined &&
          !(Number.isInteger(value) && value >= 0 && value <= MAX_TIMER_MS)
        ) {
          throw new MountayaConfigurationError(`retry.maxRetries is ${value}`);
        }

        return transportOver(fetch);
      },
    };
    const problems = [];

    for (const { secret, valid, value } of casesOf(member)) {
      const problem = await problemWith(
        modules,
        borrowsTheTimerBound,
        member,
        value,
        valid,
        secret,
      );

      if (problem !== null) {
        problems.push(`${labelOf(value)}: ${problem}`);
      }
    }

    expect(problems).toEqual(
      [2 ** 31, Number.MAX_SAFE_INTEGER].map(
        (value) =>
          `${value}: refuses a valid value: MountayaConfigurationError: retry.maxRetries is ${value}`,
      ),
    );
  });

  it("reports a validation that reads into an object the caller left undefined", async () => {
    const [retry] = nestingsOf([
      { key: "Probe retry.maxRetries", kind: "number", owner: "Probe", path: "retry.maxRetries" },
    ]);
    // Reads a member without asking whether its object was given.
    const dereferences = {
      construct: (_modules, options, fetch) => {
        if (options.retry.maxRetries < 0) {
          throw new TypeError("unreachable");
        }

        return transportOver(fetch);
      },
    };
    const carries = { construct: (_modules, _options, fetch) => transportOver(fetch) };

    expect(await problemWith(modules, dereferences, retry, undefined, true)).toMatch(
      /^refuses a valid value: TypeError/,
    );
    expect(await problemWith(modules, carries, retry, undefined, true)).toBe(null);
  });
});

describe("@mountaya/client refuses an option that cannot work", () => {
  /** The derivation over the client, computed once for every test below. */
  let members = [];

  beforeAll(() => {
    const { entries, program } = packageProgram(CLIENT);
    members = optionMembers(program, entries, PER_CALL, EVERY_KIND);
  }, DERIVATION_TIMEOUT_MS);

  /** The owners a client is constructed through, as opposed to the per-call bag. */
  const CONSTRUCTORS = Object.keys(RECIPES).filter(
    (owner) => RECIPES[owner].construct !== undefined,
  );

  it("derives the options a client is built and called with", () => {
    // The walk's control: a derivation that found nothing would leave nothing to validate, and
    // a gate over nothing reports a clean client in a clean client's words.
    const keys = members.map(({ key }) => key);

    for (const owner of CONSTRUCTORS) {
      for (const path of [
        "baseUrls.data",
        "baseUrls.rest",
        "baseUrls.tiles",
        "credential.publishableKey",
        "credential.sessionToken",
        "fetch",
        "language",
        "retry.baseDelayMs",
        "retry.maxDelayMs",
        "retry.maxRetries",
        "timeoutMs",
      ]) {
        expect(keys, `${owner} ${path} was not derived`).toContain(`${owner} ${path}`);
      }
    }

    // A secret key is a member of the credential a server builds a client with, and of no
    // credential the browser entry takes.
    expect(keys).toContain('Mountaya from "@mountaya/client" credential.secretKey');
    expect(keys).not.toContain('Mountaya from "@mountaya/client/browser" credential.secretKey');
    expect(members.find(({ path }) => path === "credential.sessionToken")?.kind).toBe(
      "function|string",
    );

    expect(keys).toContain('RequestOptions from "@mountaya/client" retry.maxRetries');
    expect(keys).toContain('PaginateOptions from "@mountaya/client" maxPages');
    expect(keys).toContain('PaginateOptions from "@mountaya/client" pageSize');

    // The objects those options nest in, each of which takes its own undefined case.
    const nestings = nestingsOf(members.filter((member) => isCovered(member))).map(
      ({ key }) => key,
    );

    expect(nestings).toEqual(
      expect.arrayContaining([
        ...CONSTRUCTORS.flatMap((owner) => [`${owner} baseUrls`, `${owner} retry`]),
        'RequestOptions from "@mountaya/client" retry',
      ]),
    );

    // The pass-overs are the ones structureOptions.mjs names: no error class, and no
    // standard-library type.
    expect(keys.filter((key) => /Error from|\bsignal\b/.test(key))).toEqual([]);
  });

  it("gives every derived member a case, of whichever kind it is", () => {
    expect(
      uncovered(members),
      "these options take no case: write their invalid and valid values into NUMBER_RULES, or " +
        "into STRING_AND_FUNCTION_RULES for a string or a function, and give their constructor " +
        "a recipe in RECIPES",
    ).toEqual([]);

    const numeric = (member) => member.kind === "number";
    const textual = (member) => /string|function/.test(member.kind);

    expect(
      [
        ...Object.keys(RECIPES).filter(
          (owner) => !members.some((member) => member.owner === owner),
        ),
        ...Object.keys(NUMBER_RULES).filter(
          (path) => !members.some((member) => numeric(member) && member.path === path),
        ),
        ...Object.keys(STRING_AND_FUNCTION_RULES).filter(
          (path) => !members.some((member) => textual(member) && member.path === path),
        ),
        ...Object.keys(AWAITING_REFUSAL).filter(
          (key) => !members.some((member) => member.key === key),
        ),
      ],
      "these recipes, rules and entries describe no derived member: the owner or the option is " +
        "gone. Delete each",
    ).toEqual([]);
  });

  it(
    "refuses every invalid value and carries every valid one",
    async () => {
      const covered = members.filter((member) => isCovered(member));
      // A credential is the one object a client cannot be built without, and each recipe lays
      // the case's over a key of its own, so its absence is no case a recipe can write.
      const nestings = nestingsOf(covered).filter(({ path }) => path !== "credential");
      const { awaited, held } = heldAndAwaited(await resultsOf([...covered, ...nestings]));

      // Printed before the assertions, so the count is something a reader SEES on a red run as
      // well as a green one.
      console.log(
        `option-validation: ${held.length} checked, ${awaited.length} exempt ` +
          `(AWAITING_REFUSAL ${Object.keys(AWAITING_REFUSAL).length} member(s))`,
      );

      // The control of the strings and the functions: each runs under every way a client is
      // built, the browser's included.
      for (const owner of CONSTRUCTORS) {
        for (const path of ["credential.publishableKey", "fetch", "language"]) {
          expect(
            held.some(({ key }) => key === `${owner} ${path}`),
            `${owner} ${path} ran no case`,
          ).toBe(true);
        }
      }

      expect(
        staleEntries(awaited),
        "these AWAITING_REFUSAL entries name a member whose every invalid value is refused: " +
          "its owner refuses it. Delete each",
      ).toEqual([]);

      expect(
        held
          .filter(({ problem }) => problem !== null)
          .map(({ label, problem }) => `${label}: ${problem}`),
        "these options are not held to their rule. An invalid value throws a " +
          "MountayaConfigurationError naming the option's path and the value, or the path alone " +
          "where the value is withheld, at construction or, for a per-call option, before the " +
          "first request; a valid value, undefined included, constructs and carries its request",
      ).toEqual([]);
    },
    DERIVATION_TIMEOUT_MS,
  );
});

describe("@mountaya/elements refuses an option that cannot work, where this process builds its owner", () => {
  /** The derivation over the elements, computed once for every test below. */
  let members = [];

  beforeAll(() => {
    const { entries, program } = packageProgram(ELEMENTS);
    members = optionMembers(program, entries, []);
  }, DERIVATION_TIMEOUT_MS);

  /** The members this process holds: those of an owner a recipe builds. */
  const built = () => members.filter(({ owner }) => owner in ELEMENTS_RECIPES);

  it("builds every derived owner here, or lists it as waiting on a renderer double", () => {
    const owners = [...new Set(members.map(({ owner }) => owner))].sort();

    // The walk's control: the owners below are derived, each with the option listed beside it.
    const keys = members.map(({ key }) => key);

    for (const key of [
      'MountayaMap from "@mountaya/elements" zoom',
      'MountayaMap from "@mountaya/elements" pitch',
      'MountayaMap from "@mountaya/elements" constraints.zoom.max',
      'SearchEngine from "@mountaya/elements" debounceMs',
      'VideoFlightEngine from "@mountaya/elements/camera" poseCacheSize',
      'createCanvasSurface from "@mountaya/elements/video" fps',
      'createIconProvider from "@mountaya/elements" strokeWidth',
    ]) {
      expect(keys, `${key} was not derived`).toContain(key);
    }

    expect(
      owners.filter(
        (owner) => !(owner in ELEMENTS_RECIPES) && !(owner in AWAITING_RENDERER_DOUBLE),
      ),
      "these owners take options and no case: give each a recipe in ELEMENTS_RECIPES where this " +
        "process can build it, or list it in AWAITING_RENDERER_DOUBLE with what it is built over",
    ).toEqual([]);

    expect(
      [
        ...Object.keys(AWAITING_RENDERER_DOUBLE).filter(
          (owner) => !owners.includes(owner) || owner in ELEMENTS_RECIPES,
        ),
        ...Object.keys(ELEMENTS_RECIPES).filter((owner) => !owners.includes(owner)),
      ],
      "these entries describe no derived owner, or one a recipe builds. Delete each",
    ).toEqual([]);

    expect(
      built()
        .filter(({ path }) => ELEMENTS_RULES[path] === undefined)
        .map(({ key }) => key),
      "these options of an owner this process builds take no case: write their invalid and " +
        "valid values into ELEMENTS_RULES",
    ).toEqual([]);

    const held = new Set(built().map(({ path }) => path));

    expect(
      Object.keys(ELEMENTS_RULES).filter((path) => !held.has(path)),
      "these ELEMENTS_RULES entries describe no option this process holds. Delete each",
    ).toEqual([]);
  });

  it(
    "refuses every invalid value and builds with every valid one",
    async () => {
      const results = [];

      for (const member of built()) {
        const recipe = ELEMENTS_RECIPES[member.owner];

        for (const { secret, valid, value } of casesOf(member, ELEMENTS_RULES[member.path])) {
          const problem = await problemWith(modules, recipe, member, value, valid, secret);

          results.push({ label: `${member.key} = ${labelOf(value)}`, problem });
        }
      }

      const waiting = members.filter(({ owner }) => owner in AWAITING_RENDERER_DOUBLE);

      console.log(
        `option-validation (elements): ${results.length} checked, ${waiting.length} exempt ` +
          `(AWAITING_RENDERER_DOUBLE ${Object.keys(AWAITING_RENDERER_DOUBLE).length} owner(s))`,
      );

      // The control: each owner a recipe builds ran a case.
      for (const owner of Object.keys(ELEMENTS_RECIPES)) {
        expect(
          results.some(({ label }) => label.startsWith(owner)),
          `${owner} ran no case`,
        ).toBe(true);
      }

      expect(
        results
          .filter(({ problem }) => problem !== null)
          .map(({ label, problem }) => `${label}: ${problem}`),
        "these options are not held to their rule. An invalid value throws a " +
          "MountayaElementsError naming the option's path and the value as the owner is built; " +
          "a valid value, undefined included where the option may be left out, builds it",
      ).toEqual([]);
    },
    DERIVATION_TIMEOUT_MS,
  );
});

describe("the list", () => {
  it("values every stated option by a sentence of its own", () => {
    for (const [path, reason] of Object.entries({
      ...AWAITING_REFUSAL,
      ...AWAITING_RENDERER_DOUBLE,
    })) {
      expect(typeof reason, path).toBe("string");
      expect(
        reason.length,
        `${path} needs a reason, not a label: say what the reader passes over and what derives it`,
      ).toBeGreaterThanOrEqual(30);
      expect(reason, `${path} is not a sentence`).toMatch(/\.$/);
    }
  });
});
