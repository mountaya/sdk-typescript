import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";

import type { MapLanguage } from "@mountaya/elements/style";

import {
  sameOverrides,
  sameWording,
  useSettledBundle,
  useStableBundle,
} from "./useStableBundle.js";

afterEach(cleanup);

describe("sameOverrides", () => {
  test("two trees that say the same thing are the same, however deep and in whatever key order", () => {
    const left = { controls: { zoomIn: "Closer", zoomOut: "Further" }, profile: { ascent: "Up" } };
    const right = { profile: { ascent: "Up" }, controls: { zoomOut: "Further", zoomIn: "Closer" } };

    expect(sameOverrides(left, right)).toBe(true);
    expect(sameOverrides(right, left)).toBe(true);
  });

  test("one object is the same as itself, and so are two absences", () => {
    const tree = { controls: { zoomIn: "Closer" } };

    expect(sameOverrides(tree, tree)).toBe(true);
    expect(sameOverrides(undefined, undefined)).toBe(true);
    expect(sameOverrides({}, {})).toBe(true);
  });

  test("a leaf that differs anywhere in the tree makes two trees differ", () => {
    expect(
      sameOverrides({ controls: { zoomIn: "Closer" } }, { controls: { zoomIn: "Nearer" } }),
    ).toBe(false);
    expect(
      sameOverrides(
        { tooltips: { geolocate: { title: "Locate" } } },
        { tooltips: { geolocate: { title: "Find me" } } },
      ),
    ).toBe(false);
  });

  test("a key one side lacks makes them differ, whichever side lacks it", () => {
    const whole = { controls: { zoomIn: "Closer", zoomOut: "Further" } };
    const short = { controls: { zoomIn: "Closer" } };

    expect(sameOverrides(whole, short)).toBe(false);
    expect(sameOverrides(short, whole)).toBe(false);
  });

  test("two trees of as many keys under different names differ", () => {
    // The counts agree, so the walk is what tells them apart: each key of one is looked up on
    // the other as its own.
    expect(sameOverrides({ zoomIn: "Closer" }, { zoomOut: "Closer" })).toBe(false);
    expect(sameOverrides({ zoomIn: undefined }, { zoomOut: undefined })).toBe(false);
  });

  test("a key that holds undefined is not the same as a key left out", () => {
    // The two fold to the same words. The comparison is of what was written, and reads them
    // apart: the cost is one resolve, where reading them alike would need the fold's own rule.
    expect(sameOverrides({ zoomIn: undefined }, {})).toBe(false);
    expect(sameOverrides({}, { zoomIn: undefined })).toBe(false);
    expect(sameOverrides({ zoomIn: undefined }, { zoomIn: undefined })).toBe(true);
  });

  test("a key reached through the prototype is no key of the tree", () => {
    // One own key each, so the counts agree: `zoomIn` is the left tree's own and reaches the
    // right one through its prototype alone.
    const inherited: object = Object.assign(Object.create({ zoomIn: "Closer" }), {
      zoomOut: "Further",
    });

    expect(sameOverrides({ zoomIn: "Closer" }, inherited)).toBe(false);
  });

  test("an array leaf is compared by what it holds, position by position", () => {
    expect(
      sameOverrides({ compass: ["N", "E", "S", "W"] }, { compass: ["N", "E", "S", "W"] }),
    ).toBe(true);
    expect(sameOverrides({ compass: ["N", "E", "S", "W"] }, { compass: ["N", "E", "S"] })).toBe(
      false,
    );
    expect(
      sameOverrides({ compass: ["N", "E", "S", "W"] }, { compass: ["N", "W", "S", "E"] }),
    ).toBe(false);
  });

  test("a function leaf is compared by identity, since a formatter has no content to compare", () => {
    const perKilometer = (count: number): string => `${count} per km`;

    expect(sameOverrides({ pace: perKilometer }, { pace: perKilometer })).toBe(true);
    // Two formatters written inline, one per render, are two functions.
    expect(
      sameOverrides(
        { pace: (count: number): string => `${count} per km` },
        { pace: (count: number): string => `${count} per km` },
      ),
    ).toBe(false);
  });

  test("a leaf is never the same as a tree, nor a null as an empty tree", () => {
    expect(sameOverrides({ controls: "Closer" }, { controls: { zoomIn: "Closer" } })).toBe(false);
    expect(sameOverrides({ controls: null }, { controls: {} })).toBe(false);
    expect(sameOverrides(null, {})).toBe(false);
    expect(sameOverrides(undefined, {})).toBe(false);
    expect(sameOverrides(null, null)).toBe(true);
  });

  test("leaves of different types that print alike differ", () => {
    expect(sameOverrides({ digits: 1 }, { digits: "1" })).toBe(false);
    expect(sameOverrides({ digits: 0 }, { digits: "" })).toBe(false);
  });
});

describe("sameWording", () => {
  test("two formatters under one key are the same, whatever function states each", () => {
    expect(
      sameWording(
        { summary: { stop: (elapsed: string): string => `${elapsed} stop` } },
        { summary: { stop: (elapsed: string): string => `a pause of ${elapsed}` } },
      ),
    ).toBe(true);
  });

  test("a formatter is not the same as a word, nor as a key left out", () => {
    const stop = (elapsed: string): string => `${elapsed} stop`;

    expect(sameWording({ stop }, { stop: "Stop" })).toBe(false);
    expect(sameWording({ stop: "Stop" }, { stop })).toBe(false);
    expect(sameWording({ stop }, {})).toBe(false);
    expect(sameWording({}, { stop })).toBe(false);
  });

  test("a word that differs beside a formatter makes two trees differ", () => {
    expect(
      sameWording(
        { stop: (elapsed: string): string => `${elapsed} stop`, title: "Halt" },
        { stop: (elapsed: string): string => `${elapsed} stop`, title: "Pause" },
      ),
    ).toBe(false);
  });

  test("two trees of words are read as sameOverrides reads them", () => {
    const pairs: readonly (readonly [unknown, unknown])[] = [
      [{ controls: { zoomIn: "Closer" } }, { controls: { zoomIn: "Closer" } }],
      [{ controls: { zoomIn: "Closer" } }, { controls: { zoomIn: "Nearer" } }],
      [{ zoomIn: undefined }, {}],
      [{ compass: ["N", "E"] }, { compass: ["N", "E"] }],
      [{ compass: ["N", "E"] }, { compass: ["E", "N"] }],
      [undefined, undefined],
      [undefined, {}],
      [null, {}],
      [{ digits: 1 }, { digits: "1" }],
    ];

    for (const [left, right] of pairs) {
      expect(sameWording(left, right)).toBe(sameOverrides(left, right));
    }
  });
});

describe("useStableBundle", () => {
  interface Words {
    readonly zoomIn?: string | undefined;
  }

  interface Resolved {
    readonly language: MapLanguage;
    readonly zoomIn: string;
  }

  /** Resolves a bundle as a provider does: a new object for every call. */
  const resolveWords = (language: MapLanguage, overrides: Words | undefined): Resolved => ({
    language,
    zoomIn: overrides?.zoomIn ?? (language === "fr" ? "Zoom avant" : "Zoom in"),
  });

  interface Inputs {
    readonly language: MapLanguage;
    readonly overrides: Words | undefined;
  }

  const mountBundle = (initialProps: Inputs) => {
    const resolve = vi.fn(resolveWords);
    const view = renderHook(
      ({ language, overrides }: Inputs) => useStableBundle(language, overrides, resolve),
      { initialProps },
    );

    return { ...view, resolve };
  };

  test("resolves the bundle it is asked for on the first render", () => {
    const { resolve, result } = mountBundle({ language: "en", overrides: { zoomIn: "Closer" } });

    expect(result.current).toEqual({ language: "en", zoomIn: "Closer" });
    expect(resolve).toHaveBeenCalledExactlyOnceWith("en", { zoomIn: "Closer" });
  });

  test("keeps one object across renders whose overrides say the same thing, and resolves once", () => {
    // The overrides a host writes in its JSX are a new object at every render. A bundle rebuilt
    // for each would rebuild the provider's value and render every element under it.
    const { rerender, resolve, result } = mountBundle({
      language: "en",
      overrides: { zoomIn: "Closer" },
    });
    const first = result.current;

    rerender({ language: "en", overrides: { zoomIn: "Closer" } });
    rerender({ language: "en", overrides: { zoomIn: "Closer" } });

    expect(result.current).toBe(first);
    expect(resolve).toHaveBeenCalledTimes(1);
  });

  test("keeps one object while no overrides are given", () => {
    const { rerender, resolve, result } = mountBundle({ language: "en", overrides: undefined });
    const first = result.current;

    rerender({ language: "en", overrides: undefined });

    expect(result.current).toBe(first);
    expect(resolve).toHaveBeenCalledTimes(1);
  });

  test("resolves again when the language changes under equal overrides", () => {
    // The language selects the base the overrides are folded onto. A cache keyed on the
    // overrides alone would serve the previous language's words after a switch.
    const { rerender, resolve, result } = mountBundle({ language: "en", overrides: {} });
    expect(result.current.zoomIn).toBe("Zoom in");

    rerender({ language: "fr", overrides: {} });

    expect(result.current).toEqual({ language: "fr", zoomIn: "Zoom avant" });
    expect(resolve).toHaveBeenCalledTimes(2);
    expect(resolve).toHaveBeenLastCalledWith("fr", {});
  });

  test("resolves again through a new resolver, and holds the bundle while one resolver stands", () => {
    // A provider closes its resolver over the translations a host handed over and holds it while
    // they stand, so a new resolver is a new set of words under the same language and overrides.
    const english = vi.fn(resolveWords);
    const french = vi.fn((_language: MapLanguage, overrides: Words | undefined) =>
      resolveWords("fr", overrides),
    );
    const { rerender, result } = renderHook(
      ({ resolve }: { resolve: typeof english }) => useStableBundle("fr", undefined, resolve),
      { initialProps: { resolve: english } },
    );
    const first = result.current;

    rerender({ resolve: english });
    expect(result.current).toBe(first);

    rerender({ resolve: french });
    expect(result.current).not.toBe(first);
    expect(result.current.zoomIn).toBe("Zoom avant");
    expect(french).toHaveBeenCalledTimes(1);
  });

  test("resolves again when the overrides say something else", () => {
    const { rerender, resolve, result } = mountBundle({
      language: "en",
      overrides: { zoomIn: "Closer" },
    });
    const first = result.current;

    rerender({ language: "en", overrides: { zoomIn: "Nearer" } });

    expect(result.current).not.toBe(first);
    expect(result.current.zoomIn).toBe("Nearer");
    expect(resolve).toHaveBeenCalledTimes(2);
  });

  test("resolves again when overrides arrive, and when they leave", () => {
    const { rerender, resolve, result } = mountBundle({ language: "en", overrides: undefined });

    rerender({ language: "en", overrides: { zoomIn: "Closer" } });
    expect(result.current.zoomIn).toBe("Closer");

    rerender({ language: "en", overrides: undefined });
    expect(result.current.zoomIn).toBe("Zoom in");
    expect(resolve).toHaveBeenCalledTimes(3);
  });

  test("holds one bundle, the last it resolved, so a language switched back is resolved again", () => {
    const { rerender, resolve, result } = mountBundle({ language: "en", overrides: {} });
    const english = result.current;

    rerender({ language: "fr", overrides: {} });
    rerender({ language: "en", overrides: {} });

    expect(result.current).toEqual(english);
    expect(result.current).not.toBe(english);
    expect(resolve).toHaveBeenCalledTimes(3);
  });

  test("keeps the object once more after a change, for as long as the new inputs stand", () => {
    const { rerender, resolve, result } = mountBundle({ language: "en", overrides: {} });

    rerender({ language: "fr", overrides: { zoomIn: "Plus près" } });
    const french = result.current;
    rerender({ language: "fr", overrides: { zoomIn: "Plus près" } });

    expect(result.current).toBe(french);
    expect(resolve).toHaveBeenCalledTimes(2);
  });

  describe("an override that states a formatter", () => {
    interface Phrases {
      readonly stop?: ((elapsed: string) => string) | undefined;
      readonly title?: string | undefined;
    }

    interface Phrased {
      readonly stop: (elapsed: string) => string;
      readonly title: string;
    }

    /** Folds the way a provider does: what the override states, over the base's own. */
    const resolvePhrases = (_language: MapLanguage, overrides: Phrases | undefined): Phrased => ({
      stop: overrides?.stop ?? ((elapsed) => `${elapsed} stop`),
      title: overrides?.title ?? "Stop",
    });

    interface PhraseInputs {
      readonly language: MapLanguage;
      readonly overrides: Phrases | undefined;
    }

    /** Both bundles a provider holds: the one that follows a formatter, and the settled one. */
    const mountPhrases = (overrides: Phrases | undefined, language: MapLanguage = "en") => {
      const resolve = vi.fn(resolvePhrases);
      const view = renderHook(
        (next: PhraseInputs) => {
          const following = useStableBundle(next.language, next.overrides, resolve);
          const settled = useSettledBundle(next.language, next.overrides, following, resolve);

          return { following, settled };
        },
        { initialProps: { language, overrides } },
      );

      return { ...view, resolve };
    };

    const declaredHalt = (elapsed: string): string => `${elapsed} halt`;

    test("the bundle follows a formatter written inline: each render that restates it resolves again", () => {
      // A formatter has no content to compare. Two functions may word two things, so the bundle
      // that holds the latest one is the one whose formatter a reader may call.
      const { rerender, resolve, result } = mountPhrases({ stop: (elapsed) => `${elapsed} halt` });
      const first = result.current.following;

      rerender({ language: "en", overrides: { stop: (elapsed) => `a pause of ${elapsed}` } });

      expect(result.current.following).not.toBe(first);
      expect(result.current.following.stop("10m")).toBe("a pause of 10m");
      expect(resolve).toHaveBeenCalledTimes(2);
    });

    test("the bundle is one object while the formatter is one function", () => {
      const { rerender, resolve, result } = mountPhrases({ stop: declaredHalt });
      const first = result.current.following;

      rerender({ language: "en", overrides: { stop: declaredHalt } });

      expect(result.current.following).toBe(first);
      expect(resolve).toHaveBeenCalledTimes(1);
    });

    test("the settled bundle is one object across renders that restate a formatter inline", () => {
      const { rerender, result } = mountPhrases({
        stop: (elapsed) => `${elapsed} halt`,
        title: "Halt",
      });
      const first = result.current.settled;

      rerender({
        language: "en",
        overrides: { stop: (elapsed) => `${elapsed} halt`, title: "Halt" },
      });
      rerender({
        language: "en",
        overrides: { stop: (elapsed) => `a pause of ${elapsed}`, title: "Halt" },
      });

      expect(result.current.settled).toBe(first);
      expect(result.current.settled.title).toBe("Halt");
    });

    test("the settled bundle is the bundle itself while no formatter is restated", () => {
      const { rerender, result } = mountPhrases({ stop: declaredHalt, title: "Halt" });
      expect(result.current.settled).toBe(result.current.following);

      rerender({ language: "en", overrides: { stop: declaredHalt, title: "Halt" } });

      expect(result.current.settled).toBe(result.current.following);
    });

    test("the settled bundle follows a word that changes beside the formatter", () => {
      const { rerender, result } = mountPhrases({
        stop: (elapsed) => `${elapsed} halt`,
        title: "Halt",
      });
      const first = result.current.settled;

      rerender({
        language: "en",
        overrides: { stop: (elapsed) => `${elapsed} halt`, title: "Pause" },
      });

      expect(result.current.settled).not.toBe(first);
      expect(result.current.settled.title).toBe("Pause");
      expect(result.current.settled).toBe(result.current.following);
    });

    test("the settled bundle follows a formatter that arrives, and one that leaves", () => {
      const { rerender, result } = mountPhrases({ title: "Halt" });
      const worded = result.current.settled;

      rerender({
        language: "en",
        overrides: { stop: (elapsed) => `${elapsed} halt`, title: "Halt" },
      });
      const formatted = result.current.settled;
      rerender({ language: "en", overrides: { title: "Halt" } });

      expect(formatted).not.toBe(worded);
      expect(formatted.stop("10m")).toBe("10m halt");
      expect(result.current.settled).not.toBe(formatted);
      expect(result.current.settled.stop("10m")).toBe("10m stop");
    });

    test("the settled bundle follows the language under a formatter restated inline", () => {
      // The language selects the base. Held across a switch, the settled bundle would serve the
      // previous language's words to every element that words no formatter.
      const { rerender, result } = mountPhrases({ stop: (elapsed) => `${elapsed} halt` });
      const english = result.current.settled;

      rerender({ language: "fr", overrides: { stop: (elapsed) => `${elapsed} halt` } });

      expect(result.current.settled).not.toBe(english);
      expect(result.current.settled).toBe(result.current.following);
    });
  });
});
