import { readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";

import * as surface from "./index.js";
import * as query from "./query.js";

/**
 * Everything this package publishes, listed by hand.
 *
 * A published symbol is a support obligation until the next major, and the way one arrives is
 * never a decision: it is a helper exported so a sibling module could reach it, and the barrel
 * that re-exports it because that is what the barrel does. Neither step looks like adding
 * public API. This list is the step that does: adding a name here is where somebody has to
 * decide that a consumer should have it.
 *
 * So it is deliberately NOT derived from the barrel. `generate-readme-exports.mjs` already
 * derives the README's table from these exports, which keeps the documentation honest and
 * cannot say anything about whether the surface should have grown: regenerate, and the
 * document agrees with whatever happened. The friction has to sit somewhere the derivation
 * cannot reach.
 *
 * The kind (type or value) is part of each entry. A name demoted from a value to a type
 * still appears in every export list and still type-checks at the call site that only names
 * it in a type position, while erasing at runtime for the consumer who called it.
 */
const published: Record<string, "type" | "value"> = {
  MountayaProvider: "value",
  MountayaProviderProps: "type",
  useMountaya: "value",
  useMountayaOrNull: "value",

  MountayaKeys: "type",
  MountayaListingQueryOptions: "type",
  MountayaQueryOptions: "type",
  MountayaResourceQueryOptions: "type",
  mountayaInfiniteQueryOptions: "value",
  mountayaKeys: "value",
  mountayaQueryOptions: "value",
  OperationAnswerOf: "type",
  OperationArgsOf: "type",
  OperationIdOf: "type",
  OperationInfiniteQueryOptions: "type",
  OperationQueryOptions: "type",
  OperationRequestOptions: "type",
  OperationSelectionOf: "type",
  PagedOperationIdOf: "type",
  useMountayaCustomQuery: "value",
  useMountayaKeys: "value",
  useMountayaMutation: "value",
  useMountayaQuery: "value",

  UseSessionTokenOptions: "type",
  UseSessionTokenResult: "type",
  useSessionToken: "value",

  activitiesQueryKey: "value",
  activitiesQueryOptions: "value",
  layersQueryKey: "value",
  layersQueryOptions: "value",
  useActivities: "value",
  useLayers: "value",

  collectionQueryOptions: "value",
  collectionSpecificationQueryOptions: "value",
  collectionsInfiniteQueryOptions: "value",
  ItineraryReadOptions: "type",
  itinerariesInfiniteQueryOptions: "value",
  itineraryQueryOptions: "value",
  itinerarySpecificationQueryOptions: "value",
  StudioInfiniteQueryOptions: "type",
  StudioQueryOptions: "type",
  useCollection: "value",
  useCollectionSpecification: "value",
  useCollections: "value",
  useItineraries: "value",
  useItinerary: "value",
  useItinerarySpecification: "value",
  useZone: "value",
  useZones: "value",
  ZoneReadOptions: "type",
  zoneQueryOptions: "value",
  zonesInfiniteQueryOptions: "value",

  studioResourceKey: "value",
};

/**
 * Everything `@mountaya/client-react/query` publishes, listed by hand for the reason
 * {@link published} is.
 *
 * The entry exists for a Server Component, which cannot call a function the `"use client"` root
 * exports, so what belongs on it is what a server prefetch needs and nothing that needs React:
 * the key builders, the catalog keys, the studio's resource key and every read's options.
 * `MountayaKeys`, `MountayaQueryOptions`, `MountayaResourceQueryOptions` and
 * `MountayaListingQueryOptions` stay off it, because each describes a hook: the bound builder
 * `useMountayaKeys` returns, and the options a query hook takes.
 */
const publishedQuery: Record<string, "type" | "value"> = {
  mountayaInfiniteQueryOptions: "value",
  mountayaKeys: "value",
  mountayaQueryOptions: "value",
  OperationAnswerOf: "type",
  OperationArgsOf: "type",
  OperationIdOf: "type",
  OperationInfiniteQueryOptions: "type",
  OperationQueryOptions: "type",
  OperationRequestOptions: "type",
  OperationSelectionOf: "type",
  PagedOperationIdOf: "type",

  activitiesQueryKey: "value",
  activitiesQueryOptions: "value",
  layersQueryKey: "value",
  layersQueryOptions: "value",

  collectionQueryOptions: "value",
  collectionSpecificationQueryOptions: "value",
  collectionsInfiniteQueryOptions: "value",
  ItineraryReadOptions: "type",
  itinerariesInfiniteQueryOptions: "value",
  itineraryQueryOptions: "value",
  itinerarySpecificationQueryOptions: "value",
  StudioInfiniteQueryOptions: "type",
  StudioQueryOptions: "type",
  studioResourceKey: "value",
  ZoneReadOptions: "type",
  zoneQueryOptions: "value",
  zonesInfiniteQueryOptions: "value",
};

/**
 * barrelExports reads a barrel's own export list, kind included.
 *
 * Parsed with the TypeScript compiler rather than matched with a regular expression: a
 * per-specifier `type` modifier, a whole `export type { … }` clause and an `as` rename all read
 * wrong to a pattern, and the compiler reads them the way a consumer's compiler will.
 */
const barrelExports = (barrel: string): Record<string, "type" | "value"> => {
  const path = join(import.meta.dirname, barrel);
  const source = ts.createSourceFile(
    path,
    readFileSync(path, "utf8"),
    ts.ScriptTarget.ESNext,
    true,
  );
  const names: Record<string, "type" | "value"> = {};

  for (const statement of source.statements) {
    if (
      !ts.isExportDeclaration(statement) ||
      statement.exportClause === undefined ||
      !ts.isNamedExports(statement.exportClause)
    ) {
      continue;
    }

    for (const element of statement.exportClause.elements) {
      names[element.name.text] = statement.isTypeOnly || element.isTypeOnly ? "type" : "value";
    }
  }

  return names;
};

describe("@mountaya/client-react published surface", () => {
  it("publishes exactly the names decided on, and no more", () => {
    // The failure this catches, in both directions: a helper that leaked out through the
    // barrel, and a name removed or renamed, which is a break for every consumer who imported
    // it, and is invisible in this repository because nothing here imports the barrel.
    expect(barrelExports("index.ts")).toEqual(published);
  });

  it("ships every value at runtime, not only in the declarations", () => {
    // The barrel is source; this is the module. A name exported as a value and implemented as
    // a type-only re-export compiles, appears in every list above, and is `undefined` at the
    // consumer's call, which is the one failure a source-level list cannot see.
    const values = Object.entries(published)
      .filter(([, kind]) => kind === "value")
      .map(([name]) => name);

    for (const name of values) {
      expect(surface, `${name} is exported as a value but missing at runtime`).toHaveProperty(name);
    }
  });

  it("exports no type as a runtime binding", () => {
    // The inverse, and the reason each entry carries its kind. A type published as a value is a
    // name a consumer can `import { … }` without `type`, which survives until their bundler
    // resolves it to nothing.
    const types = Object.entries(published)
      .filter(([, kind]) => kind === "type")
      .map(([name]) => name);

    for (const name of types) {
      expect(surface, `${name} is a type and must not exist at runtime`).not.toHaveProperty(name);
    }
  });
});

describe("@mountaya/client-react/query published surface", () => {
  it("publishes exactly the names decided on, and no more", () => {
    // The same friction as the root's list, for an entry a Server Component imports: a name
    // arriving here is a name a server bundle carries, and a hook arriving here is a module the
    // entry cannot load without React.
    expect(barrelExports("query.ts")).toEqual(publishedQuery);
  });

  it("is republished by the root, name for name and kind for kind", () => {
    // A client component and a Server Component build one cache entry only while they build one
    // key, so the root keeps every name this entry publishes. Dropping one from the root would
    // break every consumer who imported it there, and demoting a value to a type there would
    // leave them `undefined` at runtime while their editor stays quiet.
    const root = barrelExports("index.ts");
    const missing = Object.entries(publishedQuery)
      .filter(([name, kind]) => root[name] !== kind)
      .map(([name, kind]) => `${name} (${kind}, root has ${root[name] ?? "nothing"})`);

    expect(missing, "The root republishes every name of ./query, with the same kind").toEqual([]);
  });

  it("hands the root and the entry one binding per value", () => {
    // Identity rather than presence: a root that declared its own copy of a builder would keep
    // every name and still let the two drift apart. The built entries are separate bundles, so
    // this holds for the source the root re-exports from; `boundary.test.ts` holds the build.
    const root = new Map(Object.entries(surface));
    const entry = new Map(Object.entries(query));
    const values = Object.entries(publishedQuery)
      .filter(([, kind]) => kind === "value")
      .map(([name]) => name);

    // The control: a filter that matched nothing would pass the loop below vacuously.
    expect(values.length).toBeGreaterThan(0);

    for (const name of values) {
      expect(query, `${name} is exported as a value but missing at runtime`).toHaveProperty(name);
      expect(root.get(name), `${name} is a different binding on the root`).toBe(entry.get(name));
    }
  });

  it("exports no type as a runtime binding", () => {
    const types = Object.entries(publishedQuery)
      .filter(([, kind]) => kind === "type")
      .map(([name]) => name);

    for (const name of types) {
      expect(query, `${name} is a type and must not exist at runtime`).not.toHaveProperty(name);
    }
  });
});
