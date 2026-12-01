// @vitest-environment happy-dom

import { MantineProvider, rem } from "@mantine/core";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { RailSwitcher, type RailSwitcherOption } from "./RailSwitcher.js";

// The vitest config leaves `globals` off, so cleanup is registered explicitly.
afterEach(cleanup);

// Mantine reads matchMedia; happy-dom omits it.
beforeEach(() => {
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
});

afterEach(() => vi.unstubAllGlobals());

/** What the rail under test can be opened on. */
type Element = "map" | "segment-table" | "waypoint-table";

const options: readonly RailSwitcherOption<Element>[] = [
  {
    description: "The interactive map, in an iframe.",
    id: "map",
    mark: <span data-testid="mark-map" />,
    name: "Embedded map",
  },
  {
    description: "The segments, one per row, as a React component.",
    id: "segment-table",
    mark: <span data-testid="mark-segment-table" />,
    name: "Segment table",
  },
  {
    id: "waypoint-table",
    mark: <span data-testid="mark-waypoint-table" />,
    name: "Waypoint table",
  },
];

interface SwitcherOptions {
  readonly held?: boolean;
  readonly listWidth?: number;
  readonly onSelect?: (id: Element) => void;
  readonly only?: boolean;
  readonly overflow?: "truncate" | "wrap";
  readonly value?: Element;
}

const renderSwitcher = ({
  held,
  listWidth,
  onSelect = vi.fn(),
  only = false,
  overflow,
  value = "map",
}: SwitcherOptions = {}) =>
  render(
    <MantineProvider>
      <RailSwitcher
        ariaLabel="Switch element"
        caption="An iframe, for any website."
        held={held}
        listLabel="Element"
        listWidth={listWidth}
        mark={<span data-testid="mark-open" />}
        name="Embedded map"
        onSelect={onSelect}
        options={only ? options.slice(0, 1) : options}
        overflow={overflow}
        value={value}
      />
    </MantineProvider>,
  );

/** The control, by the name a reader finds it under. */
const control = (): HTMLButtonElement => screen.getByRole("button", { name: "Switch element" });

/** What a control is described by: the text of every element its description names. */
const descriptionOf = (element: HTMLElement): string =>
  (element.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" ");

test("the control is named for what it does, and described by what the rail is open on", () => {
  renderSwitcher();

  // The name says the act. What is open, and the line under it, are the description: a reader
  // hears "Switch element, Embedded map, An iframe, for any website."
  expect(within(control()).getByText("Embedded map")).toBeTruthy();
  expect(within(control()).getByTestId("mark-open")).toBeTruthy();
  expect(descriptionOf(control())).toBe("Embedded map An iframe, for any website.");
});

test("the list is headed by what its rows are, and holds every option", async () => {
  renderSwitcher();

  fireEvent.click(control());

  const rows = await screen.findAllByRole("menuitem");

  expect(screen.getByText("Element")).toBeTruthy();
  expect(rows).toHaveLength(3);
  expect(rows.map((entry) => entry.querySelector("p")?.textContent)).toEqual([
    "Embedded map",
    "Segment table",
    "Waypoint table",
  ]);
});

test("a row states what choosing it gives, under its name", async () => {
  renderSwitcher();

  fireEvent.click(control());

  const [map, , waypoints] = await screen.findAllByRole("menuitem");

  expect(map?.textContent).toContain("The interactive map, in an iframe.");
  expect(within(map as HTMLElement).getByTestId("mark-map")).toBeTruthy();
  // A row with nothing to add is its name alone.
  expect(waypoints?.querySelectorAll("p")).toHaveLength(1);
});

test("the open row is marked as the current one", async () => {
  renderSwitcher({ value: "segment-table" });

  fireEvent.click(control());

  const rows = await screen.findAllByRole("menuitem");

  expect(rows.map((entry) => entry.getAttribute("aria-current"))).toEqual([null, "true", null]);
});

test("choosing another row tells the surface which", async () => {
  const onSelect = vi.fn();
  renderSwitcher({ onSelect });

  fireEvent.click(control());
  fireEvent.click(await screen.findByRole("menuitem", { name: /Waypoint table/ }));

  expect(onSelect).toHaveBeenCalledExactlyOnceWith("waypoint-table");
});

test("choosing the open row changes nothing", async () => {
  const onSelect = vi.fn();
  renderSwitcher({ onSelect });

  fireEvent.click(control());
  fireEvent.click(await screen.findByRole("menuitem", { name: /Embedded map/ }));

  expect(onSelect).not.toHaveBeenCalled();
});

test("a held switcher opens nothing", () => {
  renderSwitcher({ held: true });

  expect(control().disabled).toBe(true);

  fireEvent.click(control());

  expect(screen.queryByRole("menuitem")).toBeNull();
  // The caption is where its surface says why, and it is still the control's description.
  expect(descriptionOf(control())).toContain("An iframe, for any website.");
});

test("a list of one has nowhere to move to, and the line is no button", () => {
  renderSwitcher({ only: true });

  expect(screen.queryByRole("button", { name: "Switch element" })).toBeNull();
  expect(screen.getByText("Embedded map")).toBeTruthy();
  expect(screen.getByText("An iframe, for any website.")).toBeTruthy();
});

test("names a reader wrote are cut, on the control and in the list", async () => {
  renderSwitcher();

  expect(control().hasAttribute("data-wraps")).toBe(false);

  fireEvent.click(control());

  const [map] = await screen.findAllByRole("menuitem");
  const [, description] = map?.querySelectorAll("p") ?? [];

  expect(description?.hasAttribute("data-truncate")).toBe(true);
});

test("a fixed vocabulary wraps, so every word of it is read", async () => {
  renderSwitcher({ overflow: "wrap" });

  // The stylesheet lets a marked control's name take a second line.
  expect(control().hasAttribute("data-wraps")).toBe(true);

  fireEvent.click(control());

  const [map] = await screen.findAllByRole("menuitem");
  const [name, description] = map?.querySelectorAll("p") ?? [];

  expect(description?.hasAttribute("data-truncate")).toBe(false);
  // A row's name stays one line either way: the sentence under it is what wraps.
  expect(name?.hasAttribute("data-truncate")).toBe(true);
});

test("the list is as wide as its surface says, where its rows say more than the line has room for", async () => {
  renderSwitcher({ listWidth: 340 });

  fireEvent.click(control());

  const menu = await screen.findByRole("menu");

  expect(menu.style.width).toBe(rem(340));
});

test("the line of a list of one wraps the same way", () => {
  const { container } = renderSwitcher({ only: true, overflow: "wrap" });

  expect(container.querySelector("div.mtya-rail-switcher")?.hasAttribute("data-wraps")).toBe(true);
});
