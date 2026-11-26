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

import { afterAll, describe, expect, it } from "vitest";

import {
  buildOutputsOf,
  INSTALL_KEPT_MILLISECONDS,
  INSTALL_PREFIX,
  installDirectoriesToDelete,
  TURBO_KEPT_BYTES,
  TURBO_KEPT_MILLISECONDS,
  turboFilesToDelete,
} from "./clean.mjs";

/**
 * What `scripts/clean.mjs` deletes before a run, held on its decisions and on one planted run.
 *
 * The script deletes on a person's disk, so a rule that reached too far would cost a contributor
 * their work, and one that reached too little would let the disk fill again. Each decision is held
 * at its edge, both sides of it, and the script itself runs once over a planted temporary
 * directory with `--dry-run`, which deletes nothing.
 */

/** A moment to measure ages from. */
const NOW = Date.UTC(2026, 10, 18, 12);

/** A turbo cache file, `bytes` heavy, written `age` milliseconds before `NOW`. */
const file = (name, bytes, age) => ({ bytes, name, writtenAt: NOW - age });

describe("the turbo cache", () => {
  it("keeps what was written this week and fits under the bound", () => {
    expect(turboFilesToDelete([file("a.tar.zst", 10, 0), file("a-meta.json", 1, 0)], NOW)).toEqual(
      [],
    );
  });

  it("deletes an artifact written over a week ago, its archive and its metadata together", () => {
    const old = TURBO_KEPT_MILLISECONDS + 1;
    expect(
      turboFilesToDelete(
        [file("old.tar.zst", 10, old), file("old-meta.json", 1, old), file("new.tar.zst", 10, 0)],
        NOW,
      ),
    ).toEqual(["old-meta.json", "old.tar.zst"]);
  });

  it("keeps an artifact written exactly a week ago", () => {
    expect(turboFilesToDelete([file("edge.tar.zst", 10, TURBO_KEPT_MILLISECONDS)], NOW)).toEqual(
      [],
    );
  });

  it("deletes the oldest artifacts once the newest fill the bound", () => {
    const half = TURBO_KEPT_BYTES / 2;
    expect(
      turboFilesToDelete(
        [
          file("newest.tar.zst", half, 1),
          file("middle.tar.zst", half, 2),
          file("oldest.tar.zst", 1, 3),
        ],
        NOW,
      ),
    ).toEqual(["oldest.tar.zst"]);
  });

  it("answers nothing for an empty cache", () => {
    expect(turboFilesToDelete([], NOW)).toEqual([]);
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
      ".turbo",
      "coverage",
    ]) {
      mkdirSync(join(root, directory), { recursive: true });
    }

    expect(buildOutputsOf(root)).toEqual([
      ".turbo",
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
