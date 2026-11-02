import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

import ts from "@typescript/typescript6";
import { describe, expect, it } from "vitest";

/**
 * `turbo.json#globalDependencies` against the root files a package task reads.
 *
 * Turbo hashes a package task over the package's own files and the global dependencies, and over
 * nothing else. A root file a package task reads and the list leaves out is a cache hit that
 * replays a pass after the file changed. A file the list names and no package task reads re-runs
 * every package's build, typecheck, lint and test on an edit that changes none of their answers.
 * Both are silent, so the list is held to what the packages read, both ways.
 *
 * What a package task reads at the root is found where it is stated: a `node` command of a script
 * turbo runs and a module that command preloads with `--import`, a `setupFiles` entry or another relative path of a package config, a tsconfig's
 * `extends`, and every relative import of a package module, each followed through the modules it
 * imports. A root file a package reads by a path it builds at run time is named in
 * {@link READ_BY_PATH} with the module that reads it, and an entry whose module no longer names
 * the file fails as stale.
 *
 * The list names files, never a glob: a glob takes whatever lands beside the files it meant, so a
 * root suite or a budget file written there re-runs every package task.
 */

const ROOT = join(import.meta.dirname, "..");
const PACKAGES = join(ROOT, "packages");

/**
 * Root files a package module reads by a path it joins at run time, which no import names, each
 * keyed by the file and valued by the module that reads it.
 */
const READ_BY_PATH = {
  "biome.json": "packages/client/src/barrelParity.test.ts",
};

/** Directories of a package that hold no source a task reads. */
const SKIPPED = new Set(["dist", "node_modules", ".turbo", "coverage"]);

const toKey = (file) => relative(ROOT, file).split(sep).join("/");

/** A relative specifier's file: the path itself, or the path with a module extension. */
const fileOf = (from, specifier) => {
  const base = resolve(dirname(from), specifier);
  const candidates = [base, base.replace(/\.js$/, ".ts"), `${base}.ts`, `${base}.mjs`];

  return candidates.find((file) => existsSync(file) && statSync(file).isFile());
};

/** Every relative specifier a module imports, statically or through `import()`. */
const importsOf = (file) =>
  [
    ...readFileSync(file, "utf8").matchAll(
      /(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+)["'](\.{1,2}\/[^"']+)["']/g,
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

  return [...[...read].map(toKey), ...Object.keys(READ_BY_PATH)].sort();
};

/**
 * What is wrong with a list of global dependencies, against the files the package tasks read.
 *
 * @param stated The list `turbo.json` states.
 * @param read The root files the package tasks read.
 * @returns One sentence per problem, or none.
 */
const problemsOf = (stated, read) => [
  ...stated
    .filter((entry) => /[*?![\]{}]/.test(entry))
    .map((entry) => `${entry} is a glob: name each file a package task reads instead.`),
  ...stated
    .filter((entry) => !/[*?![\]{}]/.test(entry) && !read.includes(entry))
    .map((entry) => `${entry} is read by no package task: take it out of globalDependencies.`),
  ...read
    .filter((file) => !stated.includes(file))
    .map((file) => `${file} is read by a package task: add it to globalDependencies.`),
];

const turbo = JSON.parse(readFileSync(join(ROOT, "turbo.json"), "utf8"));
const tasks = Object.keys(turbo.tasks);

describe("turbo's global dependencies", () => {
  it("are the root files a package task reads, each named, and no other", () => {
    expect(problemsOf(turbo.globalDependencies, readByPackageTasks(tasks))).toEqual([]);
  });

  it("each read by the module its path entry names", () => {
    const stale = Object.entries(READ_BY_PATH).filter(
      ([file, reader]) => !readFileSync(join(ROOT, reader), "utf8").includes(`"${file}"`),
    );

    expect(stale.map(([file, reader]) => `${reader} no longer reads ${file}`)).toEqual([]);
  });

  it("refuse a glob, a file no task reads and a file a task reads that the list leaves out", () => {
    const read = ["biome.json", "scripts/typecheck.mjs"];

    expect(
      problemsOf(["scripts/*.json", "!scripts/*.test.mjs", "mise.toml", "biome.json"], read),
    ).toEqual([
      "scripts/*.json is a glob: name each file a package task reads instead.",
      "!scripts/*.test.mjs is a glob: name each file a package task reads instead.",
      "mise.toml is read by no package task: take it out of globalDependencies.",
      "scripts/typecheck.mjs is read by a package task: add it to globalDependencies.",
    ]);
  });
});
