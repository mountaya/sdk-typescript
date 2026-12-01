// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement, memo, type ReactNode, useState } from "react";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";

import type { Camera, Layers, MountayaMap } from "@mountaya/elements";
import { defaultUnits, type UnitFormatOptions } from "@mountaya/elements/profile";

import { MountayaElementsProvider } from "../../headless/providers/MountayaElementsProvider.js";
import type { OptionRowProps } from "../../primitives/components/OptionRow.js";
import { LayersPanel } from "./LayersPanel.js";
import type { LayersPanelCardProps } from "./LayersPanelCard.js";
import type { LayersPanelSwitchProps } from "./LayersPanelSwitch.js";
import { PoiPanel } from "./PoiPanel.js";
import { PreferencesPanel } from "./PreferencesPanel.js";

/**
 * What a render of a panel costs its rows.
 *
 * `OptionRow` is memoized, and a memo holds only for props that compare equal: a row handed a
 * fresh `onSelect` or fresh children renders again whenever its panel does. The stand-in below
 * sits in `OptionRow`'s place with the same comparison and records each render by the row's
 * label, so a case states which rows a render of the panel reached. The layers panel's cards and
 * switches are its rows, and each has a stand-in of the same kind.
 */
const rendered = vi.hoisted(() => [] as string[]);

vi.mock("../../primitives/components/OptionRow.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../primitives/components/OptionRow.js")>();

  return {
    OptionRow: memo(function CountedOptionRow(props: OptionRowProps) {
      rendered.push(props.label);

      return createElement(actual.OptionRow, props);
    }),
  };
});

vi.mock("./LayersPanelCard.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./LayersPanelCard.js")>();

  return {
    LayersPanelCard: memo(function CountedLayersPanelCard(props: LayersPanelCardProps) {
      rendered.push(props.label);

      return createElement(actual.LayersPanelCard, props);
    }),
  };
});

vi.mock("./LayersPanelSwitch.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./LayersPanelSwitch.js")>();

  return {
    LayersPanelSwitch: memo(function CountedLayersPanelSwitch(props: LayersPanelSwitchProps) {
      rendered.push(props.label);

      return createElement(actual.LayersPanelSwitch, props);
    }),
  };
});

/**
 * What a render of a panel may cost the rows it did not change: no render. A panel renders for
 * a note that appears, a sibling row that was pressed, a host's own render, and each row it
 * holds is a label, an input and its glyphs drawn again to arrive at what it already showed.
 */
const PANEL_ROWS_BUDGET = 0;

afterEach(() => {
  cleanup();
  rendered.length = 0;
});

const withMap = (map: MountayaMap, children: ReactNode) => (
  <MountayaElementsProvider map={map}>{children}</MountayaElementsProvider>
);

describe("PoiPanel renders a row again only when that row changed", () => {
  /** A map drawing two concepts, with a camera a case moves and a key a case hides. */
  const poiMap = () => {
    const hidden = new Set<string>();
    const live = new Set<(camera: Camera) => void>();
    const displayed = new Set<() => void>();
    let camera: Camera = { bearing: 0, center: [0, 0], pitch: 0, zoom: 14 };
    let drawn: readonly string[] = Object.freeze(["parking", "poi_food"]);

    const map = {
      drawnLayerKeys: () => drawn,
      getCamera: () => camera,
      isKeyVisible: (key: string) => !hidden.has(key),
      on: (event: string, listener: never) => {
        const channel = event === "move" ? live : event === "displaychange" ? displayed : null;
        channel?.add(listener);

        return () => {
          channel?.delete(listener);
        };
      },
      setKeyVisibility: (key: string, visible: boolean) => {
        if (visible) {
          hidden.delete(key);
        } else {
          hidden.add(key);
        }

        drawn = Object.freeze([...drawn]);
        act(() => {
          for (const listener of [...displayed]) {
            listener();
          }
        });
      },
    };

    const zoomTo = (zoom: number) => {
      camera = { ...camera, zoom };
      act(() => {
        for (const listener of [...live]) {
          listener(camera);
        }
      });
    };

    return { map: map as unknown as MountayaMap, zoomTo };
  };

  test("hot-path budget panel-rows: a render of the POI panel that changes no row re-renders at most PANEL_ROWS_BUDGET rows", () => {
    const { map, zoomTo } = poiMap();
    render(withMap(map, <PoiPanel minZoom={12} showAllToggle />));
    expect(rendered).toHaveLength(3);
    rendered.length = 0;

    // The crossing raises the zoom note, which renders the panel and changes no row. The note
    // is the control: it is on screen, so the panel did render.
    zoomTo(10);

    expect(screen.getByText("Zoom in to see points of interest.")).toBeTruthy();
    expect(rendered.length, `rows rendered again: ${rendered.join(", ")}`).toBeLessThanOrEqual(
      PANEL_ROWS_BUDGET,
    );
  });

  test("a press reaches the row it toggled and no sibling", () => {
    const { map } = poiMap();
    render(withMap(map, <PoiPanel />));
    rendered.length = 0;

    fireEvent.click(screen.getByRole("checkbox", { name: "parking" }));

    expect(rendered).toEqual(["parking"]);
  });

  test("a group's press reaches its row and no sibling", () => {
    const { map } = poiMap();
    render(
      withMap(
        map,
        <PoiPanel
          groups={[
            { id: "cars", keys: ["parking"], label: "Cars" },
            { id: "food", keys: ["poi_food"], label: "Food" },
          ]}
        />,
      ),
    );
    rendered.length = 0;

    fireEvent.click(screen.getByRole("checkbox", { name: "Cars" }));

    expect(rendered).toEqual(["Cars"]);
  });
});

describe("LayersPanel renders a row again only when that row changed", () => {
  const manifest = {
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
      { locales: { en: { name: "Satellite" } }, slug: "satellite" },
    ],
  } as unknown as Layers;

  const layersMap = (): MountayaMap =>
    ({
      addEnrichment: async () => undefined,
      getLanguage: () => "en",
      getTerrain: () => "topo",
      loadLayers: async () => manifest,
      removeEnrichment: () => undefined,
      setOverlay: async () => undefined,
      setTerrain: async () => undefined,
    }) as unknown as MountayaMap;

  const mount = async (node: ReactNode) => {
    const result = render(node);
    await act(async () => {
      await Promise.resolve();
    });

    return result;
  };

  test("a render of the panel with nothing selected anew reaches no row", async () => {
    const map = layersMap();
    const { rerender } = await mount(withMap(map, <LayersPanel />));
    rendered.length = 0;

    rerender(withMap(map, <LayersPanel className="again" />));

    expect(rendered).toEqual([]);
  });

  test("selecting an overlay reaches the row selected and no other", async () => {
    await mount(withMap(layersMap(), <LayersPanel />));
    rendered.length = 0;

    fireEvent.click(screen.getByRole("radio", { name: "Slope" }));

    expect(rendered).toEqual(["Slope"]);
  });

  test("replacing an overlay reaches the two rows that changed", async () => {
    await mount(withMap(layersMap(), <LayersPanel />));
    fireEvent.click(screen.getByRole("radio", { name: "Slope" }));
    rendered.length = 0;

    fireEvent.click(screen.getByRole("radio", { name: "Snow depth" }));

    expect([...rendered].sort()).toEqual(["Slope", "Snow depth"]);
  });

  test("a row that locks is reached, and its siblings are not", async () => {
    const map = layersMap();
    const { rerender } = await mount(withMap(map, <LayersPanel />));
    rendered.length = 0;

    rerender(withMap(map, <LayersPanel isLocked={(slug) => slug === "slopes"} />));

    expect(rendered).toEqual(["Slope"]);
  });

  test("toggling an enrichment reaches its switch and no card", async () => {
    await mount(withMap(layersMap(), <LayersPanel />));
    rendered.length = 0;

    fireEvent.click(screen.getByRole("switch", { name: "Hillshade" }));

    expect(rendered).toEqual(["Hillshade"]);
  });

  test("a picture function a host writes inline reaches no card whose picture stayed the same", async () => {
    // The function is a new one at every render of its host, as one written in the JSX is. The
    // panel reads it and renders again; each card is handed its picture as a string, which
    // compares equal, so none of them does.
    const map = layersMap();
    const panel = (className: string) => (
      <MountayaElementsProvider map={map}>
        <LayersPanel
          className={className}
          thumbnail={(kind, slug) => `/layers/${kind}/${slug}.webp`}
        />
      </MountayaElementsProvider>
    );
    const { rerender } = await mount(panel("first"));
    expect(rendered.length).toBeGreaterThan(0);
    rendered.length = 0;

    rerender(panel("again"));

    // The class landed, so the panel did render.
    expect(document.querySelector(".mtya-panel.again")).not.toBeNull();
    expect(rendered).toEqual([]);
  });
});

describe("PreferencesPanel renders a row again only when that row changed", () => {
  const metric: UnitFormatOptions = { ...defaultUnits, language: "en" };

  /** A map that takes a language and holds nothing else a preference row reads. */
  const languageMap = () => {
    const languages: string[] = [];
    const map = { setLanguage: (language: string) => languages.push(language) };

    return { languages, map: map as unknown as MountayaMap };
  };

  test("a render of the panel with the same preferences reaches no row", () => {
    const { map } = languageMap();
    // The handler is written inline, as a host writes it: a new function at every render.
    const panel = (className?: string) =>
      withMap(
        map,
        <PreferencesPanel
          className={className}
          onPreferencesChange={() => {}}
          preferences={metric}
        />,
      );
    const { rerender } = render(panel());
    expect(rendered.length).toBeGreaterThan(8);
    rendered.length = 0;

    rerender(panel("again"));

    // The class landed, so the panel did render.
    expect(document.querySelector(".mtya-panel.again")).not.toBeNull();
    expect(rendered).toEqual([]);
  });

  test("a preference that changes reaches the row it left and the row it took, and no other", () => {
    const { map } = languageMap();
    const panel = (preferences: UnitFormatOptions) =>
      withMap(map, <PreferencesPanel onPreferencesChange={() => {}} preferences={preferences} />);
    const { rerender } = render(panel(metric));
    rendered.length = 0;

    rerender(panel({ ...metric, length: "imperial" }));

    expect([...rendered].sort()).toEqual(["Imperial", "Metric"]);
  });

  test("a press asks for the whole set with the one field changed, through the handler of the render that stands", () => {
    const { languages, map } = languageMap();
    const first = vi.fn();
    const latest = vi.fn();
    const panel = (onPreferencesChange: (next: UnitFormatOptions) => void) =>
      withMap(
        map,
        <PreferencesPanel onPreferencesChange={onPreferencesChange} preferences={metric} />,
      );
    const { rerender } = render(panel(first));
    rerender(panel(latest));

    fireEvent.click(screen.getByRole("radio", { name: "Imperial" }));

    expect(first).not.toHaveBeenCalled();
    expect(latest).toHaveBeenCalledExactlyOnceWith({ ...metric, length: "imperial" });
    // A unit is no concern of the map's.
    expect(languages).toEqual([]);
  });

  test("a language row drives the map as well as reporting, and a unit row of the next set keeps the language", () => {
    const { languages, map } = languageMap();
    const seen: UnitFormatOptions[] = [];
    const Held = () => {
      const [preferences, setPreferences] = useState(metric);

      return (
        <PreferencesPanel
          onPreferencesChange={(next) => {
            seen.push(next);
            setPreferences(next);
          }}
          preferences={preferences}
        />
      );
    };
    render(withMap(map, <Held />));

    fireEvent.click(screen.getByRole("radio", { name: "Français" }));
    fireEvent.click(screen.getByRole("radio", { name: "Imperial" }));

    expect(languages).toEqual(["fr"]);
    expect(seen).toEqual([
      { ...metric, language: "fr" },
      { ...metric, language: "fr", length: "imperial" },
    ]);
  });
});
