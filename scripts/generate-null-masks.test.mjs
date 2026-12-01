import { describe, expect, it } from "vite-plus/test";

import { MODEL_VERSION, renderCollabNulls, renderNullMasks } from "./generate-null-masks.mjs";

/**
 * The null mask generator, over models this suite writes.
 *
 * `contract-checkout.test.mjs` holds the generated module to the real model, which proves the
 * generator agrees with the contract today and nothing about the models it refuses: a member that
 * reads null it cannot spell as a mask would otherwise be left out of one, and reach a caller as
 * `undefined` behind a type that says null. Each refusal is driven here, beside the shape of what it
 * prints.
 */

/** A string the contract types nullable. */
const nullableText = { kind: "string", nullable: true };

/** A member the contract types required. */
const required = (name, type) => ({ name, required: true, type });

/** A model of one operation whose answer's payload is `type`, beside the schemas given. */
const modelOf = (type, schemas = [], metadata = undefined) => ({
  modelVersion: MODEL_VERSION,
  rest: {
    operations: [
      {
        method: "GET",
        operationId: "getThing",
        path: "/v1/things/{thing_id}",
        success: {
          data: { type },
          kind: "envelope",
          ...(metadata === undefined ? {} : { metadata }),
        },
      },
    ],
    schemas,
  },
});

/** The line the module prints for the model's one operation, or undefined where it prints none. */
const lineOf = (printed) => printed.split("\n").find((line) => line.startsWith("  getThing: "));

/** The line the module prints for a schema's mask, or undefined where it prints none. */
const maskLineOf = (printed, name) =>
  printed.split("\n").find((line) => line.startsWith(`export const ${name} = `));

/** The members of `restSchemaNulls` the module prints, as their lines, in order. */
const schemaLinesOf = (printed) => {
  const lines = printed.split("\n");
  const start = lines.indexOf(
    "export const restSchemaNulls: { readonly [schema: string]: NullableMask } = {",
  );

  return lines.slice(start + 1, lines.indexOf("};", start));
};

describe("renderNullMasks", () => {
  it("prints each schema's members that read null, by name, after the masks they refer to", () => {
    const printed = renderNullMasks(
      modelOf({ kind: "ref", name: "Thing" }, [
        {
          kind: "object",
          name: "Thing",
          properties: [
            required("description", nullableText),
            { name: "note", required: false, type: nullableText },
            required("name", { kind: "string" }),
            required("parts", { items: { kind: "ref", name: "Part" }, kind: "array" }),
            required("steps", {
              items: { kind: "ref", name: "Part" },
              kind: "array",
              nullable: true,
            }),
          ],
        },
        { kind: "object", name: "Part", properties: [required("label", nullableText)] },
      ]),
    );

    expect(printed).toMatch(/^\/\/ GENERATED FILE\. DO NOT EDIT\.\n/);
    expect(printed).toContain('import type { NullableMask } from "./nullMask.js";');
    // A schema's mask is declared before the mask that refers to it.
    expect(printed.indexOf("const partNulls")).toBeLessThan(printed.indexOf("const thingNulls"));
    expect(maskLineOf(printed, "partNulls")).toBe(
      "export const partNulls = { label: true } as const;",
    );
    expect(maskLineOf(printed, "thingNulls")).toBe(
      "export const thingNulls = { description: true, parts: [partNulls], steps: [true, [partNulls]] } as const;",
    );
    expect(printed).toContain("  /** GET /v1/things/{thing_id} */");
    expect(lineOf(printed)).toBe("  getThing: { data: thingNulls },");
  });

  it("reads the envelope's payload and its metadata as members, a payload of null among them", () => {
    const metadata = { required: true, type: { kind: "ref", name: "Page" } };
    const schemas = [
      { kind: "object", name: "Page", properties: [required("next_cursor", nullableText)] },
      { kind: "object", name: "Thing", properties: [required("note", nullableText)] },
    ];

    expect(lineOf(renderNullMasks(modelOf({ kind: "null" })))).toBe("  getThing: { data: true },");
    expect(
      lineOf(renderNullMasks(modelOf({ kind: "ref", name: "Thing", nullable: true }, schemas))),
    ).toBe("  getThing: { data: [true, thingNulls] },");
    expect(
      lineOf(
        renderNullMasks(
          modelOf({ items: { kind: "ref", name: "Thing" }, kind: "array" }, schemas, metadata),
        ),
      ),
    ).toBe("  getThing: { data: [thingNulls], extensions: { metadata: pageNulls } },");
    expect(lineOf(renderNullMasks(modelOf({ kind: "string" })))).toBeUndefined();
  });

  it("names every schema whose values hold a member that reads null, one no answer holds among them", () => {
    const printed = renderNullMasks(
      modelOf({ kind: "string" }, [
        { kind: "object", name: "Loose", properties: [required("note", nullableText)] },
        {
          kind: "alias",
          name: "Looses",
          type: { items: { kind: "ref", name: "Loose" }, kind: "array" },
        },
        { kind: "enum", name: "Mode", values: ["walk"] },
        { kind: "object", name: "Plain", properties: [required("name", { kind: "string" })] },
      ]),
    );

    // No operation's answer holds Loose, and a value of it is still read by its mask.
    expect(lineOf(printed)).toBeUndefined();
    expect(maskLineOf(printed, "looseNulls")).toBe(
      "export const looseNulls = { note: true } as const;",
    );
    // An alias is read as the type it names; a schema whose values hold no such member has no entry.
    expect(schemaLinesOf(printed)).toEqual(["  Loose: looseNulls,", "  Looses: [looseNulls],"]);
  });

  it("reads an object of a union by its discriminator, and refuses a union that names none", () => {
    const variants = [
      { kind: "object", name: "Hut", properties: [required("warden", nullableText)] },
      { kind: "object", name: "Pass", properties: [required("altitude", { kind: "integer" })] },
    ];
    const union = (discriminator) => ({
      ...(discriminator === undefined ? {} : { discriminator }),
      kind: "union",
      members: [
        { type: "Hut", value: "hut" },
        { type: "Pass", value: "pass" },
      ],
      name: "Place",
    });

    const printed = renderNullMasks(
      modelOf({ kind: "ref", name: "Place" }, [union("type"), ...variants]),
    );

    expect(maskLineOf(printed, "placeNulls")).toBe(
      'export const placeNulls = ["type", { hut: hutNulls }] as const;',
    );
    expect(() =>
      renderNullMasks(modelOf({ kind: "ref", name: "Place" }, [union(undefined), ...variants])),
    ).toThrow("which names no discriminator to tell its members apart by.");
  });

  it("refuses a member that reads null no mask spells, naming where it stands", () => {
    const holding = {
      kind: "object",
      name: "Holding",
      properties: [required("note", nullableText)],
    };

    expect(() =>
      renderNullMasks(
        modelOf({ kind: "map", values: { kind: "ref", name: "Holding" } }, [holding]),
      ),
    ).toThrow("getThing's answer.data holds a member that reads null among the values of a map");
    expect(() =>
      renderNullMasks(
        modelOf({ kind: "object", name: "Inline", properties: [required("note", nullableText)] }),
      ),
    ).toThrow("inside an object the model writes in place, which no mask names.");
    expect(() =>
      renderNullMasks(
        modelOf({ kind: "ref", name: "Node" }, [
          {
            kind: "object",
            name: "Node",
            properties: [
              required("note", nullableText),
              required("children", { items: { kind: "ref", name: "Node" }, kind: "array" }),
            ],
          },
        ]),
      ),
    ).toThrow("holds Node inside itself, and it holds a member that reads null");
  });

  it("refuses a model it was not written for, and a kind it does not know", () => {
    expect(() =>
      renderNullMasks({ ...modelOf({ kind: "null" }), modelVersion: MODEL_VERSION + 1 }),
    ).toThrow(/reads 2\. Teach it the new format/);
    expect(() => renderNullMasks({ modelVersion: MODEL_VERSION, rest: {} })).toThrow(
      "declares no `rest.operations`",
    );
    expect(() => renderNullMasks(modelOf({ kind: "tuple" }))).toThrow(
      "holds a type of kind tuple this generator does not read.",
    );
    expect(() => renderNullMasks(modelOf({ kind: "ref", name: "Missing" }))).toThrow(
      "names the schema Missing, which the model does not declare.",
    );
  });
});

describe("renderCollabNulls", () => {
  /** A model whose collaboration feed's union holds `members`, beside the schemas given. */
  const feedOf = (members, schemas) =>
    modelOf({ kind: "null" }, [
      { discriminator: "type", kind: "union", members, name: "CollabStreamEvent" },
      ...schemas,
    ]);

  it("prints the masks a frame is read with, and none the feed does not reach", () => {
    const printed = renderCollabNulls(
      feedOf(
        [
          { type: "CursorFrame", value: "cursor" },
          { type: "LeaveFrame", value: "presence.leave" },
        ],
        [
          { kind: "object", name: "CursorFrame", properties: [required("position", nullableText)] },
          {
            kind: "object",
            name: "LeaveFrame",
            properties: [required("user_id", { kind: "string" })],
          },
          { kind: "object", name: "Elsewhere", properties: [required("note", nullableText)] },
        ],
      ),
    );

    expect(printed).toMatch(/^\/\/ GENERATED FILE\. DO NOT EDIT\.\n/);
    expect(maskLineOf(printed, "cursorFrameNulls")).toBe(
      "export const cursorFrameNulls = { position: true } as const;",
    );
    expect(maskLineOf(printed, "collabStreamEventNulls")).toBe(
      'export const collabStreamEventNulls = ["type", { cursor: cursorFrameNulls }] as const;',
    );
    // A schema the feed's union does not reach is the other module's alone.
    expect(printed).not.toContain("elsewhereNulls");
    expect(printed).not.toContain("restSchemaNulls");
  });

  it("names no mask where no frame holds a member that reads null, and refuses a model with no feed", () => {
    const printed = renderCollabNulls(
      feedOf(
        [{ type: "LeaveFrame", value: "presence.leave" }],
        [
          {
            kind: "object",
            name: "LeaveFrame",
            properties: [required("user_id", { kind: "string" })],
          },
        ],
      ),
    );

    expect(maskLineOf(printed, "collabStreamEventNulls")).toBe(
      "export const collabStreamEventNulls = undefined;",
    );
    expect(() => renderCollabNulls(modelOf({ kind: "null" }))).toThrow(
      "sdk/model.json declares no CollabStreamEvent, the union a collaboration frame is read as.",
    );
  });
});
