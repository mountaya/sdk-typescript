// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import type {
  SearchRow,
  SearchSection,
  SearchSectionState,
  SearchTargetName,
} from "@mountaya/elements/search";

import { StudioProvider } from "../../headless/providers/studio.js";
import { CategoryTabs } from "./CategoryTabs.js";

/**
 * The rail of search categories: one tab per section, its count once the section has settled,
 * and a settled section with nothing in it held back.
 */

afterEach(cleanup);

/** A section of `count` rows in `state`. The rail reads how many rows there are and no row. */
const section = (
  id: SearchTargetName,
  state: SearchSectionState,
  count: number,
): SearchSection => ({
  id,
  results: Array.from({ length: count }, (_, index) => ({ id: `${id}-${index}` }) as SearchRow),
  state,
});

const sections: SearchSection[] = [
  section("itineraries", { kind: "settled" }, 3),
  section("places", { kind: "settled" }, 0),
  section("pois", { kind: "loading" }, 0),
  section("zones", { kind: "error", message: "The search could not be reached." }, 0),
];

const mount = (activeId: SearchTargetName | null, onActiveChange = vi.fn()) => {
  render(
    <MantineProvider>
      <MountayaElementsProvider>
        <StudioProvider>
          <CategoryTabs activeId={activeId} onActiveChange={onActiveChange} sections={sections}>
            <p>the active category's results</p>
          </CategoryTabs>
        </StudioProvider>
      </MountayaElementsProvider>
    </MantineProvider>,
  );

  return { onActiveChange };
};

/** The tab of the category named `label`, whose accessible name also states its count. */
const tab = (label: string): HTMLButtonElement =>
  screen.getByRole<HTMLButtonElement>("tab", { name: new RegExp(`^${label}( \\d+)?$`) });

test("draws one tab per section, named by the category's words and its count, in the order given", () => {
  mount("itineraries");

  expect(screen.getAllByRole("tab")).toEqual([
    screen.getByRole("tab", { name: "Itineraries 3" }),
    screen.getByRole("tab", { name: "Places 0" }),
    screen.getByRole("tab", { name: "Points of interest" }),
    screen.getByRole("tab", { name: "Zones" }),
  ]);
});

test("a settled section shows its count, zero included", () => {
  mount("itineraries");

  expect(within(tab("Itineraries")).getByText("3")).toBeTruthy();
  expect(within(tab("Places")).getByText("0")).toBeTruthy();
});

test("a settled section with nothing in it is disabled, and still says zero", () => {
  mount("itineraries");

  expect(tab("Places").disabled).toBe(true);
  expect(tab("Itineraries").disabled).toBe(false);
});

test("a loading section and a failed one show no count and stay selectable", () => {
  mount("itineraries");

  for (const name of ["Points of interest", "Zones"]) {
    expect(tab(name).disabled).toBe(false);
    expect(tab(name).querySelector(".mantine-Badge-root")).toBeNull();
    // The badge's place is kept, so the rail does not move when the count arrives.
    expect(tab(name).querySelector(".mtya-search-tabs-badge")).not.toBeNull();
  }
});

test("choosing a tab reports its id, and choosing a disabled one reports nothing", () => {
  const { onActiveChange } = mount("itineraries");

  fireEvent.click(tab("Zones"));
  fireEvent.click(tab("Places"));

  expect(onActiveChange.mock.calls).toEqual([["zones"]]);
});

test("the active tab is the selected one, and the panel under it holds the children", () => {
  mount("pois");

  expect(tab("Points of interest").getAttribute("aria-selected")).toBe("true");
  expect(tab("Itineraries").getAttribute("aria-selected")).toBe("false");
  expect(screen.getByRole("tabpanel").textContent).toBe("the active category's results");
});

test("with no active category no panel is rendered, and no tab is selected", () => {
  mount(null);

  expect(screen.queryByRole("tabpanel")).toBeNull();
  expect(screen.queryByText("the active category's results")).toBeNull();
  expect(
    screen.getAllByRole("tab").filter((node) => node.getAttribute("aria-selected") === "true"),
  ).toEqual([]);
});
