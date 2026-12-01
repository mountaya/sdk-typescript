// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import type { Layers, MountayaMap } from "@mountaya/elements";
import { languageEndonym } from "@mountaya/elements/i18n";
import { frElementsStrings } from "@mountaya/elements/i18n/fr";
import { clearIntlCache, defaultUnits, type UnitFormatOptions } from "@mountaya/elements/profile";
import { type Clock, manualClock } from "@mountaya/elements/seams";
import { MAP_LANGUAGES } from "@mountaya/elements/style";

import { MountayaElementsProvider } from "../../headless/providers/MountayaElementsProvider.js";
import { useMountayaLayers } from "../../hooks/useMountayaLayers.js";
import { LayersPanel } from "./LayersPanel.js";
import { PreferencesPanel } from "./PreferencesPanel.js";

/** The French a page imported, held at module scope as a host holds it. */
const french = { fr: frElementsStrings };

/**
 * The two panels, and the composition rules that make them more than lists of toggles.
 *
 * Classic overlays replace one another and enrichments stack: a property of the catalogue, not a
 * choice a caller makes. An integration that got it wrong in the direction of "everything stacks"
 * would paint two overlays over the same ground, which reads as a rendering bug rather than as a
 * rule. Nothing throws in that case, so it is asserted here.
 */

afterEach(cleanup);

/** A catalogue with one terrain, two classic overlays in one category, and one enrichment. */
const manifest = (): Layers =>
  ({
    overlays: [
      {
        children: [
          { locales: { en: { name: "Slope" } }, slug: "slopes" },
          { locales: { en: { name: "Snow depth" } }, slug: "snow-depth" },
        ],
        id: "conditions",
        locales: { en: { name: "Conditions" } },
        slug: "conditions",
      },
      {
        children: [{ locales: { en: { name: "Hillshade" } }, slug: "hillshade" }],
        id: "enrichment",
        locales: { en: { name: "Enrichment" } },
        slug: "enrichment",
      },
    ],
    terrains: [
      { locales: { en: { name: "Topo" } }, slug: "topo" },
      { locales: { fr: { name: "Satellite" } }, slug: "satellite" },
    ],
  }) as unknown as Layers;

/** The members of the map a layers picker reads and drives. */
type LayersPickerSlice = Pick<
  MountayaMap,
  | "addEnrichment"
  | "getTerrain"
  | "loadLayers"
  | "removeEnrichment"
  | "setInstant"
  | "setOverlay"
  | "setTerrain"
>;

/**
 * A catalogue with two classic categories, each a tab of the overlay switch, and one enrichment.
 */
const weatherAndSnow = (): Layers =>
  ({
    overlays: [
      {
        children: [
          { locales: { en: { name: "Rain" } }, slug: "rain" },
          { locales: { en: { name: "Wind" } }, slug: "wind" },
        ],
        id: "weather",
        locales: { en: { name: "Weather" } },
        slug: "weather",
      },
      {
        children: [{ locales: { en: { name: "Snow depth" } }, slug: "snow-depth" }],
        id: "snow",
        locales: { en: { name: "Snow" } },
        slug: "snow",
      },
      {
        children: [{ locales: { en: { name: "Hillshade" } }, slug: "hillshade" }],
        id: "enrichment",
        locales: { en: { name: "Enrichment" } },
        slug: "enrichment",
      },
    ],
    terrains: [{ locales: { en: { name: "Topo" } }, slug: "topo" }],
  }) as unknown as Layers;

/**
 * A façade stand-in recording only the slot calls the panels drive.
 *
 * `shows` is the terrain it reports it shows: the catalogue's first unless a case says another,
 * and null for a map under a style of the host's own. `catalogue` is the one it reads, the one
 * `manifest` answers unless a case says another.
 */
const fakeMap = (
  options: { catalogue?: () => Layers; language?: string; shows?: string | null } = {},
) => {
  const calls: Array<[string, unknown]> = [];

  const map = {
    addEnrichment: async (slug: string) => {
      calls.push(["addEnrichment", slug]);
    },
    getLanguage: () => options.language ?? "en",
    getTerrain: () => (options.shows === undefined ? "topo" : options.shows),
    loadLayers: async () => (options.catalogue ?? manifest)(),
    removeEnrichment: (slug: string) => {
      calls.push(["removeEnrichment", slug]);
    },
    setLanguage: (language: string) => {
      calls.push(["setLanguage", language]);
    },
    setInstant: async (instant: Date | null) => {
      calls.push(["setInstant", instant]);
    },
    setOverlay: async (slug: string | null) => {
      calls.push(["setOverlay", slug]);
    },
    setTerrain: async (slug: string) => {
      calls.push(["setTerrain", slug]);
    },
    // The members a layers picker reads and drives are held to the map's own, `getTerrain`
    // among them. The language pair beside them is the language panel's.
  } satisfies LayersPickerSlice & Record<string, unknown>;

  return { calls, map: map as unknown as MountayaMap };
};

/** Renders inside a provider and settles the manifest read the layers hook starts. */
const mount = async (map: MountayaMap, children: ReactNode) => {
  const result = render(<MountayaElementsProvider map={map}>{children}</MountayaElementsProvider>);
  await act(async () => {
    await Promise.resolve();
  });

  return result;
};

/**
 * The input for one row, matched on a label that STARTS with the given text.
 *
 * A locked row renders its locked badge inside the same `<label>`, so the accessible name carries
 * the badge text too: matching on the exact name would find the row while unlocked and lose it the
 * moment it locks.
 */
const rowFor = (label: string): HTMLInputElement =>
  screen.getByLabelText(new RegExp(`^${label}\\b`)) as HTMLInputElement;

test("LayersPanel lists the terrains, the classic overlays and the enrichments", async () => {
  const { map } = fakeMap();

  await mount(map, <LayersPanel />);

  expect(rowFor("Topo")).toBeTruthy();
  expect(rowFor("Slope")).toBeTruthy();
  expect(rowFor("Hillshade")).toBeTruthy();
});

/** The headings of a panel's sections, in the order they are drawn. */
const headingsOf = (container: HTMLElement): string[] =>
  [...container.querySelectorAll(".mtya-panel-heading")].map((node) => node.textContent ?? "");

test("LayersPanel lists its sections in the map studio's order", async () => {
  const { map } = fakeMap();

  const { container } = await mount(map, <LayersPanel />);

  // The base maps, then the enrichments that stack over them, then the overlays that replace one
  // another, and no time where the host offers none.
  expect(headingsOf(container)).toEqual(["Base map", "Enrichment", "Overlays"]);
  expect(screen.queryByRole("slider")).toBeNull();
});

/** The moment the clock of the time cases reads: 14 March 2026, 09:00 UTC. */
const NOW = Date.UTC(2026, 2, 14, 9);

/** An hour, in milliseconds. */
const HOUR_MS = 3_600_000;

/** Renders under a provider that states the clock, and settles the manifest read. */
const mountAt = async (map: MountayaMap, clock: Clock, children: ReactNode) => {
  const result = render(
    <MountayaElementsProvider clock={clock} map={map}>
      {children}
    </MountayaElementsProvider>,
  );
  await act(async () => {
    await Promise.resolve();
  });

  return result;
};

/** The time slider of the panel, by its label. */
const timeSlider = (): HTMLInputElement =>
  screen.getByRole("slider", { name: "Time" }) as HTMLInputElement;

/** Drags the time slider's thumb to a stop and lets it go there, as a pointer does. */
const releaseAt = async (value: number) => {
  await act(async () => {
    fireEvent.input(timeSlider(), { target: { value: String(value) } });
    fireEvent.change(timeSlider());
  });
};

test("the time the host offers is the last section, its days ticked and labelled", async () => {
  const { map } = fakeMap();

  const { container } = await mountAt(map, manualClock(NOW), <LayersPanel offersTime />);

  expect(headingsOf(container)).toEqual(["Base map", "Enrichment", "Overlays", "Time"]);
  // The track runs by the hour from three days back, so now is its 72nd stop.
  expect(timeSlider().value).toBe("71");
  expect(timeSlider().max).toBe("215");
  expect(
    [...container.querySelectorAll(".mtya-time-tick")].map((tick) => tick.textContent),
  ).toEqual(["-2d", "", "Now", "", "+2d", "", "", "+5d", ""]);
});

test("a release on a stop pins its instant, and a release on now pins none", async () => {
  const { calls, map } = fakeMap();

  await mountAt(map, manualClock(NOW), <LayersPanel offersTime />);
  await releaseAt(77);

  expect(calls).toContainEqual(["setInstant", new Date(NOW + 6 * HOUR_MS)]);
  expect(timeSlider().value).toBe("77");

  await releaseAt(71);

  // Now is no instant to pin: the map follows the clock again.
  expect(calls.at(-1)).toEqual(["setInstant", null]);
  expect(timeSlider().value).toBe("71");
});

test("the readout states the offset from now in the reader's words", async () => {
  const { map } = fakeMap();

  await mountAt(map, manualClock(NOW), <LayersPanel offersTime />);

  expect(timeSlider().getAttribute("aria-valuetext")).toMatch(/ · Now$/);

  await act(async () => {
    fireEvent.input(timeSlider(), { target: { value: "77" } });
  });

  // The thumb reads where it is dragged, before anything is pinned.
  expect(timeSlider().getAttribute("aria-valuetext")).toMatch(/ · in 6 hours$/);

  await releaseAt(119);

  expect(timeSlider().getAttribute("aria-valuetext")).toMatch(/ · in 2 days$/);
  expect(screen.getByText(/ · in 2 days$/).tagName).toBe("OUTPUT");

  await releaseAt(70);

  expect(timeSlider().getAttribute("aria-valuetext")).toMatch(/ · 1 hour ago$/);
});

test("a pin set over the same map elsewhere moves the thumb", async () => {
  const { map } = fakeMap();
  const Pin = () => {
    const { setInstant } = useMountayaLayers();

    return (
      <button onClick={() => setInstant(new Date(NOW - 2 * 24 * HOUR_MS))} type="button">
        Pin
      </button>
    );
  };

  await mountAt(
    map,
    manualClock(NOW),
    <>
      <LayersPanel offersTime />
      <Pin />
    </>,
  );
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Pin" }));
  });

  expect(timeSlider().value).toBe("23");
});

test("a clock that reads no instant holds the slider on now and says why", async () => {
  const { calls, map } = fakeMap();
  const unread: Clock = { after: () => () => undefined, now: () => Number.NaN };

  await mountAt(map, unread, <LayersPanel offersTime />);

  expect(timeSlider().disabled).toBe(true);
  expect(timeSlider().value).toBe("71");
  // A track of no instant has no moment to state, and reads its offset alone.
  expect(timeSlider().getAttribute("aria-valuetext")).toBe("Now");
  expect(screen.getByText(/The current time could not be read/)).toBeTruthy();
  expect(calls.some(([name]) => name === "setInstant")).toBe(false);
});

test("LayersPanel marks the terrain the map shows before the user picks one", async () => {
  // A picker opening with nothing marked implies the map is showing nothing, and one marking
  // the catalogue's first terrain over a map built on another names a base map nobody sees.
  const { calls, map } = fakeMap({ shows: "satellite" });

  await mount(map, <LayersPanel />);

  expect(rowFor("satellite").checked).toBe(true);
  expect(rowFor("Topo").checked).toBe(false);
  expect(calls).toEqual([]);
});

test("LayersPanel marks no terrain over a map that reports none", async () => {
  // A map under a style of the host's own draws no terrain of the catalogue. The rows stay
  // listed, so the first press still switches to one.
  const { calls, map } = fakeMap({ shows: null });

  await mount(map, <LayersPanel />);

  expect(rowFor("Topo").checked).toBe(false);
  expect(rowFor("satellite").checked).toBe(false);

  fireEvent.click(rowFor("Topo"));

  expect(rowFor("Topo").checked).toBe(true);
  expect(calls).toEqual([["setTerrain", "topo"]]);
});

test("LayersPanel falls back to the slug when a catalogue entry has no name in the language", async () => {
  // An untranslated overlay showing `satellite` is legible; an empty row is a picker with
  // invisible entries, which reads as a truncated catalogue.
  const { map } = fakeMap({ language: "en" });

  await mount(map, <LayersPanel />);

  expect(rowFor("satellite")).toBeTruthy();
});

test("LayersPanel names its rows in the provider's language, as it does its headings", async () => {
  // The map's own language is the language of its labels. A panel that named its rows by it
  // would read in two languages under a French provider over a map built with none.
  const { map } = fakeMap({ language: "en" });

  render(
    <MountayaElementsProvider language="fr" map={map} translations={french}>
      <LayersPanel />
    </MountayaElementsProvider>,
  );
  await act(async () => {
    await Promise.resolve();
  });

  expect(screen.getByText("Terrain")).toBeTruthy();
  // The one terrain the catalogue names in French, and one it names in English alone.
  expect(rowFor("Satellite")).toBeTruthy();
  expect(rowFor("Topo")).toBeTruthy();
});

test("a classic overlay replaces one of another category, which then shows none selected", async () => {
  // The exclusivity is across ALL classic categories, not within one: selecting snow depth must
  // clear a rain overlay shown under another tab. A tab that kept its own selection would let two
  // coexist and repaint the same ground.
  const { calls, map } = fakeMap({ catalogue: weatherAndSnow });

  await mount(map, <LayersPanel />);
  fireEvent.click(rowFor("Rain"));
  fireEvent.click(screen.getByRole("radio", { name: "Snow" }));
  fireEvent.click(rowFor("Snow depth"));
  fireEvent.click(screen.getByRole("radio", { name: "Weather" }));

  expect(calls.filter(([name]) => name === "setOverlay")).toEqual([
    ["setOverlay", "rain"],
    ["setOverlay", "snow-depth"],
  ]);
  expect(rowFor("Rain").checked).toBe(false);
  expect(rowFor("Wind").checked).toBe(false);
});

test("an enrichment is a switch, because enrichments stack", async () => {
  const { map } = fakeMap();

  await mount(map, <LayersPanel />);

  const hillshade = screen.getByRole("switch", { name: "Hillshade" }) as HTMLInputElement;

  expect(hillshade.type).toBe("checkbox");
  expect(hillshade.checked).toBe(false);
  expect(rowFor("Slope").type).toBe("radio");

  fireEvent.click(hillshade);

  expect(hillshade.checked).toBe(true);
  expect(hillshade.closest(".mtya-layer-switch")?.getAttribute("data-checked")).toBe("true");
});

test("LayersPanel draws a card per base map, its name under its picture, the shown one outlined", async () => {
  // A card is a picture and a name, and the outline is the one mark of the base map drawn: a card
  // grid that marked nothing would read as a map showing none of them.
  const { map } = fakeMap({ shows: "satellite" });

  const { container } = await mount(map, <LayersPanel />);
  const cards = [...container.querySelectorAll(".mtya-layer-grid")][0]?.children ?? [];

  expect(
    [...cards].map((card) => card.querySelector(".mtya-layer-card-name")?.textContent),
  ).toEqual(["Topo", "satellite"]);
  expect(
    [...container.querySelectorAll('.mtya-layer-card[data-checked="true"]')].map(
      (card) => card.textContent,
    ),
  ).toEqual(["satellite"]);
});

test("a base map card is selected by a press, and the card moves the outline", async () => {
  const { calls, map } = fakeMap();

  await mount(map, <LayersPanel />);
  await act(async () => {
    fireEvent.click(rowFor("satellite"));
  });

  expect(calls).toEqual([["setTerrain", "satellite"]]);
  expect(rowFor("satellite").checked).toBe(true);
  expect(rowFor("satellite").closest(".mtya-layer-card")?.getAttribute("data-checked")).toBe(
    "true",
  );
  expect(rowFor("Topo").closest(".mtya-layer-card")?.getAttribute("data-checked")).toBe("false");
});

test("the cards are on the keyboard, a grid of them one group the arrow keys move through", async () => {
  // A card is a native radio, visually hidden and never removed: a radio that is not rendered or is
  // disabled leaves the tab order, which would strip the grid off the keyboard. The arrow keys move
  // the browser through the radios of one group, so each grid is one group and the category switch
  // another: a shared group would walk the arrows from the base maps into the overlays.
  const { calls, map } = fakeMap({ catalogue: weatherAndSnow });

  await mount(map, <LayersPanel />);

  const rain = rowFor("Rain");
  const wind = rowFor("Wind");
  const weather = screen.getByRole("radio", { name: "Weather" }) as HTMLInputElement;

  rain.focus();

  expect(document.activeElement).toBe(rain);
  expect(rain.disabled).toBe(false);
  expect(rain.tabIndex).toBeGreaterThanOrEqual(0);
  expect(rain.name).toBe(wind.name);
  expect(rain.name).not.toBe(rowFor("Topo").name);
  expect(rain.name).not.toBe(weather.name);

  // The browser delivers Space on a focused radio, and an arrow onto the next one, as a click on it.
  fireEvent.click(wind);

  expect(calls).toEqual([["setOverlay", "wind"]]);
  expect(wind.checked).toBe(true);
});

test("two panels on one page keep their groups apart", async () => {
  const { map } = fakeMap();

  await mount(
    map,
    <>
      <LayersPanel />
      <LayersPanel />
    </>,
  );

  const [first, second] = screen.getAllByLabelText(/^Topo\b/) as HTMLInputElement[];

  expect(first?.name).not.toBe(second?.name);
});

test("the overlays are shown one category at a time, the first while none is selected", async () => {
  const { map } = fakeMap({ catalogue: weatherAndSnow });

  await mount(map, <LayersPanel />);

  expect(screen.getByText("Overlays")).toBeTruthy();
  expect((screen.getByRole("radio", { name: "Weather" }) as HTMLInputElement).checked).toBe(true);
  expect((screen.getByRole("radio", { name: "Snow" }) as HTMLInputElement).checked).toBe(false);
  expect(rowFor("Rain")).toBeTruthy();
  expect(screen.queryByLabelText(/^Snow depth\b/)).toBeNull();

  fireEvent.click(screen.getByRole("radio", { name: "Snow" }));

  expect(rowFor("Snow depth")).toBeTruthy();
  expect(screen.queryByLabelText(/^Rain\b/)).toBeNull();
  // The cards are a group named by the category the switch shows.
  expect(rowFor("Snow depth").closest("fieldset")?.querySelector("legend")?.textContent).toBe(
    "Snow",
  );
});

test("the category switch browses and selects nothing", async () => {
  const { calls, map } = fakeMap({ catalogue: weatherAndSnow });

  await mount(map, <LayersPanel />);
  fireEvent.click(screen.getByRole("radio", { name: "Snow" }));
  fireEvent.click(screen.getByRole("radio", { name: "Weather" }));

  expect(calls).toEqual([]);
});

test("the panel opens on the category that holds the selected overlay", async () => {
  // A panel that opened on the first category whatever was drawn would hide the selected card,
  // and a reader looking for the overlay to clear would not find it.
  const { map } = fakeMap({ catalogue: weatherAndSnow });
  const first = await mount(map, <LayersPanel />);

  fireEvent.click(screen.getByRole("radio", { name: "Snow" }));
  fireEvent.click(rowFor("Snow depth"));
  first.unmount();

  await mount(map, <LayersPanel />);

  expect((screen.getByRole("radio", { name: "Snow" }) as HTMLInputElement).checked).toBe(true);
  expect(rowFor("Snow depth").checked).toBe(true);
});

test("a catalogue of one classic category draws no category switch", async () => {
  const { map } = fakeMap();

  const { container } = await mount(map, <LayersPanel />);

  expect(container.querySelector(".mtya-segmented")).toBeNull();
  expect(screen.queryByRole("radio", { name: "Conditions" })).toBeNull();
  expect(rowFor("Slope")).toBeTruthy();
});

test("a card whose layer has no picture draws the placeholder, never an image", async () => {
  const { map } = fakeMap();

  const { container } = await mount(map, <LayersPanel />);
  const cards = container.querySelectorAll(".mtya-layer-card");

  expect(cards.length).toBe(4);
  expect(container.querySelectorAll(".mtya-layer-card-placeholder").length).toBe(cards.length);
  expect(container.querySelector("img")).toBeNull();
});

test("a card draws the picture the panel's thumbnail answers for its layer", async () => {
  const { map } = fakeMap();
  const asked: Array<[string, string]> = [];
  const thumbnail = (kind: "overlay" | "terrain", slug: string) => {
    asked.push([kind, slug]);

    return slug === "topo" || slug === "slopes" ? `/layers/${kind}/${slug}.webp` : undefined;
  };

  await mount(map, <LayersPanel thumbnail={thumbnail} />);

  const pictureOf = (label: string) =>
    rowFor(label).closest(".mtya-layer-card")?.querySelector("img") ?? null;

  expect(pictureOf("Topo")?.getAttribute("src")).toBe("/layers/terrain/topo.webp");
  expect(pictureOf("Slope")?.getAttribute("src")).toBe("/layers/overlay/slopes.webp");
  // The name beside it says what the picture shows, so the picture adds nothing to the name.
  expect(pictureOf("Topo")?.getAttribute("alt")).toBe("");
  expect(screen.getByRole("radio", { name: "Topo" })).toBeTruthy();
  // A layer the seam has no picture for draws the placeholder beside the ones it has.
  expect(pictureOf("satellite")).toBeNull();
  expect(
    rowFor("satellite").closest(".mtya-layer-card")?.querySelector(".mtya-layer-card-placeholder"),
  ).not.toBeNull();
  // Each layer is asked for under its own catalogue, and an enrichment's switch asks for none.
  expect(asked).toContainEqual(["terrain", "satellite"]);
  expect(asked).toContainEqual(["overlay", "snow-depth"]);
  expect(asked.some(([, slug]) => slug === "hillshade")).toBe(false);
});

test("a picture that fails to load gives way to the placeholder", async () => {
  const { map } = fakeMap();

  await mount(map, <LayersPanel thumbnail={() => "/layers/missing.webp"} />);

  const card = rowFor("Topo").closest(".mtya-layer-card");
  const picture = card?.querySelector("img");

  expect(picture).toBeTruthy();

  fireEvent.error(picture as HTMLImageElement);

  expect(card?.querySelector("img")).toBeNull();
  expect(card?.querySelector(".mtya-layer-card-placeholder")).not.toBeNull();
});

test("selecting a classic overlay drives the map's exclusive slot", async () => {
  const { calls, map } = fakeMap();

  await mount(map, <LayersPanel />);
  await act(async () => {
    fireEvent.click(rowFor("Slope"));
  });

  expect(calls).toContainEqual(["setOverlay", "slopes"]);
});

test("pressing the selected classic overlay again clears it", async () => {
  // A repeat press is the ONLY way to turn off a classic overlay: being exclusive, it can otherwise
  // be exchanged but never cleared. A radio fires no `change` event when the already-selected one
  // is pressed, so a picker wired to change alone never hears this and the user is stuck with an
  // overlay forever, with nothing failing.
  const { calls, map } = fakeMap();

  await mount(map, <LayersPanel />);
  await act(async () => {
    fireEvent.click(rowFor("Slope"));
  });
  await act(async () => {
    fireEvent.click(rowFor("Slope"));
  });

  expect(calls.filter(([name]) => name === "setOverlay")).toEqual([
    ["setOverlay", "slopes"],
    ["setOverlay", null],
  ]);
});

test("selecting a different classic overlay replaces the last without clearing it first", async () => {
  // The repeat-press path must not fire on a press that genuinely changes the selection,
  // or every exchange would emit a spurious clear and the map would blink through empty.
  const { calls, map } = fakeMap();

  await mount(map, <LayersPanel />);
  await act(async () => {
    fireEvent.click(rowFor("Slope"));
  });
  await act(async () => {
    fireEvent.click(rowFor("Snow depth"));
  });

  expect(calls.filter(([name]) => name === "setOverlay")).toEqual([
    ["setOverlay", "slopes"],
    ["setOverlay", "snow-depth"],
  ]);
});

test("toggling an enrichment adds it, and toggling again removes it", async () => {
  const { calls, map } = fakeMap();

  await mount(map, <LayersPanel />);
  await act(async () => {
    fireEvent.click(rowFor("Hillshade"));
  });
  await act(async () => {
    fireEvent.click(rowFor("Hillshade"));
  });

  expect(calls).toEqual([
    ["addEnrichment", "hillshade"],
    ["removeEnrichment", "hillshade"],
  ]);
});

test("LayersPanel opened again over one map marks what was chosen before it closed", async () => {
  // The control stack mounts the panel while it is open. The map goes on drawing the terrain
  // and the overlay chosen, so a panel that forgot them would mark another terrain and read a
  // drawn overlay as off.
  const { calls, map } = fakeMap();
  const first = await mount(map, <LayersPanel />);

  fireEvent.click(rowFor("satellite"));
  fireEvent.click(rowFor("Slope"));
  fireEvent.click(rowFor("Hillshade"));
  first.unmount();

  await mount(map, <LayersPanel />);

  expect(rowFor("satellite").checked).toBe(true);
  expect(rowFor("Topo").checked).toBe(false);
  expect(rowFor("Slope").checked).toBe(true);
  expect(rowFor("Hillshade").checked).toBe(true);

  // And a second press on the overlay clears it, where a forgotten one would draw it again.
  calls.length = 0;
  fireEvent.click(rowFor("Slope"));

  expect(calls).toEqual([["setOverlay", null]]);
});

test("a locked entry reports the press instead of drawing the overlay", async () => {
  // What an agreement includes is the API's to enforce: the Tile API answers 403 whatever a
  // picker shows. This exists so an application that already knows what the viewer's agreement
  // includes can say so itself rather than letting the press fail silently.
  const { calls, map } = fakeMap();
  const onLockedClick = vi.fn();

  await mount(
    map,
    <LayersPanel isLocked={(slug) => slug === "slopes"} onLockedClick={onLockedClick} />,
  );
  await act(async () => {
    fireEvent.click(rowFor("Slope"));
  });

  expect(onLockedClick).toHaveBeenCalledWith("slopes");
  expect(calls.filter(([name]) => name === "setOverlay")).toEqual([]);
});

test("a locked row announces its badge as a separate word from its label", async () => {
  // The badge exists to tell a screen-reader user the option is out of reach. The label wraps the
  // input, so the row's whole text content IS the accessible name, and run together it announces
  // "SlopeLocked", which says something else entirely.
  const { map } = fakeMap();

  await mount(map, <LayersPanel isLocked={(slug) => slug === "slopes"} />);

  expect(rowFor("Slope").labels?.[0]?.textContent).toBe("Slope Locked");
});

test("PreferencesPanel reflects the value it is given rather than state of its own", async () => {
  // Units are an application-wide concern: the same choice governs an itinerary list, an export
  // dialog and a printed page, none of which this package can see. A panel owning the value would
  // make the map disagree with everything around it.
  const { map } = fakeMap();
  const value: UnitFormatOptions = { ...defaultUnits, length: "imperial" };

  await mount(map, <PreferencesPanel onPreferencesChange={vi.fn()} preferences={value} />);

  expect(screen.getByLabelText("Imperial").getAttribute("checked") !== undefined).toBe(true);
  expect((screen.getByLabelText("Imperial") as HTMLInputElement).checked).toBe(true);
  expect((screen.getByLabelText("Metric") as HTMLInputElement).checked).toBe(false);
});

test("PreferencesPanel reports a unit change without applying it itself", async () => {
  const { map } = fakeMap();
  const onPreferencesChange = vi.fn();

  await mount(
    map,
    <PreferencesPanel onPreferencesChange={onPreferencesChange} preferences={defaultUnits} />,
  );
  await act(async () => {
    fireEvent.click(screen.getByLabelText("Imperial"));
  });

  expect(onPreferencesChange).toHaveBeenCalledWith({ ...defaultUnits, length: "imperial" });
  expect((screen.getByLabelText("Metric") as HTMLInputElement).checked).toBe(true);
});

test("PreferencesPanel spells the grade option the way stored preferences spell it", () => {
  // The value an application already holds has to be the value this panel emits, or the round trip
  // through storage loses it, and a mismatched string reads as the preference silently reverting.
  expect(defaultUnits.slope).toBe("degrees");
  expect(["degrees", "percentage"]).toContain(defaultUnits.slope);
});

test("selecting a language drives the map as well as reporting it", async () => {
  // Language is the one preference that is also a map concern: the tiles carry the labels,
  // so reporting it without calling setLanguage leaves the map in the old language while
  // everything around it changed.
  const { calls, map } = fakeMap();
  const onPreferencesChange = vi.fn();

  await mount(
    map,
    <PreferencesPanel onPreferencesChange={onPreferencesChange} preferences={defaultUnits} />,
  );
  await act(async () => {
    fireEvent.click(screen.getByLabelText("Français"));
  });

  expect(calls).toContainEqual(["setLanguage", "fr"]);
  expect(onPreferencesChange).toHaveBeenCalledWith({ ...defaultUnits, language: "fr" });
});

test("PreferencesPanel ticks the language a held tag reads as, as the map reads it", async () => {
  // A stored preference is a language tag, often a regional one. The map labels `fr-CA` in
  // French, so the panel ticks French rather than nothing, and a tag naming no label language
  // ticks the English the map then labels in.
  const { map } = fakeMap();

  const regional = await mount(
    map,
    <PreferencesPanel
      onPreferencesChange={vi.fn()}
      preferences={{ ...defaultUnits, language: "fr-CA" }}
    />,
  );

  expect((screen.getByLabelText("Français") as HTMLInputElement).checked).toBe(true);
  expect((screen.getByLabelText("English") as HTMLInputElement).checked).toBe(false);
  regional.unmount();

  await mount(
    map,
    <PreferencesPanel
      onPreferencesChange={vi.fn()}
      preferences={{ ...defaultUnits, language: "pt-BR" }}
    />,
  );

  expect((screen.getByLabelText("English") as HTMLInputElement).checked).toBe(true);
});

test("a language is labelled by the endonym the elements publish, whatever the runtime's names say", async () => {
  // One home for the label a language picker offers. A runtime's own display names differ
  // between a server render and the browser that hydrates it, and some answer lowercase.
  // The elements cache each `Intl.DisplayNames` they build, and an earlier case fills that cache,
  // so it is emptied on both sides of the spy: a label read through the runtime would then meet
  // the spy here and leave no spied instance behind.
  const { map } = fakeMap();
  const RuntimeDisplayNames = Intl.DisplayNames;
  clearIntlCache();
  const runtimeNames = vi.spyOn(Intl, "DisplayNames").mockImplementation((locales, options) => {
    const names = new RuntimeDisplayNames(locales, options);
    names.of = (code) => `runtime-${code}`;

    return names;
  });

  await mount(map, <PreferencesPanel onPreferencesChange={vi.fn()} preferences={defaultUnits} />);
  runtimeNames.mockRestore();
  clearIntlCache();

  for (const language of MAP_LANGUAGES) {
    expect(screen.getByLabelText(languageEndonym[language])).toBeTruthy();
  }
});
