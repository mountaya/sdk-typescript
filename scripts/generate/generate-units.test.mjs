import { describe, expect, it } from "vite-plus/test";

import {
  exportedOperations,
  exportedSchemas,
  MODEL_VERSION,
  renderUnits,
} from "./generate-units.mjs";

/**
 * The unit generator, over models and printed modules this suite writes.
 *
 * `contract-checkout.test.mjs` holds the printed lists to the real model, which proves the
 * generator agrees with the contract today and nothing about what it refuses: a model it was not
 * written for, or a model and a printed module that disagree on a name, would otherwise come out
 * as an entry point that publishes a name in neither unit, or in the wrong one. Each refusal is
 * driven here, beside the shape of what it prints.
 */

/** An operation of `unit`, as the model states one. */
const operation = (operationId, unit) => ({ operationId, unit });

/** A schema of `unit`, as the model states one. */
const schema = (name, unit) => ({ name, unit });

/** A model holding one operation and two schemas of each unit, the contract's `Error` among them. */
const modelOf = ({ operations, schemas } = {}) => ({
  modelVersion: MODEL_VERSION,
  rest: {
    operations: operations ?? [
      operation("getThing", "core"),
      operation("getMember", "admin"),
      operation("deleteThing", "core"),
    ],
    schemas: schemas ?? [
      schema("Thing", "core"),
      schema("Error", "core"),
      schema("Member", "admin"),
      schema("MemberEventObject", "admin"),
    ],
  },
});

/** The operations module the platform's generator prints, holding `names` and its `bind`. */
const operationsOf = (names) =>
  [
    'import type { MountayaTransport } from "../core/rules/transport.js";',
    ...names.map(
      (name) =>
        `export const ${name} = (transport: MountayaTransport, options?: RequestOptions) => transport;`,
    ),
    "export const bind = (transport: MountayaTransport) => ({});",
    "",
  ].join("\n");

/** The schema module the platform's generator prints, each `[exported, contract]` name aliased. */
const schemaOf = (pairs) =>
  [
    'type _schemas = components["schemas"];',
    ...pairs.map(([exported, name]) => `export type ${exported} = _schemas["${name}"];`),
    "",
  ].join("\n");

/** The printed modules of the default model, the contract's `Error` spelled as the platform does. */
const printed = {
  operations: operationsOf(["deleteThing", "getMember", "getThing"]),
  schema: schemaOf([
    ["Thing", "Thing"],
    ["HTTPError", "Error"],
    ["Member", "Member"],
    ["MemberEventObject", "MemberEventObject"],
  ]),
};

describe("renderUnits", () => {
  it("prints each unit's operations and schemas, in code-unit order, from the whole modules", () => {
    const modules = renderUnits(modelOf(), printed);

    expect(Object.keys(modules).sort()).toEqual([
      "adminOperations",
      "adminResources",
      "coreOperations",
      "coreResources",
    ]);
    for (const text of Object.values(modules)) {
      expect(text).toMatch(/^\/\/ GENERATED FILE\. DO NOT EDIT\.\n/);
      expect(text).toContain("scripts/generate/generate-units.mjs");
    }

    expect(modules.coreOperations).toContain(
      ["export {", "  deleteThing,", "  getThing,", '} from "./operations.gen.js";', ""].join("\n"),
    );
    expect(modules.adminOperations).toContain(
      ["export {", "  getMember,", '} from "./operations.gen.js";', ""].join("\n"),
    );
    // A schema is printed under the name the schema module gives it, never the contract's when
    // they differ: the contract's `Error` is `HTTPError` there.
    expect(modules.coreResources).toContain(
      ["export type {", "  HTTPError,", "  Thing,", '} from "./schema.gen.js";', ""].join("\n"),
    );
    expect(modules.adminResources).toContain(
      ["export type {", "  Member,", "  MemberEventObject,", '} from "./schema.gen.js";', ""].join(
        "\n",
      ),
    );
  });

  it("reads the whole table as no operation, and a schema module's aliases by the contract's name", () => {
    expect([...exportedOperations(printed.operations)].sort()).toEqual([
      "deleteThing",
      "getMember",
      "getThing",
    ]);
    expect(exportedSchemas(printed.schema).get("Error")).toBe("HTTPError");
    expect(exportedSchemas(printed.schema).size).toBe(4);
  });

  it("refuses a model of another format, unread", () => {
    expect(() => renderUnits({ ...modelOf(), modelVersion: MODEL_VERSION + 1 }, printed)).toThrow(
      `sdk/model.json is modelVersion ${MODEL_VERSION + 1}, and this generator reads ${MODEL_VERSION}`,
    );
  });

  it("refuses an operation or a schema whose unit is neither of the two, by name", () => {
    expect(() =>
      renderUnits(
        modelOf({
          operations: [
            operation("getThing", "core"),
            operation("getMember", "studio"),
            operation("deleteThing", "core"),
          ],
        }),
        printed,
      ),
    ).toThrow('states no unit this generator prints for getMember ("studio")');
    expect(() =>
      renderUnits(
        modelOf({
          schemas: [
            schema("Thing", "core"),
            schema("Error", "core"),
            schema("Member", undefined),
            schema("MemberEventObject", "admin"),
          ],
        }),
        printed,
      ),
    ).toThrow("states no unit this generator prints for Member (undefined)");
  });

  it("refuses a model and an operations module that disagree, in either direction", () => {
    expect(() =>
      renderUnits(modelOf(), {
        ...printed,
        operations: operationsOf(["deleteThing", "getThing"]),
      }),
    ).toThrow("the module exports no getMember;");
    expect(() =>
      renderUnits(modelOf(), {
        ...printed,
        operations: operationsOf(["deleteThing", "getMember", "getThing", "postThing"]),
      }),
    ).toThrow("the model states no postThing;");
  });

  it("refuses a model and a schema module that disagree, in either direction", () => {
    expect(() =>
      renderUnits(modelOf(), {
        ...printed,
        schema: schemaOf([
          ["Thing", "Thing"],
          ["Member", "Member"],
          ["MemberEventObject", "MemberEventObject"],
        ]),
      }),
    ).toThrow("the module names no Error;");
    expect(() =>
      renderUnits(modelOf(), {
        ...printed,
        schema: `${printed.schema}export type Stranger = _schemas["Stranger"];\n`,
      }),
    ).toThrow("the model states no Stranger;");
  });

  it("refuses a unit that holds no operation or no schema", () => {
    expect(() =>
      renderUnits(
        modelOf({
          operations: [operation("getThing", "core"), operation("deleteThing", "core")],
        }),
        { ...printed, operations: operationsOf(["deleteThing", "getThing"]) },
      ),
    ).toThrow("states no operation of the admin unit");
    expect(() =>
      renderUnits(
        modelOf({
          schemas: [
            schema("Thing", "core"),
            schema("Error", "core"),
            schema("Member", "core"),
            schema("MemberEventObject", "core"),
          ],
        }),
        printed,
      ),
    ).toThrow("states no schema of the admin unit");
  });
});
