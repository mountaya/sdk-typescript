import { describe, expect, test, vi } from "vite-plus/test";

import { frElementsStrings } from "../fr/rules/fr.js";
import { type ElementsScope, inheritsWords, scopeOf } from "./scope.js";
import { elementsStrings } from "./strings.js";

/** The scope outside every statement, with French handed over and the sets named by a word. */
const root: ElementsScope<string> = {
  controlIcons: "bundled-controls",
  language: "en",
  locale: "en",
  markerIcons: "bundled-markers",
  strings: elementsStrings.en,
  translations: { fr: frElementsStrings },
  uiIcons: "bundled-controls",
};

/** A French host stating a locale and one word of its own. */
const host = scopeOf(root, {
  language: "fr",
  locale: "fr-CH",
  strings: { controls: { zoomIn: "Plus" } },
});

describe("scopeOf", () => {
  test("takes every setting it does not state from the scope around it", () => {
    const inner = scopeOf(host, {});

    expect(inner).toEqual(host);
    expect(inner.strings).toBe(host.strings);
    expect(inner.strings.controls.zoomIn).toBe("Plus");
  });

  test("resolves its words afresh from the base of a language other than the one around it", () => {
    const english = scopeOf(host, { language: "en" });

    expect(english.strings.controls.zoomIn).toBe("Zoom in");
    // The locale follows the new language, unless the scope states one of its own.
    expect(english.locale).toBe("en");
    expect(scopeOf(host, { language: "en", locale: "en-GB" }).locale).toBe("en-GB");
  });

  test("keeps the words and the locale around it where it states the language already there", () => {
    const french = scopeOf(host, { language: "fr" });

    expect(french.strings).toBe(host.strings);
    expect(french.locale).toBe("fr-CH");
  });

  test("resolves the words it states from its language's base, leaving the words around it there", () => {
    const resolve = vi.fn(() => frElementsStrings);
    const stated = { controls: { zoomOut: "Moins" } };

    scopeOf(host, { strings: stated }, resolve);

    expect(resolve).toHaveBeenCalledWith("fr", stated, { fr: frElementsStrings });
    expect(scopeOf(host, { strings: stated }).strings.controls).toMatchObject({
      zoomIn: "Zoom avant",
      zoomOut: "Moins",
    });
  });

  test("never stands a control set in for the marker set, and the studio's set falls back to it", () => {
    expect(scopeOf(root, { controlIcons: "licensed-controls" })).toMatchObject({
      controlIcons: "licensed-controls",
      markerIcons: "bundled-markers",
      uiIcons: "licensed-controls",
    });
    expect(
      scopeOf(scopeOf(root, { markerIcons: "licensed-markers" }), { controlIcons: "other" }),
    ).toMatchObject({ controlIcons: "other", markerIcons: "licensed-markers" });
  });
});

describe("inheritsWords", () => {
  test("holds while a scope states no words, no translations and no other language", () => {
    expect(inheritsWords(host, {})).toBe(true);
    expect(inheritsWords(host, { language: "fr" })).toBe(true);
    expect(inheritsWords(host, { locale: "fr-BE" })).toBe(true);
    expect(inheritsWords(host, { language: "en" })).toBe(false);
    expect(inheritsWords(host, { strings: {} })).toBe(false);
    expect(inheritsWords(host, { translations: {} })).toBe(false);
  });
});
