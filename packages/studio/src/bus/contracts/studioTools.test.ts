import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, join, relative, sep } from "node:path";

import { expect, test } from "vite-plus/test";

import { studioCapabilitySchema } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { ToolBus } from "../rules/bus.js";
import { createStudioHandlers } from "../rules/handlerRegistry.js";
import { registerStudioTools } from "../rules/studioRegistry.js";
import { studioToolContracts } from "./studioTools.js";

/**
 * What holds the namespace modules together, since the table is assembled rather than
 * written.
 *
 * A single object literal is self-checking in one way a spread is not: two entries with the
 * same key are a syntax error a reader can see. Assembled from modules, a duplicate is a
 * silent last-one-wins, and the losing entry is a contract a consumer reads in one file and
 * never gets. Everything here exists because an assembled table gives up that guarantee, or
 * because `as const` on a bare literal gives fewer than it looks like it does.
 */

/**
 * SRC is the package's `src`, the root the namespace modules are read from: `MODULES` is every
 * module of a `contracts/` directory under it, read rather than listed.
 *
 * Every `contracts/` directory, because the layout is domain-first: the itinerary's contracts
 * sit with the itinerary's rules, stores and handlers rather than in one folder of contracts.
 * Walking the tree for the KIND directory rather than reading one path is what keeps this
 * exhaustive: a new domain is covered the day it has a contract, and nobody has to remember to
 * add it here.
 */
const SRC = join(import.meta.dirname, "..", "..");

/**
 * The `contracts/` modules that are NOT a tool namespace, each with the reason.
 *
 *   bus/contracts/noData.ts       the `output` of a verb that answers no data, in a leaf
 *   bus/contracts/shared.ts       the vocabulary more than one namespace's contracts are written in
 *   bus/contracts/studioTools.ts  the assembled table itself
 *   chrome/contracts/snapshot.ts  the schemas of the studio's snapshot, which the chrome reads
 *                                 state as their `output`. It declares no tool.
 *   video/contracts/cameraSchemas.ts   the camera plan's schemas, built over
 *   video/contracts/profileSchemas.ts  `@mountaya/elements/camera`'s tuples. They validate a PLAN
 *                                      arriving over the tool seam rather than declaring tools of
 *                                      their own, which is why they are contracts-kind and
 *                                      namespace-less.
 *   plugins/contracts/ids.ts      the name grammars, the slot vocabulary and the plugin shape.
 *   plugins/contracts/plugin.ts   A plugin's own tools are declared by the PLUGIN and validated
 *   plugins/contracts/slots.ts    at install, so there is no table here for the studio's own
 *                                 assembly to spread, which is the whole point of the entry.
 *
 * Named rather than inferred from "exports no table", because inferring it would mean a
 * namespace module that lost its table reads as an exemption instead of as the failure it is.
 *
 * Keyed by PATH, not by basename. On a basename the list would be an exemption repo-wide: a
 * `shared.ts` in any domain's `contracts/` (and `shared` is exactly the name a domain reaches
 * for) would be silently excused, exporting no table and validating nothing, with this suite
 * reporting that every namespace module it found was correct. The entries name `bus/` or
 * `video/` specifically for that reason, and the freshness test below keeps them naming files
 * that exist.
 */
const NOT_A_NAMESPACE = [
  "bus/contracts/noData.ts",
  "bus/contracts/shared.ts",
  "bus/contracts/studioTools.ts",
  "chrome/contracts/snapshot.ts",
  "plugins/contracts/ids.ts",
  "plugins/contracts/plugin.ts",
  "plugins/contracts/slots.ts",
  "video/contracts/cameraSchemas.ts",
  "video/contracts/profileSchemas.ts",
];

/** The path an entry is spelled as: relative to `src`, with forward slashes on every platform. */
const relativeToSrc = (file: string): string => relative(SRC, file).split(sep).join("/");

const contractModules = (dir: string): string[] =>
  readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      return contractModules(full);
    }

    return dir.endsWith("contracts") &&
      entry.endsWith(".ts") &&
      !entry.endsWith(".test.ts") &&
      !NOT_A_NAMESPACE.includes(relativeToSrc(full))
      ? [full]
      : [];
  });

const MODULES = contractModules(SRC).sort();

/** loaded pairs each module with the one contract table it exports. */
const loaded = await Promise.all(
  MODULES.map(async (file) => {
    const module = (await import(file)) as Record<string, unknown>;
    const tables = Object.entries(module).filter(([name]) => name.endsWith("ToolContracts"));

    return { file, tables };
  }),
);

test("the walk found the namespace modules", () => {
  // The positive control every assertion below rests on. A rename of this directory, or a
  // filter that stopped matching, would make each of them pass over an empty set.
  expect(MODULES.length).toBeGreaterThan(3);
});

test("every exemption still names a file", () => {
  // The other way this list fails, and the one a basename spelling could never catch: an entry
  // for a module that has been renamed, moved or deleted sits here forever excusing nothing, and
  // the next module to land on that path inherits an exemption written for something else.
  const onDisk = new Set(
    contractModules(SRC)
      .concat(
        // The exempted ones are filtered OUT of the walk by construction, so the walk alone cannot
        // tell "this file is gone" from "this file is exempt". Read back independently.
        NOT_A_NAMESPACE.map((entry) => join(SRC, ...entry.split("/"))).filter((file) =>
          existsSync(file),
        ),
      )
      .map((file) => relative(SRC, file).split(sep).join("/")),
  );

  expect(NOT_A_NAMESPACE.filter((entry) => !onDisk.has(entry))).toEqual([]);

  // And the control for the reader: a path spelled as a bare basename must NOT match, or the rule
  // would accept the spelling it exists to refuse.
  expect(onDisk.has("shared.ts")).toBe(false);
  expect(onDisk.has("bus/contracts/shared.ts")).toBe(true);
});

test("each namespace module exports exactly one contract table", () => {
  // The shape the assembly assumes. A module exporting two tables has one of them wired into
  // `index.ts` and the other reachable from nowhere, which reads as a missing contract.
  expect(loaded.map(({ file, tables }) => [file, tables.length])).toEqual(
    MODULES.map((file) => [file, 1]),
  );
});

test("every contract a namespace module declares is in the assembled table", () => {
  // The failure this catches is adding a module and forgetting the spread in `index.ts`: the
  // contracts compile, the file looks finished, and nothing publishes them.
  const assembled = new Set(Object.keys(studioToolContracts));
  const orphaned = loaded.flatMap(({ file, tables }) =>
    tables.flatMap(([, table]) =>
      Object.keys(table as object)
        .filter((name) => !assembled.has(name))
        .map((name) => `${file} → ${name}`),
    ),
  );

  expect(orphaned).toEqual([]);
});

test("no two namespace modules declare the same tool", () => {
  // A spread resolves a collision silently, in file order, and the losing definition is the one
  // a reader was looking at. The count is what says it: the assembled table is smaller than the
  // sum of its parts exactly when something was overwritten.
  const declared = loaded.flatMap(({ tables }) =>
    tables.flatMap(([, table]) => Object.keys(table as object)),
  );

  expect(declared).toHaveLength(Object.keys(studioToolContracts).length);
});

test("every contract sits in the module its namespace names", () => {
  // `studio.zone.create` declared in `itinerary.ts` compiles, assembles and dispatches. It is
  // only wrong to a reader, which is exactly the kind of wrong that survives.
  const misfiled = loaded.flatMap(({ file, tables }) =>
    tables.flatMap(([, table]) =>
      Object.keys(table as object)
        .filter((name) => name.split(".")[1] !== basename(file, ".ts"))
        .map((name) => `${file} → ${name}`),
    ),
  );

  expect(misfiled).toEqual([]);
});

test("a bus registers the tools in the order of its handler map, not of this table", () => {
  // The order a model reads the tools in is the order a bus registered them in, and
  // `registerStudioTools` registers a handler map in the map's own key order. The table is read
  // by name, so the order its modules are spread in reaches no manifest: a contract that sits in
  // another module has another place among this table's keys and the same place in a manifest.
  const handlers = createStudioHandlers();
  const bus = new ToolBus<StudioToolContext>();
  registerStudioTools(bus, handlers);

  const order = Object.keys(handlers);
  expect(order.length).toBe(Object.keys(studioToolContracts).length);
  expect(bus.registered().map(({ name }) => name)).toEqual(order);

  const manifest = bus
    .manifest(new Set(["authenticated", "editor", "embedding"]))
    .map(({ name }) => name);
  expect(manifest.length).toBeGreaterThan(100);
  expect(manifest).toEqual(order.filter((name) => manifest.includes(name)));

  // The control: two verbs handed over against the table's order register as handed over.
  const table = Object.keys(studioToolContracts);
  expect(table.indexOf("studio.alert.dismiss")).toBeLessThan(
    table.indexOf("studio.itinerary.segment.rename"),
  );

  const reversed = new ToolBus<StudioToolContext>();
  registerStudioTools(reversed, {
    "studio.itinerary.segment.rename": () => ({ ok: true, summary: "renamed" }),
    "studio.alert.dismiss": () => ({ ok: true, summary: "dismissed" }),
  });
  expect(reversed.registered().map(({ name }) => name)).toEqual([
    "studio.itinerary.segment.rename",
    "studio.alert.dismiss",
  ]);
});

test("every published capability is one the studio actually grants", () => {
  // `as const` on a bare literal keeps each string's type and checks none of them. A contract
  // gated on "editr" compiles, assembles, and refuses every caller at runtime, and only ever
  // for the hosts that adopted it, since a contract nobody spreads into a `StudioTool` is never
  // compared against `StudioCapability` at all.
  const unknown = Object.entries(studioToolContracts)
    .filter(([, contract]) => !studioCapabilitySchema.safeParse(contract.capability).success)
    .map(([name, contract]) => `${name} → ${contract.capability}`);

  expect(unknown).toEqual([]);
});

test("every contract name is a studio verb, spelled the way the bus dispatches it", () => {
  // The namespace segment is camelCase like every other, not lowercase: `studio.shareLink.mint`
  // is the name the bus dispatches and a published tool name is frozen (it is a method name in
  // every language an SDK is generated for). A pattern that lowercased it would be asking the
  // contract to match the test rather than the other way round.
  const malformed = Object.keys(studioToolContracts).filter(
    (name) => !/^studio\.[a-zA-Z]+(\.[a-zA-Z]+)+$/.test(name),
  );

  expect(malformed).toEqual([]);
});

test("every contract says what its tool does", () => {
  // The description is the model-facing half and the only part of a contract a reader cannot
  // infer from the schema. An empty one is a tool an agent will not choose.
  const silent = Object.entries(studioToolContracts)
    .filter(([, contract]) => contract.description.trim().length < 20)
    .map(([name]) => name);

  expect(silent).toEqual([]);
});
