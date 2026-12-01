import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "vite-plus/test";

import { fakeStudioClient } from "../../../test/clientTestHelpers.js";

/**
 * The REST adapter is the studio's persistence surface, and it travels with the handlers that
 * call it: a consumer who installs the studio gets the writes, or the studio does not work.
 *
 * What that costs is one rule, and it is derived rather than listed. `@mountaya/client`
 * publishes an operation table, so "a REST call a handler makes" has a definition nobody had to
 * type here: it is a method on `client.studio.*`. An endpoint reached any other way is one a
 * consumer cannot call, whatever it happens to be named, and the failure is invisible
 * otherwise, because such a call compiles, passes its own suite, and fails only on the day
 * somebody mounts the studio against the published contract.
 */
/**
 * The two lists this scan compares, gathered by KIND rather than by path.
 *
 * One `handlers/rest/` directory under one `handlers/` would put both a `readdirSync` away.
 * Under the domain-first layout a REST module sits in its own domain
 * (`itinerary/handlers/restItineraries.ts`, `zones/handlers/restZones.ts`) beside the tool
 * handler that calls it, which is the arrangement the split is for and the reason the prefix
 * exists: it is what tells the two apart in the directory they share.
 *
 * Walking for the kind keeps the scan exhaustive. A domain added tomorrow is covered the day it
 * has a handler, rather than on the day someone remembers this file.
 */
const SRC = join(import.meta.dirname, "..", "..");

const handlerModules = (dir: string): string[] =>
  readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      return handlerModules(full);
    }

    return dir.endsWith("handlers") && entry.endsWith(".ts") ? [full] : [];
  });

const ALL_HANDLERS = handlerModules(SRC);
const REST_MODULES = ALL_HANDLERS.filter((file) => /\/rest[A-Z]/.test(file));

/**
 * sourceModules lists a directory's production modules.
 *
 * `*TestHelpers.ts` are excluded alongside `*.test.ts`, and for the same reason rather than as
 * a convenience: they are the suites' shared fixtures (they build contexts, spy clients and
 * seeded stores), and they ship no more than a test does. `boundary.test.ts` at the root of
 * `src` draws the same line, and states why the exclusion is safe.
 */
const sourceModules = (files: string[]): string[] =>
  files.filter((file) => !file.includes(".test.") && !file.endsWith("TestHelpers.ts")).sort();

const code = (file: string): string => readFileSync(file, "utf8");

test("the scan reaches both directories", () => {
  // The positive control. Every rule below is a filter over these two lists, so a walk that
  // stopped resolving would report a clean adapter rather than a broken scan.
  expect(sourceModules(REST_MODULES).length).toBeGreaterThan(5);
  expect(sourceModules(ALL_HANDLERS).length).toBeGreaterThan(50);
});

test("every REST call the adapter makes is a published studio operation", () => {
  // Derived from the client's own operation table rather than from a list written here: a
  // method that stopped being published, or one invented against an endpoint the contract does
  // not carry, fails without anybody remembering to update a fixture.
  const client = fakeStudioClient();
  const published = new Set(
    Object.entries(client.studio).flatMap(([namespace, operations]) =>
      Object.keys(operations as Record<string, unknown>).map((name) => `${namespace}.${name}`),
    ),
  );

  expect(published.size).toBeGreaterThan(50);

  const called = sourceModules(REST_MODULES).flatMap((file) =>
    [...code(file).matchAll(/client\.studio\.(\w+)\.(\w+)\(/g)].map(
      ([, namespace, name]) => `${namespace}.${name}`,
    ),
  );

  expect(called.length).toBeGreaterThan(30);
  expect([...new Set(called)].filter((call) => !published.has(call)).sort()).toEqual([]);
});

test("no handler reaches the renderer, even for a type it could name elsewhere", () => {
  // `@mountaya/elements/editor` is renderer-bound by construction, so a handler importing a VALUE
  // from it puts MapLibre in the graph of an entry point that renders nothing, and the cost lands
  // on a consumer who took `@mountaya/studio/handlers` precisely because it is renderer-free.
  //
  // A TYPE is fine and is why this is not a specifier ban: `MapClient` and the video vocabulary
  // are named from there and erase at compile time. What is checked is the import FORM, which is
  // the only thing that distinguishes the two.
  const valueImports = sourceModules(ALL_HANDLERS).flatMap((file) =>
    [...code(file).matchAll(/^import\s+(?!type\s)([^;]*?)from\s+"([^"]+)"/gms)]
      .filter(([, , specifier]) => (specifier ?? "").includes("@mountaya/elements/editor"))
      // A brace list may still be entirely type-only, spelled per-name rather than per-import.
      .filter(([, clause]) => {
        const names = (clause ?? "").replace(/[{}]/g, "").split(",");

        return names.some((name) => name.trim() !== "" && !name.trim().startsWith("type "));
      })
      .map(([, , specifier]) => `${file} → ${specifier}`),
  );

  expect(valueImports).toEqual([]);
});
