#!/usr/bin/env node
// Writes packages/client/src/core/rules/webAddresses.gen.ts, where the JSON body each operation of
// the Map Studio API takes holds a web address, from `rest.operations` of the contract's SDK model.
//
//   node scripts/generate/generate-web-addresses.mjs            # write
//   node scripts/generate/generate-web-addresses.mjs --check    # compare only, non-zero on drift
//
// The model is sdk/model.json of the `mountaya/schemas` checkout beside this repository, or of
// the one `MOUNTAYA_SCHEMAS_DIR` names: the contract's shapes restated once for every generator,
// and each SDK repository owns the program that prints its own language from it. The rest of the
// client's `*.gen.ts` is printed from the published bundles by the platform's generator, whose
// types spell a `format: uri` member as a string and whose operations state nothing of it; this
// module is printed here because a web address a caller builds is held to a scheme before any
// request leaves, and the model states, member by member, which strings of a body are web
// addresses.
//
// `scripts/check/contract/contract-checkout.test.mjs` renders the module from the checkout and
// compares it with the file on disk, so a contract that moved fails the root suite until this runs
// again, for the reason `generate-webhook-events.mjs` gives.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import process from "node:process";

import { isDirectRun } from "../lib/directRun.mjs";
import { schemasCheckout } from "../lib/schemasCheckout.mjs";

/** The `modelVersion` this generator reads. A model of another version is refused, unread. */
export const MODEL_VERSION = 2;

/** The media type of a body the client writes as JSON, the one a mask is printed for. */
const JSON_MEDIA_TYPE = "application/json";

/** The kinds of type that hold no string, and so no web address. */
const LEAF_KINDS = new Set(["any", "boolean", "integer", "number"]);

/** The kinds of schema that hold no string a caller writes as a web address. */
const LEAF_SCHEMAS = new Set(["enum", "geojson"]);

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
      throw new Error(
        `generate-web-addresses.mjs found no workspace root above ${import.meta.dirname}.`,
      );
    }

    directory = parent;
  }
};

const ROOT = repositoryRoot();

/**
 * The model the module is printed from, in the schemas checkout beside this repository, or in the
 * one `MOUNTAYA_SCHEMAS_DIR` names.
 */
const MODEL_PATH = join(schemasCheckout(ROOT).directory, "sdk", "model.json");

/** The module this generator writes. */
export const TARGET_PATH = join(
  ROOT,
  "packages",
  "client",
  "src",
  "core",
  "rules",
  "webAddresses.gen.ts",
);

/** A property name as a member is written: bare where it is an identifier, quoted otherwise. */
const memberName = (name) => (/^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name));

/**
 * The masks of a model's request bodies: a function from a type to the web address mask it
 * holds, or undefined for one that holds none.
 *
 * A mask is `true` for a web address itself, an object naming each field that holds one, and a
 * one-element array for a list whose every element does. What no mask can spell is refused by
 * name rather than printed partially, since a member left out of a mask is a web address the
 * client would send unchecked: a web address among the values of a map or the extra keys of an
 * object, under a union, whose members a value names only by its discriminator, or inside a
 * schema that holds itself.
 */
const maskReader = (model) => {
  const schemas = new Map((model.rest.schemas ?? []).map((schema) => [schema.name, schema]));

  const schemaNamed = (name, where) => {
    const schema = schemas.get(name);
    if (schema === undefined) {
      throw new Error(`${where} names the schema ${name}, which the model does not declare.`);
    }

    return schema;
  };

  // Whether a schema reaches a web address at all, whatever path it takes, for a schema met
  // again inside itself: one that reaches none needs no mask there, and one that does cannot be
  // spelled by one.
  const reaches = (type, seen) => {
    switch (type.kind) {
      case "string":
        return type.format === "uri";
      case "array":
        return reaches(type.items, seen);
      case "map":
        return reaches(type.values, seen);
      case "object":
        return (
          type.properties.some((property) => reaches(property.type, seen)) ||
          (type.additional !== undefined && reaches(type.additional, seen))
        );
      case "ref": {
        if (seen.has(type.name)) {
          return false;
        }

        const schema = schemaNamed(type.name, "a type");
        const inner = new Set([...seen, type.name]);
        if (schema.kind === "object") {
          return reaches({ ...schema, kind: "object" }, inner);
        }

        if (schema.kind === "alias") {
          return reaches(schema.type, inner);
        }

        if (schema.kind === "union") {
          return schema.members.some((member) =>
            reaches({ kind: "ref", name: member.type }, inner),
          );
        }

        return false;
      }
      default:
        return false;
    }
  };

  const fieldsOf = (properties, additional, where, stack) => {
    if (additional !== undefined && maskOf(additional, `${where}.*`, stack) !== undefined) {
      throw new Error(
        `${where} holds a web address among the extra keys it takes, which no mask spells.`,
      );
    }

    const fields = properties
      .map((property) => [property.name, maskOf(property.type, `${where}.${property.name}`, stack)])
      .filter(([, mask]) => mask !== undefined);

    return fields.length === 0 ? undefined : Object.fromEntries(fields);
  };

  const maskOf = (type, where, stack) => {
    if (LEAF_KINDS.has(type.kind)) {
      return undefined;
    }

    switch (type.kind) {
      case "string":
        return type.format === "uri" ? true : undefined;
      case "array": {
        const element = maskOf(type.items, `${where}[]`, stack);

        return element === undefined ? undefined : [element];
      }
      case "map":
        if (maskOf(type.values, `${where}{}`, stack) !== undefined) {
          throw new Error(
            `${where} holds a web address among the values of a map, which no mask spells.`,
          );
        }

        return undefined;
      case "object":
        return fieldsOf(type.properties, type.additional, where, stack);
      case "ref": {
        const schema = schemaNamed(type.name, where);
        if (stack.includes(type.name)) {
          if (reaches(type, new Set())) {
            throw new Error(
              `${where} holds ${type.name} inside itself, and it reaches a web address, which no mask spells.`,
            );
          }

          return undefined;
        }

        const inner = [...stack, type.name];
        if (LEAF_SCHEMAS.has(schema.kind)) {
          return undefined;
        }

        if (schema.kind === "object") {
          return fieldsOf(schema.properties, schema.additional, where, inner);
        }

        if (schema.kind === "alias") {
          return maskOf(schema.type, where, inner);
        }

        if (schema.kind === "union") {
          if (reaches(type, new Set())) {
            throw new Error(
              `${where} holds a web address under the union ${type.name}, whose members no mask tells apart.`,
            );
          }

          return undefined;
        }

        throw new Error(
          `${where} names ${type.name}, a schema of kind ${schema.kind} this generator does not read.`,
        );
      }
      default:
        throw new Error(`${where} holds a type of kind ${type.kind} this generator does not read.`);
    }
  };

  return maskOf;
};

/** A mask as TypeScript writes it, its fields in alphabetical order. */
const printMask = (mask) => {
  if (mask === true) {
    return "true";
  }

  if (Array.isArray(mask)) {
    return `[${printMask(mask[0])}]`;
  }

  const fields = Object.keys(mask)
    .sort()
    .map((field) => `${memberName(field)}: ${printMask(mask[field])}`);

  return `{ ${fields.join(", ")} }`;
};

/**
 * The module the model's `rest.operations` describes: one member of `requestWebAddresses` per
 * operation whose JSON body holds a web address, in the order of the operation ids.
 *
 * Every fact is checked against the model before a line is printed, and a model this generator
 * cannot read faithfully is refused by name rather than printed partially: a `modelVersion` it was
 * not written for, a type or a schema of a kind it does not know, a schema the model does not
 * declare, and a web address no mask spells.
 *
 * @param model - The parsed sdk/model.json.
 * @returns The module's text.
 * @throws {Error} Where the model holds anything this generator cannot print as stated.
 */
export const renderWebAddresses = (model) => {
  if (model?.modelVersion !== MODEL_VERSION) {
    throw new Error(
      `sdk/model.json is modelVersion ${JSON.stringify(model?.modelVersion)}, and this generator ` +
        `reads ${MODEL_VERSION}. Teach it the new format before it prints from one.`,
    );
  }

  const operations = model.rest?.operations;
  if (!Array.isArray(operations) || operations.length === 0) {
    throw new Error("sdk/model.json declares no `rest.operations`, so there is no body to read.");
  }

  const maskOf = maskReader(model);
  const entries = operations
    .flatMap((operation) => {
      const body = (operation.requestBody?.content ?? []).find(
        (content) => content.mediaType === JSON_MEDIA_TYPE,
      );
      const mask =
        body === undefined ? undefined : maskOf(body.type, `${operation.operationId}'s body`, []);

      return mask === undefined ? [] : [{ mask, operation }];
    })
    .sort((a, b) => (a.operation.operationId < b.operation.operationId ? -1 : 1));

  const lines = [
    "// GENERATED FILE. DO NOT EDIT.",
    "//",
    "// Where the JSON body each operation of the Map Studio API takes holds a web address,",
    "// generated from the mountaya/schemas contract (sdk/model.json, `rest.operations`) by",
    "// scripts/generate/generate-web-addresses.mjs: every member its request body types `format: uri`.",
    "//",
    "// Edit the contract in mountaya/schemas, not this file.",
    "",
    'import type { WebAddressMask } from "./webAddress.js";',
    "",
    "/**",
    " * requestWebAddresses names, by operation id, where the JSON body a caller builds holds a web",
    " * address, as a {@link WebAddressMask}. An operation whose body holds none is left out.",
    " */",
    "export const requestWebAddresses: { readonly [operationId: string]: WebAddressMask } = {",
  ];

  for (const { mask, operation } of entries) {
    lines.push(`  /** ${operation.method} ${operation.path} */`);
    lines.push(`  ${memberName(operation.operationId)}: ${printMask(mask)},`);
  }

  lines.push("};", "");

  return lines.join("\n");
};

/** Prints the module from the checkout, or compares it with the file on disk under `--check`. */
const main = () => {
  if (!existsSync(MODEL_PATH)) {
    console.error(
      `generate-web-addresses: no model at ${MODEL_PATH}. Clone mountaya/schemas beside ` +
        "this repository, at the tag the client speaks.",
    );
    process.exit(1);
  }

  const generated = renderWebAddresses(JSON.parse(readFileSync(MODEL_PATH, "utf8")));
  const target = relative(ROOT, TARGET_PATH);

  if (process.argv.includes("--check")) {
    const held = existsSync(TARGET_PATH) ? readFileSync(TARGET_PATH, "utf8") : "";

    if (held !== generated) {
      console.error(`generate-web-addresses: ${target} drifted from the model.`);
      console.error("Regenerate with: npm run generate:web-addresses");
      process.exit(1);
    }

    console.log(`generate-web-addresses: ${target} matches the model`);
    return;
  }

  mkdirSync(dirname(TARGET_PATH), { recursive: true });
  writeFileSync(TARGET_PATH, generated);
  console.log(`generate-web-addresses: wrote ${target}`);
};

if (isDirectRun(import.meta.url)) {
  main();
}
