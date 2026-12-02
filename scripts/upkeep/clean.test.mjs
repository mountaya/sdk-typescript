import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vite-plus/test";

import {
  buildOutputsOf,
  deletesTaskCache,
  INSTALL_KEPT_MILLISECONDS,
  INSTALL_PREFIX,
  installDirectoriesToDelete,
  TASKS_KEPT_BYTES,
  TASKS_KEPT_MILLISECONDS,
} from "./clean.mjs";

/**
 * What `scripts/upkeep/clean.mjs` deletes before a run, held on its decisions and on one planted
 * run.
 *
 * The script deletes on a person's disk, so a rule that reached too far would cost a contributor
 * their work, and one that reached too little would let the disk fill again. Each decision is held
 * at its edge, both sides of it, and the script itself runs once over a planted temporary
 * directory with `--dry-run`, which deletes nothing.
 */

/** A moment to measure ages from. */
const NOW = Date.UTC(2026, 10, 18, 12);

describe("the task cache", () => {
  it("stays while it was written this week and is under the bound", () => {
    expect(deletesTaskCache({ bytes: 10, writtenAt: NOW }, NOW)).toBe(false);
  });

  it("goes once nothing was written to it for over a week", () => {
    const edge = NOW - TASKS_KEPT_MILLISECONDS;

    expect(deletesTaskCache({ bytes: 10, writtenAt: edge }, NOW)).toBe(false);
    expect(deletesTaskCache({ bytes: 10, writtenAt: edge - 1 }, NOW)).toBe(true);
  });

  it("goes once it holds more than the bound", () => {
    expect(deletesTaskCache({ bytes: TASKS_KEPT_BYTES, writtenAt: NOW }, NOW)).toBe(false);
    expect(deletesTaskCache({ bytes: TASKS_KEPT_BYTES + 1, writtenAt: NOW }, NOW)).toBe(true);
  });
});

describe("the install directories", () => {
  it("deletes one nothing has written to for over an hour", () => {
    expect(
      installDirectoriesToDelete(
        [{ name: `${INSTALL_PREFIX}old`, writtenAt: NOW - INSTALL_KEPT_MILLISECONDS - 1 }],
        NOW,
      ),
    ).toEqual([`${INSTALL_PREFIX}old`]);
  });

  it("keeps one a run may still be writing", () => {
    expect(
      installDirectoriesToDelete(
        [{ name: `${INSTALL_PREFIX}live`, writtenAt: NOW - INSTALL_KEPT_MILLISECONDS }],
        NOW,
      ),
    ).toEqual([]);
  });

  it("never answers a directory another program named", () => {
    expect(installDirectoriesToDelete([{ name: "someone-else", writtenAt: 0 }], NOW)).toEqual([]);
  });
});

/** A planted root and temporary directory, removed after the suite. */
const planted = realpathSync(mkdtempSync(join(tmpdir(), "clean-test-")));

afterAll(() => {
  rmSync(planted, { force: true, recursive: true });
});

describe("the build outputs --all deletes", () => {
  it("are the root's outputs and each workspace's, as far as they exist", () => {
    const root = join(planted, "root");
    for (const directory of [
      "packages/client/dist",
      "packages/client/src",
      "examples/next-app/.next",
      "node_modules/.vite/task-cache",
      "coverage",
    ]) {
      mkdirSync(join(root, directory), { recursive: true });
    }

    expect(buildOutputsOf(root)).toEqual([
      "node_modules/.vite/task-cache",
      "coverage",
      "packages/client/dist",
      "examples/next-app/.next",
    ]);
  });
});

describe("a run", () => {
  it("lists a failed leg's old directory under --dry-run, and deletes nothing", () => {
    const temporary = join(planted, "tmp");
    const old = join(temporary, `${INSTALL_PREFIX}planted`);
    mkdirSync(join(old, "node"), { recursive: true });
    writeFileSync(join(old, "node", "package.json"), "{}");
    const longAgo = new Date(Date.now() - 2 * INSTALL_KEPT_MILLISECONDS);
    for (const path of [join(old, "node", "package.json"), join(old, "node"), old])
      utimesSync(path, longAgo, longAgo);

    const output = execFileSync(
      process.execPath,
      [join(import.meta.dirname, "clean.mjs"), "--dry-run"],
      {
        encoding: "utf8",
        env: { ...process.env, TMPDIR: temporary },
      },
    );

    expect(output).toContain(`would delete ${old}`);
    expect(existsSync(old)).toBe(true);
  });
});
