// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { afterEach, describe, expect, test } from "vite-plus/test";

import type { ElementsStrings, ElementsStringsOverrides } from "@mountaya/elements/i18n";
import { frElementsStrings } from "@mountaya/elements/i18n/fr";
import type { MapLanguage } from "@mountaya/elements/style";

import {
  MountayaElementsProvider,
  useMountayaMap,
  useMountayaStrings,
} from "../headless/providers/MountayaElementsProvider.js";
import {
  ElementStringsScope,
  type ScopedElementStrings,
  useMountayaScopedStrings,
} from "./useMountayaScopedStrings.js";

/** The French a page imported, held at module scope as a host holds it. */
const french = { fr: frElementsStrings };

afterEach(cleanup);

/** What a probe saw: the bundle of each render, and how often it mounted. */
interface Sightings {
  readonly bundles: Pick<ElementsStrings, "controls" | "tooltips">[];
  mounts: number;
  readonly provided: ElementsStrings[];
}

const noSightings = (): Sightings => ({ bundles: [], mounts: 0, provided: [] });

interface ZoomWordsProps {
  readonly seen: Sightings;
  readonly strings?: ScopedElementStrings<"controls" | "tooltips"> | undefined;
}

/**
 * An element that reads the zoom control's two sections, as `<ZoomControl>` does, and shows two
 * of the words it resolved.
 */
const ZoomWords = ({ seen, strings }: ZoomWordsProps) => {
  const provided = useMountayaStrings();
  const resolved = useMountayaScopedStrings(["controls", "tooltips"], strings);
  const mounted = useRef(false);
  seen.bundles.push(resolved);
  seen.provided.push(provided);

  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      seen.mounts += 1;
    }
  }, [seen]);

  return (
    <>
      <span data-testid="zoom-in">{resolved.controls.zoomIn}</span>
      <span data-testid="zoom-out">{resolved.controls.zoomOut}</span>
    </>
  );
};

interface UnderProviderProps {
  readonly children: ReactNode;
  readonly language?: MapLanguage | undefined;
  readonly strings?: ElementsStringsOverrides | undefined;
}

const UnderProvider = ({ children, language = "en", strings }: UnderProviderProps) => (
  <MountayaElementsProvider language={language} map={null} strings={strings} translations={french}>
    {children}
  </MountayaElementsProvider>
);

const zoomIn = (): string | null => screen.getByTestId("zoom-in").textContent;
const zoomOut = (): string | null => screen.getByTestId("zoom-out").textContent;

describe("useMountayaScopedStrings", () => {
  test("answers the provider's own bundle, the object itself, when the element overrides nothing", () => {
    const seen = noSightings();
    const view = render(
      <UnderProvider>
        <ZoomWords seen={seen} />
      </UnderProvider>,
    );
    view.rerender(
      <UnderProvider>
        <ZoomWords seen={seen} />
      </UnderProvider>,
    );

    expect(zoomIn()).toBe("Zoom in");
    expect(seen.bundles).toHaveLength(2);
    expect(seen.bundles[0]).toBe(seen.provided[0]);
    expect(seen.bundles[1]).toBe(seen.bundles[0]);
  });

  test("folds the element's override onto the provider's words and leaves the rest of the section alone", () => {
    const seen = noSightings();
    render(
      <UnderProvider>
        <ZoomWords seen={seen} strings={{ controls: { zoomIn: "Closer" } }} />
      </UnderProvider>,
    );

    expect(zoomIn()).toBe("Closer");
    expect(zoomOut()).toBe("Zoom out");
    // The provider's bundle is read, never written.
    expect(seen.provided[0]?.controls.zoomIn).toBe("Zoom in");
  });

  test("folds onto what the application already overrode at the provider", () => {
    const seen = noSightings();
    render(
      <UnderProvider strings={{ controls: { zoomOut: "Pull back" } }}>
        <ZoomWords seen={seen} strings={{ controls: { zoomIn: "Closer" } }} />
      </UnderProvider>,
    );

    expect(zoomIn()).toBe("Closer");
    expect(zoomOut()).toBe("Pull back");
  });

  test("keeps one bundle across renders whose override says the same thing", () => {
    // The override is an object literal in the host's JSX, new at every render.
    const seen = noSightings();
    const view = render(
      <UnderProvider>
        <ZoomWords seen={seen} strings={{ controls: { zoomIn: "Closer" } }} />
      </UnderProvider>,
    );
    view.rerender(
      <UnderProvider>
        <ZoomWords seen={seen} strings={{ controls: { zoomIn: "Closer" } }} />
      </UnderProvider>,
    );

    expect(seen.bundles).toHaveLength(2);
    expect(seen.bundles[1]).toBe(seen.bundles[0]);
  });

  describe("an override that states a formatter", () => {
    /** What a probe saw: how often it rendered, and the bundle each render was handed. */
    interface FormatterSightings {
      readonly provided: ElementsStrings[];
      renders: number;
    }

    const noFormatterSightings = (): FormatterSightings => ({ provided: [], renders: 0 });

    interface StopWordsProps {
      readonly seen?: FormatterSightings | undefined;
      readonly strings?: ScopedElementStrings<"waypointCard"> | undefined;
    }

    /** An element that words a formatter: it states a stop through the waypoint card's section. */
    const StopWords = ({ seen, strings }: StopWordsProps) => {
      const { waypointCard } = useMountayaScopedStrings(["waypointCard"], strings);
      if (seen !== undefined) {
        seen.renders += 1;
      }

      return (
        <>
          <span data-testid="stop">{waypointCard.summary.stop("10m")}</span>
          <span data-testid="empty">{waypointCard.empty}</span>
        </>
      );
    };

    /** An element that words no formatter: it reads the map and one word of the controls. */
    const ControlWords = ({ seen }: { readonly seen: FormatterSightings }) => {
      const map = useMountayaMap();
      const { controls } = useMountayaScopedStrings(["controls"]);
      seen.renders += 1;

      return <span data-testid="control">{map === null ? controls.zoomIn : controls.zoomOut}</span>;
    };

    /** A reader of the whole bundle, as an application's own component is. */
    const WholeBundle = ({ seen }: { readonly seen: FormatterSightings }) => {
      seen.provided.push(useMountayaStrings());
      seen.renders += 1;

      return null;
    };

    /** A formatter declared once, outside any render. */
    const declaredStop = (elapsed: string): string => `${elapsed} halt`;

    interface RestatingHostProps {
      readonly children: ReactNode;
      /** States the formatter declared once, where the host otherwise writes one in its JSX. */
      readonly declared?: boolean | undefined;
      /** Where the host states its formatter: on the provider, or on a scope under it. */
      readonly on: "provider" | "scope";
    }

    /**
     * A host that renders again at each press and writes a formatter in its JSX at each, which
     * words the number of presses. Its `children` are its caller's elements, so no render of the
     * host reaches them: what does is what the provider and the scope hand down.
     */
    const RestatingHost = ({ children, declared = false, on }: RestatingHostProps) => {
      const [presses, setPresses] = useState(0);
      const strings = {
        waypointCard: {
          summary: {
            stop: declared ? declaredStop : (elapsed: string) => `${elapsed}, press ${presses}`,
          },
        },
      };

      return (
        <>
          <button onClick={() => setPresses((count) => count + 1)} type="button">
            Render the host
          </button>
          {on === "provider" ? (
            <UnderProvider strings={strings}>{children}</UnderProvider>
          ) : (
            <UnderProvider>
              <ElementStringsScope sections={["controls", "waypointCard"]} strings={strings}>
                {children}
              </ElementStringsScope>
            </UnderProvider>
          )}
        </>
      );
    };

    const renderTheHost = () => {
      fireEvent.click(screen.getByRole("button", { name: "Render the host" }));
    };

    const stop = (): string | null => screen.getByTestId("stop").textContent;

    test.each(["provider", "scope"] as const)(
      "an element that words none renders for no render that restates one on the %s",
      (on) => {
        // A formatter in the JSX is a new function at every render of its host, with no content
        // to compare. An element that words none is handed one bundle across them all.
        const seen = noFormatterSightings();
        render(
          <RestatingHost on={on}>
            <ControlWords seen={seen} />
          </RestatingHost>,
        );

        renderTheHost();
        renderTheHost();

        expect(seen.renders).toBe(1);
        expect(screen.getByTestId("control").textContent).toBe("Zoom in");
      },
    );

    test.each(["provider", "scope"] as const)(
      "an element that words one follows the formatter the latest render states on the %s",
      (on) => {
        render(
          <RestatingHost on={on}>
            <StopWords />
          </RestatingHost>,
        );
        expect(stop()).toBe("10m, press 0");

        renderTheHost();
        renderTheHost();

        expect(stop()).toBe("10m, press 2");
      },
    );

    test("an element that words one renders for no render of a host that states it once", () => {
      // A formatter declared once is one function at every render, so the bundle that holds it
      // is one bundle.
      const seen = noFormatterSightings();
      render(
        <RestatingHost declared on="provider">
          <StopWords seen={seen} />
        </RestatingHost>,
      );

      renderTheHost();
      renderTheHost();

      expect(seen.renders).toBe(1);
      expect(stop()).toBe("10m halt");
    });

    test("useMountayaStrings answers one bundle while no formatter is restated, and the next when one is", () => {
      const seen = noFormatterSightings();
      render(
        <RestatingHost on="provider">
          <WholeBundle seen={seen} />
        </RestatingHost>,
      );

      renderTheHost();

      // The bundle holds the formatter, so a reader of the whole of it follows the latest one.
      expect(seen.renders).toBe(2);
      expect(seen.provided[1]).not.toBe(seen.provided[0]);
      expect(seen.provided[1]?.waypointCard.summary.stop("10m")).toBe("10m, press 1");
      // The words beside the formatter are the same words.
      expect(seen.provided[1]?.controls).toEqual(seen.provided[0]?.controls);
    });

    test("a formatter written inline on the element words what the latest render states", () => {
      const worded = (suffix: string) => (
        <UnderProvider>
          <StopWords
            strings={{ waypointCard: { summary: { stop: (elapsed) => `${elapsed} ${suffix}` } } }}
          />
        </UnderProvider>
      );
      const view = render(worded("halt"));
      expect(stop()).toBe("10m halt");

      view.rerender(worded("pause"));

      expect(stop()).toBe("10m pause");
    });

    test("a scope's own words reach an element that words a formatter, beside the provider's latest one", () => {
      render(
        <RestatingHost on="provider">
          <ElementStringsScope
            sections={["waypointCard"]}
            strings={{ waypointCard: { empty: "Nothing recorded" } }}
          >
            <StopWords />
          </ElementStringsScope>
        </RestatingHost>,
      );

      renderTheHost();

      expect(stop()).toBe("10m, press 1");
      expect(screen.getByTestId("empty").textContent).toBe("Nothing recorded");
    });

    test("a provider nested under one that restates a formatter hands the latest one down", () => {
      // A nested provider that states no words inherits the enclosing one's, of both kinds: the
      // bundle that follows for what words a formatter, and the settled one for what words none.
      const seen = noFormatterSightings();
      render(
        <RestatingHost on="provider">
          <MountayaElementsProvider map={null}>
            <StopWords />
            <ControlWords seen={seen} />
          </MountayaElementsProvider>
        </RestatingHost>,
      );

      renderTheHost();

      expect(stop()).toBe("10m, press 1");
      expect(seen.renders).toBe(1);
    });

    test("a formatter a scope states reaches no section the scope does not carry", () => {
      const widened: object = {
        waypointCard: { summary: { stop: (elapsed: string) => `${elapsed} halt` } },
      };
      render(
        <UnderProvider>
          <ElementStringsScope sections={["controls"]} strings={widened}>
            <StopWords />
          </ElementStringsScope>
        </UnderProvider>,
      );

      expect(stop()).toBe("10m stop");
    });
  });

  test("folds again when the override says something else", () => {
    const seen = noSightings();
    const view = render(
      <UnderProvider>
        <ZoomWords seen={seen} strings={{ controls: { zoomIn: "Closer" } }} />
      </UnderProvider>,
    );
    view.rerender(
      <UnderProvider>
        <ZoomWords seen={seen} strings={{ controls: { zoomIn: "Nearer" } }} />
      </UnderProvider>,
    );

    expect(zoomIn()).toBe("Nearer");
    expect(seen.bundles[1]).not.toBe(seen.bundles[0]);
  });

  test("drops its fold when the provider's language changes, so the rest follows the new language", () => {
    // The fold is onto the provider's bundle. Kept across the switch, an element holding an
    // override would go on showing the previous language's words for every key it did not name.
    const seen = noSightings();
    const view = render(
      <UnderProvider language="en">
        <ZoomWords seen={seen} strings={{ controls: { zoomIn: "Closer" } }} />
      </UnderProvider>,
    );
    expect(zoomOut()).toBe("Zoom out");

    view.rerender(
      <UnderProvider language="fr">
        <ZoomWords seen={seen} strings={{ controls: { zoomIn: "Closer" } }} />
      </UnderProvider>,
    );

    expect(zoomIn()).toBe("Closer");
    expect(zoomOut()).toBe("Zoom arrière");
  });

  test("drops at run time a section the element does not read, which a widened prop can still name", () => {
    // The type refuses it. A JavaScript caller, or one who widened the prop through a helper,
    // can still hand it over, and folded it would travel on to whatever reads that section.
    const widened: object = { controls: { zoomIn: "Closer" }, profile: { navigator: "Overview" } };
    const seen = noSightings();
    render(
      <UnderProvider>
        <ZoomWords seen={seen} strings={widened} />
      </UnderProvider>,
    );

    expect(zoomIn()).toBe("Closer");
    const [resolved] = seen.bundles;
    const [provided] = seen.provided;
    expect(resolved).toHaveProperty("profile", provided?.profile);
    expect(resolved).toHaveProperty("profile.navigator", "Itinerary overview");
  });

  test("answers the bundle it was given when an override names only sections the element does not read", () => {
    const stray: object = { profile: { navigator: "Overview" } };
    const seen = noSightings();
    render(
      <UnderProvider>
        <ZoomWords seen={seen} strings={stray} />
      </UnderProvider>,
    );

    expect(seen.bundles[0]).toBe(seen.provided[0]);
  });

  test("reads an empty override as nothing to fold", () => {
    const seen = noSightings();
    render(
      <UnderProvider>
        <ZoomWords seen={seen} strings={{}} />
      </UnderProvider>,
    );

    expect(seen.bundles[0]).toBe(seen.provided[0]);
  });
});

describe("ElementStringsScope", () => {
  test("carries a composite's override to the elements it mounts", () => {
    const seen = noSightings();
    render(
      <UnderProvider>
        <ElementStringsScope
          sections={["controls", "tooltips"]}
          strings={{ controls: { zoomIn: "Closer" } }}
        >
          <ZoomWords seen={seen} />
        </ElementStringsScope>
      </UnderProvider>,
    );

    expect(zoomIn()).toBe("Closer");
    expect(zoomOut()).toBe("Zoom out");
  });

  test("hands down the provider's bundle untouched when it is given nothing to fold", () => {
    const seen = noSightings();
    render(
      <UnderProvider strings={{ controls: { zoomOut: "Pull back" } }}>
        <ElementStringsScope sections={["controls"]}>
          <ZoomWords seen={seen} />
        </ElementStringsScope>
      </UnderProvider>,
    );

    expect(zoomOut()).toBe("Pull back");
    expect(seen.bundles[0]).toBe(seen.provided[0]);
  });

  test("folds a nested scope onto the enclosing one, and the element's own override onto both", () => {
    const seen = noSightings();
    render(
      <UnderProvider>
        <ElementStringsScope
          sections={["controls"]}
          strings={{ controls: { zoomIn: "Closer", zoomOut: "Further" } }}
        >
          <ElementStringsScope sections={["controls"]} strings={{ controls: { zoomOut: "Away" } }}>
            <ZoomWords seen={seen} strings={{ controls: { compass: "North up" } }} />
          </ElementStringsScope>
        </ElementStringsScope>
      </UnderProvider>,
    );

    // The outer scope's word survives the inner one, which named another key.
    expect(zoomIn()).toBe("Closer");
    expect(zoomOut()).toBe("Away");
    expect(seen.bundles[0]?.controls.compass).toBe("North up");
  });

  test("hands an enclosing scope's fold through a scope that is given nothing", () => {
    const seen = noSightings();
    render(
      <UnderProvider>
        <ElementStringsScope sections={["controls"]} strings={{ controls: { zoomIn: "Closer" } }}>
          <ElementStringsScope sections={["controls"]}>
            <ZoomWords seen={seen} />
          </ElementStringsScope>
        </ElementStringsScope>
      </UnderProvider>,
    );

    expect(zoomIn()).toBe("Closer");
  });

  test("carries only the sections it states, whatever the override holds", () => {
    const widened: object = {
      controls: { zoomIn: "Closer" },
      tooltips: { zoom: { in: "Nearer" } },
    };
    const seen = noSightings();
    render(
      <UnderProvider>
        <ElementStringsScope sections={["tooltips"]} strings={widened}>
          <ZoomWords seen={seen} />
        </ElementStringsScope>
      </UnderProvider>,
    );

    expect(zoomIn()).toBe("Zoom in");
  });

  test("keeps the subtree mounted when its override appears, and when it leaves", () => {
    // A composite whose `strings` arrives after it mounted: its children keep their state.
    const seen = noSightings();
    const view = render(
      <UnderProvider>
        <ElementStringsScope sections={["controls"]}>
          <ZoomWords seen={seen} />
        </ElementStringsScope>
      </UnderProvider>,
    );
    const node = screen.getByTestId("zoom-in");

    view.rerender(
      <UnderProvider>
        <ElementStringsScope sections={["controls"]} strings={{ controls: { zoomIn: "Closer" } }}>
          <ZoomWords seen={seen} />
        </ElementStringsScope>
      </UnderProvider>,
    );

    expect(zoomIn()).toBe("Closer");
    expect(screen.getByTestId("zoom-in")).toBe(node);

    view.rerender(
      <UnderProvider>
        <ElementStringsScope sections={["controls"]}>
          <ZoomWords seen={seen} />
        </ElementStringsScope>
      </UnderProvider>,
    );

    expect(zoomIn()).toBe("Zoom in");
    expect(screen.getByTestId("zoom-in")).toBe(node);
    expect(seen.mounts).toBe(1);
  });

  test("hands down one bundle across renders whose override says the same thing", () => {
    const seen = noSightings();
    const scoped = () => (
      <UnderProvider>
        <ElementStringsScope sections={["controls"]} strings={{ controls: { zoomIn: "Closer" } }}>
          <ZoomWords seen={seen} />
        </ElementStringsScope>
      </UnderProvider>
    );
    const view = render(scoped());
    view.rerender(scoped());

    expect(seen.bundles).toHaveLength(2);
    expect(seen.bundles[1]).toBe(seen.bundles[0]);
  });
});
