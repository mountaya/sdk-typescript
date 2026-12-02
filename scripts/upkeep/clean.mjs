#!/usr/bin/env node
// Deletes what the gate's runs leave behind that nothing uses, so the disk this repository builds
// on does not fill: `mise run ci` runs it before anything else, and `mise run clean` runs it alone.
//
//   node scripts/upkeep/clean.mjs              # what no run uses any more
//   node scripts/upkeep/clean.mjs --all        # every build output too, which is `npm run clean`
//   node scripts/upkeep/clean.mjs --dry-run    # lists, and deletes nothing
//
// Two things grow with every run, and nothing else trims them. The task runner keeps every task's
// result in its cache and never evicts one, so the cache grows by every change a run sees: it goes
// whole once it holds more than 1 GB, or once nothing has been written to it for a week. A run after
// that runs every task once. `npm run test:install` keeps the directory a failed leg installed into,
// so the failure can be read, and each holds gigabytes of installed applications: a
// `mountaya-consumer-install-*` directory in the system's temporary directory goes once nothing
// has been written to it for an hour.
//
// `--all` also deletes every build output, which the next run builds again: each package's and
// example's `dist/`, the Next example's `.next/`, the task cache, `coverage/` and
// the Playwright output. `node_modules` stays: a run starts with its own `npm ci`.

import { existsSync, lstatSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";

import { isDirectRun } from "../lib/directRun.mjs";

/** How long the task cache is kept after the last write into it. */
export const TASKS_KEPT_MILLISECONDS = 7 * 24 * 60 * 60 * 1000;

/** How much the task cache may hold. */
export const TASKS_KEPT_BYTES = 1024 ** 3;

/** How long after the last write into it a failed leg's install directory is kept. */
export const INSTALL_KEPT_MILLISECONDS = 60 * 60 * 1000;

/** The prefix `scripts/check/consumer-install.mjs` names its install directories by. */
export const INSTALL_PREFIX = "mountaya-consumer-install-";

/** The task cache a run writes, from the root of the repository. */
const TASK_CACHE = "node_modules/.vite/task-cache";

/** This repository's root, the directory above `scripts/`. */
const ROOT = join(import.meta.dirname, "..", "..");

/**
 * deletesTaskCache answers whether the task cache goes, given what it weighs (`bytes`), when it was
 * last written (`writtenAt`, milliseconds since the epoch) and the time it is now. It goes whole: an
 * entry of it is no file of its own.
 */
export const deletesTaskCache = ({ bytes, writtenAt }, now) =>
  bytes > TASKS_KEPT_BYTES || now - writtenAt > TASKS_KEPT_MILLISECONDS;

/**
 * installDirectoriesToDelete answers which entries of the temporary directory are install
 * directories no run still writes, given each entry's `name` and `writtenAt` (the newest write
 * into it or its direct children) and the time it is now: those named by `INSTALL_PREFIX` and
 * written more than `INSTALL_KEPT_MILLISECONDS` ago.
 */
export const installDirectoriesToDelete = (entries, now) =>
  entries
    .filter((entry) => entry.name.startsWith(INSTALL_PREFIX))
    .filter((entry) => now - entry.writtenAt > INSTALL_KEPT_MILLISECONDS)
    .map((entry) => entry.name)
    .sort();

/**
 * buildOutputsOf answers every build output under `root` that `--all` deletes and that exists:
 * the task cache, `coverage/`, the Playwright output, and each package's and example's `dist/`,
 * with each example's `.next/`.
 */
export const buildOutputsOf = (root) => {
  const outputs = [
    TASK_CACHE,
    "coverage",
    "tests/browser/test-results",
    "tests/browser/playwright-report",
  ];
  for (const [workspaces, kinds] of [
    ["packages", ["dist"]],
    ["examples", ["dist", ".next"]],
  ]) {
    const directory = join(root, workspaces);
    if (!existsSync(directory)) continue;
    for (const name of readdirSync(directory).sort()) {
      for (const kind of kinds) outputs.push(join(workspaces, name, kind));
    }
  }

  return outputs.filter((output) => existsSync(join(root, output)));
};

/** bytesUnder answers what the files under `path` weigh, links counted as themselves. */
const bytesUnder = (path) => {
  const stat = lstatSync(path);
  if (!stat.isDirectory()) return stat.size;

  let bytes = 0;
  for (const name of readdirSync(path)) bytes += bytesUnder(join(path, name));
  return bytes;
};

/** human answers a size the way `du` prints it to a person. */
const human = (bytes) =>
  bytes >= 1024 ** 3
    ? `${(bytes / 1024 ** 3).toFixed(1)} GB`
    : `${Math.round(bytes / 1024 ** 2)} MB`;

/** newestWriteUnder answers the newest write into `path` or anything under it. */
const newestWriteUnder = (path) => {
  const stat = lstatSync(path);

  return stat.isDirectory()
    ? Math.max(stat.mtimeMs, ...readdirSync(path).map((name) => newestWriteUnder(join(path, name))))
    : stat.mtimeMs;
};

/** newestWriteOf answers the newest write into `path` or one of its direct children. */
const newestWriteOf = (path) =>
  Math.max(
    lstatSync(path).mtimeMs,
    ...readdirSync(path).map((name) => lstatSync(join(path, name)).mtimeMs),
  );

if (isDirectRun(import.meta.url)) {
  const flags = process.argv.slice(2).filter((argument) => argument !== "--");
  const unknown = flags.filter((flag) => flag !== "--all" && flag !== "--dry-run");
  if (unknown.length > 0) {
    console.error(
      `clean: unknown argument ${unknown[0]}. Usage: node scripts/upkeep/clean.mjs [--all] [--dry-run]`,
    );
    process.exit(1);
  }

  const dryRun = flags.includes("--dry-run");
  const now = Date.now();
  const doomed = [];

  const cache = join(ROOT, TASK_CACHE);
  if (existsSync(cache) && !flags.includes("--all")) {
    const held = { bytes: bytesUnder(cache), writtenAt: newestWriteUnder(cache) };
    if (deletesTaskCache(held, now)) {
      doomed.push({
        paths: [cache],
        what: TASK_CACHE,
        why: "over 1 GB, or written over a week ago",
      });
    }
  }

  const temporary = realpathSync(tmpdir());
  const installs = readdirSync(temporary)
    .filter((name) => name.startsWith(INSTALL_PREFIX))
    .map((name) => ({ name, writtenAt: newestWriteOf(join(temporary, name)) }));
  for (const name of installDirectoriesToDelete(installs, now)) {
    doomed.push({
      paths: [join(temporary, name)],
      what: join(temporary, name),
      why: "a failed install leg's directory nothing has written to for an hour",
    });
  }

  if (flags.includes("--all")) {
    for (const output of buildOutputsOf(ROOT)) {
      doomed.push({
        paths: [join(ROOT, output)],
        what: output,
        why: "a build output, built again by the next run",
      });
    }
  }

  let freed = 0;
  for (const { paths, what, why } of doomed) {
    const bytes = paths.reduce((total, path) => total + bytesUnder(path), 0);
    freed += bytes;
    if (!dryRun) for (const path of paths) rmSync(path, { force: true, recursive: true });
    console.log(`clean: ${dryRun ? "would delete" : "deleted"} ${what} (${human(bytes)}): ${why}`);
  }

  if (freed === 0) {
    console.log("clean: nothing to delete; every build output here is one a run uses.");
  } else {
    console.log(`clean: ${human(freed)} ${dryRun ? "would be freed" : "freed"}.`);
  }
}
