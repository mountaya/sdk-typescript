/**
 * A verb's typed answer, read the way a host reads it.
 *
 * A tool states `output` beside `input`, the Zod schema of the `data` it answers, and a dispatch
 * by name answers the `ToolResult` of the data that schema infers. The package's own suites hold
 * that against maps and buses they declare. What is a consumer's to hold is what crosses the
 * package's boundary:
 *
 * - A tool of the host's own, typed by the output it states and read through a bus that names
 *   its maps.
 * - The registries a host merges. A merge is global to a program, and the suites beside this
 *   one merge neither, so each merge below is a program of its own: a host's modules that exist
 *   only in memory, compiled against the packages' source under the options these suites
 *   compile with.
 * - The testing bus, which holds a host's tool to its output where the bus a studio runs parses
 *   no answer.
 * - A stand-in of studio-react's dispatch written by hand, which a host's suite hands a surface
 *   in place of the hook's function.
 *
 * What compiles is asserted by conditional-type probes and by the diagnostics of those programs,
 * never by a suppression: a probe names the claim that is false.
 */

import path from "node:path";

import ts from "@typescript/typescript6";
import { expect, test } from "vite-plus/test";
import { z } from "zod";

import {
  type StudioToolContext,
  type StudioToolName,
  type StudioToolOutputs,
  type Tool,
  ToolBus,
  type ToolBusContext,
  type ToolCapability,
  type ToolFailure,
  type ToolResult,
  type ToolResultOf,
  toolNoDataSchema,
} from "@mountaya/studio";
import type { StudioDispatchFn } from "@mountaya/studio-react/headless";
import { emptyStudioToolBus, fakeStudioToolContext } from "@mountaya/studio/testing";

/** Requires `true`, so a probe that stopped holding fails to compile. */
const held = <T extends true>(_probe: T): void => {};

/** Requires `false`: the probe of a claim that must not hold. */
const refuted = <T extends false>(_probe: T): void => {};

/** Whether two types are assignable to each other, each taken whole. */
type Same<TLeft, TRight> = [TLeft] extends [TRight]
  ? [TRight] extends [TLeft]
    ? true
    : false
  : false;

/** The data of an answer's `ok` arm. */
type DataOf<TResult> = Extract<TResult, { data?: unknown; ok: true }>["data"];

/**
 * The function `useStudioDispatch` hands a surface, declared and never built: a probe reads what
 * it answers for one verb by naming the type argument a call would infer.
 */
declare const studioDispatch: StudioDispatchFn;

/** The distance the host's measuring tool answers, in metres. */
const MEASURED_METERS = 1200;

const measureInput = z.object({ routeId: z.string() });
const measureOutput = z.object({ meters: z.number(), note: z.string().optional() });
const clearInput = z.object({});

/** What the host's verbs take, each read off its schema. */
interface AcmeInputs {
  "acme.route.clear": z.input<typeof clearInput>;
  "acme.route.measure": z.input<typeof measureInput>;
  "acme.route.touch": z.input<typeof measureInput>;
}

/** What they answer. `acme.route.touch` states no output and is left out, as an unstated verb is. */
interface AcmeOutputs {
  "acme.route.clear": z.infer<typeof toolNoDataSchema>;
  "acme.route.measure": z.infer<typeof measureOutput>;
}

/** MeasureTool is the host's tool, typed by the output it states. */
type MeasureTool = Tool<
  ToolBusContext,
  typeof measureInput,
  "acme.route.measure",
  ToolCapability,
  typeof measureOutput
>;

/** A tool that answers an object. */
const measure: MeasureTool = {
  capability: "editor",
  description: "Measures a route of the host's own.",
  handler: () => ({ data: { meters: MEASURED_METERS }, ok: true, summary: "measured" }),
  input: measureInput,
  name: "acme.route.measure",
  output: measureOutput,
};

/** A tool that answers no data, and says so with the schema the studio's own verbs state. */
const clear: Tool<
  ToolBusContext,
  typeof clearInput,
  "acme.route.clear",
  ToolCapability,
  typeof toolNoDataSchema
> = {
  capability: "editor",
  description: "Clears the host's measurements.",
  handler: () => ({ ok: true, summary: "cleared" }),
  input: clearInput,
  name: "acme.route.clear",
  output: toolNoDataSchema,
};

/** A tool that states no output: its data is whatever its handler answers, read as `unknown`. */
const touch: Tool<ToolBusContext, typeof measureInput, "acme.route.touch"> = {
  capability: "editor",
  description: "Marks a route as read.",
  handler: () => ({ data: "anything", ok: true, summary: "touched" }),
  input: measureInput,
  name: "acme.route.touch",
};

/** A context that holds the one capability the host's tools ask for. */
const acmeContext = (): ToolBusContext => ({ capabilities: new Set<ToolCapability>(["editor"]) });

/** A bus that names the host's maps, loaded with its tools. */
const acmeBus = () => {
  const bus = new ToolBus<ToolBusContext, AcmeInputs, AcmeOutputs>();
  bus.register(measure);
  bus.register(clear);
  bus.register(touch);

  return bus;
};

test("a host's own tool is typed by the output it states, and a dispatch by name answers its data", async () => {
  const bus = acmeBus();
  const context = acmeContext();

  const measured = await bus.dispatch(context, "acme.route.measure", { routeId: "r-1" });

  // A member of the data, read after `ok` and after nothing else.
  expect(measured.ok && measured.data.meters).toBe(MEASURED_METERS);
  held<Same<DataOf<typeof measured>, { meters: number; note?: string | undefined }>>(true);
  // A member the schema does not hold is no member of the answer.
  refuted<"feet" extends keyof DataOf<typeof measured> ? true : false>(false);

  // A verb that states `toolNoDataSchema` reads `undefined`, and its answer carries no member.
  const cleared = await bus.dispatch(context, "acme.route.clear", {});
  expect(cleared).toEqual({ ok: true, summary: "cleared" });
  held<Same<DataOf<typeof cleared>, undefined>>(true);

  // A verb that states no output reads `unknown`: there is data, and nothing says what it is.
  const touched = await bus.dispatch(context, "acme.route.touch", { routeId: "r-1" });
  expect(touched.ok && touched.data).toBe("anything");
  held<Same<DataOf<typeof touched>, unknown>>(true);
  refuted<Same<DataOf<typeof touched>, undefined>>(false);

  // And so does a name built at run time, whatever the verb behind it states.
  const loose = await bus.dispatchUnsafe(context, "acme.route.measure", { routeId: "r-1" });
  expect(loose).toEqual(measured);
  held<Same<DataOf<typeof loose>, unknown>>(true);
});

test("a handler whose data leaves the output its tool states does not compile", () => {
  type Handler = MeasureTool["handler"];
  type Answering<TData> = (
    context: ToolBusContext,
    input: z.infer<typeof measureInput>,
  ) => ToolResult<TData>;

  // The controls first: the data the schema infers is a handler of this tool, and so is a
  // refusal, which carries no data and fits every verb.
  held<Answering<{ meters: number }> extends Handler ? true : false>(true);
  held<(() => ToolFailure) extends Handler ? true : false>(true);

  // Other data is none, and neither is an answer that leaves the data out or does not say.
  refuted<Answering<{ feet: number }> extends Handler ? true : false>(false);
  refuted<Answering<undefined> extends Handler ? true : false>(false);
  refuted<Answering<unknown> extends Handler ? true : false>(false);
});

test("a wrapper generic in the verb hands its caller what the bus answered", async () => {
  const bus = acmeBus();
  const context = acmeContext();

  // The shape of a hook or a service of the host's own: the verb is still to be named where the
  // wrapper forwards it, so its return is written with `ToolResultOf`.
  const dispatch = <TName extends keyof AcmeInputs & string>(
    name: TName,
    input: AcmeInputs[TName],
  ): Promise<ToolResultOf<AcmeOutputs, TName>> => bus.dispatch(context, name, input);

  const measured = await dispatch("acme.route.measure", { routeId: "r-1" });

  expect(measured.ok && measured.data.meters).toBe(MEASURED_METERS);
  held<Same<DataOf<typeof measured>, { meters: number; note?: string | undefined }>>(true);
  held<Same<DataOf<Awaited<ReturnType<typeof dispatch<"acme.route.clear">>>>, undefined>>(true);
});

test("studio-react's dispatch answers, verb for verb, what a bus that names the studio's outputs answers", () => {
  type HookAnswers = {
    [TName in StudioToolName]: Awaited<ReturnType<typeof studioDispatch<TName>>>;
  };
  type BusAnswers = { [TName in StudioToolName]: ToolResultOf<StudioToolOutputs, TName> };
  type PlainAnswers = { [TName in StudioToolName]: ToolResult };

  // The control first. The studio's verbs state their data, so the answers of a typed bus are
  // not the plain result's, and the line under it cannot hold for a dispatch that answers one.
  refuted<Same<BusAnswers, PlainAnswers>>(false);

  held<Same<HookAnswers, BusAnswers>>(true);
});

test("the testing bus rejects an answer outside the output its tool states, and the bus a studio runs parses none", async () => {
  // A bare `Tool<Ctx>` answers `data` as `unknown` whatever it states, so this one compiles
  // while its handler answers a word where its schema asks for a number: the one disagreement
  // between a handler and its contract that no compiler sees.
  const lying: Tool<StudioToolContext> = {
    capability: "editor",
    description: "Measures a route of the host's own.",
    handler: () => ({ data: { meters: "far" }, ok: true, summary: "measured" }),
    input: measureInput,
    name: "acme.route.measure",
    output: measureOutput,
  };
  const context = fakeStudioToolContext();

  const checked = emptyStudioToolBus();
  checked.register(lying);

  // A rejection that names the tool and the member, where every other outcome resolves.
  await expect(
    checked.dispatchUnsafe(context, "acme.route.measure", { routeId: "r-1" }),
  ).rejects.toThrow(/^acme\.route\.measure answered data outside its output schema: meters: /);

  // The control: the same tool on the bus a studio runs answers what its handler returned.
  const shipped = new ToolBus<StudioToolContext>();
  shipped.register(lying);

  await expect(
    shipped.dispatchUnsafe(context, "acme.route.measure", { routeId: "r-1" }),
  ).resolves.toEqual({ data: { meters: "far" }, ok: true, summary: "measured" });
});

test("a host that merges neither registry dispatches by a name built at run time and reads unknown", async () => {
  // This program is that host: no module under these suites merges a registry, which is what
  // the probes hold. A merge added beside this suite fails them by changing what a bus that
  // names no maps takes.
  const bus = new ToolBus<StudioToolContext>();

  // The typed dispatch takes no name at all, so `dispatchUnsafe` is the entry point.
  held<Same<Parameters<typeof bus.dispatch>[1], never>>(true);
  held<Same<DataOf<Awaited<ReturnType<typeof bus.dispatchUnsafe>>>, unknown>>(true);

  const refused = await bus.dispatchUnsafe(fakeStudioToolContext(), "studio.itinerary.rename", {});

  expect(refused.ok === false && refused.code).toBe("unknown-tool");
});

/** The repository's root, where an in-memory host resolves the packages from. */
const ROOT = path.join(import.meta.dirname, "..", "..", "..");

/** The directory the consumer suites compile from, and the one whose options a host takes. */
const CONSUMER = path.join(ROOT, "tests", "consumer");

/**
 * How long a host program may take to build and answer, in milliseconds.
 *
 * It parses the packages' source and asks the checker about a few small modules, which is a
 * second or so alone and several beside the other suites of a full run.
 */
const HOST_PROGRAM_TIMEOUT_MS = 60_000;

/** The compiler's code for a member a type does not hold. */
const TS_NO_SUCH_PROPERTY = 2339;

/** The compiler's code for a member read off a value of type `unknown`. */
const TS_OF_TYPE_UNKNOWN = 18046;

/** What a host's own verb takes and answers, written in the module that merges them. */
const ACME_MAPS = `
export interface AcmeInputs {
  "acme.route.measure": { routeId: string };
}

export interface AcmeOutputs {
  "acme.route.measure": { meters: number };
}
`;

/** The bus every host module below builds: the context is the only type argument it names. */
const DEFAULT_BUS = `
import { type StudioToolContext, ToolBus } from "@mountaya/studio";

const bus = new ToolBus<StudioToolContext>();
declare const context: StudioToolContext;
`;

/** A host that merges both registries, with a line of its own in each. */
const BOTH_LINES = `
import type { StudioToolInputs, StudioToolOutputs } from "@mountaya/studio";
${ACME_MAPS}
declare module "@mountaya/studio" {
  interface ToolDispatchRegistry extends StudioToolInputs, AcmeInputs {}
  interface ToolOutputRegistry extends StudioToolOutputs, AcmeOutputs {}
}
`;

/** A host that merges what its verbs take and nothing of what they answer. */
const INPUTS_ALONE = `
import type { StudioToolInputs } from "@mountaya/studio";
${ACME_MAPS}
declare module "@mountaya/studio" {
  interface ToolDispatchRegistry extends StudioToolInputs, AcmeInputs {}
}
`;

/** A read of the host's own verb with no narrowing past `ok`, on the bus and on its slice. */
const TYPED_READS = `
import type { StudioToolOutputs, ToolResult } from "@mountaya/studio";
${DEFAULT_BUS}
export const meters = async (): Promise<number> => {
  const measured = await bus.dispatch(context, "acme.route.measure", { routeId: "r-1" });

  return measured.ok ? measured.data.meters : 0;
};

export const metersThroughTheSlice = async (): Promise<number> => {
  const measured = await bus.dispatcher.dispatch(context, "acme.route.measure", { routeId: "r-1" });

  return measured.ok ? measured.data.meters : 0;
};

// A studio verb is taken by its name with its own input, and answers the data its contract states.
export const renamed = (): Promise<ToolResult<StudioToolOutputs["studio.itinerary.rename"]>> =>
  bus.dispatch(context, "studio.itinerary.rename", { itineraryId: "i-1", name: "Tour" });
`;

/** A read of a member the verb's data does not hold. */
const WRONG_MEMBER = `
${DEFAULT_BUS}
export const feet = async (): Promise<number> => {
  const measured = await bus.dispatch(context, "acme.route.measure", { routeId: "r-1" });

  return measured.ok ? measured.data.feet : 0;
};
`;

/** Dispatches whose names and payloads are checked, and whose data compiles only as `unknown`. */
const UNKNOWN_READS = `
${DEFAULT_BUS}
export const measured = () => bus.dispatch(context, "acme.route.measure", { routeId: "r-1" });

export const renamed = () =>
  bus.dispatch(context, "studio.itinerary.rename", { itineraryId: "i-1", name: "Tour" });

type DataOf<TResult> = Extract<TResult, { data?: unknown; ok: true }>["data"];

export const measuredReads: unknown extends DataOf<Awaited<ReturnType<typeof measured>>>
  ? true
  : false = true;
export const renamedReads: unknown extends DataOf<Awaited<ReturnType<typeof renamed>>>
  ? true
  : false = true;
`;

/** A read of a member where nothing states the data. */
const UNSTATED_MEMBER = `
${DEFAULT_BUS}
export const meters = async (): Promise<number> => {
  const measured = await bus.dispatch(context, "acme.route.measure", { routeId: "r-1" });

  return measured.ok ? measured.data.meters : 0;
};
`;

/** What the compiler raised in one module of a host: the diagnostic's code and its sentence. */
interface HostDiagnostic {
  readonly code: number;
  readonly message: string;
}

/** What a host program answers: its diagnostics by module, and the modules it read from a build. */
interface HostVerdict {
  readonly built: readonly string[];
  readonly diagnostics: Readonly<Record<string, readonly HostDiagnostic[]>>;
}

/** The options the consumer suites compile with, read from their tsconfig and never restated. */
const consumerOptions = (): ts.CompilerOptions => {
  const config = ts.getParsedCommandLineOfConfigFile(
    path.join(CONSUMER, "tsconfig.json"),
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
        throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));
      },
    },
  );
  if (config === undefined) {
    throw new Error("tests/consumer/tsconfig.json did not parse.");
  }

  return { ...config.options, noEmit: true, rootDir: ROOT };
};

/**
 * hostVerdict compiles a host's modules as a program of their own and answers what the compiler
 * raised in each.
 *
 * The modules exist only in memory, under a directory of these suites that is on no disk, so a
 * `@mountaya/*` specifier in one resolves as it does for the suite itself: through the workspace
 * link and the `@mountaya/source` condition, into `src/`. Nothing a host merges reaches the
 * program `npm run typecheck:consumer` checks, which is the reason they are no files.
 *
 * The modules are checked in the order they are given, which one case below depends on.
 *
 * @param modules Each module's source text, by file name.
 * @returns The diagnostics of each module, and every module the program read from a `dist/`.
 */
const hostVerdict = (modules: Readonly<Record<string, string>>): HostVerdict => {
  const options = consumerOptions();
  const directory = path.join(CONSUMER, "studio", "hosts");
  const virtual = new Map(
    Object.entries(modules).map(([name, text]) => [path.join(directory, name), text]),
  );
  const host = ts.createCompilerHost(options);
  const original = {
    fileExists: host.fileExists.bind(host),
    getSourceFile: host.getSourceFile.bind(host),
    readFile: host.readFile.bind(host),
  };
  host.fileExists = (file) => virtual.has(file) || original.fileExists(file);
  host.readFile = (file) => virtual.get(file) ?? original.readFile(file);
  host.getSourceFile = (file, languageVersion, ...rest) => {
    const text = virtual.get(file);

    return text === undefined
      ? original.getSourceFile(file, languageVersion, ...rest)
      : ts.createSourceFile(file, text, languageVersion, true);
  };

  const program = ts.createProgram({ host, options, rootNames: [...virtual.keys()] });
  const diagnostics: Record<string, HostDiagnostic[]> = {};
  for (const [file] of virtual) {
    const source = program.getSourceFile(file);
    if (source === undefined) {
      throw new Error(`${file} is not in the host program.`);
    }
    diagnostics[path.basename(file)] = [
      ...program.getSyntacticDiagnostics(source),
      ...program.getSemanticDiagnostics(source),
    ].map((diagnostic) => ({
      code: diagnostic.code,
      message: ts.flattenDiagnosticMessageText(diagnostic.messageText, " "),
    }));
  }

  return {
    built: program
      .getSourceFiles()
      .map((source) => path.relative(ROOT, source.fileName).split(path.sep).join("/"))
      .filter((file) => /^packages\/[^/]+\/dist\//.test(file)),
    diagnostics,
  };
};

test(
  "a host that merges both registries reads a verb's data with no narrowing, on a bus that names no maps",
  () => {
    const verdict = hostVerdict({
      "reads.ts": TYPED_READS,
      "registries.ts": BOTH_LINES,
      "wrong.ts": WRONG_MEMBER,
    });

    // The program's control: a host resolved into a build would be judged by last build's
    // declarations, where the suite beside it reads this tree's source.
    expect(verdict.built, "these modules were read from a build, not from source").toEqual([]);

    expect(verdict.diagnostics["registries.ts"]).toEqual([]);
    expect(verdict.diagnostics["reads.ts"]).toEqual([]);

    // The harness's control, and the other half of the claim: a member the verb's data does not
    // hold is refused by name, so the reads above compile because they are typed and not
    // because nothing is checked.
    expect(verdict.diagnostics["wrong.ts"]?.map(({ code }) => code)).toEqual([TS_NO_SUCH_PROPERTY]);
    expect(verdict.diagnostics["wrong.ts"]?.[0]?.message).toContain("'feet'");
  },
  HOST_PROGRAM_TIMEOUT_MS,
);

test(
  "a host that merges the inputs alone compiles as it is and reads every data as unknown",
  () => {
    const verdict = hostVerdict({
      "reads.ts": UNKNOWN_READS,
      "registries.ts": INPUTS_ALONE,
      "wrong.ts": UNSTATED_MEMBER,
    });

    expect(verdict.built, "these modules were read from a build, not from source").toEqual([]);

    // The names and the payloads are checked as they were, and each data line compiles only
    // where the data is `unknown`.
    expect(verdict.diagnostics["registries.ts"]).toEqual([]);
    expect(verdict.diagnostics["reads.ts"]).toEqual([]);

    // A member read off it is refused, which is what tells this host its outputs line is missing.
    expect(verdict.diagnostics["wrong.ts"]?.map(({ code }) => code)).toEqual([TS_OF_TYPE_UNKNOWN]);
  },
  HOST_PROGRAM_TIMEOUT_MS,
);

/** The compiler's code for a value that is not assignable to the type it is held to. */
const TS_NOT_ASSIGNABLE = 2322;

/** A stub of the hook around a spy that answers one plain `ok` under every verb. */
const STUBBED_HOOK = `
import type { UseStudioDispatch } from "@mountaya/studio-react/headless";
import { vi } from "vitest";

export const stubbed: UseStudioDispatch = {
  dispatch: vi.fn(async () => ({ ok: true as const, summary: "done" })),
  pending: false,
};
`;

/** A function that answers one plain `ok` under every verb, held to the dispatch's type. */
const PLAIN_OK_DISPATCH = `
import type { StudioDispatchFn } from "@mountaya/studio-react/headless";

export const dispatch: StudioDispatchFn = async () => ({ ok: true, summary: "done" });
`;

/** A dispatch that refuses every verb and a stub of the hook over one, each as it is written. */
const REFUSING_DISPATCH = `
import type { ToolFailure } from "@mountaya/studio";
import type { StudioDispatchFn, UseStudioDispatch } from "@mountaya/studio-react/headless";
import { vi } from "vitest";

declare const refusal: ToolFailure;

export const dispatch: StudioDispatchFn = async () => refusal;

export const stubbed: UseStudioDispatch = {
  dispatch: vi.fn(async () => refusal),
  pending: false,
};
`;

/** A spy typed by the dispatch, resolved with a plain `ok` and with a refusal, as written. */
const TYPED_SPY = `
import type { ToolFailure } from "@mountaya/studio";
import type { StudioDispatchFn, UseStudioDispatch } from "@mountaya/studio-react/headless";
import { vi } from "vitest";

declare const refusal: ToolFailure;

const spy = vi.fn<StudioDispatchFn>();
spy.mockResolvedValueOnce({ ok: true, summary: "done" });
spy.mockResolvedValue(refusal);

export const stubbed: UseStudioDispatch = { dispatch: spy, pending: false };

export const opened = async (): Promise<boolean> => {
  const result = await stubbed.dispatch("studio.itinerary.openForEdit", { itineraryId: "itin-1" });

  return result.ok && result.data.opened;
};
`;

/** The spy that answers one plain `ok`, asserted where it is handed over. */
const ASSERTED_STAND_IN = `
import type { StudioDispatchFn, UseStudioDispatch } from "@mountaya/studio-react/headless";
import { vi } from "vitest";

export const stubbed: UseStudioDispatch = {
  dispatch: vi.fn(async () => ({ ok: true as const, summary: "done" })) as StudioDispatchFn,
  pending: false,
};
`;

/** A dispatch that forwards to the testing bus, which names the studio's maps. */
const FORWARDING_DISPATCH = `
import type { StudioDispatchFn } from "@mountaya/studio-react/headless";
import { fakeStudioToolContext, studioToolBus } from "@mountaya/studio/testing";

const bus = studioToolBus();
const context = fakeStudioToolContext();

export const dispatch: StudioDispatchFn = (name, input, options) =>
  bus.dispatch(options?.context ?? context, name, input);
`;

/** The provider a suite mounts to read real answers through the hook: the testing bus beneath it. */
const MOUNTED_BUS = `
import { StudioProvider } from "@mountaya/studio-react/headless";
import { fakeStudioToolContext, studioToolBus } from "@mountaya/studio/testing";
import type { ReactNode } from "react";

const bus = studioToolBus();
const context = fakeStudioToolContext();

export const Studio = ({ children }: { readonly children: ReactNode }) => (
  <StudioProvider data={{ bus: bus, context: context }}>{children}</StudioProvider>
);
`;

test(
  "a hand-written stand-in of studio-react's dispatch compiles as written where it refuses, forwards to a bus or is typed by the dispatch",
  () => {
    const verdict = hostVerdict({
      "asserted.ts": ASSERTED_STAND_IN,
      "forwarding.ts": FORWARDING_DISPATCH,
      "mounted.tsx": MOUNTED_BUS,
      "refusing.ts": REFUSING_DISPATCH,
      "spy.ts": TYPED_SPY,
    });

    expect(verdict.built, "these modules were read from a build, not from source").toEqual([]);

    // A refusal is the answer of every verb, so a function that only refuses is a dispatch with
    // nothing asserted, and so is a stub of the hook built over one.
    expect(verdict.diagnostics["refusing.ts"]).toEqual([]);

    // A spy typed by the dispatch takes a plain `ok` and a refusal as its answers, and a call
    // through it still reads the verb's own data.
    expect(verdict.diagnostics["spy.ts"]).toEqual([]);

    // A function that hands back what a bus answered is a dispatch as written, and that bus is
    // what a suite mounts where it reads an answer through the hook itself.
    expect(verdict.diagnostics["forwarding.ts"]).toEqual([]);
    expect(verdict.diagnostics["mounted.tsx"]).toEqual([]);

    // The stand-in the case under this one refuses, asserted where it is handed over.
    expect(verdict.diagnostics["asserted.ts"]).toEqual([]);
  },
  HOST_PROGRAM_TIMEOUT_MS,
);

test(
  "a hand-written stand-in that answers one ok under every verb is refused by name, each one of a program",
  () => {
    // This is the diagnostic a host meets, and the README of `@mountaya/studio-react` names it
    // under "Dispatching a verb", as the docblock of `StudioDispatchFn` does. A change to what
    // is asserted here is a change to those sentences.
    const verdict = hostVerdict({ "plain.ts": PLAIN_OK_DISPATCH, "stubbed.ts": STUBBED_HOOK });

    expect(verdict.built, "these modules were read from a build, not from source").toEqual([]);

    // One plain `ok` is no answer of a verb whose contract states data. Both stand-ins are
    // reported, so the first of a program hides none behind it, and each sentence names the
    // answer the stand-in gives and the one a dispatch owes.
    expect(verdict.diagnostics["plain.ts"]?.map(({ code }) => code)).toEqual([TS_NOT_ASSIGNABLE]);
    expect(verdict.diagnostics["stubbed.ts"]?.map(({ code }) => code)).toEqual([TS_NOT_ASSIGNABLE]);
    for (const module of ["plain.ts", "stubbed.ts"]) {
      const sentence = verdict.diagnostics[module]?.[0]?.message;

      expect(sentence, module).toContain("{ ok: true; summary: string; }");
      expect(sentence, module).toContain("ToolResultOf<");
    }
  },
  HOST_PROGRAM_TIMEOUT_MS,
);
