import { describe, expect, it, test } from "vite-plus/test";
import { z } from "zod";

import { holds, type Same } from "../../../test/typeProbes.js";
import { toolNoDataSchema } from "./shared.js";
import { studioToolContracts } from "./studioTools.js";

/**
 * Every verb states what it answers.
 *
 * A contract states `output` beside `input`: the Zod schema of the `data` its tool answers. The
 * member is optional on the contract's type, because a tool of a host's own may state none and
 * still types its data, as `unknown`. That is also how the member goes missing here: a studio
 * contract added with no `output` compiles, dispatches and passes every suite, and its readers
 * go back to narrowing an `unknown` by hand, which is the defect an output exists to end.
 *
 * So the rule has no list of exceptions: a studio contract that states no `output` fails, by
 * name. A verb that answers no data states `toolNoDataSchema`, which is the opposite of saying
 * nothing.
 */

/** The members of a contract the rule reads: the `output` it may state, beside its `input`. */
type ContractTable = Readonly<
  Record<string, { readonly input: unknown; readonly output?: unknown }>
>;

/**
 * unstatedOutputs returns the name of every contract in a table that states no `output`. The
 * table holds the rule where the list is empty.
 *
 * Pure, and stated over any table, so its own cases run against a table written for them.
 */
const unstatedOutputs = (contracts: ContractTable): string[] =>
  Object.entries(contracts)
    .filter(([, contract]) => contract.output === undefined)
    .map(([name]) => name);

/**
 * TransformingOutputs is every name of a contract table whose `output` parses to another type
 * than it takes: a default, a coercion, a `transform`.
 *
 * The bus parses no answer, so a reader reads what the handler returned. A schema whose parsed
 * type differs from its input type describes a value no reader receives, and the handler it
 * types would have to return the parsed form the schema never produces for it.
 *
 * It compares types, so a change that keeps the type (a `trim`, a `toLowerCase`) is outside what
 * it sees.
 */
type TransformingOutputs<TContracts> = {
  [K in keyof TContracts]: TContracts[K] extends {
    readonly output: infer TOutput extends z.ZodTypeAny;
  }
    ? Same<z.input<TOutput>, z.output<TOutput>> extends true
      ? never
      : K
    : never;
}[keyof TContracts];

/**
 * A table written for the cases below: outputs that parse to what they take, and ones that do
 * not.
 */
const localContracts = {
  "local.close": { input: z.object({}), output: toolNoDataSchema },
  "local.coerces": { input: z.object({}), output: z.object({ count: z.coerce.number() }) },
  "local.defaults": { input: z.object({}), output: z.object({ title: z.string().default("") }) },
  "local.open": {
    input: z.object({}),
    output: z.object({ note: z.string().optional(), opened: z.boolean() }).nullable(),
  },
  "local.refines": { input: z.object({}), output: z.string().refine((value) => value !== "") },
  "local.silent": { input: z.object({}) },
  "local.transforms": {
    input: z.object({}),
    output: z.string().transform((value) => value.length),
  },
} as const;

describe("unstatedOutputs", () => {
  it("names a contract that states no output", () => {
    expect(unstatedOutputs(localContracts)).toEqual(["local.silent"]);
  });

  it("counts `toolNoDataSchema` as an output stated", () => {
    // A verb that answers no data has said so, which is the opposite of saying nothing.
    expect(unstatedOutputs({ "local.close": localContracts["local.close"] })).toEqual([]);
  });

  it("counts an output that may be null or absent as an output stated", () => {
    expect(unstatedOutputs({ "local.open": localContracts["local.open"] })).toEqual([]);
  });
});

test("every studio contract states an output", () => {
  const checked = Object.keys(studioToolContracts).length;

  // The positive control: a table that read as empty would hold the rule with nothing in it.
  expect(checked).toBeGreaterThan(30);

  expect(
    unstatedOutputs(studioToolContracts),
    "these contracts state no `output`. State the Zod schema of the tool's `data` beside its " +
      "`input` (`toolNoDataSchema` for a verb that answers none)",
  ).toEqual([]);

  // Printed on every run, green or red, as every gate prints its count. No contract is exempt.
  console.log(`tool-outputs: ${checked} checked, 0 exempt`);
});

test("every output a studio contract states is a Zod schema", () => {
  // A contract table has no annotation, so `output: { opened: z.boolean() }` compiles. The types
  // read it as no output at all, and the testing bus has nothing to parse with.
  const contracts: ContractTable = studioToolContracts;
  const malformed = Object.entries(contracts)
    .filter(([, contract]) => !(contract.output instanceof z.ZodType))
    .map(([name]) => name);

  expect(malformed).toEqual([]);

  // The control for the reader: a schema is one, and a bare shape is not.
  expect(toolNoDataSchema instanceof z.ZodType).toBe(true);
  expect({ opened: z.boolean() } instanceof z.ZodType).toBe(false);
});

test("no studio contract states an output that changes what it parses", () => {
  // A probe that names its offender. With no transforming output the union is empty and the
  // record has no member to miss, and with one the literal below is missing that tool's name.
  const transforming: Record<TransformingOutputs<typeof studioToolContracts>, never> = {};

  expect(Object.keys(transforming)).toEqual([]);

  // The control: the probe sees a default, a coercion and a transform, and passes a schema that
  // parses to what it takes, a refinement and a verb with no output among them.
  expect(
    holds<
      Same<
        TransformingOutputs<typeof localContracts>,
        "local.coerces" | "local.defaults" | "local.transforms"
      >
    >(true),
  ).toBe(true);
});
