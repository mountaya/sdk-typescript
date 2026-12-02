import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vite-plus/test";

import {
  authoredFiles,
  authoredText,
  GENERATED_REGIONS,
  generatedRegions,
  generatedSpan,
  lineIndex,
  proseOf,
  readText,
  stylesheetComments,
} from "./proseSources.mjs";

/**
 * `lib/proseSources.mjs` decides what every prose gate reads, held here on texts this suite
 * writes.
 *
 * The prose gates hold the walk and the comment reader of a module through their own planted
 * files. What they cannot hold is what the reader leaves OUT: text it takes for code or for a
 * generator's output is text no rule is run on, and a rule run on nothing passes. So each way a
 * file's text is set aside is stated here with the text beside it that must still be read.
 */

const ROOT = join(import.meta.dirname, "..", "..");

/** The prose of a file as `<line>: <text>` for each of its lines that hold any, in order. */
const proseLines = (path, text) =>
  proseOf(path, text).flatMap((passage) => {
    const lines = [];
    let offset = 0;

    for (const body of passage.text.split("\n")) {
      if (body.trim() !== "") {
        lines.push(`${passage.line(offset)}: ${body.trim()}`);
      }
      offset += body.length + 1;
    }

    return lines;
  });

describe("a generated region", () => {
  const README = [
    "# Probe", // 1
    "", // 2
    "Authored above.", // 3
    "<!-- exports:start -->", // 4
    "| a generated row |", // 5
    "<!-- exports:end -->", // 6
    "Authored between.", // 7
    "<!-- props:start -->", // 8
    "| another generated row |", // 9
    "<!-- props:end -->", // 10
    "Authored below.", // 11
  ].join("\n");

  it("is blanked line for line, and the text around it is read", () => {
    expect(generatedRegions(README)).toEqual([
      { end: 5, name: "exports", start: 3 },
      { end: 9, name: "props", start: 7 },
    ]);
    expect(authoredText("README.md", README).split("\n")).toEqual([
      "# Probe",
      "",
      "Authored above.",
      "",
      "",
      "",
      "Authored between.",
      "",
      "",
      "",
      "Authored below.",
    ]);
    expect(proseLines("README.md", README)).toEqual([
      "1: # Probe",
      "3: Authored above.",
      "7: Authored between.",
      "11: Authored below.",
    ]);

    // A file that is no Markdown has no region, whatever it holds.
    expect(authoredText("notes.txt", README)).toBe(README);
  });

  it("is opened by a generator's marker alone: another name blanks nothing", () => {
    const text = [
      "Before.",
      "<!-- notes:start -->",
      "An author wrote this.",
      "<!-- notes:end -->",
      "<!--exports:start-->",
      "And this, under a marker no generator finds.",
      "<!--exports:end-->",
      "After.",
    ].join("\n");

    expect(generatedRegions(text)).toEqual([]);
    expect(authoredText("README.md", text)).toBe(text);
    expect(proseLines("README.md", text)).toContain("3: An author wrote this.");
    expect(proseLines("README.md", text)).toContain(
      "6: And this, under a marker no generator finds.",
    );
  });

  it("is spanned for its generator from its start marker to the end of its end marker", () => {
    const quoted = ["```md", "<!-- exports:start -->", "<!-- exports:end -->", "```"];
    const text = [
      ...quoted,
      "<!-- props:start -->",
      "| a props row |",
      "<!-- props:end -->",
      "  <!-- exports:start -->",
      "| an exports row |",
      "<!-- exports:end -->  ",
      "Prose after.",
    ].join("\n");
    const spanned = (name) => {
      const span = generatedSpan(text, name);

      return span === null ? null : text.slice(span.from, span.to);
    };

    // The region that stands alone, past the quote, without the white space around its markers.
    expect(spanned("exports")).toBe(
      "<!-- exports:start -->\n| an exports row |\n<!-- exports:end -->",
    );
    expect(spanned("props")).toBe("<!-- props:start -->\n| a props row |\n<!-- props:end -->");

    // No region where the markers are quoted alone, and none where the end marker is missing.
    expect(generatedSpan(quoted.join("\n"), "exports")).toBeNull();
    expect(generatedSpan("<!-- exports:start -->\n| a row |\n", "exports")).toBeNull();
  });

  it("is opened by no marker a fenced block quotes, so the prose down to the real table is read", () => {
    const text = [
      "Intro.", // 1
      "```md", // 2
      "<!-- exports:start -->", // 3
      "```", // 4
      "Prose between.", // 5
      "<!-- exports:start -->", // 6
      "| a generated row |", // 7
      "<!-- exports:end -->", // 8
      "Prose after.", // 9
      "~~~", // 10
      "<!-- exports:end -->", // 11
      "~~~", // 12
    ].join("\n");

    expect(generatedRegions(text)).toEqual([{ end: 7, name: "exports", start: 5 }]);
    expect(proseLines("README.md", text)).toEqual([
      "1: Intro.",
      "5: Prose between.",
      "9: Prose after.",
    ]);

    // A region whose only end marker is the one a fence quotes is open, and blanks nothing.
    const quotedEnd = ["<!-- props:start -->", "Still read.", "```", "<!-- props:end -->", "```"];
    expect(generatedRegions(quotedEnd.join("\n"))).toEqual([
      { end: null, name: "props", start: 0 },
    ]);
    expect(proseLines("README.md", quotedEnd.join("\n"))).toContain("2: Still read.");
  });

  it("is opened by a marker alone on its line, and by none a sentence names", () => {
    const text = [
      "The table sits between `<!-- exports:start -->` and `<!-- exports:end -->`.", // 1
      "A paragraph an author wrote.", // 2
      "   <!-- props:start -->\r", // 3
      "| a generated row |\r", // 4
      "<!-- props:end -->  \r", // 5
      "Regenerate it rather than editing below <!-- exports:end -->", // 6
    ].join("\n");

    // The positive control: the marker a generator wrote is found under the indentation Markdown
    // leaves a block, a trailing space and a carriage return, and the two lines that only name
    // one stay prose.
    expect(generatedRegions(text)).toEqual([{ end: 4, name: "props", start: 2 }]);
    expect(proseLines("README.md", text)).toEqual([
      "1: The table sits between `<!-- exports:start -->` and `<!-- exports:end -->`.",
      "2: A paragraph an author wrote.",
      "6: Regenerate it rather than editing below <!-- exports:end -->",
    ]);
  });

  it("is opened by no marker indented as code is", () => {
    const text = [
      "A README that shows its markers:", // 1
      "", // 2
      "    <!-- exports:start -->", // 3
      "    <!-- exports:end -->", // 4
      "", // 5
      "Prose between.", // 6
      "\t<!-- props:start -->", // 7
      "Prose after.", // 8
      "<!-- props:end -->", // 9
    ].join("\n");

    expect(generatedRegions(text)).toEqual([]);
    expect(proseLines("README.md", text)).toEqual(
      expect.arrayContaining(["6: Prose between.", "8: Prose after."]),
    );
  });

  it("is none where its end marker is absent, so the rest of the file is still read", () => {
    const text = [
      "Before.",
      "<!-- exports:start -->",
      "A table whose end marker was deleted.",
      "The rest of the file.",
      "<!-- props:end -->",
    ].join("\n");

    expect(generatedRegions(text)).toEqual([{ end: null, name: "exports", start: 1 }]);
    expect(authoredText("README.md", text)).toBe(text);
    expect(proseLines("README.md", text)).toContain("4: The rest of the file.");
  });

  it("is named as the generators name theirs", () => {
    // Read off the generators' own sources, so a generator that writes a region under a new
    // name fails here until the reader knows it, and a name no generator writes leaves the list.
    const written = readdirSync(join(ROOT, "scripts", "generate"))
      .filter((entry) => /^generate-.*\.mjs$/.test(entry) && !entry.endsWith(".test.mjs"))
      .flatMap((entry) =>
        [
          ...readFileSync(join(ROOT, "scripts", "generate", entry), "utf8").matchAll(
            /"<!-- ([\w-]+):start -->"/g,
          ),
        ].map((match) => match[1]),
      );

    expect([...new Set(written)].sort()).toEqual([...GENERATED_REGIONS].sort());
  });

  it("is closed wherever a Markdown file of the tree opens one", () => {
    const markdown = authoredFiles(ROOT).filter((path) => path.endsWith(".md"));
    const regions = markdown.flatMap((path) =>
      generatedRegions(readText(ROOT, path) ?? "").map((region) => ({ ...region, path })),
    );

    console.log(`prose-sources (generated regions): ${regions.length} checked, 0 exempt`);

    // The walk's control: the package READMEs carry their tables.
    expect(markdown.length, "the walk found almost no Markdown").toBeGreaterThan(10);
    expect(regions.length, "the walk found no generated region").toBeGreaterThan(3);

    expect(
      regions
        .filter(({ end }) => end === null)
        .map(({ name, path, start }) => `${path}:${start + 1} opens ${name} and never closes it`),
      "these regions have no end marker, so the text under each is read as authored and its " +
        "generator refuses the file. Restore the marker",
    ).toEqual([]);
  });
});

describe("a fenced block of Markdown", () => {
  it("is no prose, under backticks and under tildes", () => {
    const text = [
      "Prose one.", // 1
      "```ts", // 2
      "const code = 1; // not prose", // 3
      "```", // 4
      "Prose two.", // 5
      "~~~", // 6
      "more code", // 7
      "~~~", // 8
      "Prose three.", // 9
    ].join("\n");

    expect(proseLines("README.md", text)).toEqual([
      "1: Prose one.",
      "5: Prose two.",
      "9: Prose three.",
    ]);
  });

  it("closes on its own character, at a run at least as long as the one that opened it", () => {
    const text = [
      "Prose one.", // 1
      "````md", // 2
      "```ts", // 3
      "const nested = 1;", // 4
      "```", // 5
      "~~~~", // 6
      "still code", // 7
      "````", // 8
      "Prose two.", // 9
      "~~~", // 10
      "```", // 11
      "code under tildes", // 12
      "~~~~", // 13
      "Prose three.", // 14
    ].join("\n");

    expect(proseLines("README.md", text)).toEqual([
      "1: Prose one.",
      "9: Prose two.",
      "14: Prose three.",
    ]);
  });

  it("stays open under a run of its character that carries text after it", () => {
    const text = ["```", "``` not a close", "code", "```", "Prose."].join("\n");

    expect(proseLines("README.md", text)).toEqual(["5: Prose."]);
  });
});

describe("a module's prose", () => {
  it("is its comments, and no `//` a string, a pattern or JSX text holds", () => {
    const text = [
      "// A line comment.", // 1
      'const url = "https://example.com/a//b";', // 2
      "const pattern = /\\/\\/ not a comment/;", // 3
      // oxlint-disable-next-line no-template-curly-in-string -- the planted line is source text.
      "const template = `// neither ${url} // is this`;", // 4
      "/** A doc comment. */", // 5
      "export const View = () => <p>see // this text</p>;", // 6
    ].join("\n");

    expect(proseLines("packages/probe/src/View.tsx", text)).toEqual([
      "1: A line comment.",
      "5: A doc comment.",
    ]);
  });

  it("is the comments of a JSON file, read as a module's are", () => {
    const text = [
      "{", // 1
      "  // Why the option is set.", // 2
      '  "compilerOptions": { "strict": true, "note": "// not a comment" },', // 3
      "  /* A block comment. */", // 4
      '  "include": ["src"]', // 5
      "}",
    ].join("\n");

    expect(proseLines("tsconfig.json", text)).toEqual([
      "2: Why the option is set.",
      "4: A block comment.",
    ]);
  });
});

describe("a stylesheet's prose", () => {
  it("is its block comments, and no marker a string or a url() holds", () => {
    const text = [
      "/* The root's tokens. */", // 1
      '.a { content: "/* shown */"; background: url(img/*.png); }', // 2
      "/**", // 3
      " * A doc comment,", // 4
      " * on two lines.", // 5
      " */", // 6
      ".b { color: red; } /* trailing */", // 7
    ].join("\n");

    expect(proseLines("packages/probe/src/styles.css", text)).toEqual([
      "1: The root's tokens.",
      "4: A doc comment,",
      "5: on two lines.",
      "7: trailing",
    ]);
  });
});

describe("a stylesheet's comments", () => {
  /** The text of each comment the scan finds, by the offsets it answers. */
  const commentsOf = (text) =>
    stylesheetComments(text).map(([start, end]) => text.slice(start, end));

  it("are each a pair of offsets from the opening marker to past the closing one, in order", () => {
    const text = "/* one */ .a { color: red; } /* two */";

    expect(stylesheetComments(text)).toEqual([
      [0, 9],
      [29, 38],
    ]);
    expect(commentsOf(text)).toEqual(["/* one */", "/* two */"]);
  });

  it("are none inside a string or an unquoted url(), whichever quote and whatever it escapes", () => {
    expect(
      commentsOf(
        [
          ".a { content: '/* single */'; }",
          '.b { content: "an escaped \\" quote /* still inside */"; }',
          ".c { background: url(img/*.png); }",
          '.d { background: url("img/*.png"); } /* real */',
        ].join("\n"),
      ),
    ).toEqual(["/* real */"]);
  });

  it("end an unclosed string at its line, and an unclosed comment at the end of the text", () => {
    // CSS ends an unclosed string at the line break, so the comment under it is one.
    expect(commentsOf('.a { content: "open; }\n/* after */')).toEqual(["/* after */"]);
    expect(stylesheetComments(".a { color: red; } /* never closed")).toEqual([[19, 34]]);
    expect(stylesheetComments("")).toEqual([]);
  });
});

describe("any other file", () => {
  it("is read whole", () => {
    expect(proseLines(".editorconfig", "root = true\n\n[*]\nindent_size = 2\n")).toEqual([
      "1: root = true",
      "3: [*]",
      "4: indent_size = 2",
    ]);
  });
});

describe("the line of an offset", () => {
  it("is 1 at the first offset, and the last line's at the last", () => {
    const text = "one\ntwo\n\nfour";
    const lineOf = lineIndex(text);

    expect(lineOf(0)).toBe(1);
    expect(lineOf(3)).toBe(1); // the line break ends the line it is on
    expect(lineOf(4)).toBe(2);
    expect(lineOf(8)).toBe(3); // an empty line is a line
    expect(lineOf(9)).toBe(4);
    expect(lineOf(text.length - 1)).toBe(4);
    expect(lineOf(text.length)).toBe(4);

    // A text of one line, and an empty one.
    expect(lineIndex("alone")(4)).toBe(1);
    expect(lineIndex("")(0)).toBe(1);
  });
});
