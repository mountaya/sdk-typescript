import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";

import packageJson from "../package.json" with { type: "json" };

/**
 * What each entry point offers, held against what it is allowed to offer.
 *
 * `@mountaya/elements` runs a parity rule: its root barrel mirrors every renderer-free subpath,
 * so a name has two addresses on purpose. This package has the opposite arrangement and needs
 * the opposite rule: every subpath here is OPT-IN, and the root must not reach any of them.
 * `./strings` is the studio's whole copy bundle, `./agent` two generated routing tables,
 * `./time` an ephemeris: a consumer who wanted the rules a segment chain obeys should resolve
 * none of them, and the root barrel is the one file that can quietly undo that.
 */

const SRC = join(import.meta.dirname, ".");
const ROOT = join(SRC, "..");

/** The subpath entries, derived from `exports` rather than listed. */
const SUBPATHS = Object.keys(packageJson.exports)
  .filter((subpath) => subpath.startsWith("./") && !subpath.endsWith(".json"))
  .map((subpath) => subpath.slice(2));

/** parse reads a barrel into a SourceFile, syntax only, which is all an export list needs. */
const parse = (path: string): ts.SourceFile =>
  ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.ESNext, true);

/**
 * reExports returns every name a barrel re-exports from modules the predicate accepts, mapped to
 * whether the export is type-only. The flag is part of the answer: a name demoted from value to
 * type erases at runtime for exactly the consumers standing on that side, which is as breaking
 * as the name disappearing.
 */
const reExports = (
  source: ts.SourceFile,
  accepts: (specifier: string) => boolean,
): Record<string, boolean> => {
  const found: Record<string, boolean> = {};

  for (const statement of source.statements) {
    if (
      !ts.isExportDeclaration(statement) ||
      statement.moduleSpecifier === undefined ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      statement.exportClause === undefined ||
      !ts.isNamedExports(statement.exportClause) ||
      !accepts(statement.moduleSpecifier.text)
    ) {
      continue;
    }

    for (const element of statement.exportClause.elements) {
      found[element.name.text] = statement.isTypeOnly || element.isTypeOnly;
    }
  }

  return found;
};

/**
 * specifiersOf returns every module a barrel's statements name, in order: the `from` of an
 * `export` and the specifier of an `import`. Read off the parsed statements, because a specifier
 * a doc comment or a string spells is prose, and a walk over the text would count an example
 * beside the code it documents.
 */
const specifiersOf = (source: ts.SourceFile): string[] =>
  source.statements.flatMap((statement) =>
    (ts.isExportDeclaration(statement) || ts.isImportDeclaration(statement)) &&
    statement.moduleSpecifier !== undefined &&
    ts.isStringLiteral(statement.moduleSpecifier)
      ? [statement.moduleSpecifier.text]
      : [],
  );

/**
 * declarationBytes returns the size of a declaration file's text with every comment taken out.
 *
 * A comment sits in the trivia in front of a token and nowhere else, so the walk reads the
 * parser's tokens: the `//` of a template literal type and the comment markers a string spells
 * are inside a token and stay. A comment with its lines to itself goes with them, and one beside
 * code goes with the white space that set it apart, so a declaration weighs the same documented
 * and bare.
 */
const declarationBytes = (path: string, text: string): number => {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.ESNext, true);
  const comments: Array<{ end: number; start: number }> = [];
  let tokenEnd = 0;

  const visit = (node: ts.Node): void => {
    const children = node.getChildren(source).filter((child) => !ts.isJSDoc(child));
    if (children.length > 0) {
      for (const child of children) {
        visit(child);
      }
      return;
    }

    // Between two tokens there is white space and there are comments, and nothing else.
    const start = Math.max(tokenEnd, node.getStart(source));
    for (const match of text.slice(tokenEnd, start).matchAll(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g)) {
      comments.push({
        end: tokenEnd + match.index + match[0].length,
        start: tokenEnd + match.index,
      });
    }
    tokenEnd = Math.max(tokenEnd, node.end);
  };

  visit(source);

  let code = "";
  let from = 0;

  for (const { end, start } of comments) {
    const lineStart = text.lastIndexOf("\n", start - 1) + 1;
    const lineBreak = text.indexOf("\n", end);
    const lineEnd = lineBreak === -1 ? text.length : lineBreak;
    const opensLine = lineStart >= from && /^[ \t]*$/.test(text.slice(lineStart, start));
    const closesLine = /^[ \t\r]*$/.test(text.slice(end, lineEnd));

    if (opensLine && closesLine) {
      // Its own lines: the indentation in front of it and the line break behind it go too.
      code += text.slice(from, lineStart);
      from = lineBreak === -1 ? text.length : lineBreak + 1;
    } else {
      code += closesLine ? text.slice(from, start).trimEnd() : text.slice(from, start);
      from = end;
    }
  }

  return Buffer.byteLength(code + text.slice(from));
};

describe("@mountaya/studio barrel parity", () => {
  it("reads a barrel's specifiers off its statements, and none a comment or a string spells", () => {
    const barrel = ts.createSourceFile(
      "index.ts",
      [
        "/**",
        " * The root entry. A handler is reached through an entry of its own:",
        " *",
        ' *     import { ToolBus } from "./bus/handlers/toolBus.js";',
        " */",
        'export { chain } from "./segments/rules/chain.js";',
        'export type { Chain } from "./segments/rules/types.js";',
        'import "./polyfill.js";',
        `export const hint = 'export { x } from "./strings/rules/x.js"';`,
      ].join("\n"),
      ts.ScriptTarget.ESNext,
      true,
    );

    expect(specifiersOf(barrel)).toEqual([
      "./segments/rules/chain.js",
      "./segments/rules/types.js",
      "./polyfill.js",
    ]);
  });

  it("measures a declaration file without its comments", () => {
    const bare = [
      `type Scheme = \`https://\${string}\`;`,
      'declare const marker: "/* not a comment */";',
      "interface Options {",
      "    retries: number;",
      "}",
      "export { type Options, type Scheme, marker };",
      "",
    ].join("\n");
    const documented = [
      "/** A URL a client may call. */",
      `type Scheme = \`https://\${string}\`;`,
      "/**",
      " * A marker, documented at length: a sentence written here weighs nothing below.",
      " */",
      'declare const marker: "/* not a comment */";',
      "interface Options {",
      "    /** How many times a refused call is sent again. */",
      "    retries: number; // three by default",
      "}",
      "export { type Options, type Scheme, marker };",
      "",
    ].join("\n");

    // The control: a text with no comment in it measures what it is.
    expect(declarationBytes("index.d.ts", bare)).toBe(Buffer.byteLength(bare));
    expect(declarationBytes("index.d.ts", documented)).toBe(Buffer.byteLength(bare));
  });

  it("publishes a barrel for every subpath, and a subpath for every barrel", () => {
    // The derivation's control. A manifest entry with no barrel fails the build; a barrel with
    // no manifest entry is a file nobody can import, which nothing else reports.
    expect(SUBPATHS.length).toBeGreaterThan(4);
    for (const subpath of SUBPATHS) {
      expect(existsSync(join(SRC, subpath, "index.ts")), subpath).toBe(true);
    }
  });

  it.each(SUBPATHS)("keeps the %s barrel a pure list of named re-exports", (subpath) => {
    // The parity below reads named re-export declarations and nothing else, so a local
    // declaration or an `export *` slipped into a barrel would be invisible to it. Holding a
    // barrel to named re-exports keeps every gate's read complete, and it keeps the barrel a
    // list a reader can scan rather than a module with behaviour of its own.
    const source = parse(join(SRC, subpath, "index.ts"));

    for (const statement of source.statements) {
      if (ts.isImportDeclaration(statement)) {
        continue;
      }

      expect(
        ts.isExportDeclaration(statement),
        `${subpath}: ${ts.SyntaxKind[statement.kind]}`,
      ).toBe(true);
      const declaration = statement as ts.ExportDeclaration;
      expect(declaration.moduleSpecifier, `${subpath}: a local export`).toBeDefined();
      expect(
        declaration.exportClause !== undefined && ts.isNamedExports(declaration.exportClause),
        `${subpath}: an export * form`,
      ).toBe(true);
    }
  });

  it.each(SUBPATHS)("keeps %s off the root barrel, because reaching it is opting in", (subpath) => {
    // The rule this file exists for. Every subpath here is opt-in, so the moment one name is
    // mirrored on the root, every consumer of `@mountaya/studio` resolves a bundle they never
    // asked for (the whole copy bundle, two generated routing tables, an ephemeris) and
    // nothing about that failure names this file.
    //
    // Asserted on the specifier PREFIX rather than on a name list, because a re-export added
    // under a rename would still pull the module in. What must be empty is the set of root
    // re-export declarations pointing into the subpath's tree, whatever they are called.
    const root = parse(join(SRC, "index.ts"));

    expect(reExports(root, (specifier) => specifier.startsWith(`./${subpath}/`))).toEqual({});
  });

  it("keeps the tool handlers off the root barrel", () => {
    // The opt-in rule above is a PREFIX rule, and it cannot see this one. The handlers live in
    // `<domain>/handlers/` beside the rules and stores of the domain they serve, which is the
    // layout working, so a root re-export of one points at `./itinerary/handlers/…` and matches
    // no subpath prefix at all.
    //
    // What it would cost is the whole reason `./handlers` is an entry: the handler graph reaches
    // every store, every contract and the REST adapter, so one convenient root re-export puts
    // all of it on the path of a consumer who wanted a segment chain's rules.
    const offenders = specifiersOf(parse(join(SRC, "index.ts"))).filter((specifier) =>
      /^\.\/.*\/handlers\//.test(specifier),
    );

    expect(offenders).toEqual([]);

    // The control: `./handlers` DOES re-export from exactly those paths, so an empty list above
    // is a fact about the root rather than a pattern that matches nothing.
    const handlers = specifiersOf(parse(join(SRC, "handlers", "index.ts")));

    expect(
      handlers.filter((specifier) => /\/handlers\//.test(specifier)).length,
      "the handlers barrel re-exports nothing from a handlers directory; is the pattern right?",
    ).toBeGreaterThan(0);
  });

  it("keeps the engines off the root barrel", () => {
    // The twin of the rule above, blind spot included: an engine lives in `<domain>/engines/`
    // beside the rules it drives, so a root re-export of one points at `./itinerary/engines/…`
    // and matches no subpath prefix, which leaves the opt-in rule unable to see it.
    //
    // What it would cost is the reason `./engines` is an entry: an engine carries a client, a
    // timer and a lifecycle, and one convenient root re-export puts them, with every declaration
    // they name, on the path of a consumer who wanted a segment chain's rules.
    const offenders = specifiersOf(parse(join(SRC, "index.ts"))).filter((specifier) =>
      /^\.\/.*\/engines\//.test(specifier),
    );

    expect(offenders).toEqual([]);

    // The control: `./engines` DOES re-export from exactly those paths, so an empty list above
    // is a fact about the root rather than a pattern that matches nothing.
    const engines = specifiersOf(parse(join(SRC, "engines", "index.ts")));

    expect(
      engines.filter((specifier) => /\/engines\//.test(specifier)).length,
      "the engines barrel re-exports nothing from an engines directory; is the pattern right?",
    ).toBeGreaterThan(0);
  });

  it("publishes a name under one kind wherever two entries share it", () => {
    // A name demoted from value to type on one entry erases at runtime for exactly the consumers
    // standing on that side, which is as breaking as the name disappearing. Two entries may both
    // publish a name (that is what a root barrel is for), but they may not disagree about what
    // it is.
    const byEntry = ["", ...SUBPATHS].map((subpath) => ({
      names: reExports(parse(join(SRC, subpath, "index.ts")), () => true),
      subpath: subpath || ".",
    }));
    const seen = new Map<string, { kind: boolean; subpath: string }>();
    const conflicts: string[] = [];

    for (const { names, subpath } of byEntry) {
      for (const [name, kind] of Object.entries(names)) {
        const first = seen.get(name);
        if (first === undefined) {
          seen.set(name, { kind, subpath });
          continue;
        }
        if (first.kind !== kind) {
          conflicts.push(`${name}: ${first.subpath} says ${first.kind}, ${subpath} says ${kind}`);
        }
      }
    }

    expect(conflicts).toEqual([]);

    // The control, and it is doing more than usual here. No name is on two entries: every
    // subpath is opt-in and the root mirrors none of them, so the comparison above is empty and
    // would pass whatever it was asked. What the floor proves is that the walk still reads the
    // barrels, so the rule engages on the day a name does appear twice rather than on the day
    // somebody remembers this file.
    expect(seen.size).toBeGreaterThan(100);
  });

  /**
   * The root's declaration file, and the ceiling it may not pass.
   *
   * A RATCHET rather than a budget: the number is the smallest whole thousand that clears the
   * file as built, and the rule is that it does not grow. A consumer of a STUDIO type-checks
   * this file and pays for it legitimately; the ceiling keeps that cost tied to what the
   * surface publishes.
   *
   * Measured on the built file rather than the source, because what a consumer resolves is
   * `dist/index.d.ts`, and with its comments taken out (`declarationBytes`): the file carries
   * every doc comment of the surface, so a ceiling over all of it is spent on prose, and a
   * sentence added to a docblock fails a rule that is about declarations. Raw bytes rather than
   * gzipped: a type checker reads the file, it does not decompress it.
   *
   * Lower it when it drops, which is the ratchet working. Raise it only for a name the root is
   * meant to publish, and read the rise first:
   *
   * - A rule that comes down from `@mountaya/studio-react` is a transfer when the package above
   *   declared it, and growth when it was private to a hook or a component there, since a
   *   decision written inside one emits no declaration. Most of the growth is the doc comment
   *   stating the rule's contract.
   * - the declaration bundler decides where a shared definition lands. A name an entry of
   *   `./engines` names too is declared in a chunk both entries import, which this ceiling does
   *   not see, and a definition can move between this file and a chunk with no exported name
   *   changing. A jump with no new name behind it is the bundler moving a chunk.
   * - `find dist -name '*.d.ts'` summed over the package, and over `@mountaya/studio-react` for a
   *   move between the two, tells a transfer from growth in one command. A rise here that no
   *   fall elsewhere matches is growth.
   *
   * A re-export of `@mountaya/elements` buys a second address for a type a consumer type-checks
   * either way: the studio's own declarations inline whatever they MENTION, so dropping one
   * barely moves this number, and the reason to drop it is never the bytes.
   */
  const ROOT_DECLARATION_CEILING_BYTES = 92_000;

  it("keeps the root declaration file under its recorded ceiling", () => {
    const declaration = join(ROOT, "dist", "index.d.ts");

    // The suite runs after `build` in the task graph. On its own, an absent artifact is reported as
    // exactly that rather than as a passing rule: the failure mode a size gate cannot afford,
    // since "the file is not there" and "the file is small" are the same number.
    expect(existsSync(declaration), "dist/index.d.ts is missing: run the build first").toBe(true);

    const bytes = declarationBytes(declaration, readFileSync(declaration, "utf8"));

    expect(
      bytes,
      `dist/index.d.ts is ${bytes} bytes without its comments, over the recorded ceiling of ` +
        `${ROOT_DECLARATION_CEILING_BYTES}`,
    ).toBeLessThanOrEqual(ROOT_DECLARATION_CEILING_BYTES);
  });

  it("re-exports no module the root has no business carrying", () => {
    // The ceiling above says the root's declarations may not GROW. This says what they may be
    // made of, and it is the half that fails first: a ceiling is a number someone can raise,
    // while a domain that does not belong on the root is an argument someone has to make.
    //
    // The list is the DOMAINS, derived from the tree rather than written out, because that is
    // the unit the layout is organised in, and every directory with an entry point of its own is
    // what must never appear. A domain added later is covered the day it exists.
    const domains = new Set(
      specifiersOf(parse(join(SRC, "index.ts"))).flatMap((specifier) => {
        const domain = /^\.\/([^/]+)\//.exec(specifier)?.[1];

        return domain === undefined ? [] : [domain];
      }),
    );

    // A scan that read nothing would agree with any claim at all.
    expect(domains.size).toBeGreaterThan(8);
    expect([...domains].filter((domain) => SUBPATHS.includes(domain)).sort()).toEqual([]);
  });

  it("names every entry in the manifest the same way `typesVersions` does", () => {
    // Two maps of the same fact, and the one that goes stale is silent: `typesVersions` is what a
    // `moduleResolution: "node"` consumer reads, so a subpath missing from it resolves to `any`
    // for them and to the right types for everyone else.
    expect(Object.keys(packageJson.typesVersions["*"]).sort()).toEqual([...SUBPATHS].sort());
    for (const [subpath, paths] of Object.entries(packageJson.typesVersions["*"])) {
      expect(paths, subpath).toEqual([`./dist/${subpath}/index.d.ts`]);
    }
  });
});
