import { readFileSync } from "node:fs";

import ts from "@typescript/typescript6";

/**
 * The reader the package's guard suites read a module through: the parser, never the text.
 *
 * A doc comment is prose. An `@example` that writes an `import`, a sentence that names a library,
 * a prop named in a docblock and a `//` inside a URL are none of them code, and a pattern run
 * over a module's text reads each of them as code. So a suite that asserts something of the
 * shipped source takes it from here: the module's code with every comment taken out, its
 * `import` and `export ... from` statements, the modules it reaches through `import()`, and the
 * parsed tree for a rule that reads a node.
 *
 * The deliberate twin of the readers in `@mountaya/elements`' and `@mountaya/studio`'s own
 * `boundary.test.ts`, with the text of a JSX element kept whole as `@mountaya/elements-react`'s
 * `apiShape.test.tsx` keeps it. A package's suites compile under its own `rootDir`, so each
 * package holds its copy.
 */

/** A statement that names another module: an `import`, or an `export` with a `from`. */
interface ModuleStatement {
  /** Whether the statement begins `import` or `export`. */
  readonly form: "export" | "import";
  /** The names the statement takes in its brace list, each as the other module declares it. */
  readonly names: readonly string[];
  /** The module the statement names, as written between its quotes. */
  readonly specifier: string;
  /** Whether the whole statement is `import type` or `export type`, so it erases from the output. */
  readonly typeOnly: boolean;
}

/** One module read through the parser, never as text. */
export interface ModuleRead {
  /** The module's text with every comment taken out. A string literal stays as written. */
  readonly code: string;
  /** Every module the code reaches through an `import("x")` whose argument is a string, in order. */
  readonly dynamicSpecifiers: readonly string[];
  /** The parsed module, for a rule that reads a node and not a word. */
  readonly source: ts.SourceFile;
  /** Every `import` and every `export ... from` of the module, in order. */
  readonly statements: readonly ModuleStatement[];
}

/**
 * readModule reads one module's text the way a guard suite needs it.
 *
 * `path` chooses the grammar by its extension, so a built chunk is read as the JavaScript it is
 * and a `.tsx` name reads JSX.
 *
 * @param path - The module's path or a stand-in name for a fragment, read for its extension.
 * @param text - The module's text.
 * @returns The module's code, statements, dynamic imports and tree.
 */
export const readModule = (path: string, text: string): ModuleRead => {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.ESNext, true);
  const statements: ModuleStatement[] = [];
  const dynamicSpecifiers: string[] = [];
  let code = "";
  let tokenEnd = 0;

  const visit = (node: ts.Node): void => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteralLike(node.moduleSpecifier)
    ) {
      const bindings = ts.isImportDeclaration(node)
        ? node.importClause?.namedBindings
        : node.exportClause;

      statements.push({
        form: ts.isImportDeclaration(node) ? "import" : "export",
        names:
          bindings !== undefined && (ts.isNamedImports(bindings) || ts.isNamedExports(bindings))
            ? bindings.elements.map((element) => (element.propertyName ?? element.name).text)
            : [],
        specifier: node.moduleSpecifier.text,
        typeOnly: ts.isImportDeclaration(node)
          ? node.importClause?.isTypeOnly === true
          : node.isTypeOnly,
      });
    }

    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [specifier] = node.arguments;
      if (specifier !== undefined && ts.isStringLiteralLike(specifier)) {
        dynamicSpecifiers.push(specifier.text);
      }
    }

    const children = node.getChildren(source).filter((child) => !ts.isJSDoc(child));
    if (children.length > 0) {
      for (const child of children) {
        visit(child);
      }
      return;
    }

    // A token. Between two of them there is white space and there are comments, and nothing
    // else, so taking the comments out of that stretch takes out every comment and no code. The
    // text of a JSX element is a token from its first character, whatever markers it spells.
    const start = Math.max(
      tokenEnd,
      node.kind === ts.SyntaxKind.JsxText ? node.pos : node.getStart(source),
    );
    const end = Math.max(start, node.end);
    code += text.slice(tokenEnd, start).replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, "");
    code += text.slice(start, end);
    tokenEnd = end;
  };

  visit(source);

  return { code, dynamicSpecifiers, source, statements };
};

/** Each module read once per suite, by its path on disk. */
const readModules = new Map<string, ModuleRead>();

/**
 * moduleAt reads the module at `path` from disk, once per suite.
 *
 * @param path - The module's absolute path.
 * @returns What {@link readModule} answers for the file's text.
 */
export const moduleAt = (path: string): ModuleRead => {
  let read = readModules.get(path);
  if (read === undefined) {
    read = readModule(path, readFileSync(path, "utf8"));
    readModules.set(path, read);
  }

  return read;
};

/**
 * sheetRules takes every comment out of a stylesheet's text and keeps every rule.
 *
 * A stylesheet documents the decisions it made, and names in its comments the classes and the
 * selectors it stopped using. Read with them in, a class named in a comment counts as painted.
 * A string is kept whole, so a comment marker inside a `content` or a `url("...")` stays.
 *
 * @param text - The stylesheet's text.
 * @returns The text with each comment replaced by one space.
 */
export const sheetRules = (text: string): string => {
  let rules = "";
  let index = 0;

  while (index < text.length) {
    const character = text[index] ?? "";

    if (character === '"' || character === "'") {
      // A string runs to its closing quote, and a backslash keeps the character after it.
      let end = index + 1;
      while (end < text.length && text[end] !== character) {
        end += text[end] === "\\" ? 2 : 1;
      }
      rules += text.slice(index, end + 1);
      index = end + 1;
    } else if (character === "/" && text[index + 1] === "*") {
      const close = text.indexOf("*/", index + 2);
      rules += " ";
      index = close === -1 ? text.length : close + 2;
    } else {
      rules += character;
      index += 1;
    }
  }

  return rules;
};
