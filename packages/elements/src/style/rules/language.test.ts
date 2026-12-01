import type { Map as MapLibreMap } from "maplibre-gl";
import { expect, test } from "vite-plus/test";

import { applyLanguageToStyle, type LanguageStyleTarget, type MapLanguage } from "./language.js";

/**
 * Equals resolves to `true` only when A and B are mutually assignable in both directions, so a
 * member added to one side and not the other stops compiling.
 */
type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

/** expectTrue forces its type argument to be the literal `true`, so a `false` fails to compile. */
const expectTrue = <T extends true>(): T => true as T;

/**
 * The four symbol shapes a vector base style mixes, plus a line layer.
 *
 * `place-label` states its label as the legacy `{name}` token and `poi-label` as a nested
 * `coalesce` expression: the two forms the relabel has to recognize. `road-shield` reads
 * only `ref`, `poi-icon` carries no text-field at all, and the line layer is not a label
 * layer, so all three must come through untouched.
 */
const BASE_STYLE_LAYERS = [
  { id: "place-label", layout: { "text-field": "{name}" }, type: "symbol" },
  {
    id: "poi-label",
    layout: { "text-field": ["coalesce", ["get", "name:latin"], ["get", "name"]] },
    type: "symbol",
  },
  { id: "road-shield", layout: { "text-field": ["get", "ref"] }, type: "symbol" },
  { id: "poi-icon", layout: {}, type: "symbol" },
  { id: "water-line", layout: { "line-cap": "round" }, type: "line" },
];

/** The expression a relabelled layer ends up with, for one language. */
const coalesceFor = (language: string) => [
  "coalesce",
  ["get", `name:${language}`],
  ["get", "name"],
];

/**
 * A recording stand-in for the slice of the map the relabel touches, written as a plain object: no
 * cast, because the relabel takes a structural target and this is one.
 */
const fakeMap = (options: { styleLoaded?: boolean } = {}) => {
  const written = new Map<string, unknown>();

  const map = {
    getStyle: () => ({ layers: BASE_STYLE_LAYERS }),
    isStyleLoaded: () => options.styleLoaded ?? true,
    setLayoutProperty: (id: string, name: string, value: unknown) => {
      written.set(`${id}#${name}`, value);
    },
  };

  return { map, written };
};

test("applyLanguageToStyle takes a structural target, and a MapLibre map is one", () => {
  // The target is the three methods the walk calls, so a consumer who drives their own renderer,
  // or a test, passes an object; and `./style` needs no MapLibre `Map` in its declarations to say
  // so. A MapLibre map still passes as it is, which the first probe holds: its generic
  // `setLayoutProperty` stays assignable because the target writes its methods in method syntax.
  expectTrue<MapLibreMap extends LanguageStyleTarget ? true : false>();
  expectTrue<Equals<Parameters<typeof applyLanguageToStyle>[0], LanguageStyleTarget>>();

  const { map, written } = fakeMap();

  applyLanguageToStyle(map, "fr");

  expect(written.get("place-label#text-field")).toEqual(coalesceFor("fr"));
});

test("applyLanguageToStyle rewrites a label stated as the legacy {name} token", () => {
  const { map, written } = fakeMap();

  applyLanguageToStyle(map, "fr");

  expect(written.get("place-label#text-field")).toEqual(coalesceFor("fr"));
});

test("applyLanguageToStyle rewrites a label stated as a nested get expression", () => {
  // The expression form nests `get` inside `coalesce`: a coalesce of nothing but name fields is
  // one name, so it is replaced whole and never nested inside itself.
  const { map, written } = fakeMap();

  applyLanguageToStyle(map, "de");

  expect(written.get("poi-label#text-field")).toEqual(coalesceFor("de"));
});

test("applyLanguageToStyle leaves a road shield's ref alone", () => {
  // The regression this guard exists for: a shield draws a motorway number, and rewriting
  // it to the name coalesce paints a street name in a shield. Nothing throws.
  const { map, written } = fakeMap();

  applyLanguageToStyle(map, "es");

  expect(written.has("road-shield#text-field")).toBe(false);
});

test("applyLanguageToStyle leaves an icon-only symbol layer alone", () => {
  // No text-field means no label; writing one paints text over a bare icon.
  const { map, written } = fakeMap();

  applyLanguageToStyle(map, "it");

  expect(written.has("poi-icon#text-field")).toBe(false);
});

test("applyLanguageToStyle never inspects a non-symbol layer", () => {
  const { map, written } = fakeMap();

  applyLanguageToStyle(map, "ja");

  expect(written.has("water-line#text-field")).toBe(false);
  expect([...written.keys()]).toEqual(["place-label#text-field", "poi-label#text-field"]);
});

test("applyLanguageToStyle skips the layers the caller claims as its own", () => {
  // A layer added on top of the base style draws from a source the base style knows nothing
  // about. Its label field may well contain `name` without being the base map's `name`, so
  // relabelling it replaces what it was drawing.
  const { map, written } = fakeMap();

  applyLanguageToStyle(map, "fr", { skip: (layerId) => layerId === "poi-label" });

  expect(written.has("poi-label#text-field")).toBe(false);
  expect(written.get("place-label#text-field")).toEqual(coalesceFor("fr"));
});

test("applyLanguageToStyle writes nothing while the style is not loaded", () => {
  // The deferral belongs to the caller, which is the only side that knows whether a reload
  // is in flight. Writing here would land on a style about to be replaced.
  const { map, written } = fakeMap({ styleLoaded: false });

  applyLanguageToStyle(map, "fr");

  expect(written.size).toBe(0);
});

/**
 * relabelled answers the label one layer is written with: the text-field `applyLanguageToStyle`
 * sets on a style whose only layer carries `textField`, or `undefined` when it writes nothing.
 */
const relabelled = (textField: unknown, language: MapLanguage = "fr"): unknown => {
  const written: unknown[] = [];

  applyLanguageToStyle(
    {
      getStyle: () => ({
        layers: [{ id: "label", layout: { "text-field": textField }, type: "symbol" }],
      }),
      isStyleLoaded: () => true,
      setLayoutProperty: (_id, _name, value) => {
        written.push(value);
      },
    },
    language,
  );

  expect(written.length).toBeLessThanOrEqual(1);

  return written[0];
};

test("applyLanguageToStyle keeps the rest of a label composed of a name and an elevation", () => {
  // A peak reads "Mont Blanc" over "4806 m". Written as the bare coalesce, the elevation is
  // gone, and nothing keeps the expression it was read from.
  expect(relabelled(["concat", ["get", "name"], "\n", ["get", "ele"], " m"])).toEqual([
    "concat",
    coalesceFor("fr"),
    "\n",
    ["get", "ele"],
    " m",
  ]);
});

test("applyLanguageToStyle keeps the rest of a composed label stated in tokens", () => {
  // A token string cannot state a fallback, so the label is written as the expression that says
  // the same thing: each token a `get`, each stretch of text itself.
  expect(relabelled("{ref} {name} ({ele} m)")).toEqual([
    "concat",
    ["get", "ref"],
    " ",
    coalesceFor("fr"),
    " (",
    ["get", "ele"],
    " m)",
  ]);
});

test("applyLanguageToStyle reads name variants joined by text as one name", () => {
  // OpenMapTiles styles print a name in two scripts, one above the other. In the reader's own
  // language that is one line, never the same name twice.
  expect(relabelled("{name:latin}\n{name:nonlatin}")).toEqual(coalesceFor("fr"));
  expect(relabelled(["concat", ["get", "name:latin"], "\n", ["get", "name:nonlatin"]])).toEqual(
    coalesceFor("fr"),
  );
  expect(
    relabelled([
      "concat",
      ["get", "name:latin"],
      " ",
      ["get", "name:nonlatin"],
      "\n",
      ["get", "ele"],
    ]),
  ).toEqual(["concat", coalesceFor("fr"), "\n", ["get", "ele"]]);
  expect(relabelled(["coalesce", ["get", "name_en"], ["get", "name"], ["get", "ref"]])).toEqual([
    "coalesce",
    coalesceFor("fr"),
    ["get", "ref"],
  ]);
});

test("applyLanguageToStyle localizes the name in each branch a label chooses between", () => {
  const composed = ["concat", ["get", "name"], "\n", ["get", "ele"], " m"];
  const localized = ["concat", coalesceFor("fr"), "\n", ["get", "ele"], " m"];

  expect(relabelled(["step", ["zoom"], ["get", "name"], 12, composed])).toEqual([
    "step",
    ["zoom"],
    coalesceFor("fr"),
    12,
    localized,
  ]);
  // A condition is read, never written: it asks what the feature holds, in any language.
  expect(
    relabelled(["case", ["==", ["get", "name"], ["get", "name:latin"]], ["get", "name"], composed]),
  ).toEqual(["case", ["==", ["get", "name"], ["get", "name:latin"]], coalesceFor("fr"), localized]);
  expect(
    relabelled(["match", ["get", "class"], ["peak", "volcano"], composed, ["get", "name"]]),
  ).toEqual(["match", ["get", "class"], ["peak", "volcano"], localized, coalesceFor("fr")]);
});

test("applyLanguageToStyle keeps the formatting of a formatted label", () => {
  expect(
    relabelled([
      "format",
      ["get", "name:latin"],
      { "font-scale": 1.2 },
      "\n",
      {},
      ["get", "name:nonlatin"],
      { "font-scale": 1.2 },
      "\n",
      {},
      ["get", "ele"],
      { "font-scale": 0.8 },
    ]),
  ).toEqual([
    "format",
    coalesceFor("fr"),
    { "font-scale": 1.2 },
    "\n",
    {},
    ["get", "ele"],
    { "font-scale": 0.8 },
  ]);
});

test("applyLanguageToStyle relabels a composed label again, in another language", () => {
  // The label it wrote is one it reads: the coalesce is a name like any other, so a second
  // language replaces the first where it stands.
  const french = relabelled(["concat", ["get", "name"], "\n", ["get", "ele"], " m"], "fr");

  expect(relabelled(french, "de")).toEqual([
    "concat",
    coalesceFor("de"),
    "\n",
    ["get", "ele"],
    " m",
  ]);
});

test.each([
  ["a name read through an operator the walk does not know", ["slice", ["get", "name"], 0, 12]],
  ["two names joined by text that is not white space, beside a field", "{name} ({name:en}) {ref}"],
  [
    "two such names in an expression",
    ["concat", ["get", "name:latin"], " / ", ["get", "name:nonlatin"], "\n", ["get", "ele"]],
  ],
  [
    "a name beside a name read through such an operator",
    ["concat", ["get", "name"], " ", ["slice", ["get", "name:en"], 0, 3]],
  ],
  [
    "a branch that reads a name through such an operator",
    ["case", ["has", "name"], ["get", "name"], ["slice", ["get", "name:en"], 0, 3]],
  ],
  ["a legacy function that reads the field by its key", { property: "name", type: "identity" }],
  [
    "a legacy function whose stops compose a name with something else",
    {
      stops: [
        [0, "{name}"],
        [12, "{name}\n{ele} m"],
      ],
    },
  ],
])("applyLanguageToStyle leaves alone %s", (_label, textField) => {
  expect(relabelled(textField)).toBeUndefined();
});

test.each([
  ["a constant label that merely spells the word", "Unnamed road"],
  ["a field that merely contains the word", ["get", "place_name"]],
  ["a token of such a field", "{place_name}"],
  ["a label that reads a name only to choose", ["case", ["has", "name"], ["get", "ref"], ""]],
  ["a literal array that looks like a read", ["literal", ["get", "name"]]],
])("applyLanguageToStyle writes nothing for %s", (_label, textField) => {
  expect(relabelled(textField)).toBeUndefined();
});

test("applyLanguageToStyle writes the name alone for a legacy function of plain names", () => {
  expect(
    relabelled({
      stops: [
        [0, "{name}"],
        [8, "{name:latin}\n{name:nonlatin}"],
      ],
    }),
  ).toEqual(coalesceFor("fr"));
});

test("applyLanguageToStyle writes the name once for a label that reads nothing but names", () => {
  // A style states a second script on its own line only where the feature holds one. Localized
  // in place, each read becomes the reader's name, and the label says it twice.
  const secondLine = [
    "case",
    ["has", "name:nonlatin"],
    ["concat", "\n", ["get", "name:nonlatin"]],
    "",
  ];

  expect(relabelled(["concat", ["get", "name:latin"], secondLine])).toEqual(coalesceFor("fr"));
  // White space a `literal` states sets two spellings apart as the bare string does, and a
  // `literal` of nothing draws nothing.
  expect(
    relabelled(["concat", ["get", "name:latin"], ["literal", "\n"], ["get", "name:nonlatin"]]),
  ).toEqual(coalesceFor("fr"));
  expect(
    relabelled(["concat", ["get", "name:latin"], ["literal", null], ["get", "name:nonlatin"]]),
  ).toEqual(coalesceFor("fr"));
});

test("applyLanguageToStyle keeps a label's branches when each one says the name", () => {
  // One branch is drawn, so a name in each of them says nothing twice. Written as the bare
  // coalesce, the label loses what its other branches draw.
  const bothScripts = ["concat", ["get", "name:latin"], "\n", ["get", "name:nonlatin"]];

  // Nothing below a zoom.
  expect(relabelled(["step", ["zoom"], "", 6, ["get", "name:latin"], 12, bothScripts])).toEqual([
    "step",
    ["zoom"],
    "",
    6,
    coalesceFor("fr"),
    12,
    coalesceFor("fr"),
  ]);
  // A constant for a feature that holds no name.
  expect(
    relabelled([
      "case",
      ["has", "name:en"],
      ["get", "name:en"],
      ["has", "name"],
      ["get", "name"],
      "Unnamed",
    ]),
  ).toEqual([
    "case",
    ["has", "name:en"],
    coalesceFor("fr"),
    ["has", "name"],
    coalesceFor("fr"),
    "Unnamed",
  ]);
  // The size each branch is drawn at.
  expect(
    relabelled([
      "case",
      ["has", "name:nonlatin"],
      [
        "format",
        ["get", "name:latin"],
        { "font-scale": 1.2 },
        "\n",
        {},
        ["get", "name:nonlatin"],
        { "font-scale": 0.8 },
      ],
      ["format", ["get", "name"], { "font-scale": 1.4 }],
    ]),
  ).toEqual([
    "case",
    ["has", "name:nonlatin"],
    ["format", coalesceFor("fr"), { "font-scale": 1.2 }],
    ["format", coalesceFor("fr"), { "font-scale": 1.4 }],
  ]);
  expect(relabelled(["case", ["has", "name:nonlatin"], bothScripts, ["get", "name"]])).toEqual([
    "case",
    ["has", "name:nonlatin"],
    coalesceFor("fr"),
    coalesceFor("fr"),
  ]);
  expect(
    relabelled(["match", ["get", "class"], "peak", ["upcase", ["get", "name"]], bothScripts]),
  ).toEqual(["match", ["get", "class"], "peak", ["upcase", coalesceFor("fr")], coalesceFor("fr")]);
});

test("applyLanguageToStyle writes a row of names as one name where the row stands", () => {
  // The row is the name, and the shape around it stays: the zoom it appears at, the case it is
  // drawn in, the size it is drawn at.
  const secondLine = [
    "case",
    ["has", "name:nonlatin"],
    ["concat", "\n", ["get", "name:nonlatin"]],
    "",
  ];
  const twice = ["concat", ["get", "name:latin"], secondLine];

  expect(relabelled(["step", ["zoom"], "", 6, twice])).toEqual([
    "step",
    ["zoom"],
    "",
    6,
    coalesceFor("fr"),
  ]);
  expect(
    relabelled([
      "format",
      ["get", "name:latin"],
      { "font-scale": 1.2 },
      secondLine,
      { "font-scale": 0.8 },
    ]),
  ).toEqual(["format", coalesceFor("fr"), { "font-scale": 1.2 }]);
  // The row beside a field: the names are one name, and the field stays.
  expect(relabelled(["concat", twice, "\n", ["get", "ele"], " m"])).toEqual([
    "concat",
    coalesceFor("fr"),
    "\n",
    ["get", "ele"],
    " m",
  ]);
});

test("applyLanguageToStyle keeps a row a string where nothing and a string differ", () => {
  // A row is a string whatever the feature holds, and the bare name is nothing for a feature
  // with no name. Where the style tells the two apart, the name stays a row of one.
  const twice = [
    "concat",
    ["get", "name:latin"],
    ["case", ["has", "name:nonlatin"], ["concat", "\n", ["get", "name:nonlatin"]], ""],
  ];
  const bothScripts = ["concat", ["get", "name:latin"], "\n", ["get", "name:nonlatin"]];
  const row = ["concat", coalesceFor("fr")];

  // `upcase` refuses what is no string.
  expect(relabelled(["upcase", twice])).toEqual(["upcase", row]);
  expect(relabelled(["downcase", ["case", ["has", "ref"], bothScripts, ["get", "name"]]])).toEqual([
    "downcase",
    ["case", ["has", "ref"], row, coalesceFor("fr")],
  ]);
  // A coalesce answers its next operand for nothing, and never for a row.
  expect(relabelled(["coalesce", bothScripts, ["get", "ref"]])).toEqual([
    "coalesce",
    row,
    ["get", "ref"],
  ]);
  // A branch under a row is typed by its first output, and refuses nothing where that is text.
  expect(
    relabelled(["concat", ["case", ["has", "ref"], "?", bothScripts], " ", ["get", "ref"]]),
  ).toEqual(["concat", ["case", ["has", "ref"], "?", row], " ", ["get", "ref"]]);
  // A name the style reads bare stays bare, and so does a row that is a part of another.
  expect(relabelled(["upcase", ["get", "name"]])).toEqual(["upcase", coalesceFor("fr")]);
  expect(relabelled(["concat", bothScripts, " ", ["get", "ref"]])).toEqual([
    "concat",
    coalesceFor("fr"),
    " ",
    ["get", "ref"],
  ]);
  // A let stands where its result stands, so the row inside one under `upcase` stays a row.
  expect(relabelled(["upcase", ["let", "height", ["get", "ele"], bothScripts]])).toEqual([
    "upcase",
    ["let", "height", ["get", "ele"], row],
  ]);
  // Written once, the row is read again as the name it is.
  expect(relabelled(["upcase", row], "de")).toEqual(["upcase", ["concat", coalesceFor("de")]]);
});

test("applyLanguageToStyle reads empty braces as text, as a renderer draws them", () => {
  // A token names a field, and a field has a name of one character or more.
  expect(relabelled("{name} {}")).toEqual(["concat", coalesceFor("fr"), " {}"]);
});

test("applyLanguageToStyle walks the result of a let, and leaves alone one that binds a name", () => {
  expect(
    relabelled([
      "let",
      "height",
      ["get", "ele"],
      ["concat", ["get", "name"], "\n", ["var", "height"], " m"],
    ]),
  ).toEqual([
    "let",
    "height",
    ["get", "ele"],
    ["concat", coalesceFor("fr"), "\n", ["var", "height"], " m"],
  ]);
  // A variable is drawn wherever the result reads it, which the walk does not follow: two bound
  // names localized where they are bound would say one name twice.
  expect(
    relabelled([
      "let",
      "latin",
      ["get", "name:latin"],
      "local",
      ["get", "name:nonlatin"],
      ["concat", ["var", "latin"], "\n", ["var", "local"]],
    ]),
  ).toBeUndefined();
  // One bound name beside a name the result reads: localized, the result would say the name
  // beside the bound spelling of it.
  expect(
    relabelled([
      "let",
      "latin",
      ["get", "name:latin"],
      ["concat", ["get", "name"], " ", ["var", "latin"]],
    ]),
  ).toBeUndefined();
  // A bound name read only to choose is the feature's own, in any language.
  expect(
    relabelled(["let", "local", ["get", "name:nonlatin"], ["case", ["var", "local"], "", "?"]]),
  ).toBeUndefined();
});

test("applyLanguageToStyle leaves alone names joined by text that is not white space", () => {
  // Nothing says which part of the text set the two spellings apart, so the name alone would
  // drop text the label means to draw: a suffix, a prefix, a separator the style chose.
  expect(relabelled("{name} / {name:en} (closed)")).toBeUndefined();
  expect(relabelled("{name} ({name:en})")).toBeUndefined();
  expect(
    relabelled(["concat", ["get", "name:latin"], " / ", ["get", "name:nonlatin"]]),
  ).toBeUndefined();
  expect(
    relabelled([
      "format",
      ["get", "name"],
      { "font-scale": 1.2 },
      " (",
      {},
      ["get", "name:en"],
      { "font-scale": 0.8 },
      ")",
      {},
    ]),
  ).toBeUndefined();
  // Text a `literal` states is the same text, and a row prints an array or an object one states.
  expect(
    relabelled(["concat", ["get", "name"], ["literal", " / "], ["get", "name:en"]]),
  ).toBeUndefined();
  expect(
    relabelled(["concat", ["get", "name"], ["literal", ["/"]], ["get", "name:en"]]),
  ).toBeUndefined();
  expect(
    relabelled(["concat", ["get", "name"], ["literal", { separator: "/" }], ["get", "name:en"]]),
  ).toBeUndefined();
  // The text counts wherever the row holds it: in a branch that adds the second spelling too.
  expect(
    relabelled([
      "concat",
      ["get", "name:latin"],
      ["case", ["has", "name:nonlatin"], ["concat", " / ", ["get", "name:nonlatin"]], ""],
    ]),
  ).toBeUndefined();
  // And the row that holds it leaves the whole label alone, whatever stands around it.
  expect(
    relabelled([
      "step",
      ["zoom"],
      "",
      6,
      ["concat", ["get", "name"], " (", ["get", "name:en"], ")"],
    ]),
  ).toBeUndefined();
});

/**
 * A style that keeps what is written to it, as a map does, and counts the writes: a layout
 * write on a live map re-lays the layer's symbols out, so one that changes nothing is work.
 */
const keepingStyle = (textFields: Record<string, unknown>) => {
  const layers = Object.entries(textFields).map(([id, textField]) => ({
    id,
    layout: { "text-field": textField },
    type: "symbol",
  }));
  const writes: string[] = [];

  return {
    layers,
    map: {
      getStyle: () => ({ layers }),
      isStyleLoaded: () => true,
      setLayoutProperty: (id: string, _name: "text-field", value: unknown) => {
        writes.push(id);
        const layer = layers.find((entry) => entry.id === id);
        if (layer !== undefined) {
          layer.layout = { "text-field": value };
        }
      },
    },
    writes,
  };
};

test("applyLanguageToStyle writes no layer whose label already reads the language", () => {
  const style = keepingStyle({
    composed: ["concat", ["get", "name:latin"], "\n", ["get", "ele"], " m"],
    place: "{name}",
    shield: ["get", "ref"],
  });

  applyLanguageToStyle(style.map, "fr");
  expect(style.writes).toEqual(["composed", "place"]);

  // The same language again, as a style reload or a second caller asks for it.
  applyLanguageToStyle(style.map, "fr");
  expect(style.writes).toEqual(["composed", "place"]);

  // Another language is a change, and so is the first one asked for again after it.
  applyLanguageToStyle(style.map, "de");
  applyLanguageToStyle(style.map, "fr");
  expect(style.writes).toEqual(["composed", "place", "composed", "place", "composed", "place"]);
  expect(style.layers[1]?.layout["text-field"]).toEqual(coalesceFor("fr"));
});

/** nested wraps a name read in `depth` levels of `upcase`, an operator the walk rewrites under. */
const nested = (depth: number): unknown => {
  let label: unknown = ["get", "name"];
  for (let level = 0; level < depth; level += 1) {
    label = ["upcase", label];
  }

  return label;
};

test("applyLanguageToStyle leaves alone a label nested deeper than any style a renderer draws", () => {
  // The walk recurses once per level, so a label a stored style nests thousands deep would end
  // it on the runtime's stack limit, with an error from outside the family.
  expect(() => relabelled(nested(3000))).not.toThrow();
  expect(relabelled(nested(3000))).toBeUndefined();
  expect(relabelled(nested(100_000))).toBeUndefined();
});

test("applyLanguageToStyle relabels a label as deep as its limit, and none deeper", () => {
  const relabelledAt = (depth: number): unknown => relabelled(nested(depth));
  let expected: unknown = coalesceFor("fr");
  for (let level = 0; level < 63; level += 1) {
    expected = ["upcase", expected];
  }

  // The read is one array, so 63 operators around it nest 64 deep, which is the limit.
  expect(relabelledAt(63)).toEqual(expected);
  expect(relabelledAt(64)).toBeUndefined();
});

test("applyLanguageToStyle keeps the shape around a name it finds once", () => {
  // A step that hides the label below a zoom, a format that sizes it, a constant beside it.
  expect(relabelled(["step", ["zoom"], "", 10, ["get", "name"]])).toEqual([
    "step",
    ["zoom"],
    "",
    10,
    coalesceFor("fr"),
  ]);
  expect(relabelled(["format", ["get", "name"], { "font-scale": 1.2 }])).toEqual([
    "format",
    coalesceFor("fr"),
    { "font-scale": 1.2 },
  ]);
  expect(relabelled("{name} (closed)")).toEqual(["concat", coalesceFor("fr"), " (closed)"]);
});

test("applyLanguageToStyle leaves alone a composed label that would say the name twice", () => {
  const secondLine = [
    "case",
    ["has", "name:nonlatin"],
    ["concat", "\n", ["get", "name:nonlatin"]],
    "",
  ];

  expect(
    relabelled(["concat", ["get", "name:latin"], secondLine, "\n", ["get", "ele"], " m"]),
  ).toBeUndefined();
  // A name on each side of a field is the same row: no white space joins them into one.
  expect(relabelled("{name} {ele} m {name:en}")).toBeUndefined();
  expect(
    relabelled(["format", ["get", "name"], {}, ["get", "ref"], {}, ["get", "name:en"], {}]),
  ).toBeUndefined();
});

test("applyLanguageToStyle localizes each name of a coalesce, which draws one of them", () => {
  // A coalesce chooses: only its first answer is drawn, so a name on each side of a field says
  // nothing twice.
  expect(relabelled(["coalesce", ["get", "name"], ["get", "ref"], ["get", "name:en"]])).toEqual([
    "coalesce",
    coalesceFor("fr"),
    ["get", "ref"],
    coalesceFor("fr"),
  ]);
});
