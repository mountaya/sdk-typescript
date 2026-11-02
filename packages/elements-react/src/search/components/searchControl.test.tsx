// @vitest-environment happy-dom

import { act, cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type {
  MarkerOptions,
  MountayaMap,
  SearchInput,
  SearchResult,
  SearchRow,
} from "@mountaya/elements";
import { frElementsStrings } from "@mountaya/elements/i18n/fr";
import { defaultUnits, formatDistance } from "@mountaya/elements/profile";
import type { SearchLabelResolver } from "@mountaya/elements/search";

import { MountayaElementsProvider } from "../../headless/providers/MountayaElementsProvider.js";
import {
  SEARCH_RESULT_MARKER_ID,
  SearchControl,
  type SearchControlProps,
} from "./SearchControl.js";

/** The French a page imported, held at module scope as a host holds it. */
const french = { fr: frElementsStrings };

/** Requires `true`, so a probe that stopped holding fails to compile. */
const held = <T extends true>(_probe: T): void => {};

/** Whether two types are assignable to one another, each way. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

/**
 * The zoom `@mountaya/elements/camera` is made to publish here, a value no module declares, so a
 * control that states a point zoom of its own lands somewhere else.
 */
const { PLANTED_POINT_ZOOM } = vi.hoisted(() => ({ PLANTED_POINT_ZOOM: 9.25 }));

vi.mock("@mountaya/elements/camera", async (original) => ({
  ...(await original<typeof import("@mountaya/elements/camera")>()),
  POINT_ZOOM: PLANTED_POINT_ZOOM,
}));

/**
 * The search box, its list, and the two seams an application reaches it through.
 *
 * The rules held here are the ones a screenshot cannot show. The list is a combobox in full: a
 * `listbox` the input owns through `aria-activedescendant`, which is what lets the keyboard cursor
 * move through options that never take focus. A press on a result has to land before the blur that
 * same press causes. And every default the control has (the transport, the camera move, the pin)
 * steps aside the moment the application says it owns it.
 */

/** The typing pause a query is trailed by, mirroring the hook's own. */
const DEBOUNCE_MS = 150;

/** What a query for a line on screen leaves out: the status line that says it again, unseen. */
const VISIBLE_ONLY = "script, style, [role=status]";

const CENTRE: [number, number] = [6.86, 45.83];

/** An answer with every section absent. */
const nothing = (query: string): SearchResult => ({
  errors: [],
  language: "EN",
  query,
  targets: {
    collections: false,
    itineraries: false,
    places: false,
    pois: false,
    ways: false,
    zones: false,
  },
});

/**
 * One answer carrying an itinerary with an extent, a zone with a point and nothing else, and a
 * collection with neither.
 *
 * One object for every branch, because a request enables one target and the mapping reads only that
 * target's section, so the same answer stands in for every call without any of them seeing
 * another's rows.
 */
const answer = (query: string): SearchResult => ({
  ...nothing(query),
  collections: {
    collections: [
      {
        count: { itineraries: 4, zones: 0 },
        description: null,
        id: "collection-1",
        isPrivate: false,
        matchedField: "NAME",
        name: "Chamonix classics",
        organizationId: "org",
        score: 1,
      },
    ],
    count: 1,
  },
  itineraries: {
    count: 1,
    itineraries: [
      {
        ascent: 900,
        bounds: [6.8, 45.8, 6.9, 45.9],
        distance: 12_000,
        id: "itinerary-1",
        isPrivate: false,
        matchedField: "NAME",
        name: "Aiguillette des Posettes",
        organizationId: "org",
        score: 1,
        start: [6.82, 45.82],
      },
    ],
  },
  zones: {
    count: 1,
    zones: [
      {
        description: "Cornice above the col",
        id: "zone-1",
        isPrivate: true,
        level: "DANGER",
        matchedField: "DESCRIPTION",
        mode: "POLYGON",
        name: "Col des Montets",
        organizationId: "org",
        point: [6.88, 45.88],
        score: 1,
      },
    ],
  },
});

/**
 * A map stand-in exposing only what the control touches.
 *
 * Typed through the real interface so a rename on the façade breaks this rather than silently
 * leaving the tests asserting against a method that no longer exists.
 */
const fakeMap = (reply: (query: string) => SearchResult = answer) => {
  const camera: string[] = [];
  const markers: MarkerOptions[] = [];
  const removed: string[] = [];
  const searched: SearchInput[] = [];

  const map = {
    addMarker: (options: MarkerOptions) => markers.push(options),
    fitBounds: (bounds: number[]) => camera.push(`fitBounds:${bounds.join(",")}`),
    flyTo: (options: { center: [number, number]; zoom?: number }) =>
      camera.push(`flyTo:${options.center.join(",")}@${options.zoom}`),
    getCamera: () => ({ bearing: 0, center: CENTRE, pitch: 0, zoom: 12 }),
    on: () => () => undefined,
    removeMarker: (id: string) => removed.push(id),
    search: async (input: SearchInput) => {
      searched.push(input);

      return reply(input.query);
    },
  };

  return { camera, map: map as unknown as MountayaMap, markers, removed, searched };
};

const withMap = (map: MountayaMap | null, children: ReactNode) => (
  <MountayaElementsProvider map={map}>{children}</MountayaElementsProvider>
);

const box = () => screen.getByRole("combobox");

/** Advances the clock inside act, so the round the typing started lands before the assertion. */
const advance = async (ms: number) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

/** Focuses the box, types a query, and waits out the pause in front of the round. */
const search = async (query: string) => {
  fireEvent.focus(box());
  fireEvent.change(box(), { target: { value: query } });
  await advance(DEBOUNCE_MS);
};

const options = () => screen.queryAllByRole("option");

const titles = () =>
  options().map((option) => option.querySelector(".mtya-search-title")?.textContent);

beforeEach(() => {
  vi.useFakeTimers();
});

// Explicit, because auto-cleanup only runs when vitest globals are enabled and they are not
// here. Without it every render stacks in the same document and getByRole finds two.
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("what a reader of assistive technology hears", () => {
  test("the box has a name of its own, which stays once text is typed", async () => {
    const { map } = fakeMap();
    render(withMap(map, <SearchControl />));

    expect(screen.getByRole("combobox", { name: "Search" })).toBeDefined();
  });

  test("a settled round that finds nothing is said in a status line", async () => {
    const { map } = fakeMap(nothing);
    render(withMap(map, <SearchControl targets={["itineraries"]} />));
    const status = screen.getByRole("status");
    expect(status.textContent).toBe("");

    await search("nowhere");

    expect(status.textContent).toBe("Nothing found");
  });

  test("a settled round that lands rows says how many in the same status line", async () => {
    const { map } = fakeMap();
    render(withMap(map, <SearchControl targets={["itineraries", "collections"]} />));

    await search("chamonix");

    const shown = screen.getAllByRole("option").length;
    expect(shown).toBeGreaterThan(0);
    expect(screen.getByRole("status").textContent).toBe(
      shown === 1 ? "1 result" : `${shown} results`,
    );
  });

  test("a failed branch is said in the same status line", async () => {
    render(
      withMap(
        null,
        <SearchControl
          onSearch={() => Promise.reject(new Error("the gateway said no"))}
          targets={["itineraries"]}
        />,
      ),
    );

    await search("chamonix");

    expect(screen.getByRole("status").textContent).toBe("The search could not be completed.");
  });

  test("an itinerary row names its count and its climb, where a glyph alone stands for them", async () => {
    const { map } = fakeMap();
    render(withMap(map, <SearchControl targets={["itineraries", "collections"]} />));

    await search("chamonix");

    expect(screen.getByRole("img", { name: "Ascent" })).toBeDefined();
    expect(screen.getByRole("img", { name: "Itineraries" })).toBeDefined();
  });
});

describe("the combobox pattern, in full", () => {
  test("the box says whether its list is open, and what list it is", async () => {
    const { map } = fakeMap();
    render(withMap(map, <SearchControl />));

    expect(box().getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("listbox")).toBeNull();

    await search("chamonix");

    expect(box().getAttribute("aria-expanded")).toBe("true");
    expect(box().getAttribute("aria-autocomplete")).toBe("list");
    // The list the box owns is named rather than inferred from the DOM, which is the only
    // thing that lets the options live outside the input's own subtree.
    expect(box().getAttribute("aria-controls")).toBe(screen.getByRole("listbox").id);
  });

  test("each result is an option, and the one under the cursor says so", async () => {
    const { map } = fakeMap();
    render(withMap(map, <SearchControl targets={["itineraries", "zones"]} />));

    await search("chamonix");

    expect(titles()).toEqual(["Aiguillette des Posettes", "Col des Montets"]);
    expect(options().map((option) => option.getAttribute("aria-selected"))).toEqual([
      "false",
      "false",
    ]);

    fireEvent.keyDown(box(), { key: "ArrowDown" });

    // The cursor is named on the INPUT rather than handed to the option, which is what keeps focus
    // in the box: an option that took focus would put a second keyboard cursor beside the caret and
    // take Tab into a list the arrows already move through.
    expect(box().getAttribute("aria-activedescendant")).toBe(options()[0]?.id);
    expect(options().map((option) => option.getAttribute("aria-selected"))).toEqual([
      "true",
      "false",
    ]);
  });

  test("nothing is named as active until the user arrows in", async () => {
    const { map } = fakeMap();
    render(withMap(map, <SearchControl targets={["itineraries"]} />));

    await search("chamonix");

    expect(box().getAttribute("aria-activedescendant")).toBeNull();
  });

  test("a press on a result beats the blur that same press causes", async () => {
    // Without the prevented mousedown the list is gone by the time the click arrives, and the
    // result is never picked: a row that visibly highlights and then does nothing.
    const { map } = fakeMap();
    render(withMap(map, <SearchControl targets={["itineraries"]} />));

    await search("chamonix");

    const row = options()[0];
    expect(row).toBeDefined();

    const press = createEvent.mouseDown(row as Element);
    fireEvent(row as Element, press);

    expect(press.defaultPrevented).toBe(true);
  });

  test("focus moving to the control's own chrome keeps the list open", async () => {
    // The blur is scoped to the whole control rather than to the input, so a press on a filter
    // chip or a retry button does not close the list a beat before the press could land.
    const { map } = fakeMap();
    render(withMap(map, <SearchControl targets={["itineraries"]} />));

    await search("chamonix");
    const chip = screen.getByRole("button", { name: "Zones" });
    fireEvent.focusOut(box(), { relatedTarget: chip });

    expect(screen.getByRole("listbox")).toBeTruthy();
  });

  test("focus leaving the control entirely closes the list", async () => {
    const { map } = fakeMap();
    render(withMap(map, <SearchControl targets={["itineraries"]} />));

    await search("chamonix");
    fireEvent.focusOut(box(), { relatedTarget: document.body });

    expect(screen.queryByRole("listbox")).toBeNull();
  });

  test("Escape closes the list and leaves the query where it was", async () => {
    // Closing and clearing are different intentions, and the box keeps what was typed so a
    // dismissed list can be reopened rather than retyped.
    const { map } = fakeMap();
    render(withMap(map, <SearchControl targets={["itineraries"]} />));

    await search("chamonix");
    fireEvent.keyDown(box(), { key: "Escape" });

    expect(screen.queryByRole("listbox")).toBeNull();
    expect((box() as HTMLInputElement).value).toBe("chamonix");
  });
});

describe("a keyboard step through a long list", () => {
  test("scrolls the list's own scroller to the row, and never the page", async () => {
    // `scrollIntoView` scrolls every scrolling ancestor, so a search box on a map inside a long
    // page would move the page under a reader arrowing through results.
    const intoView = vi.spyOn(Element.prototype, "scrollIntoView");
    const { map } = fakeMap();
    render(withMap(map, <SearchControl targets={["itineraries", "zones"]} />));
    await search("chamonix");

    // happy-dom lays nothing out, so the scroller states its box and what it holds.
    const scroller = screen.getByRole("listbox").parentElement as HTMLElement;
    scroller.style.overflowY = "auto";
    scroller.getBoundingClientRect = () => new DOMRect(0, 0, 0, 100);
    Object.defineProperties(scroller, {
      clientHeight: { value: 100 },
      scrollHeight: { value: 300 },
    });
    const scrolledBy = vi.fn();
    scroller.scrollBy = scrolledBy;
    const first = options()[0] as HTMLElement;
    first.getBoundingClientRect = () => new DOMRect(0, 120, 0, 40);

    fireEvent.keyDown(box(), { key: "ArrowDown" });

    expect(intoView).not.toHaveBeenCalled();
    expect(scrolledBy).toHaveBeenCalledWith({ behavior: "auto", top: 60 });
  });
});

describe("the keyboard cursor stays on the row it was put on", () => {
  /** An answer carrying one place per name, each with a point. */
  const places = (query: string, names: readonly string[]): SearchResult => ({
    ...nothing(query),
    places: {
      count: names.length,
      places: names.map((name, index) => ({
        category: "POPULATED_PLACE" as const,
        label: "",
        layer: "CITY" as const,
        name,
        osm: { id: `${index}`, key: "place", type: "NODE" as const, value: "city" },
        point: [6.86 + index / 100, 45.92] as [number, number],
      })),
    },
  });

  /** A transport whose itineraries branch answers only when the test says so. */
  const lateItineraries = () => {
    let release: (() => void) | undefined;
    const onSearch = async (input: SearchInput): Promise<SearchResult> => {
      if (input.targets.itineraries === true) {
        await new Promise<void>((resolve) => {
          release = resolve;
        });

        return answer(input.query);
      }

      return places(input.query, ["Chamonix", "Les Houches"]);
    };

    return { land: () => release?.(), onSearch };
  };

  test("a branch that lands above the cursor moves the highlight with its row", async () => {
    // Itineraries are drawn above places and may answer after them. Held as a position, the
    // cursor on the second place would then be on the itinerary that took that position, and
    // Enter would move the map to a row the reader never arrowed to.
    const { map } = fakeMap();
    const transport = lateItineraries();
    const onSelect = vi.fn();
    render(
      withMap(
        map,
        <SearchControl
          onSearch={transport.onSearch}
          onSelect={onSelect}
          targets={["itineraries", "places"]}
        />,
      ),
    );

    await search("chamonix");
    expect(titles()).toEqual(["Chamonix", "Les Houches"]);

    fireEvent.keyDown(box(), { key: "ArrowDown" });
    fireEvent.keyDown(box(), { key: "ArrowDown" });
    const highlighted = box().getAttribute("aria-activedescendant");
    expect(highlighted).toBe(options()[1]?.id);

    transport.land();
    await advance(0);

    expect(titles()).toEqual(["Aiguillette des Posettes", "Chamonix", "Les Houches"]);
    expect(box().getAttribute("aria-activedescendant")).toBe(highlighted);
    expect(options().map((option) => option.getAttribute("aria-selected"))).toEqual([
      "false",
      "false",
      "true",
    ]);

    fireEvent.keyDown(box(), { key: "Enter" });

    const picked: SearchRow | undefined = onSelect.mock.calls[0]?.[0];
    expect(picked?.title).toBe("Les Houches");
  });

  test("a filter that drops the cursor's row clears the cursor", async () => {
    const { map } = fakeMap();
    const onSelect = vi.fn();
    render(withMap(map, <SearchControl onSelect={onSelect} targets={["itineraries", "zones"]} />));

    await search("chamonix");
    fireEvent.keyDown(box(), { key: "ArrowDown" });
    fireEvent.click(screen.getByRole("button", { name: "Zones" }));

    expect(box().getAttribute("aria-activedescendant")).toBeNull();

    fireEvent.keyDown(box(), { key: "Enter" });

    expect(onSelect).not.toHaveBeenCalled();
  });

  test("a query typed after a round dropped the cursor's row starts with no row lit", async () => {
    // The wider round ranks the second place out of the list, and the longer query brings it
    // back. The reader arrowed to it two lists ago and has pressed no arrow since, so the list
    // that holds it again has no cursor, and a bare Enter picks nothing.
    const { map } = fakeMap();
    const onSearch = async (input: SearchInput): Promise<SearchResult> =>
      places(
        input.query,
        input.query === "cham" && input.bbox === undefined
          ? ["Chamonix"]
          : ["Chamonix", "Les Houches"],
      );
    const onSelect = vi.fn();
    render(
      withMap(map, <SearchControl onSearch={onSearch} onSelect={onSelect} targets={["places"]} />),
    );

    await search("cham");
    fireEvent.keyDown(box(), { key: "ArrowDown" });
    fireEvent.keyDown(box(), { key: "ArrowDown" });
    expect(box().getAttribute("aria-activedescendant")).toBe(options()[1]?.id);

    fireEvent.click(screen.getByRole("checkbox", { name: "Search this area only" }));
    await advance(DEBOUNCE_MS);
    expect(titles()).toEqual(["Chamonix"]);
    expect(box().getAttribute("aria-activedescendant")).toBeNull();

    fireEvent.change(box(), { target: { value: "chamo" } });
    await advance(DEBOUNCE_MS);

    expect(titles()).toEqual(["Chamonix", "Les Houches"]);
    expect(box().getAttribute("aria-activedescendant")).toBeNull();
    expect(options().map((option) => option.getAttribute("aria-selected"))).toEqual([
      "false",
      "false",
    ]);

    fireEvent.keyDown(box(), { key: "Enter" });

    expect(onSelect).not.toHaveBeenCalled();
  });
});

describe("two search boxes on one page", () => {
  test("each names a list of its own, and each option an id of its own", async () => {
    // An id is the page's, and `aria-controls` and `aria-activedescendant` resolve by id: two
    // boxes sharing one would each point at whichever list came first in the document.
    const { map } = fakeMap();
    render(
      withMap(
        map,
        <>
          <SearchControl query="chamonix" targets={["itineraries"]} />
          <SearchControl query="chamonix" targets={["itineraries"]} />
        </>,
      ),
    );

    const [first, second] = screen.getAllByRole("combobox");
    fireEvent.focus(first as Element);
    fireEvent.focus(second as Element);
    await advance(DEBOUNCE_MS);

    const lists = screen.getAllByRole("listbox");
    expect(lists).toHaveLength(2);
    expect(lists[0]?.id).not.toBe(lists[1]?.id);
    expect(first?.getAttribute("aria-controls")).toBe(lists[0]?.id);
    expect(second?.getAttribute("aria-controls")).toBe(lists[1]?.id);

    const ids = options().map((option) => option.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("a closed box names no list, since none is in the document", () => {
    const { map } = fakeMap();
    render(withMap(map, <SearchControl />));

    expect(screen.queryByRole("listbox")).toBeNull();
    expect(box().getAttribute("aria-controls")).toBeNull();
  });
});

describe("the words and units a row is read in", () => {
  /** An answer carrying one unnamed hut, a distance from the search origin. */
  const hut = (query: string): SearchResult => ({
    ...nothing(query),
    pois: {
      count: 1,
      pois: [
        {
          category: "HUT" as const,
          distanceMeters: 4200,
          name: "",
          osm: { id: "9", key: "tourism", type: "NODE" as const, value: "alpine_hut" },
          point: [6.5, 45.8],
          tags: [],
        },
      ],
    },
  });

  const hutInFrench: SearchLabelResolver = ({ kind, value }) =>
    kind === "poiCategory" && value === "HUT" ? "Refuge" : null;

  const secondaries = () =>
    options().map((option) => option.querySelector(".mtya-search-secondary")?.textContent);

  test("with no wording, a row reads as the wire states it", async () => {
    const { map } = fakeMap(hut);
    render(withMap(map, <SearchControl targets={["pois"]} />));

    await search("refuge");

    expect(titles()).toEqual(["Hut"]);
    expect(secondaries()).toEqual(["4.2 km"]);
  });

  test("a wording's resolver words the category, and the control's units state the figure", async () => {
    // One `units` for every figure in the list: the itinerary rows read it as they always did,
    // and the sentence under a place, a way or a point of interest is asked for in it too.
    const { map } = fakeMap(hut);
    render(
      withMap(
        map,
        <SearchControl
          targets={["pois"]}
          units={{ ...defaultUnits, length: "imperial" }}
          wording={{ resolveLabel: hutInFrench }}
        />,
      ),
    );

    await search("refuge");

    expect(titles()).toEqual(["Refuge"]);
    expect(secondaries()).toEqual(["2.6 mi"]);
  });

  test("units stated on the wording win over the control's for the sentences it words", async () => {
    const { map } = fakeMap(hut);
    render(
      withMap(
        map,
        <SearchControl
          targets={["pois"]}
          units={defaultUnits}
          wording={{ units: { ...defaultUnits, length: "imperial" } }}
        />,
      ),
    );

    await search("refuge");

    expect(secondaries()).toEqual(["2.6 mi"]);
  });

  test("under a provider in another language, a round asks in it and states its figures in its locale", async () => {
    const onSearch = vi.fn(async (input: SearchInput) => hut(input.query));
    const { map } = fakeMap(hut);
    render(
      <MountayaElementsProvider language="fr" map={map} translations={french}>
        <SearchControl onSearch={onSearch} targets={["pois"]} />
      </MountayaElementsProvider>,
    );

    await search("refuge");

    expect(onSearch.mock.calls[0]?.[0]?.language).toBe("FR");
    expect(secondaries()).toEqual([formatDistance(4200, { ...defaultUnits, language: "fr" })]);
  });

  test("a language stated on the control wins over the provider's", async () => {
    const onSearch = vi.fn(async (input: SearchInput) => hut(input.query));
    render(
      <MountayaElementsProvider language="fr" translations={french}>
        <SearchControl language="DE" onSearch={onSearch} targets={["pois"]} />
      </MountayaElementsProvider>,
    );

    await search("refuge");

    expect(onSearch.mock.calls[0]?.[0]?.language).toBe("DE");
  });

  test("a reader who changes units is answered in them", async () => {
    const { map, searched } = fakeMap(hut);
    const view = render(withMap(map, <SearchControl targets={["pois"]} units={defaultUnits} />));

    await search("refuge");
    expect(secondaries()).toEqual(["4.2 km"]);

    view.rerender(
      withMap(
        map,
        <SearchControl targets={["pois"]} units={{ ...defaultUnits, length: "imperial" }} />,
      ),
    );
    await advance(0);

    expect(searched).toHaveLength(2);
    expect(secondaries()).toEqual(["2.6 mi"]);
  });
});

describe("a failure the control reports", () => {
  test("the handler is typed for an Error, as every element's is", () => {
    held<Same<Parameters<NonNullable<SearchControlProps["onError"]>>[0], Error>>(true);
  });

  test("a transport that rejects with no Error is reported as one, with the value as its cause", async () => {
    const { map } = fakeMap();
    const onError = vi.fn<(error: Error) => void>();
    render(
      withMap(
        map,
        <SearchControl
          onError={onError}
          onSearch={() => Promise.reject("the gateway said no")}
          targets={["zones"]}
        />,
      ),
    );

    await search("chamonix");

    expect(onError).toHaveBeenCalledOnce();
    expect(onError.mock.calls[0]?.[0]).toBeInstanceOf(Error);
    expect(onError.mock.calls[0]?.[0]?.cause).toBe("the gateway said no");
  });

  test("an errored section prints the server's sentence for the reader where the failure holds one", async () => {
    const { map } = fakeMap();
    const failure = Object.assign(new Error("search branch zones rejected"), {
      detail: "Zones cannot be searched right now.",
    });
    render(
      withMap(
        map,
        <SearchControl
          onError={() => undefined}
          onSearch={() => Promise.reject(failure)}
          targets={["zones"]}
        />,
      ),
    );

    await search("chamonix");

    const printed = document.querySelector(".mtya-search-error .mtya-search-secondary");
    expect(printed?.textContent).toBe("Zones cannot be searched right now.");
  });
});

describe("picking a result", () => {
  test("an extent is framed, and the pin goes on the point inside it", async () => {
    const { camera, map, markers } = fakeMap();
    render(withMap(map, <SearchControl targets={["itineraries"]} />));

    await search("chamonix");
    fireEvent.click(screen.getByRole("option"));

    expect(camera).toEqual(["fitBounds:6.8,45.8,6.9,45.9"]);
    expect(markers).toEqual([{ id: SEARCH_RESULT_MARKER_ID, lngLat: [6.82, 45.82] }]);
  });

  test("a bare point has no extent to frame, so the camera goes to it", async () => {
    const { camera, map, markers } = fakeMap();
    render(withMap(map, <SearchControl targets={["zones"]} />));

    await search("chamonix");
    fireEvent.click(screen.getByRole("option"));

    // At a zoom close enough to see what was picked: fitting a zero-area extent would drive
    // the camera to its maximum zoom over a single coordinate. The zoom is the one
    // `@mountaya/elements/camera` publishes for every surface that flies to a point, read from
    // there and stated nowhere in this package.
    expect(camera).toEqual([`flyTo:6.88,45.88@${PLANTED_POINT_ZOOM}`]);
    expect(markers.map((marker) => marker.lngLat)).toEqual([[6.88, 45.88]]);
  });

  test("a result with no place of its own moves nothing", async () => {
    // A collection is a bag of itineraries with no extent. Framing one would mean picking an
    // arbitrary member, which is a decision the application makes and this control cannot.
    const { camera, map, markers } = fakeMap();
    render(withMap(map, <SearchControl targets={["collections"]} />));

    await search("chamonix");
    fireEvent.click(screen.getByRole("option"));

    expect(camera).toEqual([]);
    expect(markers).toEqual([]);
  });

  test("the pin takes the application's own styling, and keeps the control's id", async () => {
    const { map, markers } = fakeMap();
    render(withMap(map, <SearchControl resultMarker={{ color: "#ff6f00" }} targets={["zones"]} />));

    await search("chamonix");
    fireEvent.click(screen.getByRole("option"));

    // The id is the control's because the control is what removes it again: an application that
    // could rename it would strand a pin nothing points at.
    expect(markers).toEqual([
      { color: "#ff6f00", id: SEARCH_RESULT_MARKER_ID, lngLat: [6.88, 45.88] },
    ]);
  });

  test("the pin goes when the control does", async () => {
    const { map, removed } = fakeMap();
    const view = render(withMap(map, <SearchControl targets={["zones"]} />));

    await search("chamonix");
    fireEvent.click(screen.getByRole("option"));
    view.unmount();

    expect(removed).toEqual([SEARCH_RESULT_MARKER_ID]);
  });

  test("onSelect suppresses the camera move and the pin entirely", async () => {
    // Both firing would move a map that the application is already moving through its own
    // mutation surface, and leave a second pin behind on top of its own.
    const { camera, map, markers } = fakeMap();
    const onSelect = vi.fn();
    render(withMap(map, <SearchControl onSelect={onSelect} targets={["itineraries"]} />));

    await search("chamonix");
    fireEvent.click(screen.getByRole("option"));

    const picked: SearchRow | undefined = onSelect.mock.calls[0]?.[0];
    expect(picked?.title).toBe("Aiguillette des Posettes");
    expect(camera).toEqual([]);
    expect(markers).toEqual([]);
  });

  test("picking closes the list", async () => {
    const { map } = fakeMap();
    render(withMap(map, <SearchControl onSelect={vi.fn()} targets={["itineraries"]} />));

    await search("chamonix");
    fireEvent.click(screen.getByRole("option"));

    expect(screen.queryByRole("listbox")).toBeNull();
  });
});

describe("a list the reader dismissed, with the box still focused", () => {
  /** Types on in the box as a reader who never left it: a change, and no focus event. */
  const refine = async (query: string) => {
    fireEvent.change(box(), { target: { value: query } });
    await advance(DEBOUNCE_MS);
  };

  test("a query refined after a pick shows its results again", async () => {
    // A press on a row keeps the box focused, so no focus event follows the pick. The reader
    // who types on is asking again, and is answered without leaving the box and coming back.
    const { map } = fakeMap();
    render(withMap(map, <SearchControl onSelect={vi.fn()} targets={["itineraries"]} />));
    await search("chamonix");
    fireEvent.click(screen.getByRole("option"));
    expect(screen.queryByRole("listbox")).toBeNull();

    await refine("chamonix mont");

    expect(screen.getByRole("listbox")).toBeTruthy();
    expect(box().getAttribute("aria-expanded")).toBe("true");
    expect(titles()).toEqual(["Aiguillette des Posettes"]);
  });

  test("a query refined after Escape shows its results again", async () => {
    const { map } = fakeMap();
    render(withMap(map, <SearchControl targets={["itineraries"]} />));
    await search("chamonix");
    fireEvent.keyDown(box(), { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();

    await refine("chamoni");

    expect(screen.getByRole("listbox")).toBeTruthy();
    expect(titles()).toEqual(["Aiguillette des Posettes"]);
  });

  test("a query the application writes after a pick opens nothing", async () => {
    // An application that controls the query may write the picked row's title into the box.
    // That is no reader asking again, so the list stays closed until the reader types.
    const { map } = fakeMap();
    const mounted = (query: string) =>
      withMap(
        map,
        <SearchControl
          onQueryChange={vi.fn()}
          onSelect={vi.fn()}
          query={query}
          targets={["itineraries"]}
        />,
      );
    const view = render(mounted("chamonix"));
    fireEvent.focus(box());
    await advance(DEBOUNCE_MS);
    fireEvent.click(screen.getByRole("option"));

    view.rerender(mounted("Aiguillette des Posettes"));
    await advance(DEBOUNCE_MS);

    expect(screen.queryByRole("listbox")).toBeNull();
  });

  test("focus that leaves and comes back shows the results of a dismissed query", async () => {
    const { map } = fakeMap();
    render(withMap(map, <SearchControl targets={["itineraries"]} />));
    await search("chamonix");
    fireEvent.keyDown(box(), { key: "Escape" });

    fireEvent.focusOut(box(), { relatedTarget: document.body });
    fireEvent.focus(box());
    await advance(DEBOUNCE_MS);

    expect(screen.getByRole("listbox")).toBeTruthy();
  });

  test("ArrowDown after Escape shows the list, with the cursor on no row", async () => {
    // The combobox pattern: the arrow opens the list the box owns. The press that shows it
    // moves no cursor, so nothing is named as active until the reader arrows in.
    const { map } = fakeMap();
    render(withMap(map, <SearchControl onSelect={vi.fn()} targets={["itineraries"]} />));
    await search("chamonix");
    fireEvent.keyDown(box(), { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();

    const shown = createEvent.keyDown(box(), { key: "ArrowDown" });
    fireEvent(box(), shown);

    expect(screen.getByRole("listbox")).toBeTruthy();
    expect(box().getAttribute("aria-expanded")).toBe("true");
    expect(titles()).toEqual(["Aiguillette des Posettes"]);
    expect(box().getAttribute("aria-activedescendant")).toBeNull();
    // The press is the control's: the caret stays where it was in the query.
    expect(shown.defaultPrevented).toBe(true);

    fireEvent.keyDown(box(), { key: "ArrowDown" });

    expect(screen.getByRole("option").getAttribute("aria-selected")).toBe("true");
  });

  test("ArrowDown after a pick shows the list, and ArrowUp shows it as well", async () => {
    const { map } = fakeMap();
    render(withMap(map, <SearchControl onSelect={vi.fn()} targets={["itineraries"]} />));
    await search("chamonix");
    fireEvent.click(screen.getByRole("option"));
    expect(screen.queryByRole("listbox")).toBeNull();

    fireEvent.keyDown(box(), { key: "ArrowDown" });
    expect(screen.getByRole("listbox")).toBeTruthy();

    fireEvent.keyDown(box(), { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();

    fireEvent.keyDown(box(), { key: "ArrowUp" });
    expect(screen.getByRole("listbox")).toBeTruthy();
    expect(box().getAttribute("aria-activedescendant")).toBeNull();
  });

  test("an arrow an input method takes shows no list", async () => {
    // The arrows that walk an input method's candidates are the input method's. 229 is what a
    // browser reports for a key it took where it sets no flag.
    const { map } = fakeMap();
    render(withMap(map, <SearchControl targets={["itineraries"]} />));
    await search("chamonix");
    fireEvent.keyDown(box(), { key: "Escape" });

    fireEvent.keyDown(box(), { isComposing: true, key: "ArrowDown" });
    fireEvent.keyDown(box(), { key: "ArrowDown", keyCode: 229 });

    expect(screen.queryByRole("listbox")).toBeNull();
  });

  test("an arrow over an emptied box shows no list, and is left to the box", async () => {
    const { map } = fakeMap();
    render(withMap(map, <SearchControl targets={["itineraries"]} />));
    await search("chamonix");
    fireEvent.keyDown(box(), { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Clear the search" }));
    await advance(DEBOUNCE_MS);

    const pressed = createEvent.keyDown(box(), { key: "ArrowDown" });
    fireEvent(box(), pressed);

    expect(screen.queryByRole("listbox")).toBeNull();
    expect(pressed.defaultPrevented).toBe(false);
  });

  test("after Escape, Enter picks no row: the list is not shown and the cursor is on none", async () => {
    const { map } = fakeMap();
    const onSelect = vi.fn();
    render(withMap(map, <SearchControl onSelect={onSelect} targets={["itineraries"]} />));
    await search("chamonix");
    fireEvent.keyDown(box(), { key: "ArrowDown" });
    fireEvent.keyDown(box(), { key: "Escape" });

    fireEvent.keyDown(box(), { key: "Enter" });

    expect(onSelect).not.toHaveBeenCalled();
  });

  test("after Escape, the arrow that shows the list picks nothing, so Enter behind it picks no row", async () => {
    const { map } = fakeMap();
    const onSelect = vi.fn();
    render(withMap(map, <SearchControl onSelect={onSelect} targets={["itineraries"]} />));
    await search("chamonix");
    fireEvent.keyDown(box(), { key: "Escape" });

    fireEvent.keyDown(box(), { key: "ArrowDown" });
    fireEvent.keyDown(box(), { key: "Enter" });

    expect(onSelect).not.toHaveBeenCalled();
  });

  test("after a pick, the arrow that shows the list picks nothing, so Enter behind it picks no second row", async () => {
    const { map } = fakeMap();
    const onSelect = vi.fn();
    render(withMap(map, <SearchControl onSelect={onSelect} targets={["itineraries"]} />));
    await search("chamonix");
    fireEvent.click(screen.getByRole("option"));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("listbox")).toBeNull();

    fireEvent.keyDown(box(), { key: "ArrowDown" });
    fireEvent.keyDown(box(), { key: "Enter" });

    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  test("the control's own pick moves no camera on the arrow that shows the list, nor on Enter behind it", async () => {
    const { camera, map } = fakeMap();
    render(withMap(map, <SearchControl targets={["itineraries"]} />));
    await search("chamonix");
    fireEvent.keyDown(box(), { key: "Escape" });
    const moves = camera.length;

    fireEvent.keyDown(box(), { key: "ArrowDown" });
    fireEvent.keyDown(box(), { key: "Enter" });

    expect(camera).toHaveLength(moves);
  });
});

describe("the transport", () => {
  test("routes the map's own search by default, scoped to what is on screen", async () => {
    const { map, searched } = fakeMap();
    render(withMap(map, <SearchControl targets={["itineraries"]} />));

    await search("chamonix");

    expect(searched.map((input) => input.query)).toEqual(["chamonix"]);
    expect(searched[0]?.focus).toEqual([...CENTRE]);
    expect(searched[0]?.bbox).toBeDefined();
  });

  test("onSearch replaces the map's search rather than adding to it", async () => {
    // The seam the assembled studio uses: the round still runs here (the abort discipline, the
    // progressive paint, the rows), and only the request goes somewhere else.
    const { map, searched } = fakeMap();
    const onSearch = vi.fn(async (input: SearchInput) => answer(input.query));
    render(withMap(map, <SearchControl onSearch={onSearch} targets={["itineraries"]} />));

    await search("chamonix");

    expect(onSearch).toHaveBeenCalledOnce();
    expect(searched).toEqual([]);
    expect(titles()).toEqual(["Aiguillette des Posettes"]);
  });

  test("unscoping the search drops the area and keeps the bias", async () => {
    const { map, searched } = fakeMap();
    render(withMap(map, <SearchControl targets={["itineraries"]} />));

    await search("chamonix");
    fireEvent.click(screen.getByRole("checkbox", { name: "Search this area only" }));
    await advance(DEBOUNCE_MS);

    expect(searched).toHaveLength(2);
    expect(searched[1]?.bbox).toBeUndefined();
    expect(searched[1]?.focus).toEqual([...CENTRE]);
  });
});

describe("what the application can own", () => {
  test("a controlled query is asked about rather than written", () => {
    // Controlled on the PROP being supplied, not on its value: a controlled search with an
    // empty query passes "", and reading that as uncontrolled would let the control start
    // writing state the application believes it owns.
    const { map } = fakeMap();
    const onQueryChange = vi.fn();
    render(withMap(map, <SearchControl onQueryChange={onQueryChange} query="" />));

    fireEvent.focus(box());
    fireEvent.change(box(), { target: { value: "chamonix" } });

    expect(onQueryChange).toHaveBeenCalledWith("chamonix");
    expect((box() as HTMLInputElement).value).toBe("");
  });

  test("a controlled query renders the value it was given", async () => {
    const { map } = fakeMap();
    render(
      withMap(map, <SearchControl onQueryChange={vi.fn()} query="chamonix" targets={["zones"]} />),
    );

    fireEvent.focus(box());
    await advance(DEBOUNCE_MS);

    expect((box() as HTMLInputElement).value).toBe("chamonix");
    expect(titles()).toEqual(["Col des Montets"]);
  });

  test("a controlled area scope is asked about rather than written", async () => {
    const { map } = fakeMap();
    const onViewportScopeChange = vi.fn();
    render(
      withMap(
        map,
        <SearchControl
          onViewportScopeChange={onViewportScopeChange}
          targets={["itineraries"]}
          viewportScope
        />,
      ),
    );

    await search("chamonix");
    const scope = screen.getByRole("checkbox", { name: "Search this area only" });
    fireEvent.click(scope);

    expect(onViewportScopeChange).toHaveBeenCalledWith(false);
    expect((scope as HTMLInputElement).checked).toBe(true);
  });

  test("a query handler with no query observes, and the control keeps its own", () => {
    // The VALUE is what makes the query the application's. A handler alone is told of each
    // change and owns nothing, so the box still has to hold what was typed.
    const { map } = fakeMap();
    const onQueryChange = vi.fn();
    render(withMap(map, <SearchControl onQueryChange={onQueryChange} />));

    fireEvent.focus(box());
    fireEvent.change(box(), { target: { value: "cham" } });

    expect(onQueryChange).toHaveBeenCalledExactlyOnceWith("cham");
    expect((box() as HTMLInputElement).value).toBe("cham");
  });

  test("an area-scope handler with no value observes, and the control keeps its own", async () => {
    const { map } = fakeMap();
    const onViewportScopeChange = vi.fn();
    render(
      withMap(
        map,
        <SearchControl onViewportScopeChange={onViewportScopeChange} targets={["itineraries"]} />,
      ),
    );

    await search("chamonix");
    const scope = screen.getByRole("checkbox", { name: "Search this area only" });
    fireEvent.click(scope);

    expect(onViewportScopeChange).toHaveBeenCalledExactlyOnceWith(false);
    expect((scope as HTMLInputElement).checked).toBe(false);
  });

  test("the clear button empties the box", async () => {
    const { map } = fakeMap();
    render(withMap(map, <SearchControl targets={["itineraries"]} />));

    await search("chamonix");
    fireEvent.click(screen.getByRole("button", { name: "Clear the search" }));

    expect((box() as HTMLInputElement).value).toBe("");
  });

  test("the clear button is absent while there is nothing to clear", () => {
    const { map } = fakeMap();
    render(withMap(map, <SearchControl />));

    expect(screen.queryByRole("button", { name: "Clear the search" })).toBeNull();
  });

  test("disabled inerts the box and its clear together", () => {
    // Both, because a live clear over a dead box is a control that reports success and changes
    // nothing the user can then act on.
    const { map } = fakeMap();
    render(withMap(map, <SearchControl disabled query="chamonix" />));

    expect((box() as HTMLInputElement).disabled).toBe(true);
    expect(
      (screen.getByRole("button", { name: "Clear the search" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});

describe("filtering the list", () => {
  test("a filter narrows the list to the branches it names", async () => {
    // Four chips rather than one per branch: places, points of interest and named ways are
    // three services and one idea, and nobody looking for a hut makes that distinction.
    const { map } = fakeMap();
    render(withMap(map, <SearchControl targets={["itineraries", "zones", "collections"]} />));

    await search("chamonix");
    expect(titles()).toEqual(["Aiguillette des Posettes", "Col des Montets", "Chamonix classics"]);

    fireEvent.click(screen.getByRole("button", { name: "Zones" }));

    expect(titles()).toEqual(["Col des Montets"]);
  });

  test("a collection is filed with itineraries, because it is a bag of them", async () => {
    const { map } = fakeMap();
    render(withMap(map, <SearchControl targets={["itineraries", "zones", "collections"]} />));

    await search("chamonix");
    fireEvent.click(screen.getByRole("button", { name: "Itineraries" }));

    expect(titles()).toEqual(["Aiguillette des Posettes", "Chamonix classics"]);
  });

  test("the pressed chip is the one the list is showing", async () => {
    const { map } = fakeMap();
    render(withMap(map, <SearchControl targets={["itineraries"]} />));

    await search("chamonix");

    expect(screen.getByRole("button", { name: "All" }).getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Zones" }));

    expect(screen.getByRole("button", { name: "All" }).getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByRole("button", { name: "Zones" }).getAttribute("aria-pressed")).toBe("true");
  });

  test("the keyboard cursor moves through what the filter left, not through everything", async () => {
    const { map } = fakeMap();
    const onSelect = vi.fn();
    render(
      withMap(
        map,
        <SearchControl onSelect={onSelect} targets={["itineraries", "zones", "collections"]} />,
      ),
    );

    await search("chamonix");
    fireEvent.click(screen.getByRole("button", { name: "Zones" }));
    fireEvent.keyDown(box(), { key: "ArrowDown" });
    fireEvent.keyDown(box(), { key: "Enter" });

    const picked: SearchRow | undefined = onSelect.mock.calls[0]?.[0];
    expect(picked?.title).toBe("Col des Montets");
  });
});

describe("what the list says when it has nothing to show", () => {
  test("a branch that failed says so, and offers the round again", async () => {
    const { map, searched } = fakeMap((query) => ({
      ...nothing(query),
      errors: [{ code: "BAD_GATEWAY", message: "the zones service is down", target: "ZONES" }],
    }));
    render(withMap(map, <SearchControl targets={["zones"]} />));

    await search("chamonix");

    expect(screen.getByText("the zones service is down")).toBeTruthy();
    expect(
      screen.getByText("The search could not be completed.", { ignore: VISIBLE_ONLY }),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await advance(DEBOUNCE_MS);

    expect(searched.length).toBeGreaterThan(1);
  });

  test("a failure is not an empty result, so the empty state stays away", async () => {
    // Otherwise a user reads "nothing found" for a place that is there, and stops looking.
    const { map } = fakeMap((query) => ({
      ...nothing(query),
      errors: [{ code: "BAD_GATEWAY", message: "the zones service is down", target: "ZONES" }],
    }));
    render(withMap(map, <SearchControl targets={["zones"]} />));

    await search("chamonix");

    expect(screen.queryByText("Nothing found")).toBeNull();
  });

  test("a search that found nothing anywhere says so, once", async () => {
    const { map } = fakeMap((query) => nothing(query));
    render(withMap(map, <SearchControl targets={["itineraries", "zones"]} />));

    await search("chamonix");

    expect(screen.getByText("Nothing found", { ignore: VISIBLE_ONLY })).toBeTruthy();
    // And says where it looked: the area scope was dropped on the way here, so the list is
    // answering a wider question than the one that was asked.
    expect(screen.getByText("No results here, so we searched everywhere.")).toBeTruthy();
  });
});

describe("without a map", () => {
  test("the box is inert: it accepts typing and answers nothing", async () => {
    // The default transport, the area scope and the camera move all come from the map, so a
    // search box over no map would be a box that takes a query and can do nothing with it.
    render(withMap(null, <SearchControl />));

    await search("chamonix");

    expect(options()).toEqual([]);
    // And says nothing about finding nothing, because it never looked.
    expect(screen.queryByText("Nothing found")).toBeNull();
  });

  test("the area scope is not offered, because there is no area to scope to", async () => {
    // Scoping narrows the round to the camera's bounding box, so with no camera the round
    // goes out unscoped whatever the box is ticked to. Offered anyway it is a control that
    // reports a choice it cannot make, which is worse than not offering it at all.
    const onSearch = vi.fn(async (input: SearchInput) => answer(input.query));
    render(withMap(null, <SearchControl onSearch={onSearch} targets={["itineraries"]} />));

    await search("chamonix");

    expect(titles()).toEqual(["Aiguillette des Posettes"]);
    expect(screen.queryByRole("checkbox")).toBeNull();

    // Non-vacuously: the same open list over a map does offer it.
    cleanup();
    const { map } = fakeMap();
    render(withMap(map, <SearchControl targets={["itineraries"]} />));

    await search("chamonix");

    expect(screen.getByRole("checkbox")).toBeDefined();
  });

  test("onSearch makes it work, minus the area and the camera", async () => {
    const onSearch = vi.fn(async (input: SearchInput) => answer(input.query));
    render(withMap(null, <SearchControl onSearch={onSearch} targets={["itineraries"]} />));

    await search("chamonix");

    expect(titles()).toEqual(["Aiguillette des Posettes"]);
    expect(onSearch.mock.calls[0]?.[0]?.bbox).toBeUndefined();
    expect(onSearch.mock.calls[0]?.[0]?.focus).toBeUndefined();

    // Picking still works: it simply has no camera to move.
    fireEvent.click(screen.getByRole("option"));

    expect(screen.queryByRole("listbox")).toBeNull();
  });
});
