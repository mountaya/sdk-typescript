/**
 * The module the embed wizard hands a developer, compiled as that developer's own.
 *
 * `buildEmbedTableCode` writes a React module as text: the stylesheet, a client on the
 * organization's publishable key, the elements' provider and one of an itinerary's tables. A
 * builder's own suite holds that text to the text it is meant to write, which says nothing of
 * whether the text is a module at all: an import of a name an entry point does not publish, a
 * prop the element does not take or a filter handed the wrong setter each read as correct
 * there, and fail in the application the snippet is pasted into.
 *
 * So every shape the builder writes is type-checked here against the packages it imports from,
 * through the specifiers a consumer writes and under the options a consumer's `.tsx` is
 * compiled with. A module that compiles for every table, language, unit system, column set,
 * filter and credential is one a developer can paste.
 */

import path from "node:path";

import ts from "@typescript/typescript6";
import { expect, test } from "vite-plus/test";

import {
  type BuildEmbedTableCodeInput,
  buildEmbedTableCode,
  EMBED_SEGMENT_TABLE_COLUMNS,
  EMBED_WAYPOINT_TABLE_COLUMNS,
} from "@mountaya/studio";

const CONSUMER = path.join(import.meta.dirname, "..");

/** The compiler builds one program over every module: it reads five packages' sources. */
const PROGRAM_TIMEOUT_MS = 120_000;

/** A diagnostic of a compiled module: the compiler's code and its sentence. */
interface ModuleDiagnostic {
  readonly code: number;
  readonly message: string;
}

/**
 * The options a consumer's module is compiled with here, read from this directory's tsconfig:
 * the packages' sources through the `@mountaya/source` condition, and the React transform the
 * packages themselves use.
 *
 * A side-effect import is left unchecked, as a bundler's own types leave it: the module's first
 * line imports a stylesheet, which is a bundler's file to resolve and has no type to check.
 */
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

  return { ...config.options, noEmit: true, noUncheckedSideEffectImports: false };
};

/**
 * verdictOf compiles modules that exist only in memory, beside this suite, and answers what the
 * compiler raised in each.
 */
const verdictOf = (
  modules: Readonly<Record<string, string>>,
): Readonly<Record<string, readonly ModuleDiagnostic[]>> => {
  const options = consumerOptions();
  const directory = path.join(CONSUMER, "studio", "snippets");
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
      : ts.createSourceFile(file, text, languageVersion, true, ts.ScriptKind.TSX);
  };

  const program = ts.createProgram({ host, options, rootNames: [...virtual.keys()] });
  const verdict: Record<string, ModuleDiagnostic[]> = {};
  for (const [file] of virtual) {
    const source = program.getSourceFile(file);
    if (source === undefined) {
      throw new Error(`${file} is not in the program.`);
    }

    verdict[path.basename(file)] = [
      ...program.getSyntacticDiagnostics(source),
      ...program.getSemanticDiagnostics(source),
    ].map((diagnostic) => ({
      code: diagnostic.code,
      message: ts.flattenDiagnosticMessageText(diagnostic.messageText, " "),
    }));
  }

  return verdict;
};

/** The itinerary and the key every snippet here is written for. */
const base = {
  itineraryId: "0b6d1a4e-6d3f-4f7a-9c2e-1f0a5b8c3d21",
  publishableKey: "pk_0123456789abcdef",
} as const;

/**
 * Every shape the builder writes, by the file each is compiled as: each table as it ships, and
 * then with everything it can state, one statement at a time and all at once.
 */
const shapes: Readonly<Record<string, BuildEmbedTableCodeInput>> = {
  "segmentDefault.tsx": {
    ...base,
    columns: ["segment", "profile", "distance", "elevation"],
    element: "segment-table",
    language: "en",
    length: "metric",
  },
  "segmentEveryColumn.tsx": {
    ...base,
    columns: EMBED_SEGMENT_TABLE_COLUMNS,
    element: "segment-table",
    language: "en",
    length: "metric",
  },
  "segmentGerman.tsx": {
    ...base,
    columns: ["segment", "distance", "duration"],
    element: "segment-table",
    language: "de",
    length: "imperial",
  },
  "segmentFrenchImperial.tsx": {
    ...base,
    columns: ["segment", "distance", "duration"],
    element: "segment-table",
    language: "fr",
    length: "imperial",
  },
  "segmentSession.tsx": {
    ...base,
    columns: ["segment", "profile", "distance", "elevation"],
    element: "segment-table",
    language: "en",
    length: "metric",
    requireSessionToken: true,
    sessionEndpoint: "https://example.com/api/session",
  },
  "waypointDefault.tsx": {
    ...base,
    columns: ["waypoint", "profile", "distance", "elevation", "amenities"],
    element: "waypoint-table",
    language: "en",
    length: "metric",
  },
  "waypointEveryColumn.tsx": {
    ...base,
    columns: EMBED_WAYPOINT_TABLE_COLUMNS,
    element: "waypoint-table",
    language: "en",
    length: "metric",
  },
  "waypointJapaneseCutoff.tsx": {
    ...base,
    columns: ["waypoint", "cutoff", "properties"],
    element: "waypoint-table",
    language: "ja",
    length: "metric",
    serviceFilter: true,
  },
  "waypointEverything.tsx": {
    ...base,
    columns: EMBED_WAYPOINT_TABLE_COLUMNS,
    element: "waypoint-table",
    language: "fr",
    length: "imperial",
    requireSessionToken: true,
    serviceFilter: true,
  },
  "waypointFilter.tsx": {
    ...base,
    columns: ["waypoint", "profile", "distance", "elevation", "amenities"],
    element: "waypoint-table",
    language: "en",
    length: "metric",
    serviceFilter: true,
  },
  "waypointFrench.tsx": {
    ...base,
    columns: ["waypoint", "amenities", "cutoff"],
    element: "waypoint-table",
    language: "fr",
    length: "metric",
  },
  "waypointImperial.tsx": {
    ...base,
    columns: ["waypoint", "distance", "altitude"],
    element: "waypoint-table",
    language: "en",
    length: "imperial",
  },
};

test(
  "every module the builder writes compiles as a consumer's own",
  () => {
    const modules = Object.fromEntries(
      Object.entries(shapes).map(([file, input]) => [file, buildEmbedTableCode(input)]),
    );
    const verdict = verdictOf(modules);

    for (const file of Object.keys(shapes)) {
      expect(
        verdict[file]?.map(({ code, message }) => `TS${code}: ${message}`),
        `${file} does not compile:\n${modules[file]}`,
      ).toEqual([]);
    }
  },
  PROGRAM_TIMEOUT_MS,
);

test(
  "the program reads the modules: one that names what no entry point publishes is refused",
  () => {
    // The control. Were the modules outside the program, or the packages unresolved and read
    // as `any`, every shape above would pass over a snippet that imports nothing real.
    const verdict = verdictOf({
      "missingExport.tsx": [
        'import { ItinerarySegmentTabel } from "@mountaya/elements-react/elements";',
        "",
        'export const Table = () => <ItinerarySegmentTabel itineraryId="itinerary" />;',
      ].join("\n"),
      "missingModule.tsx": [
        'import { table } from "./nowhere.js";',
        "",
        "export const rows = table.rows;",
      ].join("\n"),
      "wrongProp.tsx": [
        'import { ItineraryWaypointTable } from "@mountaya/elements-react/elements";',
        "",
        "export const Table = () => (",
        '  <ItineraryWaypointTable columns={["waypoint", "nothing"]} itineraryId="itinerary" />',
        ");",
      ].join("\n"),
    });

    /** TS2305: a module has no exported member of that name, or a near miss of one (TS2724). */
    expect(verdict["missingExport.tsx"]?.map(({ code }) => code)).toEqual(
      expect.arrayContaining([expect.toSatisfy((code: number) => code === 2305 || code === 2724)]),
    );
    /** TS2307: the module itself cannot be found, and is not read as holding anything. */
    expect(verdict["missingModule.tsx"]?.map(({ code }) => code)).toContain(2307);
    /** TS2322: a value is not assignable to the prop it is handed to. */
    expect(verdict["wrongProp.tsx"]?.map(({ code }) => code)).toContain(2322);
  },
  PROGRAM_TIMEOUT_MS,
);
