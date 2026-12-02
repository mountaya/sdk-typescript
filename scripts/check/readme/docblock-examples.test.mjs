import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, relative } from "node:path";

import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";

import {
  entryPoints,
  exportsOf,
  keyOf,
  packageDirs,
  parse,
  publicSurface,
  resolveSpecifier,
  sourceFiles,
} from "../../lib/publicSurface.mjs";
import {
  asAsyncModule,
  consumerOptions,
  reactTypePin,
  SOURCE_CONDITION,
  sourceEntries,
} from "./lib/consumerSnippets.mjs";

/**
 * Every `@example` on a published declaration compiles against the package it documents.
 *
 * An example is the one part of a doc comment a reader pastes. The compiler reads none of it: a
 * call that lost an argument, a member that changed its name and a value that may be `undefined`
 * all sit in a comment as text, and the first person to learn of it is the reader whose editor
 * showed them the example on hover. `check-readme-snippets.mjs` holds the fences of a README to
 * the real declarations for the same reason, and this gate holds the examples the same way: each
 * one is compiled, in memory, as a consumer would compile it.
 *
 * ## What is read
 *
 * The `@example` tags of every declaration a package publishes, as `lib/publicSurface.mjs`
 * walks one from `package.json#exports`, and of the members written inside one (a method of a
 * published class, a member of a published interface). A declaration no entry point reaches has
 * no reader outside the package, and a comment inside a function body is not documentation.
 *
 * Inside a tag, each fenced block tagged `ts` or `tsx`, or tagged nothing, is one example; a
 * fence tagged with another language (a JSON payload, a shell line) is skipped by its tag. A tag
 * with no fence at all is code from its first line, which is how an editor shows it.
 *
 * ## What an example may name
 *
 * An example is an excerpt, so it names things it never declares. Three sources answer for them,
 * in this order:
 *
 * 1. What the example imports or declares itself.
 * 2. What its package publishes, and what the packages it depends on publish: the declaring
 *    module's own exports first, then every entry point of the package, then every entry point
 *    of each `@mountaya` dependency and peer. A name an example uses and one of these exports is
 *    imported for it, from the specifier a consumer would write.
 * 3. The package's `scripts/readme-prelude.d.ts`, the ambient scope its README snippets already
 *    share: the client the quickstart constructs, the id under discussion.
 *
 * A name none of them answers for does not exist, and the example fails on it.
 *
 * ## How it compiles
 *
 * With a consumer's options, the ones `lib/consumerSnippets.mjs` states for this gate and for
 * `check-readme-snippets.mjs` together: `strict` and nothing past it, the `@mountaya/source`
 * condition so a sibling resolves to its source rather than to a build that may not exist, and
 * one copy of React's types. Nothing is written to disk.
 *
 * An example opens with what it declares and emits nothing for: its imports, its ambient
 * declarations (`declare const`, `declare function`, `declare module`, `declare global`), its
 * interfaces and its type aliases. Those stay at module scope, the one place the compiler takes
 * an import or a `declare`. From the first statement that runs, everything goes inside an
 * `async` function, so a bare `await` and a closing `return` are legal. An ambient declaration
 * therefore stands under the imports, above the example's first statement: one written below it
 * is inside the function, where the compiler refuses its modifier, and a type written above it
 * sees nothing the function declares.
 *
 * ## What it does not check
 *
 * - That an example RUNS, or that the value its trailing comment shows is the value it yields.
 * - An example on a declaration no entry point publishes, or inside a function body.
 * - A block in a doc comment outside an `@example` tag.
 * - `noUncheckedIndexedAccess` and the other options a consumer has to opt into: an example that
 *   had to satisfy them would be teaching a dialect of TypeScript rather than a package.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");

/** The fence tags that carry an example to compile. An untagged fence is one too. */
const checkedTags = new Set(["", "ts", "tsx", "typescript", "typescriptreact"]);

/**
 * How long the walk over the tree may take.
 *
 * It builds one program per package over that package's source, which is several seconds alone
 * and more under load: `mountaya/platform`'s `make test` runs these suites beside its own.
 */
const EXAMPLES_TIMEOUT_MS = 120_000;

/** The name a declaration or a member is written under, or null for one that has none. */
const nameOf = (node) =>
  node.name !== undefined && (ts.isIdentifier(node.name) || ts.isStringLiteralLike(node.name))
    ? node.name.text
    : ts.isConstructorDeclaration(node)
      ? "constructor"
      : null;

/** The names a module-scope statement declares. */
const declaredNames = (statement) =>
  ts.isVariableStatement(statement)
    ? statement.declarationList.declarations.flatMap(({ name }) =>
        ts.isIdentifier(name) ? [name.text] : [],
      )
    : nameOf(statement) === null
      ? []
      : [nameOf(statement)];

/**
 * The blocks of one `@example` tag, each `{ line, lines, tag }`: the line of the source file its
 * first line of code is on, its lines of code with the comment's own margin taken off, and the
 * fence's tag (`null` for an example written with no fence).
 */
const blocksOf = (source, tag) => {
  const start = tag.getStart(source);
  const first = source.getLineAndCharacterOfPosition(start).line + 1;
  const lines = source.text
    .slice(start, tag.end)
    .replace(/\s*\*\/\s*$/, "")
    .split("\n")
    .map((line, index) =>
      index === 0 ? line.replace(/^@example\b[ \t]?/, "") : line.replace(/^[ \t]*\*?[ \t]?/, ""),
    );
  const blocks = [];
  let open = null;

  lines.forEach((line, index) => {
    if (open === null) {
      const fence = /^\s*```\s*(\S*)/.exec(line);
      if (fence !== null) {
        open = { from: index + 1, tag: (fence[1] ?? "").toLowerCase() };
      }
    } else if (/^\s*```\s*$/.test(line)) {
      blocks.push({ line: first + open.from, lines: lines.slice(open.from, index), tag: open.tag });
      open = null;
    }
  });

  if (open !== null) {
    // A fence that never closes: everything under it is the example, and it fails as written.
    blocks.push({ line: first + open.from, lines: lines.slice(open.from), tag: open.tag });
  }

  if (blocks.length === 0) {
    // No fence at all. A caption on the tag's own line is a title and not code.
    const code = lines.map((line, index) =>
      index === 0 ? line.replace(/^\s*<caption>.*<\/caption>\s*/, "") : line,
    );
    const from = code.findIndex((line) => line.trim() !== "");
    if (from !== -1) {
      const to = code.findLastIndex((line) => line.trim() !== "");
      blocks.push({ line: first + from, lines: code.slice(from, to + 1), tag: null });
    }
  }

  return blocks;
};

/**
 * Every example of one package's published declarations, in source order.
 *
 * Each is `{ file, key, line, lines, tag }`: the module it is written in, `"path Declaration"`
 * with the member after a dot and ` #n` for a declaration's n-th example, and its block.
 */
const examplesIn = (root, packageDir) => {
  const published = publicSurface(packageDir);
  const found = [];

  for (const file of sourceFiles(join(packageDir, "src")).sort()) {
    if (/\.test\.tsx?$|\.gen\.ts$|\.d\.ts$/.test(file)) {
      continue;
    }

    const source = parse(file);
    const seen = new Map();

    const visit = (node, statement, inBody) => {
      const top = node.parent === source ? node : statement;
      const names = top === undefined ? [] : declaredNames(top);
      const isPublished =
        !inBody &&
        top !== undefined &&
        (published.has(keyOf(file, "*")) || names.some((name) => published.has(keyOf(file, name))));

      if (isPublished) {
        for (const doc of node.jsDoc ?? []) {
          for (const tag of doc.tags ?? []) {
            if (tag.tagName.text !== "example") {
              continue;
            }

            const member = node === top ? null : nameOf(node);
            const subject = `${names[0] ?? "?"}${member === null ? "" : `.${member}`}`;

            for (const block of blocksOf(source, tag)) {
              const count = (seen.get(subject) ?? 0) + 1;
              seen.set(subject, count);
              found.push({
                ...block,
                file,
                key: `${relative(root, file)} ${subject}${count === 1 ? "" : ` #${count}`}`,
              });
            }
          }
        }
      }

      ts.forEachChild(node, (child) =>
        visit(child, top, inBody || (node !== source && ts.isBlock(node))),
      );
    };

    visit(source, undefined, false);
  }

  return found;
};

/**
 * Every name one module exports: by declaration, by re-export, under the name of a namespace
 * (`export * as rest`), or through a star, which republishes everything its target exports.
 */
const exportedNames = (file) => {
  const { local, reexported } = exportsOf(file);
  const starred = parse(file).statements.flatMap((statement) => {
    if (
      !ts.isExportDeclaration(statement) ||
      statement.moduleSpecifier === undefined ||
      !ts.isStringLiteralLike(statement.moduleSpecifier)
    ) {
      return [];
    }
    if (statement.exportClause !== undefined) {
      return ts.isNamespaceExport(statement.exportClause) ? [statement.exportClause.name.text] : [];
    }

    const target = resolveSpecifier(file, statement.moduleSpecifier.text);

    return target === null ? [] : exportedNames(target);
  });

  return [...local.keys(), ...reexported.keys(), ...starred];
};

/** A package's manifest, read once per directory. */
const manifests = new Map();
const manifestOf = (packageDir) => {
  if (!manifests.has(packageDir)) {
    manifests.set(packageDir, JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8")));
  }

  return manifests.get(packageDir);
};

/** The specifier a consumer writes for one entry point of a package. */
const specifierOf = (packageDir, subpath) =>
  subpath === "."
    ? manifestOf(packageDir).name
    : `${manifestOf(packageDir).name}/${subpath.slice(2)}`;

/**
 * Who answers for each name an example of one package may use without declaring it: the
 * package's own entry points, the root first, then the entry points of each `@mountaya` package
 * it depends on or takes as a peer. The first to export a name answers for it.
 */
const providersOf = (root, packageDir) => {
  const manifest = manifestOf(packageDir);
  const family = packageDirs(root);
  const needs = Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies });
  const providers = new Map();

  for (const dir of [
    packageDir,
    ...family.filter((each) => each !== packageDir && needs.includes(manifestOf(each).name)),
  ]) {
    for (const { barrel, subpath } of entryPoints(dir)) {
      for (const name of exportedNames(barrel)) {
        if (!providers.has(name)) {
          providers.set(name, specifierOf(dir, subpath));
        }
      }
    }
  }

  return providers;
};

/** The names a parsed example binds at its top level: what it imports and what it declares. */
const boundNames = (source) => {
  const names = new Set();
  const bind = (name) => {
    if (ts.isIdentifier(name)) {
      names.add(name.text);
    } else {
      for (const element of name.elements) {
        if (!ts.isOmittedExpression(element)) {
          bind(element.name);
        }
      }
    }
  };

  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement)) {
      const clause = statement.importClause;
      if (clause?.name !== undefined) {
        names.add(clause.name.text);
      }
      if (clause?.namedBindings !== undefined) {
        if (ts.isNamespaceImport(clause.namedBindings)) {
          names.add(clause.namedBindings.name.text);
        } else {
          for (const element of clause.namedBindings.elements) {
            names.add(element.name.text);
          }
        }
      }
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        bind(declaration.name);
      }
    } else if (statement.name !== undefined && ts.isIdentifier(statement.name)) {
      names.add(statement.name.text);
    }
  }

  return names;
};

/**
 * One example as the module it is compiled as: its imports for what the package publishes on one
 * line of their own, then its text, with everything from its first statement that runs inside a
 * function. The declarations above that statement stay at module scope, where an import and a
 * `declare` are legal.
 *
 * The line it adds is the first, and the function opens on a line the example
 * already has, so line `n` of the module is line `n - 1` of the example. An example that exports
 * something is already a module and is left as written, and so is one that only declares. The
 * rule is `asAsyncModule`'s, which a README's fence is turned into a module by too.
 */
const moduleOf = (example, providers) => {
  const text = example.lines.join("\n");
  const source = ts.createSourceFile(
    "example.tsx",
    text,
    ts.ScriptTarget.ESNext,
    true,
    ts.ScriptKind.TSX,
  );
  const bound = boundNames(source);
  const used = new Set();

  // A name the example refers to, as against one it reads off another value: the member after a
  // dot, the key of a property and the name of an attribute are not references.
  const refers = (node) => {
    const { parent } = node;

    return !(
      ((ts.isPropertyAccessExpression(parent) ||
        ts.isPropertyAssignment(parent) ||
        ts.isPropertySignature(parent) ||
        ts.isMethodSignature(parent) ||
        ts.isPropertyDeclaration(parent) ||
        ts.isMethodDeclaration(parent) ||
        ts.isJsxAttribute(parent)) &&
        parent.name === node) ||
      (ts.isQualifiedName(parent) && parent.right === node) ||
      (ts.isBindingElement(parent) && parent.propertyName === node)
    );
  };
  const visit = (node) => {
    if (ts.isIdentifier(node) && refers(node)) {
      used.add(node.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);

  // The declaring module answers first: a name it exports is the one the example means.
  const own = new Set(exportedNames(example.file));
  const here = `./${basename(example.file, extname(example.file))}.js`;
  const bySpecifier = new Map();
  for (const name of [...used].sort()) {
    const specifier = bound.has(name) ? undefined : own.has(name) ? here : providers.get(name);
    if (specifier !== undefined) {
      bySpecifier.set(specifier, [...(bySpecifier.get(specifier) ?? []), name]);
    }
  }
  const imports = [...bySpecifier]
    .map(([specifier, names]) => `import { ${names.join(", ")} } from "${specifier}";`)
    .join(" ");

  return `${imports}\n${asAsyncModule(text, "example").text}`;
};

/** Every `@mountaya` specifier of the tree, mapped onto the source behind it. */
const sourcePaths = (root) =>
  Object.fromEntries(
    packageDirs(root).flatMap((dir) =>
      sourceEntries(dir).map(([specifier, file]) => [specifier, [file]]),
    ),
  );

/**
 * The options a consumer compiles with, as `lib/consumerSnippets.mjs` states them: `strict` and
 * nothing a consumer has to opt into, every `@mountaya` specifier resolved to its source.
 */
const optionsFor = (root) => ({
  // The react pin goes last so it wins over the copy a sibling installs for itself.
  ...consumerOptions({ ...sourcePaths(root), ...reactTypePin(ROOT) }),
  // Resolved from this repository whatever tree is compiled, so a fixture needs no install.
  typeRoots: [join(ROOT, "node_modules", "@types")],
});

/**
 * Compiles every example of one package and answers what the compiler refuses, as
 * `{ key, line, message }` with the line in the module the example is written in. One failure
 * per example: the first the compiler reports, since the ones after it usually follow from it.
 */
const failuresIn = (root, packageDir) => {
  const examples = examplesIn(root, packageDir).filter(
    (example) => example.tag === null || checkedTags.has(example.tag),
  );
  if (examples.length === 0) {
    return [];
  }

  const providers = providersOf(root, packageDir);
  const virtual = new Map(
    examples.map((example) => [
      // Beside the module it documents, so a relative specifier means what it means there.
      join(
        dirname(example.file),
        `${basename(example.file, extname(example.file))}.example-${example.line}.tsx`,
      ),
      { example, text: moduleOf(example, providers) },
    ]),
  );

  const options = optionsFor(root);
  const host = ts.createCompilerHost(options, true);
  const readFile = host.readFile.bind(host);
  const fileExists = host.fileExists.bind(host);
  const getSourceFile = host.getSourceFile.bind(host);

  host.fileExists = (fileName) => virtual.has(fileName) || fileExists(fileName);
  host.readFile = (fileName) => virtual.get(fileName)?.text ?? readFile(fileName);
  host.getSourceFile = (fileName, languageVersion, onError, shouldCreate) => {
    const module = virtual.get(fileName);

    return module === undefined
      ? getSourceFile(fileName, languageVersion, onError, shouldCreate)
      : ts.createSourceFile(fileName, module.text, languageVersion, true, ts.ScriptKind.TSX);
  };

  const prelude = join(packageDir, "scripts", "readme-prelude.d.ts");
  const program = ts.createProgram(
    [...virtual.keys(), ...(existsSync(prelude) ? [prelude] : [])],
    options,
    host,
  );

  return [...virtual].flatMap(([fileName, { example }]) => {
    const source = program.getSourceFile(fileName);
    const [first] = [
      ...program.getSyntacticDiagnostics(source),
      ...program.getSemanticDiagnostics(source),
    ].sort((left, right) => (left.start ?? 0) - (right.start ?? 0));

    if (first === undefined) {
      return [];
    }

    // The module's first line is the imports this gate wrote and its last the brace that closes
    // the function, so its line `n` is the example's line `n - 1`, held inside the example: a
    // refusal on the first is about a name the package exports, and one on the last is about
    // something the example left open.
    const at = source.getLineAndCharacterOfPosition(first.start ?? 0).line;

    return [
      {
        key: example.key,
        line: example.line + Math.min(example.lines.length - 1, Math.max(0, at - 1)),
        message: ts.flattenDiagnosticMessageText(first.messageText, " "),
      },
    ];
  });
};

/** Every package's examples and failures, read once: the cases over the tree share them. */
let read = null;
const tree = () => {
  read ??= packageDirs(ROOT).map((packageDir) => ({
    examples: examplesIn(ROOT, packageDir),
    failures: failuresIn(ROOT, packageDir),
    packageDir,
  }));

  return read;
};

describe("the reader", () => {
  /** A fixture package: a manifest, a barrel and the modules given, under a root of its own. */
  const fixture = (files, check) => {
    const root = mkdtempSync(join(tmpdir(), "docblock-examples-"));
    const packageDir = join(root, "packages", "probe");

    try {
      for (const [path, text] of Object.entries({
        "package.json": JSON.stringify({
          exports: { ".": { [SOURCE_CONDITION]: "./src/index.ts", import: "./dist/index.js" } },
          name: "@fixture/probe",
        }),
        ...files,
      })) {
        mkdirSync(dirname(join(packageDir, path)), { recursive: true });
        writeFileSync(join(packageDir, path), text);
      }

      return check(root, packageDir);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  };

  const THING = [
    "export interface ThingOptions {",
    "  readonly retries: number;",
    "}",
    "",
    "/** How many times a thing is tried before it gives up. */",
    "export const DEFAULT_RETRIES = 3;",
    "",
    "/**",
    " * thing answers a label for the options it is given.",
    " *",
    " * @example",
    " * ```ts",
    " * const label: string = thing({ retries: DEFAULT_RETRIES });",
    " * ```",
    " */",
    "export const thing = (options: ThingOptions): string => String(options.retries);",
    "",
  ].join("\n");

  const INDEX = 'export { DEFAULT_RETRIES, thing } from "./rules/thing.js";\n';

  it("reads the examples of published declarations and of their members, and no other", () => {
    fixture(
      {
        "src/index.ts": 'export { Machine, bare } from "./rules/machine.js";\n',
        "src/rules/machine.ts": [
          "/**",
          " * @example",
          " * bare(1); // 2",
          " */",
          "export const bare = (value: number): number => {",
          "  /**",
          "   * @example",
          "   * local(1);",
          "   */",
          "  const local = (inner: number): number => inner + 1;",
          "",
          "  return local(value);",
          "};",
          "",
          "/**",
          " * @example",
          " * ```ts",
          " * new Machine().start();",
          " * ```",
          " * ```json",
          ' * { "started": true }',
          " * ```",
          " */",
          "export class Machine {",
          "  /**",
          "   * @example <caption>Starting twice</caption>",
          "   * ```ts",
          "   * machine.start();",
          "   * ```",
          "   * @example",
          "   * ```",
          "   * machine.start();",
          "   * ```",
          "   */",
          "  start(): void {}",
          "}",
          "",
          "/**",
          " * @example",
          " * hidden();",
          " */",
          "export const hidden = (): void => {};",
          "",
        ].join("\n"),
      },
      (root, packageDir) => {
        expect(
          examplesIn(root, packageDir).map(({ key, line, lines, tag }) => ({
            key,
            line,
            lines,
            tag,
          })),
        ).toEqual([
          {
            key: "packages/probe/src/rules/machine.ts bare",
            line: 3,
            lines: ["bare(1); // 2"],
            tag: null,
          },
          {
            key: "packages/probe/src/rules/machine.ts Machine",
            line: 18,
            lines: ["new Machine().start();"],
            tag: "ts",
          },
          {
            key: "packages/probe/src/rules/machine.ts Machine #2",
            line: 21,
            lines: ['{ "started": true }'],
            tag: "json",
          },
          {
            key: "packages/probe/src/rules/machine.ts Machine.start",
            line: 28,
            lines: ["machine.start();"],
            tag: "ts",
          },
          {
            key: "packages/probe/src/rules/machine.ts Machine.start #2",
            line: 32,
            lines: ["machine.start();"],
            tag: "",
          },
        ]);
      },
    );
  });

  it("passes an example that compiles against the package, with what it publishes in scope", () => {
    fixture({ "src/index.ts": INDEX, "src/rules/thing.ts": THING }, (root, packageDir) => {
      expect(examplesIn(root, packageDir)).toHaveLength(1);
      expect(failuresIn(root, packageDir)).toEqual([]);
    });
  });

  it("fails an example that names a symbol that does not exist", () => {
    fixture(
      {
        "src/index.ts": INDEX,
        "src/rules/thing.ts": THING.replace(
          "thing({ retries: DEFAULT_RETRIES })",
          "thingWithRetries(DEFAULT_RETRIES)",
        ),
      },
      (root, packageDir) => {
        expect(failuresIn(root, packageDir)).toEqual([
          {
            key: "packages/probe/src/rules/thing.ts thing",
            line: 13,
            message: "Cannot find name 'thingWithRetries'.",
          },
        ]);
      },
    );
  });

  it("fails an example the types refuse, and one that does not parse", () => {
    fixture(
      {
        "src/index.ts": INDEX,
        "src/rules/thing.ts": THING.replace("const label: string", "const label: number").replace(
          " * ```\n */",
          " * ```\n *\n * @example\n * ```ts\n * thing({ retries: 1 }\n * ```\n */",
        ),
      },
      (root, packageDir) => {
        const failures = failuresIn(root, packageDir);

        expect(failures.map(({ key, line }) => `${key}:${line}`)).toEqual([
          "packages/probe/src/rules/thing.ts thing:13",
          "packages/probe/src/rules/thing.ts thing #2:18",
        ]);
        expect(failures[0]?.message).toBe("Type 'string' is not assignable to type 'number'.");
        expect(failures[1]?.message).toMatch(/expected/);
      },
    );
  });

  it("skips a block tagged with another language, and reads the names an example declares", () => {
    fixture(
      {
        "src/index.ts": INDEX,
        "src/rules/thing.ts": THING.replace(
          " * ```ts\n * const label: string = thing({ retries: DEFAULT_RETRIES });\n * ```",
          [
            " * ```json",
            ' * { "retries": notJavaScript }',
            " * ```",
            " * ```ts",
            ' * import { thing as renamed } from "@fixture/probe";',
            " *",
            " * const DEFAULT_RETRIES = 2;",
            " * await Promise.resolve(renamed({ retries: DEFAULT_RETRIES }));",
            " * ```",
          ].join("\n"),
        ),
      },
      (root, packageDir) => {
        expect(failuresIn(root, packageDir)).toEqual([]);
      },
    );
  });

  it(
    "leaves what an example declares for its reader at module scope, with its imports",
    () => {
      const written = " * const label: string = thing({ retries: DEFAULT_RETRIES });";
      const failuresOf = (lines) =>
        fixture(
          {
            "src/index.ts": INDEX,
            "src/rules/thing.ts": THING.replace(
              written,
              lines.map((line) => ` * ${line}`.trimEnd()).join("\n"),
            ),
          },
          (root, packageDir) => failuresIn(root, packageDir),
        );

      // The reader's own value, declared the way a module declares one it does not define.
      expect(
        failuresOf(["declare const mine: ThingOptions;", "const label: string = thing(mine);"]),
      ).toEqual([]);

      // A type the example writes for that value is declared beside it, in either order.
      expect(
        failuresOf([
          "interface Mine extends ThingOptions {",
          "  readonly label: string;",
          "}",
          "declare const mine: Mine;",
          'type Label = Mine["label"];',
          "",
          "const label: Label = mine.label + thing(mine);",
          "return label;",
        ]),
      ).toEqual([]);

      // An augmentation is ambient too, and is legal at module scope alone.
      expect(
        failuresOf([
          "declare global {",
          "  interface Window {",
          "    readonly retries: number;",
          "  }",
          "}",
          "declare function mine(): ThingOptions;",
          "await Promise.resolve(thing({ ...mine(), retries: window.retries }));",
        ]),
      ).toEqual([]);

      // The lines under a declaration keep their numbers, and a declaration is read like any line.
      expect(
        failuresOf(["declare const mine: ThingOptions;", "", "const label: number = thing(mine);"]),
      ).toEqual([
        {
          key: "packages/probe/src/rules/thing.ts thing",
          line: 15,
          message: "Type 'string' is not assignable to type 'number'.",
        },
      ]);
      expect(
        failuresOf(["declare const mine: ThingSettings;", "const label: string = thing(mine);"]),
      ).toEqual([
        {
          key: "packages/probe/src/rules/thing.ts thing",
          line: 13,
          message: "Cannot find name 'ThingSettings'.",
        },
      ]);
    },
    EXAMPLES_TIMEOUT_MS,
  );
});

describe("the tree", () => {
  it(
    "finds the examples the packages carry",
    () => {
      const examples = tree().flatMap((each) => each.examples);

      // The control: a walk that found none would report a clean tree in a clean tree's words.
      expect(examples.length).toBeGreaterThan(30);
      expect(
        new Set(examples.map((example) => example.file.split("/packages/")[1]?.split("/")[0])).size,
      ).toBeGreaterThan(1);
    },
    EXAMPLES_TIMEOUT_MS,
  );

  it(
    "compiles every example",
    () => {
      const packages = tree();
      const compiled = packages
        .flatMap((each) => each.examples)
        .filter((example) => example.tag === null || checkedTags.has(example.tag));
      const failures = packages.flatMap((each) => each.failures);

      // Printed before the assertion, so the reach of the gate is seen on a red run as well.
      console.log(`docblock-examples: ${compiled.length} checked, 0 exempt`);

      expect(
        failures.map(
          ({ key, line, message }) =>
            `${key.split(" ")[0]}:${line} (${key.split(" ").slice(1).join(" ")}) ${message}`,
        ),
        "these examples do not compile against the package they document. Correct the example, " +
          "or declare what it names in the package's scripts/readme-prelude.d.ts",
      ).toEqual([]);
    },
    EXAMPLES_TIMEOUT_MS,
  );
});
