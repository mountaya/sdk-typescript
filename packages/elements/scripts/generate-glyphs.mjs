// Generates src/icons/rules/lucideMarkers.gen.ts and src/icons/rules/lucideUi.gen.ts from the
// installed lucide-static package. Two files rather than one: the two tables are swapped
// independently and the control table is the larger, so a map that never draws a control carries
// the marker table alone.
//
// Generated rather than pasted so the path data is auditable: every glyph is traceable to
// a file in a pinned, ISC-licensed dependency, and re-running this after a bump shows
// exactly what upstream changed.
//
//   node scripts/generate-glyphs.mjs
//   node scripts/generate-glyphs.mjs --check    # non-zero on drift
//
// lucide-static is a devDependency. Its path data is inlined into the generated file and
// ships in the package, which its ISC licence permits with attribution (see
// THIRD-PARTY-NOTICES.txt, which this script also writes).

import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);
const ROOT = path.join(import.meta.dirname, "..");
const CHECK = process.argv.includes("--check");

/**
 * The glyph vocabulary, mapped onto Lucide's own names.
 *
 * The keys are Mountaya's semantic names: they come from the tile-overlay contract and from POI
 * categories, and the studio uses the same ones, so a consumer swapping in a licensed Nucleo set
 * keys it identically and nothing else changes.
 *
 * The values are approximations, not equivalents, and a few are deliberate compromises:
 * Lucide has no ladder, no via-ferrata and no mountain pass, so `ladder` borrows
 * chevrons-up and `pass` borrows a triangle. A licensee gets the exact glyphs; everyone
 * else gets something legible, which is the right trade for a fallback.
 *
 * Every name an itinerary's waypoints can carry is in here, and that is a requirement rather
 * than a coincidence: a waypoint states its icon, `itineraryWaypoints` carries that name
 * through to `Waypoint.glyph`, and a name this table omits draws the fallback pin. So
 * `waypointGlyphs.test.ts` fails on any gap between the two vocabularies.
 */
const GLYPHS = {
  airport: "plane",

  // The amenity badges, in the marker table because they belong to the marker FAMILY and not
  // because they belong to the sprite sheet. A service is read from a badge over a chart or a
  // chip in a row, never from a pin on a tile, so these answer through the marker provider while
  // the sprite pipeline goes on enumerating the waypoint and POI vocabularies alone.
  //
  // Prefixed rather than sharing the waypoint names beside them: `picnic`, `shop`, `parking` and
  // `cable-car` are in both vocabularies and answer different questions. A waypoint icon is the
  // picture an author chose for a pin; an amenity is a fact about the place, and one hut states
  // several at once. `amenityGlyph` applies the prefix so no renderer spells it.
  "amenity-accommodation": "bed",
  "amenity-assistance": "handshake",
  "amenity-cable-car": "cable-car",
  "amenity-camping": "tent",
  // A cup for anything poured. At badge size a reader recognises a shape rather than a detail,
  // so one glyph carries the tea and the beer.
  "amenity-drinks": "coffee",
  "amenity-drop-bag": "backpack",
  "amenity-first-aid": "briefcase-medical",
  "amenity-food": "utensils",
  "amenity-hot-meal": "soup",
  "amenity-luggage-storage": "luggage",
  "amenity-medical": "cross",
  "amenity-mobile-signal": "signal",
  "amenity-parking": "circle-parking",
  "amenity-pet-friendly": "dog",
  "amenity-picnic": "trees",
  "amenity-power-charging": "battery-charging",
  "amenity-public-transport": "train-front",
  "amenity-rest-area": "armchair",
  "amenity-shelter": "umbrella",
  "amenity-shop": "store",
  "amenity-showers": "shower-head",
  "amenity-shuttle": "bus",
  "amenity-snacks": "cookie",
  "amenity-timing-checkpoint": "timer",
  "amenity-toilets": "toilet",
  "amenity-viewpoint": "eye",
  "amenity-waste": "trash-2",
  "amenity-water": "droplet",
  "amenity-wheelchair-access": "accessibility",
  "amenity-wifi": "wifi",

  "apartment-building": "building-2",
  ascent: "trending-up",
  bed: "bed",
  bus: "bus",
  "cable-car": "cable-car",
  "camper-van": "caravan",
  campground: "tent-tree",
  camping: "tent",
  cart: "shopping-cart",
  "charging-station": "ev-charger",
  "circle-check": "circle-check",
  "circle-info": "info",
  "circle-warning": "circle-alert",
  climbing: "mountain-snow",
  clock: "clock",
  cutlery: "utensils",
  descent: "trending-down",
  distance: "ruler",
  droplet: "droplet",
  duration: "timer",
  eye: "eye",
  flag: "flag",
  "flag-end": "flag-triangle-right",
  "flag-start": "flag-triangle-left",
  gate: "fence",
  helicopter: "plane-takeoff",
  hut: "house",
  ladder: "chevrons-up",
  "map-pin": "map-pin",
  "medical-cross": "cross",
  megaphone: "megaphone",
  mountain: "mountain",
  "parking-sign": "circle-parking",
  pass: "triangle",
  picnic: "trees",
  // A point on the map with no category of its own: the pin a place a search found is drawn with.
  point: "circle-dot",

  // The warning icon a restricted stretch of a route carries, one per kind of restriction
  // (`ROAD_ACCESS_KINDS` of `@mountaya/elements/data`). Prefixed with `road-access-` rather than
  // sharing the names beside them: `house` already draws a hut, and a stretch open only to its
  // residents is a different fact about the way. The icon layer applies the prefix to the kind,
  // so no renderer spells it.
  "road-access-forbidden": "ban",
  "road-access-local-access": "house",
  "road-access-permit": "ticket",
  "road-access-private": "lock",
  "road-access-restricted": "triangle-alert",
  "road-access-service": "wrench",

  shop: "store",
  shower: "shower-head",
  signal: "radio-tower",
  split: "split",
  toilet: "toilet",
  train: "train-front",
  tram: "tram-front",
  trash: "trash-2",
  trophy: "trophy",
};

/**
 * The UI glyph vocabulary: the glyphs the controls in `@mountaya/elements-react` draw with.
 *
 * A separate table from the markers above because it is a separate licensing problem with
 * the same shape. Markers use Nucleo Core in the studio; controls use Nucleo UI, a
 * different family under the same non-redistributable terms. Both resolve through one
 * IconProvider, so a licensee supplies one table and gets pixel parity everywhere, and
 * everyone else gets a working control bar out of the box.
 *
 * Keyed by ROLE rather than by shape (`zoom-in`, not `plus`) because the role is what
 * stays fixed when a set is swapped. A licensee keying their table `plus` would have to
 * know which control happens to use a plus today.
 */
const UI_GLYPHS = {
  "action-add": "plus",
  "action-add-poi": "receipt-text",
  "action-add-waypoint": "map-pin-plus",
  "action-capture-view": "camera",
  "action-configure": "sliders-horizontal",
  "action-copy": "copy",
  "action-disable-link": "link-2-off",
  "action-draw": "pen-tool",
  "action-pick-point": "crosshair",
  "action-repeat-via": "repeat-2",
  "action-reset": "rotate-ccw",
  "action-retry": "rotate-cw",
  "action-rotate-link": "refresh-cw",
  "action-send": "arrow-up",
  "action-stop": "circle-stop",
  "action-streetview": "eye",
  "action-ungroup": "ungroup",
  agent: "bot",
  "agent-stop": "square",
  amenities: "grid-2x2",
  "api-key": "key",
  appearance: "palette",
  ascent: "trending-up",
  authoring: "pen-line",
  "camera-mode-chase": "rabbit",
  "camera-mode-cinematic": "clapperboard",
  "camera-mode-director": "bot",
  "camera-mode-drone": "drone",
  "camera-mode-helicopter": "plane",
  "camera-mode-overview": "map",
  "camera-mode-smart": "sparkles",
  "collection-edit": "folder-pen",
  "collection-new": "folder-plus",
  contact: "book-user",
  controls: "sliders-horizontal",
  danger: "octagon-alert",
  "datum-aspect": "compass",
  "datum-difficulty": "signal",
  "datum-distance": "ruler",
  "datum-duration": "clock",
  "datum-elevation": "mountain",
  "datum-generic": "gauge",
  "datum-humidity": "droplets",
  "datum-slope": "triangle",
  "datum-snow-depth": "snowflake",
  "datum-snowfall": "cloud-snow",
  "datum-speed": "gauge",
  "datum-surface": "layers",
  "datum-temperature": "thermometer",
  "datum-visibility": "eye",
  "datum-waytype": "road",
  "datum-wind": "wind",
  "default-view": "axis-3d",
  explore: "compass",
  "external-link": "external-link",
  "feedback-negative": "thumbs-down",
  "feedback-positive": "thumbs-up",
  "format-csv": "table",
  "format-fit": "watch",
  "format-geojson": "braces",
  "format-gpx": "satellite",
  "format-kml": "globe",
  "format-kmz": "file-archive",
  "format-tcx": "activity",
  "frame-custom": "sliders-vertical",
  "frame-square": "square",
  "frame-vertical": "smartphone",
  "frame-widescreen": "monitor",
  help: "circle-question-mark",
  import: "file-input",
  "import-external": "globe",
  media: "image",
  "media-loop": "repeat",
  "media-pause": "pause",
  "media-play": "play",
  "media-stop": "square",
  place: "map-pin",
  profile: "trending-up",
  "profile-graph": "chart-line",
  "profile-minimal": "tag",
  "profile-strip": "rectangle-horizontal",
  properties: "tag",
  reachability: "clock-fading",
  rejected: "x",
  "route-loop": "rotate-cw",
  "route-point-to-point": "arrow-right",
  share: "share-2",
  "share-email": "mail",
  // The six networks, all answered by the generic share mark. Lucide carries no brand marks,
  // and the alternative to one neutral glyph is six near-logos: a paper plane for Telegram, a
  // speech bubble for WhatsApp. Those are guesses at the trademarks rather than substitutes for
  // them, and they would read as the real thing. A share row names every button it draws, so the
  // repetition costs a reader nothing that the label was not already carrying.
  "share-facebook": "share-2",
  "share-linkedin": "share-2",
  "share-reddit": "share-2",
  "share-telegram": "share-2",
  "share-whatsapp": "share-2",
  "share-x": "share-2",
  "shot-hold": "circle-pause",
  "shot-orbit": "rotate-cw",
  skipped: "ban",
  success: "circle-check",
  suggest: "sparkles",
  "theme-dark": "moon",
  "theme-light": "sun",
  "time-window": "calendar-clock",
  timing: "timer",
  unavailable: "minus",
  upload: "upload",
  video: "video",
  "visibility-private": "lock",
  "visibility-public": "globe",
  "zone-mode-circle": "circle-dashed",
  // Lucide has no scribble; the signature is the closest hand-drawn line it ships and reads
  // as one at card size. A licensee gets the exact glyph.
  "zone-mode-freehand": "signature",
  "zone-mode-polygon": "pentagon",
  "zone-mode-sector": "chart-pie",
  "zone-mode-sensor": "radar",
  "action-delete": "trash-2",
  "action-edit": "pencil",
  "action-engine": "route",
  "action-export": "download",
  "action-group": "group",
  "action-insert": "plus",
  "action-insert-after": "corner-down-right",
  "action-insert-before": "corner-up-right",
  "action-duplicate": "copy-plus",
  "action-embed": "code",
  "action-merge": "merge",
  "action-merge-next": "arrow-down-to-line",
  "action-merge-previous": "arrow-up-to-line",
  "action-move": "move",
  "action-publish": "cloud-upload",
  "action-rename": "text-cursor-input",
  "action-set-speed": "gauge",
  "action-split": "split",
  "action-split-merge": "git-fork",
  check: "check",
  descent: "trending-down",
  "chevron-down": "chevron-down",
  "chevron-right": "chevron-right",
  "chevron-up": "chevron-up",
  back: "arrow-left",
  close: "x",
  menu: "menu",
  "scope-organization": "building-2",
  "scope-personal": "circle-user",
  compass: "compass",
  directions: "route",
  download: "download",
  error: "circle-x",
  folder: "folder",
  freehand: "footprints",
  geolocate: "navigation",
  guide: "book-open",
  info: "info",
  itinerary: "waypoints",
  layers: "layers",
  locked: "lock",
  more: "ellipsis",
  pin: "map-pin",
  "pin-filled": "pin",
  preferences: "settings",
  routed: "route",
  search: "search",
  "search-empty": "search-x",
  streetview: "person-standing",
  warning: "triangle-alert",
  "zoom-in": "plus",
  "zoom-out": "minus",
  zone: "spline",
};

// `require.resolve` is a path lookup rather than an import, which is why it survives the
// repository's "no `require()` imports" rule and the two reads below do not: a `require()` of a
// manifest is a second module system loading a file this script already knows the path of.
const manifestOf = (specifier) => require.resolve(`${specifier}/package.json`);
const readManifest = (specifier) => JSON.parse(fs.readFileSync(manifestOf(specifier), "utf8"));

const iconsDir = path.join(path.dirname(manifestOf("lucide-static")), "icons");
const { version } = readManifest("lucide-static");

/** Strips the <svg> wrapper, leaving the inner markup the sprite rasterizer draws. */
const innerMarkup = (svg) =>
  svg
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/^[\s\S]*?<svg[^>]*>/, "")
    .replace(/<\/svg>[\s\S]*$/, "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .join("");

const missing = [];

/**
 * The order of a generated table's keys, by a collator this script names.
 *
 * `localeCompare` with no locale reads the machine's own, and a locale that collates another way
 * (Czech sorts `ch` after `h`) orders the same keys differently: `--check` then reports both
 * tables as drifted on a tree nobody changed.
 */
const byKey = new Intl.Collator("en").compare;

/**
 * resolve turns one glyph table into sorted [ourName, markup] pairs. `tableName` is the
 * constant of this script that holds it, which a missing glyph is reported under.
 */
const resolve = (table, tableName) => {
  const resolved = [];

  for (const [ours, theirs] of Object.entries(table).sort(([a], [b]) => byKey(a, b))) {
    const file = path.join(iconsDir, `${theirs}.svg`);
    if (!fs.existsSync(file)) {
      missing.push(`${tableName}.${ours} -> ${theirs}`);
      continue;
    }

    resolved.push([ours, innerMarkup(fs.readFileSync(file, "utf8"))]);
  }

  return resolved;
};

const entries = resolve(GLYPHS, "GLYPHS");
const uiEntries = resolve(UI_GLYPHS, "UI_GLYPHS");

if (missing.length > 0) {
  // A silent drop would ship a marker set with holes in it, and the symptom is a blank
  // pin on somebody else's map. Fail instead, naming what upstream removed.
  console.error(`lucide-static@${version} no longer has: ${missing.join(", ")}`);
  console.error("Update each mapping in this script, in the table named, to a name it does have.");
  process.exit(1);
}

/** entry renders one table row, quoting the key only when it needs quoting. */
const entry = ([name, markup]) =>
  `  ${/^[a-z][a-z0-9]*$/i.test(name) ? name : JSON.stringify(name)}: ${JSON.stringify(markup)},`;

/** The header both generated files carry, differing only in what they say they hold. */
const header = (what) => [
  "// GENERATED FILE. DO NOT EDIT.",
  "//",
  `// ${what} from lucide-static@${version} (ISC), generated by`,
  "// scripts/generate-glyphs.mjs. Regenerate with: npm run generate:glyphs",
  "//",
  "// Lucide is stroke-based: every path here is an open outline with no fill, which is",
  '// why the provider below declares paint: "stroke". Filling these renders nothing.',
  "",
  'import { createIconProvider, type IconProvider } from "./provider.js";',
  "",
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
  '  name: "lucide",',
  "  markup: lucideMarkup,",
  '  paint: "stroke",',
  "  strokeWidth: 2,",
  "  viewBox: 24,",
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
  '  name: "lucide-ui",',
  "  markup: lucideUiMarkup,",
  '  paint: "stroke",',
  "  strokeWidth: 2,",
  "  viewBox: 24,",
  "});",
  "",
];

const generated = markerLines.join("\n");
const target = path.join(ROOT, "src", "icons", "rules", "lucideMarkers.gen.ts");
const uiGenerated = uiLines.join("\n");
const uiTarget = path.join(ROOT, "src", "icons", "rules", "lucideUi.gen.ts");

// Two of the files this package publishes are MapLibre's rather than its own: the stylesheet and
// the worker. So the notice belongs in this file even though no glyph comes from it, and the
// paragraph below does not say the bundle carries no MapLibre code.
const { version: maplibreVersion } = readManifest("maplibre-gl");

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
control glyph set in src/icons/rules/lucideUi.gen.ts are derived from Lucide, distributed
under the ISC licence.

ISC License

Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2022 as part of
Feather (MIT). All other copyright (c) for Lucide are held by Lucide Contributors
2022.

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.
`;
const attributionTarget = path.join(ROOT, "THIRD-PARTY-NOTICES.txt");

if (CHECK) {
  const drift = [];
  for (const [file, want] of [
    [target, generated],
    [uiTarget, uiGenerated],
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
    `generate-glyphs: ${entries.length} marker + ${uiEntries.length} UI glyphs match lucide-static@${version}`,
  );
  process.exit(0);
}

fs.writeFileSync(target, generated);
fs.writeFileSync(uiTarget, uiGenerated);
fs.writeFileSync(attributionTarget, attribution);
console.log(
  `generate-glyphs: ${entries.length} marker + ${uiEntries.length} UI glyphs from lucide-static@${version}`,
);
