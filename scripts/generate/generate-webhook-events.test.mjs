import { describe, expect, it } from "vite-plus/test";

import { MODEL_VERSION, renderWebhookEvents } from "./generate-webhook-events.mjs";

/**
 * The webhook event generator, over models this suite writes.
 *
 * `contract-checkout.test.mjs` holds the generated module to the real model, which proves the
 * generator agrees with the contract today and nothing about the models it refuses: a format it
 * was not written for, or a fact it cannot print as stated, would otherwise come out as a module
 * that compiles and types an event wrongly. Each refusal is driven here, beside the shape of what
 * it prints.
 */

/** A model holding two event types: one that carries previous attributes, one that carries none. */
const modelOf = ({ webhooks, schemas } = {}) => ({
  modelVersion: MODEL_VERSION,
  rest: {
    schemas: schemas ?? [
      {
        kind: "enum",
        members: [{ value: "thing.created" }, { value: "thing.updated" }],
        name: "WebhookEventType",
      },
      {
        kind: "object",
        name: "ThingEventObject",
        properties: [{ name: "object" }, { name: "name" }, { name: "starts-at" }],
      },
    ],
    webhooks: webhooks ?? [
      {
        envelope: "WebhookEvent",
        object: "ThingEventObject",
        summary: "A thing was created.",
        type: "thing.created",
      },
      {
        envelope: "WebhookEvent",
        object: "ThingEventObject",
        previousAttributes: ["name", "starts-at"],
        summary: "A thing's name changed, */ and nothing ends the comment.",
        type: "thing.updated",
      },
    ],
  },
});

describe("renderWebhookEvents", () => {
  it("prints one member per type, its object and the previous attributes it names", () => {
    const printed = renderWebhookEvents(modelOf());

    expect(printed).toMatch(/^\/\/ GENERATED FILE\. DO NOT EDIT\.\n/);
    expect(printed).toContain(
      [
        "  /** A thing was created. */",
        '  "thing.created": Envelope & {',
        '    type: "thing.created";',
        "    data: {",
        '      object: Schemas["ThingEventObject"];',
        "      previous_attributes?: undefined;",
        "    };",
        "  };",
      ].join("\n"),
    );
    expect(printed).toContain(
      [
        '  "thing.updated": Envelope & {',
        '    type: "thing.updated";',
        "    data: {",
        '      object: Schemas["ThingEventObject"];',
        "      previous_attributes?:",
        "        | {",
        '            name?: Schemas["ThingEventObject"]["name"] | undefined;',
        '            "starts-at"?: Schemas["ThingEventObject"]["starts-at"] | undefined;',
        "          }",
        "        | undefined;",
      ].join("\n"),
    );
    // A summary is prose inside a comment, and nothing it holds closes the comment early.
    expect(printed).toContain("/** A thing's name changed, *\\/ and nothing ends the comment. */");
    expect(printed.endsWith("}\n")).toBe(true);
  });

  it("prints the same module for the same model", () => {
    expect(renderWebhookEvents(modelOf())).toBe(renderWebhookEvents(modelOf()));
  });

  it("refuses a model of a format it was not written for", () => {
    expect(() => renderWebhookEvents({ ...modelOf(), modelVersion: MODEL_VERSION + 1 })).toThrow(
      `modelVersion ${MODEL_VERSION + 1}`,
    );
    expect(() => renderWebhookEvents(undefined)).toThrow("modelVersion undefined");
  });

  it("refuses a model that declares no webhook", () => {
    expect(() => renderWebhookEvents(modelOf({ webhooks: [] }))).toThrow(
      "declares no `rest.webhooks`",
    );
  });

  it("refuses an envelope other than WebhookEvent", () => {
    const [created, updated] = modelOf().rest.webhooks;

    expect(() =>
      renderWebhookEvents(
        modelOf({ webhooks: [{ ...created, envelope: "OtherEnvelope" }, updated] }),
      ),
    ).toThrow('thing.created is delivered in "OtherEnvelope"');
  });

  it("refuses an object that names no object schema", () => {
    const [created, updated] = modelOf().rest.webhooks;

    expect(() =>
      renderWebhookEvents(modelOf({ webhooks: [{ ...created, object: "Missing" }, updated] })),
    ).toThrow('thing.created carries "Missing"');
    expect(() =>
      renderWebhookEvents(
        modelOf({ webhooks: [{ ...created, object: "WebhookEventType" }, updated] }),
      ),
    ).toThrow('thing.created carries "WebhookEventType"');
  });

  it("refuses a previous attribute that is no field of the object", () => {
    const [created, updated] = modelOf().rest.webhooks;

    expect(() =>
      renderWebhookEvents(
        modelOf({ webhooks: [created, { ...updated, previousAttributes: ["name", "colour"] }] }),
      ),
    ).toThrow("previous attributes colour, which are no fields of ThingEventObject");
  });

  it("refuses types that differ from the WebhookEventType enum's members", () => {
    const [created, updated] = modelOf().rest.webhooks;

    expect(() => renderWebhookEvents(modelOf({ webhooks: [created] }))).toThrow(
      "no webhook for thing.updated",
    );
    expect(() =>
      renderWebhookEvents(
        modelOf({ webhooks: [created, updated, { ...updated, type: "thing.deleted" }] }),
      ),
    ).toThrow("no enum member for thing.deleted");
    expect(() => renderWebhookEvents(modelOf({ webhooks: [created, updated, updated] }))).toThrow(
      "a type listed twice",
    );
    expect(() =>
      renderWebhookEvents(modelOf({ schemas: modelOf().rest.schemas.slice(1) })),
    ).toThrow("declares no `WebhookEventType` enum");
  });
});
