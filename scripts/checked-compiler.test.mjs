import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vite-plus/test";

/**
 * The compiler API a build emits declarations with, as `scripts/lib/typescriptApi.mjs` hands it to
 * the declaration bundler: the companion's, whose programs are checked whole before one of them
 * emits (`scripts/lib/checkedCompiler.cjs`).
 *
 * A build that resolved another compiler would not say so, and one that stopped checking would go on
 * writing declarations, with `any` where a type failed to resolve.
 */

/** Each case starts Node under the preload, which loads the compiler. */
const STARTS_A_COMPILER_MS = 60_000;

const PRELOAD = join(import.meta.dirname, "lib", "typescriptApi.mjs");

const planted = realpathSync(mkdtempSync(join(tmpdir(), "checked-compiler-")));
const file = (name, text) => {
  writeFileSync(join(planted, name), text);

  return join(planted, name);
};
const sound = file("sound.ts", "export const value: number = 1;\n");
const unsound = file("unsound.ts", 'export const value: number = "one";\n');

afterAll(() => {
  rmSync(planted, { force: true, recursive: true });
});

/** Runs a module under the preload, from this repository, and answers what it printed. */
const run = (body) => {
  const { status, stderr, stdout } = spawnSync(
    process.execPath,
    [`--import=${PRELOAD}`, "--input-type=module", "--eval", body],
    { cwd: import.meta.dirname, encoding: "utf8" },
  );

  return { code: status, output: `${stdout}${stderr}` };
};

const PROGRAM = (root, options = "{ noEmit: true, strict: true, types: [] }") =>
  `const { default: ts } = await import("typescript");
   const program = ts.createProgram({ options: ${options}, rootNames: ${JSON.stringify(root)} });
   console.log(program.getRootFileNames().map((name) => name.split("/").at(-1)).join(" "));`;

describe("the compiler a build imports as `typescript`", () => {
  it(
    "is the API companion, and says its version where the declaration bundler reads it",
    () => {
      expect(
        run(`const { default: ts } = await import("typescript");
           const { createRequire } = await import("node:module");
           const manifest = (await import("typescript/package.json", { with: { type: "json" } })).default;
           const required = createRequire(import.meta.url)("typescript");
           console.log(ts.version, manifest.version, required.version, typeof required.createProgram);`).output.trim(),
      ).toMatch(/^(6\.\d+\.\d+) 6\.\d+\.\d+ \1 function$/);
    },
    STARTS_A_COMPILER_MS,
  );

  it(
    "hands over a program with no type error, its roots in the order of their paths",
    () => {
      const { code, output } = run(PROGRAM([sound]));

      expect({ code, output }).toEqual({ code: 0, output: "sound.ts\n" });

      const other = file("a-first.ts", "export const other = 2;\n");
      expect(run(PROGRAM([sound, other])).output).toBe("a-first.ts sound.ts\n");
    },
    STARTS_A_COMPILER_MS,
  );

  it(
    "refuses a program with one, by its file and line",
    () => {
      const { code, output } = run(PROGRAM([sound, unsound]));

      expect(code).not.toBe(0);
      expect(output).toContain("No declaration is emitted from a program with type errors:");
      expect(output).toContain("unsound.ts(1,14): error TS2322");
    },
    STARTS_A_COMPILER_MS,
  );

  it(
    "leaves the API's other forms as they are",
    () => {
      expect(
        run(`const { default: ts } = await import("typescript");
           console.log(ts.createProgram([${JSON.stringify(unsound)}], { noEmit: true }).getRootFileNames().length);`),
      ).toEqual({ code: 0, output: "1\n" });
    },
    STARTS_A_COMPILER_MS,
  );
});
