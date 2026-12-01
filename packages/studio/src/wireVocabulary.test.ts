import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "@typescript/typescript6";
import { expect, it } from "vite-plus/test";

const SRC = dirname(fileURLToPath(import.meta.url));
const CLIENT = join(SRC, "..", "..", "client", "src");

/**
 * Where the probe is written, and it has to be inside the workspace.
 *
 * TypeScript resolves a bare specifier from the FILE's directory, not from the compiler's working
 * directory, so a probe in the system temp folder walks up to the filesystem root and reports both
 * packages missing: a red gate that says nothing about the types. The repository's own
 * `node_modules` is the one directory every tool here already ignores, so a leaked temp file
 * cannot redden lint or be collected as a suite.
 */
const SCRATCH = join(SRC, "..", "..", "..", "node_modules");

/**
 * A bare name this package and `@mountaya/client` both publish must mean the SAME type.
 *
 * The two packages describe one product through two contracts. `@mountaya/client` speaks REST at
 * its root (`"en"`, `"backcountry-skiing"`, `"info"`) while this package's analysis and search
 * surfaces wrap the Data API, which screams the same vocabularies: `"EN"`, `"BACKCOUNTRY_SKIING"`,
 * `"INFO"`. A consumer installs both, so a name that means one thing here and another there is a
 * type error they cannot act on: the message names a union they never wrote, in a package they
 * imported for something else.
 *
 * Sharing a name is NOT the defect and a rule forbidding it would be wrong. Almost every shared
 * name is the same type on purpose: `src/rules/types.ts` aliases the REST contract deliberately,
 * because `@mountaya/elements-react` and `@mountaya/studio-react` may not name the data family
 * even for a type, so the alias is the only spelling those packages have. What has to hold is
 * that the name means one thing, which is what this compiles.
 *
 * Names such as `ActivitySlug`, `Language` and `ZoneLevel` are ones a reader finds by accident
 * rather than by a gate: they carry their vocabulary in their name. The set is DERIVED from the
 * barrel rather than listed, so the next one arrives here as a failure instead of as somebody's
 * bug report.
 *
 * **This is the half that belongs with `src/rules/types.ts`.** `@mountaya/elements` keeps its
 * own copy of this guard for the names it declares; the studio's names are checkable only from
 * a program that sees this barrel and the client's both, and the two halves are the same walk
 * against the same client.
 */

/** parse reads a barrel syntax-only, which is all an export list needs. */
const parse = (path: string): ts.SourceFile =>
  ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.ESNext, true);

/**
 * exportedNames collects what a barrel publishes under a bare name.
 *
 * `export * from` is followed one hop, because `@mountaya/client`'s root reaches most of its
 * resource vocabulary that way and a walk that stopped at named exports would compare almost
 * nothing while looking thorough. `export * as X` contributes only `X`: a namespace is a single
 * name and cannot collide with a member of another one.
 */
const exportedNames = (file: string, root: string): Set<string> => {
  const out = new Set<string>();
  const source = parse(file);

  for (const statement of source.statements) {
    if (ts.isExportDeclaration(statement)) {
      const clause = statement.exportClause;

      if (clause !== undefined && ts.isNamedExports(clause)) {
        for (const element of clause.elements) {
          out.add(element.name.text);
        }
      } else if (clause !== undefined && ts.isNamespaceExport(clause)) {
        out.add(clause.name.text);
      } else if (
        clause === undefined &&
        statement.moduleSpecifier !== undefined &&
        ts.isStringLiteral(statement.moduleSpecifier)
      ) {
        const relative = statement.moduleSpecifier.text
          .replace(/^\.\//, "")
          .replace(/\.js$/, ".ts");
        for (const name of exportedNames(join(root, relative), root)) {
          out.add(name);
        }
      }

      continue;
    }

    const modifiers = ts.getModifiers(statement as ts.HasModifiers) ?? [];
    if (!modifiers.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)) {
      continue;
    }

    if (
      (ts.isTypeAliasDeclaration(statement) ||
        ts.isInterfaceDeclaration(statement) ||
        ts.isClassDeclaration(statement) ||
        ts.isFunctionDeclaration(statement) ||
        ts.isEnumDeclaration(statement)) &&
      statement.name !== undefined
    ) {
      out.add(statement.name.text);
    }

    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) {
          out.add(declaration.name.text);
        }
      }
    }
  }

  return out;
};

/**
 * The entries a consumer reaches these names through, and the specifier each is reached by.
 *
 * One entry, because one entry publishes wire aliases: the root re-exports `rules/types.ts`. The
 * others are a tool surface, a copy bundle, routing tables, an ephemeris and fixtures, and none
 * of them republishes a bare REST name; the per-entry floor below would report one that resolved
 * no shared name rather than pass over it.
 *
 * The list stays a list rather than collapsing to a constant, because the shape is what makes
 * adding the second entry a one-line change on the day one earns it.
 */
const ENTRIES = [{ barrel: join(SRC, "index.ts"), dir: SRC, specifier: "@mountaya/studio" }];

it("means the same thing as @mountaya/client wherever the two share a bare name", () => {
  const theirs = exportedNames(join(CLIENT, "index.ts"), CLIENT);

  // One name may be shared by both entries. It is probed once per entry, because the two are
  // separate declarations and only one of them may have drifted.
  const shared = ENTRIES.flatMap(({ barrel, dir, specifier }, index) =>
    [...exportedNames(barrel, dir)]
      .filter((name) => theirs.has(name))
      .sort()
      .map((name) => ({ alias: `_${index}_${name}`, name, specifier })),
  );

  // The anti-vacuity floor, and it is the whole reason this test can be trusted. Every assertion
  // below is driven by `shared`, so a derivation that silently resolved nothing (a moved barrel,
  // an `export *` form the walk does not know) would compile an empty probe and report green
  // having compared no types at all.
  //
  // The floor tracks the surface rather than the history: a floor left above the real count is a
  // test that fails for being small rather than for being wrong.
  expect(shared.length, "the barrel walk resolved almost nothing").toBeGreaterThan(20);

  // And each entry carries its own share, so an entry whose barrel stopped resolving cannot hide
  // behind the other one's count.
  for (const { specifier } of ENTRIES) {
    expect(
      shared.filter((entry) => entry.specifier === specifier).length,
      `${specifier} resolved no shared names`,
    ).toBeGreaterThan(5);
  }

  const probe = [
    ...ENTRIES.map(({ specifier }, index) => `import type * as Entry${index} from "${specifier}";`),
    'import type * as Client from "@mountaya/client";',
    "",
    // The standard both-ways identity check. Assignability alone is not enough: a union that
    // merely EXTENDS the other passes it in one direction, and a widened enum is exactly the
    // drift worth catching.
    "type Equals<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2",
    "  ? true",
    "  : false;",
    "type Assert<T extends true> = T;",
    "",
    ...shared.map(
      ({ alias, name, specifier }) =>
        `export type ${alias} = Assert<Equals<Entry${ENTRIES.findIndex((entry) => entry.specifier === specifier)}.${name}, Client.${name}>>;`,
    ),
  ].join("\n");

  const dir = mkdtempSync(join(SCRATCH, ".wire-vocabulary-"));
  try {
    const file = join(dir, "probe.ts");
    writeFileSync(file, `${probe}\n`);

    // Compiled from inside the workspace so both specifiers resolve through its links, and with
    // `--strict` because an identity check under a loose compiler is not one.
    execFileSync(
      "npx",
      [
        "tsc",
        "--noEmit",
        "--strict",
        // Without this the compiler refuses outright when a tsconfig sits beside the files named
        // on the command line (TS5112). The options are this command line's alone, and
        // --customConditions names the source condition: both specifiers resolve to the modules
        // the barrel walk above reads, so the names and the types compared are of one tree, and
        // the suite needs no build of either package.
        "--ignoreConfig",
        "--module",
        "esnext",
        "--target",
        "esnext",
        "--moduleResolution",
        "bundler",
        "--customConditions",
        "@mountaya/source",
        file,
      ],
      { cwd: join(SRC, ".."), encoding: "utf8", stdio: "pipe" },
    );
  } catch (error) {
    // What the compiler printed, read off the failed command's error: `execFileSync` attaches
    // the child's output to what it throws.
    const output =
      typeof error === "object" &&
      error !== null &&
      "stdout" in error &&
      typeof error.stdout === "string"
        ? error.stdout
        : "";

    // tsc reports a LINE, not the declaration on it, so the offending names are read back
    // out of the probe this test just wrote rather than out of the compiler's output, which
    // never echoes the declaration: a reader gets the names, not an empty list beside a line
    // number.
    const probeLines = probe.split("\n");
    const offenders = [...output.matchAll(/probe\.ts\((\d+),/g)]
      .map((match) => probeLines[Number(match[1]) - 1] ?? "")
      .map((line) => /export type _\d+_(\w+) =/.exec(line)?.[1])
      .filter((name): name is string => name !== undefined);

    expect
      .soft(
        offenders,
        "these names mean different things in @mountaya/studio and @mountaya/client. Carry " +
          "the wire vocabulary in the name (DataLanguage beside RestLanguage), " +
          `or make them one type:\n${output}`,
      )
      .toEqual([]);
    expect(output).toBe("");
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
  // This test's cost is a COMPILER RUN, not the arithmetic every other case in this package
  // does, and it type-checks the sources of the packages it compares with `skipLibCheck` off.
  // Alone it takes several seconds; sharing the machine with every other suite it can exceed the
  // five-second default and report a timeout, which reads as a vocabulary failure and is a
  // scheduling one. The budget is generous on purpose: a tight one here buys nothing but a
  // flake, since a genuine drift fails on `tsc`'s output rather than on the clock.
}, 120_000);
