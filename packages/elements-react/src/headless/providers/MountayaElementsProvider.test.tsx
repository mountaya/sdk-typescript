// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { memo, type ReactElement, type ReactNode, useState } from "react";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";

import {
  type IconProvider,
  lucideIconProvider,
  lucideUiIconProvider,
  type MountayaMap,
} from "@mountaya/elements";
import type { ItinerarySource } from "@mountaya/elements/data";
import { MountayaElementsError } from "@mountaya/elements/errors";
import { type ElementsStrings, elementsStrings } from "@mountaya/elements/i18n";
import { frElementsStrings } from "@mountaya/elements/i18n/fr";
import { type Clock, manualClock } from "@mountaya/elements/seams";

import {
  MountayaElementsProvider,
  useMountayaClient,
  useMountayaClock,
  useMountayaControlIcons,
  useMountayaLanguage,
  useMountayaMap,
  useMountayaMarkerIcons,
  useMountayaPaint,
  useMountayaStrings,
  useMountayaTokens,
  useMountayaUiIcons,
} from "./MountayaElementsProvider.js";

/** The French a page imported, held at module scope as a host holds it. */
const french = { fr: frElementsStrings };

/**
 * What the provider hands down, and how often it hands down something new.
 *
 * The identity of the context value is the whole performance story of this package. A control
 * stack is most of a map's chrome and it re-renders on every camera event already; a provider
 * that also handed it a fresh value on every parent render would multiply that by everything
 * else the application does. Nothing about a stuttering pan fails a test, so the memo's
 * behaviour is pinned here rather than inferred from the dependency array.
 */

afterEach(cleanup);

/** A map stand-in. Nothing here calls it: what is asserted is which value arrives. */
const fakeMap = () => ({ getCamera: () => ({}) }) as unknown as MountayaMap;

/**
 * A distinct provider per seam, so a test can say WHICH table arrived rather than only that one
 * did. Full literals over the published interface, which is what makes a stand-in here safe: a
 * member added to `IconProvider` stops this compiling rather than leaving a fixture that quietly
 * describes an older shape.
 */
const namedIcons = (name: string): IconProvider => ({
  has: () => false,
  markup: () => undefined,
  name,
  names: () => [],
  paint: "stroke",
  strokeWidth: 1.5,
  viewBox: 24,
});

const hostIcons = namedIcons("host-controls");
const hostUiIcons = namedIcons("host-ui");
const hostMarkers = namedIcons("host-markers");

// Never called: the seam under test is whether the client REACHES the subtree, not what it
// answers. A rejection rather than a resolved fixture, so a read that did happen fails loudly.
const fakeClient = (): ItinerarySource => ({
  studio: {
    itineraries: { getItinerary: () => Promise.reject(new Error("no read expected")) },
  },
});

interface Seen {
  readonly icons: IconProvider;
  readonly map: MountayaMap | null;
  readonly strings: ElementsStrings;
}

/**
 * A consumer that records what it read, memoized so a render of it means the CONTEXT moved.
 *
 * `memo` is the whole instrument. It takes no props, so React skips it on a parent re-render
 * and reaches it only when a context it reads has published a new value, which makes the
 * length of `seen` a direct count of how often the provider republished.
 */
const probe = () => {
  const seen: Seen[] = [];

  const Probe = memo(() => {
    seen.push({
      icons: useMountayaControlIcons(),
      map: useMountayaMap(),
      strings: useMountayaStrings(),
    });

    return null;
  });
  Probe.displayName = "Probe";

  return { Probe, seen };
};

interface StageProps {
  /** Builds the provider tree, per render, around the consumer it is handed. */
  readonly build: (probe: ReactNode, pass: number) => ReactElement;
  readonly children: ReactNode;
}

/**
 * A tree that rebuilds its provider element on every render, which is what an application does.
 *
 * The provider has to be constructed INSIDE the component that re-renders, and that is the
 * subtlety this harness exists to hold. Building it once and passing it down as `children`
 * from a stateful parent hands React the same element object twice; React bails out of the
 * whole subtree and the provider is never re-run, so a harness shaped that way reports every
 * implementation as stable, including one with no memo at all.
 */
const Stage = ({ build, children }: StageProps) => {
  const [pass, setPass] = useState(0);

  return (
    <>
      <button onClick={() => setPass((count) => count + 1)} type="button">
        bump
      </button>
      {build(children, pass)}
    </>
  );
};

const bump = () => fireEvent.click(screen.getByRole("button", { name: "bump" }));

describe("the context hooks outside a provider", () => {
  test("report no map, the bundled glyphs and English", () => {
    // A default rather than a throw. `<ItineraryProfile>` is a whole surface with no map and
    // no provider around it in a dashboard card, and demanding ceremony there would be
    // demanding it for the case the package's own name is about.
    const { Probe, seen } = probe();
    render(<Probe />);

    expect(seen[0]?.map).toBeNull();
    expect(seen[0]?.icons).toBe(lucideUiIconProvider);
    expect(seen[0]?.strings).toBe(elementsStrings.en);
  });
});

describe("the provider narrows what it is given", () => {
  test("an omitted map arrives as null, not as undefined", () => {
    // Every element compares `map === null`, and `undefined` is falsy, so letting it through
    // would leave the disabled guards working while the identity checks silently went false,
    // which reads as correct right up until it does not.
    const { Probe, seen } = probe();
    render(
      <MountayaElementsProvider>
        <Probe />
      </MountayaElementsProvider>,
    );

    expect(seen[0]?.map).toBeNull();
  });

  test("a map is handed down as itself", () => {
    const map = fakeMap();
    const { Probe, seen } = probe();
    render(
      <MountayaElementsProvider map={map}>
        <Probe />
      </MountayaElementsProvider>,
    );

    expect(seen[0]?.map).toBe(map);
  });
});

/**
 * Everything a nested provider could lose, read in one place.
 *
 * Separate from `probe` above, which is the re-render instrument and is deliberately narrow:
 * this one is about WHAT arrives rather than how often, and it has to read every seam because
 * the failure being guarded is a field going quietly back to a default.
 */
const Inherited = () => {
  const language = useMountayaLanguage();

  return (
    <>
      <span data-testid="icons">
        {useMountayaControlIcons() === lucideUiIconProvider ? "lucide" : "host"}
      </span>
      <span data-testid="ui">
        {useMountayaUiIcons() === lucideUiIconProvider ? "lucide" : "host"}
      </span>
      <span data-testid="marker">
        {useMountayaMarkerIcons() === lucideIconProvider ? "lucide" : "host"}
      </span>
      <span data-testid="language">{language}</span>
      <span data-testid="strings">{useMountayaStrings().controls.zoomIn}</span>
      <span data-testid="map">{useMountayaMap() === null ? "none" : "map"}</span>
      <span data-testid="client">{useMountayaClient() === null ? "none" : "client"}</span>
    </>
  );
};

const at = (id: string): string => screen.getByTestId(id).textContent ?? "";

describe("a nested provider inherits what it does not state", () => {
  // The case this exists for is the one nesting is FOR: the map is built by the surface that
  // draws it, so a studio publishes it by mounting a second provider under the host's. A
  // provider that replaced instead would put Lucide back over a licensee's own glyph sets with
  // nothing failing: every glyph draws, and the marks are simply someone else's.
  const host = (children: ReactNode) => (
    <MountayaElementsProvider
      client={fakeClient()}
      controlIcons={hostIcons}
      language="fr"
      markerIcons={hostMarkers}
      strings={{ controls: { zoomIn: "Closer" } }}
      translations={french}
      uiIcons={hostUiIcons}
    >
      {children}
    </MountayaElementsProvider>
  );

  test("a provider stating only a map keeps every other seam", () => {
    render(
      host(
        <MountayaElementsProvider map={fakeMap()}>
          <Inherited />
        </MountayaElementsProvider>,
      ),
    );

    expect(at("map")).toBe("map");
    expect(at("icons")).toBe("host");
    expect(at("ui")).toBe("host");
    expect(at("marker")).toBe("host");
    expect(at("client")).toBe("client");
    expect(at("language")).toBe("fr");
    expect(at("strings")).toBe("Closer");
  });

  test("a stated field wins over the enclosing one", () => {
    render(
      host(
        <MountayaElementsProvider controlIcons={lucideUiIconProvider} map={fakeMap()}>
          <Inherited />
        </MountayaElementsProvider>,
      ),
    );

    expect(at("icons")).toBe("lucide");
    // `uiIcons` falls back to a STATED `controlIcons` before it reaches the enclosing provider,
    // which is the documented convenience for a consumer with one family, and the reason it
    // cannot simply read the outer value.
    expect(at("ui")).toBe("lucide");
    expect(at("marker")).toBe("host");
  });

  test("a provider stating no map keeps the enclosing one's", () => {
    // The other half of the same rule, and the one a deeper surface depends on: once the
    // studio has published its map by nesting a provider, a panel nesting a third to state a
    // language alone must still be able to drive it.
    const map = fakeMap();
    render(
      <MountayaElementsProvider map={map} translations={french}>
        <MountayaElementsProvider language="fr">
          <Inherited />
        </MountayaElementsProvider>
      </MountayaElementsProvider>,
    );

    expect(at("map")).toBe("map");
    expect(at("language")).toBe("fr");
  });

  test("an explicit null map is a statement, not an omission", () => {
    // A subtree under a provider that HAS a map has to be able to say it has none: the
    // difference an `undefined`-coalescing provider cannot express.
    render(
      <MountayaElementsProvider map={fakeMap()}>
        <MountayaElementsProvider map={null}>
          <Inherited />
        </MountayaElementsProvider>
      </MountayaElementsProvider>,
    );

    expect(at("map")).toBe("none");
  });

  test("stating a language re-resolves both bundles from that language's base", () => {
    // A bundle carries the language it was resolved for, so inheriting one across a language
    // change would serve French words under an English name. The overrides go with it: one
    // written for French is French.
    render(
      host(
        <MountayaElementsProvider language="en">
          <Inherited />
        </MountayaElementsProvider>,
      ),
    );

    expect(at("language")).toBe("en");
    expect(at("strings")).toBe(elementsStrings.en.controls.zoomIn);
  });

  test("outside any provider the bundled defaults are still what arrives", () => {
    render(<Inherited />);

    expect(at("icons")).toBe("lucide");
    expect(at("ui")).toBe("lucide");
    expect(at("marker")).toBe("lucide");
    expect(at("language")).toBe("en");
    expect(at("map")).toBe("none");
    expect(at("client")).toBe("none");
  });
});

describe("an override in one shape or the other", () => {
  test("resolves a per-language override for its language alone", () => {
    const seen: ElementsStrings[] = [];
    const Reader = () => {
      seen.push(useMountayaStrings());

      return null;
    };
    const overrides = { fr: { profile: { title: "Profil du parcours" } } };

    render(
      <MountayaElementsProvider language="fr" strings={overrides} translations={french}>
        <Reader />
      </MountayaElementsProvider>,
    );
    render(
      <MountayaElementsProvider language="en" strings={overrides}>
        <Reader />
      </MountayaElementsProvider>,
    );

    expect(seen[0]?.profile.title).toBe("Profil du parcours");
    expect(seen[1]?.profile.title).toBe(elementsStrings.en.profile.title);
  });

  test("refuses an override that names a language and a section together, while it renders", () => {
    // One key decides the shape, so the sections of such an object would be folded in no
    // language.
    //
    // The published type refuses the mix, so the object reaches the prop the way a JavaScript
    // caller's would: through a variable typed as the per-language shape alone.
    const mixed: { fr: { profile: { title: string } } } = Object.assign(
      { fr: { profile: { title: "Profil" } } },
      { controls: { zoomIn: "Closer" } },
    );

    expect(() =>
      render(
        <MountayaElementsProvider strings={mixed}>
          <span />
        </MountayaElementsProvider>,
      ),
    ).toThrow(MountayaElementsError);
  });
});

describe("the value survives a parent render", () => {
  test("an equal-content strings literal keeps the same resolved object", () => {
    // The case the README documents: `strings` written as an object literal in the JSX. That
    // literal is a new object every render, so an identity-keyed memo misses every time and
    // republishes the context, re-rendering the whole control stack, mid-pan, for copy that
    // did not change.
    const { Probe, seen } = probe();
    render(
      <Stage
        build={(node) => (
          <MountayaElementsProvider strings={{ controls: { zoomIn: "Agrandir" } }}>
            {node}
          </MountayaElementsProvider>
        )}
      >
        <Probe />
      </Stage>,
    );

    expect(seen).toHaveLength(1);
    expect(seen[0]?.strings.controls.zoomIn).toBe("Agrandir");

    bump();

    // No second entry at all: the memo held, so the memoized consumer was never reached.
    expect(seen).toHaveLength(1);
  });

  test("a strings change publishes a new resolved object", () => {
    // The other half, and the one that keeps the test above from passing by never updating.
    const { Probe, seen } = probe();
    render(
      <Stage
        build={(node, pass) => (
          <MountayaElementsProvider strings={{ controls: { zoomIn: `Agrandir ${pass}` } }}>
            {node}
          </MountayaElementsProvider>
        )}
      >
        <Probe />
      </Stage>,
    );

    bump();

    expect(seen).toHaveLength(2);
    expect(seen[0]?.strings).not.toBe(seen[1]?.strings);
    expect(seen[1]?.strings.controls.zoomIn).toBe("Agrandir 1");
    // And the rest of the copy is still the merge's, not the override's one key.
    expect(seen[1]?.strings.controls.zoomOut).toBe(elementsStrings.en.controls.zoomOut);
  });

  test("no strings at all is stable too", () => {
    const { Probe, seen } = probe();
    render(
      <Stage
        build={(node) => <MountayaElementsProvider map={null}>{node}</MountayaElementsProvider>}
      >
        <Probe />
      </Stage>,
    );

    bump();

    expect(seen).toHaveLength(1);
    expect(seen[0]?.strings).toBe(elementsStrings.en);
  });

  test("a language with no overrides is stable too", () => {
    const { Probe, seen } = probe();
    render(
      <Stage
        build={(node) => (
          <MountayaElementsProvider language="fr" map={null} translations={french}>
            {node}
          </MountayaElementsProvider>
        )}
      >
        <Probe />
      </Stage>,
    );

    bump();

    expect(seen).toHaveLength(1);
    expect(seen[0]?.strings).toBe(frElementsStrings);
  });

  test("a language the page did not hand over reads in English", () => {
    // The resolver says so once per page in development; this suite does not hold which test
    // asks first, so the warning is declared and not counted.
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { Probe, seen } = probe();
    render(
      <MountayaElementsProvider language="fr" map={null}>
        <Probe />
      </MountayaElementsProvider>,
    );

    expect(seen[0]?.strings.controls.zoomIn).toBe(elementsStrings.en.controls.zoomIn);
    // Said once per page, so a case may find it said already; whatever was said names the entry.
    expect(
      warn.mock.calls.filter(
        ([message]) => !String(message).includes("@mountaya/elements/i18n/fr"),
      ),
    ).toEqual([]);
    warn.mockRestore();
  });

  test("translations handed over later resolve again, with the overrides unchanged", () => {
    // The cache is keyed on what resolves the bundle as well as on the language and the
    // overrides: French imported after the first render is read at the next one.
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { Probe, seen } = probe();
    const { rerender } = render(
      <MountayaElementsProvider language="fr" map={null} strings={{ layers: {} }}>
        <Probe />
      </MountayaElementsProvider>,
    );

    rerender(
      <MountayaElementsProvider
        language="fr"
        map={null}
        strings={{ layers: {} }}
        translations={french}
      >
        <Probe />
      </MountayaElementsProvider>,
    );

    expect(seen).toHaveLength(2);
    expect(seen[0]?.strings.controls.zoomIn).toBe(elementsStrings.en.controls.zoomIn);
    expect(seen[1]?.strings.controls.zoomIn).toBe(frElementsStrings.controls.zoomIn);
    // Said once per page, so a case may find it said already; whatever was said names the entry.
    expect(
      warn.mock.calls.filter(
        ([message]) => !String(message).includes("@mountaya/elements/i18n/fr"),
      ),
    ).toEqual([]);
    warn.mockRestore();
  });

  test("a nested provider reads the translations of the provider above it", () => {
    const { Probe, seen } = probe();
    render(
      <MountayaElementsProvider language="en" map={null} translations={french}>
        <MountayaElementsProvider language="fr">
          <Probe />
        </MountayaElementsProvider>
      </MountayaElementsProvider>,
    );

    expect(seen[0]?.strings).toBe(frElementsStrings);
  });

  test("a language change republishes, even when the overrides are unchanged", () => {
    // The failure a cache keyed on the overrides alone would produce: the two renders pass an
    // equal literal, so the memo hits, and the panel keeps reading in the previous language
    // after the switch. Nothing throws: the copy is simply the wrong copy.
    const { Probe, seen } = probe();
    let language: "en" | "fr" = "en";

    const { rerender } = render(
      <MountayaElementsProvider
        language={language}
        map={null}
        strings={{ layers: {} }}
        translations={french}
      >
        <Probe />
      </MountayaElementsProvider>,
    );

    language = "fr";
    rerender(
      <MountayaElementsProvider
        language={language}
        map={null}
        strings={{ layers: {} }}
        translations={french}
      >
        <Probe />
      </MountayaElementsProvider>,
    );

    expect(seen).toHaveLength(2);
    expect(seen[0]?.strings.controls.zoomIn).toBe(elementsStrings.en.controls.zoomIn);
    expect(seen[1]?.strings.controls.zoomIn).toBe(frElementsStrings.controls.zoomIn);
  });

  test("an icon provider restated inline with the same members keeps the value", () => {
    // A provider is a table of functions, compared member by member: a copy written in the JSX
    // holds the same functions, so it states the same glyphs and re-renders nothing.
    const { Probe, seen } = probe();
    render(
      <Stage
        build={(node) => (
          <MountayaElementsProvider controlIcons={{ ...lucideUiIconProvider }}>
            {node}
          </MountayaElementsProvider>
        )}
      >
        <Probe />
      </Stage>,
    );

    bump();

    expect(seen).toHaveLength(1);
  });

  test("two instances of one icon class with the same own members republish", () => {
    // A class keeps its methods on the prototype and its table in a private field, so two
    // instances can state the same own members and still draw different glyphs. Such a set is
    // compared by identity, and the switch reaches the elements.
    class TableIcons implements IconProvider {
      readonly name = "table";
      readonly paint = "stroke";
      readonly strokeWidth = 2;
      readonly viewBox = 24;
      readonly #table: Readonly<Record<string, string>>;

      constructor(table: Readonly<Record<string, string>>) {
        this.#table = table;
      }

      has(glyph: string): boolean {
        return Object.hasOwn(this.#table, glyph);
      }

      markup(glyph: string): string | undefined {
        return this.#table[glyph];
      }

      names(): readonly string[] {
        return Object.keys(this.#table);
      }
    }

    const sets = [new TableIcons({ zoomIn: "<path d='M0 0'/>" }), new TableIcons({ zoomIn: "" })];
    const { Probe, seen } = probe();
    render(
      <Stage
        build={(node, pass) => (
          <MountayaElementsProvider controlIcons={sets[pass]}>{node}</MountayaElementsProvider>
        )}
      >
        <Probe />
      </Stage>,
    );

    bump();

    expect(seen).toHaveLength(2);
    expect(seen[1]?.icons).toBe(sets[1]);
  });

  test("an icon provider with another member republishes", () => {
    const { Probe, seen } = probe();
    render(
      <Stage
        build={(node, pass) => (
          <MountayaElementsProvider controlIcons={{ ...lucideUiIconProvider, name: `set-${pass}` }}>
            {node}
          </MountayaElementsProvider>
        )}
      >
        <Probe />
      </Stage>,
    );

    bump();

    expect(seen).toHaveLength(2);
    expect(seen[1]?.icons.name).toBe("set-1");
  });

  test("tokens and paint written inline keep the value while they state the same thing", () => {
    // The README writes both inline, and each is then a new object at every render of the
    // host. Held by content, a memoized reader renders once however often the host does.
    const { Probe, seen } = probe();
    render(
      <Stage
        build={(node) => (
          <MountayaElementsProvider
            paint={{ itinerary: { casingColor: "#ffffff" } }}
            tokens={{ "--mtya-accent": "#e9501e" }}
          >
            {node}
          </MountayaElementsProvider>
        )}
      >
        <Probe />
      </Stage>,
    );

    for (let pass = 0; pass < 5; pass += 1) {
      bump();
    }

    expect(seen).toHaveLength(1);
  });

  test("a token or a paint value that changes publishes a new value", () => {
    const tokensSeen: Array<Record<string, string>> = [];
    const paintSeen: Array<ReturnType<typeof useMountayaPaint>> = [];
    const Reader = memo(() => {
      tokensSeen.push(useMountayaTokens());
      paintSeen.push(useMountayaPaint());

      return null;
    });
    render(
      <Stage
        build={(node, pass) => (
          <MountayaElementsProvider
            paint={{ itinerary: { casingColor: pass < 2 ? "#ffffff" : "#000000" } }}
            tokens={{ "--mtya-accent": pass < 1 ? "#e9501e" : "#1c7ed6" }}
          >
            {node}
          </MountayaElementsProvider>
        )}
      >
        <Reader />
      </Stage>,
    );

    bump();
    bump();

    expect(tokensSeen.map((tokens) => tokens["--mtya-accent"])).toEqual([
      "#e9501e",
      "#1c7ed6",
      "#1c7ed6",
    ]);
    expect(paintSeen.map((paint) => paint?.itinerary?.casingColor)).toEqual([
      "#ffffff",
      "#ffffff",
      "#000000",
    ]);
  });

  test("a stable icon provider does not", () => {
    const { Probe, seen } = probe();
    render(
      <Stage
        build={(node) => (
          <MountayaElementsProvider controlIcons={lucideUiIconProvider}>
            {node}
          </MountayaElementsProvider>
        )}
      >
        <Probe />
      </Stage>,
    );

    bump();

    expect(seen).toHaveLength(1);
    expect(seen[0]?.icons).toBe(lucideUiIconProvider);
  });
});

describe("the clock the elements read", () => {
  /** Renders `tree` and answers the clock a reader under it was handed. */
  const clockUnder = (tree: (reader: ReactNode) => ReactElement): Clock | undefined => {
    let read: Clock | undefined;
    const Reader = () => {
      read = useMountayaClock();

      return null;
    };
    render(tree(<Reader />));

    return read;
  };

  test("is the clock a provider states, and the enclosing provider's where it states none", () => {
    const replay = manualClock(Date.UTC(2026, 2, 14, 9));

    expect(
      clockUnder((reader) => (
        <MountayaElementsProvider clock={replay}>{reader}</MountayaElementsProvider>
      )),
    ).toBe(replay);
    expect(
      clockUnder((reader) => (
        <MountayaElementsProvider clock={replay}>
          <MountayaElementsProvider map={fakeMap()}>{reader}</MountayaElementsProvider>
        </MountayaElementsProvider>
      )),
    ).toBe(replay);
  });

  test("is the platform's outside any provider, and under one that states none", () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 2, 14, 9) });
    try {
      const outside = clockUnder((reader) => <>{reader}</>);
      const under = clockUnder((reader) => (
        <MountayaElementsProvider language="en">{reader}</MountayaElementsProvider>
      ));

      expect(outside?.now()).toBe(Date.UTC(2026, 2, 14, 9));
      expect(under).toBe(outside);
    } finally {
      vi.useRealTimers();
    }
  });
});
