// The transitive ESM graph behind one built entry point, and what it weighs.
//
// A package's size is not its entry file's size. The bundler splits what entries share into chunks,
// so `dist/index.js` is a list of re-exports and the bytes are somewhere else — which means the
// only honest answer to "what does importing this cost" is the walk: follow every relative
// specifier from the entry, transitively, and add up what you reach.
//
// GZIP rather than raw, because that is what a consumer downloads. Measured per GRAPH rather
// than per file: gzipping each chunk separately and summing overstates the total, since a
// bundler concatenates before it compresses and the shared vocabulary between two chunks
// compresses once.
//
// Without comments, because the build keeps some of them and a consumer's minified build keeps none.
// The comments written over class members and over the properties of an object literal stay in
// the chunks the build writes, and the ones over a module's declarations and inside a body do not.
// Weighed with them, a budget is spent on prose, and a sentence added to a member's docblock
// fails a gate that is about code.
//
// And without the names the bundler gives its chunks. A shared chunk is named by a hash of its
// text, the comments it holds included, so rewording one of them renames it: the files then sort
// another way round and every import of the chunk spells other characters. The graph is weighed
// in the order the walk reaches it, the entry first, with each file named by its place in that
// order.
//
// Bare specifiers are followed nowhere. An external is a separate install with its own version
// and its own cache entry, and counting maplibre-gl inside `@mountaya/elements` would make the
// number a statement about someone else's library. What this measures is what THIS package
// ships.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { gzipSync } from "node:zlib";

import ts from "@typescript/typescript6";

import { commentRanges, parseModule } from "../../lib/proseSources.mjs";

/**
 * A built file's text as it would read had no comment been written in it.
 *
 * A comment with its lines to itself goes with them, and one beside code goes with the white
 * space that set it apart, so two builds of one program that differ only in their doc comments
 * come out byte for byte the same. The comments are found by the parser's scan, which is what
 * keeps a `//` inside a string, a template or a regular expression where it is.
 */
const withoutComments = (source) => {
  const { text } = source;
  let code = "";
  let from = 0;

  for (const [start, end] of commentRanges(source)) {
    const lineStart = text.lastIndexOf("\n", start - 1) + 1;
    const lineBreak = text.indexOf("\n", end);
    const lineEnd = lineBreak === -1 ? text.length : lineBreak;
    const before = text.slice(Math.max(from, lineStart), start);
    const alone = /^[ \t]*$/.test(before) && lineStart >= from;
    const closes = /^[ \t\r]*$/.test(text.slice(end, lineEnd));

    if (alone && closes) {
      // Its own lines: the indentation in front of it and the line break behind it go too.
      code += text.slice(from, lineStart);
      from = lineBreak === -1 ? text.length : lineBreak + 1;
    } else {
      code += text.slice(from, start).replace(closes ? /[ \t]+$/ : /$/, "");
      from = end;
    }
  }

  return code + text.slice(from);
};

/**
 * Every specifier a built file's statements name, split by how they name it: `eager` through an
 * `import` or an `export ... from`, `lazy` through an `import()`.
 *
 * Read off the parsed statements. A specifier a comment or a string spells is prose, and reading
 * the text for `from "..."` would follow it: a doc comment's example would add a chunk to the
 * graph it documents.
 */
const specifiersIn = (source) => {
  const eager = new Set();
  const lazy = new Set();

  const visit = (node) => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteralLike(node.moduleSpecifier)
    ) {
      eager.add(node.moduleSpecifier.text);
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] !== undefined &&
      ts.isStringLiteralLike(node.arguments[0])
    ) {
      lazy.add(node.arguments[0].text);
    }

    ts.forEachChild(node, visit);
  };

  visit(source);

  return { eager: [...eager], lazy: [...lazy].filter((specifier) => !eager.has(specifier)) };
};

/** Each built file read once per text: its code without comments, and the specifiers it names. */
const read = new Map();
const readBuilt = (file) => {
  const text = readFileSync(file, "utf8");
  const cached = read.get(file);
  if (cached !== undefined && cached.text === text) {
    return cached;
  }

  const source = parseModule(file, text);
  const built = { code: withoutComments(source), specifiers: specifiersIn(source), text };
  read.set(file, built);

  return built;
};

/**
 * walk returns the files an entry reaches, split by HOW it reaches them.
 *
 * `eager` is what a consumer pays for on import: the entry and everything an unbroken chain of
 * static imports leads to. `lazy` is what it reaches through an `import()`, and everything
 * behind that — a second network request, made when a feature runs rather than when the module
 * loads. Keeping them apart is the whole point of a code-split boundary, so a budget that
 * added them would go green the day somebody deleted one.
 *
 * A file both halves reach is in the eager one alone. It is loaded with the entry, so the request
 * an `import()` makes fetches only what the entry did not, and a shared chunk weighed in both
 * halves would be paid for twice on paper and once on the wire.
 */
export const walk = (entry) => {
  const eager = new Set();
  const lazy = new Set();
  const deferred = [];

  const follow = (file, into) => {
    // The eager half is complete before the lazy one is followed, so a file it holds is skipped
    // wherever a lazy chain reaches it again.
    if (into.has(file) || eager.has(file) || !existsSync(file)) {
      return;
    }
    into.add(file);

    const { specifiers } = readBuilt(file);
    for (const specifier of specifiers.lazy) {
      if (specifier.startsWith(".")) {
        deferred.push(join(dirname(file), specifier));
      }
    }
    for (const specifier of specifiers.eager) {
      if (specifier.startsWith(".")) {
        follow(join(dirname(file), specifier), into);
      }
    }
  };

  follow(entry, eager);
  for (const target of deferred) {
    if (!eager.has(target)) {
      follow(target, lazy);
    }
  }

  return { eager: [...eager], lazy: [...lazy] };
};

/**
 * weigh returns the gzipped size of a set of files, concatenated in the order given, each with
 * its comments taken out first and its relative specifiers renamed.
 *
 * Concatenated rather than summed for the reason above: a bundler emits one payload per chunk
 * group, and two modules that share a vocabulary compress together. Summing per-file gzip
 * sizes reports a number no consumer ever downloads.
 *
 * Without comments because the build's output keeps the ones written over class members and over the
 * properties of an object literal, and a consumer's minified build keeps none. Weighed with
 * them, a budget is spent on prose: a sentence added to a member's docblock moves the number,
 * and rewording one fails a gate that is about code.
 *
 * In the order given, and with every file a specifier reaches named by its place in that order,
 * because a chunk's own name is a hash of its text with the comments in it. Sorted by name, two
 * builds of one program that differ in a comment the output keeps are weighed in two orders, and
 * the hash each import spells differs too. `walk` answers the files in the order it reaches
 * them, which the code alone decides.
 */
export const weigh = (files) => {
  if (files.length === 0) {
    return 0;
  }

  const places = new Map(files.map((file, index) => [file, index]));
  const placeOf = (file) => {
    // A file outside the set (the lazy half, seen from the eager one) takes the next place.
    if (!places.has(file)) {
      places.set(file, places.size);
    }

    return `./${places.get(file)}.js`;
  };

  return gzipSync(
    Buffer.from(
      files
        .map((file) => {
          const { code, specifiers } = readBuilt(file);

          return [...specifiers.eager, ...specifiers.lazy]
            .filter((specifier) => specifier.startsWith("."))
            .reduce((text, specifier) => {
              const place = placeOf(join(dirname(file), specifier));

              return text
                .replaceAll(`"${specifier}"`, `"${place}"`)
                .replaceAll(`'${specifier}'`, `'${place}'`);
            }, code);
        })
        .join(""),
    ),
  ).byteLength;
};

/** The graph behind `entry`, weighed, with the reached files named for a failure message. */
export const measure = (root, entry) => {
  const { eager, lazy } = walk(entry);

  return {
    eager: weigh(eager),
    eagerFiles: eager.map((file) => relative(root, file)).sort(),
    lazy: weigh(lazy),
    lazyFiles: lazy.map((file) => relative(root, file)).sort(),
  };
};
