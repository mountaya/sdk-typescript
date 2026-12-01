import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";

import { beforeAll, describe, expect, it } from "vite-plus/test";

import packageJson from "../package.json" with { type: "json" };
import { moduleAt } from "../test/moduleReader.js";

/**
 * The libraries one control brings, held behind that control's own chunk.
 *
 * A calendar and a file picker each serve one field. `DateTimeInput` is the zone window's and the
 * waypoint's date field, and `FileDropInput` is the import flow's drop target: a studio whose
 * reader never opens a zone form or an import pays for neither library, as long as nothing on the
 * way to an entry point imports one statically. One static import anywhere on that way undoes it,
 * and nothing else fails: the control renders, every suite passes, and the calendar rides the
 * first request of every consumer.
 *
 * So the rule is stated twice, once where it is true and once where it is caused:
 *
 * - **The built artifact.** No published entry's eager graph names a library below. The eager
 *   graph is what a consumer downloads on import: the entry and every file an unbroken chain of
 *   static imports reaches. What sits behind an `import()` is a second request, made when the
 *   control mounts. This is the half that is true of what ships, since the bundler hoists what entries
 *   share into chunks and a chunk's imports are nobody's source line.
 * - **The source.** One module per library imports it as a value, and that module is reached
 *   through `import()` alone. This is the half that names the line to fix.
 *
 * `dayjs` is listed beside `@mantine/dates` because the calendar brings it: no module here imports
 * it by name, and an import of it by name is the same cost arriving by a second road.
 *
 * `barrelParity.test.ts` keeps the root's eager graph off the libraries that left for an entry
 * of their own or sit behind a surface the studio mounts lazily. This file holds the ones a
 * published or always-mounted control stands in front of, which is why each has a wrapper that
 * keeps the control's own type and renders a stand-in while the chunk loads.
 */

const ROOT = join(import.meta.dirname, "..");
const SRC = import.meta.dirname;

/**
 * Each lazy peer: the library, the one module that may import it as a value, the entry whose
 * lazy graph has to reach it, and what else its chunk brings that nothing may import by name.
 */
const LAZY_PEERS = [
  {
    brings: ["dayjs"],
    chunk: "primitives/components/DateTimePickerField.tsx",
    entry: ".",
    library: "@mantine/dates",
  },
  {
    brings: [],
    chunk: "import/components/FileDropzone.tsx",
    entry: "./import",
    library: "@mantine/dropzone",
  },
] as const;

/** Every specifier a lazy peer may arrive under: each library and what its chunk brings. */
const HELD_BACK: readonly string[] = LAZY_PEERS.flatMap((peer) => [peer.library, ...peer.brings]);

/** Whether a specifier names a package or one of its subpaths. */
const names = (specifier: string, library: string): boolean =>
  specifier === library || specifier.startsWith(`${library}/`);

/**
 * The specifiers a module imports statically and keeps in its output: `from "x"` and the bare
 * `import "x"`, read through the parser, so a statement a docblock writes is no import.
 *
 * An `import type` and an `export type` are left out, since a build erases each whole. An inline
 * `type` modifier is read as a value import on purpose: under `verbatimModuleSyntax`
 * `import { type A } from "x"` keeps the statement and drops the name, so the module still loads.
 */
const staticSpecifiers = (file: string): string[] =>
  moduleAt(file)
    .statements.filter(({ typeOnly }) => !typeOnly)
    .map(({ specifier }) => specifier);

/** The specifiers a module reaches through `import()`, read through the parser. */
const dynamicSpecifiers = (file: string): readonly string[] => moduleAt(file).dynamicSpecifiers;

interface BuiltGraph {
  /** The bare specifiers the eager files name. */
  readonly eager: ReadonlySet<string>;
  /** The files an unbroken chain of static imports reaches from the entry. */
  readonly eagerFiles: ReadonlySet<string>;
  /** The bare specifiers named by a file that is reached behind an `import()` alone. */
  readonly lazy: ReadonlySet<string>;
}

/**
 * builtGraph walks one built entry through relative specifiers, keeping apart what it reaches
 * statically and what it reaches behind an `import()`.
 *
 * A file both halves reach is eager: the consumer has it on import, so what it names is paid for
 * whether or not a lazy chunk also reads it.
 */
const builtGraph = (entry: string): BuiltGraph => {
  const eagerFiles = new Set<string>();
  const lazyFiles = new Set<string>();
  const eager = new Set<string>();
  const lazy = new Set<string>();
  const deferred: string[] = [];

  const follow = (file: string, files: Set<string>, bare: Set<string>): void => {
    if (files.has(file) || eagerFiles.has(file) || !existsSync(file)) {
      return;
    }
    files.add(file);

    for (const specifier of staticSpecifiers(file)) {
      if (specifier.startsWith(".")) {
        follow(join(dirname(file), specifier), files, bare);
      } else {
        bare.add(specifier);
      }
    }
    for (const specifier of dynamicSpecifiers(file)) {
      if (specifier.startsWith(".")) {
        deferred.push(join(dirname(file), specifier));
      } else {
        lazy.add(specifier);
      }
    }
  };

  follow(entry, eagerFiles, eager);
  // What a deferred file reaches may defer again, so the list grows while it is read.
  for (let index = 0; index < deferred.length; index += 1) {
    const file = deferred[index];
    if (file !== undefined) {
      follow(file, lazyFiles, lazy);
    }
  }

  return { eager, eagerFiles, lazy };
};

/** The built ESM file behind one `package.json#exports` subpath. */
const builtEntry = (subpath: string): string =>
  join(ROOT, "dist", subpath === "." ? "index.js" : join(subpath.slice(2), "index.js"));

/** Every entry point that ships JavaScript, read off the manifest. */
const ENTRIES = Object.keys(packageJson.exports).filter(
  (subpath) => subpath !== "./package.json" && !subpath.endsWith(".css"),
);

const everyModule = (directory: string): string[] =>
  readdirSync(directory).flatMap((entry) => {
    const full = join(directory, entry);
    if (statSync(full).isDirectory()) {
      return everyModule(full);
    }

    return /\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry) ? [full] : [];
  });

/** A shipped module's path as the table above writes it: relative to `src/`, with `/`. */
const named = (file: string): string => relative(SRC, file).split(sep).join("/");

describe("@mountaya/studio-react lazy peers", () => {
  describe("the source", () => {
    const modules = everyModule(SRC);

    // Every module is read through the parser here, once, and inside no case: the read of the
    // whole tree is the suite's cost, and on a loaded machine it outlasts the time one case has.
    beforeAll(() => {
      for (const file of modules) {
        moduleAt(file);
      }
    }, 120_000);

    it("reads a non-trivial number of modules, and finds each chunk module", () => {
      // An absence is a fact only when the same scan finds the thing somewhere.
      expect(modules.length).toBeGreaterThan(100);
      for (const peer of LAZY_PEERS) {
        expect(
          modules.map(named),
          `${peer.chunk} is the module that holds ${peer.library}`,
        ).toContain(peer.chunk);
      }
    });

    for (const peer of LAZY_PEERS) {
      it(`imports ${peer.library} as a value in ${peer.chunk} alone`, () => {
        const importers = modules
          .filter((file) =>
            staticSpecifiers(file).some((specifier) =>
              [peer.library, ...peer.brings].some((library) => names(specifier, library)),
            ),
          )
          .map(named);

        expect(importers).toEqual([peer.chunk]);
      });

      it(`reaches ${peer.chunk} through import() alone`, () => {
        const target = peer.chunk.replace(/\.tsx?$/, "");
        const reaches = (file: string, specifier: string): boolean =>
          specifier.startsWith(".") &&
          named(join(dirname(file), specifier)).replace(/\.js$/, "") === target;

        const eagerly = modules
          .filter((file) => staticSpecifiers(file).some((specifier) => reaches(file, specifier)))
          .map(named);
        const lazily = modules
          .filter((file) => dynamicSpecifiers(file).some((specifier) => reaches(file, specifier)))
          .map(named);

        expect(eagerly, `a static import of ${peer.chunk} puts ${peer.library} back`).toEqual([]);
        // The control still mounts it: a chunk nothing imports is a control that renders nothing.
        expect(lazily.length).toBeGreaterThan(0);
      });
    }
  });

  describe("the built artifact", () => {
    /** The graph of each published entry, as the hook below walks it. */
    const walked = new Map<string, BuiltGraph>();

    /** The graph the hook walked for an entry. An entry it walked none for fails its case. */
    const walkedGraph = (subpath: string): BuiltGraph => {
      const graph = walked.get(subpath);
      if (graph === undefined) {
        throw new Error(`No graph was walked for ${subpath}.`);
      }

      return graph;
    };

    beforeAll(() => {
      // The task graph runs `build` before `test`, so this serves a suite run by itself. Conditional,
      // because the build cleans before it writes and an unconditional rebuild empties `dist` under
      // every suite reading it.
      if (!existsSync(join(ROOT, "dist", "index.js"))) {
        execFileSync("npm", ["run", "build"], { cwd: ROOT, stdio: "pipe" });
      }

      // Every built chunk is read through the parser here, once, and inside no case, for the
      // reason the source's hook gives.
      for (const subpath of ENTRIES) {
        walked.set(subpath, builtGraph(builtEntry(subpath)));
      }
    }, 180_000);

    it("reads every entry point the manifest publishes", () => {
      expect(ENTRIES).toContain(".");
      expect(ENTRIES).toContain("./import");
      for (const subpath of ENTRIES) {
        // An entry resolving to nothing satisfies every absence below.
        expect(walkedGraph(subpath).eagerFiles.size, subpath).toBeGreaterThan(0);
        expect(walkedGraph(subpath).eager.size, subpath).toBeGreaterThan(0);
      }
    });

    for (const subpath of ENTRIES) {
      it(`keeps the eager graph of ${subpath} off every lazy peer`, () => {
        const { eager } = walkedGraph(subpath);

        expect(
          [...eager]
            .filter((specifier) => HELD_BACK.some((library) => names(specifier, library)))
            .sort(),
          `${subpath} downloads a library one control needs, on import`,
        ).toEqual([]);
      });
    }

    for (const peer of LAZY_PEERS) {
      it(`still ships ${peer.library}, behind an import() of ${peer.entry}`, () => {
        // The other half of lazy: a library the build dropped is a control that never renders.
        const { lazy } = walkedGraph(peer.entry);

        expect([...lazy].some((specifier) => names(specifier, peer.library))).toBe(true);
      });
    }
  });
});
