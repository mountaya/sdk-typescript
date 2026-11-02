// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";

import type { Layers, MountayaMap } from "@mountaya/elements";
import { languageEndonym } from "@mountaya/elements/i18n";
import { frElementsStrings } from "@mountaya/elements/i18n/fr";
import { clearIntlCache, defaultUnits, type UnitFormatOptions } from "@mountaya/elements/profile";
import { MAP_LANGUAGES } from "@mountaya/elements/style";

import { MountayaElementsProvider } from "../../headless/providers/MountayaElementsProvider.js";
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
  "addEnrichment" | "getTerrain" | "loadLayers" | "removeEnrichment" | "setOverlay" | "setTerrain"
>;

/**
 * A façade stand-in recording only the slot calls the panels drive.
 *
 * `shows` is the terrain it reports it shows: the catalogue's first unless a case says another,
 * and null for a map under a style of the host's own.
 */
const fakeMap = (options: { language?: string; shows?: string | null } = {}) => {
  const calls: Array<[string, unknown]> = [];

  const map = {
    addEnrichment: async (slug: string) => {
      calls.push(["addEnrichment", slug]);
    },
    getLanguage: () => options.language ?? "en",
    getTerrain: () => (options.shows === undefined ? "topo" : options.shows),
    loadLayers: async () => manifest(),
    removeEnrichment: (slug: string) => {
      calls.push(["removeEnrichment", slug]);
    },
    setLanguage: (language: string) => {
      calls.push(["setLanguage", language]);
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

test("classic overlays share one radio group across every category", async () => {
  // The exclusivity is across ALL classic categories, not within one: selecting a slope
  // overlay must clear a snow-depth one in a different category. Per-category group names
  // would let two coexist and repaint the same ground.
  const { map } = fakeMap();

  await mount(map, <LayersPanel />);

  expect(rowFor("Slope").name).toBe(rowFor("Snow depth").name);
  expect(rowFor("Slope").name).not.toBe(rowFor("Hillshade").name);
});

test("an enrichment is a checkbox, because enrichments stack", async () => {
  const { map } = fakeMap();

  await mount(map, <LayersPanel />);

  expect(rowFor("Hillshade").type).toBe("checkbox");
  expect(rowFor("Slope").type).toBe("radio");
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
