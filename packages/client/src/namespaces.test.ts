import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";

import * as adminEntry from "./admin/index.js";
import { rest as adminRest, MountayaAdmin } from "./admin/index.js";
import * as browserEntry from "./browser.js";
import { Mountaya as BrowserMountaya, rest as browserRest } from "./browser.js";
import * as rootEntry from "./index.js";
import { Mountaya, rest } from "./index.js";
import * as operations from "./rest/operations.gen.js";
import { bind as bindRest } from "./rest/operations.gen.js";

/**
 * The shape of the bound client, which is generated from `x-sdk-namespace` in the contract
 * and is therefore the one thing about this package that no hand-written file
 * states.
 *
 * That is exactly why it is asserted here. The generator groups operations by an extension
 * it reads at build time, so a contract that lost the extension, or a generator that
 * stopped reading it, would emit a flat object and every test in this package would still
 * pass: the free functions, the transport and the error taxonomy are all unaffected. What
 * breaks is every caller, at the next release.
 */

const client = new Mountaya({ credential: { publishableKey: "pk_test_shape" } });

describe("client namespaces", () => {
  it("exposes the agent beside the two Map Studio scopes", () => {
    // `agent` is its own group rather than a studio resource because a run is not one: it
    // outlives the surface that started it, it is addressed by a run id the studio never
    // stores, and a caller can drive one with no map on the page at all.
    expect(Object.keys(bindRest(client.transport)).sort()).toEqual(["admin", "agent", "studio"]);
  });

  it("holds no organization half of its own, on either entry", () => {
    // The contract ships the client as two units, and the organization's operations are the admin
    // unit's: `new MountayaAdmin(client)` of `@mountaya/client/admin` answers them. A class that
    // kept the member would put the admin table in the core's surface again, for every application
    // that only draws a map.
    const browser = new BrowserMountaya({ credential: { publishableKey: "pk_test_shape" } });

    expect(client).not.toHaveProperty("admin");
    expect(browser).not.toHaveProperty("admin");
    // The control: the members the core does hold are there to be found.
    expect(client).toHaveProperty("studio");
    expect(browser).toHaveProperty("agent");
  });

  it("groups the map under studio", () => {
    // `organizations` holds the one organization operation of the core: resolving the
    // organization a publishable key belongs to, which an embed and a map read with the key alone.
    expect(Object.keys(client.studio).sort()).toEqual([
      "activities",
      "collab",
      "collections",
      "itineraries",
      "layers",
      "organizations",
      "zones",
    ]);
    expect(Object.keys(client.studio.organizations)).toEqual(["postOrganizationLookup"]);
  });

  it("groups the organization and the acting user under the admin unit's admin", () => {
    // The contract draws this line as a rule rather than an intention: a resource an API key
    // reaches is published. A key reaches an organization's keys, members, usage, billing and
    // webhooks, each taking `management` plus a session token, which is a narrowing of the
    // credential rather than a different one. It also reaches the acting user's own membership and
    // preferences, which take the `studio-embedded` scope and name that user.
    //
    // Members, invitations and webhooks have namespaces of their own, usage sits under
    // `organizations`, and the acting user's memberships, invitations, preferences and
    // notification preferences under `users`. Each is the contract's own grouping
    // (`x-sdk-namespace`), not a decision made here.
    expect(Object.keys(new MountayaAdmin(client)).sort()).toEqual([
      "billing",
      "invitations",
      "keys",
      "members",
      "organizations",
      "sessions",
      "users",
      "webhooks",
    ]);
  });

  it("reaches a method at scope.resource.operationId", () => {
    // One per namespace, named in full: the leaf is the contract's operationId verbatim
    // so these spellings are the public surface rather than examples.
    expect(client.studio.itineraries.getItineraries).toBeTypeOf("function");
    expect(client.studio.collections.getCollection).toBeTypeOf("function");
    expect(client.studio.zones.getZone).toBeTypeOf("function");
    expect(client.studio.layers.getLayers).toBeTypeOf("function");
    expect(new MountayaAdmin(client).organizations.patchOrganizationSettings).toBeTypeOf(
      "function",
    );
    expect(new MountayaAdmin(client).organizations.getOrganizationAiProviderConfig).toBeTypeOf(
      "function",
    );
    expect(new MountayaAdmin(client).members.patchOrganizationMember).toBeTypeOf("function");
    expect(new MountayaAdmin(client).invitations.postOrganizationInvitation).toBeTypeOf("function");
    expect(new MountayaAdmin(client).users.getMyOrganizations).toBeTypeOf("function");
    expect(new MountayaAdmin(client).sessions.postSession).toBeTypeOf("function");
    expect(new MountayaAdmin(client).webhooks.postOrganizationWebhookEndpoint).toBeTypeOf(
      "function",
    );
    expect(new MountayaAdmin(client).users.patchMyOrganizationNotificationPreferences).toBeTypeOf(
      "function",
    );
    expect(client.agent.runs.postAgentRun).toBeTypeOf("function");
    expect(client.studio.collab.postItineraryCollab).toBeTypeOf("function");
  });

  it("publishes the two surfaces a studio needs to be more than one reader", () => {
    // Collaboration and the agent are `studio-embedded`-scoped, which is the scope a key that
    // bootstraps a studio already holds: a published studio that could render but not
    // collaborate, or accept a prompt, would be a strictly smaller product than the one the key
    // scope describes.
    //
    // The three event streams are the read half and the two signal endpoints the write half,
    // named in full because a caller opening a stream needs the exact operationId.
    expect(client.agent.runs.getAgentRunEvents).toBeTypeOf("function");
    expect(client.agent.runs.postAgentRunInput).toBeTypeOf("function");
    expect(client.agent.runs.postAgentRunFeedback).toBeTypeOf("function");
    expect(client.studio.collab.getItineraryEvents).toBeTypeOf("function");
    expect(client.studio.collab.getZoneEvents).toBeTypeOf("function");
    expect(client.studio.collab.getOrganizationEvents).toBeTypeOf("function");
    expect(client.studio.collab.postZoneCollab).toBeTypeOf("function");
  });

  it("keeps sub-resources with the resource that owns their path", () => {
    // Segments, waypoints and the collection link tables are folded into their parent
    // rather than given namespaces of their own, so a caller learns five studio names
    // instead of nine. The operationId already says which sub-resource it touches.
    expect(client.studio.itineraries.postItinerarySegmentSplit).toBeTypeOf("function");
    expect(client.studio.itineraries.patchItineraryWaypoint).toBeTypeOf("function");
    expect(client.studio.itineraries.postItineraryPublication).toBeTypeOf("function");
    expect(client.studio.itineraries.getItineraryShareLink).toBeTypeOf("function");
    expect(client.studio.collections.postCollectionZones).toBeTypeOf("function");
    expect(client.studio.collections.deleteCollectionZone).toBeTypeOf("function");
  });

  it("publishes both catalogs the studio reads to draw itself", () => {
    // The layer manifest and the activity taxonomy are the two catalogs a studio cannot draw
    // without, and both are published for the same reason: @mountaya/elements resolves every
    // terrain and overlay slug through the manifest, and every routing engine and default
    // speed through the taxonomy. A published SegmentList that could not tell whether an
    // activity can be routed would offer an engine picker on a walk and none on a ride.
    //
    // A taxonomy nothing published consumed would be console-only and would not belong here.
    // This one is consumed by the studio's own components, which is why it is on the published
    // surface rather than an inconsistency with the rule above.
    expect(client.studio.layers.getLayers).toBeTypeOf("function");
    expect(client.studio.activities.getActivities).toBeTypeOf("function");

    // The free functions too, since that is the half a caller could otherwise still import
    // past the namespace.
    expect(Object.keys(rest)).toContain("getActivities");
  });

  it("leaves the Tile and Data APIs flat", () => {
    // They are separate surfaces with their own base URLs and quota domains, not scopes of
    // the Map Studio API, so a second level there would imply a symmetry that does not hold.
    expect(client.tiles.getItinerariesSpecification).toBeTypeOf("function");
    expect(client.data.directions).toBeTypeOf("function");

    // The tile routes are URL templates a map library expands, never client methods. They
    // carry `x-sdk-ignore: true` in the contract and the generator skips them,
    // so this is the one gate that reads the SHIPPED surface rather than the contract: it
    // fails on a regenerated artifact even if the marker is intact upstream.
    expect(Object.keys(client.tiles).filter((name) => name.endsWith("Tile"))).toEqual([]);
  });

  it("gives the browser entry point the same shape", () => {
    // The browser client narrows the CREDENTIAL, never the surface: a cookie-authenticated
    // console is a browser app that legitimately administers its own organization.
    const browser = new BrowserMountaya({ credential: { publishableKey: "pk_test_shape" } });

    expect(Object.keys(browser.studio).sort()).toEqual(Object.keys(client.studio).sort());
    expect(Object.keys(new MountayaAdmin(browser)).sort()).toEqual(
      Object.keys(new MountayaAdmin(client)).sort(),
    );
    expect(Object.keys(browser.agent).sort()).toEqual(Object.keys(client.agent).sort());
  });

  it("reaches every namespace the contract declares from the client itself", () => {
    // The generated table is the whole REST surface; the class assigns it field by field, and
    // a field is the one thing here that codegen does not write. A namespace the contract
    // grows therefore lands in `bindRest` and nowhere a caller can see it: every generated file
    // has it, and `mountaya.<namespace>` reads `undefined`. The one namespace the class does not
    // hold is the admin unit's, which `new MountayaAdmin(client)` answers whole.
    //
    // Derived from the bind result rather than listed, so the next one fails here instead of
    // in a consumer's editor.
    const browser = new BrowserMountaya({ credential: { publishableKey: "pk_test_shape" } });
    const table = bindRest(client.transport);
    const declared = Object.keys(table).filter((namespace) => namespace !== "admin");

    expect(declared.length).toBeGreaterThan(1);
    expect(Object.keys(new MountayaAdmin(client)).sort()).toEqual(Object.keys(table.admin).sort());

    for (const namespace of declared) {
      expect(client, `Mountaya.${namespace}`).toHaveProperty(namespace);
      expect(browser, `browser Mountaya.${namespace}`).toHaveProperty(namespace);
    }
  });

  it("publishes one error taxonomy, identical on both entry points", () => {
    // The classes a caller catches on. They are declared in one module and re-exported by
    // hand from two, so a name that reaches only one entry point still compiles and still
    // ships, and fails as an undefined constructor in exactly one of the two builds. The
    // list is spelled out rather than compared entry-to-entry so that dropping a name from
    // both is a failure too.
    const taxonomy = [
      "MountayaApiError",
      "MountayaAuthenticationError",
      "MountayaBadRequestError",
      "MountayaBillingError",
      "MountayaConfigurationError",
      "MountayaConflictError",
      "MountayaConnectionError",
      "MountayaDataError",
      "MountayaError",
      "MountayaForbiddenError",
      "MountayaIdempotencyKeyInUseError",
      "MountayaIdempotentAnswerUnavailableError",
      "MountayaMethodNotAllowedError",
      "MountayaNotFoundError",
      "MountayaPayloadTooLargeError",
      "MountayaPreconditionFailedError",
      "MountayaRateLimitError",
      "MountayaSelectionError",
      "MountayaServerError",
    ];

    // Classes only: a class is spelled in PascalCase, so the predicates that end in `Error`
    // (`isMountayaError`, `isMountayaApiError`) are functions this list does not describe.
    const errorNames = (entry: Record<string, unknown>): string[] =>
      Object.keys(entry)
        .filter((name) => /^[A-Z]\w*Error$/.test(name))
        .sort();

    expect(errorNames(rootEntry), "index.ts").toEqual(taxonomy);
    expect(errorNames(browserEntry), "browser.ts").toEqual(taxonomy);
    // A refused webhook delivery is the admin unit's, which publishes its error and nothing of
    // the taxonomy above: a caller catches the rest on the default entry's classes.
    expect(errorNames(adminEntry), "admin/index.ts").toEqual(["MountayaWebhookSignatureError"]);
  });

  it("publishes the structural predicates and every 402 code, identical on both entry points", () => {
    // What a caller classifies with where `instanceof` cannot reach, a value thrown by a second
    // copy of this package, and the code every 402 carries. Each is published from both
    // entries, since a browser bundle meets both failures as often as a server does.
    for (const [label, entry] of [
      ["index.ts", rootEntry],
      ["browser.ts", browserEntry],
    ] as const) {
      expect(entry.isMountayaError, label).toBeTypeOf("function");
      expect(entry.isMountayaApiError, label).toBeTypeOf("function");
      expect(entry.PAYMENT_REQUIRED_CODE, label).toBe("PAYMENT_REQUIRED");
      expect(
        Object.keys(entry)
          .filter((name) => name.endsWith("_REQUIRED_CODE"))
          .sort(),
        label,
      ).toEqual(["PAYMENT_REQUIRED_CODE"]);
    }
  });

  it("offers every Map Studio type of its unit at its entry point, and each type at one", () => {
    // The type surface of each unit is generated (coreResources.gen.ts and adminResources.gen.ts,
    // from the unit the contract states of each schema) rather than curated, because a curated
    // list drifts both ways: it names a type no operation returns, and omits one that several do.
    // This asserts the files agree: a hand-written list creeping back in shows up as an entry that
    // names fewer types than its unit has, and a type left out of both units as one no entry names.
    const listed = (module: string): string[] =>
      [
        ...readFileSync(join(import.meta.dirname, "rest", module), "utf8").matchAll(
          /^ {2}(\w+),$/gm,
        ),
      ]
        .map((m) => m[1] ?? "")
        .sort();
    const core = listed("coreResources.gen.ts");
    const adminUnit = listed("adminResources.gen.ts");

    for (const [entry, list] of [
      ["index.ts", "./rest/coreResources.gen.js"],
      ["browser.ts", "./rest/coreResources.gen.js"],
      [join("admin", "index.ts"), "../rest/adminResources.gen.js"],
    ] as const) {
      const source = readFileSync(join(import.meta.dirname, entry), "utf8");

      expect(source, entry).toContain(`export type * from "${list}";`);
      expect(source, entry).not.toMatch(
        /export type \{[^}]*\} from "[./]+\/rest\/schema\.gen\.js"/,
      );
      expect(source, entry).not.toContain("rest/resources.gen.js");
    }

    const schema = readFileSync(join(import.meta.dirname, "rest", "schema.gen.ts"), "utf8");
    const declared = [...schema.matchAll(/^export type (\w+) = _schemas\[/gm)].map((m) => m[1]);

    // The controls: each unit holds names, and the two hold every name the contract declares, once.
    expect(core.length).toBeGreaterThan(100);
    expect(adminUnit.length).toBeGreaterThan(50);
    expect(core.filter((name) => adminUnit.includes(name))).toEqual([]);
    expect([...core, ...adminUnit].sort()).toEqual(declared.slice().sort());
    // One of each, by name: an itinerary is the map's, a membership the organization's.
    expect(core).toContain("ItineraryWithDetails");
    expect(adminUnit).toContain("Membership");
  });

  it("publishes the GeoJSON geometry a Map Studio answer holds, under a name of its own", () => {
    // A declaration file names an inferred answer through a name an entry point publishes
    // directly. A Map Studio answer holds a `Geometry` of `geojson`, which is this package's own
    // dependency: under an installer that does not hoist it, a consumer's module cannot name it
    // from its own directory, and an exported function that returns `getItinerary(...)`
    // unannotated does not compile (TS2883). So each entry publishes the name itself.
    for (const entry of ["index.ts", "browser.ts"]) {
      const source = readFileSync(join(import.meta.dirname, entry), "utf8");

      expect(source, entry).toContain('import type { Geometry } from "geojson";');
      expect(source, entry).toContain("export type { Geometry };");
    }
  });

  it("names the types its own operations answer with, a core operation's at the core's entry", () => {
    // The failure the generated lists exist to prevent: a caller receives a value it cannot
    // name. The subjects are DERIVED from the operations rather than listed, because a list is
    // right on the day it is written and silently wrong afterwards: it goes stale in both
    // directions, missing a type a new operation answers with, and asserting one that no
    // operation answers with any more. A core operation's answer is named by the core, which an
    // application that never imports the admin unit holds alone.
    const schema = readFileSync(join(import.meta.dirname, "rest", "schema.gen.ts"), "utf8");
    const read = (module: string): string =>
      readFileSync(join(import.meta.dirname, "rest", module), "utf8");
    const core = read("coreResources.gen.ts");
    const adminUnit = read("adminResources.gen.ts");
    const coreOperations = new Set(Object.keys(rest));

    // Every schema an operation names as its success `data`, whether one or an array of them,
    // by the operation that answers it. The lookbehind is load-bearing: without it `metadata:`
    // matches too, and the paging and conflict envelopes join a list that is supposed to be what
    // a caller RECEIVES.
    const table = schema.slice(schema.indexOf("export interface operations {"));
    const starts = [...table.matchAll(/^ {4}(\w+): \{$/gm)];
    const answered = starts.flatMap((start, index) => {
      const body = table.slice(start.index, starts[index + 1]?.index ?? table.length);

      return [
        ...body.matchAll(/(?<![\w.])data:\s*components\["schemas"\]\["(\w+)"\](?:\[\])?;/g),
      ].map((match) => ({ name: match[1] ?? "", operation: start[1] ?? "" }));
    });

    // The parse's own control. A regex that matched nothing would report the rule as holding
    // while checking none of it.
    expect(new Set(answered.map(({ name }) => name)).size).toBeGreaterThan(10);
    expect(answered).toContainEqual({ name: "ItineraryWithDetails", operation: "getItinerary" });
    expect(answered).toContainEqual({ name: "Membership", operation: "getMyOrganizations" });

    const named = (list: string, name: string): boolean => list.includes(`\n  ${name},\n`);
    expect(
      answered.filter(({ name }) => !named(core, name) && !named(adminUnit, name)),
      "answered under no name",
    ).toEqual([]);
    expect(
      answered.filter(({ name, operation }) => coreOperations.has(operation) && !named(core, name)),
      "a core operation's answer named by the admin unit alone",
    ).toEqual([]);
  });

  it("names the answer of every Data API operation, on both entry points", () => {
    // The Data API's types are published as the namespace `DataSchema`, and a declaration file
    // names a type through a name an entry point exports directly, never through a member of a
    // namespace. So each answer is exported by name beside it, and the list is held to the
    // operations: an operation the contract adds fails here until its answer has a name, and
    // a name whose operation is gone fails as stale. The consumer suite
    // `tests/consumer/client/inferredAnswers.test.ts` compiles what the names are for.
    const operations = readFileSync(join(import.meta.dirname, "data", "operations.gen.ts"), "utf8");
    const answered = [
      ...new Set(
        [...operations.matchAll(/\): Promise<DataResult<(\w+), S>> =>/g)].flatMap(
          (match) => match[1] ?? [],
        ),
      ),
    ].sort();

    // The parse's own control.
    expect(answered.length).toBeGreaterThan(5);
    expect(answered).toContain("GeocodeResult");
    expect(answered).toHaveLength(Object.keys(client.data).length);

    for (const entry of ["index.ts", "browser.ts"]) {
      const source = readFileSync(join(import.meta.dirname, entry), "utf8");
      const named = /export type \{([^}]+)\} from "\.\/data\/schema\.gen\.js";/.exec(source)?.[1];

      expect(
        (named ?? "")
          .split(",")
          .map((name) => name.trim())
          .filter((name) => name !== "")
          .sort(),
        entry,
      ).toEqual(answered);
    }
  });

  it("still exports every operation as a flat free function, from its unit's entry point", () => {
    // The tree-shakeable half. Grouping is a convenience on top of it, not a replacement:
    // a caller importing one operation should not pull in a hundred. The core's are `rest` of the
    // default and the browser entry, the admin unit's are `rest` of `@mountaya/client/admin`, and
    // between them they are every operation the generated module holds, each once.
    expect(rest.getItineraries).toBeTypeOf("function");
    expect(adminRest.patchOrganizationSettings).toBeTypeOf("function");
    expect(Object.keys(adminRest)).toContain("postSession");
    expect(Object.keys(rest)).not.toContain("postSession");
    expect(Object.keys(rest)).not.toContain("patchOrganizationSettings");
    expect(Object.keys(browserRest).sort()).toEqual(Object.keys(rest).sort());

    const generated = Object.keys(operations).filter((name) => name !== "bind");
    expect(Object.keys(rest).filter((name) => name in adminRest)).toEqual([]);
    expect([...Object.keys(rest), ...Object.keys(adminRest)].sort()).toEqual(generated.sort());
    // The free function is the generated one, re-exported, never a second implementation.
    expect(adminRest.postSession).toBe(operations.postSession);
    expect(rest.getItineraries).toBe(operations.getItineraries);
  });
});

/** One method a caller reaches through the client, with the doc comment an editor shows for it. */
interface BoundMethod {
  /** The comment of the free function of the same name, one sentence a line. */
  readonly free: readonly string[];
  /** The comment's text, one sentence a line, without its tags. */
  readonly lines: readonly string[];
  /** The operation's name, which is the free function's too. */
  readonly name: string;
  /** What a caller writes after the client, such as `studio.itineraries.getItinerary`. */
  readonly path: string;
  /** Each `@see` tag: the text it holds, and whether its link resolves to a declaration. */
  readonly sees: ReadonlyArray<{ readonly resolved: boolean; readonly text: string }>;
}

/**
 * A surface an entry point binds: its name, the depth its methods sit at under it, and the
 * directory of the generated module whose free functions it binds.
 */
type BoundSurface = readonly [name: string, depth: number, directory: string];

/**
 * What each entry point binds, and what holds it: the members of its `Mountaya` class, or, in the
 * admin unit, the members of its `MountayaAdmin` class, which are the admin namespace's resources.
 */
const boundEntries: Readonly<
  Record<
    string,
    { readonly holder: "Mountaya" | "MountayaAdmin"; readonly surfaces: readonly BoundSurface[] }
  >
> = {
  [join("admin", "index.ts")]: { holder: "MountayaAdmin", surfaces: [["admin", 2, "rest"]] },
  "browser.ts": {
    holder: "Mountaya",
    surfaces: [
      ["agent", 2, "rest"],
      ["studio", 2, "rest"],
      ["tiles", 1, "tiles"],
      ["data", 1, "data"],
    ],
  },
  "index.ts": {
    holder: "Mountaya",
    surfaces: [
      ["agent", 2, "rest"],
      ["studio", 2, "rest"],
      ["tiles", 1, "tiles"],
      ["data", 1, "data"],
    ],
  },
};

/**
 * boundMethodsOf answers every method an entry point binds, read through the type checker from
 * what holds it down: the comment and the tags are the ones an editor shows on
 * `mountaya.studio.itineraries.getItinerary` or
 * `new MountayaAdmin(mountaya).keys.getOrganizationPublishableKeys`,
 * wherever the generator wrote them.
 *
 * @param entry The entry point's module, relative to this directory, a key of
 *   {@link boundEntries}.
 * @throws For a configuration that cannot be read, and for a class, a function or a generated
 *   module the program does not hold.
 */
const boundMethodsOf = (entry: string): readonly BoundMethod[] => {
  const configPath = join(import.meta.dirname, "../tsconfig.test.json");
  const { config, error } = ts.readConfigFile(configPath, ts.sys.readFile);
  if (error !== undefined) {
    throw new Error(ts.flattenDiagnosticMessageText(error.messageText, "\n"));
  }

  const { options } = ts.parseJsonConfigFileContent(config, ts.sys, dirname(configPath));
  const path = join(import.meta.dirname, entry);
  const program = ts.createProgram({ options, rootNames: [path] });
  const checker = program.getTypeChecker();

  const exportsOf = (file: string): readonly ts.Symbol[] => {
    const source = program.getSourceFile(file);
    const module = source === undefined ? undefined : checker.getSymbolAtLocation(source);
    if (module === undefined) {
      throw new Error(`${file} is not a module of the program`);
    }

    return checker.getExportsOfModule(module);
  };

  const linesOf = (symbol: ts.Symbol): readonly string[] =>
    ts
      .displayPartsToString(symbol.getDocumentationComment(checker))
      .split("\n")
      .filter((line) => line !== "");

  const bound = boundEntries[entry];
  const exported = exportsOf(path).find((symbol) => symbol.name === bound?.holder);
  if (bound === undefined || exported === undefined) {
    throw new Error(`${entry} exports no ${bound?.holder ?? "holder this suite knows"}`);
  }

  // A name an entry re-exports is an alias of the declaration a module beside it makes.
  const holder =
    (exported.flags & ts.SymbolFlags.Alias) === 0 ? exported : checker.getAliasedSymbol(exported);

  const methods: BoundMethod[] = [];
  const walk = (
    type: ts.Type,
    depth: number,
    at: string,
    free: ReadonlyMap<string, ts.Symbol>,
  ): void => {
    for (const member of checker.getPropertiesOfType(type)) {
      const memberPath = `${at}.${member.name}`;
      if (depth > 1) {
        walk(checker.getTypeOfSymbol(member), depth - 1, memberPath, free);
        continue;
      }

      const operation = free.get(member.name);
      methods.push({
        free: operation === undefined ? [] : linesOf(operation),
        lines: linesOf(member),
        name: member.name,
        path: memberPath,
        sees: member
          .getJsDocTags(checker)
          .filter((tag) => tag.name === "see")
          .map((tag) => ({
            resolved: (tag.text ?? []).some((part) => part.kind === "linkName" && "target" in part),
            text: ts.displayPartsToString(tag.text),
          })),
      });
    }
  };

  for (const [surface, depth, directory] of bound.surfaces) {
    const operations = exportsOf(join(import.meta.dirname, directory, "operations.gen.ts"));
    const free = new Map(operations.map((symbol) => [symbol.name, symbol]));

    if (bound.holder === "MountayaAdmin") {
      // The admin unit's class holds the admin namespace's resources as its own members.
      walk(checker.getDeclaredTypeOfSymbol(holder), depth, surface, free);
      continue;
    }

    const member = checker.getPropertyOfType(checker.getDeclaredTypeOfSymbol(holder), surface);
    if (member === undefined) {
      throw new Error(`${entry}: Mountaya declares no ${surface}`);
    }

    walk(checker.getTypeOfSymbol(member), depth, surface, free);
  }

  return methods;
};

describe("the bound methods, as an editor shows them", () => {
  // A README teaches `mountaya.studio.itineraries.getItinerary(...)`, so the bound form is where
  // a caller hovers. The comment is written by the generator onto each member of `bind`, apart
  // from the free function's, and a generator that stops writing it changes no type and no
  // behaviour: every other suite passes over a client whose methods say nothing.
  for (const [entry, { holder, surfaces }] of Object.entries(boundEntries)) {
    describe(entry, () => {
      const methods = boundMethodsOf(entry);

      it("reaches the methods of every surface", () => {
        // The walk's own control: a holder whose members resolved to nothing would hold every
        // assertion below over an empty list.
        for (const [surface] of surfaces) {
          expect(
            methods.filter((method) => method.path.startsWith(`${surface}.`)).length,
            surface,
          ).toBeGreaterThan(0);
        }
        const paths = methods.map((method) => method.path);
        if (holder === "MountayaAdmin") {
          expect(paths).toContain("admin.sessions.postSession");
          expect(paths).toContain("admin.keys.getOrganizationPublishableKeys");
        } else {
          expect(paths).toContain("studio.itineraries.getItinerary");
          expect(paths).toContain("data.directions");
        }
      });

      it("documents each one with its operation's summary and credential", () => {
        // The first line is the summary and the last is the credential the operation takes, or
        // its route where it states none. Both are the free function's own, so the two forms of
        // one operation never describe it differently.
        expect(
          methods
            .filter(
              (method) =>
                method.lines.length === 0 ||
                method.lines[0] !== method.free[0] ||
                method.lines.at(-1) !== method.free.at(-1) ||
                method.lines.some((line) => !method.free.includes(line)),
            )
            .map((method) => method.path),
        ).toEqual([]);
      });

      it("names the route of each REST and Tile operation", () => {
        expect(
          methods
            .filter((method) => !method.path.startsWith("data."))
            .filter(
              (method) =>
                !method.lines.some((line) =>
                  /^(GET|PUT|POST|DELETE|PATCH|HEAD|OPTIONS) \//.test(line),
                ),
            )
            .map((method) => method.path),
        ).toEqual([]);
      });

      it("points each one at its free function, by a link that resolves", () => {
        expect(
          methods
            .filter(
              (method) =>
                method.sees.length !== 1 ||
                method.sees[0]?.text !== `{@link ${method.name}}` ||
                method.sees[0]?.resolved !== true,
            )
            .map((method) => method.path),
        ).toEqual([]);
      });
    });
  }
});

/** Every word a text quotes directly ahead of the word `scope`, in the order it quotes them. */
const scopesQuotedIn = (text: string): readonly string[] =>
  [...text.matchAll(/`([a-z-]+)`\s+scope\b/g)].flatMap((mention) => mention[1] ?? []);

describe("the publishable-key scopes the README names", () => {
  // A scope is the contract's word and the README is hand-written, so a scope the contract
  // renames or removes stays in the README as an instruction to enable something no key
  // carries. Every scope the README quotes is read against the generated enum.
  const readme = readFileSync(join(import.meta.dirname, "../README.md"), "utf8");
  const schema = readFileSync(join(import.meta.dirname, "rest", "schema.gen.ts"), "utf8");
  const operations = readFileSync(join(import.meta.dirname, "rest", "operations.gen.ts"), "utf8");

  const declared = [
    ...(/^ {8}PublishableKeyScope: (.+);$/m.exec(schema)?.[1] ?? "").matchAll(/"([a-z-]+)"/g),
  ].flatMap((member) => member[1] ?? []);

  it("reads the scopes off the contract's own enum", () => {
    // The control: an enum the expression stopped finding would refute nothing below.
    expect(declared).toContain("publishing");
    expect(declared).toContain("management");
  });

  it("quotes no scope the contract does not declare", () => {
    const quoted = scopesQuotedIn(readme);

    expect(quoted.length).toBeGreaterThan(0);
    expect(quoted.filter((scope) => !declared.includes(scope))).toEqual([]);
  });

  it("names for getItinerary the scopes its doc comment names", () => {
    const comment =
      /\* (Requires a publishable key[^\n]+)\n \*\/\nexport const getItinerary = /.exec(
        operations,
      )?.[1] ?? "";
    const entry = readme.slice(readme.indexOf("### A `403` on an operation the key should reach"));
    const sentence = /both name ([^.]+)\./.exec(entry)?.[1] ?? "";

    expect(scopesQuotedIn(comment).length).toBeGreaterThan(0);
    expect(scopesQuotedIn(sentence)).toEqual(scopesQuotedIn(comment));
  });
});
