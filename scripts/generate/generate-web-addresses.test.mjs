import { describe, expect, it } from "vite-plus/test";

import { MODEL_VERSION, renderWebAddresses } from "./generate-web-addresses.mjs";

/**
 * The web address generator, over models this suite writes.
 *
 * `contract-checkout.test.mjs` holds the generated module to the real model, which proves the
 * generator agrees with the contract today and nothing about the models it refuses: a web address
 * it cannot spell as a mask would otherwise be left out of one, and a caller's address there sent
 * unchecked. Each refusal is driven here, beside the shape of what it prints.
 */

/** A string the contract types `format: uri`. */
const uri = { format: "uri", kind: "string" };

/** A model of one operation whose JSON body is `type`, beside the schemas given. */
const modelOf = (type, schemas = []) => ({
  modelVersion: MODEL_VERSION,
  rest: {
    operations: [
      {
        method: "POST",
        operationId: "postThing",
        path: "/v1/things",
        requestBody: { content: [{ mediaType: "application/json", type }] },
      },
    ],
    schemas,
  },
});

/** The line the module prints for the model's one operation, or undefined where it prints none. */
const lineOf = (printed) => printed.split("\n").find((line) => line.startsWith("  postThing: "));

describe("renderWebAddresses", () => {
  it("prints the mask of each body's web addresses, fields in order, lists as one element", () => {
    const printed = renderWebAddresses(
      modelOf({ kind: "ref", name: "Thing" }, [
        {
          kind: "object",
          name: "Thing",
          properties: [
            { name: "website", type: { ...uri, nullable: true } },
            { name: "name", type: { kind: "string" } },
            {
              name: "media",
              type: {
                kind: "object",
                name: "ThingMedia",
                properties: [
                  {
                    name: "links",
                    type: { items: { kind: "ref", name: "Link" }, kind: "array" },
                  },
                ],
              },
            },
            { name: "booking-url", type: uri },
          ],
        },
        { kind: "alias", name: "Link", type: { kind: "ref", name: "LinkObject" } },
        {
          kind: "object",
          name: "LinkObject",
          properties: [
            { name: "url", type: uri },
            { name: "label", type: { kind: "string" } },
          ],
        },
      ]),
    );

    expect(printed).toMatch(/^\/\/ GENERATED FILE\. DO NOT EDIT\.\n/);
    expect(printed).toContain('import type { WebAddressMask } from "./webAddress.js";');
    expect(printed).toContain("  /** POST /v1/things */");
    expect(lineOf(printed)).toBe(
      '  postThing: { "booking-url": true, media: { links: [{ url: true }] }, website: true },',
    );
  });

  it("leaves out an operation whose body holds no web address, and a body that is no JSON", () => {
    const model = modelOf({ kind: "ref", name: "Thing" }, [
      {
        kind: "object",
        name: "Thing",
        properties: [
          { name: "name", type: { kind: "string" } },
          { name: "tags", type: { kind: "map", values: { kind: "string" } } },
          { name: "kind", type: { kind: "ref", name: "Kind" } },
          { name: "shape", type: { kind: "ref", name: "Shape" } },
        ],
      },
      { kind: "enum", members: [{ value: "a" }], name: "Kind" },
      { geometry: "Geometry", kind: "geojson", name: "Shape" },
    ]);

    expect(lineOf(renderWebAddresses(model))).toBeUndefined();

    const multipart = modelOf(uri);
    multipart.rest.operations[0].requestBody.content[0].mediaType = "multipart/form-data";
    expect(lineOf(renderWebAddresses(multipart))).toBeUndefined();
  });

  it("refuses a web address no mask spells, naming where it stands", () => {
    // Among the values of a map, the extra keys of an object, or under a union, a web address
    // has no path a mask can name: printed without it, the caller's address would go unchecked.
    expect(() => renderWebAddresses(modelOf({ kind: "map", values: uri }))).toThrow(
      "postThing's body holds a web address among the values of a map, which no mask spells.",
    );
    expect(() =>
      renderWebAddresses(
        modelOf({ additional: uri, kind: "object", name: "Open", properties: [] }),
      ),
    ).toThrow("postThing's body holds a web address among the extra keys it takes");
    expect(() =>
      renderWebAddresses(
        modelOf({ kind: "ref", name: "Either" }, [
          {
            discriminator: "type",
            kind: "union",
            members: [{ type: "Linked", value: "l" }],
            name: "Either",
          },
          { kind: "object", name: "Linked", properties: [{ name: "url", type: uri }] },
        ]),
      ),
    ).toThrow("postThing's body holds a web address under the union Either");
  });

  it("refuses a schema that holds itself and reaches a web address, and takes one that reaches none", () => {
    const tree = (leaf) =>
      modelOf({ kind: "ref", name: "Node" }, [
        {
          kind: "object",
          name: "Node",
          properties: [
            { name: "leaf", type: leaf },
            { name: "children", type: { items: { kind: "ref", name: "Node" }, kind: "array" } },
          ],
        },
      ]);

    expect(() => renderWebAddresses(tree(uri))).toThrow(
      "holds Node inside itself, and it reaches a web address, which no mask spells.",
    );
    expect(lineOf(renderWebAddresses(tree({ kind: "string" })))).toBeUndefined();
  });

  it("refuses a model it was not written for, and a kind it does not know", () => {
    expect(() => renderWebAddresses({ ...modelOf(uri), modelVersion: MODEL_VERSION + 1 })).toThrow(
      /reads 2\. Teach it the new format/,
    );
    expect(() => renderWebAddresses({ modelVersion: MODEL_VERSION, rest: {} })).toThrow(
      "declares no `rest.operations`",
    );
    expect(() => renderWebAddresses(modelOf({ kind: "tuple" }))).toThrow(
      "holds a type of kind tuple this generator does not read.",
    );
    expect(() => renderWebAddresses(modelOf({ kind: "ref", name: "Missing" }))).toThrow(
      "names the schema Missing, which the model does not declare.",
    );
  });
});
