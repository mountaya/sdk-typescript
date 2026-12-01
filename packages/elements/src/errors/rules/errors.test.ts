// @vitest-environment happy-dom

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, it } from "vite-plus/test";

import {
  MountayaElementsError as errorFromRoot,
  MountayaElementsForbiddenError as forbiddenFromRoot,
  MountayaElementsNotFoundError as notFoundFromRoot,
  MountayaElementsRejectionError as rejectionFromRoot,
  errorFrom as wrapFromRoot,
} from "../../index.js";
import {
  errorFrom,
  MountayaElementsError,
  MountayaElementsForbiddenError,
  MountayaElementsNotFoundError,
  MountayaElementsRejectionError,
} from "./errors.js";

/**
 * The family's contract is `instanceof` plus `name`, and both are worth pinning: the
 * subclass chain is what a consumer narrows on, and the name is what a stack trace and a
 * test failure lead with. happy-dom because the root-barrel identity check below imports the
 * package root, which brings the renderer's module graph with it.
 */

/** sourceFiles walks a directory for the .ts modules a declaration could live in. */
const sourceFiles = (dir: string, acc: string[] = []): string[] => {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      sourceFiles(path, acc);
      continue;
    }

    if (/\.ts$/.test(entry) && !/\.test\.ts$/.test(entry)) {
      acc.push(path);
    }
  }

  return acc;
};

describe("the error family", () => {
  it("chains instanceof from the subclass through the base to Error", () => {
    const notFound = new MountayaElementsNotFoundError("gone");

    expect(notFound).toBeInstanceOf(MountayaElementsNotFoundError);
    expect(notFound).toBeInstanceOf(MountayaElementsError);
    expect(notFound).toBeInstanceOf(Error);
  });

  it("reports the concrete class in `name`, not the base that holds the constructor", () => {
    // Each class states its own name as a LITERAL. `new.target.name` makes this test pass
    // without the restatement and is wrong in a published package: a class name is an
    // identifier and a consumer's production bundler renames identifiers, so the assertion
    // below holds here and meets `name: "a"` in their build. "reads no name off the constructor
    // anywhere in the package" below is the guard on the spelling itself.
    expect(new MountayaElementsError("misuse").name).toBe("MountayaElementsError");
    expect(new MountayaElementsNotFoundError("gone").name).toBe("MountayaElementsNotFoundError");

    // Own properties, so the names survive serialization to an error tracker.
    expect(Object.hasOwn(new MountayaElementsNotFoundError("gone"), "name")).toBe(true);
  });

  it("reads no name off the constructor anywhere in the package", () => {
    // Comments are stripped FIRST: the docblock on `MountayaElementsError` quotes the very
    // spelling this rule forbids, in order to explain why. Matching the raw file reports the
    // explanation as the offence.
    const src = import.meta.dirname;
    const code = sourceFiles(src).map((file) => ({
      file,
      source: readFileSync(file, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/(^|[^:])\/\/.*$/gm, "$1"),
    }));

    // The strip's own control: a stripper that ate the file would report a clean package
    // having read nothing.
    expect(
      code.some(({ source }) => source.includes("class MountayaElementsError extends Error")),
    ).toBe(true);

    expect(
      code
        .filter(({ source }) => /new\.target/.test(source))
        .map(({ file }) => relative(src, file))
        .sort(),
    ).toEqual([]);
  });

  it("carries a cause through the standard channel", () => {
    // The standard `Error.cause` rather than a field of our own, so every tool that already
    // unwraps a chained error (Node's inspector, test reporters) finds it untaught.
    const cause = new Error("the original");

    expect(new MountayaElementsError("wrapped", { cause }).cause).toBe(cause);
  });

  it("is published from the package root", () => {
    // Identity, not shape: a re-declared twin would satisfy every structural check while
    // `instanceof` across the two copies answered false.
    expect(errorFromRoot).toBe(MountayaElementsError);
    expect(forbiddenFromRoot).toBe(MountayaElementsForbiddenError);
    expect(notFoundFromRoot).toBe(MountayaElementsNotFoundError);
    expect(rejectionFromRoot).toBe(MountayaElementsRejectionError);
    expect(wrapFromRoot).toBe(errorFrom);
  });
});

describe("MountayaElementsForbiddenError", () => {
  it("is of the family, under a name of its own, and carries no status since nothing answered", () => {
    // A caller tells it from the API's 403 by its class and reports both alike; a status would
    // claim a response this package never received.
    const error = new MountayaElementsForbiddenError("No lock is asked for.");

    expect(error).toBeInstanceOf(MountayaElementsError);
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("MountayaElementsForbiddenError");
    expect(Object.hasOwn(error, "name")).toBe(true);
    expect(error).not.toHaveProperty("status");
  });
});

describe("MountayaElementsRejectionError", () => {
  it("is of the family, under a name of its own, with the value caught as its cause", () => {
    const cause = { code: 4 };
    const error = new MountayaElementsRejectionError("The read rejected.", { cause });

    expect(error).toBeInstanceOf(MountayaElementsError);
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("MountayaElementsRejectionError");
    expect(Object.hasOwn(error, "name")).toBe(true);
    expect(error.cause).toBe(cause);
  });
});

describe("errorFrom", () => {
  it("answers an Error as it was caught, whatever its class", () => {
    const caught = new RangeError("out of range");

    expect(errorFrom(caught, "The read failed.")).toBe(caught);
  });

  it("wraps a value that is no Error, keeps it as the cause and prints it after the sentence", () => {
    const wrapped = errorFrom({ code: 4 }, "The device location request rejected.");

    expect(wrapped).toBeInstanceOf(MountayaElementsRejectionError);
    expect(wrapped.cause).toEqual({ code: 4 });
    expect(wrapped.message).toBe(
      'The device location request rejected. It rejected or threw with {"code":4}, which is ' +
        "no Error and is this error's cause.",
    );
  });

  it("wraps undefined, null and a string, each as its own cause", () => {
    expect(errorFrom(undefined, "The hook failed.").message).toContain("with undefined,");
    expect(Object.hasOwn(errorFrom(undefined, "The hook failed."), "cause")).toBe(true);
    expect(errorFrom(null, "The hook failed.").cause).toBeNull();
    expect(errorFrom("offline", "The hook failed.").message).toContain('with "offline",');
  });

  it("wraps a value no string can be made of, where String() throws in its place", () => {
    const bare: object = Object.create(null);
    const hostile = {
      toString: (): never => {
        throw new Error("no string of me");
      },
    };

    expect(() => String(bare)).toThrow(TypeError);
    expect(errorFrom(bare, "The hook failed.").cause).toBe(bare);
    expect(errorFrom(hostile, "The hook failed.").cause).toBe(hostile);
    expect(errorFrom(hostile, "The hook failed.")).toBeInstanceOf(MountayaElementsRejectionError);
  });

  it("reads an Error of another realm as the Error it is", () => {
    // An error thrown inside an iframe is no instance of this window's `Error`, and is an
    // Error all the same: wrapped, its own name and stack would sit one level down.
    const frame = document.createElement("iframe");
    document.body.append(frame);
    const foreign = frame.contentWindow as (Window & { Error: ErrorConstructor }) | null;
    const caught: unknown = foreign === null ? new Error("x") : new foreign.Error("from a frame");
    frame.remove();

    expect(errorFrom(caught, "The read failed.")).toBe(caught);
  });
});
