// @vitest-environment happy-dom

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";

import { lucideUiIconProvider, type MountayaMap } from "@mountaya/elements";
import { frElementsStrings } from "@mountaya/elements/i18n/fr";
import { defaultUnits } from "@mountaya/elements/profile";

import { MountayaElementsProvider } from "../../headless/providers/MountayaElementsProvider.js";
import { PreferencesPanel } from "../../panels/components/PreferencesPanel.js";
import { ControlGroup, ControlTooltip } from "../../primitives/components/ControlTooltip.js";
import { CompassControl } from "./CompassControl.js";
import { GeolocateControl } from "./GeolocateControl.js";
import { MapControls } from "./MapControls.js";
import { PanelControl } from "./PanelControl.js";
import { ZoomControl } from "./ZoomControl.js";

/** The French a page imported, held at module scope as a host holds it. */
const french = { fr: frElementsStrings };

/**
 * A map stand-in exposing only what the controls touch.
 *
 * Typed through the real interface so a rename on the facade breaks this rather than
 * silently leaving the tests asserting against a method that no longer exists.
 */
const fakeMap = () => {
  const calls: string[] = [];
  const listeners = new Set<(camera: unknown) => void>();
  // The pose and the zoom window the map answers when read, moved before its listeners are
  // told, as a map's are.
  let bearing = 0;
  let zoom = 12;
  let limits = { max: 22, min: -2 };
  // The element the map draws into, which a panel measures the room it leaves against.
  const container = document.createElement("div");

  const map = {
    geolocation: { permission: async () => "prompt" as const },
    getCamera: () => ({ bearing, center: [0, 0], pitch: 0, zoom }),
    getLanguage: () => "en",
    getZoomLimits: () => limits,
    loadLayers: async () => ({ overlays: [], terrains: [] }),
    locate: async () => {
      calls.push("locate");

      return [6.86, 45.83];
    },
    on: (_event: string, handler: (camera: unknown) => void) => {
      listeners.add(handler);

      return () => listeners.delete(handler);
    },
    raw: { getContainer: () => container },
    resetNorth: () => calls.push("resetNorth"),
    zoomIn: () => calls.push("zoomIn"),
    zoomOut: () => calls.push("zoomOut"),
  };

  const tell = () => {
    for (const listener of listeners) {
      listener({ bearing, center: [0, 0], pitch: 0, zoom });
    }
  };
  const moveTo = (next: number) => {
    bearing = next;
    tell();
  };
  const zoomTo = (next: number) => {
    zoom = next;
    tell();
  };
  const limitTo = (next: { max: number; min: number }) => {
    limits = next;
    tell();
  };

  return { calls, container, limitTo, map: map as unknown as MountayaMap, moveTo, zoomTo };
};

const withMap = (map: MountayaMap | null, children: ReactNode) => (
  <MountayaElementsProvider map={map}>{children}</MountayaElementsProvider>
);

beforeEach(() => {
  vi.restoreAllMocks();
});

// Explicit, because auto-cleanup only runs when vitest globals are enabled and they are not
// here. Without it every render stacks in the same document and getByRole finds two.
afterEach(cleanup);

describe("default behaviour drives the map", () => {
  test("zoom in and out call the map", () => {
    const { calls, map } = fakeMap();
    render(withMap(map, <ZoomControl />));

    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));

    expect(calls).toEqual(["zoomIn", "zoomOut"]);
  });

  test("the compass resets north", () => {
    const { calls, map } = fakeMap();
    render(withMap(map, <CompassControl />));

    fireEvent.click(screen.getByRole("button", { name: /north/i }));

    expect(calls).toEqual(["resetNorth"]);
  });
});

describe("an on* override suppresses the default entirely", () => {
  test("onZoomIn replaces the map call rather than adding to it", () => {
    const { calls, map } = fakeMap();
    const onZoomIn = vi.fn();
    render(withMap(map, <ZoomControl onZoomIn={onZoomIn} />));

    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));

    // Both firing would double every action for the studio, which routes through its own
    // mutation surface AND would hit the map directly.
    expect(onZoomIn).toHaveBeenCalledOnce();
    expect(calls).toEqual([]);
  });

  test("onResetNorth replaces the compass reset", () => {
    const { calls, map } = fakeMap();
    const onResetNorth = vi.fn();
    render(withMap(map, <CompassControl onResetNorth={onResetNorth} />));

    fireEvent.click(screen.getByRole("button", { name: /north/i }));

    expect(onResetNorth).toHaveBeenCalledOnce();
    expect(calls).toEqual([]);
  });

  test("onLocate replaces the geolocation request", () => {
    const { calls, map } = fakeMap();
    const onLocate = vi.fn();
    render(withMap(map, <GeolocateControl onLocate={onLocate} />));

    fireEvent.click(screen.getByRole("button", { name: /location/i }));

    expect(onLocate).toHaveBeenCalledOnce();
    expect(calls).toEqual([]);
  });

  test("locating reports a fix the application owns", () => {
    const { map } = fakeMap();
    const { rerender } = render(
      withMap(map, <GeolocateControl locating={false} onLocate={vi.fn()} />),
    );

    const button = screen.getByRole("button", { name: /location/i });
    expect(button.getAttribute("aria-busy")).toBe("false");

    // The pairing that makes this necessary: onLocate suppresses the default, and the
    // default is what sets the control's own in-flight state. Without the flag the button
    // would stay unpressed through every fix the application makes.
    rerender(withMap(map, <GeolocateControl locating onLocate={vi.fn()} />));

    expect(button.getAttribute("aria-busy")).toBe("true");
  });

  test("tooltipDisabled suppresses the bubble over the application's own surface", () => {
    const { map } = fakeMap();
    const { container, rerender } = render(withMap(map, <GeolocateControl />));

    fireEvent.mouseEnter(container.querySelector(".mtya-tooltip-anchor") as Element);
    expect(container.querySelector(".mtya-tooltip")).not.toBeNull();

    rerender(withMap(map, <GeolocateControl tooltipDisabled />));

    expect(container.querySelector(".mtya-tooltip")).toBeNull();
  });
});

describe("a handler makes its control live with no map at all", () => {
  test("zoom gates each half on its own handler", () => {
    // Halves, not a shared flag. A stack that overrides only zoom-in must not carry a live
    // zoom-out whose default it never wired: that button would look pressable and do
    // nothing, which is the one outcome worse than an obviously inert control.
    const onZoomIn = vi.fn();
    render(withMap(null, <ZoomControl onZoomIn={onZoomIn} />));

    const zoomIn = screen.getByRole("button", { name: "Zoom in" }) as HTMLButtonElement;
    expect(zoomIn.disabled).toBe(false);
    expect((screen.getByRole("button", { name: "Zoom out" }) as HTMLButtonElement).disabled).toBe(
      true,
    );

    fireEvent.click(zoomIn);

    expect(onZoomIn).toHaveBeenCalledOnce();
  });

  test("the compass is live once the reset is taken over", () => {
    const onResetNorth = vi.fn();
    render(withMap(null, <CompassControl onResetNorth={onResetNorth} />));

    const button = screen.getByRole("button", { name: /north/i }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);

    fireEvent.click(button);

    expect(onResetNorth).toHaveBeenCalledOnce();
  });

  test("geolocate is live once the request is taken over", () => {
    const onLocate = vi.fn();
    render(withMap(null, <GeolocateControl onLocate={onLocate} />));

    const button = screen.getByRole("button", { name: /location/i }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);

    fireEvent.click(button);

    expect(onLocate).toHaveBeenCalledOnce();
  });
});

describe("the stack's own controls", () => {
  /** The names of the controls the stack shows. */
  const shown = () =>
    screen.getAllByRole("button").map((button) => button.getAttribute("aria-label") ?? "");

  test("are the zoom, the layers, the preferences and the compass, with no flag stated", () => {
    // A new organization's embed: the locate and the points-of-interest controls are offered only
    // where the host turns them on.
    const { map } = fakeMap();
    render(withMap(map, <MapControls />));

    expect(shown()).toEqual([
      "Zoom in",
      "Zoom out",
      "Layers",
      "Preferences",
      "Reset bearing to north",
    ]);
  });

  test("follow the flags the host states", () => {
    const { map } = fakeMap();
    render(withMap(map, <MapControls compass={false} layers={false} zoom={false} />));

    expect(shown()).toEqual(["Preferences"]);
  });
});

describe("readiness and the run lock", () => {
  test("every control is inert until the map exists", () => {
    // The other half of the rule above: what a control waits for is something to drive, and
    // a stack with no handlers of its own has nothing else to fall back on.
    render(
      withMap(null, <MapControls compass geolocate layers={false} preferences={false} zoom />),
    );

    for (const button of screen.getAllByRole("button")) {
      expect(button).toHaveProperty("disabled", true);
    }
  });

  test("disabled still inerts a control whose default is suppressed", () => {
    // `disabled` is the caller's word and outranks every handler: the studio threads its
    // agent-run lock through it, and a presentational stack that stayed live under the lock
    // would let a user act while an agent drives.
    const onZoomIn = vi.fn();
    render(withMap(null, <ZoomControl disabled onZoomIn={onZoomIn} />));

    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));

    expect(onZoomIn).not.toHaveBeenCalled();
  });

  test("disabled inerts the whole stack together", () => {
    const { map } = fakeMap();
    render(withMap(map, <MapControls compass disabled geolocate zoom />));

    // Read once by the stack and threaded to every control, which is what stops a control
    // added to the stack later from shipping live while its siblings go inert.
    for (const button of screen.getAllByRole("button")) {
      expect(button).toHaveProperty("disabled", true);
    }
  });
});

describe("the zoom pair follows the map's zoom window", () => {
  /** Whether the named half of the pair is disabled. */
  const isDisabled = (name: "Zoom in" | "Zoom out"): boolean =>
    (screen.getByRole("button", { name }) as HTMLButtonElement).disabled;

  test("zoom in shuts at the ceiling and zoom out at the floor, each following the camera", () => {
    const { limitTo, map, zoomTo } = fakeMap();
    act(() => limitTo({ max: 14, min: 10 }));
    render(withMap(map, <ZoomControl />));

    expect([isDisabled("Zoom in"), isDisabled("Zoom out")]).toEqual([false, false]);

    act(() => zoomTo(14));
    expect([isDisabled("Zoom in"), isDisabled("Zoom out")]).toEqual([true, false]);

    act(() => zoomTo(10));
    expect([isDisabled("Zoom in"), isDisabled("Zoom out")]).toEqual([false, true]);
  });

  test("a window of one zoom shuts both halves", () => {
    const { limitTo, map, zoomTo } = fakeMap();
    act(() => {
      limitTo({ max: 12, min: 12 });
      zoomTo(12);
    });
    render(withMap(map, <ZoomControl />));

    expect([isDisabled("Zoom in"), isDisabled("Zoom out")]).toEqual([true, true]);
  });

  test("a window that moves with the camera standing still opens the half it held shut", () => {
    // The camera stays at 14 and the ceiling rises past it: nothing moves, so only the window's
    // own change can tell the pair that zoom in is open again.
    const { limitTo, map, zoomTo } = fakeMap();
    act(() => {
      limitTo({ max: 14, min: 10 });
      zoomTo(14);
    });
    render(withMap(map, <ZoomControl />));
    expect(isDisabled("Zoom in")).toBe(true);

    act(() => limitTo({ max: 16, min: 10 }));

    expect(isDisabled("Zoom in")).toBe(false);
  });

  test("a handler is gated by the window of the map in context, as the default is", () => {
    // The studio routes a press through its bus, which zooms this same map: a press past the
    // ceiling would do nothing, so the half is shut either way.
    const { limitTo, map, zoomTo } = fakeMap();
    act(() => {
      limitTo({ max: 14, min: 10 });
      zoomTo(14);
    });
    const onZoomIn = vi.fn();
    render(withMap(map, <ZoomControl onZoomIn={onZoomIn} />));

    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));

    expect(isDisabled("Zoom in")).toBe(true);
    expect(onZoomIn).not.toHaveBeenCalled();
  });

  test("disabled shuts both halves whatever the window", () => {
    const { map } = fakeMap();
    render(withMap(map, <ZoomControl disabled />));

    expect([isDisabled("Zoom in"), isDisabled("Zoom out")]).toEqual([true, true]);
  });
});

describe("the compass tracks the camera", () => {
  test("counter-rotates by the bearing", () => {
    const { map, moveTo } = fakeMap();
    const { container } = render(withMap(map, <CompassControl />));

    // Wrapped in act: the bearing arrives through a map subscription, outside React's own
    // event handling, so without this the assertion runs before the re-render.
    act(() => moveTo(90));

    // Counter-rotation, not rotation. A bearing of 90 turns the map clockwise, so a rose
    // that keeps pointing at true north must turn anticlockwise. Rotating it the same way
    // produces a compass that confidently points the wrong way and still moves plausibly.
    expect(container.querySelector(".mtya-compass-rose")).toHaveProperty(
      "style.transform",
      "rotate(-90deg)",
    );
  });
});

describe("panels", () => {
  test("a panel a control opens is titled with the control's label", () => {
    // As the map studio's floating panels are. The title is for the eye: the group the control
    // opens is already named by the same label, so it is hidden from assistive technology.
    const { map } = fakeMap();
    const { container } = render(withMap(map, <MapControls layers preferences />));

    fireEvent.click(screen.getByRole("button", { name: "Layers" }));
    const layersTitle = container.querySelector(".mtya-panel .mtya-panel-title");
    expect(layersTitle?.textContent).toBe("Layers");
    expect(layersTitle?.getAttribute("aria-hidden")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Preferences" }));
    expect(container.querySelector(".mtya-panel .mtya-panel-title")?.textContent).toBe(
      "Preferences",
    );
  });

  test("a panel mounted on its own draws no title", () => {
    const { map } = fakeMap();
    const { container } = render(
      withMap(
        map,
        <PreferencesPanel onPreferencesChange={() => undefined} preferences={defaultUnits} />,
      ),
    );

    expect(container.querySelector(".mtya-panel")).not.toBeNull();
    expect(container.querySelector(".mtya-panel-title")).toBeNull();
  });

  test("a panel toggle reads as expanded while its panel is open", () => {
    const { map } = fakeMap();
    render(withMap(map, <MapControls layers />));

    const button = screen.getByRole("button", { name: "Layers" });
    expect(button.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
  });

  test("a panel toggle names the panel it discloses, and Escape inside the panel closes it", () => {
    const { map } = fakeMap();
    render(withMap(map, <MapControls layers />));

    const toggle = screen.getByRole("button", { name: "Layers" });
    fireEvent.click(toggle);

    const controlled = toggle.getAttribute("aria-controls");
    const panel = controlled === null ? null : document.getElementById(controlled);
    expect(panel).not.toBeNull();
    expect(panel?.getAttribute("role")).toBe("group");
    expect(panel?.getAttribute("aria-label")).toBe("Layers");
    expect(toggle.getAttribute("aria-pressed")).toBeNull();

    if (panel === null) {
      throw new Error("The toggle names no panel in the document.");
    }

    fireEvent.keyDown(panel.querySelector("*") ?? panel, { key: "Escape" });

    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.getAttribute("aria-controls")).toBeNull();
    expect(document.activeElement).toBe(toggle);
  });

  test("pressing a non-panel control dismisses the open panel", () => {
    const { map } = fakeMap();
    render(withMap(map, <MapControls layers zoom />));

    fireEvent.click(screen.getByRole("button", { name: "Layers" }));
    expect(screen.getByRole("button", { name: "Layers" }).getAttribute("aria-expanded")).toBe(
      "true",
    );

    fireEvent.pointerDown(screen.getByRole("button", { name: "Zoom in" }));

    expect(screen.getByRole("button", { name: "Layers" }).getAttribute("aria-expanded")).toBe(
      "false",
    );
  });

  test("a press on the panel button's own SVG glyph does not dismiss it", () => {
    const { map } = fakeMap();
    const { container } = render(withMap(map, <MapControls layers />));

    const button = screen.getByRole("button", { name: "Layers" });
    fireEvent.click(button);

    // A press on the inline SVG targets an SVGElement: an Element, but NOT an HTMLElement. A
    // dismissal matched against HTMLElement skips the exemption, closes the panel a beat before
    // the button's own toggle reopens it, and the panel appears stuck open, only when clicking
    // the icon and never the margin, which is why review does not see it.
    const glyph = container.querySelector('[data-mtya-control="layers"] svg');
    expect(glyph).not.toBeNull();

    fireEvent.pointerDown(glyph as Element, { bubbles: true });

    expect(button.getAttribute("aria-expanded")).toBe("true");
  });

  test("a press inside an open built-in panel leaves it open, and the option's change lands", () => {
    const { map } = fakeMap();
    const onPreferencesChange = vi.fn();
    const { container } = render(
      withMap(
        map,
        <MapControls
          preferences
          preferencesPanel={{ onPreferencesChange, preferences: defaultUnits }}
          zoom
        />,
      ),
    );

    const toggle = screen.getByRole("button", { name: "Preferences" });
    fireEvent.click(toggle);

    // The press comes first and the click after it, as a mouse and a finger both send them. A
    // panel that left on the press would be gone before the click that picks the option.
    const imperial = screen.getByRole("radio", { name: "Imperial" });
    fireEvent.pointerDown(imperial);

    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector(".mtya-panel-floating")).not.toBeNull();

    fireEvent.click(imperial);

    expect(onPreferencesChange).toHaveBeenCalledWith({ ...defaultUnits, length: "imperial" });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
  });

  test("a press on the floating panel's own padding leaves it open", () => {
    const { map } = fakeMap();
    const { container } = render(withMap(map, <MapControls layers zoom />));

    const toggle = screen.getByRole("button", { name: "Layers" });
    fireEvent.click(toggle);

    fireEvent.pointerDown(container.querySelector(".mtya-panel-floating") as Element);

    expect(toggle.getAttribute("aria-expanded")).toBe("true");
  });

  test("a toggle asks for the state the press wants, not the one it left", () => {
    // The control is controlled, so `open` is the caller's and the press is a request. Handing
    // back the CURRENT value, or nothing at all, leaves every caller re-deriving `!open` from
    // what it just rendered, and the two disagree for exactly as long as a press and a
    // re-render are apart.
    const { map } = fakeMap();
    const onToggle = vi.fn();
    const { rerender } = render(
      withMap(
        map,
        <PanelControl
          glyph="layers"
          kind="layers"
          label="Layers"
          onToggle={onToggle}
          open={false}
          tooltipDescription="Pick a base map"
          tooltipTitle="Layers"
        />,
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: "Layers" }));
    expect(onToggle).toHaveBeenLastCalledWith(true);

    rerender(
      withMap(
        map,
        <PanelControl
          glyph="layers"
          kind="layers"
          label="Layers"
          onToggle={onToggle}
          open
          tooltipDescription="Pick a base map"
          tooltipTitle="Layers"
        />,
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: "Layers" }));
    expect(onToggle).toHaveBeenLastCalledWith(false);
  });

  test("a toggle with no panel of its own is the button alone", () => {
    const { map } = fakeMap();
    const { container } = render(
      withMap(
        map,
        <PanelControl
          glyph="layers"
          kind="layers"
          label="Layers"
          onToggle={() => undefined}
          open
          tooltipDescription="Pick a base map"
          tooltipTitle="Layers"
        />,
      ),
    );

    // The application draws the panel somewhere else, so the anchor holds no floating
    // surface: an empty positioned box beside the button is a layout artefact, not a panel.
    expect(screen.getByRole("button", { name: "Layers" }).getAttribute("aria-expanded")).toBe(
      "true",
    );
    expect(container.querySelector(".mtya-panel-floating")).toBeNull();
  });
});

describe("a panel slot handed one of React's empty values is no panel", () => {
  test.each([
    ["null", null],
    ["false", false],
    ["undefined", undefined],
  ])("an open toggle whose children are %s draws no floating box", (_name, children) => {
    const { map } = fakeMap();
    const { container } = render(
      withMap(
        map,
        <PanelControl
          glyph="layers"
          kind="layers"
          label="Layers"
          onToggle={() => undefined}
          open
          tooltipDescription="Pick a base map"
          tooltipTitle="Layers"
        >
          {children}
        </PanelControl>,
      ),
    );

    expect(container.querySelector(".mtya-panel-floating")).toBeNull();
  });

  test("a panel that is there is drawn", () => {
    const { map } = fakeMap();
    const { container } = render(
      withMap(
        map,
        <PanelControl
          glyph="layers"
          kind="layers"
          label="Layers"
          onToggle={() => undefined}
          open
          tooltipDescription="Pick a base map"
          tooltipTitle="Layers"
        >
          <p>Terrain</p>
        </PanelControl>,
      ),
    );

    expect(container.querySelector(".mtya-panel-floating")?.textContent).toBe("Terrain");
  });
});

describe("a controlled stack reads the panel state and never writes it", () => {
  test("the built-in toggle asks through onTogglePanel", () => {
    const { map } = fakeMap();
    const onTogglePanel = vi.fn();
    render(withMap(map, <MapControls layers onTogglePanel={onTogglePanel} openPanel={null} />));

    const button = screen.getByRole("button", { name: "Layers" });
    fireEvent.click(button);

    // Asked, not taken: the stack holds no state of its own once the application owns it,
    // so the button stays unheld until the answer comes back as a new openPanel.
    expect(onTogglePanel).toHaveBeenCalledWith("layers");
    expect(button.getAttribute("aria-expanded")).toBe("false");
  });

  test("a null openPanel is controlled, not unset", () => {
    const { map } = fakeMap();
    render(withMap(map, <MapControls layers openPanel={null} />));

    fireEvent.click(screen.getByRole("button", { name: "Layers" }));

    // The trap this guards: reading controlled-ness off the VALUE rather than the prop
    // would treat a closed controlled stack as uncontrolled and start writing state the
    // application believes it owns, which reads as a panel that opens and then fights.
    expect(screen.getByRole("button", { name: "Layers" }).getAttribute("aria-expanded")).toBe(
      "false",
    );
  });

  test("a press elsewhere in the stack asks through onClosePanel", () => {
    const { map } = fakeMap();
    const onClosePanel = vi.fn();
    render(
      withMap(
        map,
        <MapControls onClosePanel={onClosePanel} openPanel="layers" zoom>
          <PanelControl
            glyph="layers"
            kind="layers"
            label="Layers"
            onToggle={() => undefined}
            open
            tooltipDescription="Pick a base map"
            tooltipTitle="Layers"
          />
        </MapControls>,
      ),
    );

    fireEvent.pointerDown(screen.getByRole("button", { name: "Zoom in" }));

    expect(onClosePanel).toHaveBeenCalledOnce();
  });

  test("a press on a composed panel toggle is exempt from the dismissal", () => {
    const { map } = fakeMap();
    const onClosePanel = vi.fn();
    render(
      withMap(
        map,
        <MapControls layers={false} onClosePanel={onClosePanel} openPanel="layers">
          <PanelControl
            glyph="layers"
            kind="layers"
            label="Layers"
            onToggle={() => undefined}
            open
            tooltipDescription="Pick a base map"
            tooltipTitle="Layers"
          />
        </MapControls>,
      ),
    );

    // The exemption reads the panel the press landed in, so a toggle the application composed
    // itself is recognised exactly as a built-in one is. Otherwise its own press would dismiss
    // the panel a beat before its toggle reopened it.
    fireEvent.pointerDown(screen.getByRole("button", { name: "Layers" }));

    expect(onClosePanel).not.toHaveBeenCalled();
  });

  /** A stack holding one panel of the application's own, under a kind the stack does not ship. */
  const SharePanelStack = ({ onClosePanel }: { readonly onClosePanel: () => void }) => {
    const [open, setOpen] = useState<string | null>("share");

    return (
      <MapControls
        onClosePanel={() => {
          onClosePanel();
          setOpen(null);
        }}
        openPanel={open}
        zoom
      >
        <PanelControl
          glyph="share"
          kind="share"
          label="Share"
          onToggle={(next) => setOpen(next ? "share" : null)}
          open={open === "share"}
          tooltipDescription="Send this map to someone"
          tooltipTitle="Share"
        >
          <button type="button">Copy the link</button>
        </PanelControl>
      </MapControls>
    );
  };

  test("a panel of the application's own kind is named by openPanel and keeps its own press", () => {
    const { map } = fakeMap();
    const onClosePanel = vi.fn();
    render(withMap(map, <SharePanelStack onClosePanel={onClosePanel} />));

    const toggle = screen.getByRole("button", { name: "Share" });

    // Its own press is the toggle's to answer: a dismissal here would close the panel on the
    // press and the click after it would open it again.
    fireEvent.pointerDown(toggle);
    expect(onClosePanel).not.toHaveBeenCalled();

    // A press inside its panel is no dismissal either.
    fireEvent.pointerDown(screen.getByRole("button", { name: "Copy the link" }));
    expect(onClosePanel).not.toHaveBeenCalled();
    expect(toggle.getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
  });

  test("a press elsewhere in the stack dismisses a panel of the application's own kind", () => {
    const { map } = fakeMap();
    const onClosePanel = vi.fn();
    render(withMap(map, <SharePanelStack onClosePanel={onClosePanel} />));

    fireEvent.pointerDown(screen.getByRole("button", { name: "Zoom in" }));

    expect(onClosePanel).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Share" }).getAttribute("aria-expanded")).toBe(
      "false",
    );
  });
});

describe("an uncontrolled stack mixes its own panels with the application's", () => {
  test("a press on a toggle the stack does not hold dismisses the built-in panel it opened", () => {
    const { map } = fakeMap();
    render(
      withMap(
        map,
        <MapControls layers>
          <PanelControl
            glyph="share"
            kind="share"
            label="Share"
            onToggle={() => undefined}
            open={false}
            tooltipDescription="Send this map to someone"
            tooltipTitle="Share"
          />
        </MapControls>,
      ),
    );

    const layers = screen.getByRole("button", { name: "Layers" });
    fireEvent.click(layers);
    expect(layers.getAttribute("aria-expanded")).toBe("true");

    // Nothing the stack holds answers this toggle, so its press is a press elsewhere: left
    // exempt, the built-in panel would stay open beside the one the application then opens.
    fireEvent.pointerDown(screen.getByRole("button", { name: "Share" }));

    expect(layers.getAttribute("aria-expanded")).toBe("false");
  });

  test("a press on another built-in toggle swaps the panel through that toggle", () => {
    const { map } = fakeMap();
    render(withMap(map, <MapControls layers preferences />));

    const layers = screen.getByRole("button", { name: "Layers" });
    const preferences = screen.getByRole("button", { name: "Preferences" });
    fireEvent.click(layers);

    fireEvent.pointerDown(preferences);
    fireEvent.click(preferences);

    expect(layers.getAttribute("aria-expanded")).toBe("false");
    expect(preferences.getAttribute("aria-expanded")).toBe("true");
  });
});

describe("a stack given the preferences flag and no panel props holds the set itself", () => {
  test("pressing a row checks it", () => {
    const { map } = fakeMap();
    render(withMap(map, <MapControls preferences />));

    fireEvent.click(screen.getByRole("button", { name: "Preferences" }));

    const metric = screen.getByRole("radio", { name: "Metric" }) as HTMLInputElement;
    const imperial = screen.getByRole("radio", { name: "Imperial" }) as HTMLInputElement;
    expect(metric.checked).toBe(true);

    fireEvent.click(imperial);

    expect(imperial.checked).toBe(true);
    expect(metric.checked).toBe(false);
  });

  test("a row of another group keeps the choice already made", () => {
    const { map } = fakeMap();
    render(withMap(map, <MapControls preferences />));

    fireEvent.click(screen.getByRole("button", { name: "Preferences" }));
    fireEvent.click(screen.getByRole("radio", { name: "Imperial" }));
    fireEvent.click(screen.getByRole("radio", { name: "Fahrenheit" }));

    expect((screen.getByRole("radio", { name: "Imperial" }) as HTMLInputElement).checked).toBe(
      true,
    );
    expect((screen.getByRole("radio", { name: "Fahrenheit" }) as HTMLInputElement).checked).toBe(
      true,
    );
  });

  test("the language row starts on the language the provider selected", () => {
    const { map } = fakeMap();
    render(
      <MountayaElementsProvider language="fr" map={map} translations={french}>
        <MapControls preferences />
      </MountayaElementsProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Préférences" }));

    expect((screen.getByRole("radio", { name: "Français" }) as HTMLInputElement).checked).toBe(
      true,
    );
  });

  test("a stack handed the panel's props reads them and holds nothing", () => {
    const { map } = fakeMap();
    const onPreferencesChange = vi.fn();
    render(
      withMap(
        map,
        <MapControls
          preferences
          preferencesPanel={{ onPreferencesChange, preferences: defaultUnits }}
        />,
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: "Preferences" }));
    fireEvent.click(screen.getByRole("radio", { name: "Imperial" }));

    expect(onPreferencesChange).toHaveBeenCalledWith({ ...defaultUnits, length: "imperial" });
    expect((screen.getByRole("radio", { name: "Metric" }) as HTMLInputElement).checked).toBe(true);
  });
});

describe("strings", () => {
  test("default to English", () => {
    const { map } = fakeMap();
    render(withMap(map, <ZoomControl />));

    expect(screen.getByRole("button", { name: "Zoom in" })).toBeTruthy();
  });

  test("a partial override keeps every key it did not name", () => {
    const { map } = fakeMap();
    render(
      <MountayaElementsProvider map={map} strings={{ controls: { zoomIn: "Agrandir" } }}>
        <ZoomControl />
      </MountayaElementsProvider>,
    );

    // The failure a shallow merge would produce: an overridden section blanks every key it
    // did not name, and the symptom is an empty aria-label rather than an error.
    expect(screen.getByRole("button", { name: "Agrandir" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Zoom out" })).toBeTruthy();
  });
});

describe("icons", () => {
  test("draw through the provider, with its paint mode", () => {
    const { map } = fakeMap();
    const { container } = render(withMap(map, <ZoomControl />));

    const svg = container.querySelector(".mtya-control-button svg");

    // Lucide is stroke-based. Painting it as a fill renders nothing at all (a blank
    // button, with no error), so the mode is read from the provider rather than assumed.
    expect(svg?.getAttribute("stroke")).toBe("currentColor");
    expect(svg?.getAttribute("fill")).toBe("none");
  });

  test("a supplied set replaces the bundled one", () => {
    const { map } = fakeMap();
    const custom = {
      ...lucideUiIconProvider,
      markup: (glyph: string) => (glyph === "zoom-in" ? '<circle cx="1" cy="2" r="3" />' : ""),
      name: "custom",
      paint: "fill" as const,
    };

    const { container } = render(
      <MountayaElementsProvider controlIcons={custom} map={map}>
        <ZoomControl />
      </MountayaElementsProvider>,
    );

    expect(container.querySelector("circle")).not.toBeNull();
    expect(container.querySelector(".mtya-control-button svg")?.getAttribute("fill")).toBe(
      "currentColor",
    );
  });
});

describe("a tooltip describes the control it is beside", () => {
  test("a focused control names the open bubble as its description", () => {
    // The bubble's second line is the only place the control's purpose is written. An id and a
    // tooltip role nothing points at leave a keyboard reader with the control's name alone.
    const { map } = fakeMap();
    const { container } = render(withMap(map, <ZoomControl />));
    const zoomIn = screen.getByRole("button", { name: "Zoom in" });

    expect(zoomIn.hasAttribute("aria-describedby")).toBe(false);

    fireEvent.focus(zoomIn);

    const bubble = container.querySelector(".mtya-tooltip");
    expect(bubble?.id).toBeTruthy();
    expect(zoomIn.getAttribute("aria-describedby")).toBe(bubble?.id);
  });

  test("a closed bubble is named by nothing, since it is not in the document", () => {
    const { map } = fakeMap();
    render(withMap(map, <ZoomControl />));
    const zoomIn = screen.getByRole("button", { name: "Zoom in" });

    fireEvent.focus(zoomIn);
    fireEvent.blur(zoomIn);

    expect(zoomIn.hasAttribute("aria-describedby")).toBe(false);
  });

  test("a suppressed bubble is named by nothing either", () => {
    const { map } = fakeMap();
    render(withMap(map, <GeolocateControl tooltipDisabled />));
    const button = screen.getByRole("button", { name: "Show my location" });

    fireEvent.focus(button);

    expect(button.hasAttribute("aria-describedby")).toBe(false);
  });

  test("a control described by something of its own keeps it, with the bubble after", () => {
    const { map } = fakeMap();
    const { container } = render(
      withMap(
        map,
        <ControlTooltip description="Zoom the map in." title="Zoom in">
          <button aria-describedby="shortcut" type="button">
            +
          </button>
        </ControlTooltip>,
      ),
    );
    const button = screen.getByRole("button", { name: "+" });

    fireEvent.focus(button);

    expect(button.getAttribute("aria-describedby")).toBe(
      `shortcut ${container.querySelector(".mtya-tooltip")?.id}`,
    );
  });
});

describe("what a stack opens, it opens over the map", () => {
  /** The sheet without its comments, so a selector quoted in prose is not read as a rule. */
  const sheet = readFileSync(join(import.meta.dirname, "..", "..", "styles.css"), "utf8").replace(
    /\/\*[\s\S]*?\*\//g,
    "",
  );

  /** The declarations of every rule whose selector names `position` and `surface`. */
  const declarationsFor = (position: string, surface: string): string =>
    [...sheet.matchAll(/([^{}]+)\{([^}]*)\}/g)]
      .filter(
        ([, selector = ""]) =>
          selector.includes(`[data-position="${position}"]`) && selector.includes(surface),
      )
      .map(([, , declarations = ""]) => declarations)
      .join("\n");

  /** Everything a control floats beside itself, and so everything a corner has to turn round. */
  const surfaces = [
    ".mtya-tooltip:not([data-side])",
    ".mtya-panel-floating",
    ".mtya-streetview-notice",
  ];

  test.each(["top-left", "bottom-left"])(
    "a stack at %s opens its bubbles, panels and notices toward the inline end",
    (position) => {
      // A CSS assertion, as the group's are: happy-dom applies no stylesheet. A stack on the
      // inline-start edge that opened these toward the inline start would open them off the map.
      for (const surface of surfaces) {
        const declarations = declarationsFor(position, surface);

        expect(declarations, surface).toMatch(/inset-inline-start:\s*calc\(100% \+ 8px\)/);
        expect(declarations, surface).toMatch(/inset-inline-end:\s*auto/);
      }
    },
  );

  test.each(["bottom-left", "bottom-right"])(
    "a stack at %s opens its panels and notices upward",
    (position) => {
      for (const surface of [".mtya-panel-floating", ".mtya-streetview-notice"]) {
        const declarations = declarationsFor(position, surface);

        expect(declarations, surface).toMatch(/inset-block-end:\s*0/);
        expect(declarations, surface).toMatch(/inset-block-start:\s*auto/);
      }
    },
  );

  test("a stack at top-right turns nothing round, since that is where the sheet starts from", () => {
    for (const surface of surfaces) {
      expect(declarationsFor("top-right", surface), surface).toBe("");
    }
  });

  test("a tooltip states a side only when its caller chose one", () => {
    // The side a bubble opens on is the stack's to decide, from its corner. A side written on
    // every bubble would be one the sheet had to override, corner by corner.
    const { map } = fakeMap();
    const { container, rerender } = render(withMap(map, <ZoomControl />));

    fireEvent.mouseEnter(container.querySelector(".mtya-tooltip-anchor") as Element);
    expect(container.querySelector(".mtya-tooltip")?.hasAttribute("data-side")).toBe(false);

    rerender(
      withMap(
        map,
        <ControlTooltip description="Zoom the map in." side="right" title="Zoom in">
          <button type="button">+</button>
        </ControlTooltip>,
      ),
    );
    fireEvent.mouseEnter(container.querySelector(".mtya-tooltip-anchor") as Element);

    expect(container.querySelector(".mtya-tooltip")?.getAttribute("data-side")).toBe("right");
  });

  test("a panel is laid out over the map as the embed lays out its own", () => {
    // `geo.panels.layout`: on a wide map the panel grows to the map's bottom edge from its own
    // top, and on a map no wider than 576 it fills the width its corner leaves, keeps 16 more
    // under it and draws its layer pictures 40 tall.
    const { container, map } = fakeMap();
    const frame = { bottom: 520, left: 0, right: 1024, top: 0 };
    const box = (edges: { bottom: number; left: number; right: number; top: number }) =>
      edges as DOMRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this === container) {
        return box(frame);
      }

      return this.dataset.mtyaPanel === "layers"
        ? box({
            bottom: frame.top + 140,
            left: frame.right - 52,
            right: frame.right - 16,
            top: 104,
          })
        : box({ bottom: 0, left: 0, right: 0, top: 0 });
    });
    const panelStyle = () => screen.getByRole("group", { name: "Layers" }).style;

    render(withMap(map, <MapControls layers />));
    fireEvent.click(screen.getByRole("button", { name: "Layers" }));
    // 520px of map, less the 104px above the panel.
    expect(panelStyle().getPropertyValue("--mtya-panel-room")).toBe("416px");
    expect(panelStyle().getPropertyValue("--mtya-panel-picture-height")).toBe("52px");
    expect(panelStyle().getPropertyValue("--mtya-panel-fill")).toBe("");

    cleanup();
    frame.right = 390;
    render(withMap(map, <MapControls layers />));
    fireEvent.click(screen.getByRole("button", { name: "Layers" }));
    // 520 less 104, less the 16 a narrow map keeps under its panel; and the 338px left of the
    // control less the 8px gap and the 16px inset.
    expect(panelStyle().getPropertyValue("--mtya-panel-room")).toBe("400px");
    expect(panelStyle().getPropertyValue("--mtya-panel-picture-height")).toBe("40px");
    expect(panelStyle().getPropertyValue("--mtya-panel-fill")).toBe("314px");

    // From a bottom corner the panel opens upward: the room above the control's bottom edge.
    cleanup();
    frame.right = 1024;
    render(withMap(map, <MapControls layers position="bottom-right" />));
    fireEvent.click(screen.getByRole("button", { name: "Layers" }));
    expect(panelStyle().getPropertyValue("--mtya-panel-room")).toBe("124px");

    cleanup();
    render(
      <PanelControl
        glyph="layers"
        kind="mine"
        label="Mine"
        onToggle={() => undefined}
        open
        tooltipDescription="Mine."
        tooltipTitle="Mine"
      >
        <div />
      </PanelControl>,
    );
    expect(
      screen.getByRole("group", { name: "Mine" }).style.getPropertyValue("--mtya-panel-room"),
    ).toBe("");
    expect(sheet).toMatch(
      /\.mtya-panel\s*\{[^}]*max-block-size:\s*var\(--mtya-panel-room,\s*70vh\)/,
    );
  });

  test("the stack states its corner where the sheet reads it", () => {
    const { map } = fakeMap();
    const { container } = render(withMap(map, <MapControls position="bottom-left" zoom />));

    expect(container.querySelector(".mtya-controls")?.getAttribute("data-position")).toBe(
      "bottom-left",
    );
  });
});

describe("a group joins its buttons into one surface", () => {
  test("the flush rule reaches a button nested inside a panel anchor", () => {
    // A CSS assertion because no DOM one can catch this: happy-dom applies no stylesheet, so
    // a group whose buttons keep their own radius and shadow renders identically in a test
    // and wrongly on screen. `PanelControl` wraps its button in `.mtya-panel-anchor` (and a
    // tooltip wraps it again), so a CHILD selector silently misses every panel toggle and the
    // group reads as two separate chips.
    const css = readFileSync(join(import.meta.dirname, "..", "..", "styles.css"), "utf8");
    // The rules whose selector OPENS on the group: a selector that merely lists the two classes,
    // as the block a control declares on its own does, is not a rule about a group's buttons.
    const grouped = [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{[^}]*\}/g)]
      .map(([, selector]) => (selector ?? "").trim())
      .filter((selector) => /^\.mtya-control-group[^{]*\.mtya-control-button/.test(selector));

    // The flattening rule is the one that names no end of the group.
    const flush = grouped.filter(
      (rule) => !rule.includes(":first-child") && !rule.includes(":last-child"),
    );

    expect(flush).toHaveLength(1);

    // The invariant is the BUTTON hop, not the absence of `>` anywhere in the selector: the
    // end-cap rules below reach the group's direct CHILD (the wrapper) and then descend to the
    // button, which is the same nesting this test exists to protect. A `> .mtya-control-button`
    // is what misses a panel toggle.
    for (const rule of grouped) {
      expect(rule).not.toMatch(/>\s*\.mtya-control-button/);
    }
  });

  test("the group rounds its ends instead of clipping, so a tooltip can leave the box", () => {
    // `overflow: hidden` on the group is the obvious way to round a stack of square buttons
    // into one chip, and it renders every tooltip in the group to zero pixels: ControlTooltip
    // lays its bubble out as an absolutely positioned sibling of the button, entirely outside
    // the group box. The grouped buttons (zoom in/out, layers, preferences) lose their tooltips
    // while the ungrouped Street View, geolocate and compass keep theirs, so the stack reads as
    // half-labelled rather than as anything broken.
    const css = readFileSync(join(import.meta.dirname, "..", "..", "styles.css"), "utf8");
    const group = css.match(/\.mtya-control-group\s*\{[^}]*\}/)?.[0] ?? "";

    expect(group).not.toBe("");
    expect(group).not.toMatch(/overflow/);

    // The rounding is carried by the end buttons rather than by a clip: both ends, both
    // orientations, or one corner of the chip silently squares off.
    for (const orientation of ["vertical", "horizontal"]) {
      for (const end of ["first-child", "last-child"]) {
        expect(css).toContain(
          `.mtya-control-group[data-orientation="${orientation}"] > :${end} .mtya-control-button`,
        );
      }
    }
  });

  test("PanelControl really does nest its button, which is why the above matters", () => {
    const { map } = fakeMap();
    const { container } = render(
      withMap(
        map,
        <ControlGroup>
          <PanelControl
            glyph="layers"
            kind="layers"
            label="Layers"
            onToggle={() => {}}
            open={false}
            tooltipDescription="Pick what the map draws"
            tooltipTitle="Layers"
          />
        </ControlGroup>,
      ),
    );

    // Positive control: if PanelControl ever stopped wrapping, the child selector would be
    // fine again and the rule above would be over-strict rather than load-bearing.
    expect(container.querySelector(".mtya-control-group > .mtya-control-button")).toBeNull();
    expect(container.querySelector(".mtya-control-group .mtya-control-button")).not.toBeNull();
  });

  test("a group marks itself disabled only when told, leaving each control its own", () => {
    const { map } = fakeMap();
    const { container } = render(
      withMap(
        map,
        <ControlGroup disabled>
          <PanelControl
            glyph="layers"
            kind="layers"
            label="Layers"
            onToggle={() => {}}
            open={false}
            tooltipDescription="Pick what the map draws"
            tooltipTitle="Layers"
          />
        </ControlGroup>,
      ),
    );

    expect(container.querySelector(".mtya-control-group")?.getAttribute("data-disabled")).toBe(
      "true",
    );
    // The group ALWAYS publishes its orientation, because the end-cap radii are keyed on it.
    // `overflow: hidden` would round the same corners and need nothing from the markup; the
    // end-cap radii need the attribute, so a group that stopped emitting it renders four square
    // corners with every CSS assertion above still green.
    expect(container.querySelector(".mtya-control-group")?.getAttribute("data-orientation")).toBe(
      "vertical",
    );
    // The child was NOT disabled by the group: a group regularly holds one live control
    // beside a gated one, so the flag describes the surface and nothing else.
    expect((screen.getByRole("button", { name: "Layers" }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });
});
