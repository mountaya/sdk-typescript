// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Feature, Geometry, Position } from "geojson";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";

import {
  type MarkerOptions,
  MountayaElementsError,
  MountayaElementsNotFoundError,
  type MountayaMap,
} from "@mountaya/elements";
import type { ItinerarySource } from "@mountaya/elements/data";
import { frElementsStrings } from "@mountaya/elements/i18n/fr";
import {
  buildElevationSeries,
  chainGeometry,
  cumulativeElevation,
  defaultUnits,
  formatElevation,
  formatSlope,
  itinerarySegmentRows,
} from "@mountaya/elements/profile";

import { itineraryFixture, mount, Profile, remount } from "../../../test/itineraryFixture.js";
import { MountayaElementsProvider } from "../../headless/providers/MountayaElementsProvider.js";
import { PROFILE_CURSOR_MARKER_ID } from "../../hooks/useProfileMarker.js";
import { useProfilePlot } from "../providers/profilePlot.js";
import { ItineraryProfile } from "./ItineraryProfile.js";

/** The French a page imported, held at module scope as a host holds it. */
const frenchWords = { fr: frElementsStrings };

/**
 * A map stand-in exposing the parts of the façade an element drives.
 *
 * Typed through the real interface so a rename on `MountayaMap` breaks this rather than
 * leaving the tests asserting against a method that no longer exists. `editMarker` throws on
 * an unknown id in the real façade, and the stand-in reproduces that: it is the reason the
 * hook tracks whether it has already added, and a stand-in that shrugged would hide a
 * regression in exactly that logic.
 *
 * `hover` fires what the real façade emits when its own hit test finds one of our features, so
 * a test drives the map→element direction the way a pointer would.
 */
const fakeMap = () => {
  const calls: string[] = [];
  // Every stretch the emphasis slot was written with, in order.
  const lit: Geometry[] = [];
  const held = new Set<string>();
  const listeners = new Set<(payload: { features: readonly Feature[] }) => void>();

  const map = {
    addMarker: (marker: MarkerOptions) => {
      held.add(marker.id);
      calls.push(`add:${marker.id}:${marker.lngLat.join(",")}`);
    },
    clearEmphasis: () => {
      calls.push("emphasis:clear");
    },
    editMarker: (id: string, patch: Partial<MarkerOptions>) => {
      if (!held.has(id)) {
        throw new MountayaElementsNotFoundError(`No marker is pinned under "${id}".`);
      }

      calls.push(`edit:${id}:${patch.lngLat?.join(",")}`);
    },
    on: (event: string, handler: (payload: { features: readonly Feature[] }) => void) => {
      if (event !== "featurehover") {
        return () => undefined;
      }

      listeners.add(handler);

      return () => listeners.delete(handler);
    },
    removeMarker: (id: string) => {
      held.delete(id);
      calls.push(`remove:${id}`);
    },
    setEmphasis: (feature: Feature | null) => {
      calls.push(`emphasis:${feature === null ? "none" : feature.geometry.type}`);
      if (feature !== null) {
        lit.push(feature.geometry);
      }
    },
  };

  const hover = (features: readonly Feature[]) => {
    for (const listener of listeners) {
      listener({ features });
    }
  };

  return { calls, hover, lit, map: map as unknown as MountayaMap };
};

/** A tile feature carrying the id a drawn itinerary's lines are keyed by. */
const segmentFeature = (id: string): Feature => ({
  geometry: { coordinates: [6, 45], type: "Point" },
  properties: { segment_id: id },
  type: "Feature",
});

const line = (coordinates: Position[]): Geometry => ({ coordinates, type: "LineString" });

/** A climb due north: five vertices 0.001° apart, rising 100 m each step. */
const CLIMB: Position[] = [
  [6, 45.0, 1000],
  [6, 45.001, 1100],
  [6, 45.002, 1200],
  [6, 45.003, 1300],
  [6, 45.004, 1400],
];

const route = line(CLIMB);

const flat2d = line([
  [6, 45.0],
  [6, 45.001],
  [6, 45.002],
]);

/** The transparent rectangles a scrub is quantized into. */
const hitSlices = (container: HTMLElement) =>
  Array.from(container.querySelectorAll(".mtya-profile-hit"));

const chart = () => screen.getByRole("slider");

/** Reads one percentage out of an inline style, so an assertion can carry a tolerance. */
const percent = (element: Element, property: string): number =>
  Number(new RegExp(`${property}:\\s*([\\d.]+)%`).exec(element.getAttribute("style") ?? "")?.[1]);

/**
 * The animation frames a case has asked for and not yet run.
 *
 * `useProfileMarker` coalesces its façade writes onto a frame, so a hover queues the write and
 * returns. The frame is a queue a case runs by hand and never the runtime's own: a real frame
 * arrives when the machine gets to it, and a suite that waits on one settles on real time.
 */
const queuedFrames = new Map<number, FrameRequestCallback>();
let nextFrame = 1;

beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    const handle = nextFrame;
    nextFrame += 1;
    queuedFrames.set(handle, callback);

    return handle;
  });
  vi.stubGlobal("cancelAnimationFrame", (handle: number) => {
    queuedFrames.delete(handle);
  });
});

/**
 * Runs the frame the map pin is written on.
 *
 * Called even where the expectation is that NOTHING happened: an assertion made before the
 * frame would hold whether or not a write was sitting queued behind it.
 */
const frame = () =>
  act(() => {
    const due = [...queuedFrames.values()];
    queuedFrames.clear();

    for (const callback of due) {
      callback(0);
    }
  });

afterEach(() => {
  cleanup();
  queuedFrames.clear();
  vi.unstubAllGlobals();
});

describe("the chart draws without being measured", () => {
  // The trap this whole design exists to avoid, named so it cannot be quietly deleted: happy-dom
  // reports every element as zero-sized, so a chart whose geometry came from getBoundingClientRect
  // renders an empty box, and every assertion below it passes vacuously, because there is nothing
  // to disagree with.
  test("the curve has real coordinates in a fixed unit space", async () => {
    const { container } = await mount(<Profile route={route} />);
    const canvas = container.querySelector(".mtya-profile-canvas");
    expect(canvas?.getAttribute("viewBox")).toBe("0 0 100 100");
    expect(canvas?.getAttribute("preserveAspectRatio")).toBe("none");

    const pairs = container.querySelector(".mtya-profile-line")?.getAttribute("points")?.split(" ");
    expect(pairs).toHaveLength(CLIMB.length);
    for (const pair of pairs ?? []) {
      const [x, y] = pair.split(",").map(Number);
      expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(100);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(100);
    }
  });

  test("the filled area closes against the frame", async () => {
    const { container } = await mount(<Profile route={route} />);
    const path = container.querySelector(".mtya-profile-area")?.getAttribute("d") ?? "";
    expect(path).not.toContain("NaN");
    expect(path.endsWith("Z")).toBe(true);
  });
});

describe("the profile mounts with no map at all", () => {
  // The whole point of the element, and of the package's name. A provider with no `map` prop is a
  // legal tree, which is what the harness mounts when no map is handed to it.
  test("it renders, scrubs and reads with an empty provider", async () => {
    const { container } = await mount(<Profile route={route} />);
    expect(container.querySelector(".mtya-profile-line")).not.toBeNull();

    fireEvent.pointerMove(hitSlices(container)[120] as Element);
    expect(chart().getAttribute("aria-valuetext")).toContain("m");
  });
});

describe("reading the itinerary out of GeoJSON", () => {
  // What a Feature, a FeatureCollection and a nested GeometryCollection each profile to is the
  // maths entry point's contract, and `@mountaya/elements/profile` asserts it directly (see
  // "accepts a bare LineString, a Feature and a FeatureCollection alike"). The element reaches that
  // walker with whatever an itinerary's segments carry rather than with a shape a caller chose, so
  // a second copy of that table here would only restate it.

  test("a 2D itinerary states its distance beside an empty chart", async () => {
    // Not an empty panel: the length is known, and dropping the whole surface would make a
    // layout jump out of an itinerary that merely lacks a third coordinate.
    const { container } = await mount(<Profile route={flat2d} />);
    expect(container.querySelector(".mtya-profile-line")).toBeNull();
    expect(screen.getByText("This itinerary carries no elevation data.")).not.toBeNull();
    expect(screen.getByText("Distance")).not.toBeNull();
    expect(screen.getByText("0.2 km")).not.toBeNull();
  });

  test("a null itinerary keeps the surface rather than collapsing it", async () => {
    const { container } = await mount(<Profile route={null} />);
    expect(container.querySelector(".mtya-profile")).not.toBeNull();
  });
});

describe("hovering reads out the point under the cursor", () => {
  test("a scrub moves the readout and draws a cursor", async () => {
    const { container } = await mount(<Profile route={route} />);
    fireEvent.pointerMove(hitSlices(container)[0] as Element);
    const atStart = chart().getAttribute("aria-valuenow");

    fireEvent.pointerMove(hitSlices(container)[239] as Element);
    expect(Number(chart().getAttribute("aria-valuenow"))).toBeGreaterThan(Number(atStart));
    expect(container.querySelector(".mtya-profile-cursor")).not.toBeNull();
    expect(container.querySelector(".mtya-profile-cursor-dot")).not.toBeNull();
  });

  test("the distance cell follows the cursor and returns on leave", async () => {
    const { container } = await mount(<Profile route={route} />);
    fireEvent.pointerMove(hitSlices(container)[0] as Element);
    expect(screen.getByText("0 km")).not.toBeNull();

    fireEvent.pointerLeave(container.querySelector(".mtya-profile-plot") as Element);
    expect(screen.getByText("0.4 km")).not.toBeNull();
    expect(container.querySelector(".mtya-profile-cursor-dot")).toBeNull();
  });

  test("a disabled profile still draws and reads, but does not scrub", async () => {
    const { container } = await mount(<Profile disabled route={route} />);
    expect(container.querySelector(".mtya-profile-line")).not.toBeNull();
    expect(screen.getByText("0.4 km")).not.toBeNull();
    expect(hitSlices(container)).toHaveLength(0);
    expect(chart().getAttribute("aria-disabled")).toBe("true");
    expect(chart()).toHaveProperty("tabIndex", -1);
  });
});

describe("a profile disabled while a cursor stands", () => {
  test("draws no cursor, on the curve or in the plot, and speaks none", async () => {
    // A host locking its chrome during a save. The handler that would clear the cursor is gone
    // with the scrub, so the cursor has to go with it.
    const { container, rerender } = await mount(<Profile route={route} tooltip />);
    fireEvent.pointerMove(hitSlices(container)[120] as Element);
    expect(container.querySelector(".mtya-profile-cursor-dot")).not.toBeNull();

    await remount(rerender, <Profile disabled route={route} tooltip />);

    expect(container.querySelector(".mtya-profile-cursor-dot")).toBeNull();
    expect(container.querySelector(".mtya-profile-cursor")).toBeNull();
    expect(container.querySelector(".mtya-profile-tooltip")).toBeNull();
    expect(chart().hasAttribute("aria-valuetext")).toBe(false);
  });

  test("states the itinerary's figures again, and takes the pin down", async () => {
    const { calls, map } = fakeMap();
    const { container, rerender } = await mount(<Profile map={map} route={route} />);
    fireEvent.pointerMove(hitSlices(container)[0] as Element);
    await frame();
    expect(screen.getByText("0 km")).not.toBeNull();

    await remount(rerender, <Profile disabled map={map} route={route} />);

    expect(screen.getByText("0.4 km")).not.toBeNull();
    expect(calls).toContain(`remove:${PROFILE_CURSOR_MARKER_ID}`);
  });

  test("shows no cursor once it is enabled again, until the pointer comes back", async () => {
    const { container, rerender } = await mount(<Profile route={route} />);
    fireEvent.pointerMove(hitSlices(container)[120] as Element);
    await remount(rerender, <Profile disabled route={route} />);

    await remount(rerender, <Profile route={route} />);

    expect(container.querySelector(".mtya-profile-cursor-dot")).toBeNull();

    fireEvent.pointerMove(hitSlices(container)[10] as Element);

    expect(container.querySelector(".mtya-profile-cursor-dot")).not.toBeNull();
  });

  test("lights no leg, a stated one included", async () => {
    const legs = [
      { geojson: line(CLIMB.slice(0, 3)), id: "low", name: "Low" },
      { geojson: line(CLIMB.slice(2)), id: "high", name: "High" },
    ];
    const { container, rerender } = await mount(<Profile highlighted="high" legs={legs} />);
    expect(container.querySelector(".mtya-profile-lit")).not.toBeNull();

    await remount(rerender, <Profile disabled highlighted="high" legs={legs} />);

    expect(container.querySelector(".mtya-profile-lit")).toBeNull();
  });

  test("tells the host's onHover that the point is gone", async () => {
    // A host that took the hover over holds the last point it was told, under a marker of its
    // own. The leave that would report the clearing is gone with the scrub, so the disable
    // reports it.
    const seen: (number | null)[] = [];
    const onHover = (point: { readonly index: number } | null) => {
      seen.push(point?.index ?? null);
    };
    const { container, rerender } = await mount(<Profile onHover={onHover} route={route} />);
    fireEvent.pointerMove(hitSlices(container)[120] as Element);

    await remount(rerender, <Profile disabled onHover={onHover} route={route} />);

    expect(seen).toEqual([expect.any(Number), null]);
  });

  test("says nothing to onHover for a disable that finds no cursor", async () => {
    const onHover = vi.fn();
    const { rerender } = await mount(<Profile onHover={onHover} route={route} />);

    await remount(rerender, <Profile disabled onHover={onHover} route={route} />);

    expect(onHover).not.toHaveBeenCalled();
  });
});

describe("default behaviour drives the map", () => {
  test("the first hover adds a pin and the next one edits it", async () => {
    // A second addMarker per pointer move would rebuild the DOM element behind the pin,
    // dropping any popup and restarting its transition on every frame of a scrub.
    const { calls, map } = fakeMap();
    const { container } = await mount(<Profile map={map} route={route} />);
    fireEvent.pointerMove(hitSlices(container)[10] as Element);
    await frame();
    fireEvent.pointerMove(hitSlices(container)[200] as Element);
    await frame();

    // Filtered to the pin's own calls rather than read positionally: a resolved itinerary also
    // lights the leg under the cursor, so `calls` carries the emphasis writes interleaved.
    const pin = calls.filter((call) => call.includes(PROFILE_CURSOR_MARKER_ID));

    expect(pin.filter((call) => call.startsWith("add:"))).toHaveLength(1);
    expect(pin[0]).toContain(PROFILE_CURSOR_MARKER_ID);
    expect(pin[1]?.startsWith("edit:")).toBe(true);
  });

  test("a move inside one bucket touches the map not at all", async () => {
    // Two throttles, and this is the first of them: the quantization drops a move that stayed
    // inside its slice before the hook ever sees a point, so there is nothing to coalesce.
    const { calls, map } = fakeMap();
    const { container } = await mount(<Profile map={map} route={route} />);
    // The pin's own writes: a resolved itinerary also lights the leg under the cursor, and
    // this test is about the pin's throttle rather than about everything the map is told.
    const pin = () => calls.filter((call) => call.includes(PROFILE_CURSOR_MARKER_ID)).length;

    fireEvent.pointerMove(hitSlices(container)[10] as Element);
    await frame();
    const after = pin();
    fireEvent.pointerMove(hitSlices(container)[10] as Element);
    await frame();

    expect(after).toBe(1);
    expect(pin()).toBe(after);
  });

  test("leaving takes the pin down, and so does unmounting", async () => {
    const { calls, map } = fakeMap();
    const { container, unmount } = await mount(<Profile map={map} route={route} />);
    fireEvent.pointerMove(hitSlices(container)[10] as Element);
    await frame();
    fireEvent.pointerLeave(container.querySelector(".mtya-profile-plot") as Element);
    expect(calls).toContain(`remove:${PROFILE_CURSOR_MARKER_ID}`);

    fireEvent.pointerMove(hitSlices(container)[10] as Element);
    await frame();
    unmount();
    expect(calls.filter((call) => call.startsWith("remove:")).length).toBeGreaterThanOrEqual(2);
  });

  test("a caller's own marker id is used instead of the default", async () => {
    const { calls, map } = fakeMap();
    const { container } = await mount(<Profile map={map} markerId="cursor-a" route={route} />);
    fireEvent.pointerMove(hitSlices(container)[10] as Element);
    await frame();

    expect(calls.filter((call) => call.includes("cursor-a"))).not.toHaveLength(0);
  });
});

describe("an on* override suppresses the default entirely", () => {
  test("onHover receives the point and the map is never touched", async () => {
    // Both firing would double every action for an application that routes the cursor through its
    // own mutation surface: it would drive the map AND be told to.
    const { calls, map } = fakeMap();
    const seen: (number | null)[] = [];
    const { container } = await mount(
      <Profile map={map} onHover={(point) => seen.push(point?.index ?? null)} route={route} />,
    );
    fireEvent.pointerMove(hitSlices(container)[120] as Element);
    fireEvent.pointerLeave(container.querySelector(".mtya-profile-plot") as Element);
    await frame();

    expect(seen).toHaveLength(2);
    expect(seen[0]).not.toBeNull();
    expect(seen[1]).toBeNull();
    expect(calls).toEqual([]);
  });

  test("the chart stays interactive under an override", async () => {
    // Suppressed means "your handler decides what happens", not "the element goes inert".
    const { container } = await mount(<Profile onHover={() => undefined} route={route} />);
    fireEvent.pointerMove(hitSlices(container)[120] as Element);
    expect(container.querySelector(".mtya-profile-cursor-dot")).not.toBeNull();
  });

  test("disabled suppresses the map even with no override", async () => {
    const { calls, map } = fakeMap();
    await mount(<Profile disabled map={map} route={route} />);
    await frame();

    expect(calls).toEqual([]);
  });
});

describe("a new itinerary invalidates the cursor", () => {
  test("the pin comes down and the readout resets before anything paints", async () => {
    const { calls, map } = fakeMap();
    const { container, rerender } = await mount(<Profile map={map} route={route} />);
    fireEvent.pointerMove(hitSlices(container)[120] as Element);
    await frame();
    expect(container.querySelector(".mtya-profile-cursor-dot")).not.toBeNull();

    await remount(
      rerender,
      <Profile
        map={map}
        route={line([
          [7, 46.0, 500],
          [7, 46.001, 600],
        ])}
      />,
    );
    expect(container.querySelector(".mtya-profile-cursor-dot")).toBeNull();
    expect(calls).toContain(`remove:${PROFILE_CURSOR_MARKER_ID}`);
  });

  test("tells the host's onHover that the point went with the itinerary it stood on", async () => {
    // No pointer left the chart, so no leave reports it. A host that took the hover over would
    // keep a point of the itinerary that is no longer drawn.
    const seen: (number | null)[] = [];
    const onHover = (point: { readonly index: number } | null) => {
      seen.push(point?.index ?? null);
    };
    const { container, rerender } = await mount(<Profile onHover={onHover} route={route} />);
    fireEvent.pointerMove(hitSlices(container)[120] as Element);

    await remount(
      rerender,
      <Profile
        onHover={onHover}
        route={line([
          [7, 46.0, 500],
          [7, 46.001, 600],
        ])}
      />,
    );

    expect(seen).toEqual([expect.any(Number), null]);
  });
});

describe("markers and bands align to the chart's scale", () => {
  test("a marker at the midpoint lands at the midpoint", async () => {
    await mount(<Profile places={[{ distance: 222.4, id: "col", name: "Col" }]} route={route} />); // Halfway along the itinerary is halfway across the chart, because the pin reads the same
    // profileX the curve was drawn from rather than a constant kept in step by hand.
    const pin = screen.getByRole("button", { name: "Col" });
    expect(percent(pin, "inset-inline-start")).toBeCloseTo(50, 1);
    expect(percent(pin, "inset-block-start")).toBeGreaterThan(0);
  });

  test("a marker beside the itinerary projects onto it, and a distant one does not", async () => {
    const { container } = await mount(
      <Profile
        places={[
          { id: "hut", name: "Hut", lngLat: [6.0002, 45.002] },
          { id: "far", name: "Far", lngLat: [6.5, 45.5] },
        ]}
        route={route}
      />,
    );
    expect(screen.getByRole("button", { name: "Hut" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Far" })).toBeNull();
    expect(container.querySelectorAll(".mtya-profile-waypoint")).toHaveLength(1);
  });

  test("an unlabelled marker and band fall back to the strings contract", async () => {
    await mount(<Profile places={[{ distance: 0, id: "x" }]} route={route} />);
    expect(screen.getByRole("button", { name: "Unnamed waypoint" })).not.toBeNull();

    // The band half is asserted on the part rather than on the element: an itinerary carries
    // no bands, so the strip is composed by a caller who has spans of their own to paint.
    cleanup();
    render(
      <ItineraryProfile.Bands bands={[{ color: "#f00", from: 0, to: 100 }]} totalDistance={445} />,
    );
    expect(screen.getByLabelText("Unnamed section")).not.toBeNull();
  });

  test("a band spans the fraction of the itinerary it covers", async () => {
    render(
      <ItineraryProfile.Bands
        bands={[{ color: "#0f0", from: 0, label: "Gravel", to: 222.4 }]}
        totalDistance={445}
      />,
    );
    const band = screen.getByLabelText("Gravel");
    expect(percent(band, "inline-size")).toBeCloseTo(50, 1);
    expect(percent(band, "inset-inline-start")).toBe(0);
  });

  test("a band is placed in the window its curve is drawn over", async () => {
    // Composed under a zoomed chart, the strip stays on the curve's window: a band that covers
    // the window spans the strip, one that straddles its start is cut at the edge, and one the
    // window does not reach is not drawn.
    render(
      <ItineraryProfile.Bands
        bands={[
          { color: "#0f0", from: 40_000, label: "Whole window", to: 60_000 },
          { color: "#00f", from: 30_000, label: "Across the start", to: 45_000 },
          { color: "#f00", from: 0, label: "Before the window", to: 20_000 },
        ]}
        range={{ from: 40_000, to: 60_000 }}
        totalDistance={100_000}
      />,
    );

    const whole = screen.getByLabelText("Whole window");
    expect(percent(whole, "inline-size")).toBe(100);
    expect(percent(whole, "inset-inline-start")).toBe(0);

    const across = screen.getByLabelText("Across the start");
    expect(percent(across, "inline-size")).toBeCloseTo(25, 5);
    expect(percent(across, "inset-inline-start")).toBe(0);

    expect(screen.queryByLabelText("Before the window")).toBeNull();
  });

  test("a band of no length is not drawn, since a sliver is announced with no width", async () => {
    render(
      <ItineraryProfile.Bands
        bands={[
          { color: "#0f0", from: 40_000, label: "A point", to: 40_000 },
          { color: "#00f", from: 40_000, label: "A stretch", to: 60_000 },
        ]}
        totalDistance={100_000}
      />,
    );

    expect(screen.queryByLabelText("A point")).toBeNull();
    expect(screen.getByLabelText("A stretch")).not.toBeNull();
  });

  test("the strip states the cursor's own grade while a scrub stands, and none where none reads", async () => {
    // The itinerary's steepest grade is the strip's figure only while no cursor stands: a cursor
    // where no grade reads takes the cell away rather than stating the itinerary's in its place.
    const characteristics = {
      altitudeMax: 1850,
      altitudeMin: 1035,
      ascent: 1531,
      descent: 1408,
      distance: 24_300,
      slopeMax: 18,
    };
    const { rerender } = render(
      <ItineraryProfile.Stats
        characteristics={characteristics}
        cursor={null}
        cursorGrade={null}
        stats={["grade"]}
        units={defaultUnits}
      />,
    );
    expect(document.querySelector(".mtya-profile-stat-value")?.textContent).toBe(
      formatSlope(18, defaultUnits),
    );

    rerender(
      <ItineraryProfile.Stats
        characteristics={characteristics}
        cursor={{ distance: 0, elevation: 1035 }}
        cursorGrade={null}
        stats={["grade"]}
        units={defaultUnits}
      />,
    );
    expect(document.querySelector(".mtya-profile-stat-value")).toBeNull();
  });

  test("a band with no range is placed on the whole itinerary", async () => {
    render(
      <ItineraryProfile.Bands
        bands={[{ color: "#0f0", from: 40_000, label: "Middle", to: 60_000 }]}
        totalDistance={100_000}
      />,
    );

    const band = screen.getByLabelText("Middle");
    expect(percent(band, "inline-size")).toBeCloseTo(20, 5);
    expect(percent(band, "inset-inline-start")).toBeCloseTo(40, 5);
  });

  test("pressing a mark reports its id, and a mark with nowhere to go still opens", async () => {
    const pressed: string[] = [];
    const { rerender } = await mount(
      <Profile
        onWaypointClick={(id: string) => pressed.push(id)}
        places={[{ distance: 0, id: "start", name: "Start" }]}
        route={route}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(pressed).toEqual(["start"]);

    await remount(
      rerender,
      <Profile places={[{ distance: 0, id: "start", name: "Start" }]} route={route} />,
    ); // Not disabled, on purpose. A browser routes no
    // pointer or focus event to a disabled control, so a mark disabled for want of a click handler
    // would leave every mark on a read-only chart a dot that cannot name itself, which is most of
    // them. It says "nothing to press" with its cursor, and its click does nothing.
    const mark = screen.getByRole("button", { name: "Start" });
    expect(mark).toHaveProperty("disabled", false);
    expect(mark.hasAttribute("data-pressable")).toBe(false);

    fireEvent.pointerEnter(mark);
    expect(mark.hasAttribute("data-open")).toBe(true);
    expect(pressed).toEqual(["start"]);
  });

  test("a disabled profile's marks are disabled too", async () => {
    await mount(
      <Profile
        disabled
        onWaypointClick={() => undefined}
        places={[{ distance: 0, id: "start", name: "Start" }]}
        route={route}
      />,
    );
    expect(screen.getByRole("button", { name: "Start" })).toHaveProperty("disabled", true);
  });
});

describe("the curve carries the colours of the itinerary's parts", () => {
  const area = (container: HTMLElement) =>
    container.querySelector<SVGPathElement>(".mtya-profile-area");
  const stroke = (container: HTMLElement) =>
    container.querySelector<SVGPolylineElement>(".mtya-profile-line");
  /** The curve's own gradient, told apart from the fade's by its id suffix. */
  const curveGradients = (container: HTMLElement) =>
    Array.from(container.querySelectorAll('linearGradient[id$="-curve"]'));

  test("an uncoloured curve mounts no gradient and keeps taking its paint from CSS", async () => {
    // Setting the accent as an attribute would look identical and quietly move the curve's colour
    // out of reach of every stylesheet, including the `--mtya-*` seam a consumer themes through.
    // The common case must stay untouched.
    const { container } = await mount(<Profile route={route} />);
    expect(container.querySelector('linearGradient[id$="-curve"]')).toBeNull();
    expect(area(container)?.style.fill).toBe("");
    expect(stroke(container)?.style.stroke).toBe("");
  });

  test("the gradient is applied as a style, because an attribute loses to the stylesheet", async () => {
    // Carried as an attribute, the gradient renders as though `curveColors` had never been passed.
    // An SVG presentation attribute is the lowest-priority author style there is, so
    // `.mtya-profile-area { fill: var(--mtya-accent) }` beats `fill="url(#…)"`: the gradient is
    // built, referenced by a live element, and never painted. An assertion on the attribute would
    // let that through, so this asserts the attribute is NOT how it is carried.
    const { container } = await mount(
      <Profile curveColors={[{ color: "#f00", from: 0, to: 445 }]} route={route} />,
    );
    expect(area(container)?.hasAttribute("fill")).toBe(false);
    expect(stroke(container)?.hasAttribute("stroke")).toBe(false);
    expect(area(container)?.style.fill).toMatch(/^url\(#.+-curve\)$/);
    expect(stroke(container)?.style.stroke).toMatch(/^url\(#.+-curve\)$/);
  });

  test("the fill fades down the plot, through a mask rather than through the fill", async () => {
    // The fill already runs horizontally when the curve is coloured by stretch, and one gradient
    // cannot run in two directions, so the vertical alpha ramp has to sit on top of whatever the
    // fill is. The line keeps its full weight: fading it would make a valley's curve read as less
    // certain than a summit's.
    const { container } = await mount(<Profile route={route} />);
    const mask = area(container)?.getAttribute("mask") ?? "";
    expect(mask).toMatch(/^url\(#.+-fademask\)$/);
    expect(container.querySelector(`#${mask.slice(5, -1)}`)).not.toBeNull();
    expect(stroke(container)?.hasAttribute("mask")).toBe(false);
  });

  test("the fill and the line are painted with the same gradient", async () => {
    // Two gradients, or one applied to only half of it, reads as a curve whose outline disagrees
    // with its shading: subtle enough to ship and wrong at every boundary.
    const { container } = await mount(
      <Profile curveColors={[{ color: "#f00", from: 0, to: 445 }]} route={route} />,
    );
    const [gradient] = curveGradients(container);
    expect(gradient).not.toBeUndefined();
    expect(area(container)?.style.fill).toBe(`url(#${gradient?.id})`);
    expect(stroke(container)?.style.stroke).toBe(`url(#${gradient?.id})`);
  });

  test("each colour change is a hard edge, not a blend between two parts", async () => {
    // A gradient's default is to interpolate, which would paint a fifty-meter smear of purple
    // where one leg hands over to the next. Two stops at one offset is what makes it an edge.
    const { container } = await mount(
      <Profile
        curveColors={[
          { color: "#f00", from: 0, to: 222.5 },
          { color: "#00f", from: 222.5, to: 445 },
        ]}
        route={route}
      />,
    );
    const stops = Array.from(curveGradients(container)[0]?.querySelectorAll("stop") ?? []).map(
      (stop) => ({
        color: stop.getAttribute("stop-color"),
        offset: Number(stop.getAttribute("offset")),
      }),
    );

    expect(stops.map((stop) => stop.color)).toEqual(["#f00", "#f00", "#00f", "#00f"]);
    expect(stops[1]?.offset).toBe(stops[2]?.offset);
  });

  test("the gradient spans the itinerary, not the drawn curve's bounding box", async () => {
    // userSpaceOnUse is load-bearing and invisible when wrong on an itinerary that happens to fill
    // its box. The default would anchor every boundary to the path's extent instead.
    const { container } = await mount(
      <Profile curveColors={[{ color: "#f00", from: 0, to: 445 }]} route={route} />,
    );
    const [gradient] = curveGradients(container);
    expect(gradient?.getAttribute("gradientUnits")).toBe("userSpaceOnUse");
    expect(gradient?.getAttribute("x1")).toBe("0");
    expect(gradient?.getAttribute("x2")).toBe("100");
  });

  test("two profiles on one page do not share a gradient", async () => {
    // A constant id would make the second profile's colours silently replace the first's, which
    // only shows up on a page that renders more than one: a comparison view, a report.
    const { container } = await mount(
      <>
        <Profile curveColors={[{ color: "#f00", from: 0, to: 445 }]} route={route} />
        <Profile curveColors={[{ color: "#00f", from: 0, to: 445 }]} route={route} />
      </>,
    );
    const ids = curveGradients(container).map((node) => node.id);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    expect(ids.every((id: string) => /^[a-zA-Z0-9_-]+$/.test(id))).toBe(true);
  });
});

describe("the elevation scale", () => {
  const ticks = (container: HTMLElement) =>
    Array.from(container.querySelectorAll(".mtya-profile-axis-tick")).map((n) => n.textContent);

  const gridlines = (container: HTMLElement) =>
    Array.from(container.querySelectorAll(".mtya-profile-grid > span"));

  test("no axis by default, so the element costs no width it was not asked for", async () => {
    const { container } = await mount(<Profile route={route} />);
    expect(container.querySelector(".mtya-profile-axis")).toBeNull();
    expect(gridlines(container)).toHaveLength(0);
  });

  test("the labels are the gridlines, so the two cannot drift apart", async () => {
    const { container } = await mount(<Profile axis route={route} />);
    const labelled = Array.from(container.querySelectorAll(".mtya-profile-axis-tick")).map((n) =>
      percent(n, "inset-block-start"),
    );
    const drawn = gridlines(container).map((n) => percent(n, "inset-block-start"));

    expect(labelled).toHaveLength(3);
    expect(drawn).toEqual(labelled);
  });

  test("the labels are formatted in the reader's units, not hard-coded meters", async () => {
    // The trap this guards: a chart that appends a literal " m" to the raw tick value gives a
    // reader who asked for imperial feet in the header and meters on the axis of the same panel.
    const { container } = await mount(
      <Profile
        axis
        route={route}
        units={{
          language: "en",
          length: "imperial",
          pace: "per-time",
          slope: "degrees",
          temperature: "celsius",
        }}
      />,
    );
    expect(ticks(container).every((text) => text?.includes("ft"))).toBe(true);
  });

  test("anchoring at sea level lifts the itinerary off the floor of the frame", async () => {
    // Two profiles of the same climb. Anchored on the itinerary, its lowest point IS the floor;
    // anchored at sea level the curve sits at the height it is actually at, which is what
    // makes two itineraries drawn side by side comparable.
    const Floor = () => {
      const { curveAt } = useProfilePlot();

      return <span data-floor={curveAt(0)?.y} data-testid="floor" />;
    };

    const floorFor = async (anchor: "route" | "sea-level") => {
      cleanup();
      await mount(
        <Profile anchor={anchor} route={route}>
          <Floor />
        </Profile>,
      );

      return Number(screen.getByTestId("floor").dataset.floor);
    };

    const onRoute = await floorFor("route");
    const onSeaLevel = await floorFor("sea-level");

    // y is a CSS offset from the top, so a SMALLER number is higher in the frame.
    expect(onSeaLevel).toBeLessThan(onRoute);
    // And the itinerary-anchored floor really is the floor: the plot's baseline, inset and all.
    expect(onRoute).toBeGreaterThan(90);
  });

  test("the sea-level scale starts at zero and keeps the itinerary's own ceiling", async () => {
    const { container } = await mount(<Profile anchor="sea-level" axis route={route} />);
    const labels = ticks(container);
    expect(labels.at(0)).toBe("0 m");
    // The ceiling is the rounded one the series chose, not a second rounding rule: a
    // sea-level scale is the itinerary's scale extended downward.
    expect(labels.at(-1)).not.toBe("0 m");
  });
});

/** The stat strip's values as written, separators and spaces included. */
const statValues = (container: HTMLElement): (string | null)[] =>
  [...container.querySelectorAll(".mtya-profile-stat-value")].map((node) => node.textContent);

describe("the stat strip states what it was asked for", () => {
  test("four cells by default, and none when asked for none", async () => {
    const { container, rerender } = await mount(<Profile route={route} />);
    expect(container.querySelectorAll(".mtya-profile-stat")).toHaveLength(4);

    await remount(rerender, <Profile route={route} stats={[]} />);
    expect(container.querySelectorAll(".mtya-profile-stat")).toHaveLength(0);
  });

  test("an override wins per field, and the rest stay derived", async () => {
    // The prop a host holding server metrics uses: its ascent is a server metric, and the element's
    // own figure is a DEM estimate.
    await mount(<Profile characteristics={{ ascent: 1234 }} route={route} />);
    expect(screen.getByText("1,234 m")).not.toBeNull();
    // Descent was not named, so it is still the derived zero rather than an empty cell.
    expect(screen.getByText("Descent")).not.toBeNull();
  });

  test("a cell with nothing to state renders nothing at all", async () => {
    // Not a dash and not a zero: a 2D itinerary has no ascent, and "0 m" would be a claim.
    const { container } = await mount(<Profile route={flat2d} />);
    expect(container.querySelectorAll(".mtya-profile-stat")).toHaveLength(1);
    expect(screen.queryByText("Ascent")).toBeNull();
  });

  test("grade is available and not assumed", async () => {
    const { container, rerender } = await mount(<Profile route={route} />);
    expect(screen.queryByText("Grade")).toBeNull();

    await remount(rerender, <Profile route={route} stats={["grade"]} />);
    expect(screen.getByText("Grade")).not.toBeNull();
    expect(container.querySelector(".mtya-profile-stat-value")?.textContent).toContain("°");
  });

  test("a profile given no units writes its figures in the provider's locale", async () => {
    const { container } = await mount(
      <MountayaElementsProvider language="fr" translations={frenchWords}>
        <Profile characteristics={{ ascent: 1234 }} route={route} />
      </MountayaElementsProvider>,
    );

    const french = formatElevation(1234, { ...defaultUnits, language: "fr" });
    expect(french).not.toBe("1,234 m");
    expect(statValues(container)).toContain(french);
  });

  test("a locale stated apart from the language is the one figures are written in", async () => {
    const { container } = await mount(
      <MountayaElementsProvider language="en" locale="de">
        <Profile characteristics={{ ascent: 1234 }} route={route} />
      </MountayaElementsProvider>,
    );

    expect(statValues(container)).toContain(
      formatElevation(1234, { ...defaultUnits, language: "de" }),
    );
  });

  test("units reach every cell", async () => {
    await mount(
      <Profile
        route={route}
        stats={["distance", "grade"]}
        units={{
          language: "en",
          length: "imperial",
          pace: "per-time",
          slope: "percentage",
          temperature: "celsius",
        }}
      />,
    );
    expect(screen.getByText("0.3 mi")).not.toBeNull();
    expect(screen.getByText(/%$/)).not.toBeNull();
  });
});

describe("the chart is reachable from the keyboard", () => {
  test("arrow keys step the cursor and Home and End jump to the ends", async () => {
    await mount(<Profile route={route} />);
    fireEvent.keyDown(chart(), { key: "End" });
    const atEnd = Number(chart().getAttribute("aria-valuenow"));
    expect(atEnd).toBeGreaterThan(0);

    fireEvent.keyDown(chart(), { key: "ArrowLeft" });
    expect(Number(chart().getAttribute("aria-valuenow"))).toBeLessThan(atEnd);

    fireEvent.keyDown(chart(), { key: "Home" });
    expect(Number(chart().getAttribute("aria-valuenow"))).toBe(0);
  });

  test("Up and Down step as Right and Left do", async () => {
    await mount(<Profile route={route} />);
    fireEvent.keyDown(chart(), { key: "Home" });

    fireEvent.keyDown(chart(), { key: "ArrowUp" });
    const up = Number(chart().getAttribute("aria-valuenow"));
    expect(up).toBeGreaterThan(0);

    fireEvent.keyDown(chart(), { key: "ArrowDown" });
    expect(Number(chart().getAttribute("aria-valuenow"))).toBe(0);
  });

  test("the slider states no value text while no cursor stands", async () => {
    // An empty value text is announced as an empty value, where none lets the number speak.
    await mount(<Profile route={route} />);
    expect(chart().hasAttribute("aria-valuetext")).toBe(false);

    fireEvent.keyDown(chart(), { key: "ArrowRight" });
    expect(chart().getAttribute("aria-valuetext")).not.toBe("");
  });

  test("the slider states its range", async () => {
    await mount(<Profile route={route} />);
    expect(chart().getAttribute("aria-valuemin")).toBe("0");
    expect(Number(chart().getAttribute("aria-valuemax"))).toBeGreaterThan(400);
    expect(chart()).toHaveProperty("tabIndex", 0);
  });

  test("Escape clears the cursor", async () => {
    const { container } = await mount(<Profile route={route} />);
    fireEvent.keyDown(chart(), { key: "End" });
    expect(container.querySelector(".mtya-profile-cursor-dot")).not.toBeNull();

    fireEvent.keyDown(chart(), { key: "Escape" });
    expect(container.querySelector(".mtya-profile-cursor-dot")).toBeNull();
  });
});

describe("the keys move through the drawn window", () => {
  /** Forty-one samples 25 m apart, so a window of a few hundred meters holds a run of them. */
  const LONG: Position[] = Array.from({ length: 41 }, (_, index) => [
    6,
    45 + index * 0.000225,
    1000 + index * 10,
  ]);
  const long = line(LONG);
  const window = { from: 400, to: 700 };

  const valueNow = (): number => Number(chart().getAttribute("aria-valuenow"));

  test("the first arrow lands on the window's first sample, not on one outside it", async () => {
    await mount(<Profile defaultRange={window} route={long} />);

    fireEvent.keyDown(chart(), { key: "ArrowRight" });
    const first = valueNow();

    expect(first).toBeGreaterThanOrEqual(window.from);
    expect(first).toBeLessThan(window.from + 30);

    fireEvent.keyDown(chart(), { key: "ArrowRight" });

    expect(valueNow()).toBeGreaterThan(first);
    expect(valueNow()).toBeLessThan(window.to);
  });

  test("Home and End land where the grid's first and last columns land a pointer", async () => {
    // One reading for both: a key reaches the samples a pointer can reach, and no other.
    const { container } = await mount(<Profile defaultRange={window} route={long} />);
    const columns = hitSlices(container);
    fireEvent.pointerMove(columns[0] as Element);
    const firstReached = valueNow();
    fireEvent.pointerMove(columns.at(-1) as Element);
    const lastReached = valueNow();
    fireEvent.keyDown(chart(), { key: "Escape" });

    fireEvent.keyDown(chart(), { key: "End" });

    expect(valueNow()).toBe(lastReached);
    // Within half a sample of the window's end, where the whole series ends 300 m further on.
    expect(Math.abs(valueNow() - window.to)).toBeLessThan(13);

    fireEvent.keyDown(chart(), { key: "Home" });

    expect(valueNow()).toBe(firstReached);
    expect(Math.abs(valueNow() - window.from)).toBeLessThan(13);
  });

  test("a step stops at the window's ends", async () => {
    await mount(<Profile defaultRange={window} route={long} />);
    fireEvent.keyDown(chart(), { key: "End" });
    const atEnd = valueNow();

    fireEvent.keyDown(chart(), { key: "PageUp" });

    expect(valueNow()).toBe(atEnd);

    fireEvent.keyDown(chart(), { key: "Home" });
    const atStart = valueNow();
    fireEvent.keyDown(chart(), { key: "ArrowLeft" });

    expect(valueNow()).toBe(atStart);
  });

  test("a cursor left outside a window that moved steps back into it", async () => {
    const { rerender } = await mount(<Profile range={null} route={long} />);
    fireEvent.keyDown(chart(), { key: "End" });

    await remount(rerender, <Profile range={window} route={long} />);
    fireEvent.keyDown(chart(), { key: "ArrowLeft" });

    expect(valueNow()).toBeLessThan(window.to);
    expect(valueNow()).toBeGreaterThanOrEqual(window.from);
  });
});

describe("a touch pointer scrubs", () => {
  // A touch pointer is captured by the element it went down on, so every later move is
  // dispatched to that element and the bucket under the finger is never read.

  test("the press releases the capture a touch pointer takes, and scrubs to the bucket pressed", async () => {
    const { container } = await mount(<Profile route={route} />);
    const pressed = hitSlices(container)[120] as Element;
    const released: number[] = [];
    Object.assign(pressed, {
      hasPointerCapture: (pointerId: number) => pointerId === 7,
      releasePointerCapture: (pointerId: number) => {
        released.push(pointerId);
      },
    });

    fireEvent.pointerDown(pressed, { pointerId: 7, pointerType: "touch" });

    expect(released).toEqual([7]);
    expect(container.querySelector(".mtya-profile-cursor-dot")).not.toBeNull();
  });

  test("a press that holds no capture releases none", async () => {
    const { container } = await mount(<Profile route={route} />);
    const pressed = hitSlices(container)[120] as Element;
    const released: number[] = [];
    Object.assign(pressed, {
      hasPointerCapture: () => false,
      releasePointerCapture: (pointerId: number) => {
        released.push(pointerId);
      },
    });

    fireEvent.pointerDown(pressed, { pointerId: 1, pointerType: "mouse" });

    expect(released).toEqual([]);
  });

  test("a navigator handle releases the capture too, so the strip under the finger hears the drag", async () => {
    const onRangeChange = vi.fn();
    const { container } = await mount(
      <Profile navigator onRangeChange={onRangeChange} route={route} />,
    );
    const [from] = screen.getAllByRole("slider").filter((node) => node.tagName === "BUTTON");
    const released: number[] = [];
    Object.assign(from as Element, {
      hasPointerCapture: (pointerId: number) => pointerId === 7,
      releasePointerCapture: (pointerId: number) => {
        released.push(pointerId);
      },
    });

    fireEvent.pointerDown(from as Element, { pointerId: 7, pointerType: "touch" });
    fireEvent.pointerMove(
      container.querySelector('.mtya-profile-navigator-hit[data-slice="60"]') as Element,
      { pointerId: 7, pointerType: "touch" },
    );

    expect(released).toEqual([7]);
    expect(onRangeChange).toHaveBeenCalledTimes(1);
    expect(onRangeChange.mock.calls[0]?.[0].from).toBeGreaterThan(0);
  });

  test("a drag the browser cancels is over, and a pointer crossing the strip afterwards moves no handle", async () => {
    // A browser cancels a pointer it takes for itself, a scroll or a system gesture, and
    // dispatches no `pointerup` for it. The handle is let go with the pointer.
    const onRangeChange = vi.fn();
    const { container } = await mount(
      <Profile navigator onRangeChange={onRangeChange} route={route} />,
    );
    const [from] = screen.getAllByRole("slider").filter((node) => node.tagName === "BUTTON");
    const column = (slice: number) =>
      container.querySelector(`.mtya-profile-navigator-hit[data-slice="${slice}"]`) as Element;

    fireEvent.pointerDown(from as Element, { pointerId: 7, pointerType: "touch" });
    fireEvent.pointerMove(column(60), { pointerId: 7, pointerType: "touch" });

    expect(onRangeChange).toHaveBeenCalledTimes(1);

    fireEvent.pointerCancel(column(60), { pointerId: 7, pointerType: "touch" });
    fireEvent.pointerMove(column(90), { pointerId: 8, pointerType: "mouse" });

    expect(onRangeChange).toHaveBeenCalledTimes(1);
  });
});

describe("a new itinerary is a new profile", () => {
  /** A client that answers two itineraries of different lengths, each by its id. */
  const source: ItinerarySource = {
    studio: {
      itineraries: {
        getItinerary: async ({ itinerary_id }) => ({
          data:
            itinerary_id === "short"
              ? itineraryFixture({ route: line(CLIMB.slice(0, 3)) })
              : itineraryFixture({ route }),
        }),
      },
    },
  };

  const under = (itineraryId: string, defaultRange?: { from: number; to: number }) => (
    <MountayaElementsProvider client={source}>
      <ItineraryProfile defaultRange={defaultRange} itineraryId={itineraryId} navigator />
    </MountayaElementsProvider>
  );

  const handles = () =>
    screen.getAllByRole("slider").filter((node) => node.tagName === "BUTTON") as HTMLElement[];

  test("an uncontrolled window does not follow the reader onto another itinerary", async () => {
    const { rerender } = await mount(under("long"));
    fireEvent.keyDown(handles()[0] as Element, { key: "PageUp" });
    fireEvent.keyDown(handles()[0] as Element, { key: "PageUp" });
    expect(Number(handles()[0]?.getAttribute("aria-valuenow"))).toBeGreaterThan(0);

    await remount(rerender, under("short"));

    // The whole of the shorter itinerary, where a window kept from the longer one clamps to
    // its last stretch.
    expect(handles()[0]?.getAttribute("aria-valuenow")).toBe("0");
    expect(handles()[1]?.getAttribute("aria-valuenow")).toBe(
      handles()[1]?.getAttribute("aria-valuemax"),
    );
  });

  test("the next itinerary starts from defaultRange", async () => {
    const { rerender } = await mount(under("long", { from: 100, to: 200 }));
    fireEvent.keyDown(handles()[1] as Element, { key: "End" });
    expect(Number(handles()[1]?.getAttribute("aria-valuenow"))).toBeGreaterThan(200);

    await remount(rerender, under("short", { from: 100, to: 200 }));

    expect(handles()[0]?.getAttribute("aria-valuenow")).toBe("100");
    expect(handles()[1]?.getAttribute("aria-valuenow")).toBe("200");
  });

  /** The profile a host that takes the hover over mounts, by id and by surface. */
  const hovered = (
    onHover: (point: { readonly index: number } | null) => void,
    itineraryId: string,
    surface?: "published",
  ) => (
    <MountayaElementsProvider client={source}>
      <ItineraryProfile itineraryId={itineraryId} onHover={onHover} surface={surface} />
    </MountayaElementsProvider>
  );

  test("a cursor left on the itinerary a new id replaces is reported gone", async () => {
    // A new id is a new surface, and the cursor is the old one's: no pointer left the chart, so
    // no leave reports it, and a host that took the hover over would keep the point.
    const seen: (number | null)[] = [];
    const onHover = (point: { readonly index: number } | null) => {
      seen.push(point?.index ?? null);
    };
    const { container, rerender } = await mount(hovered(onHover, "long"));
    fireEvent.pointerMove(hitSlices(container)[120] as Element);

    await remount(rerender, hovered(onHover, "short"));

    expect(seen).toEqual([expect.any(Number), null]);
  });

  test("a cursor left on the surface another one replaces is reported gone", async () => {
    const seen: (number | null)[] = [];
    const onHover = (point: { readonly index: number } | null) => {
      seen.push(point?.index ?? null);
    };
    const { container, rerender } = await mount(hovered(onHover, "long"));
    fireEvent.pointerMove(hitSlices(container)[120] as Element);

    await remount(rerender, hovered(onHover, "long", "published"));

    expect(seen).toEqual([expect.any(Number), null]);
  });

  test("a profile unmounted over a standing cursor reports it gone, and one with none reports nothing", async () => {
    const seen: (number | null)[] = [];
    const onHover = (point: { readonly index: number } | null) => {
      seen.push(point?.index ?? null);
    };
    const first = await mount(hovered(onHover, "long"));
    first.unmount();
    expect(seen).toEqual([]);

    const second = await mount(hovered(onHover, "long"));
    fireEvent.pointerMove(hitSlices(second.container)[120] as Element);
    second.unmount();

    expect(seen).toEqual([expect.any(Number), null]);
  });

  test("a chain edited in place keeps its window", async () => {
    // No id at all: the caller holds the legs, and a leg that grows is the same profile.
    const legs = (upTo: number) => [{ geojson: line(CLIMB.slice(0, upTo)), id: "a", name: "A" }];
    const stated = (upTo: number) => (
      <MountayaElementsProvider>
        <ItineraryProfile navigator segments={legs(upTo)} />
      </MountayaElementsProvider>
    );
    const { rerender } = await mount(stated(4));
    fireEvent.keyDown(handles()[0] as Element, { key: "PageUp" });
    const from = handles()[0]?.getAttribute("aria-valuenow");
    expect(Number(from)).toBeGreaterThan(0);

    await remount(rerender, stated(5));

    expect(handles()[0]?.getAttribute("aria-valuenow")).toBe(from);
  });

  describe("a chain its caller states", () => {
    const legs = [{ geojson: route, id: "a", name: "A" }];

    /** A caller's child that counts its mounts, so a surface mounted again is seen. */
    const mountsOf = () => {
      const seen = { mounts: 0 };
      const Counted = () => {
        useEffect(() => {
          seen.mounts += 1;
        }, []);

        return null;
      };

      return { Counted, seen };
    };

    test("keeps its window and its caller's children when an id arrives on it", async () => {
      // A draft saved for the first time: the chain is the one the caller already states, and
      // the id it is given names no other profile.
      const { Counted, seen } = mountsOf();
      const stated = (itineraryId?: string) => (
        <MountayaElementsProvider client={source}>
          <ItineraryProfile itineraryId={itineraryId} navigator segments={legs}>
            <Counted />
          </ItineraryProfile>
        </MountayaElementsProvider>
      );
      const { rerender } = await mount(stated());
      fireEvent.keyDown(handles()[0] as Element, { key: "PageUp" });
      const from = handles()[0]?.getAttribute("aria-valuenow");
      expect(Number(from)).toBeGreaterThan(0);

      await remount(rerender, stated("long"));

      expect(handles()[0]?.getAttribute("aria-valuenow")).toBe(from);
      expect(seen.mounts).toBe(1);
    });

    test("keeps them when the surface it is read from changes", async () => {
      const { Counted, seen } = mountsOf();
      const stated = (surface?: "published") => (
        <MountayaElementsProvider client={source}>
          <ItineraryProfile itineraryId="long" navigator segments={legs} surface={surface}>
            <Counted />
          </ItineraryProfile>
        </MountayaElementsProvider>
      );
      const { rerender } = await mount(stated());

      await remount(rerender, stated("published"));

      expect(seen.mounts).toBe(1);
    });

    test("is another profile than the itinerary resolved once the chain is withdrawn", async () => {
      // The key reads the id where the element fetches the chain by it, which it does again
      // here: the resolved itinerary starts as a new profile, from the whole of itself.
      const mixed = (segments?: typeof legs) => (
        <MountayaElementsProvider client={source}>
          <ItineraryProfile itineraryId="long" navigator segments={segments} />
        </MountayaElementsProvider>
      );
      const { rerender } = await mount(mixed(legs));
      fireEvent.keyDown(handles()[0] as Element, { key: "PageUp" });
      expect(Number(handles()[0]?.getAttribute("aria-valuenow"))).toBeGreaterThan(0);

      await remount(rerender, mixed());

      expect(handles()[0]?.getAttribute("aria-valuenow")).toBe("0");
    });
  });
});

describe("strings", () => {
  test("an override that arrives after the mount keeps the element mounted", async () => {
    // The words are a prop and the tree under them is not: a reader's window and the chart
    // node they have focus on survive an override that comes and goes.
    const legs = [{ geojson: route, id: "a", name: "A" }];
    const worded = (strings?: { profile: { title: string } }) => (
      <MountayaElementsProvider>
        <ItineraryProfile navigator segments={legs} strings={strings} />
      </MountayaElementsProvider>
    );
    const from = () =>
      screen.getAllByRole("slider").filter((element) => element.tagName === "BUTTON")[0];
    const { container, rerender } = await mount(worded());
    fireEvent.keyDown(from() as Element, { key: "PageUp" });
    const window = from()?.getAttribute("aria-valuenow");
    const node = container.querySelector(".mtya-profile-chart");
    expect(Number(window)).toBeGreaterThan(0);

    await remount(rerender, worded({ profile: { title: "Profil altimétrique" } }));

    expect(screen.getByLabelText("Profil altimétrique")).not.toBeNull();
    expect(container.querySelector(".mtya-profile-chart")).toBe(node);
    expect(from()?.getAttribute("aria-valuenow")).toBe(window);

    await remount(rerender, worded());

    expect(container.querySelector(".mtya-profile-chart")).toBe(node);
    expect(from()?.getAttribute("aria-valuenow")).toBe(window);
  });

  test("English by default", async () => {
    await mount(<Profile route={route} />);
    expect(screen.getByLabelText("Elevation profile")).not.toBeNull();
    expect(screen.getByRole("slider", { name: "Elevation along the itinerary" })).not.toBeNull();
  });

  test("a partial override keeps every key it did not name", async () => {
    // The shallow-merge failure, whose symptom is a blank aria-label rather than an error.
    await mount(<Profile route={route} strings={{ profile: { title: "Profil altimétrique" } }} />);
    expect(screen.getByLabelText("Profil altimétrique")).not.toBeNull();
    expect(screen.getByText("Ascent")).not.toBeNull();
  });
});

describe("children drawn on the curve", () => {
  /** A mark that places itself from the plot, the way a consumer's own would. */
  const Probe = ({ at }: { at: number }) => {
    const { curveAt, scrubTo, totalDistance, x, y } = useProfilePlot();
    const on = curveAt(at);

    return (
      <button
        data-end={x(totalDistance)}
        data-floor={y(1000)}
        data-mid={x(totalDistance / 2)}
        data-on-curve={on === null ? "" : `${on.x},${on.y}`}
        data-start={x(0)}
        data-testid="probe"
        data-top={y(1400)}
        onClick={() => scrubTo(at)}
        onDoubleClick={() => scrubTo(null)}
        type="button"
      />
    );
  };

  test("a child places itself on the same scale the curve is drawn against", async () => {
    // The seam exists so a richer mark (a drop line, a hover state, a hit target wider than its
    // glyph) can be drawn without re-implementing the chart around it. That is only true if the
    // scale handed over is the scale the curve used, so this asserts its shape rather than merely
    // that a child rendered.
    await mount(
      <Profile route={route}>
        <Probe at={0} />
      </Profile>,
    );
    const probe = screen.getByTestId("probe");
    expect(Number(probe.dataset.start)).toBe(0);
    expect(Number(probe.dataset.end)).toBe(100);
    expect(Number(probe.dataset.mid)).toBeCloseTo(50, 0);

    // y is a CSS offset from the top, so it runs opposite to elevation: the summit sits above the
    // base. Neither touches the edge (the plot reserves an inset so a point at the domain's limit
    // is drawn rather than clipped), which is why this asserts the ordering and the bounds rather
    // than exact percentages.
    const top = Number(probe.dataset.top);
    const floor = Number(probe.dataset.floor);
    expect(top).toBeLessThan(floor);
    expect(top).toBeGreaterThanOrEqual(0);
    expect(floor).toBeLessThanOrEqual(100);
  });

  /** Where the mounted probe resolved itself, as a pair rather than as two maybe-numbers. */
  const probePosition = () => {
    const [x, y] = (screen.getByTestId("probe").dataset.onCurve ?? "").split(",").map(Number);
    if (x === undefined || y === undefined) {
      throw new Error("The probe resolved no position on the curve.");
    }

    return { x, y };
  };

  test("curveAt sits a mark on the curve, at the height a built-in pin would get", async () => {
    // The one question x and y together cannot answer: the elevation at a distance belongs to the
    // series, and a child is not handed the series, on purpose. Asserted against the pin the
    // element places itself, because "the same height" is the whole contract: a child's mark and a
    // `markers` entry at one distance must not disagree by a sample.
    await mount(
      <Profile places={[{ distance: 200, id: "hut", name: "Hut" }]} route={route}>
        <Probe at={200} />
      </Profile>,
    );
    const pin = screen.getByRole("button", { name: "Hut" });
    const on = probePosition();

    expect(on.x).toBeCloseTo(percent(pin, "inset-inline-start"), 3);
    expect(on.y).toBeCloseTo(percent(pin, "inset-block-start"), 3);
  });

  test("curveAt reads the height on the curve between two samples, at the position it was asked", async () => {
    // A mark belongs at the distance it names, so x follows the request exactly, and the curve
    // between two samples is the straight stroke the chart draws, so y follows it too: a mark
    // just past a sample on a climb stands a little above that sample, on the line.
    const at = async (distance: number) => {
      cleanup();
      await mount(
        <Profile route={route}>
          <Probe at={distance} />
        </Profile>,
      );

      return probePosition();
    };

    const onSample = await at(222.4);
    const justPast = await at(230);
    const further = await at(300);

    expect(justPast.x).toBeGreaterThan(onSample.x);
    // y is a CSS offset from the top, so higher ground is a smaller y.
    expect(justPast.y).toBeLessThan(onSample.y);
    expect(further.y).toBeLessThan(justPast.y);
  });

  test("a child's own hover drives the profile's cursor, not a second silent one", async () => {
    // The half that is easy to leave out. Without scrubTo a child could position itself but not
    // move the cursor its hover implies, and the element would carry two cursors that disagree, or
    // one that never responds to half its own surface.
    const seen: Array<number | null> = [];

    await mount(
      <Profile
        onHover={(point) => seen.push(point === null ? null : Math.round(point.elevation))}
        route={route}
      >
        <Probe at={400} />
      </Profile>,
    );
    fireEvent.click(screen.getByTestId("probe"));
    fireEvent.doubleClick(screen.getByTestId("probe"));

    // Resolved to the nearest sampled point, so it is one of the curve's own elevations
    // rather than an interpolation, then cleared.
    expect(seen).toEqual([1400, null]);
  });

  test("a child's scrub in a disabled profile reports nothing and leaves no cursor behind", async () => {
    // A caller's mark is the caller's element, which a disabled profile cannot make inert. Its
    // scrub is the profile's, and a disabled profile takes none.
    const onHover = vi.fn();
    const { container, rerender } = await mount(
      <Profile disabled onHover={onHover} route={route}>
        <Probe at={400} />
      </Profile>,
    );

    fireEvent.click(screen.getByTestId("probe"));

    expect(onHover).not.toHaveBeenCalled();

    await remount(
      rerender,
      <Profile onHover={onHover} route={route}>
        <Probe at={400} />
      </Profile>,
    );

    expect(container.querySelector(".mtya-profile-cursor-dot")).toBeNull();
    expect(onHover).not.toHaveBeenCalled();
  });

  test("children render in the same layer as the built-in pins", async () => {
    // Positioned percentages only mean anything relative to the plot box. Rendering children
    // anywhere else would place every mark against the section instead, which is off by the
    // stats strip's height and reads as a rounding error.
    const { container } = await mount(
      <Profile route={route}>
        <Probe at={0} />
      </Profile>,
    );
    const layer = container.querySelector(".mtya-profile-marks");
    expect(layer?.contains(screen.getByTestId("probe"))).toBe(true);
  });

  test("an itinerary with no elevation draws no children", async () => {
    // There is no curve to place against, so there is no plot to hand over. The empty state renders
    // instead, and because the provider never mounts, a child calling useProfilePlot would throw
    // rather than silently draw itself in a corner.
    await mount(
      <Profile route={flat2d}>
        <Probe at={0} />
      </Profile>,
    );
    expect(screen.queryByTestId("probe")).toBeNull();
  });

  test("useProfilePlot outside a profile throws rather than answering with nothing", async () => {
    // A mark that cannot position itself has nowhere to go. A null plot would draw every one
    // of them in the same corner, which reads as a layout bug anywhere but here. The class
    // is the elements family's base, so an application narrows on the one family for the
    // whole stack.
    // Rendered bare, not through the harness: the whole assertion is that a mark with no
    // profile above it throws, so there is no itinerary to resolve and nothing to settle.
    expect(() => render(<Probe at={0} />)).toThrow(MountayaElementsError);
    expect(() => render(<Probe at={0} />)).toThrow(/inside an <ItineraryProfile>/);
  });
});

describe("the chart follows a map and is followed by one", () => {
  /** The same climb as three authored legs, each repeating the previous leg's last vertex. */
  const LEGS = [
    { geojson: line(CLIMB.slice(0, 2)), id: "first", name: "First" },
    { geojson: line(CLIMB.slice(1, 4)), id: "second", name: "Second" },
    { geojson: line(CLIMB.slice(3)), id: "third", name: "Third" },
  ];

  test("lights the leg under the cursor on the map, beside the pin", async () => {
    const { calls, map } = fakeMap();
    const { container } = await mount(<Profile map={map} route={route} segments={LEGS} />);
    fireEvent.pointerMove(hitSlices(container)[10] as Element);
    await frame();

    expect(calls).toContain("emphasis:LineString");
    expect(calls.some((call) => call.startsWith("add:"))).toBe(true);
  });

  test("at the meter two legs share, the map lights the later leg, the one the hover card names", async () => {
    const { lit, map } = fakeMap();
    const { container } = await mount(<Profile map={map} route={route} segments={LEGS} />);
    // The column whose centre is nearest the vertex the first two legs share.
    fireEvent.pointerMove(hitSlices(container)[60] as Element);
    await frame();

    expect(lit.at(-1)).toEqual({
      coordinates: [
        [6, 45.001],
        [6, 45.002],
        [6, 45.003],
      ],
      type: "LineString",
    });
  });

  test("tints the stretch a map says its cursor is on", async () => {
    const { hover, map } = fakeMap();
    const { container } = await mount(<Profile map={map} route={route} segments={LEGS} />);
    expect(container.querySelector(".mtya-profile-lit")).toBeNull();

    act(() => hover([segmentFeature("second")]));
    expect(container.querySelector(".mtya-profile-lit")).not.toBeNull();

    // And lets go when the pointer leaves the route, rather than stranding a tint.
    act(() => hover([]));
    expect(container.querySelector(".mtya-profile-lit")).toBeNull();
  });

  test("stops listening the moment a caller states highlighted", async () => {
    const { hover, map } = fakeMap();
    const { container } = await mount(
      <Profile highlighted={null} map={map} route={route} segments={LEGS} />,
    );
    act(() => hover([segmentFeature("second")]));

    expect(container.querySelector(".mtya-profile-lit")).toBeNull();
  });

  test("suppresses both directions the moment onHover is set", async () => {
    // The same one line the marker seam uses: set, the element is presentational and lives with no
    // map at all, so it neither writes the emphasis slot nor listens for a hover.
    const { calls, hover, map } = fakeMap();
    const { container } = await mount(
      <Profile map={map} onHover={() => undefined} route={route} segments={LEGS} />,
    );
    fireEvent.pointerMove(hitSlices(container)[10] as Element);
    await frame();
    act(() => hover([segmentFeature("second")]));

    expect(calls).toEqual([]);
    expect(container.querySelector(".mtya-profile-lit")).toBeNull();
  });
});

describe("a leg's chip is pressed where its host listens", () => {
  /** The climb as two legs, the upper one a collapsed group standing for two members. */
  const LEGS = [
    { geojson: line(CLIMB.slice(0, 3)), id: "lower", name: "Lower" },
    {
      geojson: line(CLIMB.slice(2)),
      id: "group:upper",
      memberIds: ["upper-a", "upper-b"],
      name: "Upper",
    },
  ];
  /** The chain's own series, for the part composed on its own. */
  const chainSeries = buildElevationSeries(chainGeometry(LEGS));

  const chips = (container: HTMLElement) => [
    ...container.querySelectorAll(".mtya-profile-section"),
  ];
  const presses = (container: HTMLElement) => [
    ...container.querySelectorAll(".mtya-profile-section button"),
  ];

  test("is text until a handler listens for its press", async () => {
    const { container, rerender } = await mount(<Profile route={route} sections segments={LEGS} />);
    expect(chips(container)).toHaveLength(2);
    expect(presses(container)).toHaveLength(0);

    await remount(
      rerender,
      <Profile onSegmentClick={() => undefined} route={route} sections segments={LEGS} />,
    );
    expect(presses(container)).toHaveLength(2);
  });

  test("hands over the leg's own id, a collapsed group's being the group's", async () => {
    const pressed: string[] = [];
    const { container, rerender } = await mount(
      <Profile
        onSegmentClick={(id: string) => pressed.push(id)}
        route={route}
        sections
        segments={LEGS}
      />,
    );
    for (const press of presses(container)) {
      fireEvent.click(press);
    }

    expect(pressed).toEqual(["lower", "group:upper"]);

    // The id the rows answer to: handed back as `highlighted`, it lights the leg it came from.
    await remount(
      rerender,
      <Profile highlighted={pressed[1]} route={route} sections segments={LEGS} />,
    );
    expect(container.querySelector(".mtya-profile-lit")).not.toBeNull();
  });

  test("writes nothing to the map a press is made beside", async () => {
    const { calls, map } = fakeMap();
    const pressed: string[] = [];
    const { container } = await mount(
      <Profile
        map={map}
        onSegmentClick={(id: string) => pressed.push(id)}
        route={route}
        sections
        segments={LEGS}
      />,
    );
    await frame();
    const before = [...calls];

    for (const press of presses(container)) {
      fireEvent.click(press);
    }
    await frame();

    expect(pressed).toHaveLength(2);
    expect(calls).toEqual(before);
  });

  test("reaches the handler of the latest render, one written inline included", async () => {
    const first: string[] = [];
    const latest: string[] = [];
    const { container, rerender } = await mount(
      <Profile
        onSegmentClick={(id: string) => first.push(id)}
        route={route}
        sections
        segments={LEGS}
      />,
    );
    await remount(
      rerender,
      <Profile
        onSegmentClick={(id: string) => latest.push(id)}
        route={route}
        sections
        segments={LEGS}
      />,
    );
    fireEvent.click(presses(container)[0] as Element);

    expect(first).toEqual([]);
    expect(latest).toEqual(["lower"]);
  });

  test("presses nothing on a disabled profile, which still draws every chip", async () => {
    const pressed: string[] = [];
    const { container } = await mount(
      <Profile
        disabled
        onSegmentClick={(id: string) => pressed.push(id)}
        route={route}
        sections
        segments={LEGS}
      />,
    );
    for (const chip of chips(container)) {
      fireEvent.click(chip);
    }

    expect(chips(container)).toHaveLength(2);
    expect(presses(container)).toHaveLength(0);
    expect(pressed).toEqual([]);
  });

  test("presses nothing on a part handed a handler and disabled", () => {
    // The part a caller composes a layout of its own from: `disabled` wins over the handler.
    const pressed: string[] = [];
    const rows = itinerarySegmentRows(chainSeries, cumulativeElevation(chainSeries.points), LEGS);
    const part = (disabled: boolean) => (
      <ItineraryProfile.Sections
        disabled={disabled}
        onSegmentClick={(id: string) => pressed.push(id)}
        range={{ from: 0, to: chainSeries.totalDistance }}
        rows={rows}
        stats={[]}
        totalDistance={chainSeries.totalDistance}
        units={defaultUnits}
      />
    );
    const { container, rerender } = render(part(true));
    expect(presses(container)).toHaveLength(0);

    rerender(part(false));
    fireEvent.click(presses(container)[1] as Element);
    expect(pressed).toEqual(["group:upper"]);
  });
});

describe("the places on the curve", () => {
  /** Three waypoints stating three different icons, at three distances along the climb. */
  const PLACES = [
    { distance: 0, glyph: "flag-start", id: "start", name: "Start" },
    { distance: 150, glyph: "hut", id: "refuge", name: "Refuge" },
    { distance: 300, glyph: "droplet", id: "water", name: "Water" },
  ];

  test("draws each place as its own glyph, not thirty-three copies of one pin", async () => {
    // Read from the CONTROL glyph set, which answers `zoom-in` and knows nothing about a refuge,
    // every place on every curve would resolve to the same fallback, and an itinerary's seventeen
    // waypoints would differ only in colour.
    const { container } = await mount(<Profile places={PLACES} route={route} />);
    const drawn = [...container.querySelectorAll(".mtya-profile-waypoint-dot svg")].map(
      (svg) => svg.innerHTML,
    );

    expect(drawn).toHaveLength(PLACES.length);
    expect(new Set(drawn).size).toBe(PLACES.length);
  });

  test("falls back rather than drawing nothing for a glyph the set cannot answer", async () => {
    // A missing name renders NULL, which is a blank disc, indistinguishable from a mark the element
    // chose not to draw. The fallback is the honest answer.
    const { container } = await mount(
      <Profile
        places={[{ distance: 0, glyph: "not-a-glyph", id: "x", name: "X" }]}
        route={route}
      />,
    );
    expect(container.querySelector(".mtya-profile-waypoint-dot svg")).not.toBeNull();
  });

  test("opens under a pointer, naming itself", async () => {
    const { container } = await mount(<Profile places={PLACES} route={route} />);
    const mark = container.querySelectorAll(".mtya-profile-waypoint")[1] as Element;
    expect(mark.hasAttribute("data-open")).toBe(false);

    fireEvent.pointerEnter(mark);
    expect(mark.hasAttribute("data-open")).toBe(true);
    expect(mark.querySelector(".mtya-profile-waypoint-name")?.textContent).toBe("Refuge");

    fireEvent.pointerLeave(mark);
    expect(mark.hasAttribute("data-open")).toBe(false);
  });
});
