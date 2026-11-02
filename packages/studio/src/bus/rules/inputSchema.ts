import * as z from "zod";

import type { JsonSchema } from "./types.js";

/**
 * nameKeyedSchemaKeys are the JSON Schema keywords whose value maps a name to a schema: the
 * parameters of an object, the patterns of a record's keys and the members a rendering registers
 * under an id. A key of such a map is a name and never a keyword, whatever it spells.
 */
const nameKeyedSchemaKeys: ReadonlySet<string> = new Set([
  "$defs",
  "patternProperties",
  "properties",
]);

/**
 * valueKeyedSchemaKeys are the JSON Schema keywords whose value is data a caller may send and
 * never a schema: a literal, a default, the members of an enum and the examples a member states.
 * Such a value is kept as it was written, whatever its keys spell.
 */
const valueKeyedSchemaKeys: ReadonlySet<string> = new Set(["const", "default", "enum", "examples"]);

/**
 * kindsJsonCannotCarry are the Zod kinds whose values no JSON document holds: a `Date`, a bigint,
 * a symbol, a `Map`, a `Set` and NaN.
 *
 * Zod has no JSON Schema form for any of them. Rendered as the schema that accepts everything,
 * which is what `unrepresentable: "any"` alone answers, each tells a caller that reads the
 * rendering that any value is taken where no value it can send is. Each renders as the schema
 * that accepts nothing, the form `z.never()` takes.
 *
 * A `z.custom` or a `z.instanceof` is no member: a predicate may take a plain object, so what it
 * accepts from JSON is not known here, and it keeps the form that accepts everything. Neither is
 * a coerced kind (`z.coerce.date()`), which takes the text or the number it converts.
 */
const kindsJsonCannotCarry: ReadonlySet<string> = new Set([
  "bigint",
  "date",
  "map",
  "nan",
  "set",
  "symbol",
]);

/** The two keywords a union renders under: `anyOf` for a plain one, `oneOf` for a discriminated. */
const UNION_KEYWORDS = ["anyOf", "oneOf"] as const;

/** isRecord narrows a value of the rendered tree to an object that is no array. */
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * isModelInert reports whether a keyword of a rendered schema is left out of it, because what it
 * holds is nothing a model can act on.
 *
 * `$schema` is a metaschema pointer, identical on every entry. `additionalProperties` is left out
 * where it states no schema. As `false` it states a constraint the boundary already holds more
 * strictly than the wire can: a dispatch parses every call with the tool's own Zod schema, whose
 * object types drop unknown keys, so a field a model invents never reaches a handler whether or
 * not the schema forbade it. As `true` or as the empty schema it says that any other member is
 * taken, which the keyword's absence says too.
 *
 * Where `additionalProperties` states a schema it stays, rebuilt as the schema it is: it is what
 * a record takes under each key and what a catchall takes for a member the object does not name,
 * and no other keyword of the rendering says so.
 *
 * Both are paid for on every model request and in the manifest a run sends when it starts, so a
 * keyword no model acts on is weight with no use.
 *
 * A keyword is left out and a name never is: under {@link nameKeyedSchemaKeys} each word is a
 * name a tool chose, and a parameter called `$schema` stays in the rendering.
 */
const isModelInert = (key: string, entry: unknown): boolean =>
  key === "$schema" ||
  (key === "additionalProperties" &&
    (typeof entry === "boolean" || (isRecord(entry) && Object.keys(entry).length === 0)));

/**
 * acceptsNothing reports whether a rendered schema is one no value satisfies: its `not` is the
 * empty schema, whatever keyword stands beside it.
 *
 * The keywords of a schema hold together, so one beside `not` narrows what the schema takes or
 * says something of it, and neither lets a value in. Zod writes a member's `description`, its
 * `title` and its `default` beside what the member takes, so a member JSON cannot carry that a
 * tool describes for a model reads `{ description, not: {} }`, and accepts nothing as
 * `{ not: {} }` does.
 */
export const acceptsNothing = (schema: unknown): boolean =>
  isRecord(schema) && isRecord(schema.not) && Object.keys(schema.not).length === 0;

/**
 * withoutUnsendableArms leaves out of a union every arm no value satisfies, and returns the
 * schema as it stands where its union holds none.
 *
 * A union left with one arm renders as that arm, under the keywords the union stated beside its
 * arms (its `description` among them). One left with none accepts nothing itself. So a member
 * that takes a `Date` or its text, which a form and an agent share, reads to a model as the text
 * alone: the dispatch still takes the `Date`, from the caller that holds one.
 */
const withoutUnsendableArms = (schema: Record<string, unknown>): Record<string, unknown> => {
  for (const keyword of UNION_KEYWORDS) {
    const arms: unknown = schema[keyword];
    if (!Array.isArray(arms)) {
      continue;
    }

    const kept = arms.filter((arm: unknown) => !acceptsNothing(arm));
    if (kept.length === arms.length) {
      continue;
    }

    const beside = Object.entries(schema).filter(([key]) => key !== keyword);
    const [only]: unknown[] = kept;
    if (kept.length === 0) {
      return { ...Object.fromEntries(beside), not: {} };
    }

    if (kept.length === 1 && isRecord(only)) {
      return { ...only, ...Object.fromEntries(beside) };
    }

    return Object.fromEntries(
      Object.entries(schema).map(([key, entry]) => [key, key === keyword ? kept : entry]),
    );
  }

  return schema;
};

/**
 * slim rebuilds a rendered schema without the keywords {@link isModelInert} names, and without
 * the union arms {@link withoutUnsendableArms} leaves out, at every depth.
 *
 * It rebuilds plain objects and arrays and edits none in place: the render may hand back
 * sub-schemas shared between entries, and a change to one would reach the others. A schema's
 * members are rebuilt before the schema itself is read, so a union whose arms all went is itself
 * an arm its parent leaves out.
 *
 * A map under {@link nameKeyedSchemaKeys} keeps every key, since each is a name, and each value
 * is rebuilt as the schema it is. A value under {@link valueKeyedSchemaKeys} is no schema and is
 * handed on as it stands.
 */
const slim = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(slim);
  }

  if (!isRecord(value)) {
    return value;
  }

  const slimmed: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (isModelInert(key, entry)) {
      continue;
    }

    if (valueKeyedSchemaKeys.has(key)) {
      slimmed[key] = entry;
    } else if (nameKeyedSchemaKeys.has(key) && isRecord(entry)) {
      slimmed[key] = Object.fromEntries(
        Object.entries(entry).map(([name, schema]) => [name, slim(schema)]),
      );
    } else {
      slimmed[key] = slim(entry);
    }
  }

  return withoutUnsendableArms(slimmed);
};

/**
 * renderedSchemas memoizes what a tool's Zod input renders to. The render is a pure function of
 * a schema that is immutable and registered once, while a studio rebuilds its whole manifest
 * after every tool result, so without the memo every schema of the registry is rendered and
 * walked again for an answer that cannot differ.
 *
 * Weak, so a schema that goes out of scope (a bus torn down between tests) can be collected, and
 * keyed on the schema object because that is the render's only input. At module level and not
 * per bus for the same reason: two buses that hold one tool render it alike.
 */
const renderedSchemas = new WeakMap<z.ZodTypeAny, JsonSchema>();

/**
 * renderInputSchema renders a tool's Zod input as the JSON Schema a caller reads to learn what to
 * send: the `inputSchema` of a manifest entry, and the shape `describeInvalidInput` lists after a
 * refusal. One render for both, so a model is told the same thing before a call and after one.
 *
 * It renders the input side (`io: "input"`), the side a dispatch validates: a member with a Zod
 * default is optional there, and a transformed member reads as the type its transform takes. The
 * output side would list a defaulted member as required and a transformed one as the empty
 * schema, and tell a model to send what the bus fills in.
 *
 * A member with no JSON Schema form renders in one of two ways, and never throws
 * (`unrepresentable: "any"`). One whose values JSON cannot carry
 * ({@link kindsJsonCannotCarry}) accepts nothing, and is left out of a union another arm stands
 * in. Any other, a `File` handle or a `z.custom` among them, is the empty schema, which accepts
 * everything. A dispatch validates against the whole Zod schema either way.
 *
 * The object returned is SHARED by every caller that renders the same schema, a manifest entry
 * among them, and is written to the wire and never edited: a caller that changed it would change
 * every later manifest.
 *
 * @throws whatever `z.toJSONSchema` throws for a schema it cannot render at all.
 */
export const renderInputSchema = (input: z.ZodTypeAny): JsonSchema => {
  const cached = renderedSchemas.get(input);
  if (cached) {
    return cached;
  }

  // The cast restores the JSON Schema type after the walk, which is written over `unknown` so
  // that it can recurse into a sub-schema of any shape.
  const rendered = slim(
    z.toJSONSchema(input, {
      io: "input",
      override: ({ jsonSchema, zodSchema }) => {
        const { def } = zodSchema._zod;
        // A coerced kind takes what it can convert, a string or a number among them, so JSON
        // carries what it accepts and it keeps the empty schema.
        const coerced = "coerce" in def && def.coerce === true;
        if (kindsJsonCannotCarry.has(def.type) && !coerced) {
          jsonSchema.not = {};
        }
      },
      unrepresentable: "any",
    }),
  ) as JsonSchema;
  renderedSchemas.set(input, rendered);

  return rendered;
};
