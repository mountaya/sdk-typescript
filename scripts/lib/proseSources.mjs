/**
 * The authored text of this repository, and the prose inside each file of it.
 *
 * The prose gates read the same tree: `stale-prose.test.mjs` holds its wording to the house
 * style, `dangling-references.test.mjs` holds its backticked names to things that exist, and
 * `orphan-docblocks.test.mjs` holds each doc comment to the declaration under it. They agree on
 * what counts as authored, on how a module is parsed and on where the prose in a file is, so those
 * answers live here once.
 *
 * ## What is authored
 *
 * Every file under the repository root, found by walking the disk rather than by listing
 * directories, so a directory added tomorrow is read the day it exists. A directory is skipped
 * when nothing in it was written by hand for this repository, and a file when a program writes
 * it or when it is legal text; `SKIPPED_DIRECTORIES`, `isGenerated` and `isLegalText` carry the
 * reason beside each. A file holding a NUL byte is binary (an image, a `.DS_Store`) and has no
 * prose to read.
 *
 * A directory a tool writes is skipped by its place as well as its name: at the repository root
 * and at the root of a workspace, which is where a build, a coverage run or a browser run writes
 * one. The same name deeper in a tree is a directory an author made (a `coverage/` topic under a
 * package's `src/`), and matching the name alone would take it out of every rule without a word.
 *
 * ## Where the prose is
 *
 * In a TypeScript or JavaScript module it is the comments, and only the comments: a string
 * literal is data or UI copy, and JSX text is UI copy. Comments are found by one linear scan
 * that jumps over every literal the parser reports (strings, template pieces, regular
 * expressions, JSX text), so a `//` inside a string or a `/*` inside a pattern never opens one.
 * A JSON file is read the same way, which is what reaches the comments a `tsconfig` carries.
 * A stylesheet's prose is its block comments, found by a scan that jumps over its strings and
 * its unquoted `url()` values. Markdown is prose outside its fenced code blocks.
 * Everything else (a workflow, a third-party notice, an `.editorconfig`) is read whole.
 *
 * A region of a Markdown file between `<!-- name:start -->` and `<!-- name:end -->`, for a name in
 * `GENERATED_REGIONS`, is written by a generator (the export tables of
 * `generate-readme-exports.mjs`, the props tables of `generate-readme-props.mjs`), so it is not
 * authored where it sits: `authoredText` blanks it, and the generator's own source, or the
 * docblocks it reads, is where a rule finds what it says. A marker of another name opens no
 * region, and neither does a start marker with no end marker after it, a marker a block of code
 * quotes or one a sentence names: a generator writes its marker alone on a line.
 *
 * Each comment keeps its line numbers, and consecutive `//` lines are one comment, so a phrase
 * a line break splits in two is still one phrase.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { extname, join, relative, sep } from "node:path";

import ts from "@typescript/typescript6";

import { EXAMPLES_LICENCE, LICENCE_FILES } from "./licenceFiles.mjs";

/**
 * The directories the walk never enters, each valued by why nothing in it is authored here.
 *
 * `where` is where the name is skipped. `anywhere` is a directory nobody writes by hand at any
 * depth. `roots` is one a tool writes at the repository root or at a workspace's root, and only
 * there is it skipped.
 */
export const SKIPPED_DIRECTORIES = {
  ".agents": {
    reason:
      "The vendored agent skills, pinned by skills-lock.json. Their wording is upstream's, and " +
      "the next sync overwrites a local edit.",
    where: "roots",
  },
  ".claude": {
    reason:
      "Local agent settings, session worktrees and links into .agents: tooling state, not text " +
      "that documents or ships a package.",
    where: "roots",
  },
  ".codegraph": {
    reason: "A local code index, rebuilt from the sources this walk already reads.",
    where: "roots",
  },
  ".entire": {
    reason:
      "Entire's session capture: agent prompts and transcripts, written by its hooks while an " +
      "agent works. Not authored text.",
    where: "roots",
  },
  ".git": { reason: "Git's own object store.", where: "anywhere" },
  ".next": {
    reason:
      "Next's build output and the route types it generates, written by a build of " +
      "examples/next-app from the sources this walk already reads.",
    where: "roots",
  },
  ".turbo": { reason: "Turborepo's cache and task logs, written by a run.", where: "roots" },
  coverage: { reason: "A coverage report, written by a run.", where: "roots" },
  dist: {
    reason: "Build output, written by tsup from the sources this walk already reads.",
    where: "roots",
  },
  node_modules: { reason: "Installed dependencies: another project's text.", where: "anywhere" },
  "playwright-report": { reason: "Playwright's report, written by a run.", where: "roots" },
  "test-results": { reason: "Playwright's artifacts, written by a run.", where: "roots" },
};

/**
 * The workspaces of the repository at `root`, as repository-relative paths: every directory a
 * pattern in the root manifest's `workspaces` names, a `*` segment standing for each directory at
 * its level.
 *
 * A pattern in any other glob syntax throws rather than matching nothing, because a workspace
 * this function cannot see is one whose build output the walk would read as authored text.
 */
export const workspaceRoots = (root) => {
  const manifest = join(root, "package.json");
  if (!existsSync(manifest)) {
    return [];
  }

  const { workspaces = [] } = JSON.parse(readFileSync(manifest, "utf8"));
  const patterns = Array.isArray(workspaces) ? workspaces : (workspaces.packages ?? []);

  const expand = (at, segments) => {
    const [segment, ...rest] = segments;
    if (segment === undefined) {
      return [at];
    }

    if (segment !== "*" && /[*?[\]{}!]/.test(segment)) {
      throw new Error(
        `workspace pattern segment "${segment}" is not one workspaceRoots expands; teach it the ` +
          "syntax, or the walk reads that workspace's build output as authored text",
      );
    }

    const directory = join(root, at);
    const names =
      segment === "*"
        ? readdirSync(directory, { withFileTypes: true })
            .filter((entry) => entry.isDirectory())
            .map((entry) => entry.name)
        : [segment];

    return names
      .map((name) => (at === "" ? name : `${at}/${name}`))
      .filter((path) => existsSync(join(root, path)))
      .flatMap((path) => expand(path, rest));
  };

  return [...new Set(patterns.flatMap((pattern) => expand("", pattern.split("/"))))].sort();
};

/**
 * Whether a program writes a file, so that a fix belongs in the program's inputs.
 *
 * A `*.gen.ts` is regenerated from `mountayaapp/schemas`, from the agent's authored YAML in
 * `mountayaapp/platform`, or from this repository's own glyph script, and an edit to one is lost
 * at the next run. `package-lock.json` is npm's.
 */
export const isGenerated = (path) => path.endsWith(".gen.ts") || path === "package-lock.json";

/** A repository-relative, slash-separated path: the shape every key and every report uses. */
export const keyOf = (root, file) => relative(root, file).split(sep).join("/");

/**
 * Every file under `root` outside the skipped directories, generated ones included, as
 * repository-relative paths, sorted. It is what a path a comment names can resolve to.
 */
export const repositoryFiles = (root) => {
  // The repository root is "" here, and every place a tool writes its output is one of these.
  const roots = new Set(["", ...workspaceRoots(root)]);
  const found = [];

  const walk = (directory) => {
    const at = keyOf(root, directory);

    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const file = join(directory, entry.name);
      // An own property only: a directory named `constructor` is not the object's constructor.
      const skip = Object.hasOwn(SKIPPED_DIRECTORIES, entry.name)
        ? SKIPPED_DIRECTORIES[entry.name]
        : undefined;
      const skipped = skip !== undefined && (skip.where === "anywhere" || roots.has(at));

      // A symbolic link is followed nowhere: the ones here point into a skipped directory.
      if (entry.isDirectory() && !skipped) {
        walk(file);
      } else if (entry.isFile()) {
        found.push(keyOf(root, file));
      }
    }
  };

  walk(root);

  return found.sort();
};

/**
 * Whether a file is legal text: the licence texts at the root and in every package, and the
 * licence of the examples.
 *
 * Each is the terms as Mountaya signs them, copied word for word, so a rule of the house style
 * applied to one (an em dash, a number spelled and then written, as in "thirty (30) days") is an
 * edit to the terms. The root's text changes where the terms are agreed, and
 * `scripts/packaging.test.mjs` holds every package's copy to it.
 */
const isLegalText = (path) =>
  LICENCE_FILES.includes(path.split("/").at(-1) ?? "") || path === EXAMPLES_LICENCE.file;

/** Every authored text file under `root`, as repository-relative paths, sorted. */
export const authoredFiles = (root) =>
  repositoryFiles(root).filter((path) => !isGenerated(path) && !isLegalText(path));

/** A file's text, or null when it is binary. */
export const readText = (root, path) => {
  const text = readFileSync(join(root, path), "utf8");

  return text.includes("\u0000") ? null : text;
};

/**
 * The regions a generator writes into a Markdown file, by the name in their markers: the export
 * tables of `generate-readme-exports.mjs` and the props tables of `generate-readme-props.mjs`.
 *
 * Closed on purpose. A marker of any other name is a comment an author wrote, and blanking what
 * follows it would take that text out of every prose gate on the author's word.
 */
export const GENERATED_REGIONS = ["exports", "props"];

/**
 * The generated regions of a Markdown text, each as `{ name, start, end }` in 0-based line
 * indexes, with `end` null where the region's end marker is nowhere after its start.
 *
 * A marker is read where a generator writes it, `<!-- name:start -->` to the character: alone on
 * its line, outside a fenced block, under no more indentation than Markdown leaves a block (past
 * three spaces, or a tab, the line is code). A marker a block of code quotes or a sentence names
 * is text an author wrote, and it opens and closes nothing.
 */
export const generatedRegions = (text) => {
  const lines = text.split("\n");
  const outside = outsideFences(text);
  const marks = (index, marker) =>
    outside(index) && /^ {0,3}(?=\S)/.test(lines[index] ?? "") && lines[index]?.trim() === marker;
  const regions = [];
  let index = 0;

  while (index < lines.length) {
    const start = index;
    const name = GENERATED_REGIONS.find((each) => marks(start, `<!-- ${each}:start -->`));

    if (name === undefined) {
      index += 1;
      continue;
    }

    const closing = lines.findIndex((_, at) => at > start && marks(at, `<!-- ${name}:end -->`));

    regions.push({ end: closing === -1 ? null : closing, name, start });
    index = closing === -1 ? start + 1 : closing + 1;
  }

  return regions;
};

/**
 * Where a generator writes its region in a Markdown text, as `{ from, to }` in character
 * offsets: from the first character of the region's start marker to the one past its end
 * marker's last. Null where the text holds no closed region of that name.
 *
 * The first closed region {@link generatedRegions} reads under `name`, so a generator writes its
 * table where the prose gates take the generated text to be. A marker a block of code quotes
 * ahead of the table is passed over, where the first place the marker's text sits is the quote.
 */
export const generatedSpan = (text, name) => {
  const region = generatedRegions(text).find((each) => each.name === name && each.end !== null);

  if (region === undefined) {
    return null;
  }

  const lines = text.split("\n");
  const offsetOf = (index) =>
    lines.slice(0, index).reduce((total, line) => total + line.length + 1, 0);
  const opening = lines[region.start] ?? "";
  const closing = lines[region.end] ?? "";

  return {
    from: offsetOf(region.start) + opening.length - opening.trimStart().length,
    to: offsetOf(region.end) + closing.trimEnd().length,
  };
};

/**
 * The lines of a Markdown text a generator writes, as a predicate over 0-based line indexes:
 * every line from a region's start marker to its end marker, both included.
 *
 * A region with no end marker is none: a generator refuses the file, and a start marker alone
 * would otherwise blank the rest of it.
 */
const generatedLines = (text) => {
  const closed = generatedRegions(text).filter(({ end }) => end !== null);

  return (index) => closed.some(({ end, start }) => index >= start && index <= end);
};

/**
 * A file's authored text: the whole of it, or for Markdown the text with every generated region
 * blanked line for line, so an offset into it still falls on the line it falls on in the file.
 */
export const authoredText = (path, text) => {
  if (extname(path) !== ".md") {
    return text;
  }

  const generated = generatedLines(text);

  return text
    .split("\n")
    .map((line, index) => (generated(index) ? "" : line))
    .join("\n");
};

/** The extensions the TypeScript parser reads as modules. */
export const MODULE_EXTENSIONS = new Set([
  ".cjs",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".mts",
  ".ts",
  ".tsx",
]);

/** The 1-based line of every offset, answered by a binary search over the line starts. */
export const lineIndex = (text) => {
  const starts = [0];

  for (let index = text.indexOf("\n"); index !== -1; index = text.indexOf("\n", index + 1)) {
    starts.push(index + 1);
  }

  return (offset) => {
    let low = 0;
    let high = starts.length - 1;

    while (low < high) {
      const middle = Math.ceil((low + high) / 2);

      if ((starts[middle] ?? 0) <= offset) {
        low = middle;
      } else {
        high = middle - 1;
      }
    }

    return low + 1;
  };
};

/**
 * The ranges a comment scan must jump over: every literal the parser found.
 *
 * A template's pieces are literals and the code between them is not, so a comment inside a
 * `${}` is still found.
 */
const literalRanges = (source) => {
  const ranges = [];

  const visit = (node) => {
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node) ||
      ts.isRegularExpressionLiteral(node)
    ) {
      ranges.push([node.getStart(source), node.end]);
    } else if (ts.isJsxText(node)) {
      // JSX text has no trivia of its own: a `//` in it is text a user reads.
      ranges.push([node.pos, node.end]);
    }

    ts.forEachChild(node, visit);
  };

  visit(source);

  return ranges.sort((left, right) => left[0] - right[0]);
};

/** Every comment in a parsed module, as `[start, end]` offsets, in order. */
export const commentRanges = (source) => {
  const { text } = source;
  const literals = literalRanges(source);
  const comments = [];
  let next = 0;
  let index = 0;

  while (index < text.length) {
    // Jump over a literal the scan has reached, and past any it has already left behind.
    while (next < literals.length && (literals[next]?.[1] ?? 0) <= index) {
      next += 1;
    }

    const literal = literals[next];
    if (literal !== undefined && literal[0] <= index) {
      index = literal[1];
      continue;
    }

    if (text.startsWith("//", index)) {
      const end = text.indexOf("\n", index);
      const stop = end === -1 ? text.length : end;
      comments.push([index, stop]);
      index = stop;
    } else if (text.startsWith("/*", index)) {
      const end = text.indexOf("*/", index + 2);
      const stop = end === -1 ? text.length : end + 2;
      comments.push([index, stop]);
      index = stop;
    } else {
      index += 1;
    }
  }

  return comments;
};

/**
 * One prose passage: its text with the comment markers taken off, and the line each of its lines
 * sits on in the file. `line(offset)` answers the file line of an offset into `text`.
 */
const passage = (lines) => {
  const text = lines.map(({ body }) => body).join("\n");
  const starts = [];
  let offset = 0;

  for (const { body } of lines) {
    starts.push(offset);
    offset += body.length + 1;
  }

  return {
    line: (at) => {
      let index = starts.length - 1;
      while (index > 0 && (starts[index] ?? 0) > at) {
        index -= 1;
      }

      return lines[index]?.line ?? 0;
    },
    text,
  };
};

/** The passages a module's comments hold, consecutive `//` lines joined into one. */
const moduleProse = (source) => {
  const { text } = source;
  const lineOf = lineIndex(text);
  const passages = [];
  let run = [];
  let runEnd = -1;

  const flush = () => {
    if (run.length > 0) {
      passages.push(passage(run));
    }
    run = [];
  };

  for (const [start, end] of commentRanges(source)) {
    const raw = text.slice(start, end);
    const first = lineOf(start);

    if (raw.startsWith("//")) {
      // A line comment continues the run above it when only whitespace and one line break
      // separate the two.
      const between = runEnd === -1 ? "" : text.slice(runEnd, start);
      if (runEnd === -1 || !/^[ \t]*\r?\n[ \t]*$/.test(between)) {
        flush();
      }

      run.push({ body: raw.replace(/^\/\/\/?\s?/, ""), line: first });
      runEnd = end;
      continue;
    }

    flush();
    runEnd = -1;
    passages.push(
      passage(
        raw
          .replace(/^\/\*\*?/, "")
          .replace(/\*\/$/, "")
          .split("\n")
          .map((body, offset) => ({
            body: body.replace(/^\s*\*(?!\/)\s?/, "").replace(/\r$/, ""),
            line: first + offset,
          })),
      ),
    );
  }

  flush();

  return passages;
};

/** Parses a module, as TSX when its extension says so, as JSX when it is JavaScript. */
export const parseModule = (path, text) => {
  const extension = extname(path);
  const kind =
    extension === ".tsx"
      ? ts.ScriptKind.TSX
      : [".js", ".jsx", ".mjs", ".cjs"].includes(extension)
        ? ts.ScriptKind.JSX
        : ts.ScriptKind.TS;

  return ts.createSourceFile(path, text, ts.ScriptTarget.ESNext, true, kind);
};

/**
 * Every comment in a stylesheet, as `[start, end]` offsets, in order.
 *
 * A quoted string and an unquoted `url()` are values a browser reads, so a `/*` inside one opens
 * no comment: a `content` string showing a comment's own markers and a path with a wildcard in it
 * are both text the scan jumps over.
 */
export const stylesheetComments = (text) => {
  const comments = [];
  let index = 0;

  while (index < text.length) {
    const char = text[index];

    if (char === '"' || char === "'") {
      // A string ends at its quote, or at the line break CSS ends an unclosed one on.
      let end = index + 1;
      while (end < text.length && text[end] !== char && text[end] !== "\n") {
        end += text[end] === "\\" ? 2 : 1;
      }
      index = end + 1;
    } else if (/^url\(\s*[^"'\s)]/i.test(text.slice(index, index + 8))) {
      const end = text.indexOf(")", index);
      index = end === -1 ? text.length : end + 1;
    } else if (text.startsWith("/*", index)) {
      const end = text.indexOf("*/", index + 2);
      const stop = end === -1 ? text.length : end + 2;
      comments.push([index, stop]);
      index = stop;
    } else {
      index += 1;
    }
  }

  return comments;
};

/** Every line of a text as one passage, with the lines `keep` rejects blanked out. */
const wholeText = (text, keep = () => true) =>
  passage(
    text.split("\n").map((body, index) => ({
      body: keep(index) ? body.replace(/\r$/, "") : "",
      line: index + 1,
    })),
  );

/**
 * The lines of a Markdown text that sit outside its fenced code blocks.
 *
 * A fence closes on a line holding only a run of its own character at least as long as the run
 * that opened it. So a block fenced with four backticks shows a three-backtick fence as code, and
 * the prose after it is read as prose.
 */
const outsideFences = (text) => {
  const lines = text.split("\n");
  const outside = [];
  let fence = null;

  for (const line of lines) {
    const run = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
    const marker = run?.[1] ?? "";

    if (fence === null && run !== null) {
      fence = marker;
      outside.push(false);
    } else if (
      fence !== null &&
      run !== null &&
      marker[0] === fence[0] &&
      marker.length >= fence.length &&
      (run[2] ?? "").trim() === ""
    ) {
      fence = null;
      outside.push(false);
    } else {
      outside.push(fence === null);
    }
  }

  return (index) => outside[index] ?? false;
};

/**
 * The prose passages of one file: its comments when it is code, its text outside fenced blocks
 * and generated regions when it is Markdown, and all of it otherwise. Each passage answers `text`
 * and `line(offset)`.
 */
export const proseOf = (path, text) => {
  const extension = extname(path);

  if (MODULE_EXTENSIONS.has(extension)) {
    return moduleProse(parseModule(path, text));
  }

  if (extension === ".json") {
    return moduleProse(ts.parseJsonText(path, text));
  }

  if (extension === ".css") {
    const lineOf = lineIndex(text);

    return stylesheetComments(text).map(([start, end]) => {
      const first = lineOf(start);

      return passage(
        text
          .slice(start, end)
          .replace(/^\/\*\*?/, "")
          .replace(/\*\/$/, "")
          .split("\n")
          .map((body, offset) => ({
            body: body.replace(/^\s*\*(?!\/)\s?/, "").replace(/\r$/, ""),
            line: first + offset,
          })),
      );
    });
  }

  if (extension === ".md") {
    const outside = outsideFences(text);
    const generated = generatedLines(text);

    return [wholeText(text, (index) => outside(index) && !generated(index))];
  }

  return [wholeText(text)];
};
