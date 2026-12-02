#!/usr/bin/env node
// Writes packages/client/src/webhooks/rules/webhookEvents.gen.ts, the event each public webhook
// event type is delivered as, from `rest.webhooks` of the contract's SDK model.
//
//   node scripts/generate/generate-webhook-events.mjs            # write
//   node scripts/generate/generate-webhook-events.mjs --check    # compare only, non-zero on drift
//
// The model is sdk/model.json of the `mountaya/schemas` checkout beside this repository: the
// contract's shapes restated once for every generator, and each SDK repository owns the program
// that prints its own language from it. The rest of the client's `*.gen.ts` is printed from the
// published bundles by the platform's generator; this module is printed here because what it
// states, which object and which previous attributes each event type carries, is a fact the
// model gathers per type and a bundle's types state only as an intersection.
//
// `scripts/check/contract/contract-checkout.test.mjs` renders the module from the checkout and
// compares it with the file on disk, so a contract that moved fails the root suite until this runs
// again. That check sits there rather than in the package's lint for the reason its header gives: a
// package task's cache is keyed on files the task graph knows, and the sibling checkout is none of
// them.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import process from "node:process";

import { isDirectRun } from "../lib/directRun.mjs";
import { schemasCheckout } from "../lib/schemasCheckout.mjs";

/** The `modelVersion` this generator reads. A model of another version is refused, unread. */
export const MODEL_VERSION = 2;

/** The one envelope a webhook event is delivered in, as the model names it. */
const ENVELOPE = "WebhookEvent";

/** The enum whose members are the public webhook event types. */
const EVENT_TYPE_ENUM = "WebhookEventType";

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
        `generate-webhook-events.mjs found no workspace root above ${import.meta.dirname}.`,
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
  "webhooks",
  "rules",
  "webhookEvents.gen.ts",
);

/** A docblock line's text, with nothing in it that would end the comment early. */
const commentText = (text) => text.replaceAll("*/", "*\\/").replace(/\s+/g, " ").trim();

/** A string literal of `value` as TypeScript reads one. */
const literal = (value) => JSON.stringify(value);

/** A property name as a member is written: bare where it is an identifier, quoted otherwise. */
const memberName = (name) => (/^[A-Za-z_$][\w$]*$/.test(name) ? name : literal(name));

/**
 * The type of the module that the model's `rest.webhooks` describes: one member of
 * `WebhookEventsByType` per event type, in the model's order.
 *
 * Every fact is checked against the model before a line is printed, and a model this generator
 * cannot read faithfully is refused by name rather than printed partially: a `modelVersion` it was
 * not written for, an envelope other than `WebhookEvent`, an object that names no object schema, a
 * previous attribute that is no field of its object, and a set of event types that differs from
 * the `WebhookEventType` enum's members.
 *
 * @param model - The parsed sdk/model.json.
 * @returns The module's text.
 * @throws {Error} Where the model holds anything this generator cannot print as stated.
 */
export const renderWebhookEvents = (model) => {
  if (model?.modelVersion !== MODEL_VERSION) {
    throw new Error(
      `sdk/model.json is modelVersion ${JSON.stringify(model?.modelVersion)}, and this generator ` +
        `reads ${MODEL_VERSION}. Teach it the new format before it prints from one.`,
    );
  }

  const webhooks = model.rest?.webhooks;
  if (!Array.isArray(webhooks) || webhooks.length === 0) {
    throw new Error(
      "sdk/model.json declares no `rest.webhooks`, so there is no webhook event to print.",
    );
  }

  const schemas = new Map((model.rest.schemas ?? []).map((schema) => [schema.name, schema]));

  const declared = schemas.get(EVENT_TYPE_ENUM);
  if (declared?.kind !== "enum") {
    throw new Error(`sdk/model.json declares no \`${EVENT_TYPE_ENUM}\` enum.`);
  }

  const members = new Set(declared.members.map(({ value }) => value));
  const types = new Set(webhooks.map(({ type }) => type));
  const unlisted = [...members].filter((type) => !types.has(type));
  const undeclared = [...types].filter((type) => !members.has(type));
  if (unlisted.length > 0 || undeclared.length > 0 || types.size !== webhooks.length) {
    throw new Error(
      `rest.webhooks and the \`${EVENT_TYPE_ENUM}\` enum disagree: ` +
        `${unlisted.length > 0 ? `no webhook for ${unlisted.join(", ")}; ` : ""}` +
        `${undeclared.length > 0 ? `no enum member for ${undeclared.join(", ")}; ` : ""}` +
        `${types.size === webhooks.length ? "" : "a type listed twice; "}` +
        "each type is one webhook and one member.",
    );
  }

  const entries = webhooks.map((webhook) => {
    if (webhook.envelope !== ENVELOPE) {
      throw new Error(
        `The webhook ${webhook.type} is delivered in ${JSON.stringify(webhook.envelope)}, and ` +
          `this generator prints the ${ENVELOPE} envelope alone.`,
      );
    }

    const object = schemas.get(webhook.object);
    if (object?.kind !== "object") {
      throw new Error(
        `The webhook ${webhook.type} carries ${JSON.stringify(webhook.object)}, which names no ` +
          "object schema of the model.",
      );
    }

    const fields = new Set(object.properties.map(({ name }) => name));
    const previous = webhook.previousAttributes ?? [];
    const strangers = previous.filter((field) => !fields.has(field));
    if (strangers.length > 0) {
      throw new Error(
        `The webhook ${webhook.type} names the previous attributes ${strangers.join(", ")}, ` +
          `which are no fields of ${webhook.object}.`,
      );
    }

    return { object: webhook.object, previous, summary: webhook.summary, type: webhook.type };
  });

  const lines = [
    "// GENERATED FILE. DO NOT EDIT.",
    "//",
    "// The event each public webhook event type is delivered as, generated from the",
    "// mountaya/schemas contract (sdk/model.json, `rest.webhooks`) by",
    "// scripts/generate/generate-webhook-events.mjs.",
    "//",
    "// Edit the contract in mountaya/schemas, not this file.",
    "",
    'import type { components } from "../../rest/schema.gen.js";',
    "",
    "/** The schemas the Map Studio contract declares, by the name the contract gives each. */",
    'type Schemas = components["schemas"];',
    "",
    "/** What every webhook event carries beside its `type` and its `data`. */",
    `type Envelope = Omit<Schemas[${literal(ENVELOPE)}], "data" | "type">;`,
    "",
    "/**",
    " * WebhookEventsByType is the event each public webhook event type is delivered as: its `type`,",
    " * the object it carries at `data.object`, and at `data.previous_attributes` the former value of",
    " * each field the change moved, which a type that names no such field never carries.",
    " */",
    "export interface WebhookEventsByType {",
  ];

  for (const { object, previous, summary, type } of entries) {
    const schema = `Schemas[${literal(object)}]`;

    if (typeof summary === "string" && summary.trim() !== "") {
      lines.push(`  /** ${commentText(summary)} */`);
    }
    lines.push(`  ${literal(type)}: Envelope & {`);
    lines.push(`    type: ${literal(type)};`);
    lines.push("    data: {");
    lines.push(`      object: ${schema};`);
    if (previous.length === 0) {
      lines.push("      previous_attributes?: undefined;");
    } else {
      lines.push("      previous_attributes?:");
      lines.push("        | {");
      for (const field of previous) {
        lines.push(`            ${memberName(field)}?: ${schema}[${literal(field)}] | undefined;`);
      }
      lines.push("          }");
      lines.push("        | undefined;");
    }
    lines.push("    };");
    lines.push("  };");
  }

  lines.push("}", "");

  return lines.join("\n");
};

/** Prints the module from the checkout, or compares it with the file on disk under `--check`. */
const main = () => {
  if (!existsSync(MODEL_PATH)) {
    console.error(
      `generate-webhook-events: no model at ${MODEL_PATH}. Clone mountaya/schemas beside ` +
        "this repository, at the tag the client speaks.",
    );
    process.exit(1);
  }

  const generated = renderWebhookEvents(JSON.parse(readFileSync(MODEL_PATH, "utf8")));
  const target = relative(ROOT, TARGET_PATH);

  if (process.argv.includes("--check")) {
    const held = existsSync(TARGET_PATH) ? readFileSync(TARGET_PATH, "utf8") : "";

    if (held !== generated) {
      console.error(`generate-webhook-events: ${target} drifted from the model.`);
      console.error("Regenerate with: npm run generate:webhooks");
      process.exit(1);
    }

    console.log(`generate-webhook-events: ${target} matches the model`);
    return;
  }

  mkdirSync(dirname(TARGET_PATH), { recursive: true });
  writeFileSync(TARGET_PATH, generated);
  console.log(`generate-webhook-events: wrote ${target}`);
};

if (isDirectRun(import.meta.url)) {
  main();
}
