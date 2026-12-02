#!/usr/bin/env node
// Writes packages/client/src/core/rules/nullMasks.gen.ts, the members a value of each REST schema,
// and the answer of each REST operation, reads null where it leaves them out, from `rest` of the
// contract's SDK model, and packages/client/src/events/rules/collabNulls.gen.ts, those a
// collaboration frame reads, apart, so that `@mountaya/client/events` carries them alone: a bundler
// places a module whole, and the feed reads nothing else of the first.
//
//   node scripts/generate/generate-null-masks.mjs            # write
//   node scripts/generate/generate-null-masks.mjs --check    # compare only, non-zero on drift
//
// The model is sdk/model.json of the `mountaya/schemas` checkout beside this repository, or of
// the one `MOUNTAYA_SCHEMAS_DIR` names, as `generate-web-addresses.mjs` reads it. The rest of the
// client's `*.gen.ts` is printed from the published bundles by the platform's generator, whose
// types spell a required member that may be null as `T | null` and whose operations state nothing
// of it; this module is printed here because an answer that leaves such a member out would hand a
// caller `undefined` behind that type, and the model states, member by member, which are required
// and which may be null.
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

/** The kinds of type that hold no member, and so no member that reads null. */
const LEAF_KINDS = new Set(["any", "boolean", "integer", "null", "number", "string"]);

/** The kinds of schema that hold no member a mask names. */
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
        `generate-null-masks.mjs found no workspace root above ${import.meta.dirname}.`,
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
  "nullMasks.gen.ts",
);

/** The module the masks of a collaboration frame are printed into. */
export const COLLAB_TARGET_PATH = join(
  ROOT,
  "packages",
  "client",
  "src",
  "events",
  "rules",
  "collabNulls.gen.ts",
);

/** The union every frame of a collaboration feed is typed as. */
const COLLAB_FRAME_SCHEMA = "CollabStreamEvent";

/** A property name as a member is written: bare where it is an identifier, quoted otherwise. */
const memberName = (name) => (/^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name));

/** The name a schema's mask is printed under: its name, its first letter lowercase, then `Nulls`. */
const maskName = (schema) => `${schema.charAt(0).toLowerCase()}${schema.slice(1)}Nulls`;

/** The tag of a mask that refers to a schema's own mask by the schema's name. */
const REFERENCE = Symbol("the schema whose mask this is");

/** The tag of a mask that reads a union's variant by its discriminator. */
const DISCRIMINATED = Symbol("the discriminator a union's variant is read by");

/** Whether a type may be null: one the model marks nullable, and the type of null itself. */
const isNullable = (type) => type.nullable === true || type.kind === "null";

/**
 * The masks of a model's schemas and answers: a function from a type to the null mask it holds, or
 * undefined for one that holds none, the same for a member, and the schemas whose masks they named,
 * each printed once under its own name and referred to by it, as `dates.gen.ts` nests its instants.
 *
 * A mask of a member is `true` for one that is required and nullable, the mask of what it holds
 * for one that holds such members, and `[true, mask]` for one that is both. A union's mask names
 * its discriminator and the mask of each variant by the discriminator's value, since a member that
 * reads null in one variant is no member of another. What no mask can spell is refused by name
 * rather than printed partially, since a member left out of a mask reads `undefined` behind a type
 * that says null: such a member among the values of a map or the extra keys of an object, under a
 * union that names no discriminator, inside an object the model writes in place, or inside a
 * schema that holds itself.
 */
const maskReader = (model) => {
  const schemas = new Map((model.rest.schemas ?? []).map((schema) => [schema.name, schema]));
  /** The mask of each schema that holds one, by name, in the order each was first completed. */
  const named = new Map();

  const schemaNamed = (name, where) => {
    const schema = schemas.get(name);
    if (schema === undefined) {
      throw new Error(`${where} names the schema ${name}, which the model does not declare.`);
    }

    return schema;
  };

  // Whether a member's own place reads null where it is left out: required, and of a type that may
  // be null.
  const readsNull = (property) => property.required === true && isNullable(property.type);

  // Whether a type holds a member that reads null at all, whatever path it takes, for what no mask
  // spells: one that holds none needs no mask there, and one that does cannot be spelled by one.
  const reaches = (type, seen) => {
    switch (type.kind) {
      case "array":
        return reaches(type.items, seen);
      case "map":
        return reaches(type.values, seen);
      case "object":
        return (
          (type.properties ?? []).some(
            (property) => readsNull(property) || reaches(property.type, seen),
          ) ||
          (type.additional !== undefined && reaches(type.additional, seen))
        );
      case "union":
        return (type.members ?? []).some((member) => reaches(member, seen));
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

  const membersOf = (properties, additional, where, stack) => {
    if (additional !== undefined && maskOf(additional, `${where}.*`, stack) !== undefined) {
      throw new Error(
        `${where} holds a member that reads null among the extra keys it takes, which no mask spells.`,
      );
    }

    const members = properties
      .map((property) => [property.name, memberMask(property, `${where}.${property.name}`, stack)])
      .filter(([, mask]) => mask !== undefined);

    return members.length === 0 ? undefined : Object.fromEntries(members);
  };

  // A member's mask: whether it reads null itself, and what it holds.
  const memberMask = (property, where, stack) => {
    const holds = maskOf(property.type, where, stack);

    if (!readsNull(property)) {
      return holds;
    }

    return holds === undefined ? true : [true, holds];
  };

  const maskOf = (type, where, stack) => {
    if (LEAF_KINDS.has(type.kind)) {
      return undefined;
    }

    switch (type.kind) {
      case "array": {
        const element = maskOf(type.items, `${where}[]`, stack);

        return element === undefined ? undefined : [element];
      }
      case "map":
        if (maskOf(type.values, `${where}{}`, stack) !== undefined) {
          throw new Error(
            `${where} holds a member that reads null among the values of a map, which no mask spells.`,
          );
        }

        return undefined;
      case "object":
        if (reaches(type, new Set())) {
          throw new Error(
            `${where} holds a member that reads null inside an object the model writes in place, which no mask names.`,
          );
        }

        return undefined;
      case "union":
        if (reaches(type, new Set())) {
          throw new Error(
            `${where} holds a member that reads null under a union, whose members no mask tells apart.`,
          );
        }

        return undefined;
      case "ref": {
        const schema = schemaNamed(type.name, where);
        if (stack.includes(type.name)) {
          if (reaches(type, new Set())) {
            throw new Error(
              `${where} holds ${type.name} inside itself, and it holds a member that reads null, which no mask spells.`,
            );
          }

          return undefined;
        }

        const inner = [...stack, type.name];
        if (LEAF_SCHEMAS.has(schema.kind)) {
          return undefined;
        }

        if (schema.kind === "object") {
          if (!named.has(type.name)) {
            const mask = membersOf(schema.properties ?? [], schema.additional, where, inner);
            if (mask === undefined) {
              return undefined;
            }

            named.set(type.name, mask);
          }

          return { [REFERENCE]: type.name };
        }

        if (schema.kind === "alias") {
          return maskOf(schema.type, where, inner);
        }

        if (schema.kind === "union") {
          if (!named.has(type.name)) {
            if (typeof schema.discriminator !== "string") {
              if (reaches(type, new Set())) {
                throw new Error(
                  `${where} holds a member that reads null under the union ${type.name}, which names no discriminator to tell its members apart by.`,
                );
              }

              return undefined;
            }

            const variants = schema.members
              .map((member) => [
                member.value,
                maskOf({ kind: "ref", name: member.type }, `${where}<${member.value}>`, inner),
              ])
              .filter(([, mask]) => mask !== undefined);
            if (variants.length === 0) {
              return undefined;
            }

            named.set(type.name, {
              [DISCRIMINATED]: schema.discriminator,
              variants: Object.fromEntries(variants),
            });
          }

          return { [REFERENCE]: type.name };
        }

        throw new Error(
          `${where} names ${type.name}, a schema of kind ${schema.kind} this generator does not read.`,
        );
      }
      default:
        throw new Error(`${where} holds a type of kind ${type.kind} this generator does not read.`);
    }
  };

  return { maskOf, memberMask, named };
};

/** The members of a mask, or the variants of a union's, as TypeScript writes them, in order. */
const printMembers = (members) =>
  `{ ${Object.keys(members)
    .sort()
    .map((member) => `${memberName(member)}: ${printMask(members[member])}`)
    .join(", ")} }`;

/**
 * A mask as TypeScript writes it, members in alphabetical order, a schema's by its name, and a
 * union's as its discriminator beside the mask of each variant by its value.
 */
const printMask = (mask) => {
  if (mask === true) {
    return "true";
  }

  if (Array.isArray(mask)) {
    return `[${mask.map(printMask).join(", ")}]`;
  }

  if (mask[REFERENCE] !== undefined) {
    return maskName(mask[REFERENCE]);
  }

  if (mask[DISCRIMINATED] !== undefined) {
    return `[${JSON.stringify(mask[DISCRIMINATED])}, ${printMembers(mask.variants)}]`;
  }

  return printMembers(mask);
};

/** The schemas a mask refers to by name, at any depth. */
const referencedBy = (mask) => {
  if (mask === true) {
    return [];
  }

  if (Array.isArray(mask)) {
    return mask.flatMap(referencedBy);
  }

  if (mask[REFERENCE] !== undefined) {
    return [mask[REFERENCE]];
  }

  if (mask[DISCRIMINATED] !== undefined) {
    return Object.values(mask.variants).flatMap(referencedBy);
  }

  return Object.values(mask).flatMap(referencedBy);
};

/** Refuses a model of a `modelVersion` this generator was not written for, unread. */
const refuseUnknownVersion = (model) => {
  if (model?.modelVersion !== MODEL_VERSION) {
    throw new Error(
      `sdk/model.json is modelVersion ${JSON.stringify(model?.modelVersion)}, and this generator ` +
        `reads ${MODEL_VERSION}. Teach it the new format before it prints from one.`,
    );
  }
};

/**
 * The schemas whose masks a reader named, each after the masks it refers to and the rest in
 * alphabetical order, so that every name is declared before it is read.
 */
const inPrintOrder = (named) => {
  const printed = [];
  const placed = new Set();
  const place = (schema, path) => {
    if (placed.has(schema)) {
      return;
    }

    if (path.includes(schema)) {
      throw new Error(
        `The masks of ${[...path, schema].join(", ")} refer to each other in a loop.`,
      );
    }

    for (const referenced of [...new Set(referencedBy(named.get(schema)))].sort()) {
      place(referenced, [...path, schema]);
    }

    placed.add(schema);
    printed.push(schema);
  };

  for (const schema of [...named.keys()].sort()) {
    place(schema, []);
  }

  return printed;
};

/** The lines that print each mask a reader named, exported, in print order. */
const maskLines = (named) =>
  inPrintOrder(named).flatMap((schema) => [
    `/** The members of \`${schema}\` that read null where a value leaves them out. */`,
    `export const ${maskName(schema)} = ${printMask(named.get(schema))} as const;`,
    "",
  ]);

/**
 * The module the model's `rest` describes: one mask per schema that holds a member reading null,
 * each printed after the schemas it refers to, one member of `restSchemaNulls` per such schema, in
 * the order of their names, whether or not an answer holds it, and one member of `responseNulls`
 * per operation whose answer holds one, in the order of the operation ids. An answer is its
 * envelope: the payload at `data`, and the metadata at `extensions.metadata` on the operations
 * that document one.
 *
 * Every fact is checked against the model before a line is printed, and a model this generator
 * cannot read faithfully is refused by name rather than printed partially: a `modelVersion` it was
 * not written for, a type or a schema of a kind it does not know, a schema the model does not
 * declare, and a member that reads null that no mask spells.
 *
 * @param model - The parsed sdk/model.json.
 * @returns The module's text.
 * @throws {Error} Where the model holds anything this generator cannot print as stated.
 */
export const renderNullMasks = (model) => {
  refuseUnknownVersion(model);

  const operations = model.rest?.operations;
  if (!Array.isArray(operations) || operations.length === 0) {
    throw new Error("sdk/model.json declares no `rest.operations`, so there is no answer to read.");
  }

  const { maskOf, memberMask, named } = maskReader(model);

  const entries = operations
    .flatMap((operation) => {
      const { success } = operation;
      if (success?.kind !== "envelope") {
        return [];
      }

      const where = `${operation.operationId}'s answer`;
      // The envelope's members: `data`, which every envelope states, and the metadata where the
      // operation documents one.
      const data = memberMask({ required: true, type: success.data.type }, `${where}.data`, []);
      const metadata =
        success.metadata === undefined
          ? undefined
          : memberMask(success.metadata, `${where}.extensions.metadata`, []);
      const mask = {
        ...(data === undefined ? {} : { data }),
        ...(metadata === undefined ? {} : { extensions: { metadata } }),
      };

      return Object.keys(mask).length === 0 ? [] : [{ mask, operation }];
    })
    .sort((a, b) => (a.operation.operationId < b.operation.operationId ? -1 : 1));

  // Every schema's own mask, read as a value of it is wherever it stands, for JSON a caller decodes
  // by the schema's name: an alias is read as the type it names, and a schema that holds no member
  // reading null has none.
  const schemas = (model.rest.schemas ?? [])
    .filter((schema) => !LEAF_SCHEMAS.has(schema.kind))
    .map((schema) => ({
      mask: maskOf({ kind: "ref", name: schema.name }, schema.name, []),
      name: schema.name,
    }))
    .filter(({ mask }) => mask !== undefined)
    .sort((a, b) => (a.name < b.name ? -1 : 1));

  const lines = [
    "// GENERATED FILE. DO NOT EDIT.",
    "//",
    "// The members a value of each Map Studio API schema, and the answer of each of its operations,",
    "// reads null where it leaves them out, generated from the mountaya/schemas contract",
    "// (sdk/model.json, `rest`) by scripts/generate/generate-null-masks.mjs: every member a schema types",
    "// required whose value may be null, which the types beside this file declare as `T | null`.",
    "//",
    "// Edit the contract in mountaya/schemas, not this file.",
    "",
    'import type { NullableMask } from "./nullMask.js";',
    "",
    ...maskLines(named),
  ];

  lines.push(
    "/**",
    " * restSchemaNulls names, by the schema's name, the members a value of each schema reads null",
    " * where it leaves them out, as a {@link NullableMask}. A schema whose values hold none is left",
    " * out.",
    " */",
    "export const restSchemaNulls: { readonly [schema: string]: NullableMask } = {",
  );

  for (const { mask, name } of schemas) {
    lines.push(`  ${memberName(name)}: ${printMask(mask)},`);
  }

  lines.push("};", "");

  lines.push(
    "/**",
    " * responseNulls names, by operation id, the members the answer each operation succeeds with",
    " * reads null where it leaves them out, as a {@link NullableMask}. An operation whose answer holds",
    " * none is left out.",
    " */",
    "export const responseNulls: { readonly [operationId: string]: NullableMask } = {",
  );

  for (const { mask, operation } of entries) {
    lines.push(`  /** ${operation.method} ${operation.path} */`);
    lines.push(`  ${memberName(operation.operationId)}: ${printMask(mask)},`);
  }

  lines.push("};", "");

  return lines.join("\n");
};

/**
 * The module a collaboration frame is read with: the mask of `CollabStreamEvent`, the union every
 * frame of the feed is typed as, by the frame's `type`, and of each schema it refers to. The same
 * masks stand in the module {@link renderNullMasks} prints, and are printed apart so that the
 * entry the feed ships in carries them alone. Where the union holds no member that reads null, its
 * mask is `undefined`.
 *
 * @param model - The parsed sdk/model.json.
 * @returns The module's text.
 * @throws {Error} Where the model declares no `CollabStreamEvent`, or holds anything this generator
 *   cannot print as stated.
 */
export const renderCollabNulls = (model) => {
  refuseUnknownVersion(model);

  if (!(model.rest?.schemas ?? []).some((schema) => schema.name === COLLAB_FRAME_SCHEMA)) {
    throw new Error(
      `sdk/model.json declares no ${COLLAB_FRAME_SCHEMA}, the union a collaboration frame is read as.`,
    );
  }

  const { maskOf, named } = maskReader(model);
  const frame = maskOf({ kind: "ref", name: COLLAB_FRAME_SCHEMA }, COLLAB_FRAME_SCHEMA, []);

  const lines = [
    "// GENERATED FILE. DO NOT EDIT.",
    "//",
    "// The members a collaboration frame reads null where it leaves them out, by the frame's `type`,",
    "// generated from the mountaya/schemas contract (sdk/model.json, `rest`) by",
    "// scripts/generate/generate-null-masks.mjs. The same masks stand in core/rules/nullMasks.gen.ts, and are",
    "// printed apart so that `@mountaya/client/events` carries them alone.",
    "//",
    "// Edit the contract in mountaya/schemas, not this file.",
    "",
    ...maskLines(named),
  ];

  // The union's own mask is printed above under its name where it holds one.
  if (!named.has(COLLAB_FRAME_SCHEMA)) {
    lines.push(
      `/** The members of \`${COLLAB_FRAME_SCHEMA}\` that read null where a value leaves them out. */`,
      `export const ${maskName(COLLAB_FRAME_SCHEMA)} = ${frame === undefined ? "undefined" : `${printMask(frame)} as const`};`,
      "",
    );
  }

  return lines.join("\n");
};

/** The modules this generator prints, each beside the function that prints it. */
const MODULES = [
  { path: TARGET_PATH, render: renderNullMasks },
  { path: COLLAB_TARGET_PATH, render: renderCollabNulls },
];

/** Prints the modules from the checkout, or compares them with the files on disk under `--check`. */
const main = () => {
  if (!existsSync(MODEL_PATH)) {
    console.error(
      `generate-null-masks: no model at ${MODEL_PATH}. Clone mountaya/schemas beside ` +
        "this repository, at the tag the client speaks.",
    );
    process.exit(1);
  }

  const model = JSON.parse(readFileSync(MODEL_PATH, "utf8"));
  const check = process.argv.includes("--check");
  let drifted = false;

  for (const { path, render } of MODULES) {
    const generated = render(model);
    const target = relative(ROOT, path);

    if (check) {
      const held = existsSync(path) ? readFileSync(path, "utf8") : "";

      if (held === generated) {
        console.log(`generate-null-masks: ${target} matches the model`);
      } else {
        console.error(`generate-null-masks: ${target} drifted from the model.`);
        drifted = true;
      }

      continue;
    }

    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, generated);
    console.log(`generate-null-masks: wrote ${target}`);
  }

  if (drifted) {
    console.error("Regenerate with: npm run generate:null-masks");
    process.exit(1);
  }
};

if (isDirectRun(import.meta.url)) {
  main();
}
