import { describe, expect, test, vi } from "vite-plus/test";
/**
 * The merge that turns a partial override into a complete set of copy.
 *
 * Everything here fails the same way when it is wrong: as blank labels. A shallow merge
 * renders an empty `aria-label`, a section the walk never reaches renders the override's own
 * keys and nothing else, and neither one throws, so the rules are asserted rather than read
 * off the implementation.
 */

import { frElementsStrings } from "../fr/rules/fr.js";
import {
  type ElementsStrings,
  elementsStrings,
  type PartialElementsStrings,
  resolveElementsStrings,
} from "../index.js";
import { videoOverlayStrings } from "./videoOverlay.js";

/** The languages Mountaya translates the elements into: English built in, French imported. */
const TRANSLATED = ["en", "fr"] as const;

/** Each translation, keyed by its language. */
const translated = { en: elementsStrings.en, fr: frElementsStrings } as const;

/** The translations a host that reads French hands over. */
const french = { fr: frElementsStrings } as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/**
 * A deep copy that keeps function leaves.
 *
 * `structuredClone` throws on one, and `ElementsStrings` carries several: the parameterized
 * strings, where the substitution is the application's to perform.
 */
const clone = (value: unknown): unknown =>
  isRecord(value)
    ? Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, clone(entry)]))
    : value;

/** The path to the first string leaf inside a section, outermost key first. */
const firstLeaf = (value: Record<string, unknown>): readonly string[] | null => {
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === "string") {
      return [key];
    }

    if (isRecord(entry)) {
      const deeper = firstLeaf(entry);
      if (deeper !== null) {
        return [key, ...deeper];
      }
    }
  }

  return null;
};

/** A nested object holding `value` at `path` and nothing else. */
const nest = (path: readonly string[], value: string): Record<string, unknown> => {
  let carry: unknown = value;
  for (const key of [...path].reverse()) {
    carry = { [key]: carry };
  }

  return isRecord(carry) ? carry : {};
};

const read = (value: unknown, path: readonly string[]): unknown =>
  path.reduce<unknown>((carry, key) => (isRecord(carry) ? carry[key] : undefined), value);

/** Writes a leaf into a mutable clone, so an expectation can be built the same way. */
const write = (target: unknown, path: readonly string[], value: string): void => {
  const parent = read(target, path.slice(0, -1));
  const key = path.at(-1);

  if (isRecord(parent) && key !== undefined) {
    parent[key] = value;
  }
};

const sections = Object.keys(elementsStrings.en) as (keyof ElementsStrings)[];

describe("resolveElementsStrings", () => {
  test("hands back the defaults themselves when there is nothing to merge", () => {
    // The identity, not a copy. The provider compares the resolved object by reference, and a
    // fresh one per render for the overwhelmingly common no-override case would defeat that.
    expect(resolveElementsStrings()).toBe(elementsStrings.en);
  });

  test("replaces a leaf at whatever depth it sits", () => {
    const resolved = resolveElementsStrings("en", { tooltips: { zoomIn: { title: "Agrandir" } } });

    expect(resolved.tooltips.zoomIn.title).toBe("Agrandir");
  });

  test("keeps every sibling the override did not name, inside the same node", () => {
    // The failure a spread-per-level would produce: `description` blanks because the third
    // level was assigned wholesale rather than merged into.
    const resolved = resolveElementsStrings("en", { tooltips: { zoomIn: { title: "Agrandir" } } });

    expect(resolved.tooltips.zoomIn.description).toBe(
      elementsStrings.en.tooltips.zoomIn.description,
    );
    expect(resolved.tooltips.zoomOut).toEqual(elementsStrings.en.tooltips.zoomOut);
  });

  test("keeps every sibling SECTION the override did not name", () => {
    const resolved = resolveElementsStrings("en", { controls: { zoomIn: "Agrandir" } });

    for (const name of sections.filter((section) => section !== "controls")) {
      expect(resolved[name], name).toEqual(elementsStrings.en[name]);
    }
  });

  test("skips an undefined leaf rather than blanking the default under it", () => {
    // A caller spreading its own optional copy passes `undefined` for whatever it does not
    // have. Writing that through would turn a missing translation into a missing label.
    const resolved = resolveElementsStrings("en", { controls: { zoomIn: undefined } });

    expect(resolved.controls.zoomIn).toBe(elementsStrings.en.controls.zoomIn);
  });

  test("replaces rather than merges when the override is not a record", () => {
    // Only two objects merge. A value that is not one always replaces, including where the
    // default under it is a whole node: a case the contract's types forbid and a caller
    // building overrides from JSON it did not write can still produce.
    const resolved = resolveElementsStrings("en", {
      tooltips: { zoomIn: "Agrandir" },
    } as unknown as PartialElementsStrings);

    expect(resolved.tooltips.zoomIn as unknown).toBe("Agrandir");
    expect(resolved.tooltips.zoomOut).toEqual(elementsStrings.en.tooltips.zoomOut);
  });

  test("merges every section the contract declares, rather than a list of names", () => {
    // The rule that decays. A section added to `ElementsStrings` and to the defaults is merged
    // by a walk over the defaults and passed straight THROUGH by a hand-written list, and
    // passing a section through means the override replaces it, blanking every key the caller
    // did not name. The overrides here are generated from the defaults, one leaf per section,
    // so whatever section arrives next is covered on the day it lands.
    const overrides: Record<string, unknown> = {};
    // A hand-rolled clone rather than `structuredClone`, which refuses a function, and the
    // contract has functions: a parameterized string is a leaf whose substitution the
    // application performs. They are copied by REFERENCE, which is correct: the defaults are
    // immutable, and a leaf the override does not name must come through as the same value.
    const expected = clone(elementsStrings.en) as typeof elementsStrings.en;
    const covered: string[] = [];

    for (const name of sections) {
      const section = elementsStrings.en[name];
      const within = isRecord(section) ? firstLeaf(section) : null;
      expect(within, name).not.toBeNull();

      if (within === null) {
        continue;
      }

      const path = [name, ...within];
      const sentinel = `overridden:${path.join(".")}`;
      covered.push(name);

      Object.assign(overrides, nest(path, sentinel));
      write(expected, path, sentinel);
    }

    // The honesty half: a walk that reached no section would assert nothing at all.
    expect(covered).toEqual(sections);
    expect(covered.length).toBeGreaterThan(5);
    expect(resolveElementsStrings("en", overrides as PartialElementsStrings)).toEqual(expected);
  });
});

/** Every leaf path in a strings tree, outermost key first, as dotted paths. */
const leafPaths = (value: unknown, prefix = ""): readonly string[] =>
  isRecord(value)
    ? Object.entries(value).flatMap(([key, entry]) =>
        leafPaths(entry, prefix === "" ? key : `${prefix}.${key}`),
      )
    : [prefix];

describe("shipped languages", () => {
  test("fills every slot in every language, and declares no slot the type does not have", () => {
    // The parity gate. A language missing a leaf renders English in the middle of a translated
    // panel, and a language carrying a leaf the type dropped is copy nothing renders: neither
    // throws, and both are invisible until somebody reads the screen in that language.
    //
    // English is the reference because it is the fallback base; comparing every language to
    // every other would report one missing key as a failure in each of them.
    const reference = [...leafPaths(elementsStrings.en)].sort();

    expect(reference.length).toBeGreaterThan(150);

    for (const language of TRANSLATED) {
      expect([...leafPaths(translated[language])].sort(), language).toEqual(reference);
    }
  });

  test("says something different in each language", () => {
    // The gate above compares SHAPES, so a language filled by copying English would pass it
    // completely. This is the half that says the copy is copy.
    const english = elementsStrings.en;

    for (const language of TRANSLATED.filter((code) => code !== "en")) {
      const differing = leafPaths(translated[language]).filter((path) => {
        const read = (root: unknown) =>
          path
            .split(".")
            .reduce<unknown>((carry, key) => (isRecord(carry) ? carry[key] : undefined), root);

        return read(translated[language]) !== read(english);
      });

      // Not "every leaf differs": a proper noun and a unit abbreviation legitimately do not.
      expect(differing.length, language).toBeGreaterThan(leafPaths(english).length / 2);
    }
  });
});

describe("language selection", () => {
  test("resolves the selected language", () => {
    expect(resolveElementsStrings("fr", undefined, french).controls.zoomIn).toBe(
      frElementsStrings.controls.zoomIn,
    );
    expect(resolveElementsStrings("fr", undefined, french)).toBe(frElementsStrings);
  });

  test("falls back to English for a language it carries no copy for", () => {
    // `de` is a `MapLanguage` the elements' chrome is not translated into. English rather than
    // blank, which is the same answer a missing key already gets.
    const german = resolveElementsStrings("de");

    expect(german.controls).toEqual(elementsStrings.en.controls);
    expect(german.tooltips).toEqual(elementsStrings.en.tooltips);
  });

  test("still carries the overlay labels in a language the chrome falls back for", () => {
    // The `partial` layer, and the reason the assertion above is per-section rather than
    // `toBe(elementsStrings.en)`. `videoOverlay` is translated into every language the base map
    // renders while the chrome around it is translated into English and French alone, so German
    // resolves to English chrome and GERMAN labels: the exact split the layer exists to express.
    //
    // It matters because those words are burnt into a file that outlives the session and is sent
    // to someone else. An all-or-nothing fallback would print ALTITUDE onto a German user's export
    // for as long as the chrome went untranslated.
    expect(resolveElementsStrings("de").videoOverlay.altitude).toBe("Höhe");
    expect(resolveElementsStrings("ja").videoOverlay.toSummit).toBe("山頂まで");
    // And French handed over still resolves to its translation by identity: French's `partial`
    // entry holds overlay labels its translation already carries, so it costs no merge.
    expect(resolveElementsStrings("fr", undefined, french)).toBe(frElementsStrings);
  });

  test("takes a per-language override for a language it does not ship", () => {
    const resolved = resolveElementsStrings("de", { de: { controls: { zoomIn: "Vergrößern" } } });

    expect(resolved.controls.zoomIn).toBe("Vergrößern");
    // Everything else still resolves, in the fallback language, rather than blanking.
    expect(resolved.controls.zoomOut).toBe(elementsStrings.en.controls.zoomOut);
  });

  test("ignores a per-language override aimed at a different language", () => {
    expect(
      resolveElementsStrings("fr", { de: { controls: { zoomIn: "Vergrößern" } } }, french),
    ).toBe(frElementsStrings);
  });

  test("applies a flat override regardless of language", () => {
    // The two shapes are told apart by their keys, and this is the direction that would break
    // first: a flat override whose only section happened to be read as a language code would be
    // dropped silently.
    const resolved = resolveElementsStrings("fr", { controls: { zoomIn: "Plus" } }, french);

    expect(resolved.controls.zoomIn).toBe("Plus");
    expect(resolved.controls.zoomOut).toBe(frElementsStrings.controls.zoomOut);
  });

  test("treats an empty override as nothing to merge", () => {
    expect(resolveElementsStrings("fr", {}, french)).toBe(frElementsStrings);
  });
});

describe("a language a host imports", () => {
  /**
   * The bundle's resolver, loaded afresh: the warning it says is said once per page, held at
   * module scope, so each case starts from a page that has said none.
   */
  const fresh = async () => {
    vi.resetModules();

    return {
      french: (await import("../fr/rules/fr.js")).frElementsStrings,
      i18n: await import("../index.js"),
    };
  };

  test("is English alone built in, so a page that reads English loads no other language", () => {
    expect(Object.keys(elementsStrings)).toEqual(["en"]);
  });

  test("reads in the language a host handed over", async () => {
    const { french, i18n } = await fresh();

    expect(i18n.resolveElementsStrings("fr", undefined, { fr: french })).toBe(french);
    expect(french.controls.zoomIn).not.toBe(i18n.elementsStrings.en.controls.zoomIn);
  });

  test("reads in English when asked for and not imported, and says so once in development", async () => {
    const { i18n } = await fresh();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const resolved = i18n.resolveElementsStrings("fr");
    i18n.resolveElementsStrings("fr");

    expect(resolved.controls).toBe(i18n.elementsStrings.en.controls);
    // The overlay labels burnt into a video stay French, as they do for every label language.
    expect(resolved.videoOverlay).toEqual(videoOverlayStrings.fr);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toMatch(
      /^\[@mountaya\/elements\] .*"fr".*frElementsStrings.*"@mountaya\/elements\/i18n\/fr"/,
    );
  });

  test("says nothing for a language Mountaya does not translate, which an override carries", async () => {
    const { i18n } = await fresh();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    i18n.resolveElementsStrings("de", { de: { controls: { zoomIn: "Vergrößern" } } });
    i18n.resolveElementsStrings("de");

    expect(warn).not.toHaveBeenCalled();
  });

  test("offers English and every imported language to a picker, English first", async () => {
    const { french, i18n } = await fresh();

    expect(i18n.translatedLanguages()).toEqual(["en"]);
    expect(i18n.translatedLanguages({ fr: french })).toEqual(["en", "fr"]);
    expect(i18n.translatedLanguages({ de: undefined, fr: french })).toEqual(["en", "fr"]);
  });
});
