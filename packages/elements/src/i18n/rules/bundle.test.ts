import { dirname, join } from "node:path";

import ts from "@typescript/typescript6";
import { describe, expect, test } from "vite-plus/test";

import { MountayaElementsError } from "../../errors/rules/errors.js";
import {
  type Bundle,
  type BundleLanguageOverrides,
  type BundleOverrides,
  isPerLanguage,
  type PartialDeep,
  resolveBundle,
  type Translations,
} from "./bundle.js";
import type { MapLanguage } from "./language.js";
import { mergeSection } from "./merge.js";

/**
 * Equals resolves to `true` only when A and B are mutually assignable in both directions, so a
 * member added to one side and not the other stops compiling.
 */
type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

/** expectTrue forces its type argument to be the literal `true`, so a `false` fails to compile. */
const expectTrue = <T extends true>(): T => true as T;

/**
 * untyped states a language its published union rules out, which a JavaScript caller or a stale
 * stored preference can still hand the resolver.
 */
const untyped = (language: string): MapLanguage => language as MapLanguage;

/**
 * The fold every set of words in the family goes through.
 *
 * Every bundle of the family folds through it (the elements' strings, the studio's copy, the
 * video overlay's labels), where a private fold for each would drift where it matters. The cases
 * below are the ones that separate them.
 */

interface Words {
  readonly controls: { readonly close: string; readonly zoomIn: string };
  readonly panel: { readonly title: string };
}

const bundle: Bundle<Words, "en" | "fr"> = {
  base: {
    en: { controls: { close: "Close", zoomIn: "Zoom in" }, panel: { title: "Layers" } },
    fr: { controls: { close: "Fermer", zoomIn: "Zoomer" }, panel: { title: "Calques" } },
  },
};

test("selects a translated language", () => {
  expect(resolveBundle(bundle, "fr").controls.close).toBe("Fermer");
});

test("falls back to English for a language the bundle does not carry", () => {
  // Usable beats correct-or-nothing: a surface in the wrong language can be read, one that
  // refuses to render cannot.
  expect(resolveBundle(bundle, "de").controls.close).toBe("Close");
});

test("returns the base by IDENTITY when there is nothing to fold", () => {
  // Load-bearing rather than a saving. Every provider reading this compares by reference, so a
  // fresh object for a patch that changes nothing re-renders every surface below it on each
  // parent render, and that is invisible until a profiler is open.
  expect(resolveBundle(bundle, "en")).toBe(bundle.base.en);
  expect(resolveBundle(bundle, "en", {})).toBe(bundle.base.en);
  expect(resolveBundle(bundle, "en", { de: { panel: { title: "Ebenen" } } })).toBe(bundle.base.en);
});

test("folds a flat override onto whichever language is selected", () => {
  const resolved = resolveBundle(bundle, "fr", { panel: { title: "Couches" } });

  expect(resolved.panel.title).toBe("Couches");
  // And leaves its siblings alone, which is the whole difference between a merge and an assign.
  expect(resolved.controls.close).toBe("Fermer");
});

test("folds a per-language override for a language the bundle does not carry", () => {
  // The case the per-language form EXISTS for, and the one a fold gets wrong when it asks whether
  // every key is a section name instead of whether any key is a language tag: `de` falls through
  // to the flat branch and merges a section called `de` onto English.
  const resolved = resolveBundle(bundle, "de", { de: { panel: { title: "Ebenen" } } });

  expect(resolved.panel.title).toBe("Ebenen");
  expect(resolved.controls.close).toBe("Close");
  expect(resolved).not.toHaveProperty("de");
});

test("folds the bundle's own partial layer under the consumer's override", () => {
  // The `partial` layer is how a bundle ships a handful of keys for a language it has not
  // translated in full: "distance" in every label language without every word in each.
  const withPartial: Bundle<Words, "en" | "fr"> = {
    ...bundle,
    partial: { de: { panel: { title: "Ebenen" } } },
  };

  expect(resolveBundle(withPartial, "de").panel.title).toBe("Ebenen");
  // English underneath it, for the keys the partial layer does not reach.
  expect(resolveBundle(withPartial, "de").controls.close).toBe("Close");

  // And the consumer is ON TOP of the bundle's own partial layer rather than under it. A host
  // that states a word means it; shipping a translation for that word later must not overrule
  // them.
  const overridden = resolveBundle(withPartial, "de", { de: { panel: { title: "Schichten" } } });

  expect(overridden.panel.title).toBe("Schichten");
});

test("reads a language from the translations a host handed over, ahead of the built-in one", () => {
  const french: Words = {
    controls: { close: "Fermer", zoomIn: "Agrandir" },
    panel: { title: "Couches" },
  };

  expect(resolveBundle(bundle, "fr", undefined, { fr: french })).toBe(french);
  expect(resolveBundle({ base: { en: bundle.base.en } }, "fr", undefined, { fr: french })).toBe(
    french,
  );
  // The consumer's override still folds on top of a handed-over translation.
  expect(
    resolveBundle(bundle, "fr", { panel: { title: "Plans" } }, { fr: french }).panel.title,
  ).toBe("Plans");
});

test("folds the partial layer over the language's translation, built in or handed over", () => {
  // The contract's order (sdk/SPEC.md, "Words resolve in three layers"): the base translation for
  // the language, then the bundle's partial layer for it, then the override. The partial layer
  // folds whatever the base is, so every SDK resolves one bundle to the same words.
  const english: Bundle<Words, "en"> = {
    base: { en: bundle.base.en },
    partial: { fr: { panel: { title: "Calques partiels" } } },
  };
  const builtIn: Bundle<Words, "en" | "fr"> = {
    ...bundle,
    partial: { fr: { panel: { title: "Calques partiels" } } },
  };
  const french = bundle.base.fr;

  expect(resolveBundle(english, "fr", undefined, { fr: french }).panel.title).toBe(
    "Calques partiels",
  );
  expect(resolveBundle(english, "fr", undefined, { fr: french }).controls.close).toBe("Fermer");
  expect(resolveBundle(builtIn, "fr").panel.title).toBe("Calques partiels");
  expect(resolveBundle(builtIn, "fr").controls.close).toBe("Fermer");
  expect(resolveBundle(english, "fr").panel.title).toBe("Calques partiels");
  expect(resolveBundle(english, "fr").controls.close).toBe("Close");
});

test("keeps the translation's identity when the partial layer states only words it holds", () => {
  // A complete translation that already carries the partial layer's words (the elements' French
  // and its overlay labels) resolves to itself: a fold that changes no word costs no new object,
  // and every provider compares the resolved words by reference.
  const french = bundle.base.fr;
  const withPartial: Bundle<Words, "en"> = {
    base: { en: bundle.base.en },
    partial: { fr: { panel: french.panel } },
  };
  const restated: Bundle<Words, "en"> = {
    base: { en: bundle.base.en },
    partial: { fr: { panel: { title: "Calques" } } },
  };

  expect(resolveBundle(withPartial, "fr", undefined, { fr: french })).toBe(french);
  expect(resolveBundle(restated, "fr", undefined, { fr: french })).toBe(french);
});

test("merges to whatever depth the override reaches", () => {
  // A merge written to a fixed depth stops being a merge the moment a section grows a level: the
  // deeper object is assigned wholesale and every sibling under it blanks. That renders as empty
  // labels rather than throwing, which is why the rule is recursive and why this is asserted.
  const resolved = resolveBundle(bundle, "en", { controls: { close: "Dismiss" } });

  expect(resolved.controls.close).toBe("Dismiss");
  expect(resolved.controls.zoomIn).toBe("Zoom in");
});

test("isPerLanguage tells the two override shapes apart", () => {
  expect(isPerLanguage<Words>({ de: { panel: { title: "Ebenen" } } })).toBe(true);
  expect(isPerLanguage<Words>({ panel: { title: "Layers" } })).toBe(false);
  // An empty override is neither, and is treated as flat: `resolveBundle` returns the base for
  // it either way, which the identity test above pins.
  expect(isPerLanguage<Words>({})).toBe(false);
});

test("refuses an override that names a language and a section together", () => {
  // One key decides the shape, so the flat keys of a mixed override would be read as nothing in
  // every language: the copy does not change and nothing says why.
  const mixed: BundleOverrides<Words> = {
    controls: { zoomIn: "Closer" },
    fr: { controls: { zoomIn: "Plus près" } },
  };

  for (const language of ["en", "fr", "de"] as const) {
    const resolve = () => resolveBundle(bundle, language, mixed);

    expect(resolve, language).toThrow(MountayaElementsError);
    expect(resolve, language).toThrow(
      'resolveBundle: the override names a language ("fr") and a section ("controls") together',
    );
  }
});

test("names every language and every section of a mixed override, in the order written", () => {
  const mixed: BundleOverrides<Words> = {
    de: undefined,
    panel: { title: "Layers" },
    fr: {},
    controls: {},
  };

  expect(() => resolveBundle(bundle, "en", mixed)).toThrow(
    'resolveBundle: the override names a language ("de", "fr") and a section ("panel", ' +
      '"controls") together',
  );
});

test.each(["constructor", "toString", "__proto__", "hasOwnProperty"])(
  "reads the language %s as one the bundle does not carry, never off a prototype",
  (name) => {
    const language = untyped(name);
    const withPartial: Bundle<Words, "en" | "fr"> = {
      ...bundle,
      partial: { de: { panel: { title: "Ebenen" } } },
    };

    expect(resolveBundle(bundle, language)).toBe(bundle.base.en);
    expect(resolveBundle(withPartial, language)).toBe(bundle.base.en);
    expect(resolveBundle(bundle, language, { fr: { panel: { title: "Couches" } } })).toBe(
      bundle.base.en,
    );
  },
);

test("reads an override written as undefined, at any depth, as one left out", () => {
  // What a caller forwarding words it may not hold writes. The fold skips each of them.
  const perLanguage: BundleOverrides<Words> = { de: undefined, fr: undefined };
  const flat: BundleOverrides<Words> = { controls: { close: undefined }, panel: undefined };

  expect(resolveBundle(bundle, "fr", perLanguage)).toBe(bundle.base.fr);
  expect(resolveBundle(bundle, "fr", flat)).toEqual(bundle.base.fr);
});

/**
 * fromJavaScript states an override its published type rules out, which a JavaScript host or a
 * stored preference can still hand the resolver.
 */
const fromJavaScript = (override: unknown): BundleOverrides<Words> =>
  override as BundleOverrides<Words>;

test("reads an override written as null, at any depth, as one left out", () => {
  // A JavaScript host's `strings={null}`, and a stored `{ fr: null }`. Each is an absence, as
  // `undefined` is: read as a layer, it is a TypeError from outside the family at render.
  expect(resolveBundle(bundle, "fr", fromJavaScript(null))).toBe(bundle.base.fr);
  expect(resolveBundle(bundle, "fr", fromJavaScript({ de: null, fr: null }))).toBe(bundle.base.fr);
  expect(
    resolveBundle(bundle, "fr", fromJavaScript({ controls: { close: null }, panel: null })),
  ).toEqual(bundle.base.fr);
  // The words beside a null are still folded.
  expect(
    resolveBundle(bundle, "fr", fromJavaScript({ controls: { close: null, zoomIn: "Agrandir" } })),
  ).toEqual({ controls: { close: "Fermer", zoomIn: "Agrandir" }, panel: { title: "Calques" } });
  expect(isPerLanguage<Words>(fromJavaScript(null))).toBe(false);
});

test("reads a partial layer written as null as one left out", () => {
  const partial: unknown = { de: null };
  const withPartial: Bundle<Words, "en" | "fr"> = {
    ...bundle,
    partial: partial as BundleLanguageOverrides<Words>,
  };

  expect(resolveBundle(withPartial, "de")).toBe(bundle.base.en);
});

test("reads a language as an own property of an override and of the partial layer", () => {
  // An object answers by what it states and never by what it inherits: a language its
  // prototype carries is one it does not name.
  const inherited: unknown = Object.create({ de: { panel: { title: "Ebenen" } } });

  expect(isPerLanguage<Words>(fromJavaScript(inherited))).toBe(false);
  expect(resolveBundle(bundle, "de", fromJavaScript(inherited))).toBe(bundle.base.en);
  expect(
    resolveBundle({ ...bundle, partial: inherited as BundleLanguageOverrides<Words> }, "de"),
  ).toBe(bundle.base.en);
  // Stated as its own, the same language is read.
  expect(isPerLanguage<Words>({ de: { panel: { title: "Ebenen" } } })).toBe(true);
  expect(
    resolveBundle({ ...bundle, partial: { de: { panel: { title: "Ebenen" } } } }, "de").panel.title,
  ).toBe("Ebenen");
});

test("PartialDeep reads every list as a leaf, as the fold replaces one whole", () => {
  interface WidthStop {
    readonly width: number;
    readonly zoom: number;
  }
  interface Sheet {
    readonly pairs: readonly (readonly [number, number])[];
    readonly palette: readonly string[];
    readonly stops: readonly WidthStop[];
  }

  // A list of objects mapped member by member would type an override as a list of partial
  // entries, each possibly undefined, which the fold then writes over the default as it is.
  expectTrue<
    Equals<
      PartialDeep<Sheet>,
      {
        readonly pairs?: readonly (readonly [number, number])[] | undefined;
        readonly palette?: readonly string[] | undefined;
        readonly stops?: readonly WidthStop[] | undefined;
      }
    >
  >();

  const base: Sheet = {
    pairs: [[8, 1]],
    palette: ["#000"],
    stops: [
      { width: 1, zoom: 8 },
      { width: 4, zoom: 14 },
    ],
  };
  const patch: PartialDeep<Sheet> = { stops: [{ width: 2, zoom: 10 }] };

  expect(mergeSection(base, patch)).toEqual({
    pairs: [[8, 1]],
    palette: ["#000"],
    stops: [{ width: 2, zoom: 10 }],
  });
});

test("BundleLanguageOverrides has one member per label language and no other", () => {
  expectTrue<Equals<keyof BundleLanguageOverrides<Words>, MapLanguage>>();
});

test("Translations has one member per label language but English, and no other", () => {
  // English is built into every bundle, so a language the map gains is a member a host can hand
  // over, and this probe stops compiling until it is one.
  expectTrue<Equals<keyof Translations<Words>, Exclude<MapLanguage, "en">>>();
});

describe("the bundle's shapes, as a consumer under exactOptionalPropertyTypes writes them", () => {
  /**
   * diagnosticsOf type-checks `lines` as a module beside this suite, under the options the
   * package's suites are checked with and `exactOptionalPropertyTypes` on, and answers the text
   * each diagnostic underlines.
   *
   * A conditional-type probe cannot stand in for it: the flag changes what an assignment of
   * `undefined` to an optional member means, and `extends` reads the member's declared type.
   */
  const diagnosticsOf = (lines: readonly string[]): readonly string[] => {
    const configPath = join(import.meta.dirname, "../../../tsconfig.test.json");
    const { config, error } = ts.readConfigFile(configPath, ts.sys.readFile);
    if (error !== undefined) {
      throw new Error(ts.flattenDiagnosticMessageText(error.messageText, "\n"));
    }

    const options = {
      ...ts.parseJsonConfigFileContent(config, ts.sys, dirname(configPath)).options,
      exactOptionalPropertyTypes: true,
    };
    const path = join(import.meta.dirname, "bundle.judged.ts");
    const text = lines.join("\n");

    // The module exists nowhere but here: the host answers for it, and reads every other file
    // from disk.
    const host = ts.createCompilerHost(options);
    const { fileExists, readFile } = host;
    host.fileExists = (file) => file === path || fileExists(file);
    host.readFile = (file) => (file === path ? text : readFile(file));

    const program = ts.createProgram({ host, options, rootNames: [path] });
    const module = program.getSourceFile(path);
    if (module === undefined) {
      throw new Error("the judged module was not read");
    }

    return [
      ...program.getSyntacticDiagnostics(module),
      ...program.getSemanticDiagnostics(module),
    ].map((diagnostic) =>
      text.slice(diagnostic.start ?? 0, (diagnostic.start ?? 0) + (diagnostic.length ?? 0)),
    );
  };

  /** The declarations every judged module opens with. */
  const PREAMBLE = [
    'import type { Bundle, BundleLanguageOverrides, BundleOverrides } from "./bundle.js";',
    "interface Words { readonly panel: { readonly title: string } }",
    "declare const german: { readonly panel: { readonly title: string } } | undefined;",
    "declare const title: string | undefined;",
  ];

  test("take a language, a section and a word written as undefined", () => {
    // The fold reads each of them as left out. Typed as `Partial<Record<MapLanguage, ...>>`, a
    // language forwarded as undefined is TS2375 for a consumer compiling with the flag, against
    // a declaration they cannot edit.
    expect(
      diagnosticsOf([
        ...PREAMBLE,
        "export const named: BundleLanguageOverrides<Words> = { de: german, fr: undefined };",
        "export const perLanguage: BundleOverrides<Words> = { de: german, ja: undefined };",
        "export const flat: BundleOverrides<Words> = { panel: { title } };",
        "export const section: BundleOverrides<Words> = { panel: undefined };",
        "export const shipped: Bundle<Words, 'en'> = {",
        "  base: { en: { panel: { title: 'Layers' } } },",
        "  partial: { de: german, es: undefined },",
        "};",
      ]),
    ).toEqual([]);
  }, 60_000);

  test("still refuse a language the map does not label in, and a word that is no string", () => {
    expect(
      diagnosticsOf([
        ...PREAMBLE,
        "export const unknownLanguage: BundleLanguageOverrides<Words> = { pt: german };",
        "export const notAWord: BundleOverrides<Words> = { panel: { title: 42 } };",
      ]),
    ).toEqual(["pt", "title"]);
  }, 60_000);
});

test("leaves out a language whose words are no object, rather than folding its characters", () => {
  // A string where a language's sections go, as a JavaScript caller can write: folded, each of
  // its characters would land as a section of its own.
  const overrides = {
    de: { panel: { title: "Ebenen" } },
    fr: "Calques" as unknown as PartialDeep<Words>,
  } satisfies BundleLanguageOverrides<Words>;

  expect(resolveBundle(bundle, "fr", overrides)).toBe(bundle.base.fr);
  expect(resolveBundle(bundle, "fr", { fr: ["Calques"] as unknown as PartialDeep<Words> })).toBe(
    bundle.base.fr,
  );
});
