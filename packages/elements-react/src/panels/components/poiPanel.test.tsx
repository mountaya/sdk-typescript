// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Profiler, type ReactNode, useEffect, useState } from "react";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";

import { type Camera, LayerRank, type MountayaMap } from "@mountaya/elements";

import { MountayaElementsProvider } from "../../headless/providers/MountayaElementsProvider.js";
import { PoiPanel } from "./PoiPanel.js";

/**
 * Toggling points of interest by the manifest's concept key.
 *
 * The unit is the key rather than the layer, because one concept is regularly drawn by more
 * than one layer. What the tests below hold is that the panel never offers a row it cannot
 * honour, and never reports a state it is not in.
 */

interface FakeOptions {
  readonly drawn?: string[];
  readonly zoom?: number;
}

/**
 * The re-renders the frames of one zoom sweep may cost the panel: one per crossing of its
 * threshold.
 *
 * The panel reads the zoom to say one thing, that the camera is below the zoom the overlay
 * draws at. A pinch moves the zoom on every rendered frame and moves that answer once, so a
 * panel that redraws per frame redraws every row it holds to arrive at the note it already shows.
 *
 * A settle is not a frame of a gesture, though a camera driven one `jumpTo` per frame reports
 * one with every frame. The panel hears neither: what it draws moves with the map's
 * `displaychange` and with nothing the camera does. "PoiPanel follows what the map reports"
 * holds what a frame and a settle cost, for a settle per gesture and for a settle per frame.
 */
const ZOOM_THRESHOLD_BUDGET = 1;

/**
 * A façade stand-in over a set of drawn concepts, typed through the real interface.
 *
 * It keeps the two halves of the map's contract the panel reads: `displaychange` is emitted once
 * per change of what the map draws or shows and never for a call that changed nothing, and
 * `drawnLayerKeys` answers one frozen array from a change to the next.
 */
const fakeMap = ({ drawn = ["parking", "poi_food"], zoom = 14 }: FakeOptions = {}) => {
  const hidden = new Set<string>();
  const calls: [string, boolean][] = [];
  const ranks: (LayerRank | undefined)[] = [];
  // One visibility read per drawn key per render of the panel, so the count tells a render that
  // ran from one that did not, which a commit count cannot when the render changed nothing.
  let visibilityReads = 0;
  // The camera's two channels, kept apart: a frame of a gesture reaches the live one alone, so
  // a panel that took the settled one for its threshold would be told of a crossing only once
  // the gesture that made it had ended.
  const live = new Set<(camera: Camera) => void>();
  const settled = new Set<(camera: Camera) => void>();
  const displayed = new Set<() => void>();
  let camera: Camera = { bearing: 0, center: [0, 0], pitch: 0, zoom };
  let drawnKeys: readonly string[] = Object.freeze([...drawn]);

  /** A change of what the map draws or shows: the held list is dropped, then the event. */
  const reportDisplayChange = (next: readonly string[] = drawnKeys) => {
    drawnKeys = Object.freeze([...next]);
    // Wrapped in act: the event arrives through a map subscription, outside React's own event
    // handling, so without this the assertion runs before the re-render.
    act(() => {
      for (const listener of [...displayed]) {
        listener();
      }
    });
  };

  const channelOf = (event: string): Set<never> | null => {
    if (event === "move") {
      return live as Set<never>;
    }

    if (event === "moveend") {
      return settled as Set<never>;
    }

    return event === "displaychange" ? (displayed as Set<never>) : null;
  };

  const map = {
    drawnLayerKeys: (rank?: LayerRank) => {
      ranks.push(rank);

      return drawnKeys;
    },
    getCamera: () => camera,
    isKeyVisible: (key: string) => {
      visibilityReads += 1;

      return !hidden.has(key);
    },
    on: (event: string, listener: never) => {
      const channel = channelOf(event);

      if (channel === null) {
        return () => undefined;
      }

      channel.add(listener);

      return () => {
        channel.delete(listener);
      };
    },
    setKeyVisibility: (key: string, visible: boolean) => {
      calls.push([key, visible]);
      if (hidden.has(key) !== visible) {
        return;
      }

      if (visible) {
        hidden.delete(key);
      } else {
        hidden.add(key);
      }

      reportDisplayChange();
    },
  };

  /** One frame of a zoom gesture still in flight. */
  const zoomTo = (next: number) => {
    camera = { ...camera, zoom: next };
    act(() => {
      for (const listener of [...live]) {
        listener(camera);
      }
    });
  };

  /** The gesture ends, and the camera rests where its last frame left it. */
  const settle = () => {
    act(() => {
      for (const listener of [...settled]) {
        listener(camera);
      }
    });
  };

  /**
   * One `jumpTo`, or one `resize` when no pose is given, as MapLibre reports either: the frame
   * and its settle together, since one call both moves the camera and ends the move. A video
   * preview, a record loop and a host's follow loop drive the camera this way, once per frame.
   */
  const jumpTo = (pose: Partial<Camera> = {}) => {
    camera = { ...camera, ...pose };
    act(() => {
      for (const listener of [...live]) {
        listener(camera);
      }
      for (const listener of [...settled]) {
        listener(camera);
      }
    });
  };

  /** Another surface asks the map for an overlay, and the map draws its concepts. */
  const mountOverlay = (keys: readonly string[]) => {
    reportDisplayChange([...drawnKeys, ...keys]);
  };

  /** How many listeners each channel holds, which is what an unmount has to bring to zero. */
  const subscribed = () => ({
    displaychange: displayed.size,
    move: live.size,
    moveend: settled.size,
  });

  return {
    calls,
    jumpTo,
    map: map as unknown as MountayaMap,
    mountOverlay,
    ranks,
    renders: () => visibilityReads / drawnKeys.length,
    settle,
    subscribed,
    zoomTo,
  };
};

const withMap = (map: MountayaMap | null, children: ReactNode) => (
  <MountayaElementsProvider map={map}>{children}</MountayaElementsProvider>
);

const waterGroup = {
  id: "water",
  keys: ["spring", "drinking_water", "fountain"],
  label: "Water",
};

afterEach(cleanup);

describe("PoiPanel", () => {
  test("offers a row per drawn concept, named by the manifest key when unlabelled", () => {
    const { map } = fakeMap();
    render(withMap(map, <PoiPanel />));

    expect(screen.getByRole("checkbox", { name: "parking" })).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "poi_food" })).toBeTruthy();
  });

  test("asks for the points-of-interest rank rather than everything drawn", () => {
    // An unranked walk lists hillshade and slope beside the huts. They are drawn, they are keyed,
    // and neither is a point of interest, so the panel would offer two toggles it has no business
    // owning and the user would find the terrain missing from a POI menu.
    const { map, ranks } = fakeMap();
    render(withMap(map, <PoiPanel />));

    expect(ranks).toContain(LayerRank.POI);
    expect(ranks).not.toContain(undefined);
  });

  test("prefers a supplied label, and falls back to the key for one without", () => {
    // The keys arrive from the manifest at runtime, so they cannot sit in the static strings
    // contract. A missing label shows `parking`, which is legible; an empty row is not.
    const { map } = fakeMap();
    render(withMap(map, <PoiPanel labels={{ parking: "Parking" }} />));

    expect(screen.getByRole("checkbox", { name: "Parking" })).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "poi_food" })).toBeTruthy();
  });

  test("a press toggles the whole concept on the map", () => {
    const { calls, map } = fakeMap();
    render(withMap(map, <PoiPanel />));

    fireEvent.click(screen.getByRole("checkbox", { name: "parking" }));

    expect(calls).toEqual([["parking", false]]);
  });

  test("onToggle suppresses the default entirely rather than adding to it", () => {
    // The seam that lets an application route the change through its own mutation surface.
    const { calls, map } = fakeMap();
    const onToggle = vi.fn();
    render(withMap(map, <PoiPanel onToggle={onToggle} />));

    fireEvent.click(screen.getByRole("checkbox", { name: "poi_food" }));

    expect(onToggle).toHaveBeenCalledWith("poi_food", false);
    expect(calls).toEqual([]);
  });

  test("a curated key list still only offers what is actually drawn", () => {
    // A row for an unmounted concept is a toggle that reports success and changes nothing,
    // which is worse than no row: the user sees the control work and the map ignore it.
    const { map } = fakeMap({ drawn: ["parking"] });
    render(withMap(map, <PoiPanel keys={["parking", "toilets"]} />));

    expect(screen.getByRole("checkbox", { name: "parking" })).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: "toilets" })).toBeNull();
  });

  test("renders nothing at all when no points of interest are drawn", () => {
    // So a control mounted before its overlay has loaded shows no panel frame with a heading
    // and no rows. When the rows arrive is held by "PoiPanel follows what the map reports".
    const { map } = fakeMap({ drawn: [] });
    const { container } = render(withMap(map, <PoiPanel />));

    expect(container.querySelector(".mtya-panel")).toBeNull();
  });

  test("renders nothing with no map, rather than throwing", () => {
    const { container } = render(withMap(null, <PoiPanel />));

    expect(container.querySelector(".mtya-panel")).toBeNull();
  });

  test("reflects the map's state rather than its own", () => {
    // Visibility lives on the map, which a base-map switch replays. A panel holding its own
    // copy would disagree with the map the first time anything else changed it.
    const { map } = fakeMap();
    map.setKeyVisibility("parking", false);
    render(withMap(map, <PoiPanel />));

    expect((screen.getByRole("checkbox", { name: "parking" }) as HTMLInputElement).checked).toBe(
      false,
    );
    expect((screen.getByRole("checkbox", { name: "poi_food" }) as HTMLInputElement).checked).toBe(
      true,
    );
  });

  test("a group is one row for however many keys it takes", () => {
    // "Water" is a spring, a tap and a fountain. Offering the three asks the user to know
    // which of them the map happened to draw, which is the manifest's business, not theirs.
    const { map } = fakeMap({ drawn: ["spring", "fountain"] });
    render(withMap(map, <PoiPanel groups={[waterGroup]} />));

    expect(screen.getAllByRole("checkbox")).toHaveLength(1);
    expect(screen.getByRole("checkbox", { name: "Water" })).toBeTruthy();
  });

  test("a group's toggle drives every key it names that is drawn", () => {
    // And only the drawn ones: a key whose layer is absent would report success and change
    // nothing, exactly as an ungrouped row would.
    const { calls, map } = fakeMap({ drawn: ["spring", "fountain"] });
    render(withMap(map, <PoiPanel groups={[waterGroup]} />));

    fireEvent.click(screen.getByRole("checkbox", { name: "Water" }));

    expect(calls).toEqual([
      ["spring", false],
      ["fountain", false],
    ]);
  });

  test("a group with nothing drawn is dropped rather than shown dead", () => {
    const { map } = fakeMap({ drawn: ["parking"] });
    render(
      withMap(
        map,
        <PoiPanel groups={[waterGroup, { id: "parking", keys: ["parking"], label: "Parking" }]} />,
      ),
    );

    expect(screen.queryByRole("checkbox", { name: "Water" })).toBeNull();
    expect(screen.getByRole("checkbox", { name: "Parking" })).toBeTruthy();
  });

  test("groups supersede a key list rather than filtering it", () => {
    // Both are ways of curating the same panel, so a caller supplying both meant the groups:
    // rendering the union would produce a row per concept AND a row per key inside it.
    const { map } = fakeMap({ drawn: ["spring", "parking"] });
    render(withMap(map, <PoiPanel groups={[waterGroup]} keys={["parking"]} />));

    expect(screen.getAllByRole("checkbox")).toHaveLength(1);
    expect(screen.getByRole("checkbox", { name: "Water" })).toBeTruthy();
  });

  test("activeGroups reports the state the application holds, not the map's", () => {
    const { map } = fakeMap({ drawn: ["spring"] });
    render(withMap(map, <PoiPanel activeGroups={[]} groups={[waterGroup]} />));

    expect((screen.getByRole("checkbox", { name: "Water" }) as HTMLInputElement).checked).toBe(
      false,
    );
  });

  test("onToggleGroup suppresses the default entirely", () => {
    const { calls, map } = fakeMap({ drawn: ["spring"] });
    const onToggleGroup = vi.fn();
    render(withMap(map, <PoiPanel groups={[waterGroup]} onToggleGroup={onToggleGroup} />));

    fireEvent.click(screen.getByRole("checkbox", { name: "Water" }));

    expect(onToggleGroup).toHaveBeenCalledWith("water", false);
    expect(calls).toEqual([]);
  });

  test("the master row turns the whole overlay off in one press", () => {
    const { calls, map } = fakeMap();
    render(withMap(map, <PoiPanel showAllToggle />));

    fireEvent.click(screen.getByRole("checkbox", { name: "Show on the map" }));

    expect(calls).toEqual([
      ["parking", false],
      ["poi_food", false],
    ]);
  });

  test("the master row reads the rows under it rather than a flag of its own", () => {
    // Otherwise it can claim the overlay is off while a category below it is still lit, which
    // is the state a user reaches by turning the last category off by hand.
    const { map } = fakeMap();
    map.setKeyVisibility("parking", false);
    map.setKeyVisibility("poi_food", false);
    render(withMap(map, <PoiPanel showAllToggle />));

    expect(
      (screen.getByRole("checkbox", { name: "Show on the map" }) as HTMLInputElement).checked,
    ).toBe(false);
  });

  test("onToggleAll suppresses the default entirely", () => {
    const { calls, map } = fakeMap();
    const onToggleAll = vi.fn();
    render(withMap(map, <PoiPanel onToggleAll={onToggleAll} showAllToggle />));

    fireEvent.click(screen.getByRole("checkbox", { name: "Show on the map" }));

    expect(onToggleAll).toHaveBeenCalledWith(false);
    expect(calls).toEqual([]);
  });

  test("says why the map is empty below the zoom the overlay draws at", () => {
    // The toggles stay live: they are still what the map will honour once the camera arrives,
    // so disabling them would take away the thing the note is telling the user to expect.
    const { map } = fakeMap({ zoom: 8 });
    render(withMap(map, <PoiPanel minZoom={12} />));

    expect(screen.getByText("Zoom in to see points of interest.")).toBeTruthy();
    expect((screen.getByRole("checkbox", { name: "parking" }) as HTMLInputElement).disabled).toBe(
      false,
    );
  });

  test("drops the zoom note once the camera is close enough", () => {
    const { map } = fakeMap({ zoom: 14 });
    render(withMap(map, <PoiPanel minZoom={12} />));

    expect(screen.queryByText("Zoom in to see points of interest.")).toBeNull();
  });

  test("the zoom note follows the gesture across the threshold, in either direction", () => {
    // Mid-gesture, not at the settle: a note that waited for the camera to rest would go on
    // explaining an empty map over one that had filled in.
    const { map, zoomTo } = fakeMap({ zoom: 11.6 });
    render(withMap(map, <PoiPanel minZoom={12} />));

    expect(screen.getByText("Zoom in to see points of interest.")).toBeTruthy();

    zoomTo(12);
    expect(screen.queryByText("Zoom in to see points of interest.")).toBeNull();

    zoomTo(11.9);
    expect(screen.getByText("Zoom in to see points of interest.")).toBeTruthy();
  });

  test("says nothing about the zoom for a threshold that is not a number", () => {
    // A threshold that names no zoom has nothing for the camera to be below, so the note would
    // be a claim the panel cannot stand behind and could never take back.
    const { map, zoomTo } = fakeMap({ zoom: 3 });
    render(withMap(map, <PoiPanel minZoom={Number.NaN} />));

    expect(screen.queryByText("Zoom in to see points of interest.")).toBeNull();

    zoomTo(18);
    expect(screen.queryByText("Zoom in to see points of interest.")).toBeNull();
  });

  test("hot-path budget zoom-threshold: the frames of a zoom sweep from 10 to 16 in tenths re-render the panel at most ZOOM_THRESHOLD_BUDGET times", () => {
    const { map, renders, zoomTo } = fakeMap({ zoom: 10 });
    let commits = 0;
    render(
      withMap(
        map,
        <Profiler
          id="poi-panel"
          onRender={() => {
            commits += 1;
          }}
        >
          <PoiPanel minZoom={12} />
        </Profiler>,
      ),
    );

    expect(screen.getByText("Zoom in to see points of interest.")).toBeTruthy();

    const mounted = commits;
    // The fake's own count beside the commits, for the render a commit count could miss: one
    // that ran and found nothing to commit.
    const rendered = renders();
    const FRAMES = 60;
    for (let frame = 1; frame <= FRAMES; frame += 1) {
      zoomTo(10 + frame / 10);
    }

    expect(
      commits - mounted,
      `${commits - mounted} re-renders for ${FRAMES} zoom frames and one crossing`,
    ).toBeLessThanOrEqual(ZOOM_THRESHOLD_BUDGET);
    expect(renders() - rendered).toBeLessThanOrEqual(ZOOM_THRESHOLD_BUDGET);
    // And the one crossing was still drawn, so the budget was not met by ignoring the camera.
    expect(screen.queryByText("Zoom in to see points of interest.")).toBeNull();
  });
});

describe("PoiPanel under a provider its host renders again", () => {
  test("a provider handed tokens of the same content renders the panel no more", () => {
    // Counted through the panel's own reads of the map, which see a render a context asked for
    // as well as one its parent did.
    const { map, renders } = fakeMap({ zoom: 14 });
    // One element for every render, so a render of the panel is the context's and not its
    // parent's.
    const child = <PoiPanel minZoom={12} />;
    const panel = (tokens: Record<string, string>) => (
      <MountayaElementsProvider map={map} tokens={tokens}>
        {child}
      </MountayaElementsProvider>
    );
    const { rerender } = render(panel({ "--mtya-accent": "#1c7ed6" }));
    const rendered = renders();
    expect(rendered).toBeGreaterThan(0);

    rerender(panel({ "--mtya-accent": "#1c7ed6" }));
    rerender(panel({ "--mtya-accent": "#1c7ed6" }));

    expect(renders() - rendered).toBe(0);
  });
});

describe("PoiPanel redraws what it wrote", () => {
  // A press writes to the map and the map reports the change, which is what renders the row
  // again. Without that render the row just pressed keeps the state it had, and the next press
  // repeats the write where it should reverse it.

  test("a press redraws the row it toggled, and the next press toggles it back", () => {
    const { calls, map } = fakeMap();
    render(withMap(map, <PoiPanel />));

    const parking = () => screen.getByRole("checkbox", { name: "parking" }) as HTMLInputElement;

    fireEvent.click(parking());
    expect(parking().checked).toBe(false);

    fireEvent.click(parking());
    expect(parking().checked).toBe(true);
    expect(calls).toEqual([
      ["parking", false],
      ["parking", true],
    ]);
  });

  test("a group's press redraws its row and the master row above it", () => {
    const { map } = fakeMap({ drawn: ["spring", "fountain"] });
    render(withMap(map, <PoiPanel groups={[waterGroup]} showAllToggle />));

    const water = () => screen.getByRole("checkbox", { name: "Water" }) as HTMLInputElement;
    const master = () =>
      screen.getByRole("checkbox", { name: "Show on the map" }) as HTMLInputElement;

    fireEvent.click(water());

    expect(water().checked).toBe(false);
    expect(master().checked).toBe(false);
  });

  test("the master row's press redraws every row under it", () => {
    const { map } = fakeMap();
    render(withMap(map, <PoiPanel showAllToggle />));

    fireEvent.click(screen.getByRole("checkbox", { name: "Show on the map" }));

    for (const name of ["Show on the map", "parking", "poi_food"]) {
      expect((screen.getByRole("checkbox", { name }) as HTMLInputElement).checked).toBe(false);
    }
  });

  test("a handler that writes to the map before it returns is redrawn too", () => {
    // `onToggle` replaces the default write, and an application's own write to the map is
    // reported by the map as the default would have been.
    const { map } = fakeMap();
    render(
      withMap(map, <PoiPanel onToggle={(key, visible) => map.setKeyVisibility(key, visible)} />),
    );

    fireEvent.click(screen.getByRole("checkbox", { name: "parking" }));

    expect((screen.getByRole("checkbox", { name: "parking" }) as HTMLInputElement).checked).toBe(
      false,
    );
  });
});

describe("PoiPanel follows what the map reports", () => {
  // The map emits `displaychange` once per change of what it draws or shows, whoever made it,
  // and the panel renders at each: no camera move is needed to show a change, and a camera move
  // that changes nothing costs no render.

  const counted = (map: MountayaMap, panel: ReactNode) => {
    const count = { commits: 0 };
    render(
      withMap(
        map,
        <Profiler
          id="poi-panel"
          onRender={() => {
            count.commits += 1;
          }}
        >
          {panel}
        </Profiler>,
      ),
    );

    return count;
  };

  test("an overlay another surface mounts is listed with the camera at rest", () => {
    const { map, mountOverlay } = fakeMap({ drawn: [] });
    const { container } = render(withMap(map, <PoiPanel />));

    expect(container.querySelector(".mtya-panel")).toBeNull();

    mountOverlay(["parking"]);

    expect(screen.queryByRole("checkbox", { name: "parking" })).not.toBeNull();
  });

  test("a key another surface hid reads unchecked with the camera at rest", () => {
    const { map } = fakeMap();
    render(withMap(map, <PoiPanel />));

    const parking = () => screen.getByRole("checkbox", { name: "parking" }) as HTMLInputElement;
    expect(parking().checked).toBe(true);

    map.setKeyVisibility("parking", false);

    expect(parking().checked).toBe(false);
  });

  test("a handler that writes to the map after it returns is shown as the write lands", async () => {
    const { map } = fakeMap();
    render(
      withMap(
        map,
        <PoiPanel
          onToggle={(key, visible) => {
            queueMicrotask(() => map.setKeyVisibility(key, visible));
          }}
        />,
      ),
    );

    const parking = () => screen.getByRole("checkbox", { name: "parking" }) as HTMLInputElement;

    fireEvent.click(parking());
    await act(async () => {
      await Promise.resolve();
    });

    expect(parking().checked).toBe(false);
  });

  test("a host that writes its own state to the map in an effect is shown as the effect runs", () => {
    // The controlled shape a key row leaves a host: the hidden keys are the host's state, and
    // an effect carries them to the map after the render the press caused.
    const { map } = fakeMap();
    const Host = () => {
      const [hiddenKeys, setHiddenKeys] = useState<readonly string[]>([]);

      useEffect(() => {
        for (const key of ["parking", "poi_food"]) {
          map.setKeyVisibility(key, !hiddenKeys.includes(key));
        }
      }, [hiddenKeys]);

      return (
        <PoiPanel
          onToggle={(key, visible) => {
            setHiddenKeys((keys) =>
              visible ? keys.filter((hiddenKey) => hiddenKey !== key) : [...keys, key],
            );
          }}
        />
      );
    };
    render(withMap(map, <Host />));

    const parking = () => screen.getByRole("checkbox", { name: "parking" }) as HTMLInputElement;

    fireEvent.click(parking());

    expect(parking().checked).toBe(false);
    expect((screen.getByRole("checkbox", { name: "poi_food" }) as HTMLInputElement).checked).toBe(
      true,
    );
  });

  test("a change costs the panel one render, and a write that changes nothing costs none", () => {
    const { map } = fakeMap();
    map.setKeyVisibility("parking", false);
    const count = counted(map, <PoiPanel />);

    const parking = () => screen.getByRole("checkbox", { name: "parking" }) as HTMLInputElement;
    expect(parking().checked).toBe(false);

    const mounted = count.commits;
    map.setKeyVisibility("parking", true);
    map.setKeyVisibility("parking", true);

    expect(parking().checked).toBe(true);
    expect(count.commits - mounted).toBe(1);
  });

  test("a gesture that crosses no threshold costs the panel nothing, frames and settle alike", () => {
    // The control beside the hot-path budget: no frame moved the note and the settle is no
    // change of what the map draws, so the panel is not rendered at all.
    const { map, renders, settle, zoomTo } = fakeMap({ drawn: ["poi_food"], zoom: 14 });
    const count = counted(map, <PoiPanel minZoom={12} />);

    const mounted = count.commits;
    const rendered = renders();
    const FRAMES = 30;
    for (let frame = 1; frame <= FRAMES; frame += 1) {
      zoomTo(14 + frame / 10);
    }
    settle();

    expect(count.commits - mounted, "re-renders for a gesture that crosses nothing").toBe(0);
    expect(renders() - rendered).toBe(0);
  });

  test("hot-path budget zoom-threshold: a zoom sweep from 10 to 16 in tenths driven one jumpTo per frame re-renders the panel at most ZOOM_THRESHOLD_BUDGET times", () => {
    // Every frame of this sweep is a settle too, and none of them changes what the map draws
    // or shows: the one render is the crossing.
    const { jumpTo, map } = fakeMap({ zoom: 10 });
    const count = counted(map, <PoiPanel minZoom={12} />);

    expect(screen.getByText("Zoom in to see points of interest.")).toBeTruthy();

    const mounted = count.commits;
    const FRAMES = 60;
    for (let frame = 1; frame <= FRAMES; frame += 1) {
      jumpTo({ zoom: 10 + frame / 10 });
    }

    expect(
      count.commits - mounted,
      `${count.commits - mounted} re-renders for ${FRAMES} jumpTo frames and one crossing`,
    ).toBeLessThanOrEqual(ZOOM_THRESHOLD_BUDGET);
    expect(screen.queryByText("Zoom in to see points of interest.")).toBeNull();
  });

  test("a pan driven one jumpTo per frame costs the panel nothing, and an overlay mounted during it costs one render", () => {
    const { jumpTo, map, mountOverlay } = fakeMap({ drawn: ["poi_food"], zoom: 14 });
    const count = counted(map, <PoiPanel minZoom={12} />);

    const mounted = count.commits;
    const FRAMES = 60;
    for (let frame = 1; frame <= FRAMES; frame += 1) {
      jumpTo({ center: [frame / 1000, 0] });
    }

    expect(count.commits - mounted, "re-renders for frames that change no answer").toBe(0);

    mountOverlay(["parking"]);
    jumpTo({ center: [0.061, 0] });
    jumpTo({ center: [0.062, 0] });

    expect(count.commits - mounted, "re-renders once the map draws another concept").toBe(1);
    expect(screen.queryByRole("checkbox", { name: "parking" })).not.toBeNull();
  });

  test("a resize, which settles the camera where it stood, costs the panel nothing", () => {
    const { jumpTo: resize, map } = fakeMap();
    const count = counted(map, <PoiPanel />);

    const mounted = count.commits;
    for (let observation = 1; observation <= 60; observation += 1) {
      resize();
    }

    expect(count.commits - mounted).toBe(0);
  });

  test("holds one listener for the map's changes and one for its frames, and releases both when it unmounts", () => {
    const { map, subscribed } = fakeMap();
    const { unmount } = render(withMap(map, <PoiPanel />));

    expect(subscribed()).toEqual({ displaychange: 1, move: 1, moveend: 0 });

    unmount();

    expect(subscribed()).toEqual({ displaychange: 0, move: 0, moveend: 0 });
  });

  test("lists a second map's concepts in the render that carries it", () => {
    const first = fakeMap({ drawn: ["parking"] });
    const second = fakeMap({ drawn: ["poi_food"] });
    const { rerender } = render(withMap(first.map, <PoiPanel />));

    rerender(withMap(second.map, <PoiPanel />));

    expect(screen.queryByRole("checkbox", { name: "parking" })).toBeNull();
    expect(screen.queryByRole("checkbox", { name: "poi_food" })).not.toBeNull();
    expect(first.subscribed().displaychange).toBe(0);
  });

  test("labels a concept named after an inherited property by its key", () => {
    // The keys are the manifest's, so a bare index into `labels` would read `constructor` off
    // the prototype and hand the row a function for a label.
    const { map } = fakeMap({ drawn: ["constructor"] });
    render(withMap(map, <PoiPanel labels={{ parking: "Parking" }} />));

    expect(screen.queryByRole("checkbox", { name: "constructor" })).not.toBeNull();
  });
});
