import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";

import { checkerOptions } from "../source/lint-naming.mjs";

/**
 * Every word of the studio's copy is read by a surface.
 *
 * `StudioStrings` is published, so a consumer overrides any key it names. A key no module reads
 * is a sentence nobody meets: an override of it changes nothing on screen, and a translator goes
 * on maintaining it. The readers are the rules of `@mountaya/studio` and the surfaces of
 * `@mountaya/studio-react`, so the rule spans two packages and is held here, at the root: a
 * suite of one package that read the other's sources would replay a cached pass the day only
 * the other one changed.
 *
 * ## How a read is found
 *
 * Through the type checker, not by a search for the key's spelling. `StudioStrings` is derived
 * from the English bundle, so every member of it is declared by one property of that object, and
 * a read of a member anywhere in the two packages resolves to that property: `words.search.empty`,
 * `copy["empty"]`, `const { empty } = words.search`, through whatever alias, scope or parameter
 * the value reached the reader by. A word spelled like a key on another object resolves to
 * another declaration and reads nothing.
 *
 * A part of the copy taken whole is read whole, because what it is then read for is not in the
 * syntax: indexed by a value (`labels[kind]`), spread, or handed to something typed more loosely
 * than the copy (`Object.values`, another package's bundle). Every leaf under it counts as read.
 * The bundle itself is the exception: it is handed whole to the provider and scoped by section
 * name, which is plumbing and reads no word.
 *
 * ## What it does not check
 *
 * - That a key a module reads is one a surface renders: a value read and dropped is read.
 * - The French bundle, which `studioCopy.test.ts` holds to the English one key by key.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");

/** The module that declares the copy, and the binding it is declared under. */
const BUNDLE = "packages/studio/src/strings/rules/en.ts";
const BUNDLE_NAME = "enStrings";

/** The bundles, which state every key and read none. */
const BUNDLES = [BUNDLE, "packages/studio/src/strings/fr/rules/fr.ts"];

/** The two packages whose modules read the copy. */
const READERS = ["packages/studio/src", "packages/studio-react/src"];

/**
 * How long the walk may take. It builds one program over both packages, a few seconds alone and
 * more beside the other suites.
 */
const COPY_SCAN_TIMEOUT_MS = 120_000;

/** The expression under the wrappers that change how a value is typed and never what it is. */
const unwrapped = (node) => {
  let current = node;

  while (
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isParenthesizedExpression(current)
  ) {
    current = current.expression;
  }

  return current;
};

/** The name a property of an object literal is written under, without its quotes. */
const keyOf = (property) =>
  ts.isStringLiteralLike(property.name) ? property.name.text : property.name.getText();

/** The modules a walk reads under `readers`: hand-written TypeScript that is no suite. */
const readerModules = (root, readers) =>
  readers.flatMap((directory) =>
    readdirSync(join(root, directory), { encoding: "utf8", recursive: true })
      .filter(
        (path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path) && !path.endsWith(".gen.ts"),
      )
      .map((path) => join(root, directory, path)),
  );

/** The object literal the module `source` binds to `name`, which is the copy. */
const copyLiteral = (source, name) => {
  const declaration = source?.statements
    .filter(ts.isVariableStatement)
    .flatMap((statement) => statement.declarationList.declarations)
    .find((each) => each.name.getText(source) === name);
  const copy =
    declaration?.initializer === undefined ? undefined : unwrapped(declaration.initializer);

  return copy !== undefined && ts.isObjectLiteralExpression(copy) ? copy : undefined;
};

/** The path of a property of the copy, or `undefined` for a node that is no part of it. */
const pathInCopy = (copy, property) => {
  const names = [];

  for (let current = property; current !== copy; current = current.parent) {
    if (current === undefined || ts.isSourceFile(current)) {
      return undefined;
    }

    if (
      ts.isPropertyAssignment(current) ||
      ts.isShorthandPropertyAssignment(current) ||
      ts.isMethodDeclaration(current)
    ) {
      names.unshift(keyOf(current));
    }
  }

  return names.join(".");
};

/** Every leaf under an object literal of the copy, as dotted paths in the order it states them. */
const leavesUnder = (literal, prefix = "") =>
  literal.properties.flatMap((property) => {
    const path = `${prefix}${keyOf(property)}`;
    const value = ts.isPropertyAssignment(property) ? unwrapped(property.initializer) : undefined;

    return value !== undefined && ts.isObjectLiteralExpression(value)
      ? leavesUnder(value, `${path}.`)
      : [path];
  });

/**
 * Whether a node is a value a module passes around: a name read as a value, a member of one, or
 * what a call answers. A name that declares, that a member is read by, or that stands in a type
 * is none.
 */
const standsAsAValue = (node) => {
  if (
    ts.isPropertyAccessExpression(node) ||
    ts.isElementAccessExpression(node) ||
    ts.isCallExpression(node)
  ) {
    return true;
  }

  return (
    ts.isIdentifier(node) &&
    !ts.isPartOfTypeNode(node) &&
    node.parent.name !== node &&
    node.parent.propertyName !== node &&
    !ts.isImportClause(node.parent)
  );
};

/**
 * Whether a value stays typed as the part of the copy it is where it stands, as a matter of
 * syntax: read through a member, or bound to a name with no annotation. Any other place is the
 * checker's to answer, by what it types the value as there.
 */
const keepsItsTypeBySyntax = (node) => {
  const { parent } = node;

  return (
    (ts.isPropertyAccessExpression(parent) && parent.expression === node) ||
    (ts.isElementAccessExpression(parent) && parent.expression === node) ||
    (ts.isVariableDeclaration(parent) && parent.initializer === node && parent.type === undefined)
  );
};

/**
 * What the modules under `readers` read of the copy `bundle` declares as `name`, all paths from
 * `root`: every `leaf` of the copy as a dotted path, the paths a module `read` by name, and the
 * paths a module took `whole`.
 *
 * `silent` lists the modules that state the copy and are no reader of it.
 */
const copyReads = ({ bundle, name, readers, root, silent }) => {
  const files = readerModules(root, readers);
  const stated = new Set(silent.map((path) => join(root, path)));
  const program = ts.createProgram([...new Set([join(root, bundle), ...files])], checkerOptions());
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(join(root, bundle));
  const copy = copyLiteral(source, name);
  if (copy === undefined) {
    throw new Error(`studio-strings: ${bundle} binds no object literal to ${name}`);
  }

  // The part of the copy a type is, as its path, or `undefined` for any other type. The copy
  // is an object literal, so each part of it is the type of one object literal of the bundle.
  const partOf = (type) => {
    for (const each of type.symbol?.declarations ?? []) {
      if (each.getSourceFile() === source && ts.isObjectLiteralExpression(each)) {
        return each === copy ? "" : pathInCopy(copy, each.parent);
      }
    }

    return undefined;
  };

  const read = new Set();
  const whole = new Set();
  const reads = (symbol) => {
    for (const each of symbol?.declarations ?? []) {
      const path = each.getSourceFile() === source ? pathInCopy(copy, each) : undefined;
      if (path !== undefined && path !== "") {
        read.add(path);
      }
    }
  };
  const takesWhole = (node) => {
    const part = partOf(checker.getTypeAtLocation(node));
    // The bundle itself is handed whole to the provider and scoped by section name.
    if (part !== undefined && part !== "") {
      whole.add(part);
    }
  };

  // Whether a value that is the part `part` of the copy stays typed as that part where it
  // stands: by its syntax, or standing where nothing types it otherwise.
  const keepsItsType = (node, part) => {
    if (keepsItsTypeBySyntax(node)) {
      return true;
    }

    const contextual = checker.getContextualType(node);

    return contextual === undefined || partOf(contextual) === part;
  };

  const visit = (node) => {
    if (ts.isPropertyAccessExpression(node)) {
      reads(checker.getSymbolAtLocation(node.name));
    } else if (ts.isElementAccessExpression(node)) {
      if (ts.isStringLiteralLike(node.argumentExpression)) {
        reads(checker.getSymbolAtLocation(node.argumentExpression));
      } else {
        takesWhole(node.expression);
      }
    } else if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
      if (node.dotDotDotToken === undefined) {
        // The member a pattern takes, found on the type it takes it from: the name bound
        // beside it is the reader's own.
        const member = node.propertyName ?? node.name;
        if (ts.isIdentifier(member) || ts.isStringLiteralLike(member)) {
          reads(checker.getPropertyOfType(checker.getTypeAtLocation(node.parent), member.text));
        }
      } else {
        whole.add(partOf(checker.getTypeAtLocation(node.parent)) ?? "");
      }
    } else if (ts.isSpreadAssignment(node) || ts.isSpreadElement(node)) {
      takesWhole(node.expression);
    } else if (ts.isJsxSpreadAttribute(node)) {
      takesWhole(node.expression);
    }

    if (standsAsAValue(node)) {
      // The question to the checker that is cheap comes first: most values are no part of
      // the copy, and what types a value where it stands is asked of the ones that are.
      const part = partOf(checker.getTypeAtLocation(node));
      if (part !== undefined && part !== "" && !keepsItsType(node, part)) {
        whole.add(part);
      }
    }

    ts.forEachChild(node, visit);
  };

  for (const file of files) {
    if (!stated.has(file)) {
      visit(program.getSourceFile(file));
    }
  }

  whole.delete("");

  return { leaves: leavesUnder(copy), read, whole };
};

/** The leaves no module reads, by name or as part of something taken whole. */
const unreadLeaves = ({ leaves, read, whole }) =>
  leaves.filter(
    (leaf) =>
      !read.has(leaf) && ![...whole].some((part) => leaf === part || leaf.startsWith(`${part}.`)),
  );

/** The sections, which are the bundle's own keys, that hold no leaf a module reads. */
const unreadSections = (reads) => {
  const unread = unreadLeaves(reads);
  const sectionOf = (leaf) => leaf.split(".")[0];

  return [...new Set(reads.leaves.map(sectionOf))].filter((section) =>
    reads.leaves
      .filter((leaf) => sectionOf(leaf) === section)
      .every((leaf) => unread.includes(leaf)),
  );
};

describe("the reader", () => {
  /** A tree of one package: a bundle under `en.ts`, and the modules given beside it. */
  const readsOf = (modules) => {
    const root = mkdtempSync(join(tmpdir(), "mtya-strings-"));

    try {
      const written = {
        "src/en.ts":
          "export const enStrings = {\n" +
          '  search: { empty: "Nothing", loading: "Searching", "quoted-key": "Quoted" },\n' +
          '  units: { km: "km", mi: "mi" },\n' +
          '  speed: { label: "Speed", hint: (value: number) => String(value) },\n' +
          '  profile: { chart: { title: "Elevation", empty: "No profile" } },\n' +
          '  unread: { never: "Never" },\n' +
          "};\n" +
          "export type Strings = typeof enStrings;\n",
        ...modules,
      };

      for (const [path, text] of Object.entries(written)) {
        mkdirSync(join(root, path, ".."), { recursive: true });
        writeFileSync(join(root, path), text);
      }

      const reads = copyReads({
        bundle: "src/en.ts",
        name: "enStrings",
        readers: ["src"],
        root,
        silent: ["src/en.ts"],
      });

      return {
        sections: unreadSections(reads),
        unread: unreadLeaves(reads),
        whole: [...reads.whole].sort(),
      };
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  };

  const everyLeaf = [
    "search.empty",
    "search.loading",
    "search.quoted-key",
    "units.km",
    "units.mi",
    "speed.label",
    "speed.hint",
    "profile.chart.title",
    "profile.chart.empty",
    "unread.never",
  ];

  it(
    "reads nothing where no module reads the copy, and names every leaf and every section",
    () => {
      // The floor: a word spelled like a key, on a value that is no part of the copy.
      expect(
        readsOf({
          "src/rules/segment.ts":
            "interface Segment { readonly speed: { readonly label: string } }\n" +
            "export const speedOf = (segment: Segment) => segment.speed.label;\n" +
            'export const SECTIONS = ["search", "units"] as const;\n',
        }),
      ).toEqual({
        sections: ["search", "units", "speed", "profile", "unread"],
        unread: everyLeaf,
        whole: [],
      });
    },
    COPY_SCAN_TIMEOUT_MS,
  );

  it(
    "reads a leaf through a member, a literal index and a destructured name, however it got there",
    () => {
      const { sections, unread, whole } = readsOf({
        "src/rules/words.ts":
          'import type { Strings } from "../en.js";\n' +
          'type Scoped = Pick<Strings, "search" | "speed">;\n' +
          'type SearchCopy = Strings["search"];\n' +
          "export const emptyOf = (words: Scoped) => words.search.empty;\n" +
          'export const quotedOf = (copy: SearchCopy) => copy["quoted-key"];\n' +
          "export const hintOf = ({ speed: { hint } }: Scoped) => hint(4);\n" +
          "export const titleOf = (strings: Strings) => {\n" +
          "  const { chart } = strings.profile;\n" +
          "  return chart.title;\n" +
          "};\n",
      });

      expect(unread).toEqual([
        "search.loading",
        "units.km",
        "units.mi",
        "speed.label",
        "profile.chart.empty",
        "unread.never",
      ]);
      expect(sections).toEqual(["units", "unread"]);
      expect(whole).toEqual([]);
    },
    COPY_SCAN_TIMEOUT_MS,
  );

  it(
    "reads a part whole where it is indexed by a value, spread, or handed on as something looser",
    () => {
      const { sections, unread, whole } = readsOf({
        "src/rules/whole.ts":
          'import { enStrings } from "../en.js";\n' +
          'import type { Strings } from "../en.js";\n' +
          'export const unitOf = (strings: Strings, unit: "km" | "mi") => strings.units[unit];\n' +
          "export const chartCopy = (strings: Strings) => ({ ...strings.profile.chart });\n" +
          "export const wordsOf = (strings: Strings) => Object.values(strings.search);\n" +
          // The bundle itself, handed whole and scoped by section name: plumbing, and no read.
          "export const provided = (overrides: Partial<Strings>) => ({ ...enStrings, ...overrides });\n" +
          "export const scoped = (strings: Strings, section: keyof Strings) => strings[section];\n",
      });

      expect(whole).toEqual(["profile.chart", "search", "units"]);
      expect(unread).toEqual(["speed.label", "speed.hint", "unread.never"]);
      expect(sections).toEqual(["speed", "unread"]);
    },
    COPY_SCAN_TIMEOUT_MS,
  );
});

describe("the studio's copy", () => {
  let read = null;
  const tree = () => {
    read ??= copyReads({
      bundle: BUNDLE,
      name: BUNDLE_NAME,
      readers: READERS,
      root: ROOT,
      silent: BUNDLES,
    });

    return read;
  };

  it(
    "holds no section that no module of the two studio packages reads",
    () => {
      const reads = tree();

      // The controls: the walk found the copy and its readers.
      expect(reads.leaves.length, "the bundle states almost no key").toBeGreaterThan(1000);
      expect(reads.read.size, "the two packages read almost no key").toBeGreaterThan(500);

      // Every section, with no list of exceptions: a section nobody reads leaves the copy.
      expect(unreadSections(reads)).toEqual([]);
    },
    COPY_SCAN_TIMEOUT_MS,
  );

  it(
    "holds no key that no module reads",
    () => {
      const reads = tree();

      // Printed before the assertion, so the count is seen on a red run as well. No key is
      // exempt: one added to the copy is read by a surface in the change that adds it.
      console.log(`studio-strings: ${reads.leaves.length} checked, 0 exempt`);

      expect(
        unreadLeaves(reads),
        "these keys of the studio's copy are read by no module of @mountaya/studio or " +
          "@mountaya/studio-react. Read each where its sentence belongs, or take it out of both " +
          "bundles",
      ).toEqual([]);
    },
    COPY_SCAN_TIMEOUT_MS,
  );
});
