#!/usr/bin/env node
// Deletes what the gate's runs leave behind that nothing uses, so the disk this repository builds
// on does not fill: `mise run ci` runs it before anything else, and `mise run clean` runs it alone.
//
//   node scripts/clean.mjs              # what no run uses any more
//   node scripts/clean.mjs --all        # every build output too, which is `npm run clean`
//   node scripts/clean.mjs --dry-run    # lists, and deletes nothing
//
// Two things grow with every run, and nothing else trims them. Turbo keeps each task's outputs in
// its cache under the hash of the task's inputs and never evicts an entry, so the cache grows by
// every change a run sees: an artifact written more than a week ago goes, and past 1 GB the
// oldest go. `npm run test:install` keeps the directory a failed leg installed into, so the
// failure can be read, and each holds gigabytes of installed applications: a
// `mountaya-consumer-install-*` directory in the system's temporary directory goes once nothing
// has been written to it for an hour.
//
// `--all` also deletes every build output, which the next run builds again: each package's and
// example's `dist/` and `.turbo/`, the Next example's `.next/`, the turbo caches, `coverage/` and
// the Playwright output. `node_modules` stays: a run starts with its own `npm ci`.

import { existsSync, lstatSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";

import { isDirectRun } from "./lib/directRun.mjs";

/** How long a turbo artifact is kept after it was written. */
export const TURBO_KEPT_MILLISECONDS = 7 * 24 * 60 * 60 * 1000;

/** How much of a turbo cache is kept, the newest artifacts first. */
export const TURBO_KEPT_BYTES = 1024 ** 3;

/** How long after the last write into it a failed leg's install directory is kept. */
export const INSTALL_KEPT_MILLISECONDS = 60 * 60 * 1000;

/** The prefix `scripts/consumer-install.mjs` names its install directories by. */
export const INSTALL_PREFIX = "mountaya-consumer-install-";

/** The turbo caches a run writes, from the root of the repository. */
const TURBO_CACHES = [".turbo/cache", "node_modules/.cache/turbo"];

/** This repository's root, the directory above `scripts/`. */
const ROOT = join(import.meta.dirname, "..");

/**
 * artifactOf answers the artifact a turbo cache file belongs to: its name without the suffix that
 * tells the archive from its metadata, so the two files of one hash answer one artifact.
 */
const artifactOf = (name) => name.replace(/(-meta\.json|\.tar\.zst|\.tar\.gz|\.tar)$/, "");

/**
 * turboFilesToDelete answers which files of a turbo cache go, given each file's `name`, `bytes`
 * and `writtenAt` (milliseconds since the epoch) and the time it is now: every file of an artifact
 * written more than `TURBO_KEPT_MILLISECONDS` ago, then, newest first, every file of an artifact
 * that would take what is kept past `TURBO_KEPT_BYTES`. An artifact goes whole or not at all.
 */
export const turboFilesToDelete = (files, now) => {
  const artifacts = new Map();
  for (const file of files) {
    const artifact = artifacts.get(artifactOf(file.name)) ?? { bytes: 0, names: [], writtenAt: 0 };
    artifact.bytes += file.bytes;
    artifact.names.push(file.name);
    artifact.writtenAt = Math.max(artifact.writtenAt, file.writtenAt);
    artifacts.set(artifactOf(file.name), artifact);
  }

  const doomed = [];
  let kept = 0;
  for (const artifact of [...artifacts.values()].sort((a, b) => b.writtenAt - a.writtenAt)) {
    if (
      now - artifact.writtenAt > TURBO_KEPT_MILLISECONDS ||
      kept + artifact.bytes > TURBO_KEPT_BYTES
    ) {
      doomed.push(...artifact.names);
    } else {
      kept += artifact.bytes;
    }
  }

  return doomed.sort();
};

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
 * the turbo caches, `coverage/`, the Playwright output, and each package's and example's `dist/`
 * and `.turbo/`, with each example's `.next/`.
 */
export const buildOutputsOf = (root) => {
  const outputs = [
    ".turbo",
    "node_modules/.cache/turbo",
    "coverage",
    "tests/browser/test-results",
    "tests/browser/playwright-report",
  ];
  for (const [workspaces, kinds] of [
    ["packages", ["dist", ".turbo"]],
    ["examples", ["dist", ".next", ".turbo"]],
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
      `clean: unknown argument ${unknown[0]}. Usage: node scripts/clean.mjs [--all] [--dry-run]`,
    );
    process.exit(1);
  }

  const dryRun = flags.includes("--dry-run");
  const now = Date.now();
  const doomed = [];

  for (const cache of TURBO_CACHES) {
    const directory = join(ROOT, cache);
    if (!existsSync(directory) || flags.includes("--all")) continue;
    const files = readdirSync(directory)
      .map((name) => ({ name, stat: lstatSync(join(directory, name)) }))
      .filter((file) => file.stat.isFile())
      .map((file) => ({ bytes: file.stat.size, name: file.name, writtenAt: file.stat.mtimeMs }));
    const names = turboFilesToDelete(files, now);
    if (names.length > 0) {
      doomed.push({
        paths: names.map((name) => join(directory, name)),
        what: `${names.length} file(s) of ${cache}`,
        why: "written over a week ago, or past the newest 1 GB",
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
