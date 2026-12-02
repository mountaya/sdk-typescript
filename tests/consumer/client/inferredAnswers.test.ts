/**
 * An answer nobody annotated, in a module that emits declarations.
 *
 * `export const findPlaces = (client: Mountaya, query: string) => client.data.geocode({ query })`
 * is what a library over the client writes, and its declaration file has to name the answer.
 * The compiler names a type of another package only through a name one of that package's entry
 * points publishes directly, and a member of a namespace re-export (`DataSchema.GeocodeResult`)
 * is no such name. So every bound method is handed on here with no return type and compiled
 * under `declaration: true`, against the packages' source, for both entry points that hold the
 * class, and every method the admin unit binds to that class, through `new MountayaAdmin(client)`.
 * The `node` leg of `scripts/check/consumer-install.mjs` compiles the same module against the
 * declarations a tarball ships, where the build has laid the types out in other files.
 */

import path from "node:path";

import ts from "@typescript/typescript6";
import { expect, test } from "vite-plus/test";

import { Mountaya } from "@mountaya/client";
import { MountayaAdmin } from "@mountaya/client/admin";
import { Mountaya as BrowserMountaya } from "@mountaya/client/browser";

import { boundMethodPaths, inferredAnswersModule } from "./inferredAnswers.js";

const CONSUMER = path.join(import.meta.dirname, "..");
const ROOT = path.join(CONSUMER, "..", "..");

/** The compiler's code for an inferred type no declaration file can name portably. */
const TS_NOT_PORTABLE = 2883;

/** A diagnostic of a compiled module: the compiler's code and its sentence. */
interface ModuleDiagnostic {
  readonly code: number;
  readonly message: string;
}

/**
 * The options these suites compile with, read from their tsconfig, and `declaration` on: the one
 * option that makes the compiler name what an export infers.
 */
const declarationOptions = (): ts.CompilerOptions => {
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

  return { ...config.options, declaration: true, noEmit: true, rootDir: ROOT };
};

/**
 * declarationVerdict compiles modules that exist only in memory, beside this suite, and answers
 * what the compiler raised in each, a declaration it could not write included.
 */
const declarationVerdict = (
  modules: Readonly<Record<string, string>>,
): Readonly<Record<string, readonly ModuleDiagnostic[]>> => {
  const options = declarationOptions();
  const directory = path.join(CONSUMER, "client", "libraries");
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
  const verdict: Record<string, ModuleDiagnostic[]> = {};
  for (const [file] of virtual) {
    const source = program.getSourceFile(file);
    if (source === undefined) {
      throw new Error(`${file} is not in the program.`);
    }

    verdict[path.basename(file)] = [
      ...program.getSyntacticDiagnostics(source),
      ...program.getSemanticDiagnostics(source),
      ...program.getDeclarationDiagnostics(source),
    ].map((diagnostic) => ({
      code: diagnostic.code,
      message: ts.flattenDiagnosticMessageText(diagnostic.messageText, " "),
    }));
  }

  return verdict;
};

/** The key both clients are built with: a constructor reads its prefix and sends nothing. */
const credential = { publishableKey: "pk_inferred_answers" };

test("the walk takes every namespace a client holds, in the order of their names, and leaves its transport", () => {
  // A namespace is read off the client and never off a list, so one the client gains is handed
  // on the day it is bound: `later` stands for it here.
  const bound = (): undefined => undefined;
  const paths = boundMethodPaths({
    studio: { itineraries: { getItinerary: bound } },
    transport: { request: bound, streamSeam: { url: bound } },
    later: { read: bound },
    language: "fr",
  });

  expect(paths).toEqual([
    ["later", "read"],
    ["studio", "itineraries", "getItinerary"],
  ]);
});

test("the module hands an admin unit's method on through MountayaAdmin, and refuses one with no unit to import", () => {
  const bound = (): undefined => undefined;
  const text = inferredAnswersModule(
    "@mountaya/client",
    [
      ["studio", "itineraries", "getItinerary"],
      ["admin", "sessions", "postSession"],
    ],
    "@mountaya/client/admin",
  );

  expect(text).toContain('import { MountayaAdmin } from "@mountaya/client/admin";');
  expect(text).toContain(
    'export const admin_sessions_postSession = (client: Mountaya, args: Parameters<MountayaAdmin["sessions"]["postSession"]>[0]) =>\n  new MountayaAdmin(client).sessions.postSession(args);',
  );
  expect(text).toContain("  client.studio.itineraries.getItinerary(args);");
  expect(boundMethodPaths({ admin: { sessions: { postSession: bound } } })).toEqual([
    ["admin", "sessions", "postSession"],
  ]);
  expect(() => inferredAnswersModule("@mountaya/client", [["admin", "keys", "read"]])).toThrow(
    "A method of the admin unit is handed on with no admin entry point to import.",
  );
});

test("the walk refuses a client that would hand on nothing", () => {
  expect(() => boundMethodPaths({ transport: { request: () => undefined } })).toThrow(
    "The client holds no namespace.",
  );
  expect(() => boundMethodPaths({ data: { geocode: () => undefined }, studio: {} })).toThrow(
    "The client binds no method under studio.",
  );
});

test("every bound method's answer is named by a declaration file, with no annotation", () => {
  const client = new Mountaya({ credential });
  const paths = boundMethodPaths(client);
  const browserPaths = boundMethodPaths(new BrowserMountaya({ credential }));
  // The admin unit's methods, under the namespace the module writes through `MountayaAdmin`.
  const adminPaths = boundMethodPaths({ admin: new MountayaAdmin(client) });

  // The walk's control: a client that bound nothing would hand on nothing, and compile. Every
  // member the class holds beside its transport is a namespace the walk reached.
  expect(paths.map((method) => method.join("."))).toContain("data.geocode");
  expect(paths.map((method) => method.join("."))).toContain("studio.itineraries.getItinerary");
  expect([...new Set(paths.map(([namespace]) => namespace))]).toEqual(
    Object.keys(client)
      .filter((member) => member !== "transport")
      .sort(),
  );
  expect(browserPaths).toEqual(paths);
  expect(adminPaths.map((method) => method.join("."))).toContain("admin.sessions.postSession");
  expect(paths.filter(([namespace]) => namespace === "admin")).toEqual([]);

  const verdict = declarationVerdict({
    "browser.ts": inferredAnswersModule(
      "@mountaya/client/browser",
      [...browserPaths, ...adminPaths],
      "@mountaya/client/admin",
    ),
    "root.ts": inferredAnswersModule(
      "@mountaya/client",
      [...paths, ...adminPaths],
      "@mountaya/client/admin",
    ),
  });

  expect(
    verdict["root.ts"]?.map(({ message }) => message),
    "an answer of @mountaya/client or of its admin unit is published under no name of its own: " +
      "export its type by name from the entry point of its unit",
  ).toEqual([]);
  expect(
    verdict["browser.ts"]?.map(({ message }) => message),
    "an answer of @mountaya/client/browser is published under no name of its own: export its " +
      "type by name from the browser entry",
  ).toEqual([]);
});

test("the answer of a read narrowed by a selection is named too", () => {
  const verdict = declarationVerdict({
    "selected.ts": [
      'import type { Mountaya } from "@mountaya/client";',
      "",
      "export const placeNames = (client: Mountaya, query: string) =>",
      "  client.data.geocode({ query }, { select: { places: { name: true } } });",
      "",
    ].join("\n"),
  });

  expect(verdict["selected.ts"]).toEqual([]);
});

test("a type the entry points publish under no name of its own is refused, by name", () => {
  // The program's control: were `declaration` off, or the modules outside the program, every
  // case above would pass over a client that names nothing. A place is a member of an answer,
  // published as `DataSchema.Place` alone, so an export that infers one has no name to write.
  const verdict = declarationVerdict({
    "member.ts": [
      'import type { Mountaya } from "@mountaya/client";',
      "",
      "export const firstPlace = async (client: Mountaya, query: string) =>",
      "  (await client.data.geocode({ query })).places[0];",
      "",
    ].join("\n"),
  });

  expect(verdict["member.ts"]?.map(({ code }) => code)).toEqual([TS_NOT_PORTABLE]);
  expect(verdict["member.ts"]?.[0]?.message).toContain("'Place'");
});
