import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";

import ts from "@typescript/typescript6";
import { describe, expect, it, vi } from "vite-plus/test";

import { inDevelopment } from "./inDevelopment.js";

describe("inDevelopment", () => {
  it("answers false for a build marked as production", () => {
    vi.stubEnv("NODE_ENV", "production");

    expect(inDevelopment()).toBe(false);
  });

  it.each(["development", "test", "staging", ""])(
    "answers true for the mode %j, which is not production",
    (mode) => {
      vi.stubEnv("NODE_ENV", mode);

      expect(inDevelopment()).toBe(true);
    },
  );

  it("answers true where the mode is not stated", () => {
    vi.stubEnv("NODE_ENV", undefined);

    expect(inDevelopment()).toBe(true);
  });

  it("answers true where no `process` exists to read, the page with no build step", () => {
    vi.stubGlobal("process", undefined);
    const answer = inDevelopment();
    vi.unstubAllGlobals();

    expect(answer).toBe(true);
  });

  describe("in a page a bundler built, where no `process` exists", () => {
    /** What the compiled module hands back to the context it runs in. */
    interface CompiledModule {
      exports: { inDevelopment?: () => boolean };
    }

    /**
     * Compiles the module as a bundler's `define` leaves it, the member expression replaced by
     * the mode's literal, and calls it in a context that declares no `process` at all: a read of
     * the name there throws a ReferenceError, as it does in a browser.
     */
    const answerIn = (definedMode: string | undefined): boolean | undefined => {
      const source = readFileSync(join(import.meta.dirname, "inDevelopment.ts"), "utf8");
      const built =
        definedMode === undefined
          ? source
          : source.replaceAll("process.env.NODE_ENV", JSON.stringify(definedMode));
      const { outputText } = ts.transpileModule(built, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
      });
      const compiled: CompiledModule = { exports: {} };
      runInNewContext(outputText, { exports: compiled.exports, module: compiled });

      return compiled.exports.inDevelopment?.();
    };

    it("answers false where the define states production", () => {
      expect(answerIn("production")).toBe(false);
    });

    it.each(["development", "test", ""])("answers true where the define states %j", (mode) => {
      expect(answerIn(mode)).toBe(true);
    });

    it("answers true where nothing was defined, the read of an undeclared name caught", () => {
      expect(answerIn(undefined)).toBe(true);
    });
  });

  it("is published from the package root, where a package above this one reaches it", () => {
    const barrel = readFileSync(join(import.meta.dirname, "..", "index.ts"), "utf8");

    expect(barrel).toContain('export { inDevelopment } from "./rules/inDevelopment.js";');
  });
});
