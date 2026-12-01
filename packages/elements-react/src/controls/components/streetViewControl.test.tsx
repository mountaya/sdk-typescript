// @vitest-environment happy-dom

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { LineString } from "geojson";
import { type ReactNode, useState } from "react";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";

import { type Camera, LayerRank, type MountayaMap } from "@mountaya/elements";
import { STREETVIEW_MIN_ZOOM } from "@mountaya/elements/layers";

import { MountayaElementsProvider } from "../../headless/providers/MountayaElementsProvider.js";
import { elementsTokens } from "../../theme/rules/tokens.js";
import { StreetViewControl } from "./StreetViewControl.js";

/**
 * Dragging the pegman onto the map.
 *
 * Two things are held here above all: the coverage raster and the corridor band come down on
 * EVERY path that ends a drag, and the corridor gate runs before the coverage check, which is
 * a billed request against the application's own key.
 */

const google = vi.hoisted(() => ({ getPanorama: vi.fn() }));

/**
 * How often the handle has rendered: `<ControlTooltip>` is rendered by each render of the
 * control and memoizes nothing, so counting it counts the control, whatever asked for the render
 * (its own state, a camera answer or a context).
 */
const tooltipRenders = vi.hoisted(() => ({ count: 0 }));

vi.mock("../../primitives/components/ControlTooltip.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../primitives/components/ControlTooltip.js")>();
  const Counted = (props: Parameters<typeof actual.ControlTooltip>[0]) => {
    tooltipRenders.count += 1;

    return <actual.ControlTooltip {...props} />;
  };

  return { ...actual, ControlTooltip: Counted };
});

/** What Google's service rejects with for a point it holds no panorama near. */
const noPanorama = (): Error =>
  Object.assign(new Error("No panorama found."), { code: "ZERO_RESULTS" });

vi.mock("@googlemaps/js-api-loader", () => ({
  importLibrary: async () => ({
    StreetViewService: class {
      getPanorama = google.getPanorama;
    },
  }),
  setOptions: () => undefined,
}));

const route: LineString = {
  coordinates: [
    [6.86, 45.83],
    [6.87, 45.84],
  ],
  type: "LineString",
};

/**
 * The re-renders one sweep of the zoom may cost the handle: one per crossing of its threshold.
 *
 * The handle reads the zoom to decide one thing, whether a drop can be aimed from here. A pinch
 * moves the zoom on every rendered frame and moves that answer once, and the handle sits in the
 * control stack, so a redraw per frame is a redraw of map chrome through the whole gesture.
 */
const ZOOM_SWEEP_RENDER_BUDGET = 1;

/** Where a map's container sits in the viewport, as `getBoundingClientRect` answers it. */
interface ContainerRect {
  readonly height: number;
  readonly left: number;
  readonly top: number;
  readonly width: number;
}

const fakeMap = (zoom = 15, rect: ContainerRect = { height: 600, left: 0, top: 0, width: 800 }) => {
  const listeners: ((camera: Camera) => void)[] = [];
  const coverage: boolean[] = [];
  const layers: { id: string; paint: Record<string, unknown>; rank: LayerRank }[] = [];
  const removed: string[] = [];
  const visibility: [string, boolean][] = [];
  let camera: Camera = { bearing: 0, center: [6.86, 45.83], pitch: 0, zoom };

  const map = {
    addLayer: (layer: { id: string; paint: Record<string, unknown> }, rank: LayerRank) =>
      layers.push({ id: layer.id, paint: layer.paint, rank }),
    getCamera: () => camera,
    on: (_event: string, listener: (next: Camera) => void) => {
      listeners.push(listener);

      return () => listeners.splice(listeners.indexOf(listener), 1);
    },
    raw: {
      getContainer: () => ({ getBoundingClientRect: () => rect }),
    },
    removeLayer: (id: string) => removed.push(id),
    setLayerVisibility: (id: string, visible: boolean) => visibility.push([id, visible]),
    setStreetviewCoverage: (visible: boolean) => coverage.push(visible),
    // The drop is unprojected against the container rect, so a stable stand-in is enough to
    // tell "this pixel" from "that pixel".
    unproject: (point: [number, number]): [number, number] => [point[0] / 100, point[1] / 100],
  };

  const zoomTo = (next: number) => {
    camera = { ...camera, zoom: next };
    act(() => {
      for (const listener of [...listeners]) {
        listener(camera);
      }
    });
  };

  // A stand-in for the facade: it holds the members these cases reach and no other.
  return { coverage, layers, map: map as unknown as MountayaMap, removed, visibility, zoomTo };
};

const withMap = (map: MountayaMap | null, children: ReactNode) => (
  <MountayaElementsProvider map={map}>{children}</MountayaElementsProvider>
);

const handle = () => screen.getByRole("button", { name: "Street View" });

/** Presses the handle and moves it past the distance a press may travel, which lifts it. */
const grab = (at: [number, number] = [100, 200]) => {
  fireEvent.pointerDown(handle(), { clientX: at[0], clientY: at[1], pointerId: 1 });
  fireEvent.pointerMove(handle(), { clientX: at[0] + 10, clientY: at[1], pointerId: 1 });
};

const release = (at: [number, number]) => {
  fireEvent.pointerUp(handle(), { clientX: at[0], clientY: at[1], pointerId: 1 });
};

afterEach(() => {
  cleanup();
  google.getPanorama.mockReset();
});

describe("StreetViewControl", () => {
  test("renders nothing with neither a key nor a drop handler", () => {
    // The default pipeline ends in a coverage check that needs a key, so without one the
    // handle would be a control whose every drag ends in silence.
    const { map } = fakeMap();
    const { container } = render(withMap(map, <StreetViewControl onOpen={vi.fn()} />));

    expect(container.querySelector(".mtya-pegman")).toBeNull();
  });

  test("renders with a drop handler and no key at all", () => {
    // An application answering for the drop itself never reaches Google, so a key it does not
    // hold is not a reason to withhold the control.
    const { map } = fakeMap();
    render(withMap(map, <StreetViewControl onDrop={() => true} />));

    expect(handle()).toBeTruthy();
  });

  test("names the gesture for a reader who cannot see the handle lift", () => {
    const { map } = fakeMap();
    render(withMap(map, <StreetViewControl onDrop={() => true} />));

    const described = handle().getAttribute("aria-describedby");
    expect(described).toBeTruthy();
    expect(document.getElementById(described ?? "")?.textContent).toBe(
      "Drag onto the map to open Street View there, or press to look around the map's centre.",
    );
  });

  test("is inert below the zoom a drop can be aimed from", () => {
    // Google's coverage tiles are too coarse at country scale to aim at, so a drop from there
    // could never resolve to a place the user meant.
    const { coverage, map } = fakeMap(6);
    render(withMap(map, <StreetViewControl minZoom={13} onDrop={() => true} />));

    expect(handle().getAttribute("aria-disabled")).toBe("true");

    grab();

    expect(handle().getAttribute("data-dragging")).toBeNull();
    expect(coverage).toEqual([]);
  });

  test("looks inert and refuses the grab in its cursor below that zoom", () => {
    // A CSS assertion: happy-dom applies no stylesheet. The handle stays focusable so its
    // tooltip can say why, which is why it is `aria-disabled` rather than `disabled`, and the
    // sheet's `:disabled` rule never reaches it. Unstyled, it keeps its colours and its grab
    // cursor, and reads as a control that should work until the drag fails. The fade is on
    // what the handle holds rather than on its colour, which artwork an application slots in
    // does not take.
    const sheet = readFileSync(join(import.meta.dirname, "..", "..", "styles.css"), "utf8").replace(
      /\/\*[\s\S]*?\*\//g,
      "",
    );
    const declarationsFor = (selector: string): string =>
      [...sheet.matchAll(/([^{}]+)\{([^}]*)\}/g)]
        .filter(([, rule = ""]) => rule.split(",").some((part) => part.trim() === selector))
        .map(([, , declarations = ""]) => declarations)
        .join("\n");

    expect(declarationsFor('.mtya-pegman[aria-disabled="true"]')).toMatch(/cursor:\s*not-allowed/);

    const held = declarationsFor('.mtya-pegman[aria-disabled="true"] > *');
    expect(held).toMatch(/filter:\s*grayscale\(1\)/);
    expect(held).toMatch(/opacity:\s*0?\.\d+/);
  });

  test("says why it is inert, rather than only looking dim", () => {
    const { map } = fakeMap(6);
    render(withMap(map, <StreetViewControl minZoom={13} onDrop={() => true} />));

    fireEvent.focus(handle());

    expect(screen.getByRole("tooltip").textContent).toContain("Zoom in to drop the pegman.");
  });

  test("a grab shows the coverage raster and lifts a ghost", () => {
    const { coverage, map } = fakeMap();
    const { container } = render(withMap(map, <StreetViewControl onDrop={() => true} />));

    grab();

    expect(coverage).toEqual([true]);
    expect(handle().getAttribute("data-dragging")).toBe("true");
    expect(container.querySelector(".mtya-pegman-ghost")).toBeTruthy();
  });

  test("onDragStart and onDragEnd suppress the coverage raster entirely", () => {
    const { coverage, map } = fakeMap();
    const onDragEnd = vi.fn();
    const onDragStart = vi.fn();
    render(
      withMap(
        map,
        <StreetViewControl onDragEnd={onDragEnd} onDragStart={onDragStart} onDrop={() => true} />,
      ),
    );

    grab();
    release([100, 200]);

    expect(onDragStart).toHaveBeenCalledTimes(1);
    expect(onDragEnd).toHaveBeenCalledTimes(1);
    expect(coverage).toEqual([]);
  });

  test("the drag overrides make the handle live with no map at all", () => {
    // The presentational mode, and the pair is what it takes here where every other control
    // in the set needs only its one handler. There is no zoom to read without a map, so what
    // decides is whether the drag has been taken over, and taking it over means answering
    // for both ends of it, because nothing else will take the ghost down.
    const onDragEnd = vi.fn();
    const onDragStart = vi.fn();
    const onDrop = vi.fn(() => true);
    render(
      withMap(
        null,
        <StreetViewControl onDragEnd={onDragEnd} onDragStart={onDragStart} onDrop={onDrop} />,
      ),
    );

    expect(handle().getAttribute("aria-disabled")).toBe("false");

    grab();
    release([100, 200]);

    expect(onDragStart).toHaveBeenCalledTimes(1);
    expect(onDragEnd).toHaveBeenCalledTimes(1);
    // The drop is the half a map owns: unprojecting a screen point into a coordinate is the
    // canvas's own measurement, so a mapless release ends the drag and resolves nothing.
    expect(onDrop).not.toHaveBeenCalled();
  });

  test("a mapless handle with no drag override stays inert", () => {
    // The other half of the rule above. `onDrop` alone answers for a drop that can never be
    // aimed, so it is not what makes the handle live.
    render(withMap(null, <StreetViewControl onDrop={() => true} />));

    expect(handle().getAttribute("aria-disabled")).toBe("true");

    grab();

    expect(handle().getAttribute("data-dragging")).toBeNull();
  });

  test("a pointer cancel ends the drag, so nothing is left showing", () => {
    // A touch interruption or an OS gesture takeover fires no pointer-up at all, so without
    // this the coverage raster sticks on and the ghost freezes where it was.
    const { coverage, map } = fakeMap();
    const { container } = render(withMap(map, <StreetViewControl onDrop={() => true} />));

    grab();
    fireEvent.pointerCancel(handle(), { pointerId: 1 });

    expect(coverage).toEqual([true, false]);
    expect(container.querySelector(".mtya-pegman-ghost")).toBeNull();
  });

  test("a zoom falling below the threshold mid-drag ends the drag", () => {
    // The handle disables under the cursor, so no pointer-up may ever arrive, and a drop from
    // a view where the control is disabled must not resolve.
    const { coverage, map, zoomTo } = fakeMap();
    render(withMap(map, <StreetViewControl minZoom={13} onDrop={() => true} />));

    grab();
    zoomTo(8);

    expect(coverage).toEqual([true, false]);
    expect(handle().getAttribute("data-dragging")).toBeNull();
  });

  test("the handle comes alive in the frame the zoom reaches the threshold", () => {
    // Mid-gesture, not at the settle: a handle told only once the camera rests would stay
    // dimmed through the whole of the pinch that brought the map close enough to aim from.
    const { map, zoomTo } = fakeMap(12.4);
    render(withMap(map, <StreetViewControl minZoom={13} onDrop={() => true} />));

    expect(handle().getAttribute("aria-disabled")).toBe("true");

    zoomTo(13);

    expect(handle().getAttribute("aria-disabled")).toBe("false");
  });

  test("with no threshold of its own the handle comes alive at the published Street View zoom", () => {
    // The default is the constant every surface that names a precise place reads, so a surface
    // that offers Street View beside the pegman answers at the same zoom.
    const { map, zoomTo } = fakeMap(STREETVIEW_MIN_ZOOM - 0.1);
    render(withMap(map, <StreetViewControl onDrop={() => true} />));

    expect(handle().getAttribute("aria-disabled")).toBe("true");

    zoomTo(STREETVIEW_MIN_ZOOM);

    expect(handle().getAttribute("aria-disabled")).toBe("false");
  });

  test("a zoom sweep from 10 to 16 in tenths re-renders the handle once, at the crossing", () => {
    const { map, zoomTo } = fakeMap(10);
    render(withMap(map, <StreetViewControl minZoom={13} onDrop={() => true} />));

    expect(handle().getAttribute("aria-disabled")).toBe("true");

    const mounted = tooltipRenders.count;
    const FRAMES = 60;
    for (let frame = 1; frame <= FRAMES; frame += 1) {
      zoomTo(10 + frame / 10);
    }

    expect(
      tooltipRenders.count - mounted,
      `${tooltipRenders.count - mounted} re-renders for ${FRAMES} zoom frames and one crossing`,
    ).toBeLessThanOrEqual(ZOOM_SWEEP_RENDER_BUDGET);
    // And the one crossing was still drawn, so the budget was not met by ignoring the camera.
    expect(handle().getAttribute("aria-disabled")).toBe("false");
  });

  test("a provider that restates the same tokens at each render re-renders the handle never", () => {
    const { map } = fakeMap();

    // The control is one element across the host's renders, as a host's child is, so a render
    // of it is one a context asked for.
    const Host = ({ children }: { readonly children: ReactNode }) => {
      const [pass, setPass] = useState(0);

      return (
        <>
          <button onClick={() => setPass(pass + 1)} type="button">
            bump
          </button>
          <MountayaElementsProvider map={map} tokens={{ "--mtya-accent": "#e9501e" }}>
            {children}
          </MountayaElementsProvider>
        </>
      );
    };

    render(
      <Host>
        <StreetViewControl onDrop={() => true} />
      </Host>,
    );
    const mounted = tooltipRenders.count;

    for (let pass = 0; pass < 5; pass += 1) {
      fireEvent.click(screen.getByRole("button", { name: "bump" }));
    }

    expect(tooltipRenders.count - mounted).toBe(0);
  });

  test("a drop past the edge of the map is discarded rather than clamped", () => {
    // There is nothing to look at past the edge, and clamping would open a panorama at a place
    // the user did not aim at.
    const { map } = fakeMap();
    const onDrop = vi.fn(() => true);
    render(withMap(map, <StreetViewControl onDrop={onDrop} />));

    grab();
    release([2_000, 200]);

    expect(onDrop).not.toHaveBeenCalled();
  });

  test("on a page that holds two maps, a drop is measured from the container of the handle's own map", () => {
    // Two studios side by side, each marking its root the same way. The handle asks its own
    // map for its container and queries the document for nothing, so the second handle never
    // measures from the first root on the page.
    const left = fakeMap(15, { height: 600, left: 0, top: 0, width: 800 });
    const right = fakeMap(15, { height: 600, left: 900, top: 50, width: 800 });
    const onLeftDrop = vi.fn(() => true);
    const onRightDrop = vi.fn(() => true);
    render(
      <>
        <div data-studio-root="">
          {withMap(left.map, <StreetViewControl onDrop={onLeftDrop} />)}
        </div>
        <div data-studio-root="">
          {withMap(right.map, <StreetViewControl onDrop={onRightDrop} />)}
        </div>
      </>,
    );
    const [, rightHandle] = screen.getAllByRole("button", { name: "Street View" });
    if (rightHandle === undefined) {
      throw new Error("The page mounted no second handle.");
    }

    fireEvent.pointerDown(rightHandle, { clientX: 100, clientY: 200, pointerId: 1 });
    fireEvent.pointerUp(rightHandle, { clientX: 1_300, clientY: 350, pointerId: 1 });

    // 400 by 300 inside the right map's container. Measured from the left one it would be
    // 1300 by 350, past its edge, and the drop would be discarded.
    expect(onRightDrop).toHaveBeenCalledExactlyOnceWith([4, 3]);
    expect(onLeftDrop).not.toHaveBeenCalled();
  });

  test("onDrop takes the unprojected point and suppresses the whole pipeline", () => {
    const { map } = fakeMap();
    const onDrop = vi.fn(() => true);
    render(withMap(map, <StreetViewControl googleMapsApiKey="key" onDrop={onDrop} />));

    grab();
    release([400, 300]);

    expect(onDrop).toHaveBeenCalledWith([4, 3]);
    expect(google.getPanorama).not.toHaveBeenCalled();
  });

  test("a refused drop bounces, and says nothing when the reason was not ours", () => {
    const { map } = fakeMap();
    render(withMap(map, <StreetViewControl onDrop={() => false} />));

    grab();
    release([400, 300]);

    expect(handle().getAttribute("data-bouncing")).toBe("true");
    expect(screen.queryByRole("status")).toBeNull();
  });

  test("an off-corridor drop is refused before any billable check is made", () => {
    // The gate runs first, always: a visitor roaming a shared Maps key across the globe is the
    // failure mode the corridor exists to prevent, and it costs money per drop.
    const { map } = fakeMap();
    const onUnavailable = vi.fn();
    render(
      withMap(
        map,
        <StreetViewControl
          bounds={{ lines: [route], radiusMeters: 50 }}
          googleMapsApiKey="key"
          onOpen={vi.fn()}
          onUnavailable={onUnavailable}
        />,
      ),
    );

    grab();
    release([400, 300]);

    expect(google.getPanorama).not.toHaveBeenCalled();
    expect(onUnavailable).toHaveBeenCalledWith("outsideRoute");
    expect(screen.getByRole("status").textContent).toContain(
      "Drop the pegman on the highlighted itinerary.",
    );
  });

  test("a bounded drag draws the corridor at its own rank and hides it on release", () => {
    const { layers, map, visibility } = fakeMap();
    render(
      withMap(
        map,
        <StreetViewControl
          bounds={{ lines: [route], radiusMeters: 50 }}
          googleMapsApiKey="key"
          onOpen={vi.fn()}
        />,
      ),
    );

    grab();

    expect(layers).toHaveLength(1);
    expect(layers[0]?.rank).toBe(LayerRank.STREETVIEW_CORRIDOR);

    release([400, 300]);

    expect(visibility).toEqual([[layers[0]?.id, false]]);
  });

  test("a press that does not move opens Street View at the map's centre", async () => {
    // The single-pointer form of the drop: a reader who cannot drag presses the handle and looks
    // around the place the map is centred on, through the same gate and the same check.
    const { map } = fakeMap();
    const onOpen = vi.fn();
    google.getPanorama.mockResolvedValue({});
    render(withMap(map, <StreetViewControl googleMapsApiKey="key" onOpen={onOpen} />));

    fireEvent.pointerDown(handle(), { clientX: 100, clientY: 200, pointerId: 1 });
    release([100, 200]);
    fireEvent.click(handle(), { detail: 1 });

    await waitFor(() => expect(onOpen).toHaveBeenCalledExactlyOnceWith([6.86, 45.83]));
  });

  test("Enter or Space on the handle opens Street View at the map's centre", () => {
    const { map } = fakeMap();
    const onDrop = vi.fn(() => true);
    render(withMap(map, <StreetViewControl onDrop={onDrop} />));

    // A keyboard press of a button is a click with no pointer before it.
    fireEvent.click(handle(), { detail: 0 });

    expect(onDrop).toHaveBeenCalledExactlyOnceWith([6.86, 45.83]);
  });

  test("a press below the zoom a drop can be aimed from opens nothing", () => {
    const { map } = fakeMap(10);
    const onDrop = vi.fn(() => true);
    render(withMap(map, <StreetViewControl minZoom={13} onDrop={onDrop} />));

    fireEvent.click(handle(), { detail: 0 });

    expect(onDrop).not.toHaveBeenCalled();
  });

  test("a drag that moved resolves its drop once, and its click opens nothing more", () => {
    const { map } = fakeMap();
    const onDrop = vi.fn(() => true);
    render(withMap(map, <StreetViewControl onDrop={onDrop} />));

    grab([100, 200]);
    release([400, 300]);
    fireEvent.click(handle(), { detail: 1 });

    expect(onDrop).toHaveBeenCalledExactlyOnceWith([4, 3]);
  });

  test("Escape while the handle is held ends the drag and opens nothing", () => {
    const { coverage, map } = fakeMap();
    const onDrop = vi.fn(() => true);
    const { container } = render(withMap(map, <StreetViewControl onDrop={onDrop} />));

    grab([100, 200]);
    fireEvent.keyDown(document, { key: "Escape" });

    expect(coverage).toEqual([true, false]);
    expect(container.querySelector(".mtya-pegman-ghost")).toBeNull();

    release([400, 300]);
    fireEvent.click(handle(), { detail: 1 });

    expect(onDrop).not.toHaveBeenCalled();
  });

  test("a bounds object restated with the same lines adds the band once across two drags", () => {
    // A host writes `bounds` inline, a new object at each render around the same lines.
    const { layers, map } = fakeMap();
    const lines = [route];
    const { rerender } = render(
      withMap(
        map,
        <StreetViewControl
          bounds={{ lines, radiusMeters: 50 }}
          googleMapsApiKey="key"
          onOpen={vi.fn()}
        />,
      ),
    );

    grab();
    release([2_000, 200]);
    rerender(
      withMap(
        map,
        <StreetViewControl
          bounds={{ lines, radiusMeters: 50 }}
          googleMapsApiKey="key"
          onOpen={vi.fn()}
        />,
      ),
    );
    grab();
    release([2_000, 200]);

    expect(layers).toHaveLength(1);
  });

  test("the corridor is drawn in the provider's accent", () => {
    const { layers, map } = fakeMap();
    render(
      <MountayaElementsProvider map={map} tokens={{ "--mtya-accent": "#e9501e" }}>
        <StreetViewControl
          bounds={{ lines: [route], radiusMeters: 50 }}
          googleMapsApiKey="key"
          onOpen={vi.fn()}
        />
      </MountayaElementsProvider>,
    );

    grab();

    expect(layers[0]?.paint["line-color"]).toBe("#e9501e");
  });

  test("the corridor is drawn in an accent the control's own style sets", () => {
    const { layers, map } = fakeMap();
    render(
      withMap(
        map,
        <StreetViewControl
          bounds={{ lines: [route], radiusMeters: 50 }}
          googleMapsApiKey="key"
          onOpen={vi.fn()}
          style={{ "--mtya-accent": "#2b8a3e" }}
        />,
      ),
    );

    grab();

    expect(layers[0]?.paint["line-color"]).toBe("#2b8a3e");
  });

  test("an accent MapLibre cannot parse draws the corridor in the default accent", () => {
    const { layers, map } = fakeMap();
    render(
      <MountayaElementsProvider map={map} tokens={{ "--mtya-accent": "var(--brand)" }}>
        <StreetViewControl
          bounds={{ lines: [route], radiusMeters: 50 }}
          googleMapsApiKey="key"
          onOpen={vi.fn()}
        />
      </MountayaElementsProvider>,
    );

    grab();

    expect(layers[0]?.paint["line-color"]).toBe(elementsTokens["--mtya-accent"]);
  });

  test("two controls over one map draw two bands", () => {
    const { layers, map } = fakeMap();
    render(
      withMap(
        map,
        <>
          <StreetViewControl
            bounds={{ lines: [route], radiusMeters: 50 }}
            googleMapsApiKey="key"
            onOpen={vi.fn()}
          />
          <StreetViewControl
            bounds={{ lines: [route], radiusMeters: 80 }}
            googleMapsApiKey="key"
            onOpen={vi.fn()}
          />
        </>,
      ),
    );
    const [first, second] = screen.getAllByRole("button", { name: "Street View" });
    for (const target of [first, second]) {
      if (target === undefined) {
        throw new Error("two handles expected");
      }
      fireEvent.pointerDown(target, { clientX: 100, clientY: 200, pointerId: 1 });
      fireEvent.pointerMove(target, { clientX: 120, clientY: 200, pointerId: 1 });
      fireEvent.pointerUp(target, { clientX: 2_000, clientY: 200, pointerId: 1 });
    }

    expect(layers).toHaveLength(2);
    expect(new Set(layers.map((layer) => layer.id)).size).toBe(2);
  });

  test("a press that does not move puts up no coverage raster and tells no drag", () => {
    const { coverage, layers, map } = fakeMap();
    const onDragStart = vi.fn();
    const onDragEnd = vi.fn();
    render(
      withMap(
        map,
        <>
          <StreetViewControl
            bounds={{ lines: [route], radiusMeters: 50 }}
            googleMapsApiKey="key"
            onOpen={vi.fn()}
          />
          <StreetViewControl
            googleMapsApiKey="key"
            onDragEnd={onDragEnd}
            onDragStart={onDragStart}
            onOpen={vi.fn()}
          />
        </>,
      ),
    );

    for (const target of screen.getAllByRole("button", { name: "Street View" })) {
      fireEvent.pointerDown(target, { clientX: 100, clientY: 200, pointerId: 1 });
      fireEvent.pointerUp(target, { clientX: 101, clientY: 200, pointerId: 1 });
    }

    expect(coverage).toEqual([]);
    expect(layers).toEqual([]);
    expect(onDragStart).not.toHaveBeenCalled();
    expect(onDragEnd).not.toHaveBeenCalled();
  });

  test("Escape that ends a drag reaches no handler of the host", () => {
    const { map } = fakeMap();
    const hostEscape = vi.fn();
    document.addEventListener("keydown", hostEscape);
    try {
      render(withMap(map, <StreetViewControl googleMapsApiKey="key" onOpen={vi.fn()} />));

      grab();
      fireEvent.keyDown(document.body, { key: "Escape" });
      fireEvent.keyDown(document.body, { key: "Escape" });
    } finally {
      document.removeEventListener("keydown", hostEscape);
    }

    // The first press ended the drag and was the control's; the second found no drag open.
    expect(hostEscape).toHaveBeenCalledTimes(1);
  });

  test("a coverage check Google refuses is reported to onError, and the drop bounces", async () => {
    const { map } = fakeMap();
    const onError = vi.fn();
    const refusal = Object.assign(new Error("The request was denied."), { code: "UNKNOWN_ERROR" });
    google.getPanorama.mockRejectedValue(refusal);
    render(
      withMap(map, <StreetViewControl googleMapsApiKey="key" onError={onError} onOpen={vi.fn()} />),
    );

    grab();
    release([400, 300]);

    await waitFor(() => expect(onError).toHaveBeenCalledExactlyOnceWith(refusal));
    expect(handle().getAttribute("data-bouncing")).toBe("true");
  });

  test("a covered drop hands the point to onOpen", async () => {
    const { map } = fakeMap();
    const onOpen = vi.fn();
    google.getPanorama.mockResolvedValue({});
    render(withMap(map, <StreetViewControl googleMapsApiKey="key" onOpen={onOpen} />));

    grab();
    release([400, 300]);

    await waitFor(() => expect(onOpen).toHaveBeenCalledWith([4, 3]));
  });

  test("an uncovered drop bounces and says so", async () => {
    // getPanorama rejects when there is no panorama within the radius. That is the answer, not
    // a failure, and it is the one the whole control is asking for.
    const { map } = fakeMap();
    const onOpen = vi.fn();
    const onUnavailable = vi.fn();
    google.getPanorama.mockRejectedValue(noPanorama());
    render(
      withMap(
        map,
        <StreetViewControl googleMapsApiKey="key" onOpen={onOpen} onUnavailable={onUnavailable} />,
      ),
    );

    grab();
    release([400, 300]);

    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toContain(
        "Street View is not available here.",
      ),
    );
    expect(onOpen).not.toHaveBeenCalled();
    expect(onUnavailable).toHaveBeenCalledWith("unavailable");
  });
});

/** A coverage check a test answers by hand, so two can be answered in either order. */
const deferredPanoramas = () => {
  const answers: { cover: () => void; miss: () => void }[] = [];
  google.getPanorama.mockImplementation(
    () =>
      new Promise((cover, miss) => {
        answers.push({ cover: () => cover({}), miss: () => miss(noPanorama()) });
      }),
  );

  return answers;
};

/** Lets the loader's awaits and a check's answer run through. */
const settle = async () => {
  await act(async () => {});
};

describe("a coverage answer belongs to the drop that asked for it", () => {
  test("two drops answered in reverse order open the second point, once", async () => {
    // The first check of a page waits on Google's script with nothing to show for it, which is
    // when a reader drops again. Both checks then answer, in Google's order.
    const { map } = fakeMap();
    const onOpen = vi.fn();
    const answers = deferredPanoramas();
    render(withMap(map, <StreetViewControl googleMapsApiKey="key" onOpen={onOpen} />));

    grab();
    release([400, 300]);
    await settle();
    grab();
    release([500, 100]);
    await settle();
    expect(answers).toHaveLength(2);

    answers[1]?.cover();
    await settle();
    answers[0]?.cover();
    await settle();

    expect(onOpen).toHaveBeenCalledExactlyOnceWith([5, 1]);
  });

  test("a stale miss neither bounces the handle nor reports", async () => {
    const { map } = fakeMap();
    const onUnavailable = vi.fn();
    const answers = deferredPanoramas();
    render(
      withMap(
        map,
        <StreetViewControl googleMapsApiKey="key" onOpen={vi.fn()} onUnavailable={onUnavailable} />,
      ),
    );

    grab();
    release([400, 300]);
    await settle();
    grab();
    release([500, 100]);
    await settle();

    answers[0]?.miss();
    await settle();

    expect(onUnavailable).not.toHaveBeenCalled();
    expect(handle().getAttribute("data-bouncing")).toBeNull();
  });

  test("an answer that lands after the control unmounted calls nothing", async () => {
    const { map } = fakeMap();
    const onOpen = vi.fn();
    const onUnavailable = vi.fn();
    const answers = deferredPanoramas();
    const view = render(
      withMap(
        map,
        <StreetViewControl googleMapsApiKey="key" onOpen={onOpen} onUnavailable={onUnavailable} />,
      ),
    );

    grab();
    release([400, 300]);
    await settle();
    view.unmount();
    answers[0]?.cover();
    await settle();

    expect(onOpen).not.toHaveBeenCalled();
    expect(onUnavailable).not.toHaveBeenCalled();
  });

  test("an answer that lands after the control was disabled calls nothing", async () => {
    // A host disables its chrome while an agent drives the map. A panorama opened by a drop made
    // before the lock would be the reader acting under it.
    const { map } = fakeMap();
    const onOpen = vi.fn();
    const answers = deferredPanoramas();
    const view = render(withMap(map, <StreetViewControl googleMapsApiKey="key" onOpen={onOpen} />));

    grab();
    release([400, 300]);
    await settle();
    view.rerender(
      withMap(map, <StreetViewControl disabled googleMapsApiKey="key" onOpen={onOpen} />),
    );
    answers[0]?.cover();
    await settle();

    expect(onOpen).not.toHaveBeenCalled();
  });
});

describe("every end of a drag takes down what the drag put up", () => {
  test("unmounting with the handle held hides the coverage raster and the corridor", () => {
    const { coverage, layers, map, visibility } = fakeMap();
    const view = render(
      withMap(
        map,
        <StreetViewControl bounds={{ lines: [route], radiusMeters: 50 }} onDrop={() => true} />,
      ),
    );

    grab();
    expect(coverage).toEqual([true]);
    view.unmount();

    expect(coverage).toEqual([true, false]);
    // The band goes with the control: removed, or hidden before it is removed.
    expect(layers).toHaveLength(1);
    expect(visibility.every(([, visible]) => !visible)).toBe(true);
  });

  test("unmounting with the handle held tells an application that took the drag over", () => {
    const onDragEnd = vi.fn();
    const view = render(
      withMap(
        null,
        <StreetViewControl onDragEnd={onDragEnd} onDragStart={vi.fn()} onDrop={() => true} />,
      ),
    );

    grab();
    view.unmount();

    expect(onDragEnd).toHaveBeenCalledOnce();
  });

  test("unmounting with no drag open ends none", () => {
    const { coverage, map } = fakeMap();
    const onDragEnd = vi.fn();
    const view = render(
      withMap(map, <StreetViewControl onDragEnd={onDragEnd} onDrop={() => true} />),
    );

    view.unmount();

    expect(onDragEnd).not.toHaveBeenCalled();
    expect(coverage).toEqual([]);
  });

  test("a capture the browser took back ends the drag, and resolves no drop", () => {
    // Another element capturing the pointer, or the handle leaving the layout, takes the capture
    // with no pointer-up and no cancel. The moves stop arriving, so the drag is over.
    const { coverage, map } = fakeMap();
    const onDrop = vi.fn(() => true);
    render(withMap(map, <StreetViewControl onDrop={onDrop} />));

    grab();
    fireEvent.lostPointerCapture(handle(), { pointerId: 1 });

    expect(coverage).toEqual([true, false]);
    expect(handle().getAttribute("data-dragging")).toBeNull();
    expect(onDrop).not.toHaveBeenCalled();
  });

  test("a release still resolves its drop once, though it also gives the capture back", () => {
    const { coverage, map } = fakeMap();
    const onDrop = vi.fn(() => true);
    render(withMap(map, <StreetViewControl onDrop={onDrop} />));

    grab();
    release([400, 300]);
    fireEvent.lostPointerCapture(handle(), { pointerId: 1 });

    expect(onDrop).toHaveBeenCalledExactlyOnceWith([4, 3]);
    expect(coverage).toEqual([true, false]);
  });

  test("only the primary button lifts the handle", () => {
    // A right press opens the browser's menu and a middle press scrolls: neither is a grab, and
    // a drag started by one has no release the handle would hear.
    const { coverage, map } = fakeMap();
    render(withMap(map, <StreetViewControl onDrop={() => true} />));

    fireEvent.pointerDown(handle(), { button: 2, clientX: 100, clientY: 200, pointerId: 1 });

    expect(coverage).toEqual([]);
    expect(handle().getAttribute("data-dragging")).toBeNull();
  });

  test("a key withdrawn with the handle held ends the drag before the handle leaves", () => {
    const { coverage, map } = fakeMap();
    const view = render(
      withMap(map, <StreetViewControl googleMapsApiKey="key" onOpen={vi.fn()} />),
    );

    grab();
    view.rerender(withMap(map, <StreetViewControl onOpen={vi.fn()} />));

    expect(coverage).toEqual([true, false]);
  });

  test("a map the provider replaces with the handle held ends the drag over the map it began on", () => {
    // The raster and the band were put up over the first map, so they come down over it. The
    // aim was taken over a map that is gone, so the release that follows resolves no drop.
    const first = fakeMap();
    const second = fakeMap();
    const onDrop = vi.fn(() => true);
    const control = (
      <StreetViewControl bounds={{ lines: [route], radiusMeters: 50 }} onDrop={onDrop} />
    );
    const view = render(withMap(first.map, control));

    grab();
    expect(first.coverage).toEqual([true]);
    view.rerender(withMap(second.map, control));

    expect(first.coverage).toEqual([true, false]);
    expect(first.removed).toEqual(first.layers.map((layer) => layer.id));
    expect(handle().getAttribute("data-dragging")).toBeNull();

    release([400, 300]);

    expect(onDrop).not.toHaveBeenCalled();
    expect(second.coverage).toEqual([]);
    expect(second.layers).toEqual([]);
  });

  test("a drag begun over the map that replaced another puts up and takes down over that map", () => {
    const first = fakeMap();
    const second = fakeMap();
    const control = <StreetViewControl onDrop={() => true} />;
    const view = render(withMap(first.map, control));
    view.rerender(withMap(second.map, control));

    grab();
    release([400, 300]);

    expect(first.coverage).toEqual([]);
    expect(second.coverage).toEqual([true, false]);
  });
});
