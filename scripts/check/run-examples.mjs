#!/usr/bin/env node
// Runs one script in every example that has it, one after another, and fails where one does.
//
//   node scripts/check/run-examples.mjs build
//
// An example stands for a consumer's application: its scripts are the ones a consumer writes, on the
// bundler and the compiler a consumer installs, and its files are printed in the documentation as
// they are. So it holds no task of this repository, and its scripts are run as npm runs them. They
// read the packages' `dist`, which the root's `build:examples` and `lint:examples` build first.

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { argv, exit, stderr, stdout } from "node:process";

import { isDirectRun } from "../lib/directRun.mjs";

const ROOT = join(import.meta.dirname, "..", "..");

/** The examples that have a script, by name, in order. */
const examplesWith = (script, root = ROOT) =>
  readdirSync(join(root, "examples"))
    .map((name) => join(root, "examples", name, "package.json"))
    .filter((file) => existsSync(file))
    .map((file) => JSON.parse(readFileSync(file, "utf8")))
    .filter(({ scripts }) => scripts?.[script] !== undefined)
    .map(({ name }) => name)
    .sort();

const run = (script) => {
  const names = examplesWith(script);
  if (names.length === 0) {
    stderr.write(`run-examples: no example has a ${script} script\n`);

    return 1;
  }

  const failed = names.filter((name) => {
    stdout.write(`\n── ${name}: ${script}\n`);

    return (
      spawnSync("npm", ["run", "--silent", script, "--workspace", name], {
        cwd: ROOT,
        stdio: "inherit",
      }).status !== 0
    );
  });

  stdout.write(
    `\nrun-examples: ${names.length} examples, ${failed.length} failed${
      failed.length === 0 ? "" : ` (${failed.join(", ")})`
    }\n`,
  );

  return failed.length === 0 ? 0 : 1;
};

if (isDirectRun(import.meta.url)) {
  exit(run(argv[2]));
}
