// @vitest-environment happy-dom

import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, test } from "vite-plus/test";

import type { IconProvider } from "@mountaya/elements/icons";

import { MountayaElementsProvider } from "../../headless/providers/MountayaElementsProvider.js";
import { controlGlyphIcon, markerGlyphIcon, markerGlyphTable, uiGlyphIcon } from "./glyphIcon.js";

afterEach(cleanup);

/**
 * An icon set that draws every name it is asked for as one line, whose end states the set and
 * whose view box states it again, so a drawn glyph says which seam answered and for which name.
 */
const seamIcons = (seam: string, viewBox: number): IconProvider => ({
  has: () => true,
  markup: (glyph) => `<path d="M0 0L${viewBox} ${viewBox}" id="${seam}:${glyph}" />`,
  name: seam,
  names: () => [],
  paint: "stroke",
  strokeWidth: 2,
  viewBox,
});

const uiSeam = seamIcons("ui", 20);
const controlSeam = seamIcons("control", 24);
const markerSeam = seamIcons("marker", 32);

const underThreeSeams = (children: ReactNode) => (
  <MountayaElementsProvider
    controlIcons={controlSeam}
    map={null}
    markerIcons={markerSeam}
    uiIcons={uiSeam}
  >
    {children}
  </MountayaElementsProvider>
);

/** The one glyph a case drew. */
const drawn = (): SVGSVGElement => {
  const found = document.querySelector("svg");
  if (found === null) {
    throw new Error("The adapter drew no glyph.");
  }

  return found;
};

// One component per adapter, built once at module scope as a table of them is: an adapter built
// during a render is a new component type at every pass.
const EditAction = uiGlyphIcon("action-edit");
const EditControl = controlGlyphIcon("action-edit");
const RefugeMarker = markerGlyphIcon("refuge");

describe("each adapter draws through its own seam", () => {
  test("uiGlyphIcon reads the outline set, uiIcons", () => {
    render(underThreeSeams(<EditAction />));

    expect(drawn().getAttribute("viewBox")).toBe("0 0 20 20");
    expect(drawn().querySelector("path")?.getAttribute("d")).toBe("M0 0L20 20");
  });

  test("controlGlyphIcon reads the filled control set, icons", () => {
    render(underThreeSeams(<EditControl />));

    expect(drawn().getAttribute("viewBox")).toBe("0 0 24 24");
  });

  test("markerGlyphIcon reads the set that draws places, markerIcons", () => {
    render(underThreeSeams(<RefugeMarker />));

    expect(drawn().getAttribute("viewBox")).toBe("0 0 32 32");
  });

  test("each adapter asks its seam for the name it was built with", () => {
    const asked: string[] = [];
    const recording = (seam: string): IconProvider => ({
      ...seamIcons(seam, 24),
      markup: (glyph) => {
        asked.push(`${seam}:${glyph}`);

        return '<path d="M0 0L1 1" />';
      },
    });

    render(
      <MountayaElementsProvider
        controlIcons={recording("control")}
        map={null}
        markerIcons={recording("marker")}
        uiIcons={recording("ui")}
      >
        <EditAction />
        <EditControl />
        <RefugeMarker />
      </MountayaElementsProvider>,
    );

    expect([...new Set(asked)].sort()).toEqual([
      "control:action-edit",
      "marker:refuge",
      "ui:action-edit",
    ]);
  });

  test("an adapter follows the set its seam holds at each render", () => {
    const view = render(underThreeSeams(<EditAction />));

    view.rerender(
      <MountayaElementsProvider
        controlIcons={controlSeam}
        map={null}
        markerIcons={markerSeam}
        uiIcons={seamIcons("another-ui", 48)}
      >
        <EditAction />
      </MountayaElementsProvider>,
    );

    expect(drawn().getAttribute("viewBox")).toBe("0 0 48 48");
  });
});

describe("what an adapter makes of the component shape's props", () => {
  test("a title names the glyph for a screen reader, as an image", () => {
    render(underThreeSeams(<EditAction title="Edit the segment" />));
    const named = screen.getByRole("img", { name: "Edit the segment" });

    expect(named).toBe(drawn());
    expect(named.hasAttribute("aria-hidden")).toBe(false);
    // An accessible name and no `<title>` child, which a browser also shows as a tooltip.
    expect(named.querySelector("title")).toBeNull();
  });

  test("a glyph with no title is hidden from a screen reader", () => {
    render(underThreeSeams(<EditAction />));

    expect(drawn().getAttribute("aria-hidden")).toBe("true");
    expect(drawn().hasAttribute("role")).toBe(false);
    expect(drawn().hasAttribute("aria-label")).toBe(false);
  });

  test("a number is the glyph's size, on both sides", () => {
    render(underThreeSeams(<EditAction size={22} />));

    expect(drawn().getAttribute("width")).toBe("22");
    expect(drawn().getAttribute("height")).toBe("22");
  });

  test.each([["1.5em"], ["22"], ["100%"]])(
    "a string size (%j) falls back to the glyph's own default, since a glyph is sized in pixels",
    (size) => {
      render(underThreeSeams(<EditAction size={size} />));

      expect(drawn().getAttribute("width")).toBe("16");
      expect(drawn().getAttribute("height")).toBe("16");
    },
  );

  test("no size is the glyph's own default", () => {
    render(underThreeSeams(<EditAction />));

    expect(drawn().getAttribute("width")).toBe("16");
  });

  test("a colour is painted inline, since a glyph draws in the current colour", () => {
    render(underThreeSeams(<EditAction color="#c2410c" />));

    expect(drawn().style.color).toBe("#c2410c");
    expect(drawn().getAttribute("stroke")).toBe("currentColor");
  });

  test("no colour leaves the glyph no inline style", () => {
    render(underThreeSeams(<EditAction />));

    expect(drawn().hasAttribute("style")).toBe(false);
  });

  test("a class reaches the drawn element", () => {
    render(underThreeSeams(<EditAction className="menu-icon" />));

    expect(drawn().getAttribute("class")).toBe("menu-icon");
  });

  test("a name its seam holds no shape for draws nothing", () => {
    const empty: IconProvider = {
      ...seamIcons("empty", 24),
      has: () => false,
      markup: () => undefined,
    };
    const view = render(
      <MountayaElementsProvider map={null} uiIcons={empty}>
        <EditAction />
      </MountayaElementsProvider>,
    );

    expect(view.container.innerHTML).toBe("");
  });
});

describe("markerGlyphTable", () => {
  const amenities = ["water", "toilets", "hot-meal"] as const;

  test("is keyed by every name it is given, and by nothing else", () => {
    const table = markerGlyphTable(amenities);

    expect(Object.keys(table).sort()).toEqual(["hot-meal", "toilets", "water"]);
  });

  test("draws each name as the marker glyph of that name by default", () => {
    const asked: string[] = [];
    const recording: IconProvider = {
      ...seamIcons("marker", 32),
      markup: (glyph) => {
        asked.push(glyph);

        return '<path d="M0 0L1 1" />';
      },
    };
    const table = markerGlyphTable(amenities);
    const Water = table.water;

    render(
      <MountayaElementsProvider map={null} markerIcons={recording}>
        <Water />
      </MountayaElementsProvider>,
    );

    expect([...new Set(asked)]).toEqual(["water"]);
  });

  test("draws each name through the glyph mapping it is given", () => {
    const asked: string[] = [];
    const recording: IconProvider = {
      ...seamIcons("marker", 32),
      markup: (glyph) => {
        asked.push(glyph);

        return '<path d="M0 0L1 1" />';
      },
    };
    const table = markerGlyphTable(amenities, (amenity) => `amenity-${amenity}`);
    const Water = table.water;
    const HotMeal = table["hot-meal"];

    render(
      <MountayaElementsProvider map={null} markerIcons={recording}>
        <Water />
        <HotMeal />
      </MountayaElementsProvider>,
    );

    expect([...new Set(asked)].sort()).toEqual(["amenity-hot-meal", "amenity-water"]);
  });

  test("reads the marker seam, never the two that draw chrome", () => {
    const table = markerGlyphTable(amenities);
    const Toilets = table.toilets;

    render(underThreeSeams(<Toilets />));

    expect(drawn().getAttribute("viewBox")).toBe("0 0 32 32");
  });

  test("answers an empty table for an empty vocabulary", () => {
    expect(markerGlyphTable([])).toEqual({});
  });

  test("gives each name a component of its own, one per table", () => {
    const table = markerGlyphTable(amenities);

    expect(table.water).not.toBe(table.toilets);
    expect(typeof table.water).toBe("function");
  });
});
