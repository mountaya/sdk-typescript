import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import ts from "@typescript/typescript6";
import { describe, expect, it } from "vitest";

/**
 * What the entry points must and must not have in common.
 *
 * The browser entry is not a second package; it is the default one with the secret-key
 * credential taken away. That makes it a NARROWING, and a narrowing is only trustworthy if
 * every difference is deliberate. A name that quietly stops being exported here is a consumer
 * standing at the entry point built for them, concluding the package does not have the thing,
 * and the two entries are two hand-written lists, so nothing about the language prevents it.
 *
 * The barrels are parsed with the TypeScript compiler rather than matched with a regular
 * expression: `export type { … }`, a per-specifier `type` modifier and an `as` rename all read
 * wrong to a pattern, and the compiler reads them the way a consumer's compiler will.
 */

const SRC = import.meta.dirname;

/**
 * The names the ROOT publishes that the browser entry deliberately withholds: what takes one of
 * the two secrets a page must never hold.
 *
 * The first three are the secret key, seen from three angles. `SecretCredential` is the shape a
 * secret key is passed as; `Credential` is the union that contains it, so exporting the union
 * would hand back what the narrowing just removed; and `ClientOptions` carries `credential:
 * Credential`, which is why the browser entry declares `BrowserClientOptions` instead.
 *
 * The other two are a webhook endpoint's signing secret: `constructWebhookEvent` takes one, so it
 * runs where a delivery arrives, on a server, and its options go with it. The event's type and the
 * error a refused delivery throws hold no secret, and both entries publish them, as they publish
 * every class of the family. Anything else absent here is an omission rather than a decision.
 */
const WITHHELD_FROM_BROWSER = [
  "ClientOptions",
  "ConstructWebhookEventOptions",
  "Credential",
  "SecretCredential",
  "constructWebhookEvent",
];

/**
 * The names the BROWSER entry adds, which is exactly the narrowed options type.
 *
 * Listed rather than derived because a second entry-point-only name is a claim that the browser
 * build has an API of its own, and it does not. It has one type that says what it refuses.
 */
const BROWSER_ONLY = ["BrowserClientOptions"];

/**
 * `./events` is opt-in, and the root reaching NOTHING under it is the property that makes it so.
 *
 * The SSE reader is a parser, a buffer bound and a stream opener: small, but reached only by a
 * caller who actually streams. Mirroring it onto the root would put it in the graph of every
 * consumer who ever made one request, for a capability most of them never use. So parity here
 * would be the bug, and the assertion inverts: the root and the browser entry must be free of it.
 */
const OPT_IN_ENTRY = "./events";

/** parse reads a module into a SourceFile: syntax only, which is all an export list needs. */
const parse = (path: string): ts.SourceFile =>
  ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.ESNext, true);

/**
 * exportedNames returns every name a module publishes, mapped to whether it is type-only.
 *
 * The flag is part of the parity: a name demoted from value to type on one side erases at
 * runtime for exactly the consumers standing on that side, which is as breaking as the name
 * disappearing. `export * from` and `export * as ns from` are namespace re-exports rather than
 * names, and are compared separately below by their module specifier.
 */
const exportedNames = (path: string): Record<string, "type" | "value"> => {
  const names: Record<string, "type" | "value"> = {};

  for (const statement of parse(path).statements) {
    if (ts.isExportDeclaration(statement) && statement.exportClause !== undefined) {
      if (!ts.isNamedExports(statement.exportClause)) {
        continue;
      }

      for (const element of statement.exportClause.elements) {
        names[element.name.text] = statement.isTypeOnly || element.isTypeOnly ? "type" : "value";
      }

      continue;
    }

    if (!ts.canHaveModifiers(statement)) {
      continue;
    }

    const exported = (ts.getModifiers(statement) ?? []).some(
      (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
    );
    if (!exported) {
      continue;
    }

    const kind =
      ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)
        ? "type"
        : "value";

    // A name declared both ways (the browser entry's `MountayaTransport` is a type alias and a
    // constructor) is a value, whichever declaration comes first: a consumer can call it.
    const record = (name: string): void => {
      names[name] = names[name] === "value" ? "value" : kind;
    };

    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        record(declaration.name.getText());
      }
    } else if (
      (ts.isClassDeclaration(statement) ||
        ts.isFunctionDeclaration(statement) ||
        ts.isInterfaceDeclaration(statement) ||
        ts.isTypeAliasDeclaration(statement)) &&
      statement.name !== undefined
    ) {
      record(statement.name.text);
    }
  }

  return names;
};

/** namespaceExports returns the `export * [as ns] from "…"` specifiers a module carries. */
const namespaceExports = (path: string): string[] =>
  parse(path)
    .statements.filter(
      (statement) =>
        ts.isExportDeclaration(statement) &&
        statement.exportClause === undefined &&
        statement.moduleSpecifier !== undefined,
    )
    .concat(
      parse(path).statements.filter(
        (statement) =>
          ts.isExportDeclaration(statement) &&
          statement.exportClause !== undefined &&
          ts.isNamespaceExport(statement.exportClause),
      ),
    )
    .map((statement) =>
      ts.isExportDeclaration(statement) && statement.moduleSpecifier !== undefined
        ? (statement.moduleSpecifier as ts.StringLiteral).text
        : "",
    )
    .sort();

const root = exportedNames(join(SRC, "index.ts"));
const browser = exportedNames(join(SRC, "browser.ts"));
const events = exportedNames(join(SRC, "events", "index.ts"));

describe("@mountaya/client barrel parity", () => {
  it("read three real barrels", () => {
    // The positive control every assertion below rests on. A parser that returned nothing (a
    // renamed file, a syntax shape it does not walk) would make each of them pass over an
    // empty set, which is how a parity gate goes quiet at full strength.
    expect(Object.keys(root).length).toBeGreaterThan(30);
    expect(Object.keys(browser).length).toBeGreaterThan(30);
    expect(Object.keys(events).length).toBeGreaterThan(5);
  });

  it("withholds exactly the credential names from the browser entry", () => {
    // The case this test exists for is `boundFetch`: a helper exported precisely BECAUSE calling
    // `fetch` through a local binding throws "Illegal invocation" in browsers. Left out of the
    // browser entry point, nothing fails: a browser consumer opening their own stream simply cannot
    // reach the resolution the transport uses, and meets the error the helper exists to prevent.
    const missing = Object.keys(root)
      .filter((name) => !(name in browser))
      .sort();

    expect(missing).toEqual(WITHHELD_FROM_BROWSER);
  });

  it("adds exactly the narrowed options type in the browser entry", () => {
    const added = Object.keys(browser)
      .filter((name) => !(name in root))
      .sort();

    expect(added).toEqual(BROWSER_ONLY);
  });

  it("keeps every shared name at the same value-or-type kind", () => {
    const demoted = Object.keys(root)
      .filter((name) => name in browser && root[name] !== browser[name])
      .map((name) => `${name}: root ${root[name]}, browser ${browser[name]}`);

    expect(demoted).toEqual([]);
  });

  it("re-exports the same modules by namespace from both entries", () => {
    // The named lists above miss `export * as tiles from …` entirely, and a namespace is how
    // most of this package's surface is published. A namespace present on one entry and not the
    // other is the same defect one shape further out.
    expect(namespaceExports(join(SRC, "browser.ts"))).toEqual(
      namespaceExports(join(SRC, "index.ts")),
    );
  });

  it("keeps the opt-in stream reader out of both mirrored entries", () => {
    const leaked = Object.keys(events).filter((name) => name in root || name in browser);

    expect(leaked, `${OPT_IN_ENTRY} is opt-in; mirroring it makes it mandatory`).toEqual([]);
  });

  it("keeps Biome's star-export exemption pointed at exactly the files that use one", () => {
    // `performance/noReExportAll` is on for the repository, and off for these two files alone.
    //
    // The rule reads `export * as ns from` as a barrel star export. It is not one here: those
    // namespaces (`data`, `rest`, `tiles`, `DataSelection`) ARE this package's published surface,
    // the shape `namespaces.test.ts` asserts and the thing a caller reaches for as
    // `mountaya.data.directions`. What they cost a consumer is MEASURED, by
    // `scripts/bundle-size.test.mjs`, rather than guessed at by a lint rule.
    //
    // `biome.json` is strict JSON and cannot carry that reasoning, which is why it is here, and
    // here it is more than a comment: a third file growing a star export fails this, so the
    // exemption cannot quietly become the rule.
    const config = JSON.parse(readFileSync(join(SRC, "..", "..", "..", "biome.json"), "utf8")) as {
      overrides: { includes: string[]; linter?: { rules?: { performance?: unknown } } }[];
    };
    const exempted = config.overrides
      .filter((override) => override.linter?.rules?.performance !== undefined)
      .flatMap((override) => override.includes)
      .sort();

    const starExports = ["index.ts", "browser.ts"]
      .filter((barrel) => /^export (type )?\* /m.test(readFileSync(join(SRC, barrel), "utf8")))
      .map((barrel) => `packages/client/src/${barrel}`)
      .sort();

    expect(exempted).toEqual(starExports);
  });

  it("gives every entry point in the manifest a barrel this suite reads", () => {
    // Derived from `exports`, so an entry point cannot join the package without joining this. A
    // hand-kept list narrows silently: the added entry ships ungated and the gate goes on passing
    // over the ones it knows about.
    const manifest = JSON.parse(readFileSync(join(SRC, "..", "package.json"), "utf8")) as {
      exports: Record<string, unknown>;
    };
    const entries = Object.keys(manifest.exports)
      .filter((subpath) => subpath !== "./package.json")
      .sort();

    expect(entries).toEqual([".", "./browser", OPT_IN_ENTRY]);
  });
});

describe("the barrel reader", () => {
  it("reads a name declared as a type and a value as a value, in either order", () => {
    // The browser entry declares `MountayaTransport` as both, and the parity above compares
    // kinds: a reader that kept whichever declaration came last would pass or fail on the order
    // the two are written in.
    const dir = mkdtempSync(join(tmpdir(), "barrel-parity-"));

    try {
      const valueLast = join(dir, "valueLast.ts");
      const valueFirst = join(dir, "valueFirst.ts");
      writeFileSync(valueLast, "export type Pair = number;\nexport const Pair = 1;\n");
      writeFileSync(valueFirst, "export const Pair = 1;\nexport type Pair = number;\n");

      expect(exportedNames(valueLast)).toEqual({ Pair: "value" });
      expect(exportedNames(valueFirst)).toEqual({ Pair: "value" });
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
});
