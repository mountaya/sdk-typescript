#!/usr/bin/env node
// Writes the elements' words and design tokens from the contract's tables, sdk/elements/words.json
// and sdk/elements/tokens.json of the `mountaya/schemas` checkout beside this repository:
//
//   packages/elements/src/i18n/rules/words.gen.ts          the English words
//   packages/elements/src/i18n/rules/endonyms.gen.ts       each label language's name in itself
//   packages/elements/src/i18n/fr/rules/words.gen.ts       the French words, on their own entry
//   packages/elements/src/style/rules/layout.gen.ts         the panels', readout's and watermark's measures
//   packages/elements-react/src/theme/rules/tokens.gen.ts  the colours and the dash, as CSS values
//
//   node scripts/generate/generate-elements-data.mjs            # write
//   node scripts/generate/generate-elements-data.mjs --check    # compare only, non-zero on drift
//
// Every Mountaya SDK prints the same two tables, so the words a button carries and the colours it
// is drawn in are one answer in three languages. The modules hold data alone. The section types,
// the functions a counted word and a clause become, the words only this SDK draws (Street View,
// the video overlay, the editing menu) and the sizes, fonts and shadow offsets the tokens leave to
// each platform stay hand-written beside them, and their tests hold them to the tables' keys.
//
// `scripts/check/contract/contract-checkout.test.mjs` renders the modules from the checkout and
// compares them with the files on disk, so a table that moved fails the root suite until this runs
// again. That check sits there rather than in a package's lint for the reason its header gives: a
// package task's cache is keyed on files the task graph knows, and the sibling checkout is none of
// them.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import process from "node:process";

import { isDirectRun } from "../lib/directRun.mjs";
import { schemasCheckout } from "../lib/schemasCheckout.mjs";

/** This repository's root: the nearest ancestor whose manifest declares the workspaces. */
const repositoryRoot = () => {
  let directory = import.meta.dirname;

  for (;;) {
    const manifest = join(directory, "package.json");

    if (existsSync(manifest) && "workspaces" in JSON.parse(readFileSync(manifest, "utf8"))) {
      return directory;
    }

    const parent = dirname(directory);

    if (parent === directory) {
      throw new Error(
        `generate-elements-data.mjs found no workspace root above ${import.meta.dirname}.`,
      );
    }

    directory = parent;
  }
};

const ROOT = repositoryRoot();

/**
 * The contract's elements data, in the schemas checkout beside this repository, or in the one
 * `MOUNTAYA_SCHEMAS_DIR` names.
 */
const ELEMENTS = join(schemasCheckout(ROOT).directory, "sdk", "elements");

/** The two tables the modules are printed from. */
const WORDS_PATH = join(ELEMENTS, "words.json");
const TOKENS_PATH = join(ELEMENTS, "tokens.json");

/** The modules this generator writes, by what each holds. */
const TARGETS = {
  endonyms: join(ROOT, "packages", "elements", "src", "i18n", "rules", "endonyms.gen.ts"),
  english: join(ROOT, "packages", "elements", "src", "i18n", "rules", "words.gen.ts"),
  french: join(ROOT, "packages", "elements", "src", "i18n", "fr", "rules", "words.gen.ts"),
  layout: join(ROOT, "packages", "elements", "src", "style", "rules", "layout.gen.ts"),
  tokens: join(ROOT, "packages", "elements-react", "src", "theme", "rules", "tokens.gen.ts"),
};

/** The header every module carries, naming the table it was printed from. */
const header = (what, table) => [
  "// GENERATED FILE. DO NOT EDIT.",
  "//",
  `// ${what}, from the ${table} table of mountaya/schemas`,
  `// (sdk/elements/${table}.json), printed by scripts/generate/generate-elements-data.mjs.`,
  "// Regenerate with: npm run generate:elements",
  "",
];

/** A key as TypeScript writes it: bare where it is an identifier, quoted otherwise. */
const key = (name) => (/^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name));

/** A value of a table as TypeScript source, an object's members two spaces in per level. */
const source = (value, indent = "") => {
  if (typeof value === "string" || typeof value === "number") {
    return JSON.stringify(value);
  }

  if (Array.isArray(value)) {
    return `[${value.map((member) => source(member, indent)).join(", ")}]`;
  }

  const inner = `${indent}  `;
  const members = Object.entries(value).map(
    ([name, member]) => `${inner}${key(name)}: ${source(member, inner)},`,
  );

  return `{\n${members.join("\n")}\n${indent}}`;
};

/** A module exporting one constant, with the doc comment it carries. */
const module = (what, table, doc, name, value) =>
  [
    ...header(what, table),
    "/**",
    ...doc.map((line) => (line === "" ? " *" : ` * ${line}`)),
    " */",
    `export const ${name} = ${source(value)} as const;`,
    "",
  ].join("\n");

/**
 * A colour of the tokens table as the CSS value the stylesheet writes: its hexadecimal digits
 * where it is opaque, and `rgb()` with its opacity as a percentage where it is not.
 */
const css = ({ hex, opacity }) => {
  if (opacity === undefined) {
    return hex;
  }

  const [red, green, blue] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));

  return `rgb(${red} ${green} ${blue} / ${Number((opacity * 100).toFixed(4))}%)`;
};

/** Every scheme a token states, as CSS: the colours of a list, a colour, or the lengths of a dash. */
const schemesOf = (token, value) =>
  Object.fromEntries(Object.entries(token).map(([scheme, stated]) => [scheme, value(stated)]));

/**
 * renderElementsData prints the modules from the two tables as `schemas` writes them, keyed by
 * the path each is written to. It reads nothing and writes nothing.
 */
export const renderElementsData = (words, tokens) => {
  const english = words.languages.en;
  const french = words.languages.fr;
  if (english === undefined || french === undefined) {
    throw new Error("the words table holds no English or no French");
  }

  const wordsDoc = (language, built, file) => [
    `Every word of the table in ${language}, by section: a string, a template holding \`{name}\``,
    "placeholders, or the forms of a counted word, each named as CLDR's plural rules name it.",
    `${built} builds its \`ElementsStrings\` from it, beside the words only this SDK draws, and`,
    `${file} holds each section to the table's keys.`,
  ];

  return new Map([
    [
      TARGETS.english,
      module(
        "The elements' words in English",
        "words",
        wordsDoc("English", "`strings.ts`", "`strings.test.ts`"),
        "englishWords",
        english,
      ),
    ],
    [
      TARGETS.endonyms,
      module(
        "Each label language's name in itself",
        "words",
        [
          "Each label language's name in its own tongue, the same in every language: a French reader",
          "picking German reads `Deutsch`. `language.ts` publishes it as `languageEndonym`.",
        ],
        "endonyms",
        words.endonyms,
      ),
    ],
    [
      TARGETS.french,
      module(
        "The elements' words in French",
        "words",
        wordsDoc("French", "`fr.ts`", "`i18n/rules/strings.test.ts`"),
        "frenchWords",
        french,
      ),
    ],
    [
      TARGETS.layout,
      [
        ...header("The measures the elements are laid out by", "tokens"),
        "/**",
        " * Each measure of the tokens table's `layout`, in logical pixels or as a count: the panels the",
        " * controls open, the readout and the watermark. `panelLayout.ts` and `organization.ts` read",
        " * them, and the stylesheet's own figures are held to them.",
        " */",
        `export const elementsLayout = ${source(tokens.layout)} as const;`,
        "",
      ].join("\n"),
    ],
    [
      TARGETS.tokens,
      [
        ...header("The colours and the dash the elements are drawn with", "tokens"),
        "/**",
        " * Each colour token's CSS value under the light scheme, and under the dark scheme where it",
        " * states one. `tokens.ts` publishes the light values as `elementsTokens`, and the stylesheet",
        " * assigns the dark ones, which `elementTokens.test.ts` holds to these.",
        " */",
        `export const tokenColors = ${source(
          Object.fromEntries(
            Object.entries(tokens.colors).map(([name, token]) => [name, schemesOf(token, css)]),
          ),
        )} as const;`,
        "",
        "/** The colour of each layer of each shadow token, as CSS values, in the order drawn. */",
        `export const tokenShadowColors = ${source(
          Object.fromEntries(
            Object.entries(tokens.shadows).map(([name, token]) => [
              name,
              schemesOf(token, (layers) => layers.map(css)),
            ]),
          ),
        )} as const;`,
        "",
        "/** Each dash token as the value of SVG's `stroke-dasharray`: lengths drawn and skipped. */",
        `export const tokenDashes = ${source(
          Object.fromEntries(
            Object.entries(tokens.dashes).map(([name, token]) => [
              name,
              schemesOf(token, (lengths) => lengths.join(" ")),
            ]),
          ),
        )} as const;`,
        "",
      ].join("\n"),
    ],
  ]);
};

/** readElementsData reads the two tables, or throws naming the one that is not there. */
export const readElementsData = () => {
  for (const path of [WORDS_PATH, TOKENS_PATH]) {
    if (!existsSync(path)) {
      throw new Error(
        `${path} is not there: check mountaya/schemas out beside this repository, since the elements' words and tokens are printed from it.`,
      );
    }
  }

  return [
    JSON.parse(readFileSync(WORDS_PATH, "utf8")),
    JSON.parse(readFileSync(TOKENS_PATH, "utf8")),
  ];
};

const main = () => {
  const check = process.argv.includes("--check");
  const files = renderElementsData(...readElementsData());
  const drifted = [...files].filter(
    ([path, content]) => !existsSync(path) || readFileSync(path, "utf8") !== content,
  );

  if (check) {
    if (drifted.length > 0) {
      console.error(
        `generate-elements-data: drifted: ${drifted.map(([path]) => relative(ROOT, path)).join(", ")}`,
      );
      console.error("Regenerate with: npm run generate:elements");
      process.exit(1);
    }

    console.log(`generate-elements-data: ${files.size} modules match the contract's tables`);

    return;
  }

  for (const [path, content] of drifted) {
    writeFileSync(path, content);
  }

  console.log(
    `generate-elements-data: ${files.size} modules from the contract's tables, ${drifted.length} rewritten`,
  );
};

if (isDirectRun(import.meta.url)) {
  main();
}
