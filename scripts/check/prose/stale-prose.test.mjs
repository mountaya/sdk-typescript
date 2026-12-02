import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vite-plus/test";

import {
  authoredFiles,
  readText,
  repositoryFiles,
  SKIPPED_DIRECTORIES,
  workspaceRoots,
} from "../../lib/proseSources.mjs";
import {
  compareToBaseline,
  GROWN_FIX,
  ratchet,
  SHRINK_COMMAND,
  shrinkBaseline,
  sizeOf,
} from "./proseBaseline.mjs";
import {
  ARGUED_COUNTS,
  countsOf,
  INVENTORY_COUNT,
  inventoryCountsIn,
  isHistory,
  judgeStaleProse as judge,
  NARRATION,
  narrationIn,
  PURPOSIVE,
  staleProseRules as RULES,
} from "./proseRules.mjs";

/**
 * The prose in this repository describes the code as it is, in the house's own punctuation.
 *
 * Each rule below marks a sentence that has gone stale or never met the house style, and each is
 * decidable from the text alone:
 *
 * - The em dash. The house style takes a comma, a colon, parentheses or a full stop instead,
 *   chosen sentence by sentence, and it covers what a user reads (UI copy, an error message, a
 *   tool description the agent is handed) as much as a comment.
 * - A sentence narrating a change. A comment describes the code in front of its reader; how the
 *   code came to be that way lives in git and in `.changeset/`. A narrated sentence is true only
 *   while its reader remembers what came before, and the next reader does not. `NARRATION` names
 *   the phrases: the ones that only ever tell a history, and the three past tenses a fixed defect
 *   is told in, which are what a thing `was a`, what it `became` and the failure it `threw`.
 * - A citation of an architecture decision record. The records live in `mountaya/platform`,
 *   where no consumer and no port author can open them, so a citation points at nothing. The
 *   reason it stands for belongs in the sentence.
 * - A doc comment's blank line joined onto the sentence above it (`DOCBLOCK_ASTERISK`). The
 *   asterisk that stood alone between two paragraphs reads as text at the end of the first, and
 *   an editor's hover and the published declaration run both paragraphs together after it.
 * - Platform-internal vocabulary: the platform's own implementation named by its in-house
 *   shorthand, and the product name of the identity service behind the studio's session. A
 *   consumer sees a renderer and a session cookie, and the prose names what they see.
 * - A count of an inventory: a number before a noun naming something the repository ships
 *   (`INVENTORY_COUNT`), where the number opens a sentence or follows a determiner, a partitive
 *   or a verb of what a package offers. A count is right on the day it is written and wrong once
 *   the set grows, and it is the kind of wrong that survives review: nobody rereads a paragraph
 *   to check whether the number is still the number. A count that argues for a structure rather
 *   than tallying an inventory passes in the shapes `ARGUED_COUNTS` states, each proven both ways
 *   below.
 *
 * ## Where each rule reads
 *
 * Every authored text file, as `lib/proseSources.mjs` defines one, with the reason for each skip
 * written there. The em dash, the citation and the vocabulary are refused anywhere in a file: a
 * string literal is UI copy or an error message, and JSX text is what a user reads. Narration is
 * read in prose only, meaning a module's comments and a document's text outside its code fences,
 * because a string saying a value is gone describes the program's state rather than its past, and
 * test names say exactly that all the time. A count is read in prose too: a string is data, and a
 * test title counts the fixture it builds.
 *
 * A pending changeset and every `CHANGELOG.md` are where the history lives, so narration there
 * is the point and only the other rules read them. A CHANGELOG is read like any other document
 * for the rest: `changeset version` prepends to it what `.changeset/` already held, which this
 * gate has already read, and the text below that is written by hand and ships in every tarball.
 *
 * ## Purposive uses
 *
 * Several of the phrases have a second reading that describes a program rather than its past: a
 * fixture used to populate a store, a draft that no longer exists while the editor runs, a seed no
 * longer in the list, the old token a rotation replaces with a new one, the stale tile at the old
 * position, a parser that threw on an empty body, the error an operation threw, what an instant
 * became once decoded. `PURPOSIVE` is the short list of shapes that mean the second thing, each
 * valued by the sentence saying why, and each proven in both directions below: a sentence it
 * excuses, and the narration written beside it that it must not. The examples on both sides are
 * sentences the tree carries, so a shape is tuned against the prose it governs rather than
 * against prose invented to fit it.
 *
 * One reading stays counted on purpose. A runtime state written after a definite subject, as in
 * "the drawn shape is no longer the query's output", uses the words narration uses in the order
 * narration uses them, and a shape wide enough to excuse it would excuse "the client no longer
 * retries" as well. Written as the state it is (once a hand reshapes it, the drawn shape is not
 * the query's output), the sentence passes and says the same thing. The past tenses are counted
 * the same way after a definite subject: a parser's state written as `the last character was a`
 * carriage return reads as the history of a parser, and in the present tense it reads as the rule.
 *
 * ## Why a baseline
 *
 * The tree breaks these rules today in most of its files, and a gate that lands red is a gate
 * somebody switches off. `stale-prose.baseline.json` holds today's count per file and per rule,
 * and `proseBaseline.mjs` states the ratchet: a count above its baseline fails and prints
 * every occurrence of that rule in the file with its line (a count cannot say which one is new),
 * a file the baseline does not name must be clean, and a baseline count above what the file holds
 * fails as stale until `SHRINK_COMMAND` lowers it.
 *
 * ## What it does not check
 *
 * - Narration in other words. A past tense is not narration by itself: three are read because a
 *   fixed defect is told in them, and a history told in any other verb passes.
 * - Which occurrence is new, for the reason above, nor whether a count that holds steady swapped
 *   a fixed sentence for a fresh violation in the same file.
 * - The en dash, a hyphen standing in for a dash, or any punctuation but the one the house style
 *   names.
 * - A doc comment's blank line joined onto a line that closes on no sentence mark (a code span,
 *   a link), or onto the start of the paragraph below it. The first is read the way a formula
 *   wrapping on its multiplication is written, and the second the way a list item is.
 * - A count whose noun is a pronoun or sits in another sentence, a count that reaches its noun
 *   across more than one word, and a noun `INVENTORY_COUNT` does not list: the list names what
 *   has been counted, not every noun that could be.
 * - A number after a preposition, a comparison, a conjunction or a name, and a pair in a
 *   module's comment. Each is a number a sentence passes through far more often than a tally,
 *   and a stale count written in one of those shapes passes.
 * - The meaning of a purposive shape. A narrated sentence written in one of those shapes passes
 *   (the old name of a renamed export, read as the name a rename discards at runtime), which is
 *   the price of not refusing the ordinary sentences each shape exists for.
 * - A README region a generator writes (the export and props tables). The text there is authored
 *   in the generator's source or in the docblocks it reads, and each rule reads it there: what the
 *   export table prints in an empty cell is fixed in `generate-readme-exports.mjs`, not in the
 *   tables.
 *
 * This file's own text passes its rules. Its patterns spell the dash as an escape, and each
 * refused example below spells one character of its forbidden word as an escape too, so this
 * file never carries the text it refuses.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");
const BASELINE = join(import.meta.dirname, "stale-prose.baseline.json");

/** Every authored file judged, computed once: each test over the real tree reads the same walk. */
let scanned = null;
const scan = () => {
  if (scanned === null) {
    const files = authoredFiles(ROOT).flatMap((path) => {
      const text = readText(ROOT, path);

      return text === null ? [] : [{ found: judge(path, text), path }];
    });

    scanned = {
      counts: Object.fromEntries(
        files
          .filter(({ found }) => Object.keys(found).length > 0)
          .map(({ found, path }) => [path, countsOf(found)]),
      ),
      files,
    };
  }

  return scanned;
};

/** A report line per count above its baseline, followed by every occurrence behind it. */
const describeOver = (over, files) =>
  over.flatMap(({ allowed, count, key, path }) => {
    const hits = files.find((file) => file.path === path)?.found[key] ?? [];

    return [
      `${path}: ${key} ${count}, baseline ${allowed} (${RULES[key]?.fix ?? "see RULES"})`,
      ...hits.map(({ line, text }) => `  ${path}:${line}  ${text}`),
    ];
  });

/**
 * How long a walk over the tree may take.
 *
 * It reads every authored file and parses every module to find its comments, which takes a
 * couple of seconds alone, and `mountaya/platform`'s `make test` runs these suites next to
 * its own. The ceiling catches a walk that never terminates, not one running slowly under load.
 */
const PROSE_SCAN_TIMEOUT_MS = 60_000;

describe("the rules", () => {
  /** How many occurrences of each rule a synthetic file carries. */
  const countIn = (path, text) => countsOf(judge(path, text));

  it("find the em dash anywhere in a file", () => {
    const dash = "\u2014";

    expect(countIn("packages/probe/src/rules/probe.ts", `// a pause ${dash} here\n`)).toEqual({
      "em-dash": 1,
    });
    expect(
      countIn("packages/probe/src/rules/probe.ts", `export const s = "a ${dash} b";\n`),
    ).toEqual({
      "em-dash": 1,
    });
    expect(
      countIn(
        "packages/probe/src/components/Probe.tsx",
        `export const P = () => <p>a ${dash} b</p>;\n`,
      ),
    ).toEqual({ "em-dash": 1 });
    expect(countIn("packages/probe/README.md", `One ${dash} two ${dash} three.\n`)).toEqual({
      "em-dash": 2,
    });
    expect(countIn(".changeset/probe.md", `A change ${dash} described.\n`)).toEqual({
      "em-dash": 1,
    });

    // The escape is how a test names the character as data, and it is not the character.
    expect(countIn("packages/probe/src/rules/probe.ts", 'export const s = "\\u2014";\n')).toEqual(
      {},
    );
  });

  it("find a decision-record citation in any of its spellings, and nothing that contains one", () => {
    for (const text of [
      "// the wire carries one unit (\u0041DR 0078)\n",
      "// see \u0041DR-0012\n",
      "// the \u0041DR says so\n",
      "// every \u0041DRs decision\n",
    ]) {
      expect(countIn("packages/probe/src/rules/probe.ts", text), text).toEqual({
        "decision-record": 1,
      });
    }

    expect(countIn("packages/probe/src/rules/probe.ts", "// an address, a LADRs\n")).toEqual({});
  });

  it("find the platform's in-house vocabulary, and the words that merely contain it", () => {
    for (const text of [
      "// the web\u0020impl reads the raw tile\n",
      "// the platform\u0020impl produces it\n",
      "/**\n * the web\n * impl reads it\n */\n",
      "// the \u004Fry cookie for the studio\n",
      'export const s = "\u004Fry session";\n',
    ]) {
      expect(countIn("packages/probe/src/rules/probe.ts", text), text).toEqual({
        "platform-vocabulary": 1,
      });
    }

    expect(
      countIn(
        "packages/probe/src/rules/probe.ts",
        "// memory, category, factory, an ory_kratos cookie name, an implementation\n",
      ),
    ).toEqual({});
  });

  it("find the blank line of a doc comment joined onto the sentence above it", () => {
    // The shape a joined blank line takes: a paragraph's last sentence, then the asterisk that
    // stood alone on the line below it.
    const joined =
      "/**\n * The created itinerary takes the editor\n * as it lands. *\n * A scope that takes no itinerary is refused.\n */\n";

    expect(judge("packages/probe/src/handlers/probe.ts", joined)).toEqual({
      "docblock-asterisk": [{ line: 3, text: "* as it lands. *" }],
    });

    // Every mark a sentence closes on, a trailing blank, a line ending in a carriage return, a
    // member's doc comment indented under its interface and a stylesheet's block comment.
    for (const [path, text] of [
      [
        "packages/probe/src/rules/probe.ts",
        "/**\n * Answers what it holds: *\n * the rest.\n */\n",
      ],
      ["packages/probe/src/rules/probe.ts", "/**\n * Is it held? *\n *\n */\n"],
      ["packages/probe/src/rules/probe.ts", "/**\n * It refuses! * \n */\n"],
      ["packages/probe/src/rules/probe.ts", "/**\n * One clause; *\n * another.\n */\n"],
      ["packages/probe/src/rules/probe.ts", "/**\r\n * It lands. *\r\n * Then.\r\n */\r\n"],
      [
        "packages/probe/src/rules/probe.ts",
        "interface P {\n  /**\n   * It lands. *\n   * Then.\n   */\n  a: 1;\n}\n",
      ],
      ["packages/probe/src/styles.css", "/*\n * The rail is quiet. *\n * Then.\n */\n"],
    ]) {
      expect(countIn(path, text), text).toEqual({ "docblock-asterisk": 1 });
    }

    // The same paragraphs with their blank line in place, a formula wrapping inside a code span
    // on its multiplication, a line closing on emphasis, a block's closing delimiter and a string
    // that merely holds the characters are each left alone.
    for (const text of [
      "/**\n * as it lands.\n *\n * A scope that takes no itinerary is refused.\n */\n",
      "/**\n * eye height `centerGround + altitude *\n * cos(pitch)`, behind the look-at.\n */\n",
      "/**\n * It is **not\n * optional**.\n */\n",
      "/**\n * It lands. */\n",
      'export const s = "as it lands. *";\n',
      "const area =\n  width *\n  height;\n",
    ]) {
      expect(countIn("packages/probe/src/rules/probe.ts", text), text).toEqual({});
    }
  });

  it("find narration in prose, across a line break, and never in a string", () => {
    const narrated = "The walk used to be src/ alone.";

    expect(countIn("packages/probe/src/rules/probe.ts", `// ${narrated}\n`)).toEqual({
      narration: 1,
    });
    expect(
      countIn(
        "packages/probe/src/rules/probe.ts",
        "/**\n * The client no\n * longer retries.\n */\n",
      ),
    ).toEqual({ narration: 1 });
    expect(
      countIn("packages/probe/src/rules/probe.ts", "// The client no\n// longer retries.\n"),
    ).toEqual({ narration: 1 });
    expect(countIn("packages/probe/src/rules/probe.css", `/* ${narrated} */\n`)).toEqual({
      narration: 1,
    });
    expect(countIn("packages/probe/README.md", `${narrated}\n`)).toEqual({ narration: 1 });

    // A string is UI copy or data, and a fence is code.
    expect(
      countIn("packages/probe/src/rules/probe.ts", `export const s = "${narrated}";\n`),
    ).toEqual({});
    expect(
      countIn(
        "packages/probe/src/components/Probe.tsx",
        `export const P = () => <p>${narrated}</p>;\n`,
      ),
    ).toEqual({});
    expect(countIn("packages/probe/README.md", `\`\`\`ts\n// ${narrated}\n\`\`\`\n`)).toEqual({});

    // A comment marker inside a literal opens no comment.
    expect(
      countIn("packages/probe/src/rules/probe.ts", `export const s = "// ${narrated}";\n`),
    ).toEqual({});
    expect(
      countIn("packages/probe/src/rules/probe.ts", `export const r = /\\/\\*[/*]/;\n// fine\n`),
    ).toEqual({});

    // A stylesheet's string and its unquoted url() are values a browser reads, not comments.
    expect(
      countIn("packages/probe/src/styles.css", `.probe::after { content: "/* ${narrated} */"; }\n`),
    ).toEqual({});
    expect(
      countIn(
        "packages/probe/src/styles.css",
        `.probe { background: url(/a/*.png); } /* ${narrated} */ .other { color: red; }\n`,
      ),
    ).toEqual({ narration: 1 });
  });

  it("find a fixed defect told in the past tense, and not the same words describing a program", () => {
    const count = (sentence) => countIn("packages/probe/src/rules/probe.ts", `// ${sentence}\n`);

    // What a thing was, what it turned into, the failure it raised.
    for (const narrated of [
      "There was a delay before the first frame.",
      "The first call threw.",
      "The entry file became a re-export.",
      "It was an exact dependency, pinned to one version.",
    ]) {
      expect(count(narrated), narrated).toEqual({ narration: 1 });
    }

    // The same three words where a program is what they describe.
    for (const described of [
      "A parser that threw here would fail every delete.",
      "Rejects with the error the operation threw.",
      "Answers what the instant became.",
      "Reports whether the key was a section name.",
      "The release was a few meters off the centreline.",
    ]) {
      expect(count(described), described).toEqual({});
    }

    // A string is data, here as everywhere.
    expect(
      countIn("packages/probe/src/rules/probe.ts", 'export const s = "The first call threw.";\n'),
    ).toEqual({});
  });

  it("leave narration to the history's own files, and hold them to every other rule", () => {
    const text = `The client no\u0020longer retries \u2014 a change.\n`;

    for (const path of [".changeset/probe.md", "packages/probe/CHANGELOG.md"]) {
      expect(countIn(path, text), path).toEqual({ "em-dash": 1 });
    }

    // A document about the release process is prose like any other, wherever it sits.
    for (const path of ["packages/probe/README.md", ".changeset/README.md"]) {
      expect(countIn(path, text), path).toEqual({ "em-dash": 1, narration: 1 });
    }
  });

  it("skip a README region a generator writes, and nothing around it", () => {
    const dash = "\u2014";
    const readme =
      `Intro ${dash} here.\n<!-- exports:start -->\n| \`a\` | ${dash} |\n<!-- exports:end -->\n` +
      `Outro ${dash} there.\n`;

    expect(judge("packages/probe/README.md", readme)).toEqual({
      "em-dash": [
        { line: 1, text: `Intro ${dash} here.` },
        { line: 5, text: `Outro ${dash} there.` },
      ],
    });
  });

  it("find a count of an inventory in prose, a CHANGELOG's included, and never in a string or a fence", () => {
    const counted = "It ships 27 controls and the three root gates.";

    expect(judge("packages/probe/README.md", `# Probe\n\n${counted}\n`)).toEqual({
      count: [
        { line: 3, text: counted },
        { line: 3, text: counted },
      ],
    });
    expect(countIn("packages/probe/src/rules/probe.ts", `// ${counted}\n`)).toEqual({ count: 2 });
    expect(countIn("packages/probe/CHANGELOG.md", `${counted}\n`)).toEqual({ count: 2 });
    expect(countIn(".changeset/probe.md", `${counted}\n`)).toEqual({ count: 2 });

    // The same text reworded says what the set is, and passes.
    expect(
      countIn("packages/probe/README.md", "It ships the root gates and every control.\n"),
    ).toEqual({});
    // A string is data and a fence is code.
    expect(
      countIn("packages/probe/src/rules/probe.ts", `export const s = "${counted}";\n`),
    ).toEqual({});
    expect(countIn("packages/probe/README.md", `\`\`\`ts\n// ${counted}\n\`\`\`\n`)).toEqual({});
  });

  it("find the counts the rule exists for, and not a count of a fixed structure", () => {
    const fires = (text) => countIn("README.md", `${text}\n`).count > 0;

    // Each of these is a count as a governed document writes one, so a pattern that stopped
    // matching them would report the same clean sweep.
    for (const shipped of [
      "Each of the 14 operations is a typed method",
      "any of the three entry points inside a server tree",
      "it ships 27 controls",
      "Four credentials, and they compose differently",
      "Four capabilities the studio cannot do for itself",
      "Three seams make the elements yours",
      "arrives in one of **six groups**",
      "Six exemptions exist, each valued by the sentence saying why",
      "**`put*` is `patch*` on the five operations that merge.**",
      "and the five `Collab*ChangedEvent` schemas",
      "silently skipping the two gates that need a sibling checkout",
      "does in the three browser examples",
      "Where the pictures come from: three glyph tables, the relief raster, two thumbnail seams",
      "The five merge writes are `PATCH`",
      "### Two README tables nobody writes",
    ]) {
      expect(fires(shipped), shipped).toBe(true);
    }

    // A count of a part of a fixed structure, a noun outside the inventory, a pronoun and a count
    // that reaches its noun across more than one word are each out of the rule's reach.
    for (const structure of [
      "fourteen of their names collide",
      "Two of the four boundary.test.ts files shell out to a build",
      "The client speaks to three surfaces",
      "**`put*` is `patch*` on every operation that merges.**",
      "Every merge write is `PATCH`",
      "any one of the hooks a panel reads",
      "Four of them, in `examples/`",
    ]) {
      expect(countIn("README.md", `${structure}\n`), structure).toEqual({});
    }
  });

  it("read a number as a count only where a sentence opens on it or an inventory leads to it", () => {
    const inDocument = (text) => countIn("README.md", `${text}\n`).count ?? 0;
    const inComment = (text) =>
      countIn("packages/probe/src/rules/probe.ts", `// ${text}\n`).count ?? 0;

    // Each of these is a comment's sentence that counts nothing that grows: a number the
    // sentence passes through on its way somewhere else, after a preposition, a comparison, a
    // conjunction or a proper name. Read anywhere, they pass.
    for (const passing of [
      "so two writes compare as one string",
      "an interface declared in two packages under one name fails",
      "a coordinate shorter than two entries is refused",
      "a name two entries of one package share",
      "an underscore where BCP 47 writes a hyphen",
      "the drawing is the one `buildWaypointCursor` writes",
      "the application's query cache, the one its hooks read",
      "red on the one that gates the merge",
      "the shared constants one module writes",
    ]) {
      expect(inDocument(passing), passing).toBe(0);
      expect(inComment(passing), passing).toBe(0);
    }

    // A pair a comment names sits in the code beside it, where a reader sees it whole. A
    // document names the same pair from somewhere the reader cannot see it grow.
    for (const pair of [
      "Two controls that are meant to be one share a tooltip.",
      "the draft value and the two handlers that commit on Enter",
    ]) {
      expect(inComment(pair), pair).toBe(0);
      expect(inDocument(pair), pair).toBe(1);
    }

    // Past a pair, the leads read in a comment as in a document.
    for (const counted of [
      "The view client with its four edit engines built in.",
      "It parses every module of the six packages.",
      "Three seams make the elements yours.",
      "Where the pictures come from: three glyph tables.",
      "A sink throwing on any of three tools.",
      "The package exposes 12 hooks.",
    ]) {
      expect(inComment(counted), counted).toBe(1);
      expect(inDocument(counted), counted).toBe(1);
    }
  });

  it("report a violation with the line it is on", () => {
    expect(
      judge("packages/probe/src/rules/probe.ts", "const a = 1;\n\n// It used to be two.\n"),
    ).toEqual({ narration: [{ line: 3, text: "// It used to be two." }] });
  });
});

describe("where the history lives", () => {
  it("is a pending changeset and a CHANGELOG, at any depth, and no other file", () => {
    // Narration there is the file's content, so the narration rule leaves these alone. A path
    // read as history by mistake is a file whose every past tense passes.
    expect(
      [
        ".changeset/a-change-told-as-it-happened.md",
        "CHANGELOG.md",
        "packages/client/CHANGELOG.md",
      ].filter((path) => !isHistory(path)),
    ).toEqual([]);
    expect(
      [
        // The release process, documented: prose like any other.
        ".changeset/README.md",
        "README.md",
        "packages/client/README.md",
        "packages/client/src/changelog.ts",
        "scripts/release/changelog.test.mjs",
      ].filter(isHistory),
    ).toEqual([]);
  });
});

describe("the purposive shapes", () => {
  /** How many narration phrases a sentence carries once every purposive shape has read it. */
  const narrated = (sentence) => narrationIn(sentence).length;

  it("value every entry by a sentence of its own, with examples both ways", () => {
    for (const { legal, name, reason, refused } of PURPOSIVE) {
      expect(reason.length, `${name} needs a reason, not a label`).toBeGreaterThanOrEqual(60);
      expect(reason, `${name} is not a sentence`).toMatch(/\.$/);
      expect(legal.length, `${name} proves nothing it excuses`).toBeGreaterThan(0);
      expect(refused.length, `${name} proves nothing it refuses`).toBeGreaterThan(0);
    }
  });

  for (const { legal, name, refused } of PURPOSIVE) {
    it(`${name}: excuses what it is for, and not the narration beside it`, () => {
      for (const sentence of legal) {
        // Each example carries a phrase, or it would prove nothing by passing.
        expect([...sentence.matchAll(NARRATION)].length, sentence).toBeGreaterThan(0);
        expect(narrated(sentence), `${name} should excuse: ${sentence}`).toBe(0);
      }

      for (const sentence of refused) {
        expect(narrated(sentence), `${name} should not excuse: ${sentence}`).toBe(1);
      }
    });
  }
});

describe("the argued counts", () => {
  it("value every entry by a sentence of its own, with examples both ways", () => {
    for (const { legal, name, reason, refused } of ARGUED_COUNTS) {
      expect(reason.length, `${name} needs a reason, not a label`).toBeGreaterThanOrEqual(60);
      expect(reason, `${name} is not a sentence`).toMatch(/\.$/);
      expect(legal.length, `${name} proves nothing it excuses`).toBeGreaterThan(0);
      expect(refused.length, `${name} proves nothing it refuses`).toBeGreaterThan(0);
    }
  });

  for (const { legal, name, refused } of ARGUED_COUNTS) {
    it(`${name}: excuses what it is for, and not the count beside it`, () => {
      for (const sentence of legal) {
        // Each example carries a count the rule reports once the shape is cut off after it, or
        // it would prove nothing by passing.
        const [match] = [...sentence.matchAll(INVENTORY_COUNT)];

        expect(match, sentence).toBeDefined();
        expect(
          inventoryCountsIn(sentence.slice(0, (match?.index ?? 0) + (match?.[0].length ?? 0))),
          `${name} excuses no count: ${sentence}`,
        ).toHaveLength(1);
        expect(inventoryCountsIn(sentence), `${name} should excuse: ${sentence}`).toEqual([]);
      }

      for (const sentence of refused) {
        expect(
          inventoryCountsIn(sentence).length,
          `${name} should not excuse: ${sentence}`,
        ).toBeGreaterThan(0);
      }
    });
  }
});

describe("the ratchet", () => {
  const baseline = { "a.ts": { "em-dash": 2 }, "b.ts": { narration: 1 } };

  it("fails a planted count above its baseline, a file the baseline does not name, and a stale entry", () => {
    const { over, stale } = compareToBaseline(
      { "a.ts": { "em-dash": 3 }, "c.ts": { "decision-record": 1 } },
      baseline,
    );

    expect(over).toEqual([
      { allowed: 2, count: 3, key: "em-dash", path: "a.ts" },
      { allowed: 0, count: 1, key: "decision-record", path: "c.ts" },
    ]);
    expect(stale).toEqual([{ allowed: 1, count: 0, key: "narration", path: "b.ts" }]);
  });

  it("reports a planted violation by file, rule and line", () => {
    const path = "packages/probe/src/rules/probe.ts";
    const found = judge(path, "const a = 1;\n// a pause \u2014 here\n");

    expect(
      describeOver(compareToBaseline({ [path]: countsOf(found) }, {}).over, [{ found, path }]),
    ).toEqual([
      `${path}: em-dash 1, baseline 0 (${RULES["em-dash"].fix})`,
      `  ${path}:2  // a pause \u2014 here`,
    ]);
  });

  it("shrinks and never widens", () => {
    expect(
      shrinkBaseline(
        { "a.ts": { "em-dash": 1, narration: 4 }, "c.ts": { "em-dash": 1 } },
        baseline,
      ),
    ).toEqual({ "a.ts": { "em-dash": 1 } });
  });
});

describe("the tree", () => {
  it(
    "walks every authored file, and nothing a program writes",
    () => {
      const { files } = scan();
      const paths = files.map(({ path }) => path);

      // Positive controls: a walk that found nothing reports a clean tree in a clean tree's words.
      expect(paths.length, "the walk found almost no files").toBeGreaterThan(1000);
      expect(paths).toEqual(
        expect.arrayContaining([
          ".changeset/README.md",
          ".editorconfig",
          "AGENTS.md",
          "README.md",
          "packages/client/README.md",
          "packages/elements/src/editor/rules/contract.ts",
          "scripts/check/prose/stale-prose.test.mjs",
          "tsconfig.base.json",
        ]),
      );
      expect(paths.some((path) => path.startsWith("examples/"))).toBe(true);
      expect(paths.some((path) => path.startsWith("tests/"))).toBe(true);

      // Every directory a tool has written where tools write, as it stands on disk today. On a
      // fresh clone there may be none, and the synthetic tree below proves the rule either way.
      const written = ["", ...workspaceRoots(ROOT)]
        .flatMap((at) =>
          Object.entries(SKIPPED_DIRECTORIES)
            .filter(([, { where }]) => where === "roots")
            .map(([name]) => (at === "" ? name : `${at}/${name}`)),
        )
        .filter((directory) => existsSync(join(ROOT, directory)));

      expect(
        paths.filter(
          (path) =>
            written.some((directory) => path.startsWith(`${directory}/`)) ||
            /(?:^|\/)(?:node_modules|\.git)\//.test(path) ||
            path.endsWith(".gen.ts") ||
            path === "package-lock.json",
        ),
      ).toEqual([]);
    },
    PROSE_SCAN_TIMEOUT_MS,
  );

  it("skips a directory a tool writes only where the tool writes it", () => {
    const root = mkdtempSync(join(tmpdir(), "stale-prose-walk-"));
    const write = (path) => {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(
        join(root, path),
        path === "package.json" ? '{ "workspaces": ["packages/*", "tests/browser"] }\n' : "x\n",
      );
    };

    try {
      for (const path of [
        "package.json",
        // What a build, a coverage run and a browser run write, at a root and at a workspace.
        "coverage/index.html",
        "coverage/cache.json",
        "packages/probe/dist/index.js",
        "packages/probe/coverage/lcov.info",
        "packages/probe/node_modules/dep/index.js",
        "tests/browser/test-results/trace.txt",
        // Authored directories that share a name with one: a topic, a fixture, a script's own.
        "packages/probe/src/coverage/rules/terrain.ts",
        "packages/probe/src/dist/rules/distance.ts",
        "packages/probe/src/constructor/rules/build.ts",
        "tests/browser/fixtures/test-results/summary.ts",
        "scripts/coverage/report.mjs",
      ]) {
        write(path);
      }

      expect(repositoryFiles(root)).toEqual([
        "package.json",
        "packages/probe/src/constructor/rules/build.ts",
        "packages/probe/src/coverage/rules/terrain.ts",
        "packages/probe/src/dist/rules/distance.ts",
        "scripts/coverage/report.mjs",
        "tests/browser/fixtures/test-results/summary.ts",
      ]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it("refuses a workspace pattern it cannot expand rather than walking past it", () => {
    const root = mkdtempSync(join(tmpdir(), "stale-prose-workspaces-"));

    try {
      writeFileSync(join(root, "package.json"), '{ "workspaces": ["packages/**"] }\n');
      mkdirSync(join(root, "packages"));

      expect(() => workspaceRoots(root)).toThrow(/"\*\*" is not one workspaceRoots expands/);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it(
    "carries no more stale prose than its baseline, and the baseline no more than the tree",
    () => {
      const { counts, files } = scan();
      const { baseline, grown, over, stale } = ratchet(BASELINE, counts);
      const size = sizeOf(baseline);
      const perRule = Object.keys(RULES)
        .map((rule) => {
          const total = Object.values(baseline).reduce((sum, keys) => sum + (keys[rule] ?? 0), 0);

          return `${rule} ${total}`;
        })
        .join(", ");

      // Printed before the assertions, so a growing baseline is something a reader SEES on a red
      // run as well as a green one.
      console.log(
        `stale-prose: ${files.length} checked, ${size.files} exempt ` +
          `(baseline ${size.occurrences} occurrences: ${perRule})`,
      );

      expect(
        describeOver(over, files),
        "these files carry more stale prose than stale-prose.baseline.json holds for them. " +
          "Rewrite the new occurrences as each rule's fix says; a file the baseline does not " +
          "name must carry none",
      ).toEqual([]);

      expect(
        stale.map(
          ({ allowed, count, key, path }) => `${path}: ${key} baseline ${allowed}, now ${count}`,
        ),
        `these baseline entries hold more than the tree carries. Shrink them with ${SHRINK_COMMAND}; ` +
          "the baseline only shrinks",
      ).toEqual([]);

      expect(grown, GROWN_FIX).toEqual([]);
    },
    PROSE_SCAN_TIMEOUT_MS,
  );

  it("holds the gate's own files to the rules with no baseline entry", () => {
    const own = [
      "scripts/check/prose/stale-prose.test.mjs",
      "scripts/check/prose/stale-prose.baseline.json",
      "scripts/check/prose/proseBaseline.mjs",
      "scripts/check/prose/proseRules.mjs",
      "scripts/lib/proseSources.mjs",
    ];
    const baseline = JSON.parse(readFileSync(BASELINE, "utf8"));

    for (const path of own) {
      expect(judge(path, readFileSync(join(ROOT, path), "utf8")), path).toEqual({});
      expect(baseline[path], path).toBeUndefined();
    }
  });

  it("keeps a baseline of positive counts under rules that exist", () => {
    const baseline = JSON.parse(readFileSync(BASELINE, "utf8"));

    for (const [path, keys] of Object.entries(baseline)) {
      for (const [rule, count] of Object.entries(keys)) {
        expect(rule in RULES, `${path} names a rule that does not exist: ${rule}`).toBe(true);
        expect(Number.isInteger(count) && count > 0, `${path} ${rule}: ${count}`).toBe(true);
      }
    }
  });
});
