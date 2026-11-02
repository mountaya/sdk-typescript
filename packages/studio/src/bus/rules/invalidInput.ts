import type { z } from "zod";

import { acceptsNothing, renderInputSchema } from "./inputSchema.js";
import type { JsonSchema } from "./types.js";

/**
 * MAX_LISTED_PARAMETERS caps the parameter list an error enumerates. A handful
 * of names is a correction; a wall of them is another thing to read past, and
 * the tools that reject a call in practice take a few fields. The count of
 * what was dropped still goes out, so the reader knows the list was not the
 * whole schema.
 */
const MAX_LISTED_PARAMETERS = 8;

/**
 * MAX_LISTED_ENUM_VALUES caps how many of an enum's members are spelled out.
 * Naming the legal values is the single most useful thing an error can do for a
 * caller that guessed one, but an open-ended catalog rendered in full would
 * crowd out the rest of the message.
 */
const MAX_LISTED_ENUM_VALUES = 12;

/**
 * MAX_LISTED_SHAPES caps how many branches of a union at the root are spelled out when the
 * input selected none of them. The count of what was dropped still goes out.
 */
const MAX_LISTED_SHAPES = 6;

/**
 * A sub-schema as the JSON form nests one: an object, or the boolean that accepts or refuses all.
 */
type JsonSubSchema = JsonSchema | boolean | undefined;

/** isSchemaObject narrows a sub-schema to the object form, the one that says anything. */
const isSchemaObject = (schema: JsonSubSchema): schema is JsonSchema =>
  typeof schema === "object" && schema !== null;

/** ROOT_POINTER is the pointer to the rendering itself, which an input that holds itself writes. */
const ROOT_POINTER = "#";

/** DEFINITION_POINTER opens the pointer to a member the rendering registers under an id. */
const DEFINITION_POINTER = "#/$defs/";

/**
 * ListingScope is what a listing reads a sub-schema against: the rendering it stands in, whose
 * `$defs` hold the members registered under an id, and the pointers the listing is reading
 * through, outermost first.
 */
interface ListingScope {
  readonly reading: readonly string[];
  readonly root: JsonSchema;
}

/**
 * targetOf answers the schema a pointer names in the rendering: the rendering itself, or a
 * member of its `$defs`. A pointer to anywhere else, or to a name the rendering does not
 * register, answers undefined.
 */
const targetOf = (pointer: string, root: JsonSchema): JsonSchema | undefined => {
  if (pointer === ROOT_POINTER) {
    return root;
  }

  if (!pointer.startsWith(DEFINITION_POINTER) || root.$defs === undefined) {
    return undefined;
  }

  const name = pointer.slice(DEFINITION_POINTER.length);

  return Object.hasOwn(root.$defs, name) ? root.$defs[name] : undefined;
};

/** typeWord names a schema by its `type` alone, or `any` for one that states none. */
const typeWord = (schema: JsonSchema): string => {
  if (Array.isArray(schema.type)) {
    return schema.type.join(" | ");
  }

  return typeof schema.type === "string" ? schema.type : "any";
};

/**
 * describeType renders one parameter's JSON Schema as the shortest phrase that
 * tells a caller what to write: the literal when the schema pins one, the enum's
 * members when it has them, the union's branches, the parts of an intersection, the element
 * types of a tuple, the element type of an array, what a record takes under each key, else the
 * type name or names. A schema no value satisfies, which is how a member JSON cannot carry
 * renders, says so.
 *
 * A member registered under an id renders as a pointer, and is listed as what the pointer names
 * in `scope`. A member that holds itself is listed by its type alone where the pointer comes
 * round, so the listing ends. A pointer the rendering does not hold is listed as `any`.
 */
const describeType = (schema: JsonSubSchema, scope: ListingScope): string => {
  if (!isSchemaObject(schema)) {
    return "any";
  }

  if (typeof schema.$ref === "string") {
    const target = targetOf(schema.$ref, scope.root);
    if (target === undefined) {
      return "any";
    }

    return scope.reading.includes(schema.$ref)
      ? typeWord(target)
      : describeType(target, { reading: [...scope.reading, schema.$ref], root: scope.root });
  }

  if (acceptsNothing(schema)) {
    return "no value a JSON call can carry";
  }

  if (schema.const !== undefined) {
    return JSON.stringify(schema.const);
  }

  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    const values = schema.enum
      .slice(0, MAX_LISTED_ENUM_VALUES)
      .map((value) => JSON.stringify(value));
    const rest = schema.enum.length - values.length;

    return `one of ${values.join(" | ")}${rest > 0 ? ` (+${rest} more)` : ""}`;
  }

  const branches = schema.anyOf ?? schema.oneOf;
  if (Array.isArray(branches) && branches.length > 0) {
    return branches.map((branch) => describeType(branch, scope)).join(" | ");
  }

  if (Array.isArray(schema.allOf) && schema.allOf.length > 0) {
    // Two parts that read alike are one thing to write.
    return [...new Set(schema.allOf.map((part) => describeType(part, scope)))].join(" & ");
  }

  if (schema.type === "array") {
    return Array.isArray(schema.prefixItems)
      ? `[${schema.prefixItems.map((item) => describeType(item, scope)).join(", ")}]`
      : `array of ${describeType(Array.isArray(schema.items) ? undefined : schema.items, scope)}`;
  }

  // The rendering keeps `additionalProperties` only where it states a schema, which is what a
  // record takes under each of its keys.
  if (
    schema.type === "object" &&
    schema.properties === undefined &&
    isSchemaObject(schema.additionalProperties)
  ) {
    return `object of ${describeType(schema.additionalProperties, scope)}`;
  }

  return typeWord(schema);
};

/**
 * valueAt walks a rejected call to the value one issue is about.
 *
 * The received value is read from the raw input rather than off the issue,
 * because what an issue carries is Zod's business and has changed shape between
 * versions; the input the caller sent is the thing being described, and it is
 * right here.
 *
 * Total: a member that cannot be read (a getter that throws) reads as undefined, which is
 * what a description can say of it. The cast is the one read of a value no type describes.
 */
const valueAt = (root: unknown, path: readonly PropertyKey[]): unknown => {
  let current = root;

  try {
    for (const key of path) {
      if (current === null || typeof current !== "object") {
        return undefined;
      }

      current = (current as Record<PropertyKey, unknown>)[key];
    }
  } catch {
    return undefined;
  }

  return current;
};

/**
 * pathOf prints an issue's path in dotted form, or `(root)` for the input itself. Each key is
 * printed by `String`, because a symbol key has no implicit string form and joining it throws.
 */
const pathOf = (path: readonly PropertyKey[]): string =>
  path.length > 0 ? path.map((key) => String(key)).join(".") : "(root)";

/** typeName names a received value the way a caller would, arrays included. */
const typeName = (value: unknown): string => {
  if (Array.isArray(value)) {
    return "array";
  }

  return value === null ? "null" : typeof value;
};

/**
 * describeIssue states one rejection in the caller's terms: which field, and
 * what was wrong with it. A missing field is reported as missing rather than as
 * "expected number, received undefined", because the two failures have different
 * fixes (one supplies a value, the other corrects a type), and a caller that
 * reads them as the same thing retries the same wrong call.
 */
const describeIssue = (issue: z.core.$ZodIssue, rawInput: unknown): string => {
  const path = pathOf(issue.path);

  if (issue.code === "invalid_type") {
    const received = valueAt(rawInput, issue.path);

    return received === undefined
      ? `${path} is required and was not supplied`
      : `${path} must be ${issue.expected}, not ${typeName(received)}`;
  }

  return `${path}: ${issue.message}`;
};

/**
 * describeParameters lists one object shape's parameters, each with its type and whether it is
 * required, or null for a shape that names none. `root` is the rendering the shape stands in.
 */
const describeParameters = (shape: JsonSchema, root: JsonSchema): string | null => {
  const properties = Object.entries(shape.properties ?? {});
  if (properties.length === 0) {
    return null;
  }

  const scope: ListingScope = { reading: [ROOT_POINTER], root };
  const required = new Set(Array.isArray(shape.required) ? shape.required : []);
  const listed = properties.slice(0, MAX_LISTED_PARAMETERS);
  const accepted = listed
    .map(
      ([key, value]) =>
        `${key} (${describeType(value, scope)}${required.has(key) ? ", required" : ", optional"})`,
    )
    .join(", ");
  const omitted = properties.length - listed.length;

  return `${accepted}${omitted > 0 ? `, and ${omitted} more` : ""}`;
};

/**
 * partsAsOneShape reads the parts of an intersection, each given as the shapes it accepts, as the
 * one shape a caller sends: every parameter a part names, required where a part requires it.
 * Null where a part is no single shape, a union among them, since the parameters then depend on
 * the branch.
 */
const partsAsOneShape = (parts: readonly (readonly JsonSchema[])[]): JsonSchema | null => {
  const properties: NonNullable<JsonSchema["properties"]> = {};
  const required = new Set<string>();

  for (const shapes of parts) {
    const [only] = shapes;
    if (shapes.length !== 1 || only === undefined) {
      return null;
    }

    Object.assign(properties, only.properties);
    for (const name of Array.isArray(only.required) ? only.required : []) {
      required.add(name);
    }
  }

  return { properties, required: [...required], type: "object" };
};

/**
 * shapesOf returns the object shapes an input schema accepts: the schema itself, or every branch
 * of a union at its root, a nested union flattened.
 *
 * A discriminated union renders as `oneOf` and a plain union as `anyOf`, and neither carries
 * `properties` at its root: the parameters are its branches'. An input registered under an id
 * renders as a pointer, and its shapes are those of what the pointer names in `scope`. An
 * intersection Zod did not fold into one object renders as `allOf`, and is the one shape
 * {@link partsAsOneShape} reads.
 */
const shapesOf = (schema: JsonSchema, scope: ListingScope): readonly JsonSchema[] => {
  if (typeof schema.$ref === "string") {
    const target = targetOf(schema.$ref, scope.root);
    if (target === undefined) {
      return [schema];
    }

    // A pointer that comes round names no shape the listing has not read.
    return scope.reading.includes(schema.$ref)
      ? []
      : shapesOf(target, { reading: [...scope.reading, schema.$ref], root: scope.root });
  }

  const branches = schema.oneOf ?? schema.anyOf;
  if (Array.isArray(branches)) {
    return branches.flatMap((branch) => (isSchemaObject(branch) ? shapesOf(branch, scope) : []));
  }

  if (Array.isArray(schema.allOf) && schema.allOf.length > 0) {
    return [partsAsOneShape(schema.allOf.map((part) => shapesOf(part, scope))) ?? schema];
  }

  return [schema];
};

/**
 * selectorOf states which input selects a shape: the literal each of its pinned members takes
 * (`mode is "directions"`), or null for a shape that pins none or whose literals the input did
 * not send. A discriminated union's branch pins its discriminator, so the input that named one
 * is answered with that branch alone.
 */
const selectorOf = (shape: JsonSchema, rawInput: unknown): string | null => {
  const pinned = Object.entries(shape.properties ?? {}).flatMap(([key, value]) =>
    isSchemaObject(value) && value.const !== undefined ? [{ key, literal: value.const }] : [],
  );
  if (
    pinned.length === 0 ||
    pinned.some(({ key, literal }) => valueAt(rawInput, [key]) !== literal)
  ) {
    return null;
  }

  return pinned.map(({ key, literal }) => `${key} is ${JSON.stringify(literal)}`).join(" and ");
};

/**
 * describeAccepted re-states the shape a tool accepts, or null for a tool that takes no
 * parameters in any shape.
 *
 * One shape is listed as it is. Of several, the one the input selected is listed alone, named by
 * what selected it; when the input selected none, or more than one, every shape is listed, so a
 * caller that got the discriminator wrong sees each value it could have sent.
 */
const describeAccepted = (schema: JsonSchema, rawInput: unknown): string | null => {
  // The rendering is its own root: the pointers of a member registered under an id are read
  // against its `$defs`.
  const shapes = shapesOf(schema, { reading: [ROOT_POINTER], root: schema });
  const parametersOf = (shape: JsonSchema): string | null => describeParameters(shape, schema);
  const [only] = shapes;
  if (shapes.length === 1 && only !== undefined) {
    const parameters = parametersOf(only);

    return parameters === null ? null : `Accepted parameters: ${parameters}.`;
  }

  if (shapes.every((shape) => parametersOf(shape) === null)) {
    return null;
  }

  const selected = shapes.flatMap((shape) => {
    const selector = selectorOf(shape, rawInput);

    return selector === null ? [] : [{ selector, shape }];
  });
  const [chosen] = selected;
  if (selected.length === 1 && chosen !== undefined) {
    return `Accepted parameters when ${chosen.selector}: ${parametersOf(chosen.shape) ?? "none"}.`;
  }

  const listed = shapes
    .slice(0, MAX_LISTED_SHAPES)
    .map((shape, index) => `[${index + 1}] ${parametersOf(shape) ?? "no parameters"}`)
    .join("; ");
  const omitted = shapes.length - Math.min(shapes.length, MAX_LISTED_SHAPES);

  return `Accepted parameters, in one of these shapes: ${listed}${omitted > 0 ? `; and ${omitted} more` : ""}.`;
};

/**
 * describeRejection is the sentence {@link describeInvalidInput} answers, built with no guard of
 * its own: the problems in words, then the accepted shape.
 */
const describeRejection = (
  name: string,
  input: z.ZodTypeAny,
  error: z.ZodError,
  rawInput: unknown,
): string => {
  const problems = error.issues.map((issue) => describeIssue(issue, rawInput)).join("; ");

  // A schema with no representable JSON form still has to produce an error, so
  // the shape half degrades to nothing rather than taking the message with it.
  //
  // Rendered as the manifest renders it, since the caller is told what to SEND: a member with a
  // default is optional there, a transformed member reads as the type the transform takes, and a
  // member that takes a `Date` or its text reads as the text.
  let schema: JsonSchema;
  try {
    schema = renderInputSchema(input);
  } catch {
    return `invalid input for ${name}: ${problems}`;
  }

  const accepted = describeAccepted(schema, rawInput);
  if (accepted === null) {
    return `invalid input for ${name}: ${problems}. It takes no parameters.`;
  }

  return (
    `invalid input for ${name}: ${problems}. ${accepted} ` +
    `Use exactly these names, and send values as their stated types: a number is 12000, not "12000".`
  );
};

/**
 * describeInvalidInput turns a rejected tool call into a message the caller can
 * act on, in place of a dump of Zod's issue objects.
 *
 * A dump is not merely verbose, it is unactionable in the one case that matters. A model that
 * calls setDistance with `{"distanceKm": "12"}` and is told
 * `expected number, path ["distanceMeters"], received undefined` learns the field it omitted
 * but never the field it invented, never that `distanceMeters` is the only parameter there is,
 * and never that the value must be raw meters, so it retries the same call turn after turn.
 *
 * So the message states the problems in words AND re-states the whole accepted
 * shape: every parameter, its type, whether it is required. A caller that got
 * the name wrong can see the right one, and a caller that got the type wrong can
 * see the type, without another round trip. The description is derived from the
 * tool's own Zod schema, so it cannot drift from what validation enforces.
 *
 * The shape is the one a caller SENDS: a member with a default is optional. A tool whose input
 * is a union at its root is answered with the branch the input selected, named by the literal
 * that selected it (`when mode is "directions"`), or with every branch when it selected none.
 * Only a tool whose schema names no parameter in any shape reads `It takes no parameters.`
 *
 * Total: it never throws. A symbol in an issue's path is printed, a member of `rawInput` that
 * cannot be read is described as not supplied, and a rejection that cannot be described at all
 * answers the bare `invalid input for <name>`.
 */
export const describeInvalidInput = (
  name: string,
  input: z.ZodTypeAny,
  error: z.ZodError,
  rawInput: unknown,
): string => {
  try {
    return describeRejection(name, input, error, rawInput);
  } catch {
    return `invalid input for ${name}`;
  }
};
