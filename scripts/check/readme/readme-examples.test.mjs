import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vite-plus/test";

/**
 * A README snippet and the example that runs it, held byte-identical.
 *
 * `check-readme-snippets.mjs` already compiles every fence against the real declarations, which
 * catches a snippet naming a prop that does not exist. It cannot catch the next thing: a snippet
 * that type-checks and does not WORK: a provider missing from the tree, a stylesheet nobody
 * imports, an effect that needs a DOM. The example in `examples/` is the answer to that, because
 * it is built by a real bundler and can be run.
 *
 * That only helps while the two say the same thing, and the ordinary way they stop is that
 * somebody improves one of them. So the README declares which file each snippet lives in, and
 * this fails on the first character of drift.
 *
 * The direction is deliberate: the EXAMPLE is where the code lives, and the README quotes it.
 * A reader who wants to run what they are reading has somewhere to go, and a contributor
 * editing the example cannot leave the documentation behind.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");

/**
 * The comment a README fence carries to say which file it is quoting.
 *
 * Both tags, because the two kinds of example are two different claims: a `tsx` fence quotes a
 * component a bundler builds, and a `ts` fence quotes a program `node` runs. A gate that read
 * only the first would have gone on passing over a Node example, comparing nothing and
 * reporting green, which is the same vacuity the count at the end of this file exists to catch.
 */
const DECLARATION = /<!--\s*example:\s*(\S+)\s*-->\s*\n+```tsx?\n([\s\S]*?)```/g;

/**
 * A marker alone, whatever follows it. `DECLARATION` pairs a marker with the fence right under
 * it, so a marker that another comment, an attributed fence or another tag separates from its
 * fence pairs with nothing and compares nothing: the count of these against the count of pairs
 * is what names it.
 */
const MARKER = /<!--\s*example:\s*(\S+)\s*-->/g;

/** The files a text's markers name, and the ones `DECLARATION` pairs with a fence. */
const quotedIn = (text) => ({
  marked: [...text.matchAll(MARKER)].map(([, file]) => file),
  paired: [...text.matchAll(DECLARATION)].map(([, file]) => file),
});

/**
 * Every README that could quote an example: the root's, and every package's.
 *
 * Derived rather than listed. A hand-kept list of the READMEs that quote an example leaves a
 * marker added to any other README governed by nothing, and the failure is silent in the
 * direction that matters: the snippet and the example drift apart and the gate that exists to
 * notice never looks. A list of which READMEs MAY carry a marker is a different decision from
 * which ones DO, and only the second is checkable.
 *
 * The examples' own READMEs stay out: an example whose README quoted itself would pass this
 * trivially.
 */
const READMES = [
  "README.md",
  ...readdirSync(join(ROOT, "packages"))
    .map((pkg) => join("packages", pkg, "README.md"))
    .filter((readme) => existsSync(join(ROOT, readme))),
];

describe("README examples", () => {
  it("quotes an example that exists, in every README that claims one", () => {
    // The declaration is a path, and a path can go stale in one edit: a file moved, an example
    // renamed. Without this the next assertion would read an empty file and compare it against
    // a snippet, which reports as drift and sends a reader looking in the wrong place.
    for (const readme of READMES) {
      const source = readFileSync(join(ROOT, readme), "utf8");

      for (const [, file] of source.matchAll(DECLARATION)) {
        expect(
          () => readFileSync(join(ROOT, file), "utf8"),
          `${readme} quotes ${file}`,
        ).not.toThrow();
      }
    }
  });

  it("keeps every quoted snippet byte-identical to the file it names", () => {
    const compared = [];

    for (const readme of READMES) {
      const source = readFileSync(join(ROOT, readme), "utf8");

      for (const [, file, snippet] of source.matchAll(DECLARATION)) {
        // Trailing whitespace only: a fence ends with a newline before its closing backticks and
        // a file ends with one too, and neither is a difference anybody meant.
        expect(snippet.trimEnd(), `${readme} has drifted from ${file}`).toBe(
          readFileSync(join(ROOT, file), "utf8").trimEnd(),
        );

        compared.push(file);
      }
    }

    // The honesty half. A regular expression that stopped matching (a fence retagged, the
    // comment reworded) would compare nothing and pass, which is the failure mode a
    // structural gate has and a hand-written one does not.
    expect(compared.length).toBeGreaterThan(0);
  });

  it("pairs every marker with the fence it is written over", () => {
    // The reader's control: a marker a skip comment, a file name on the fence or a longer tag
    // separates from its fence is a marker, and is no pair.
    const fence = "```tsx\nexport const App = () => null;\n```\n";

    expect(
      quotedIn(
        [
          `<!-- example: examples/one/src/App.tsx -->\n\n${fence}`,
          `<!-- example: examples/two/src/App.tsx -->\n<!-- entry:skip the wider address -->\n${fence}`,
          `<!-- example: examples/three/src/App.tsx -->\n\n${fence.replace("tsx", 'tsx title="App.tsx"')}`,
          `<!-- example: examples/four/src/main.ts -->\n\n${fence.replace("tsx", "typescript")}`,
        ].join("\n"),
      ),
    ).toEqual({
      marked: [
        "examples/one/src/App.tsx",
        "examples/two/src/App.tsx",
        "examples/three/src/App.tsx",
        "examples/four/src/main.ts",
      ],
      paired: ["examples/one/src/App.tsx"],
    });

    // Every README, each by its own count: one comparison somewhere in the repository would
    // satisfy a floor over all of them.
    for (const readme of READMES) {
      const { marked, paired } = quotedIn(readFileSync(join(ROOT, readme), "utf8"));

      expect(paired, `${readme} holds a marker no fence is compared under`).toEqual(marked);
    }
  });
});
