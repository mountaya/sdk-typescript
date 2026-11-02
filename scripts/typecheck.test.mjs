import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { PROGRAMS, summaryOf, TYPECHECK_SCRIPT, typecheckFaultOf } from "./typecheck.mjs";

/**
 * `typecheck.mjs` runs a package's two programs each to its end, held here on packages this
 * suite plants.
 *
 * The defect it exists for is a silence: `tsc --noEmit && tsc --noEmit -p tsconfig.test.json`
 * stops at the first program that fails, so an error in a suite is printed by nothing while the
 * source has one of its own. A planted package with one error in each is the control: both are
 * printed, the last line names both programs, and the exit code is 1. The other cases hold the
 * exit code where one program fails alone, where none does, and where a program's configuration
 * is not on the disk, which must not read as a program that passed. The last one holds the
 * suite's own ceiling, over a compiler that does not answer.
 */

const SCRIPT = join(import.meta.dirname, "typecheck.mjs");
const ROOT = join(import.meta.dirname, "..");

/** A source module and a suite, each one statement the compiler accepts. */
const SOUND = {
  "src/value.test.ts":
    'import { value } from "./value.js";\n\nexport const doubled: number = value * 2;\n',
  "src/value.ts": "export const value: number = 1;\n",
};

/** The statement of each that the compiler refuses, for a planted error. */
const UNSOUND = {
  "src/value.test.ts": 'export const doubled: number = "two";\n',
  "src/value.ts": 'export const value: number = "one";\n',
};

/** The two configurations: what ships leaves the suites out, and what tests it takes them in. */
const CONFIGURATIONS = {
  "tsconfig.json": JSON.stringify({
    compilerOptions: { module: "nodenext", strict: true, types: [] },
    exclude: ["src/**/*.test.ts"],
    include: ["src"],
  }),
  "tsconfig.test.json": JSON.stringify({
    compilerOptions: { module: "nodenext", strict: true, types: [] },
    include: ["src"],
  }),
};

/**
 * How long one run of the script may take. It starts the compiler twice, each a process of its
 * own with nothing warm, which is a couple of seconds alone and several times that where the
 * whole root suite, or `mountayaapp/platform`'s `make test`, runs beside it. The ceiling catches
 * a hang, not a slow run under load. The spawn waits synchronously, where the suite's own timer
 * cannot fire, so the spawn is ended at the same ceiling and its test then fails on the exit code.
 */
const TWO_PROGRAMS_TIMEOUT_MS = 60_000;

/** How long the stand-in compiler below stays up before it exits with no error. */
const STALL_MS = 2_000;

/**
 * A compiler that prints nothing and answers late: the module a planted package installs as
 * `typescript/bin/tsc` where its case holds the ceiling. It ends by itself, so a run that was
 * ended around it leaves no process behind for long.
 */
const STALLED_COMPILER = `setTimeout(() => {}, ${STALL_MS});\n`;

const planted = realpathSync(mkdtempSync(join(tmpdir(), "typecheck-")));

afterAll(() => {
  rmSync(planted, { force: true, recursive: true });
});

/**
 * A package under a name, with the files given by path and the compiler this repository
 * installs linked where the package would install its own. A file written under
 * `node_modules/typescript` stands in for that compiler, and nothing is linked.
 */
const plant = (name, files) => {
  const directory = join(planted, name);
  const written = { "package.json": JSON.stringify({ name, type: "module" }), ...files };

  for (const [path, text] of Object.entries(written)) {
    mkdirSync(dirname(join(directory, path)), { recursive: true });
    writeFileSync(join(directory, path), text);
  }

  if (!Object.keys(files).some((path) => path.startsWith("node_modules/typescript/"))) {
    mkdirSync(join(directory, "node_modules"));
    symlinkSync(
      join(ROOT, "node_modules", "typescript"),
      join(directory, "node_modules", "typescript"),
      "dir",
    );
  }

  return directory;
};

/**
 * Runs the script in a planted package, and answers its exit code and everything it printed. A
 * run that outlasts `ceilingMs` is ended there and answers no exit code.
 */
const check = (directory, ceilingMs = TWO_PROGRAMS_TIMEOUT_MS) => {
  const { status, stderr, stdout } = spawnSync(process.execPath, [SCRIPT], {
    cwd: directory,
    encoding: "utf8",
    env: { ...process.env, NO_COLOR: "1" },
    timeout: ceilingMs,
  });

  return { code: status, output: `${stdout}${stderr}` };
};

describe("a package's two programs", () => {
  it(
    "are each checked to their end: an error in the suites is printed beside one in the source",
    () => {
      const { code, output } = check(plant("both-fail", { ...CONFIGURATIONS, ...UNSOUND }));

      expect(code).toBe(1);
      // The source's error, which the first program prints and the second prints again.
      expect(output).toContain("src/value.ts(1,14): error TS2322");
      // The suite's error, which a chain that ended at the first program never reached.
      expect(output).toContain("src/value.test.ts(1,14): error TS2322");
      expect(output.trimEnd().split("\n").at(-1)).toBe(
        "typecheck: 2 programs checked, 2 failed (tsconfig.json, tsconfig.test.json)",
      );
    },
    TWO_PROGRAMS_TIMEOUT_MS,
  );

  it(
    "fail the run where the suites alone hold an error",
    () => {
      const { code, output } = check(
        plant("suites-fail", {
          ...CONFIGURATIONS,
          ...SOUND,
          "src/value.test.ts": UNSOUND["src/value.test.ts"],
        }),
      );

      expect(code).toBe(1);
      expect(output).not.toContain("src/value.ts(");
      expect(output.trimEnd().split("\n").at(-1)).toBe(
        "typecheck: 2 programs checked, 1 failed (tsconfig.test.json)",
      );
    },
    TWO_PROGRAMS_TIMEOUT_MS,
  );

  it(
    "pass the run where neither holds one, and say how many were checked",
    () => {
      expect(check(plant("sound", { ...CONFIGURATIONS, ...SOUND }))).toEqual({
        code: 0,
        output: "typecheck: 2 programs checked\n",
      });
    },
    TWO_PROGRAMS_TIMEOUT_MS,
  );

  it(
    "fail the run where a program's configuration is not on the disk, by its name",
    () => {
      // A package that lost its second configuration has suites nothing compiles. Read as a
      // program with no error, it would be the silence this script exists to end.
      const { code, output } = check(
        plant("no-suites", { ...SOUND, "tsconfig.json": CONFIGURATIONS["tsconfig.json"] }),
      );

      expect(code).toBe(1);
      expect(output.trimEnd().split("\n").at(-1)).toBe(
        "typecheck: 2 programs checked, 1 failed (tsconfig.test.json is not on the disk)",
      );
    },
    TWO_PROGRAMS_TIMEOUT_MS,
  );

  it(
    "are ended at the suite's ceiling where the compiler does not answer, with no exit code",
    () => {
      // The control of the ceiling. The spawn waits synchronously, so no timer of the suite
      // fires while it does: left to itself, this run ends once both stand-ins have, on the
      // exit code of two programs that passed.
      const { code, output } = check(
        plant("stalled", {
          ...CONFIGURATIONS,
          ...SOUND,
          "node_modules/typescript/bin/tsc": STALLED_COMPILER,
          "node_modules/typescript/package.json": JSON.stringify({
            bin: { tsc: "./bin/tsc" },
            name: "typescript",
          }),
        }),
        STALL_MS / 4,
      );

      expect(code).toBeNull();
      expect(output).not.toContain("typecheck:");
    },
    TWO_PROGRAMS_TIMEOUT_MS,
  );
});

describe("a package's `typecheck` script", () => {
  it("is the one that runs this script, and any other spelling is a fault that says so", () => {
    expect(typecheckFaultOf(TYPECHECK_SCRIPT)).toBeUndefined();

    // The chain every package was written with, and a script that names one program.
    for (const script of ["tsc --noEmit && tsc --noEmit -p tsconfig.test.json", "tsc --noEmit"]) {
      expect(typecheckFaultOf(script)).toBe(
        `\`typecheck\` is \`${script}\`, which does not run each of tsconfig.json and ` +
          "tsconfig.test.json to its end. Write it as `node ../../scripts/typecheck.mjs`",
      );
    }
  });

  it("names the two programs a summary counts", () => {
    expect(PROGRAMS).toEqual(["tsconfig.json", "tsconfig.test.json"]);
    expect(summaryOf(PROGRAMS.map((project) => ({ missing: false, passed: true, project })))).toBe(
      "typecheck: 2 programs checked",
    );
  });
});
