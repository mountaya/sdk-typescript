import { expect, test } from "vite-plus/test";
import { z } from "zod";

import { studioToolContracts } from "../contracts/studioTools.js";
import { describeInvalidInput } from "./invalidInput.js";

/** describe runs a schema against an input and formats the rejection. */
const describe = (name: string, schema: z.ZodTypeAny, input: unknown): string => {
  const parsed = schema.safeParse(input);
  if (parsed.success) {
    throw new Error("expected the input to be rejected");
  }

  return describeInvalidInput(name, schema, parsed.error, input);
};

test("a guessed parameter name is answered with the real one", () => {
  // A model that calls setDistance with a field it invented has to learn that distanceMeters
  // is the ONLY parameter. A message naming only the field it omitted teaches it nothing, and
  // it retries the same shape turn after turn.
  const message = describe(
    "studio.itinerary.suggest.setDistance",
    z.object({ distanceMeters: z.number().positive() }),
    { distanceKm: "12" },
  );

  expect(message).toContain("studio.itinerary.suggest.setDistance");
  expect(message).toContain("distanceMeters is required and was not supplied");
  expect(message).toContain("Accepted parameters: distanceMeters (number, required)");
});

test("a stringified number is named as a type error, not a missing field", () => {
  // "600" and no value at all are different mistakes with different fixes, and a
  // caller that reads them as the same thing retries the same wrong call.
  const message = describe(
    "studio.itinerary.suggest.setAscent",
    z.object({ ascentMeters: z.number().nonnegative() }),
    { ascentMeters: "600" },
  );

  expect(message).toContain("ascentMeters must be number, not string");
  expect(message).toContain('a number is 12000, not "12000"');
});

test("a stringified boolean is named the same way", () => {
  const message = describe(
    "studio.overlay.enrichment.set",
    z.object({ enabled: z.boolean(), overlay: z.string().min(1) }),
    { enabled: "true", overlay: "hillshade" },
  );

  expect(message).toContain("enabled must be boolean, not string");
  expect(message).toContain("enabled (boolean, required)");
  expect(message).toContain("overlay (string, required)");
});

test("optional parameters are marked optional", () => {
  const message = describe(
    "studio.itinerary.suggest.setSpeed",
    z.object({ label: z.string(), speedKmh: z.number().optional() }),
    {},
  );

  expect(message).toContain("label (string, required)");
  expect(message).toContain("speedKmh (number, optional)");
});

test("an enum lists the values that would have worked", () => {
  // There is no tool that enumerates them, so an error that only says "invalid"
  // leaves the caller with nothing to try next.
  const message = describe(
    "studio.overlay.set",
    z.object({ overlay: z.enum(["hillshade", "slope", "aspect"]) }),
    { overlay: "hill-shade" },
  );

  expect(message).toContain('"hillshade" | "slope" | "aspect"');
});

test("a nested field is named by its path", () => {
  const message = describe(
    "studio.question.ask",
    z.object({ options: z.array(z.object({ label: z.string() })).min(2) }),
    { options: [{ label: "A" }, { label: 7 }] },
  );

  expect(message).toContain("options.1.label must be string, not number");
});

test("a tool that takes nothing says so", () => {
  const message = describe("studio.itinerary.getActive", z.object({}).strict(), { seed: 1 });

  expect(message).toContain("It takes no parameters.");
});

test("a symbol in an issue path is printed, and the accepted shape still follows", () => {
  // A symbol has no implicit string form, so joining a path that holds one throws.
  const message = describe("test.act", z.record(z.symbol(), z.number()), {
    [Symbol("key")]: "not a number",
  });

  expect(message).toMatch(/^invalid input for test\.act: Symbol\(key\) must be number, not string/);
});

test("an input whose member cannot be read is described without it", () => {
  const schema = z.object({ value: z.number() });
  const hostile = Object.defineProperty({}, "value", {
    enumerable: true,
    get: () => {
      throw new Error("the member cannot be read");
    },
  });
  // The rejection is Zod's for a well-formed input, described against one that cannot be read.
  const rejection = schema.safeParse({});
  if (rejection.success) {
    throw new Error("expected the input to be rejected");
  }

  const message = describeInvalidInput("test.act", schema, rejection.error, hostile);

  expect(message).toContain("value is required and was not supplied");
  expect(message).toContain("Accepted parameters: value (number, required)");
});

test("a rejection that cannot be described at all answers the bare refusal", () => {
  const schema = z.object({ value: z.number() });
  const rejection = schema.safeParse({});
  if (rejection.success) {
    throw new Error("expected the input to be rejected");
  }

  // An issue no description can read, as a host's own refinement could build one by hand.
  for (const issue of rejection.error.issues) {
    Object.defineProperty(issue, "path", {
      get: () => {
        throw new Error("the path cannot be read");
      },
    });
  }

  expect(describeInvalidInput("test.act", schema, rejection.error, {})).toBe(
    "invalid input for test.act",
  );
});

test("a union at the root lists the parameters of the branch the input selected", () => {
  // A discriminated union renders with no `properties` at its root, and a tool that takes five
  // parameters must never be described as taking none.
  const message = describe(
    "studio.itinerary.segment.create",
    studioToolContracts["studio.itinerary.segment.create"].input,
    { itineraryId: "itin-1", mode: "directions", name: "Approach" },
  );

  expect(message).not.toContain("It takes no parameters");
  expect(message).toContain("vias is required and was not supplied");
  expect(message).toContain('Accepted parameters when mode is "directions": ');
  expect(message).toContain("vias (array of [number, number], required)");
  expect(message).toContain('mode ("directions", required)');
  // The other branch's member is not offered to a call that chose this one.
  expect(message).not.toContain("line (");
});

test("a union at the root whose branch the input did not select lists every shape", () => {
  // Exactly one of two ids, each branch strict so that both at once parse as neither.
  const oneOfTwoIds = z.union([
    z.object({ collectionId: z.string() }).strict(),
    z.object({ itineraryId: z.string() }).strict(),
  ]);
  const message = describe("acme.resource.open", oneOfTwoIds, { collection: "col-1" });

  expect(message).not.toContain("It takes no parameters");
  expect(message).toContain(
    "Accepted parameters, in one of these shapes: [1] collectionId (string, required); [2] itineraryId (string, required).",
  );
});

test("a discriminator the input got wrong is answered with every branch it could have named", () => {
  const message = describe(
    "studio.itinerary.segment.create",
    studioToolContracts["studio.itinerary.segment.create"].input,
    { itineraryId: "itin-1", mode: "freehand", name: "Approach" },
  );

  expect(message).toContain("in one of these shapes: [1] ");
  expect(message).toContain('mode ("directions", required)');
  expect(message).toContain('mode ("linestring", required)');
});

test("no tool that takes a parameter is ever told it takes none", () => {
  // Every published contract, refused for an input of the wrong kind altogether. Only a tool
  // whose schema names no parameter in any shape may read as taking none.
  const names = Object.keys(studioToolContracts) as (keyof typeof studioToolContracts)[];
  const described = names.map((name) => {
    const schema: z.ZodTypeAny = studioToolContracts[name].input;
    const rendered = JSON.stringify(
      z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }),
    );

    return {
      name,
      takesNone: describe(name, schema, 7).includes("It takes no parameters"),
      // A parameter is a named member of some object shape: `"properties":{"` with a first key.
      takesSome: /"properties":\{"/.test(rendered),
    };
  });

  expect(described.filter((tool) => tool.takesNone && tool.takesSome)).toEqual([]);
  // The control: the sweep met both kinds, or it proves nothing about either.
  expect(described.some((tool) => tool.takesNone)).toBe(true);
  expect(described.some((tool) => tool.takesSome)).toBe(true);
});

test("a member's type says what to write: a literal, a nullable, a tuple and a nested union", () => {
  const message = describe(
    "test.types",
    z.object({
      box: z.tuple([z.number(), z.number()]),
      kind: z.literal("file"),
      note: z.string().nullable(),
      target: z.union([z.string(), z.array(z.number())]),
      when: z.discriminatedUnion("unit", [
        z.object({ unit: z.literal("day") }),
        z.object({ unit: z.literal("hour") }),
      ]),
    }),
    {},
  );

  expect(message).toContain("box ([number, number], required)");
  expect(message).toContain('kind ("file", required)');
  expect(message).toContain("note (string | null, required)");
  expect(message).toContain("target (string | array of number, required)");
  expect(message).toContain("when (object | object, required)");
});

test("a member with a default is optional to the caller, and a transformed one reads as what is sent", () => {
  // The refusal describes the input a caller sends: the schema's input side, where a default
  // has not been applied and a transform has not run.
  const message = describe(
    "studio.itinerary.create",
    z.object({
      isPrivate: z.boolean().default(true),
      name: z.string(),
      width: z.string().transform((value) => value.length),
    }),
    {},
  );

  expect(message).toContain("isPrivate (boolean, optional)");
  expect(message).toContain("width (string, required)");
});

test("a member that takes a Date or its text is listed as the text a caller sends", () => {
  // The listing tells a caller what to SEND, and a caller that reads it sends JSON, which holds
  // no `Date`. Listed as `any`, the member reads as one that takes whatever was just refused.
  const moment = z.union([z.date(), z.iso.datetime().transform((text) => new Date(text))]);
  const message = describe(
    "studio.zone.update",
    z.object({ end_at: moment.nullable().optional(), start_at: moment, zoneId: z.string() }),
    { start_at: 1_767_225_600, zoneId: "zone-1" },
  );

  expect(message).toContain("end_at (string | null, optional)");
  expect(message).toContain("start_at (string, required)");
  expect(message).not.toContain("any");
});

test("a member no JSON value satisfies is listed as one, and never as taking anything", () => {
  const message = describe("host.schedule.set", z.object({ at: z.date(), note: z.string() }), {
    at: "2026-03-07T08:00:00Z",
    note: 3,
  });

  expect(message).toContain("at (no value a JSON call can carry, required)");
  expect(message).toContain("note (string, required)");
});

test("a member no JSON value satisfies is listed as one under the description it states", () => {
  // Describing a member is how a tool documents an input for a model, and the rendering holds
  // the description beside what the member takes.
  const message = describe(
    "host.schedule.set",
    z.object({ at: z.date().describe("when the ride starts") }),
    { at: "2026-01-01" },
  );

  expect(message).toContain("at (no value a JSON call can carry, required)");
  expect(message).not.toContain("at (any");
});

test("a described Date beside its text is listed as the text a caller sends", () => {
  const message = describe(
    "host.schedule.set",
    z.object({ at: z.union([z.date().describe("a Date"), z.string()]) }),
    { at: 12 },
  );

  expect(message).toContain("at (string, required)");
  expect(message).not.toContain("at (any");
});

test("a parameter named as a keyword the rendering drops is listed with the others", () => {
  // The listing tells a caller to use exactly the names it gives, so it gives every name the
  // refusal has just called required.
  const message = describe(
    "host.document.set",
    z.object({ $schema: z.string(), additionalProperties: z.boolean(), name: z.string() }),
    {},
  );

  expect(message).toContain("$schema is required and was not supplied");
  expect(message).toContain("$schema (string, required)");
  expect(message).toContain("additionalProperties (boolean, required)");
  expect(message).toContain("name (string, required)");
});

test("a record is listed with what its values take", () => {
  const message = describe(
    "host.counts.set",
    z.object({ counts: z.record(z.string(), z.number()), open: z.record(z.string(), z.unknown()) }),
    {},
  );

  expect(message).toContain("counts (object of number, required)");
  expect(message).toContain("open (object, required)");
});

test("an intersection is listed by what each part takes, and never as any", () => {
  const message = describe(
    "host.note.set",
    z.object({
      both: z.intersection(z.string(), z.number()),
      note: z.string().and(z.string().min(2)),
    }),
    {},
  );

  expect(message).toContain("both (string & number, required)");
  // Two parts that read alike are one thing to write.
  expect(message).toContain("note (string, required)");
  expect(message).not.toContain("(any");
});

test("a member registered under an id is listed as what the id holds", () => {
  // Zod writes such a member once, under `$defs`, and a pointer to it wherever it is read.
  const point = z.object({ lat: z.number(), lng: z.number() }).meta({ id: "Point" });
  const message = describe(
    "host.leg.set",
    z.object({
      from: point,
      kind: z.enum(["walk", "ride"]).meta({ id: "Kind" }),
      to: point.describe("where the leg ends"),
      via: z.array(point),
    }),
    {},
  );

  expect(message).toContain("from (object, required)");
  expect(message).toContain('kind (one of "walk" | "ride", required)');
  expect(message).toContain("to (object, required)");
  expect(message).toContain("via (array of object, required)");
  expect(message).not.toContain("(any");
});

test("an input registered under an id lists the parameters the id holds", () => {
  // The whole input is then a pointer at its root, and the parameters stand under `$defs`.
  const message = describe(
    "host.point.set",
    z.object({ lat: z.number(), lng: z.number() }).meta({ id: "Point" }),
    { lat: "45" },
  );

  expect(message).toContain("Accepted parameters: lat (number, required), lng (number, required).");
  expect(message).not.toContain("It takes no parameters.");
});

test("a member that points at itself is listed once, and the listing ends", () => {
  const tree = z
    .object({
      get children() {
        return z.array(tree);
      },
      name: z.string(),
    })
    .meta({ id: "Tree" });
  const message = describe("host.tree.set", z.object({ root: tree, same: tree.and(tree) }), {});

  expect(message).toContain("root (object, required)");
  expect(message).toContain("same (object, required)");

  // An input that holds itself points at its own root, and a union that holds itself is listed
  // one turn deep.
  const nested: z.ZodTypeAny = z
    .lazy(() => z.union([z.string(), z.array(nested)]))
    .meta({ id: "Nested" });

  expect(describe("host.tree.set", tree, {})).toContain("children (array of object, required)");
  expect(describe("host.nested.set", z.object({ value: nested }), {})).toContain(
    "value (string | array of any, required)",
  );
});

test("an input that is an intersection Zod does not fold lists every part's parameters", () => {
  const message = describe(
    "host.document.set",
    z
      .object({ name: z.string(), note: z.string().optional() })
      .and(z.record(z.string(), z.unknown())),
    {},
  );

  expect(message).toContain(
    "Accepted parameters: name (string, required), note (string, optional).",
  );
  expect(message).not.toContain("It takes no parameters.");
});

test("the closing advice is one sentence a model can follow", () => {
  const message = describe("test.act", z.object({ value: z.number() }), { value: "1" });

  expect(
    message.endsWith(
      'Use exactly these names, and send values as their stated types: a number is 12000, not "12000".',
    ),
  ).toBe(true);
  expect(message).not.toContain("\u2014");
});

test("a long parameter list is capped and says how much it dropped", () => {
  const shape: Record<string, z.ZodTypeAny> = { required: z.string() };
  for (let index = 0; index < 12; index += 1) {
    shape[`field${index}`] = z.string().optional();
  }

  const message = describe("studio.big", z.object(shape), {});

  expect(message).toContain("and 5 more");
});
