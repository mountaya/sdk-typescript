import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { afterAll, describe, expect, it } from "vite-plus/test";

import { isDirectRun } from "./lib/directRun.mjs";

/**
 * `lib/directRun.mjs` answers whether a script was started or imported, held here on scripts
 * this suite plants and starts.
 *
 * A gate that takes itself for an import prints nothing and exits 0, which its caller reads as a
 * clean tree. So the answer is held where it is easiest to get wrong: a script started by a path
 * that crosses a symbolic link, a process started with no script at all, and a path that names
 * nothing by the time it is read.
 */

/** The module under test as a specifier a planted script outside the repository can import. */
const MODULE = pathToFileURL(join(import.meta.dirname, "lib", "directRun.mjs")).href;

/** A planted script: it prints whether it was the one Node started. */
const SCRIPT =
  `import { isDirectRun } from ${JSON.stringify(MODULE)};\n` +
  'process.stdout.write(isDirectRun(import.meta.url) ? "started" : "imported");\n';

/** A planted directory, resolved, with a script in it and a link that leads to it. */
const root = realpathSync(mkdtempSync(join(tmpdir(), "direct-run-")));

afterAll(() => {
  rmSync(root, { force: true, recursive: true });
});

mkdirSync(join(root, "real"));
writeFileSync(join(root, "real", "gate.mjs"), SCRIPT);
writeFileSync(
  join(root, "real", "caller.mjs"),
  `import ${JSON.stringify(pathToFileURL(join(root, "real", "gate.mjs")).href)};\n`,
);
symlinkSync(join(root, "real"), join(root, "linked"), "dir");

/** What a planted script prints when Node is started with it by the path given. */
const startedBy = (path) => execFileSync(process.execPath, [path], { encoding: "utf8" });

describe("a script that asks whether it was started", () => {
  it("answers yes when started by its own path, and by a path that crosses a link", () => {
    expect(startedBy(join(root, "real", "gate.mjs"))).toBe("started");
    // Node names the module by its real path and keeps the typed one in argv, so the two
    // spellings differ here and name one file.
    expect(startedBy(join(root, "linked", "gate.mjs"))).toBe("started");
  });

  it("answers no when another script imports it, by either path", () => {
    expect(startedBy(join(root, "real", "caller.mjs"))).toBe("imported");
    expect(startedBy(join(root, "linked", "caller.mjs"))).toBe("imported");
  });

  it("answers no where Node was started with no script", () => {
    const answer = execFileSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import { isDirectRun } from ${JSON.stringify(MODULE)};\n` +
          `process.stdout.write(String(isDirectRun(${JSON.stringify(pathToFileURL(join(root, "real", "gate.mjs")).href)})));`,
      ],
      { encoding: "utf8" },
    );

    expect(answer).toBe("false");
  });
});

describe("the answer over a path handed in", () => {
  const gate = pathToFileURL(join(root, "real", "gate.mjs")).href;

  it("is yes for the module's own path and for a link to it, and no for another file", () => {
    expect(isDirectRun(gate, join(root, "real", "gate.mjs"))).toBe(true);
    expect(isDirectRun(gate, join(root, "linked", "gate.mjs"))).toBe(true);
    expect(isDirectRun(gate, join(root, "real", "caller.mjs"))).toBe(false);
  });

  it("is no, and throws nothing, for no path and for a path that names nothing", () => {
    expect(isDirectRun(gate, undefined)).toBe(false);
    expect(isDirectRun(gate, join(root, "real", "gone.mjs"))).toBe(false);
    expect(isDirectRun(gate, join(root, "no-such-directory", "gate.mjs"))).toBe(false);
  });
});
