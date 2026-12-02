import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import ts from "@typescript/typescript6";
import { expect, it } from "vite-plus/test";

import { LICENCE_FILES } from "../../lib/licenceFiles.mjs";

/**
 * French copy sets a non-breaking space before a question mark and a colon.
 *
 * French typography spaces both from the word before them, and the space is a non-breaking one
 * (U+00A0) so that a line never ends on the word with the mark carried alone onto the next. A
 * plain space wraps there; no space at all is English punctuation in a French sentence. The rule
 * reads every module under a `fr` directory of a package's sources, which is where each package
 * keeps its French: the studio's copy, and the elements' words printed from the contract's table.
 *
 * Every string and template literal of those modules is read, the bodies of the functions that
 * build a sentence included, as a reader meets it: an escape such as `\u00a0` is read as the
 * character it stands for. A mark is held to the rule where it closes a clause, followed by a
 * blank, a closing quote or bracket, or the end of the literal. That leaves alone what is not
 * punctuation (`https://`, `10:30`, `?id=`), and a mark that follows another mark (`?!`).
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");

const NBSP = "\u00a0";

/** A question mark or a colon that closes a clause. */
const CLOSING_MARK = /[?:](?=[\s"'»)\]]|$)/g;

/**
 * unspacedMarks returns the excerpt ending on each closing ? or : of `text` that a non-breaking
 * space does not precede, so a failure names the sentence to fix.
 */
const unspacedMarks = (text) =>
  [...text.matchAll(CLOSING_MARK)]
    .filter(
      ({ index }) => index > 0 && text[index - 1] !== NBSP && !"?!:".includes(text[index - 1]),
    )
    .map(({ index }) => text.slice(Math.max(0, index - 40), index + 1));

/** frenchModules returns every hand-written or printed module under a `fr` directory of `dir`. */
const frenchModules = (dir, inFrench = false) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);

    if (entry.isDirectory()) {
      return frenchModules(full, inFrench || entry.name === "fr");
    }

    return inFrench && /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)
      ? [full]
      : [];
  });

/** literalTexts returns the text of every string and template literal of a module. */
const literalTexts = (file) => {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.ESNext,
    true,
  );
  const texts = [];

  const collect = (node) => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) {
      texts.push(node.text);
    }

    ts.forEachChild(node, collect);
  };

  collect(source);

  return texts;
};

it("reads a plain space, a missing space and a non-breaking one", () => {
  // The rule's own controls: a rule that answered nothing for every string would pass over every
  // module.
  expect(unspacedMarks("Supprimer cet itinéraire ? Il disparaît.")).toHaveLength(1);
  expect(unspacedMarks("Étape 1 : choisissez")).toHaveLength(1);
  expect(unspacedMarks("Supprimer cet itinéraire?")).toHaveLength(1);
  expect(unspacedMarks(`Supprimer cet itinéraire${NBSP}? Étape 1${NBSP}: choisissez`)).toEqual([]);
  expect(unspacedMarks(`Vraiment${NBSP}?!`)).toEqual([]);
  expect(unspacedMarks("https://mountaya.com/?id=1 à 10:30")).toEqual([]);
});

it("sets a non-breaking space before ? and : in every French module", () => {
  const packages = join(ROOT, "packages");
  const modules = readdirSync(packages, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => {
      const sources = join(packages, entry.name, "src");

      try {
        return frenchModules(sources);
      } catch {
        return [];
      }
    });
  const offenders = modules.flatMap((file) =>
    literalTexts(file)
      .flatMap(unspacedMarks)
      .map((excerpt) => `${relative(ROOT, file)}: ${excerpt}`),
  );

  // The floor: a walk that found nothing satisfies the rule and proves nothing.
  expect(modules.length).toBeGreaterThan(3);
  expect(modules.flatMap(literalTexts).length).toBeGreaterThan(1000);
  expect(offenders).toEqual([]);
});

it("sets a non-breaking space before ? and : in the French licence", () => {
  // The licence's translation is French a reader meets too. The root's copy is the one read:
  // `scripts/check/packaging/packaging.test.mjs` holds every package's copy byte for byte to it.
  const licence = readFileSync(join(ROOT, LICENCE_FILES[1]), "utf8");

  // The floor: a licence whose marks the rule no longer found would pass with nothing read.
  expect([...licence.matchAll(CLOSING_MARK)].length).toBeGreaterThan(5);
  expect(unspacedMarks(licence)).toEqual([]);
});
