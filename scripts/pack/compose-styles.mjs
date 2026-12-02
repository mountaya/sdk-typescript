// Writes each package's published stylesheets, composed from everything a consumer would
// otherwise have had to import by hand.
//
//   node ../../scripts/pack/compose-styles.mjs
//   node ../../scripts/pack/compose-styles.mjs --notice
//
// One script for every package, because every package asks the same question. What a package
// publishes is "everything you need to look right", which is often more than one file, so the
// answer is a list of inputs, and the table below holds each package's.
//
// **The consumer story is the whole point.** A studio needs one stylesheet import, named in the
// README. Composed rather than left to the consumer, because the uncomposed form is every sheet of
// ours and every one of Mantine's, and each one a consumer misses renders as a surface that is
// subtly or completely unstyled, with nothing to fail.
//
// Concatenated rather than `@import`ed: a bare `@import "@mountaya/elements/styles.css"` is a
// bare specifier, which plain CSS cannot resolve. It works only if the consumer's bundler
// happens to rewrite it, and fails silently in a plain `<link>` or in a bundler configured not
// to. One flat file works everywhere.
//
// The comments go. These sheets are documented the way the TypeScript beside them is (a
// paragraph above each block saying which surface it paints and why the rule is the shape it
// is), which is right for a reader of the source and is dead weight in every consumer's bundle.
// Stripping them is safe in a way minifying is not: a comment has no cascade, no specificity and
// no lowering behaviour, so removing one cannot change what a browser paints. Nothing else is
// touched (no minifier, no autoprefixer, no LightningCSS): the custom properties are the
// package's theming contract, and lowering them is exactly what `src/styles.css` warns against.
//
// A sheet that holds another project's rules says so in its banner, since the comments that said it
// in the input are gone, and `--notice` writes the file the banner points at:
// THIRD-PARTY-NOTICES.txt at the package's root, with each project's own licence file reproduced.
// `scripts/check/packaging/packaging.test.mjs` holds the banner, the file and the manifest's
// `files` together.

import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import { isDirectRun } from "../lib/directRun.mjs";

const require = createRequire(import.meta.url);

/** The file a package ships beside a sheet that holds another project's rules. */
export const NOTICE_FILE = "THIRD-PARTY-NOTICES.txt";

/**
 * dependencyCss names a sheet inside an installed package, by its own export path, and the
 * cascade layer it is wrapped in when it takes one.
 */
const dependencyCss = (specifier, layer) =>
  layer === undefined
    ? { kind: "dependency", specifier }
    : { kind: "dependency", specifier, layer };

/** ownCss names a sheet in the composing package's own source tree. */
const ownCss = (relative) => ({ kind: "own", relative });

/** builtCss names a sheet in a workspace sibling's `dist`, which the task graph has already built. */
const builtCss = (packageName, sheet = "styles.css") => ({ kind: "built", packageName, sheet });

/**
 * Every project whose stylesheet a composed sheet may hold, with the terms it is held under.
 *
 * A sheet that takes one of `packages` as an input redistributes that project's rules, and both
 * licences below ask a redistribution to reproduce the project's notice. `licence` is the SPDX
 * identifier the banner states, and `licenceFile` is the file inside each installed package that
 * {@link noticeOf} reproduces. An input from a package no entry names is refused by
 * {@link worksOf}, so a third sheet cannot be composed before its terms are written here.
 */
export const thirdPartyWorks = {
  maplibre: {
    title: "MapLibre GL JS",
    licence: "BSD-3-Clause",
    licenceFile: "LICENSE.txt",
    packages: ["maplibre-gl"],
  },
  mantine: {
    title: "Mantine",
    licence: "MIT",
    licenceFile: "LICENSE",
    packages: ["@mantine/core", "@mantine/dates", "@mantine/dropzone", "@mantine/code-highlight"],
  },
};

/**
 * Every sheet each package publishes, and what goes into it, in cascade order.
 *
 * One table rather than a config file per package, and for the same reason
 * `scripts/check/packaging/packaging.test.mjs` is one file: these are RELATIVE decisions. "The
 * studio's rules come after the elements'" is a statement about two packages, and it cannot be
 * written in either one of them without the other having to agree by hand.
 *
 * An input's `layer` wraps it in `@layer <name> { … }`, one block for each run of neighbouring
 * inputs in the same layer. Only Mantine's sheets take one: ours stay unlayered so they beat
 * Mantine's whether or not the consumer imported Mantine's own as well, and so a consumer's own
 * plain CSS on a `.mtya-*` class ties with ours at equal specificity and wins on source order. An
 * `@layer` on ours would put our rules BELOW a consumer's, which is the intent, but also below any
 * layered Mantine sheet they imported directly, which is not.
 */
export const composedSheets = {
  "@mountaya/elements": {
    "styles.css": {
      // MapLibre's stylesheet is not optional: without it the canvas has no size rules, the
      // attribution control is unstyled and popups render as unpositioned blocks. A consumer of
      // this package installs the renderer beside it (maplibre-gl is a peer), and the renderer's
      // CSS rides in this package's sheet, so the one import this package's README names is the
      // whole of it.
      inputs: [dependencyCss("maplibre-gl/dist/maplibre-gl.css")],
    },
  },
  "@mountaya/elements-react": {
    "styles.css": {
      // The renderer's sheet first, then the elements drawn over it. A consumer of this package
      // always has the other one (it is a peer dependency, and every element reads its map), so a
      // second import would be a file they have to remember and can never leave out.
      inputs: [builtCss("@mountaya/elements"), ownCss("styles.css")],
    },
  },
  "@mountaya/studio-react": {
    "styles.css": {
      // The design system this package brings, then the whole family in cascade order: the React
      // elements' built sheet, which holds the renderer's and the elements' under its own, then the
      // studio over it. One import rather than one per sheet, so the order is not the consumer's
      // problem: a sheet loaded out of order changes what wins, silently.
      //
      // Mantine's sheets come first, in the order Mantine documents, each in the layer `mantine`.
      // This package brings Mantine as a DEPENDENCY rather than a peer, since
      // `npm install @mantine/core` is not a step a consumer of an assembled studio takes, and the
      // components arrive with the rules that draw them. `@mantine/dates` ships no layered build
      // of its own, so every sheet is wrapped here rather than taken from Mantine's `*.layer.css`.
      //
      // The LAYER is what makes the sheet safe beside a consumer's own Mantine sheets: a layered
      // rule loses to every unlayered one, so a consumer who imports `@mantine/core/styles.css`
      // keeps their own copy in charge, and the family's unlayered rules beat Mantine's wherever
      // they stand.
      inputs: [
        dependencyCss("@mantine/core/styles.css", "mantine"),
        dependencyCss("@mantine/dates/styles.css", "mantine"),
        dependencyCss("@mantine/dropzone/styles.css", "mantine"),
        dependencyCss("@mantine/code-highlight/styles.css", "mantine"),
        builtCss("@mountaya/elements-react"),
        ownCss("styles.css"),
      ],
    },
  },
};

/**
 * The packages whose {@link NOTICE_FILE} another script writes, each with that script.
 *
 * `@mountaya/elements` publishes more of MapLibre and of Lucide than a stylesheet, so its
 * generator of glyphs writes one notice for all of it and `--notice` leaves that file alone.
 */
export const noticeWriters = {
  "@mountaya/elements": "packages/elements/scripts/generate-glyphs.mjs",
};

/** The installed package a sheet's specifier names: its scope and name, without the path. */
const packageOf = (specifier) =>
  specifier
    .split("/")
    .slice(0, specifier.startsWith("@") ? 2 : 1)
    .join("/");

/**
 * How a refusal names an input: a sibling's sheet as built, a package's own sheet as its source,
 * an installed one by its path. The first two differ, since a package's built sheet is named as
 * its source is.
 */
const inputKeyOf = (input, owner) =>
  input.kind === "built"
    ? `the built ${input.sheet} of ${input.packageName}`
    : input.kind === "own"
      ? `the source ${input.relative} of ${owner}`
      : input.specifier;

/** A list in prose: `a`, `a and b`, `a, b and c`. */
const listed = (items) =>
  items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

/** The sheet a table composes under one package and one name, or a refusal that names both. */
const sheetOf = (table, packageName, sheetName) => {
  const sheet = table[packageName]?.[sheetName];

  if (sheet === undefined) {
    throw new Error(`compose-styles: ${packageName} composes no ${sheetName} in the table.`);
  }

  return sheet;
};

/**
 * worksOf lists the projects whose rules one composed sheet holds, in cascade order.
 *
 * A sheet holds a project's rules when it takes the project's sheet as an input, and also when
 * it takes a sibling's built sheet that does: the second is how the renderer's rules reach the
 * two React sheets, and it is the one a reader of a single table entry does not see. Each
 * answer is `{ id, work, packages, from }`: the entry of {@link thirdPartyWorks}, the installed
 * packages the sheet reads of it, and for each of those the workspace package whose entry names
 * it, which is the directory it is resolved from. One project reaches a sheet through several
 * workspace packages where each names another installed package of it, so `from` is keyed by
 * the installed package, and the first workspace package to name one keeps it. `layer` is the
 * cascade layer the project's rules are wrapped in, or `undefined` where they stand unlayered.
 *
 * A sheet that reaches one input twice is refused, a sibling's built sheet as well as an
 * installed one: the built sheet already holds every sheet it was composed from, so taking it
 * beside one of them writes those rules into the sheet a second time.
 *
 * @throws When an input names an installed package no entry of `works` lists, a sibling's sheet
 *   the table does not compose, a project whose sheets stand in two layers, or an input the sheet
 *   reaches twice.
 */
export const worksOf = (table, packageName, sheetName, works = thirdPartyWorks) => {
  const held = new Map();
  const reached = new Map();

  const visit = (owner, name, trail) => {
    const key = `${owner} ${name}`;

    if (trail.includes(key)) {
      throw new Error(
        `compose-styles: ${[...trail, key].join(" -> ")} is a cycle of built sheets.`,
      );
    }

    const route = trail.length === 0 ? "directly" : `through the built ${name} of ${owner}`;

    for (const input of sheetOf(table, owner, name).inputs) {
      const inputKey = inputKeyOf(input, owner);
      const earlier = reached.get(inputKey);

      if (earlier !== undefined) {
        throw new Error(
          `compose-styles: ${packageName}'s ${sheetName} reaches ${inputKey} twice, ` +
            `${earlier} and ${route}. A built sheet already holds the sheets it was composed ` +
            "from, so take each one once.",
        );
      }

      reached.set(inputKey, route);

      if (input.kind === "built") {
        visit(input.packageName, input.sheet, [...trail, key]);
        continue;
      }

      if (input.kind !== "dependency") {
        continue;
      }

      const installed = packageOf(input.specifier);
      const id = Object.keys(works).find((candidate) =>
        works[candidate].packages.includes(installed),
      );

      if (id === undefined) {
        throw new Error(
          `compose-styles: ${owner}'s ${name} takes ${input.specifier}, and thirdPartyWorks ` +
            `states no licence for ${installed}. Add the project there before composing its sheet.`,
        );
      }

      const entry = held.get(id) ?? {
        id,
        work: works[id],
        packages: [],
        from: {},
        layer: input.layer,
      };

      if (entry.layer !== input.layer) {
        throw new Error(
          `compose-styles: ${owner}'s ${name} takes ${input.specifier} ${layerPhrase(input.layer)}, ` +
            `and ${works[id].title}'s other rules ${layerPhrase(entry.layer)}.`,
        );
      }

      if (!entry.packages.includes(installed)) {
        entry.packages.push(installed);
        entry.from[installed] = owner;
      }

      held.set(id, entry);
    }
  };

  visit(packageName, sheetName, []);

  return [...held.values()];
};

/** Where a project's rules stand in the cascade, as a refusal says it. */
const layerPhrase = (layer) =>
  layer === undefined ? "unlayered" : `in the cascade layer \`${layer}\``;

/** The words that name a project's layer after what a sheet holds of it, or none. */
const wrappedIn = (layer) =>
  layer === undefined ? "" : `, wrapped in the cascade layer \`${layer}\``;

/** What a sheet holds of one project, as the banner and the notice file both say it. */
const holdingOf = ({ packages }) =>
  `the ${packages.length === 1 ? "stylesheet" : "stylesheets"} of ${listed(packages)}`;

/**
 * noticeLinesOf answers the lines a sheet's banner gives to the projects it holds, and none for
 * a sheet that holds only this repository's rules.
 *
 * It is derived from the inputs and written nowhere by hand, so a sheet composed from a
 * sibling's built sheet states what the sibling's banner stated before its comments went. A
 * sheet that holds one project states it in one sentence, and one that holds several gives each
 * a sentence of its own, so the layer one of them is wrapped in is said of that one alone.
 */
export const noticeLinesOf = (table, packageName, sheetName, works = thirdPartyWorks) => {
  const held = worksOf(table, packageName, sheetName, works);

  if (held.length === 0) {
    return [];
  }

  return [
    ...held.map((entry) => `Contains ${holdingOf(entry)}${wrappedIn(entry.layer)}.`),
    ...held.map(({ work }) => `${work.title} is ${work.licence} licensed.`),
    `${NOTICE_FILE}, at the root of this package, reproduces ${
      held.length === 1 ? "its notice" : "each notice"
    }.`,
  ];
};

/** bannerOf answers the comment a composed sheet opens with. */
export const bannerOf = (table, packageName, sheetName, works = thirdPartyWorks) =>
  [
    "/*",
    ` * ${packageName}: ${sheetName}`,
    " *",
    " * GENERATED FILE. DO NOT EDIT. Produced by scripts/pack/compose-styles.mjs.",
    ...noticeLinesOf(table, packageName, sheetName, works).flatMap((line, index) =>
      index === 0 ? [" *", ` * ${line}`] : [` * ${line}`],
    ),
    " */",
    "",
  ].join("\n");

/**
 * stripComments removes every `/* … *\/` block and the blank lines they leave behind.
 *
 * CSS has exactly one comment syntax and it does not nest, so a non-greedy match is the whole of
 * it: there is no `//` form and no string context a `/*` can hide in that matters here.
 *
 * The blank-line collapse is not cosmetic: a comment on its own line leaves its newline behind,
 * and a file that is four-fifths documentation would ship as four-fifths blank lines.
 */
export const stripComments = (css) =>
  css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\n{2,}/g, "\n")
    .replace(/^\n+/, "")
    .trimEnd()
    .concat("\n");

/** indent shifts every non-empty line one step, for the layer wrapper below. */
const indent = (css) =>
  css
    .split("\n")
    .map((line) => (line === "" ? line : `  ${line}`))
    .join("\n");

/**
 * composeSheet answers the text of one published sheet: its banner, then every input with its
 * comments removed, in the order the table lists them. Each run of neighbouring inputs in one
 * layer is wrapped in that layer once.
 *
 * `readInput` is handed each input with the package whose entry names it and answers the
 * input's text, which is how a suite composes a sheet from text it wrote.
 */
export const composeSheet = (table, packageName, sheetName, readInput, works = thirdPartyWorks) => {
  const runs = [];

  for (const input of sheetOf(table, packageName, sheetName).inputs) {
    const last = runs.at(-1);

    if (last !== undefined && last.layer === input.layer) {
      last.inputs.push(input);
    } else {
      runs.push({ layer: input.layer, inputs: [input] });
    }
  }

  const text = runs.map(({ layer, inputs }) => {
    const body = inputs.map((input) => stripComments(readInput(input, packageName))).join("\n");

    return layer === undefined ? body : `@layer ${layer} {\n${indent(body)}\n}\n`;
  });

  return `${bannerOf(table, packageName, sheetName, works)}\n${text.join("\n")}`;
};

/**
 * sheetMismatchOf answers the sentence that says how a manifest's stylesheet exports and the
 * table's entries for the package differ, or `undefined` when they name the same sheets.
 *
 * A sheet composed and never exported is bytes nobody can reach, and a sheet exported and never
 * composed is a 404 in a consumer's bundler. Both ship green without this.
 */
export const sheetMismatchOf = (table, manifest) => {
  const published = Object.keys(manifest.exports ?? {})
    .filter((subpath) => subpath.endsWith(".css"))
    .sort();
  const declared = Object.keys(table[manifest.name] ?? {})
    .map((name) => `./${name}`)
    .sort();

  return published.join(" ") === declared.join(" ")
    ? undefined
    : `compose-styles: ${manifest.name} exports [${published.join(", ")}] ` +
        `but this script composes [${declared.join(", ")}].`;
};

/**
 * noticeOf answers the text of a package's {@link NOTICE_FILE}: one section for each project
 * any of its sheets holds, with the installed version of each package, the sheets that hold it
 * and the project's own licence file reproduced whole. It answers `undefined` for a package
 * whose sheets hold only this repository's rules.
 *
 * `readInstalled(installed, file, from)` answers the text of one file at the root of an
 * installed package, resolved from the workspace package `from`, which is the one whose entry
 * names that package. Where the packages of one project carry different licence texts, each
 * text is reproduced under the packages it covers.
 */
export const noticeOf = (table, packageName, readInstalled, works = thirdPartyWorks) => {
  const sections = new Map();

  for (const sheetName of Object.keys(table[packageName] ?? {})) {
    for (const held of worksOf(table, packageName, sheetName, works)) {
      const section = sections.get(held.id) ?? { ...held, packages: [], from: {}, sheets: [] };

      for (const name of held.packages) {
        if (!section.packages.includes(name)) {
          section.packages.push(name);
          section.from[name] = held.from[name];
        }
      }

      section.sheets.push(
        `dist/${sheetName} holds ${holdingOf(held)} with ${
          held.packages.length === 1 ? "its" : "their"
        } comments removed${wrappedIn(held.layer)}.`,
      );
      sections.set(held.id, section);
    }
  }

  if (sections.size === 0) {
    return undefined;
  }

  const title = `Third-party licences bundled in ${packageName}`;
  const blocks = [...sections.values()].map(({ work, packages, sheets, from }) => {
    const versions = packages.map(
      (name) => `${name} v${JSON.parse(readInstalled(name, "package.json", from[name])).version}`,
    );
    const heading = `${work.title} (${versions.join(", ")}), ${work.licence}`;
    const texts = new Map();

    for (const name of packages) {
      const text = readInstalled(name, work.licenceFile, from[name]).trim();

      texts.set(text, [...(texts.get(text) ?? []), name]);
    }

    const licences = [...texts].map(([text, covered]) =>
      texts.size === 1 ? text : `The notice of ${listed(covered)}:\n\n${text}`,
    );

    return [heading, "-".repeat(heading.length), ...sheets, "", licences.join("\n\n")].join("\n");
  });

  return `${[title, "=".repeat(title.length), "", blocks.join("\n\n")].join("\n")}\n`;
};

/** The directory of a workspace package, beside the one a run was started in. */
const directoryOf = (root, packageName) => path.join(root, "..", packageName.split("/")[1]);

/** The file one input names, for the workspace package whose entry lists it. */
const fileOf = (root, input, owner) => {
  const home = directoryOf(root, owner);

  if (input.kind === "dependency") {
    return require.resolve(input.specifier, { paths: [home] });
  }

  return input.kind === "own"
    ? path.join(home, "src", input.relative)
    : path.join(directoryOf(root, input.packageName), "dist", input.sheet);
};

/**
 * The text of one file at the root of an installed package, resolved from the workspace package
 * `from`, whose entry names a sheet of it. The root is found from that sheet, since a package
 * need not export its manifest and Mantine's do not.
 */
const readInstalledFrom = (root, table) => (installed, file, from) => {
  const specifier = Object.values(table[from])
    .flatMap((sheet) => sheet.inputs)
    .find(
      (input) => input.kind === "dependency" && packageOf(input.specifier) === installed,
    ).specifier;
  let directory = path.dirname(require.resolve(specifier, { paths: [directoryOf(root, from)] }));

  for (;;) {
    const manifestFile = path.join(directory, "package.json");

    if (
      fs.existsSync(manifestFile) &&
      JSON.parse(fs.readFileSync(manifestFile, "utf8")).name === installed
    ) {
      return fs.readFileSync(path.join(directory, file), "utf8");
    }

    if (path.dirname(directory) === directory) {
      throw new Error(`compose-styles: no package.json of ${installed} stands above ${specifier}.`);
    }

    directory = path.dirname(directory);
  }
};

/**
 * expectedNoticeOf answers the {@link NOTICE_FILE} this script writes for the package at `root`
 * from what is installed, or `undefined` for a package that needs none or whose notice
 * {@link noticeWriters} gives to another script.
 */
export const expectedNoticeOf = (root, packageName, table = composedSheets) =>
  packageName in noticeWriters
    ? undefined
    : noticeOf(table, packageName, readInstalledFrom(root, table));

/** Composes every sheet of the package a run was started in, into its `dist`. */
const compose = (root, manifest) => {
  const dist = path.join(root, "dist");

  fs.mkdirSync(dist, { recursive: true });

  for (const name of Object.keys(composedSheets[manifest.name])) {
    const text = composeSheet(composedSheets, manifest.name, name, (input, owner) => {
      const file = fileOf(root, input, owner);

      if (!fs.existsSync(file)) {
        throw new Error(
          `compose-styles: ${manifest.name}'s ${name} needs ${file}, which is not there.\n` +
            "  Run npm install, then build the workspace in dependency order.",
        );
      }

      return fs.readFileSync(file, "utf8");
    });

    fs.writeFileSync(path.join(dist, name), text);
  }

  console.log(
    `compose-styles: ${Object.keys(composedSheets[manifest.name])
      .map((name) => `dist/${name}`)
      .join(", ")} written`,
  );
};

/** Writes the notice file of the package a run was started in, where this script writes one. */
const writeNotice = (root, manifest) => {
  if (manifest.name in noticeWriters) {
    console.log(
      `compose-styles: ${noticeWriters[manifest.name]} writes ${manifest.name}'s ${NOTICE_FILE}.`,
    );

    return;
  }

  const notice = expectedNoticeOf(root, manifest.name);

  if (notice === undefined) {
    console.log(`compose-styles: ${manifest.name} composes no third party's sheet.`);

    return;
  }

  fs.writeFileSync(path.join(root, NOTICE_FILE), notice);
  console.log(`compose-styles: ${NOTICE_FILE} written`);
};

if (isDirectRun(import.meta.url)) {
  // The package that invoked it, not the repository. Every path above is relative to a package
  // root, and the one thing this script must never do is write one package's sheets into another's.
  const root = process.cwd();
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));

  try {
    if (composedSheets[manifest.name] === undefined) {
      throw new Error(
        `compose-styles: ${manifest.name} is not in the table, so there is nothing to write.`,
      );
    }

    // The table and the manifest, held against each other at build time.
    const mismatch = sheetMismatchOf(composedSheets, manifest);

    if (mismatch !== undefined) {
      throw new Error(mismatch);
    }

    if (process.argv.includes("--notice")) {
      writeNotice(root, manifest);
    } else {
      compose(root, manifest);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
