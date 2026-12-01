import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import { studioToolContracts } from "../contracts/studioTools.js";
import { acceptsNothing, renderInputSchema } from "./inputSchema.js";

/**
 * What a caller is told to send, for the members JSON cannot carry.
 *
 * Every rendering here is read by a caller that sends JSON: a model reading a manifest, and the
 * same model reading the shape a refusal lists. The claims are about that reader, so each case
 * states the rendered schema and never the Zod one.
 */

/** acceptsNoValue is the schema no value satisfies, as a rendering spells it. */
const acceptsNoValue = { not: {} };

/** saysNothing reports the spellings of `additionalProperties` that state no schema. */
const saysNothing = (value: unknown): boolean =>
  typeof value === "boolean" ||
  (typeof value === "object" && value !== null && Object.keys(value).length === 0);

/**
 * asZodRendersIt is the rendering before any rule of this module: the input side, a member with
 * no JSON form as the empty schema, with the two inert keywords dropped. The control the last
 * case holds every other tool to.
 */
const asZodRendersIt = (input: z.ZodTypeAny): string =>
  JSON.stringify(z.toJSONSchema(input, { io: "input", unrepresentable: "any" }), (key, value) =>
    key === "$schema" || (key === "additionalProperties" && saysNothing(value)) ? undefined : value,
  );

describe("a member JSON cannot carry", () => {
  it.each([
    ["a Date", z.date()],
    ["a bigint", z.bigint()],
    ["a symbol", z.symbol()],
    ["a Map", z.map(z.string(), z.number())],
    ["a Set", z.set(z.string())],
    ["NaN", z.nan()],
  ])("renders %s as the schema no value satisfies", (_kind, member) => {
    const rendered = renderInputSchema(z.object({ member, name: z.string() }));

    expect(rendered.properties).toEqual({ member: acceptsNoValue, name: { type: "string" } });
    expect(acceptsNothing(rendered.properties?.member)).toBe(true);
  });

  it("is what z.never() renders as, so the two read alike", () => {
    expect(renderInputSchema(z.object({ member: z.never() })).properties).toEqual({
      member: acceptsNoValue,
    });
  });

  it.each([
    [
      "a description",
      z.date().describe("when the ride starts"),
      { description: "when the ride starts" },
    ],
    ["a title", z.date().meta({ title: "At" }), { title: "At" }],
    ["a default", z.date().default(new Date(0)), { default: "1970-01-01T00:00:00.000Z" }],
    ["a read-only mark", z.date().readonly(), { readOnly: true }],
  ])("accepts nothing under %s it states", (_annotation, member, stated) => {
    // Zod writes what a member says of itself beside what it takes. A description is how a tool
    // documents an input for a model, and it widens nothing.
    const rendered = renderInputSchema(z.object({ member }));

    expect(rendered.properties?.member).toEqual({ ...stated, not: {} });
    expect(acceptsNothing(rendered.properties?.member)).toBe(true);
  });

  it("keeps the empty schema for a coerced kind, which takes what it can convert", () => {
    // `z.coerce.date()` makes a Date of a string or a number a caller sends, so JSON carries
    // what it accepts, and the render cannot say which values convert.
    const rendered = renderInputSchema(
      z.object({ count: z.coerce.bigint(), moment: z.coerce.date() }),
    );

    expect(rendered.properties).toEqual({ count: {}, moment: {} });
  });

  it("keeps the empty schema for a member a predicate decides", () => {
    // A `z.custom` may take a plain object and a `z.instanceof` may not: what either accepts
    // from JSON is not known to the render, and neither is told apart from `z.unknown()`.
    const rendered = renderInputSchema(
      z.object({
        anything: z.unknown(),
        file: z.instanceof(Uint8Array),
        shape: z.custom<{ type: string }>((value) => typeof value === "object"),
      }),
    );

    expect(rendered.properties).toEqual({ anything: {}, file: {}, shape: {} });
  });
});

describe("a union one of whose arms JSON cannot carry", () => {
  const text = z.iso.datetime().transform((value) => new Date(value));

  it("renders as its other arm, under the keywords the union states beside its arms", () => {
    const rendered = renderInputSchema(
      z.object({
        described: z.union([z.date(), text]).meta({ description: "when it starts" }),
        plain: z.union([z.date(), z.string()]),
      }),
    );

    expect(rendered.properties?.plain).toEqual({ type: "string" });
    expect(rendered.properties?.described).toMatchObject({
      description: "when it starts",
      format: "date-time",
      type: "string",
    });
    expect(rendered.properties?.described).not.toHaveProperty("anyOf");
  });

  it("keeps the union where more than one arm stands", () => {
    const rendered = renderInputSchema(
      z.object({ member: z.union([z.date(), z.string(), z.number()]) }),
    );

    expect(rendered.properties?.member).toEqual({
      anyOf: [{ type: "string" }, { type: "number" }],
    });
  });

  it("leaves null as the one value a nullable Date takes", () => {
    const rendered = renderInputSchema(z.object({ member: z.date().nullable() }));

    expect(rendered.properties?.member).toEqual({ type: "null" });
  });

  it("accepts nothing itself where every arm went, and is left out of the union above it", () => {
    const neither = z.union([z.date(), z.bigint()]);
    const rendered = renderInputSchema(
      z.object({ nested: z.union([neither, z.string()]), neither }),
    );

    expect(rendered.properties?.neither).toEqual(acceptsNoValue);
    expect(rendered.properties?.nested).toEqual({ type: "string" });
  });

  it.each([
    ["a description", z.date().describe("a Date")],
    ["a title", z.date().meta({ title: "At" })],
  ])("leaves out an arm that states %s, with what the arm says of itself", (_annotation, arm) => {
    const rendered = renderInputSchema(
      z.object({ at: z.union([arm, z.string()]).describe("when the ride starts") }),
    );

    // The arm's words describe a value the caller cannot send, so they go with it. The union's
    // own stay.
    expect(rendered.properties?.at).toEqual({
      description: "when the ride starts",
      type: "string",
    });
  });

  it("leaves null as the one value a described Date takes once it is nullable", () => {
    const rendered = renderInputSchema(
      z.object({ member: z.date().describe("when the ride starts").nullable() }),
    );

    expect(rendered.properties?.member).toEqual({ type: "null" });
  });

  it("is left out of the union above it where every arm went and it states a description", () => {
    const neither = z.union([z.date(), z.bigint()]).describe("a moment or a count");
    const rendered = renderInputSchema(
      z.object({ nested: z.union([neither, z.string()]), neither }),
    );

    expect(rendered.properties?.neither).toEqual({
      description: "a moment or a count",
      not: {},
    });
    expect(rendered.properties?.nested).toEqual({ type: "string" });
  });

  it("leaves a discriminated union's arms as they are", () => {
    const rendered = renderInputSchema(
      z.discriminatedUnion("kind", [
        z.object({ at: z.date(), kind: z.literal("moment") }),
        z.object({ kind: z.literal("now") }),
      ]),
    );

    // The arm that holds a Date is an object, which a caller can send: only its member is
    // unsendable, and the arm stays.
    expect(rendered.oneOf).toHaveLength(2);
  });

  it("keeps an arm that takes anything", () => {
    const rendered = renderInputSchema(z.object({ member: z.union([z.unknown(), z.string()]) }));

    expect(rendered.properties?.member).toEqual({ anyOf: [{}, { type: "string" }] });
  });
});

describe("the one rendering both readers are given", () => {
  it("hands back the same object for the same schema", () => {
    const input = z.object({ name: z.string() });

    expect(renderInputSchema(input)).toBe(renderInputSchema(input));
  });

  it("tells a schema that accepts nothing from one that only names `not`", () => {
    expect(acceptsNothing(acceptsNoValue)).toBe(true);
    // A keyword beside `not` narrows what a schema takes or says something of it, and neither
    // lets a value in.
    expect(acceptsNothing({ description: "never", not: {} })).toBe(true);
    expect(acceptsNothing({ not: {}, type: "string" })).toBe(true);
    expect(acceptsNothing({ not: { type: "string" } })).toBe(false);
    expect(acceptsNothing({ description: "never" })).toBe(false);
    expect(acceptsNothing({ not: [] })).toBe(false);
    expect(acceptsNothing({})).toBe(false);
    expect(acceptsNothing(true)).toBe(false);
    expect(acceptsNothing(undefined)).toBe(false);
  });
});

describe("a parameter named as a keyword the rendering drops", () => {
  it("keeps the parameter, and drops the keyword of the schema it states", () => {
    // A key of a `properties` map is a name a tool chose. A host's tool that takes a document
    // often states `$schema` as a member of it.
    const rendered = renderInputSchema(
      z.object({
        $schema: z.string(),
        additionalProperties: z.strictObject({ name: z.string() }),
        name: z.string(),
      }),
    );

    expect(rendered.properties).toEqual({
      $schema: { type: "string" },
      additionalProperties: {
        properties: { name: { type: "string" } },
        required: ["name"],
        type: "object",
      },
      name: { type: "string" },
    });
    expect(rendered.required).toEqual(["$schema", "additionalProperties", "name"]);
    expect(rendered).not.toHaveProperty("$schema");
    expect(rendered).not.toHaveProperty("additionalProperties");
  });

  it("keeps a member registered under such a name, with the schema it states", () => {
    const named = z.strictObject({ name: z.string() }).meta({ id: "additionalProperties" });
    const rendered = renderInputSchema(z.object({ first: named, second: named }));

    expect(rendered.$defs).toEqual({
      additionalProperties: {
        properties: { name: { type: "string" } },
        required: ["name"],
        type: "object",
      },
    });
  });
});

describe("what the members an object does not name take", () => {
  it("keeps the schema a record states for its values", () => {
    // The one place a record says what to send under each key. Left out, a model reads an object
    // that takes anything.
    const rendered = renderInputSchema(
      z.object({ counts: z.record(z.string(), z.number()), name: z.string() }),
    );

    expect(rendered.properties?.counts).toEqual({
      additionalProperties: { type: "number" },
      propertyNames: { type: "string" },
      type: "object",
    });
  });

  it("keeps the schema a catchall states, at any depth", () => {
    const rendered = renderInputSchema(
      z.object({ rows: z.array(z.object({ id: z.string() }).catchall(z.boolean())) }),
    );

    expect(rendered.properties?.rows).toEqual({
      items: {
        additionalProperties: { type: "boolean" },
        properties: { id: { type: "string" } },
        required: ["id"],
        type: "object",
      },
      type: "array",
    });
  });

  it("drops the keyword where it refuses every other member, and where it states the empty schema", () => {
    const rendered = renderInputSchema(
      z.object({
        loose: z.looseObject({ id: z.string() }),
        open: z.record(z.string(), z.unknown()),
        strict: z.strictObject({ id: z.string() }),
      }),
    );
    const named = { properties: { id: { type: "string" } }, required: ["id"], type: "object" };

    expect(rendered.properties).toEqual({
      loose: named,
      open: { propertyNames: { type: "string" }, type: "object" },
      strict: named,
    });
  });

  it("renders the values of a record JSON cannot carry as the schema that accepts nothing", () => {
    const rendered = renderInputSchema(z.object({ days: z.record(z.string(), z.date()) }));

    expect(rendered.properties?.days).toMatchObject({ additionalProperties: acceptsNoValue });
  });
});

describe("a value a schema states beside its keywords", () => {
  it("keeps a default as it was written, a key spelled as a dropped keyword included", () => {
    // A default is a value a caller may send back, never a schema: a member of it named
    // `$schema` is a member of a document.
    const document = { $schema: "https://example.com/document.json", additionalProperties: false };
    const rendered = renderInputSchema(
      z.object({
        document: z
          .object({ $schema: z.string(), additionalProperties: z.boolean() })
          .default(document),
      }),
    );

    expect(rendered.properties?.document).toMatchObject({ default: document });
  });

  it("keeps an example and an enum's members as they were written", () => {
    const example = { $schema: "https://example.com/document.json", additionalProperties: {} };
    const rendered = renderInputSchema(
      z.object({
        document: z.record(z.string(), z.unknown()).meta({ examples: [example] }),
        kind: z.enum(["$schema", "additionalProperties"]),
        pinned: z.literal("additionalProperties"),
      }),
    );

    expect(rendered.properties?.document).toMatchObject({ examples: [example] });
    expect(rendered.properties?.kind).toMatchObject({ enum: ["$schema", "additionalProperties"] });
    expect(rendered.properties?.pinned).toMatchObject({ const: "additionalProperties" });
  });
});

describe("the studio's own tools", () => {
  const contracts = Object.entries(studioToolContracts);

  it("render a zone's window bound as the text a model writes, on every tool that takes one", () => {
    const boundsOf = (name: keyof typeof studioToolContracts): unknown[] => {
      const rendered = renderInputSchema(studioToolContracts[name].input);
      const shapes = rendered.anyOf ?? rendered.oneOf ?? [rendered];

      return shapes.flatMap((shape) =>
        typeof shape === "object" ? [shape.properties?.startAt, shape.properties?.endAt] : [],
      );
    };
    const bounds = [
      ...boundsOf("studio.zone.create"),
      ...boundsOf("studio.zone.editCommit"),
      ...boundsOf("studio.zone.update"),
    ];

    // Two bounds a shape, and the commit states two shapes.
    expect(bounds).toHaveLength(8);
    for (const bound of bounds) {
      expect(bound).toMatchObject({
        anyOf: [
          {
            description: "an RFC 3339 date and time such as 2026-03-07T08:00:00Z",
            type: "string",
          },
          { type: "null" },
        ],
      });
      expect(JSON.stringify(bound)).not.toContain("{}");
    }
  });

  it("render every other input as Zod renders it, less the two inert keywords", () => {
    // The rules of this module reach a member JSON cannot carry and nothing else, so the tools
    // whose rendering they change are the ones that state such a member: the zone verbs that
    // take a window. A second name here is a manifest entry that moved, to be read before it
    // ships.
    const moved = contracts
      .filter(([, contract]) => {
        const rendered = JSON.stringify(renderInputSchema(contract.input));

        return rendered !== asZodRendersIt(contract.input);
      })
      .map(([name]) => name);

    expect(contracts.length).toBeGreaterThan(200);
    expect(moved.sort()).toEqual([
      "studio.zone.create",
      "studio.zone.editCommit",
      "studio.zone.update",
    ]);
  });
});
