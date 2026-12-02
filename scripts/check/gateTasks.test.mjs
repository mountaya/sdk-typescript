import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";

import {
  dependenciesOf,
  edgesOf,
  GATES,
  gateTasks,
  ROOT_INPUTS,
  workspaces,
} from "./gateTasks.mjs";

/**
 * The task graph (`scripts/check/gateTasks.mjs`), held to the packages it is stated over.
 *
 * A task is answered from the cache when none of its inputs changed. A root file a package task
 * reads and `ROOT_INPUTS` leaves out is a pass replayed after the file changed. A file the list names
 * and no package task reads runs every package's build, typecheck, lint and test again on an edit
 * that changes none of their answers. Both are silent, so the list is held to what the packages
 * read, both ways.
 *
 * What a package task reads at the root is found where it is stated: a `node` command of a script the
 * graph runs and a module that command preloads with `--import`, a `setupFiles` entry or another
 * relative path of a package config, a tsconfig's `extends`, and every relative import of a package
 * module, each followed through the modules it imports and the files it names beside itself
 * (`new URL("./x", import.meta.url)`).
 *
 * The list names files, never a glob: a glob takes whatever lands beside the files it meant, so a
 * root suite or a budget file written there re-runs every package task.
 */

const ROOT = join(import.meta.dirname, "..", "..");
const PACKAGES = join(ROOT, "packages");

/**
 * Root files a package module reads by a path it joins at run time, which no import names, each
 * keyed by the file and valued by the module that reads it. An entry whose module no longer names
 * the file fails as stale.
 */
const READ_BY_PATH = {};

/** Directories of a package that hold no source a task reads. */
const SKIPPED = new Set(["dist", "node_modules", "coverage"]);

const toKey = (file) => relative(ROOT, file).split(sep).join("/");

/** A relative specifier's file: the path itself, or the path with a module extension. */
const fileOf = (from, specifier) => {
  const base = resolve(dirname(from), specifier);
  const candidates = [base, base.replace(/\.js$/, ".ts"), `${base}.ts`, `${base}.mjs`];

  return candidates.find((file) => existsSync(file) && statSync(file).isFile());
};

/** Every relative specifier a module imports or names by URL, statically or as it runs. */
const importsOf = (file) =>
  [
    ...readFileSync(file, "utf8").matchAll(
      /(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+|\brequire\(\s*|\bnew URL\(\s*)["'](\.{1,2}\/[^"']+)["']/g,
    ),
  ].flatMap((match) => fileOf(file, match[1]) ?? []);

/** Every module file under a directory, outside the skipped ones. */
const modulesUnder = (directory) =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);

    if (entry.isDirectory()) {
      return SKIPPED.has(entry.name) ? [] : modulesUnder(path);
    }

    return /\.(?:[cm]?js|tsx?|mts)$/.test(entry.name) ? [path] : [];
  });

/**
 * The files a script's command line runs with `node` or preloads with `--import`, whether the flag
 * is written on the command or in the Node options its environment sets, following `npm run` to
 * its script.
 */
const commandFiles = (directory, scripts, name, seen = new Set()) => {
  if (seen.has(name) || scripts[name] === undefined) {
    return [];
  }
  seen.add(name);

  return scripts[name].split(/&&|\|\||;/).flatMap((command) => {
    const words = command.trim().split(/\s+/);
    const preloaded = words.flatMap((word) => {
      const match = /--import=(\.{1,2}\/\S+)/.exec(word);

      return match?.[1] === undefined ? [] : [resolve(directory, match[1])];
    });
    if (words[0] === "npm" && words[1] === "run" && words[2] !== undefined) {
      return [...preloaded, ...commandFiles(directory, scripts, words[2], seen)];
    }

    return words[0] === "node" && words[1] !== undefined
      ? [...preloaded, resolve(directory, words[1])]
      : preloaded;
  });
};

/** The root files one package's tasks read, before following their imports. */
const seedsOf = (directory, tasks) => {
  const { scripts = {} } = JSON.parse(readFileSync(join(directory, "package.json"), "utf8"));
  const fromCommands = tasks.flatMap((task) => commandFiles(directory, scripts, task));

  const configs = readdirSync(directory)
    .filter((name) => /\.config\.[cm]?[jt]s$/.test(name))
    .map((name) => join(directory, name));
  const fromConfigs = configs.flatMap((file) =>
    [...readFileSync(file, "utf8").matchAll(/["'](\.\.\/[^"']+)["']/g)].flatMap(
      (match) => fileOf(file, match[1]) ?? [],
    ),
  );

  const fromExtends = readdirSync(directory)
    .filter((name) => /^tsconfig.*\.json$/.test(name))
    .flatMap((name) => {
      const file = join(directory, name);
      const stated =
        ts.parseConfigFileTextToJson(file, readFileSync(file, "utf8")).config.extends ?? [];

      return (Array.isArray(stated) ? stated : [stated])
        .filter((path) => path.startsWith("."))
        .map((path) => resolve(directory, path));
    });

  const fromImports = modulesUnder(directory).flatMap(importsOf);

  return [...fromCommands, ...fromConfigs, ...fromExtends, ...fromImports];
};

/** Every root file a package task reads: the seeds of every package, through their imports. */
const readByPackageTasks = (tasks) => {
  const packages = readdirSync(PACKAGES)
    .map((name) => join(PACKAGES, name))
    .filter((directory) => existsSync(join(directory, "package.json")));
  const outside = (file) => !toKey(file).startsWith("packages/");
  const read = new Set();
  const pending = packages.flatMap((directory) => seedsOf(directory, tasks)).filter(outside);

  while (pending.length > 0) {
    const file = pending.pop();
    if (read.has(file)) {
      continue;
    }

    read.add(file);
    if (/\.(?:[cm]?js|tsx?|mts)$/.test(file)) {
      pending.push(...importsOf(file).filter(outside));
    }
  }

  return [...new Set([...[...read].map(toKey), ...Object.keys(READ_BY_PATH)])].sort();
};

/**
 * What is wrong with a list of root inputs, against the files the package tasks read.
 *
 * @param stated The list the graph states.
 * @param read The root files the package tasks read.
 * @returns One sentence per problem, or none.
 */
const problemsOf = (stated, read) => [
  ...stated
    .filter((entry) => /[*?![\]{}]/.test(entry))
    .map((entry) => `${entry} is a glob: name each file a package task reads instead.`),
  ...stated
    .filter((entry) => !/[*?![\]{}]/.test(entry) && !read.includes(entry))
    .map((entry) => `${entry} is read by no package task: take it out of ROOT_INPUTS.`),
  ...read
    .filter((file) => !stated.includes(file))
    .map((file) => `${file} is read by a package task: add it to ROOT_INPUTS.`),
];

describe("the root inputs", () => {
  it("are the root files a package task reads, each named, and no other", () => {
    const read = readByPackageTasks(Object.keys(GATES));

    expect(problemsOf(ROOT_INPUTS, read)).toEqual([]);
    // The walk's control: a reader that stopped matching would find no file to name.
    expect(read.length).toBeGreaterThan(10);
  });

  it("are each read by the module its path entry names", () => {
    const stale = Object.entries(READ_BY_PATH).filter(
      ([file, reader]) => !readFileSync(join(ROOT, reader), "utf8").includes(`"${file}"`),
    );

    expect(stale.map(([file, reader]) => `${reader} no longer reads ${file}`)).toEqual([]);
  });

  it("refuse a glob, a file no task reads and a file a task reads that the list leaves out", () => {
    const read = ["oxc.config.mjs", "scripts/pack/typecheck.mjs"];

    expect(
      problemsOf(["scripts/*.json", "!scripts/*.test.mjs", "mise.toml", "oxc.config.mjs"], read),
    ).toEqual([
      "scripts/*.json is a glob: name each file a package task reads instead.",
      "!scripts/*.test.mjs is a glob: name each file a package task reads instead.",
      "mise.toml is read by no package task: take it out of ROOT_INPUTS.",
      "scripts/pack/typecheck.mjs is read by a package task: add it to ROOT_INPUTS.",
    ]);
  });
});

describe("the task graph", () => {
  const known = workspaces();

  it("holds every package, with a task for each script the graph runs", async () => {
    expect([...known.keys()]).toHaveLength(readdirSync(PACKAGES).length);

    for (const [name, { directory, manifest }] of known) {
      const { default: config } = await import(join(directory, "vite.config.ts"));
      const scripts = Object.keys(GATES).filter((script) => manifest.scripts[script] !== undefined);

      // A package that states no task is one the gate never runs.
      expect(Object.keys(config.run.tasks), name).toEqual(
        scripts.map((script) => `gate:${script}`),
      );
      expect(config.run.tasks, name).toEqual(gateTasks(directory));
      expect(scripts, name).toEqual(expect.arrayContaining(["build", "test", "typecheck"]));
    }
  });

  it("names every edge in full, for the packages a manifest names in any field", () => {
    const planted = new Map(
      Object.entries({
        "@planted/app": {
          dependencies: { "@planted/core": "1.0.0" },
          devDependencies: { "@planted/tools": "1.0.0", elsewhere: "1.0.0" },
          name: "@planted/app",
          peerDependencies: { "@planted/peer": "1.0.0" },
          scripts: { build: "b", test: "t" },
        },
        "@planted/core": { name: "@planted/core", scripts: { build: "b", test: "t" } },
        // It has no suite, so nothing waits for one of it.
        "@planted/peer": { name: "@planted/peer", scripts: { build: "b" } },
        "@planted/tools": { name: "@planted/tools", scripts: { build: "b", test: "t" } },
      }).map(([name, manifest]) => [name, { directory: `/${name}`, manifest }]),
    );

    expect(dependenciesOf(planted.get("@planted/app").manifest, planted)).toEqual([
      "@planted/core",
      "@planted/peer",
      "@planted/tools",
    ]);
    expect(edgesOf("@planted/app", "build", planted)).toEqual([
      "@planted/core#gate:build",
      "@planted/peer#gate:build",
      "@planted/tools#gate:build",
    ]);
    expect(edgesOf("@planted/app", "test", planted)).toEqual([
      "@planted/app#gate:build",
      "@planted/core#gate:test",
      "@planted/tools#gate:test",
    ]);
    expect(edgesOf("@planted/core", "build", planted)).toEqual([]);
  });

  it("has a package wait for the build of every sibling it names", () => {
    // `studio-react` names all five of the others, so a field that stopped being read shows here.
    expect(edgesOf("@mountaya/studio-react", "build", known)).toEqual(
      ["client", "client-react", "elements", "elements-react", "studio"].map(
        (name) => `@mountaya/${name}#gate:build`,
      ),
    );
  });

  it("answers a pass from the cache for the files it names, and restores a build alone", () => {
    const tasks = gateTasks(join(PACKAGES, "studio"));

    for (const [name, { cache, command }] of Object.entries(tasks)) {
      // Hashed before the task starts, beside what the runner watched as it ran.
      expect(cache.input, name).toEqual(
        expect.arrayContaining([
          { auto: true },
          "src/**",
          { base: "workspace", pattern: "packages/client/dist/**" },
          { base: "workspace", pattern: "packages/elements/src/**" },
          { base: "workspace", pattern: "package-lock.json" },
        ]),
      );
      // The Node a pass was earned on is part of what it is a pass of.
      expect(cache.env, name).toEqual(["GATE_NODE"]);
      expect(cache.output, name).toEqual(name === "gate:build" ? ["dist/**"] : []);
      expect(command).toBe(`npm run ${name.replace("gate:", "")}`);
    }

    // A build is not one of its own inputs, and it is one of everything that reads it.
    expect(tasks["gate:build"].cache.input).toContain("!dist/**");
    expect(tasks["gate:test"].cache.input).toContain("dist/**");
  });
});
