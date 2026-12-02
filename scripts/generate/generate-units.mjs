#!/usr/bin/env node
// Writes the modules that divide the client's Map Studio surface between its units, the core and
// the admin unit, from the `unit` the contract's SDK model states on every REST operation and every
// REST schema:
//
//   packages/client/src/rest/coreOperations.gen.ts   the core's operations, for `rest` at the root
//   packages/client/src/rest/coreResources.gen.ts    the core's schemas, named at the root
//   packages/client/src/rest/adminOperations.gen.ts  the admin unit's operations, for its `rest`
//   packages/client/src/rest/adminResources.gen.ts   the admin unit's schemas, named by its entry
//
//   node scripts/generate/generate-units.mjs            # write
//   node scripts/generate/generate-units.mjs --check    # compare only, non-zero on drift
//
// The contract ships every SDK's client as a core and an admin unit (its specification in
// `mountaya/schemas`, "The three layers, in every language"): the admin unit holds every
// operation of the `admin` group, webhook receiving and every schema only those reach, and
// `@mountaya/client/admin` is its entry point here. The operations and the schemas are printed
// whole by the platform's generator, from the published bundles, which state no unit:
// `operations.gen.ts`, `schema.gen.ts` and the root's former list, `resources.gen.ts`. So each
// unit's names are printed here, from the model, as lists that re-export from those whole modules,
// and an entry point publishes a unit by re-exporting its lists. A printer divides the client by
// that key and by no list of its own: a name moves between the units the day the contract moves
// it, and nothing here names one.
//
// A name is printed as the module it re-exports from spells it, which is the contract's name with
// one exception the platform's generator makes: the schema `Error` is `HTTPError`, which leaves the
// JavaScript global alone. That spelling is read off `schema.gen.ts` rather than restated, so the
// two printers never disagree about a name, and a name the model states that the module does not
// declare, or the other way round, is refused rather than left out of both units.
//
// The model is sdk/model.json of the `mountaya/schemas` checkout beside this repository, or of the
// one `MOUNTAYA_SCHEMAS_DIR` names, as `generate-webhook-events.mjs` reads it.
// `scripts/check/contract/contract-checkout.test.mjs` renders the modules from the checkout and
// compares each with the file on disk, so a contract that moved fails the root suite until this
// runs again, for the reason `generate-webhook-events.mjs` gives.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import process from "node:process";

import { isDirectRun } from "../lib/directRun.mjs";
import { schemasCheckout } from "../lib/schemasCheckout.mjs";

/** The `modelVersion` this generator reads. A model of another version is refused, unread. */
export const MODEL_VERSION = 2;

/** The units the contract divides a client into, each the unit a printed module is named for. */
const UNITS = ["core", "admin"];

/** This repository's root: the nearest ancestor whose manifest declares the workspaces. */
const repositoryRoot = () => {
  let directory = import.meta.dirname;

  for (;;) {
    const manifest = join(directory, "package.json");

    if (existsSync(manifest) && "workspaces" in JSON.parse(readFileSync(manifest, "utf8"))) {
      return directory;
    }

    const parent = dirname(directory);

    if (parent === directory) {
      throw new Error(`generate-units.mjs found no workspace root above ${import.meta.dirname}.`);
    }

    directory = parent;
  }
};

const ROOT = repositoryRoot();

/**
 * The model the modules are printed from, in the schemas checkout beside this repository, or in
 * the one `MOUNTAYA_SCHEMAS_DIR` names.
 */
const MODEL_PATH = join(schemasCheckout(ROOT).directory, "sdk", "model.json");

/** The directory of the client's generated Map Studio surface. */
const REST = join(ROOT, "packages", "client", "src", "rest");

/** The whole operations module the platform's generator prints, which the lists re-export. */
export const OPERATIONS_PATH = join(REST, "operations.gen.ts");

/** The whole schema module the platform's generator prints, which the lists re-export. */
export const SCHEMA_PATH = join(REST, "schema.gen.ts");

/** The modules this generator writes, by the key {@link renderUnits} answers each under. */
export const TARGET_PATHS = {
  adminOperations: join(REST, "adminOperations.gen.ts"),
  adminResources: join(REST, "adminResources.gen.ts"),
  coreOperations: join(REST, "coreOperations.gen.ts"),
  coreResources: join(REST, "coreResources.gen.ts"),
};

/**
 * The operation functions a printed operations module exports: each `export const` that takes a
 * transport and something after it. `bind`, which takes the transport alone, is the whole table
 * and no operation.
 *
 * @param source - The text of `operations.gen.ts`.
 * @returns Each operation's name.
 */
export const exportedOperations = (source) =>
  new Set(
    [...source.matchAll(/^export const (\w+) = \(transport: MountayaTransport, /gm)].map(
      ([, name]) => name,
    ),
  );

/**
 * The schemas a printed schema module names, by the contract's name: each `export type` that
 * aliases a member of `components["schemas"]`, mapped to the name it is exported under.
 *
 * @param source - The text of `schema.gen.ts`.
 * @returns The exported name of each schema, keyed by the contract's.
 */
export const exportedSchemas = (source) =>
  new Map(
    [...source.matchAll(/^export type (\w+) = _schemas\["(\w+)"\];$/gm)].map(
      ([, exported, name]) => [name, exported],
    ),
  );

/** A name list as an export clause writes one: a name to a line, in code-unit order. */
const clause = (names) => [...names].sort().map((name) => `  ${name},`);

/**
 * The header every printed module opens with: what it lists, the module it re-exports from, and
 * the member of the model the list is read from.
 */
const header = (what, from, key) => [
  "// GENERATED FILE. DO NOT EDIT.",
  "//",
  `// ${what}, re-exported from ${from} so that an entry point`,
  "// publishes the unit without a hand-maintained list. Printed from the mountaya/schemas",
  `// contract (sdk/model.json, the \`unit\` of each of \`rest.${key}\`) by`,
  "// scripts/generate/generate-units.mjs.",
  "//",
  "// Edit the contract in mountaya/schemas, not this file.",
  "",
];

/**
 * The modules that divide the Map Studio surface by unit: for each unit, the operations it
 * holds, re-exported from `operations.gen.ts`, and the schemas it holds, re-exported from
 * `schema.gen.ts` under the names that module gives them.
 *
 * Every fact is checked before a line is printed, and a model or a module this generator cannot
 * divide faithfully is refused by name rather than printed partially: a `modelVersion` it was not
 * written for, an operation or a schema whose unit is neither of {@link UNITS}, an operation or a
 * schema the model states that the printed modules do not, one they print that the model does not
 * state, and a unit that holds no operation or no schema.
 *
 * @param model - The parsed sdk/model.json.
 * @param printed - The text of the whole modules the lists re-export from: `operations`, that of
 *   `operations.gen.ts`, and `schema`, that of `schema.gen.ts`.
 * @returns Each module's text, by the key {@link TARGET_PATHS} names its file under.
 * @throws {Error} Where the model or the modules hold anything this generator cannot divide as
 *   stated.
 */
export const renderUnits = (model, printed) => {
  if (model?.modelVersion !== MODEL_VERSION) {
    throw new Error(
      `sdk/model.json is modelVersion ${JSON.stringify(model?.modelVersion)}, and this generator ` +
        `reads ${MODEL_VERSION}. Teach it the new format before it prints from one.`,
    );
  }

  const operations = model.rest?.operations;
  const schemas = model.rest?.schemas;
  if (!Array.isArray(operations) || !Array.isArray(schemas)) {
    throw new Error(
      "sdk/model.json declares no `rest.operations` or no `rest.schemas`, so there is no unit to print.",
    );
  }

  const unitless = [
    ...operations.map(({ operationId: name, unit }) => ({ name, unit })),
    ...schemas,
  ]
    .filter(({ unit }) => !UNITS.includes(unit))
    .map(({ name, unit }) => `${name} (${JSON.stringify(unit)})`);
  if (unitless.length > 0) {
    throw new Error(
      `sdk/model.json states no unit this generator prints for ${unitless.join(", ")}: ` +
        `each REST operation and schema is one of ${UNITS.join(" or ")}.`,
    );
  }

  const exported = exportedOperations(printed.operations);
  const stated = new Set(operations.map(({ operationId }) => operationId));
  const unprinted = [...stated].filter((name) => !exported.has(name));
  const unstated = [...exported].filter((name) => !stated.has(name));
  if (unprinted.length > 0 || unstated.length > 0) {
    throw new Error(
      "operations.gen.ts and the model disagree on the operations: " +
        `${unprinted.length > 0 ? `the module exports no ${unprinted.join(", ")}; ` : ""}` +
        `${unstated.length > 0 ? `the model states no ${unstated.join(", ")}; ` : ""}` +
        "regenerate the operations from the same contract as the model.",
    );
  }

  const named = exportedSchemas(printed.schema);
  const declared = new Set(schemas.map(({ name }) => name));
  const unnamed = [...declared].filter((name) => !named.has(name));
  const undeclared = [...named.keys()].filter((name) => !declared.has(name));
  if (unnamed.length > 0 || undeclared.length > 0) {
    throw new Error(
      "schema.gen.ts and the model disagree on the schemas: " +
        `${unnamed.length > 0 ? `the module names no ${unnamed.join(", ")}; ` : ""}` +
        `${undeclared.length > 0 ? `the model states no ${undeclared.join(", ")}; ` : ""}` +
        "regenerate the schemas from the same contract as the model.",
    );
  }

  const modules = {};
  for (const unit of UNITS) {
    const held = operations
      .filter((operation) => operation.unit === unit)
      .map(({ operationId }) => operationId);
    const types = schemas
      .filter((schema) => schema.unit === unit)
      .map(({ name }) => named.get(name));
    if (held.length === 0 || types.length === 0) {
      throw new Error(
        `sdk/model.json states no ${held.length === 0 ? "operation" : "schema"} of the ${unit} ` +
          "unit, and a unit this client publishes holds both.",
      );
    }

    modules[`${unit}Operations`] = [
      ...header(`The operations of the ${unit} unit`, "operations.gen.ts", "operations"),
      "export {",
      ...clause(held),
      '} from "./operations.gen.js";',
      "",
    ].join("\n");
    modules[`${unit}Resources`] = [
      ...header(`Every named schema of the ${unit} unit`, "schema.gen.ts", "schemas"),
      "export type {",
      ...clause(types),
      '} from "./schema.gen.js";',
      "",
    ].join("\n");
  }

  return modules;
};

/** Prints the modules from the checkout, or compares them with the files on disk under `--check`. */
const main = () => {
  if (!existsSync(MODEL_PATH)) {
    console.error(
      `generate-units: no model at ${MODEL_PATH}. Clone mountaya/schemas beside ` +
        "this repository, at the tag the client speaks.",
    );
    process.exit(1);
  }

  const modules = renderUnits(JSON.parse(readFileSync(MODEL_PATH, "utf8")), {
    operations: readFileSync(OPERATIONS_PATH, "utf8"),
    schema: readFileSync(SCHEMA_PATH, "utf8"),
  });
  const check = process.argv.includes("--check");
  let drifted = false;

  for (const [key, path] of Object.entries(TARGET_PATHS)) {
    const generated = modules[key];
    const target = relative(ROOT, path);

    if (check) {
      const held = existsSync(path) ? readFileSync(path, "utf8") : "";

      if (held === generated) {
        console.log(`generate-units: ${target} matches the model`);
      } else {
        console.error(`generate-units: ${target} drifted from the model.`);
        drifted = true;
      }

      continue;
    }

    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, generated);
    console.log(`generate-units: wrote ${target}`);
  }

  if (drifted) {
    console.error("Regenerate with: npm run generate:units");
    process.exit(1);
  }
};

if (isDirectRun(import.meta.url)) {
  main();
}
