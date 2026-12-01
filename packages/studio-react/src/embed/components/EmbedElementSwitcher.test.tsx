// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { EMBED_ELEMENTS, type EmbedElement } from "@mountaya/studio";

import { studioCopy, studioTranslations } from "../../../test/studioLanguages.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { EmbedElementSwitcher } from "./EmbedElementSwitcher.js";

/**
 * EmbedElementSwitcher heads the embed wizard's rail: which element of the itinerary is being
 * embedded, how it reaches a site, and the way to another one. These tests pin what a
 * publisher has to know before choosing: each element's name and how it is delivered, in every
 * language, and that the switch reports the element chosen.
 */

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

interface SwitcherOptions {
  readonly language?: "en" | "fr";
  readonly onChange?: (element: EmbedElement) => void;
  readonly value?: EmbedElement;
}

const renderSwitcher = ({
  language = "en",
  onChange = vi.fn(),
  value = "map",
}: SwitcherOptions = {}) =>
  render(
    <StudioProvider i18n={{ language, studioTranslations }}>
      <MantineProvider>
        <EmbedElementSwitcher onChange={onChange} value={value} />
      </MantineProvider>
    </StudioProvider>,
  );

/** The control, by the name it carries in `language`. */
const control = (language: "en" | "fr" = "en"): HTMLButtonElement =>
  screen.getByRole("button", { name: studioCopy[language].embed.elements.switcherLabel });

test("the elements are named as a publisher would ask for them", () => {
  // The names the wizard, the docs and a support answer all use, in both languages.
  expect(EMBED_ELEMENTS.map((element) => studioCopy.en.embed.elements[element].name)).toEqual([
    "Embedded map",
    "Segment table",
    "Waypoint table",
  ]);
  expect(EMBED_ELEMENTS.map((element) => studioCopy.fr.embed.elements[element].name)).toEqual([
    "Carte intégrée",
    "Tableau des segments",
    "Tableau des emplacements",
  ]);
});

test.each(["en", "fr"] as const)(
  "in %s, the rail opens on the map and says how it is delivered",
  (language) => {
    renderSwitcher({ language });
    const words = studioCopy[language].embed.elements;

    // The heading over the control says what is being chosen.
    expect(screen.getByText(words.label)).toBeTruthy();
    expect(within(control(language)).getByText(words.map.name)).toBeTruthy();
    // The line under it is the difference that matters first: an iframe, or a component.
    expect(screen.getByText(words.map.caption)).toBeTruthy();
  },
);

test.each(EMBED_ELEMENTS)(
  "opened on the %s, the control names it and its caption follows",
  (element) => {
    renderSwitcher({ value: element });
    const words = studioCopy.en.embed.elements[element];

    expect(within(control()).getByText(words.name)).toBeTruthy();
    expect(screen.getByText(words.caption)).toBeTruthy();
  },
);

test.each(["en", "fr"] as const)(
  "in %s, the list offers every element with what it is and how it is delivered",
  async (language) => {
    renderSwitcher({ language });
    const words = studioCopy[language].embed.elements;

    fireEvent.click(control(language));

    const rows = await screen.findAllByRole("menuitem");

    expect(rows).toHaveLength(EMBED_ELEMENTS.length);
    EMBED_ELEMENTS.forEach((element, index) => {
      const [name, description] = rows[index]?.querySelectorAll("p") ?? [];

      expect(name?.textContent).toBe(words[element].name);
      expect(description?.textContent).toBe(words[element].description);
    });
  },
);

test("each row says whether the element is an iframe or a React component", () => {
  // The one thing a publisher has to know before choosing: one is pasted into any page, the
  // other is installed in an application.
  const {
    map,
    "segment-table": segments,
    "waypoint-table": waypoints,
  } = studioCopy.en.embed.elements;

  expect(map.description).toMatch(/iframe/);
  expect(segments.description).toMatch(/React component/);
  expect(waypoints.description).toMatch(/React component/);
  expect(map.caption).toMatch(/iframe/);
  expect(segments.caption).toMatch(/React component/);
  expect(waypoints.caption).toMatch(/React component/);
});

test("a row's sentence is read whole: the list wraps it and cuts nothing", async () => {
  renderSwitcher();

  // The control's own name wraps too, since the elements are a fixed vocabulary.
  expect(control().hasAttribute("data-wraps")).toBe(true);

  fireEvent.click(control());

  const [map] = await screen.findAllByRole("menuitem");
  const [, description] = map?.querySelectorAll("p") ?? [];

  expect(description?.hasAttribute("data-truncate")).toBe(false);
});

test("the open element is marked as the current one", async () => {
  renderSwitcher({ value: "waypoint-table" });

  fireEvent.click(control());

  const rows = await screen.findAllByRole("menuitem");

  expect(rows.map((row) => row.getAttribute("aria-current"))).toEqual([null, null, "true"]);
});

test.each(EMBED_ELEMENTS.filter((element) => element !== "map"))(
  "choosing the %s tells the wizard which element to open",
  async (element) => {
    const onChange = vi.fn();
    renderSwitcher({ onChange });

    fireEvent.click(control());
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: new RegExp(studioCopy.en.embed.elements[element].name),
      }),
    );

    expect(onChange).toHaveBeenCalledExactlyOnceWith(element);
  },
);

test("choosing the open element changes nothing", async () => {
  const onChange = vi.fn();
  renderSwitcher({ onChange, value: "segment-table" });

  fireEvent.click(control());
  fireEvent.click(await screen.findByRole("menuitem", { name: /Segment table/ }));

  expect(onChange).not.toHaveBeenCalled();
});
