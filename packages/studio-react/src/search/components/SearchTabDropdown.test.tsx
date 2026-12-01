// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, type Mock, test, vi } from "vite-plus/test";

import type {
  SearchRow,
  SearchSection,
  SearchSnapshot,
  SearchTargetName,
} from "@mountaya/elements/search";
import {
  createUiStore,
  type StudioToolInputs,
  type ToolResult,
  type UiStoreApi,
} from "@mountaya/studio";
import { studioStrings } from "@mountaya/studio/strings";
import { fakeStudioToolContext } from "@mountaya/studio/testing";

import { studioCopy, studioTranslations } from "../../../test/studioLanguages.js";
import type { StudioContextValue } from "../../headless/providers/studio.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { WithStudioHostRegistry } from "../../testing/hostRegistry.js";
import { SearchTab } from "./SearchTab.js";

/**
 * The tab's own state: when its dropdown shows, which category is the active one, where the
 * keyboard cursor stands and what a pick does. The fan-out is the elements' and is replaced by a
 * snapshot a case states; the keyboard hook is the real one, since the cursor is its contract.
 */

/** Refuses anything but `false`, so a probe that stopped being false fails to compile. */
const refuted = <T extends false>(_probe: T): void => {};

/** What the bus answers each verb with. A verb with no entry is accepted. */
const answers = vi.hoisted(() => ({ byName: new Map<string, ToolResult>() }));

const dispatch = vi.hoisted(() =>
  vi.fn(
    async (_context: unknown, name: string, _input?: unknown): Promise<ToolResult> =>
      answers.byName.get(name) ?? { ok: true, summary: "" },
  ),
);
// A double of the two dispatch slots, which is all the tab reads of a bus. It registers no tool
// and parses no input, and one `ok` with no data stands for every verb's answer, so it is
// asserted as the studio's bus where it is handed over.
const bus = { dispatch, dispatchUnsafe: dispatch } as unknown as StudioContextValue["bus"];

// The snapshot the search answers, which a case replaces to stand for a round that settled.
const search = vi.hoisted((): { opens: boolean[]; retry: Mock; snapshot: SearchSnapshot } => ({
  // The `open` each render handed the search: whether its rounds run.
  opens: [],
  retry: vi.fn(),
  snapshot: {
    fallbackActive: false,
    isSearching: false,
    query: "",
    roundsSettled: 0,
    sections: [],
  },
}));

vi.mock("@mountaya/elements-react", async () => ({
  ...(await vi.importActual<typeof import("@mountaya/elements-react")>("@mountaya/elements-react")),
  useSearch: ({ open }: { readonly open: boolean }) => {
    search.opens.push(open);

    return { retry: search.retry, snapshot: search.snapshot };
  },
}));

// The category each render of the rail is handed as the active one, so a case reads what a
// commit drew rather than where the tab settled after it.
const rail = vi.hoisted(() => ({ activeIds: [] as (string | null)[] }));

vi.mock("./CategoryTabs.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./CategoryTabs.js")>();

  return {
    ...actual,
    CategoryTabs: (props: Parameters<typeof actual.CategoryTabs>[0]) => {
      rail.activeIds.push(props.activeId);

      return actual.CategoryTabs(props);
    },
  };
});

/** A place row named `title`, whose pick flies the camera to a point. */
const place = (id: string, title: string): SearchRow => ({
  id,
  payload: { kind: "place", point: [6.86, 45.92] },
  title,
});

/** A section that settled with `rows`. */
const settled = (id: SearchTargetName, rows: SearchRow[]): SearchSection => ({
  id,
  results: rows,
  state: { kind: "settled" },
});

/** A snapshot at rest over `sections`, after one full round. */
const atRest = (sections: SearchSection[]): SearchSnapshot => ({
  fallbackActive: false,
  isSearching: false,
  query: "cham",
  roundsSettled: 1,
  sections,
});

const SIX_PLACES = ["Chamonix", "Chambéry", "Champex", "Chamrousse", "Champagny", "Chamois"].map(
  (title, index) => place(`place-${index}`, title),
);

/** Renders the mounted tab again, which is when it reads the snapshot the search answers. */
let renderAgain: (disabled?: boolean) => void = () => {};

/**
 * mountTab renders the tab over a studio whose search box holds `query`, worded in `language`.
 *
 * @returns The studio's store, for a case that writes the query the way the bus does.
 */
const mountTab = (query: string, language: "en" | "fr" = "en"): UiStoreApi => {
  const store = createUiStore({ searchQuery: query });
  const context = fakeStudioToolContext({ ui: store });
  const tree = (disabled: boolean) => (
    <MantineProvider env="test">
      <StudioProvider data={{ bus, context, store }} i18n={{ language, studioTranslations }}>
        <WithStudioHostRegistry>
          <SearchTab disabled={disabled} />
          <button type="button">Outside the search</button>
        </WithStudioHostRegistry>
      </StudioProvider>
    </MantineProvider>
  );
  const view = render(tree(false));
  renderAgain = (disabled = false) => view.rerender(tree(disabled));

  return store;
};

/** The search box. */
const box = (): HTMLInputElement =>
  screen.getByPlaceholderText<HTMLInputElement>("Search trails, itineraries, places…");

/** Whether the results dropdown is drawn. */
const dropdownShows = (): boolean => document.querySelector(".mtya-search-dropdown") !== null;

/** Replaces the snapshot the search answers and renders the tab over it. */
const settle = (next: SearchSnapshot): void => {
  search.snapshot = next;
  renderAgain();
};

beforeEach(() => {
  answers.byName.clear();
  dispatch.mockClear();
  search.opens = [];
  rail.activeIds = [];
  search.snapshot = {
    fallbackActive: false,
    isSearching: false,
    query: "",
    roundsSettled: 0,
    sections: [],
  };
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matches: false,
      media: query,
      onchange: null,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    })),
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      disconnect() {}
      observe() {}
      unobserve() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("the dropdown opens on focus with a query, and stays shut with none", () => {
  search.snapshot = atRest([settled("places", SIX_PLACES)]);
  mountTab("cham");
  expect(dropdownShows()).toBe(false);

  fireEvent.focus(box());
  expect(dropdownShows()).toBe(true);
  expect(box().getAttribute("aria-expanded")).toBe("true");

  cleanup();
  mountTab("   ");
  fireEvent.focus(box());
  expect(dropdownShows()).toBe(false);
});

test("the first category with rows is the active one, and a settled-empty one hands over", () => {
  search.snapshot = atRest([settled("itineraries", []), settled("places", SIX_PLACES)]);
  mountTab("cham");
  fireEvent.focus(box());

  expect(screen.getByRole("tab", { name: "Places 6" }).getAttribute("aria-selected")).toBe("true");
  expect(screen.getAllByRole("option")).toHaveLength(SIX_PLACES.length);
});

test("focus moving from the box into the dropdown keeps it open, and leaving the search closes it", () => {
  search.snapshot = atRest([settled("places", SIX_PLACES)]);
  mountTab("cham");
  fireEvent.focus(box());

  // The keyboard walks from the box to a category tab: still inside the search.
  const tab = screen.getByRole("tab", { name: "Places 6" });
  fireEvent.blur(box(), { relatedTarget: tab });
  fireEvent.focus(tab);
  expect(dropdownShows()).toBe(true);

  // And from the tab to a control outside it. The root hears a blur from every control inside
  // it, so the dropdown never stays over the map with no key left to close it.
  fireEvent.blur(tab, {
    relatedTarget: screen.getByRole("button", { name: "Outside the search" }),
  });
  expect(dropdownShows()).toBe(false);
});

test("a press inside the dropdown never takes focus from the box, in any engine", () => {
  // Some engines focus no button on a press, so the box would blur to nothing and close the
  // dropdown under the pointer before the click landed. The press keeps its default from moving
  // focus, as a press on a row and on the clear control do.
  search.snapshot = atRest([settled("places", SIX_PLACES)]);
  mountTab("cham");
  fireEvent.focus(box());

  expect(fireEvent.mouseDown(screen.getByRole("tab", { name: "Places 6" }))).toBe(false);
  expect(fireEvent.mouseDown(screen.getByRole("checkbox"))).toBe(false);
  expect(dropdownShows()).toBe(true);
});

test("the box is a combobox that names a row only once the cursor stands on one", () => {
  search.snapshot = atRest([settled("places", SIX_PLACES)]);
  mountTab("cham");
  fireEvent.focus(box());

  // Rows show and no arrow key was pressed: no row is the active one, so none is named.
  expect(box().getAttribute("role")).toBe("combobox");
  expect(box().hasAttribute("aria-activedescendant")).toBe(false);

  fireEvent.keyDown(box(), { key: "ArrowDown" });
  const named = box().getAttribute("aria-activedescendant");
  expect(named).not.toBeNull();
  expect(document.getElementById(named ?? "")?.textContent).toContain("Chamonix");
});

test("a category switch clears the cursor", () => {
  search.snapshot = atRest([
    settled("places", SIX_PLACES),
    settled("zones", [
      { id: "zone-1", payload: { kind: "zone", zoneId: "zone-1" }, title: "Chamonix valley" },
    ]),
  ]);
  mountTab("cham");
  fireEvent.focus(box());
  fireEvent.keyDown(box(), { key: "ArrowDown" });
  expect(box().hasAttribute("aria-activedescendant")).toBe(true);

  fireEvent.click(screen.getByRole("tab", { name: /^Zones/ }));

  expect(box().hasAttribute("aria-activedescendant")).toBe(false);
  dispatch.mockClear();
  fireEvent.keyDown(box(), { key: "Enter" });
  expect(dispatch).not.toHaveBeenCalled();
});

test("a new result set under the cursor clears it, so Enter activates nothing", () => {
  search.snapshot = atRest([settled("places", SIX_PLACES)]);
  mountTab("cham");
  fireEvent.focus(box());
  for (let press = 0; press < 5; press += 1) {
    fireEvent.keyDown(box(), { key: "ArrowDown" });
  }
  expect(box().hasAttribute("aria-activedescendant")).toBe(true);

  // The reader types on and the same category settles with two rows. The row the cursor stood
  // on left the list, and it takes the cursor with it.
  settle(atRest([settled("places", [place("place-7", "Chamonix"), place("place-8", "Chamois")])]));

  expect(screen.getAllByRole("option")).toHaveLength(2);
  expect(box().hasAttribute("aria-activedescendant")).toBe(false);
  dispatch.mockClear();
  fireEvent.keyDown(box(), { key: "Enter" });
  expect(dispatch.mock.calls.map(([, name]) => name)).not.toContain("studio.search.selectResult");
});

test("the same rows answered again keep the cursor where the reader put it", () => {
  search.snapshot = atRest([settled("places", SIX_PLACES)]);
  mountTab("cham");
  fireEvent.focus(box());
  fireEvent.keyDown(box(), { key: "ArrowDown" });
  const named = box().getAttribute("aria-activedescendant");

  // A live refresh that finds what it found before answers new objects for the same rows.
  settle(
    atRest([
      settled(
        "places",
        SIX_PLACES.map((row) => ({ ...row })),
      ),
    ]),
  );

  expect(box().getAttribute("aria-activedescendant")).toBe(named);
});

test("a pick dispatches the row's activation, closes the dropdown and keeps the query", async () => {
  search.snapshot = atRest([settled("places", SIX_PLACES)]);
  mountTab("cham");
  fireEvent.focus(box());

  await act(async () => {
    fireEvent.click(screen.getByRole("option", { name: /Chambéry/ }));
  });

  expect(dispatch).toHaveBeenCalledWith(expect.anything(), "studio.search.selectResult", {
    kind: "place",
    point: [6.86, 45.92],
  });
  expect(dropdownShows()).toBe(false);
  expect(box().value).toBe("cham");
  // An accepted activation says nothing.
  expect(dispatch.mock.calls.map(([, name]) => name)).not.toContain("studio.alert.show");
});

test("after a pick, a query the reader refines shows the results again", async () => {
  // A press on a row keeps its default from moving focus, so the box holds focus through the
  // pick and no focus event follows it. The pick closes the dropdown over the query it was made
  // on, and the next query is the reader's refinement.
  search.snapshot = atRest([settled("places", SIX_PLACES)]);
  const store = mountTab("cham");
  fireEvent.focus(box());
  const row = screen.getByRole("option", { name: /Chambéry/ });
  expect(fireEvent.mouseDown(row)).toBe(false);
  await act(async () => {
    fireEvent.click(row);
  });
  expect(dropdownShows()).toBe(false);

  act(() => store.getState().setSearchQuery("chamo"));
  expect(dropdownShows()).toBe(true);

  // Back on the query the pick was made over, the results still show: the pick closed them
  // once, and the reader has typed since.
  act(() => store.getState().setSearchQuery("cham"));
  expect(dropdownShows()).toBe(true);
});

test("after a pick, focus that leaves the search and returns shows the results again", async () => {
  search.snapshot = atRest([settled("places", SIX_PLACES)]);
  mountTab("cham");
  fireEvent.focus(box());
  await act(async () => {
    fireEvent.click(screen.getByRole("option", { name: /Chambéry/ }));
  });
  expect(dropdownShows()).toBe(false);

  fireEvent.blur(box(), {
    relatedTarget: screen.getByRole("button", { name: "Outside the search" }),
  });
  fireEvent.focus(box());

  expect(dropdownShows()).toBe(true);
});

test.each(["en", "fr"] as const)(
  "a refused pick is reported on the shared map alert, as a pick that failed, in %s",
  async (language) => {
    // The dropdown closes on a pick, so a refusal has nowhere to show but the alert: an
    // itinerary a collaborator deleted since the search ran, say. The alert says what failed,
    // the pick, ahead of the reason.
    answers.byName.set("studio.search.selectResult", {
      code: "not-found",
      error: "itinerary it-9 not found",
      ok: false,
    });
    search.snapshot = atRest([settled("places", SIX_PLACES)]);
    mountTab("cham", language);
    fireEvent.focus(screen.getByRole("combobox"));

    await act(async () => {
      fireEvent.click(screen.getByRole("option", { name: /Chamonix/ }));
    });

    const words = studioCopy[language];
    expect(dispatch).toHaveBeenCalledWith(expect.anything(), "studio.alert.show", {
      level: "error",
      message: `${words.search.pickFailed} ${words.failure["not-found"]}`,
    });
  },
);

test("the refused pick's sentence is the bundle's own", () => {
  // The two cases above read the sentence off the bundle. This one holds the bundle's words.
  expect(studioStrings.en.search.pickFailed).toBe("This result could not be opened.");
  expect(studioCopy.fr.search.pickFailed).toBe("Ce résultat n'a pas pu être ouvert.");
});

test("a row's payload is wider than the typed dispatch of the pick's verb takes", () => {
  // A way's trace is typed as GeoJSON positions, and the verb's input states longitude and
  // latitude pairs. So the pick goes through the bus by name, which parses the payload against
  // the verb's own schema. The day this probe stops compiling, the typed dispatch takes a row.
  refuted<
    SearchRow["payload"] extends StudioToolInputs["studio.search.selectResult"] ? true : false
  >(false);

  // Every arm but the way's is the verb's own input, a point of interest's category included,
  // once the row's read-only members are read as the values they hold: the verb parses a copy.
  type Writable<T> = { -readonly [K in keyof T]: Writable<T[K]> };
  const taken: Writable<
    Exclude<SearchRow["payload"], { kind: "way" }>
  > extends StudioToolInputs["studio.search.selectResult"]
    ? true
    : false = true;
  expect(taken).toBe(true);
});

test("after a pick, Enter activates nothing, since no list shows to pick from", async () => {
  search.snapshot = atRest([settled("places", SIX_PLACES)]);
  mountTab("cham");
  fireEvent.focus(box());
  fireEvent.keyDown(box(), { key: "ArrowDown" });
  await act(async () => {
    fireEvent.keyDown(box(), { key: "Enter" });
  });
  expect(dropdownShows()).toBe(false);
  expect(dispatch.mock.calls.map(([, name]) => name)).toContain("studio.search.selectResult");

  dispatch.mockClear();
  await act(async () => {
    fireEvent.keyDown(box(), { key: "Enter" });
  });

  expect(dispatch.mock.calls.map(([, name]) => name)).not.toContain("studio.search.selectResult");
  expect(dropdownShows()).toBe(false);
});

test.each(["ArrowDown", "ArrowUp"])(
  "after a pick, %s shows the list again and moves the cursor nowhere",
  async (key) => {
    search.snapshot = atRest([settled("places", SIX_PLACES)]);
    mountTab("cham");
    fireEvent.focus(box());
    fireEvent.keyDown(box(), { key: "ArrowDown" });
    fireEvent.keyDown(box(), { key: "ArrowDown" });
    await act(async () => {
      fireEvent.keyDown(box(), { key: "Enter" });
    });
    expect(dropdownShows()).toBe(false);
    dispatch.mockClear();

    // The key is kept from moving the caret, as a key the list takes is.
    expect(fireEvent.keyDown(box(), { key })).toBe(false);

    expect(dropdownShows()).toBe(true);
    // The cursor stands where the pick left it, on the second row, and the key activated none.
    const named = box().getAttribute("aria-activedescendant");
    expect(document.getElementById(named ?? "")?.textContent).toContain("Chambéry");
    expect(dispatch.mock.calls.map(([, name]) => name)).not.toContain("studio.search.selectResult");
  },
);

test("after a pick, Escape still clears the query", async () => {
  search.snapshot = atRest([settled("places", SIX_PLACES)]);
  mountTab("cham");
  fireEvent.focus(box());
  await act(async () => {
    fireEvent.click(screen.getByRole("option", { name: /Chambéry/ }));
  });
  dispatch.mockClear();

  fireEvent.keyDown(box(), { key: "Escape" });

  expect(dispatch).toHaveBeenCalledWith(expect.anything(), "studio.search.query.set", {
    query: "",
  });
});

test("a key an input method takes shows no list a pick closed", async () => {
  search.snapshot = atRest([settled("places", SIX_PLACES)]);
  mountTab("cham");
  fireEvent.focus(box());
  await act(async () => {
    fireEvent.click(screen.getByRole("option", { name: /Chambéry/ }));
  });

  // The arrows that walk an input method's candidates are the input method's.
  fireEvent.keyDown(box(), { isComposing: true, key: "ArrowDown" });

  expect(dropdownShows()).toBe(false);
});

test("every category settled empty shows the empty state with the scope checkbox", () => {
  search.snapshot = atRest([settled("places", []), settled("zones", [])]);
  mountTab("zzz");
  fireEvent.focus(box());

  expect(screen.getByText("No matches")).not.toBeNull();
  expect(screen.queryByRole("tab")).toBeNull();
  expect(screen.getByRole("checkbox")).not.toBeNull();
});

test("a disabled bar removes the dropdown", () => {
  search.snapshot = atRest([settled("places", SIX_PLACES)]);
  mountTab("cham");
  fireEvent.focus(box());
  expect(dropdownShows()).toBe(true);

  renderAgain(true);

  expect(dropdownShows()).toBe(false);
});

test("a bar disabled under a query runs no search while the agent drives", () => {
  search.snapshot = atRest([settled("places", SIX_PLACES)]);
  mountTab("cham");
  fireEvent.focus(box());
  expect(search.opens.at(-1)).toBe(true);
  search.opens = [];

  renderAgain(true);
  renderAgain(true);

  expect(search.opens.length).toBeGreaterThan(0);
  expect(search.opens.filter(Boolean)).toEqual([]);
});

test("a bar enabled again after a run shows no dropdown until focus returns", () => {
  search.snapshot = atRest([settled("places", SIX_PLACES)]);
  mountTab("cham");
  fireEvent.focus(box());

  // Disabling the box drops its focus with no blur to hear, so the run's end finds a box that
  // holds no focus.
  renderAgain(true);
  renderAgain(false);
  expect(dropdownShows()).toBe(false);

  fireEvent.focus(box());
  expect(dropdownShows()).toBe(true);
});

test("the first populated round draws its category's rows in the same commit", () => {
  search.snapshot = {
    fallbackActive: false,
    isSearching: true,
    query: "cham",
    roundsSettled: 0,
    sections: [],
  };
  mountTab("cham");
  fireEvent.focus(box());
  rail.activeIds = [];

  settle(atRest([settled("itineraries", []), settled("places", SIX_PLACES)]));

  expect(rail.activeIds.length).toBeGreaterThan(0);
  expect(rail.activeIds.filter((id) => id !== "places")).toEqual([]);
});

test("a category tab is named by its label and its count", () => {
  search.snapshot = atRest([settled("places", SIX_PLACES)]);
  mountTab("cham");
  fireEvent.focus(box());

  expect(screen.getByRole("tab", { name: "Places 6" })).not.toBeNull();
});

test("the result list is named by the category it lists", () => {
  search.snapshot = atRest([settled("places", SIX_PLACES)]);
  mountTab("cham");
  fireEvent.focus(box());

  expect(screen.getByRole("listbox", { name: "Places" })).not.toBeNull();
});
