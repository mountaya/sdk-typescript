// Generates src/icons/rules/lucideMarkers.gen.ts and src/icons/rules/lucideUi.gen.ts from the
// contract's glyph table, src/icons/rules/artwork.gen.ts from its drawings, and writes
// THIRD-PARTY-NOTICES.txt with the licences that table carries.
// Two files rather than one: the two sets are swapped independently and the control set is the
// larger, so a map that never draws a control carries the marker set alone.
//
// The table is sdk/elements/glyphs.json of the `mountaya/schemas` checkout beside this
// repository. `schemas` builds it from Mountaya's glyph names and the icons of a pinned
// lucide-static, so every SDK prints the same paths and this script decides nothing about which
// drawing a name borrows: a mapping moves there, and a run here prints what moved. The licences
// come from sdk/elements/NOTICE beside it, which carries the package's own LICENSE verbatim.
//
//   node scripts/generate-glyphs.mjs
//   node scripts/generate-glyphs.mjs --check    # non-zero on drift
//
// The check runs in the root suite, scripts/check/contract/elements-scripts.test.mjs, and not in
// this package's lint, for the reason scripts/check/contract/contract-checkout.test.mjs gives: a
// package task's cache is keyed on the files the task graph knows, and the sibling checkout is none
// of them.

import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);
const ROOT = path.join(import.meta.dirname, "..");
const CHECK = process.argv.includes("--check");

/** refuse ends the run with the reason, which a caller reads on stderr. */
const refuse = (...lines) => {
  for (const line of lines) {
    console.error(line);
  }

  process.exit(1);
};

/**
 * This repository's root: the nearest ancestor whose manifest declares the workspaces. Walked for
 * rather than counted to, so a script copied elsewhere reads the checkout beside its own tree.
 */
const repositoryRoot = () => {
  let directory = ROOT;

  for (;;) {
    const manifest = path.join(directory, "package.json");

    if (fs.existsSync(manifest) && "workspaces" in JSON.parse(fs.readFileSync(manifest, "utf8"))) {
      return directory;
    }

    const parent = path.dirname(directory);
    if (parent === directory) {
      return refuse(`generate-glyphs: found no workspace root above ${ROOT}.`);
    }

    directory = parent;
  }
};

/** The contract's elements data, in the schemas checkout beside this repository. */
const ELEMENTS = path.join(repositoryRoot(), "..", "schemas", "sdk", "elements");
const TABLE = path.join(ELEMENTS, "glyphs.json");
const LICENCES = path.join(ELEMENTS, "NOTICE");

for (const file of [TABLE, LICENCES]) {
  if (!fs.existsSync(file)) {
    refuse(
      `generate-glyphs: ${file} is not there.`,
      "Check mountaya/schemas out beside this repository: the glyph sets are printed from it.",
    );
  }
}

const table = JSON.parse(fs.readFileSync(TABLE, "utf8"));
const version = table.source?.version;

/**
 * One set of the table, refused where it is not the shape this script prints: a paint, a width
 * and a box, and glyphs that each name themselves and hold their markup.
 */
const setOf = (name) => {
  const set = table[name];
  const printable =
    typeof version === "string" &&
    (set?.paint === "stroke" || set?.paint === "fill") &&
    Number.isFinite(set?.strokeWidth) &&
    Number.isFinite(set?.viewBox) &&
    Array.isArray(set?.glyphs) &&
    set.glyphs.length > 0 &&
    set.glyphs.every(
      (glyph) => typeof glyph?.name === "string" && typeof glyph?.markup === "string",
    );

  return printable
    ? set
    : refuse(
        `generate-glyphs: ${TABLE} holds no ${name} set this script can print.`,
        "Rebuild it in mountaya/schemas with npm run build.",
      );
};

/**
 * The order of a generated table's keys, by a collator this script names.
 *
 * `localeCompare` with no locale reads the machine's own, and a locale that collates another way
 * (Czech sorts `ch` after `h`) orders the same keys differently: `--check` then reports both
 * tables as drifted on a tree nobody changed.
 */
const byKey = new Intl.Collator("en").compare;

/** resolve turns one set of the table into sorted [ourName, markup] pairs. */
const resolve = (set) =>
  set.glyphs.map(({ name, markup }) => [name, markup]).sort(([a], [b]) => byKey(a, b));

const markers = setOf("marker");
const controls = setOf("control");
const entries = resolve(markers);
const uiEntries = resolve(controls);

/** entry renders one table row, quoting the key only when it needs quoting. */
const entry = ([name, markup]) =>
  `  ${/^[a-z][a-z0-9]*$/i.test(name) ? name : JSON.stringify(name)}: ${JSON.stringify(markup)},`;

/** The header both generated files carry, differing only in what they say they hold. */
const header = (what) => [
  "// GENERATED FILE. DO NOT EDIT.",
  "//",
  `// ${what} from the glyph table of mountaya/schemas (sdk/elements/glyphs.json), drawn by`,
  `// lucide-static@${version} (ISC, and MIT for the icons Lucide derives from Feather), generated`,
  "// by scripts/generate-glyphs.mjs. Regenerate with: npm run generate:glyphs",
  "//",
  "// Lucide is stroke-based: every path here is an open outline with no fill, which is",
  '// why the provider below declares paint: "stroke". Filling these renders nothing.',
  "",
  'import { createIconProvider, type IconProvider } from "./provider.js";',
  "",
];

/** The options a set's provider is created with, as the table states them. */
const providerOptions = (name, markup, set) => [
  `  name: "${name}",`,
  `  markup: ${markup},`,
  `  paint: "${set.paint}",`,
  `  strokeWidth: ${set.strokeWidth},`,
  `  viewBox: ${set.viewBox},`,
];

const markerLines = [
  ...header("Marker glyphs"),
  "/** The Lucide marker glyph table, keyed by Mountaya's semantic glyph names. */",
  "const lucideMarkup: Readonly<Record<string, string>> = {",
  ...entries.map(entry),
  "};",
  "",
  "/**",
  " * lucideIconProvider is the default marker glyph set: ISC-licensed, redistributable,",
  " * and bundled, so a map renders markers with no licence to arrange and nothing to fetch.",
  " *",
  " * Annotated pure so a bundler may drop it, and the path data behind it, from any entry that",
  " * never names it. The call allocates and returns; it reads nothing outside its argument and",
  " * writes nothing, so the annotation is a statement of fact rather than a hint.",
  " */",
  "export const lucideIconProvider: IconProvider = /*#__PURE__*/ createIconProvider({",
  ...providerOptions("lucide", "lucideMarkup", markers),
  "});",
  "",
];

const uiLines = [
  ...header("Control glyphs"),
  "/** The Lucide control glyph table, keyed by the ROLE each glyph plays in a control. */",
  "const lucideUiMarkup: Readonly<Record<string, string>> = {",
  ...uiEntries.map(entry),
  "};",
  "",
  "/**",
  " * lucideUiIconProvider is the default CONTROL glyph set, on the same terms as the markers.",
  " *",
  " * A separate FILE from the marker provider, not merely a separate export. The two tables are",
  " * swapped independently (the studio holds a Nucleo licence for both families, a consumer may",
  " * hold one for neither, or supply their own control glyphs while keeping ours on the map), and",
  " * while they shared a module every consumer of either resolved both. The control table alone is",
  " * twice the marker table, so a map that never draws a control was carrying the larger of the two.",
  " */",
  "export const lucideUiIconProvider: IconProvider = /*#__PURE__*/ createIconProvider({",
  ...providerOptions("lucide-ui", "lucideUiMarkup", controls),
  "});",
  "",
];

const generated = markerLines.join("\n");
const target = path.join(ROOT, "src", "icons", "rules", "lucideMarkers.gen.ts");
const uiGenerated = uiLines.join("\n");
const uiTarget = path.join(ROOT, "src", "icons", "rules", "lucideUi.gen.ts");

// The licences the table carries: the LICENSE of the lucide-static it was drawn from, verbatim,
// which NOTICE beside the table holds after a paragraph saying where the markup came from.
const notice = fs.readFileSync(LICENCES, "utf8");
const licence = notice.slice(notice.indexOf("ISC License"));
if (!notice.includes("ISC License") || !licence.includes("The MIT License")) {
  refuse(`generate-glyphs: ${LICENCES} carries no ISC and MIT licence to reproduce.`);
}

// Two of the files this package publishes are MapLibre's rather than its own: the stylesheet and
// the worker. So the notice belongs in this file even though no glyph comes from it, and the
// paragraph below does not say the bundle carries no MapLibre code.
const manifestOf = (specifier) => require.resolve(`${specifier}/package.json`);
const { version: maplibreVersion } = JSON.parse(fs.readFileSync(manifestOf("maplibre-gl"), "utf8"));

const attribution = `Third-party licences bundled in @mountaya/elements
==================================================

maplibre-gl (v${maplibreVersion})
---------------------------
This package ships the renderer, so two of the files it publishes are MapLibre's:

  dist/styles.css          MapLibre GL JS's stylesheet with its comments removed,
                           behind a generated banner.
  dist/maplibre-worker.mjs MapLibre GL JS's tile worker, bundled with its shared
                           chunk inlined by scripts/build-worker.mjs and carrying
                           the same notice inside the file.

MapLibre 6 loads its worker from a URL rather than inlining one, and derives that
URL from its own module location, which after bundling is the consumer's chunk,
not the installed package. Publishing the worker is what lets a consumer mount a
map without pointing MapLibre at one by hand. The JavaScript bundle still contains
no MapLibre code: it resolves the library at runtime, as it always has.

BSD 3-Clause License

Copyright (c) 2023, MapLibre contributors

All rights reserved.

Redistribution and use in source and binary forms, with or without modification,
are permitted provided that the following conditions are met:

    * Redistributions of source code must retain the above copyright notice,
      this list of conditions and the following disclaimer.
    * Redistributions in binary form must reproduce the above copyright notice,
      this list of conditions and the following disclaimer in the documentation
      and/or other materials provided with the distribution.
    * Neither the name of MapLibre GL JS nor the names of its contributors
      may be used to endorse or promote products derived from this software
      without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
"AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR
CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF
LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING
NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

MapLibre GL JS carries its own third-party notices, including the mapbox-gl-js
v1.13 BSD-3-Clause grant it derives from, in maplibre-gl/LICENSE.txt, which the
installed package delivers alongside this one.

lucide-static (v${version})
---------------------------
The default marker glyph set in src/icons/rules/lucideMarkers.gen.ts and the default
control glyph set in src/icons/rules/lucideUi.gen.ts are derived from Lucide, printed from
the glyph table of mountaya/schemas, under the licences below: the ISC licence for
Lucide, and the MIT licence for the icons Lucide derives from Feather, which it lists.

${licence}`;
const attributionTarget = path.join(ROOT, "THIRD-PARTY-NOTICES.txt");

/**
 * The drawings the elements draw from the table's `artwork`: the Mountaya watermark, which every
 * map draws itself (`geo.organization.watermark`). Each keeps its markup as the table writes it,
 * which `parseGlyph` reads into elements, and its fills, opacity and shadow as data.
 */
const watermark = (table.artwork ?? []).find((drawing) => drawing.name === "watermark");
if (watermark === undefined) {
  refuse(`generate-glyphs: ${TABLE} holds no artwork named "watermark".`);
}
const artworkGenerated = [
  "// GENERATED FILE. DO NOT EDIT.",
  "//",
  "// The drawings of the glyph table of mountaya/schemas (sdk/elements/glyphs.json) the elements",
  "// draw, generated by scripts/generate-glyphs.mjs. Regenerate with: npm run generate:glyphs",
  "",
  'import type { Artwork } from "./artwork.js";',
  "",
  "/** The Mountaya watermark, which a map draws over its canvas unless its organization holds white label. */",
  `export const watermarkArtwork: Artwork = ${JSON.stringify(
    {
      opacity: watermark.opacity,
      shadow: watermark.shadow,
      shapes: watermark.shapes,
      viewBox: watermark.viewBox,
    },
    null,
    2,
  )};`,
  "",
].join("\n");
const artworkTarget = path.join(ROOT, "src", "icons", "rules", "artwork.gen.ts");

if (CHECK) {
  const drift = [];
  for (const [file, want] of [
    [target, generated],
    [uiTarget, uiGenerated],
    [artworkTarget, artworkGenerated],
    [attributionTarget, attribution],
  ]) {
    const have = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
    if (have !== want) {
      drift.push(path.relative(ROOT, file));
    }
  }

  if (drift.length > 0) {
    console.error(`generate-glyphs: drifted: ${drift.join(", ")}`);
    console.error("Regenerate with: npm run generate:glyphs");
    process.exit(1);
  }

  console.log(
    `generate-glyphs: ${entries.length} marker + ${uiEntries.length} UI glyphs match the contract's glyph table, lucide-static@${version}`,
  );
  process.exit(0);
}

fs.writeFileSync(target, generated);
fs.writeFileSync(uiTarget, uiGenerated);
fs.writeFileSync(artworkTarget, artworkGenerated);
fs.writeFileSync(attributionTarget, attribution);
console.log(
  `generate-glyphs: ${entries.length} marker + ${uiEntries.length} UI glyphs from the contract's glyph table, lucide-static@${version}`,
);
