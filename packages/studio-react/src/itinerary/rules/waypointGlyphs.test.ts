import { expect, test } from "vite-plus/test";

import { DEFAULT_WAYPOINT_COLOR } from "@mountaya/elements/icons";
import { waypointIconSchema } from "@mountaya/studio";

import { WAYPOINT_FALLBACK_ICON, waypointGlyphTable } from "./waypointGlyphs.js";

test("waypointGlyphTable spans the renderer vocabulary and carries nothing else", () => {
  // Both directions at once, and both hold by construction rather than by upkeep: the table is
  // built FROM the schema, so its keys and the enum cannot drift apart. Asserted anyway, because
  // construction is a property of ONE expression and that expression is what a refactor reaches
  // for. Rebuilt from the narrower user vocabulary it would lose the two auto-emitted endpoint
  // glyphs, and every endpoint marker would need a second fallback nobody has written.
  expect(Object.keys(waypointGlyphTable).sort()).toEqual([...waypointIconSchema.options].sort());

  // The positive control: an empty options list would satisfy that equality over nothing.
  expect(waypointIconSchema.options.length).toBeGreaterThan(30);
});

test("waypointGlyphTable gives every icon its own component", () => {
  // One adapter per name, so React sees a stable and distinct component type per icon. A table
  // that reused one entry would re-render the right shape and remount the wrong rows.
  //
  // Whether two names draw two SHAPES is a question about the installed set rather than about
  // this table.
  const components = new Set(Object.values(waypointGlyphTable));

  expect(components.size).toBe(Object.keys(waypointGlyphTable).length);
});

test("the renderer default icon is a valid icon", () => {
  expect(waypointIconSchema.options).toContain(WAYPOINT_FALLBACK_ICON);
  expect(WAYPOINT_FALLBACK_ICON).toBe("map-pin");
  // The default icon resolves through the glyph map like any other.
  expect(waypointGlyphTable[WAYPOINT_FALLBACK_ICON]).toBeDefined();
});

test("this module publishes no second fallback colour", async () => {
  // No colour fallback is exported here. A second fallback colour beside DEFAULT_WAYPOINT_COLOR,
  // read by the sidenav, the profile overlay and the draft preview while the map and the tile
  // builder read the default blue, would show one waypoint in two colours depending on which
  // surface you looked at.
  //
  // Asserted over the module's OWN exports rather than by grepping for the name, so a constant
  // of that kind under any spelling fails here.
  const module: Record<string, unknown> = await import("./waypointGlyphs.js");
  const colourLike = Object.entries(module).filter(
    ([, value]) => typeof value === "string" && /^#[0-9a-f]{3,8}$/i.test(value),
  );

  expect(colourLike).toEqual([]);
});

test("the one fallback tint is the hex the tile builder paints", () => {
  // The parity half of the tile server's own assertion: it builds the waypoint symbol layer with
  // `["coalesce", ["get", "color"], "#3b82f6"]` and pins that literal on that side. This is the
  // client side of the same contract: a waypoint that chose no colour must resolve to the SAME
  // hex here, or the sidenav row and the marker on the map disagree about a waypoint neither of
  // them has any other information about.
  //
  // Spelled as a literal on purpose. Comparing the constant to itself would pass through any
  // edit; the point is that THIS VALUE is agreed with the tile server.
  expect(DEFAULT_WAYPOINT_COLOR).toBe("#3b82f6");
  expect(DEFAULT_WAYPOINT_COLOR).toMatch(/^#[0-9a-f]{6}$/i);
});
