import { describe, expect, it } from "vite-plus/test";

import { MountayaElementsError } from "../../errors/rules/errors.js";
import type { IconProvider } from "../../icons/rules/provider.js";
import { buildWaypointCursor, renderWaypointSvg } from "./waypointCursor.js";

/**
 * The cursor a waypoint draft paints.
 *
 * Every claim here is one whose failure is SILENT on screen. A stroke set painted as fills is a
 * solid blob and a fill set painted as strokes is invisible; a glyph offset computed from the
 * wrong viewBox lands off-centre by a few pixels; a missing glyph paints nothing at all. None of
 * them throws, none of them fails a type check, and all of them look like a styling bug rather
 * than a rule that changed.
 *
 * Asserted against the markup rather than a rendered image, deliberately: what this module owns
 * is the SVG it composes, and a snapshot of pixels would fail on a font or a rasteriser.
 */

/** A provider with one glyph, so the fallback path is reachable by asking for any other name. */
const providerOf = (overrides: Partial<IconProvider> = {}): IconProvider => ({
  has: (glyph) => glyph === "tent" || glyph === "map-pin",
  markup: (glyph) =>
    glyph === "tent" ? '<path d="TENT"/>' : glyph === "map-pin" ? '<path d="PIN"/>' : undefined,
  name: "fake",
  names: () => ["map-pin", "tent"],
  paint: "stroke",
  strokeWidth: 2,
  viewBox: 24,
  ...overrides,
});

const input = { color: "#e9501e", icon: "tent", provider: providerOf(), size: 48 };

describe("renderWaypointSvg", () => {
  it("sizes the canvas and its viewBox to the size the caller states", () => {
    // The size has to equal the marker sprite's, because the cursor IS the marker it will land.
    // A viewBox that disagreed with the width would scale the whole drawing, so the cursor would
    // preview a marker a different size from the one the click produces.
    const svg = renderWaypointSvg({ ...input, size: 64 });

    expect(svg).toContain('width="64" height="64" viewBox="0 0 64 64"');
  });

  it("insets the ring to the radius the marker sprite draws", () => {
    // The sprite strokes at 3, so the ring pulls in by 3 and the two radii agree. At 48 that is
    // r=21: the number the module's own docblock commits to, checked rather than restated.
    expect(renderWaypointSvg(input)).toContain('cx="24" cy="24" r="21"');
  });

  it("fits the glyph to the square the marker sprite fits it to, whatever grid the set is drawn on", () => {
    // The sprite scales a set's view box to the square at its centre, half the canvas wide. A
    // cursor that drew the glyph at its own size would preview a smaller glyph for a set drawn
    // on a 16 unit grid and a larger one for a 48 unit grid, and agree for a 24 unit set alone.
    expect(renderWaypointSvg(input)).toContain('<g transform="translate(12 12) scale(1)"');
    expect(renderWaypointSvg({ ...input, provider: providerOf({ viewBox: 16 }) })).toContain(
      '<g transform="translate(12 12) scale(1.5)"',
    );
    expect(renderWaypointSvg({ ...input, provider: providerOf({ viewBox: 48 }) })).toContain(
      '<g transform="translate(12 12) scale(0.5)"',
    );
  });

  it("fits the glyph to half of the canvas the caller states", () => {
    expect(renderWaypointSvg({ ...input, size: 64 })).toContain(
      `<g transform="translate(16 16) scale(${32 / 24})"`,
    );
  });

  it("paints a stroke set by stroking and a fill set by filling", () => {
    // The failure this prevents is the one that says nothing: a stroke set rendered as fills is
    // a solid blob, a fill set rendered as strokes is invisible, and neither reports which.
    const stroked = renderWaypointSvg(input);

    expect(stroked).toContain('stroke="white" stroke-width="2"');
    expect(stroked).toContain('fill="none"');

    const filled = renderWaypointSvg({ ...input, provider: providerOf({ paint: "fill" }) });

    // A fill set strokes nothing of its own, and a shape that states a stroke is drawn at the
    // set's width with the set's round ends, as the marker sprite draws it.
    expect(filled).toContain(
      '<g transform="translate(12 12) scale(1)" color="white" fill="white" stroke="none" ' +
        'stroke-width="2" stroke-linecap="round" stroke-linejoin="round"',
    );
    expect(filled).not.toContain('fill="none"');
  });

  it("carries the provider's own stroke width rather than a fixed one", () => {
    expect(renderWaypointSvg({ ...input, provider: providerOf({ strokeWidth: 1.5 }) })).toContain(
      'stroke-width="1.5"',
    );
  });

  it("falls back to the pin rather than painting blank for a glyph nobody has", () => {
    // A vocabulary that widened server-side, or a name an agent invented. The cursor is the
    // editing pose made visible, so a blank one is worse than a wrong icon.
    const svg = renderWaypointSvg({ ...input, icon: "a-name-nobody-ships" });

    expect(svg).toContain('<path d="PIN"/>');
  });

  it("paints an empty glyph rather than throwing when even the fallback is missing", () => {
    // A provider with no `map-pin` is a misconfiguration and not a crash: the ring still draws,
    // so the pose is still visible and the caller still gets a cursor.
    const empty = providerOf({ has: () => false, markup: () => undefined, names: () => [] });
    const svg = renderWaypointSvg({ ...input, provider: empty });

    expect(svg).toContain('<g transform="translate(12 12) scale(1)"');
    expect(svg).toContain("</g></svg>");
  });

  it("fills the ring with the draft's own colour", () => {
    expect(renderWaypointSvg({ ...input, color: "#123456" })).toContain('fill="#123456"');
  });

  it("escapes the colour as an attribute value, so a colour that holds markup ends no attribute", () => {
    // The colour is a bare string on every seam into the cursor. Written as it comes, one that
    // holds a quote closes the attribute and whatever follows it is markup of the caller's page.
    const svg = renderWaypointSvg({ ...input, color: '"/><img src=x onerror=alert(1)>&' });

    expect(svg).not.toContain("<img");
    expect(svg).toContain('fill="&quot;/&gt;&lt;img src=x onerror=alert(1)&gt;&amp;"');
  });

  it("writes a provider's glyph through the shape allowlist", () => {
    const hostile = providerOf({
      markup: () =>
        '<path d="M0 0h24"/><img src="x" onerror="alert(1)"/><script>alert(1)</script><circle cx="1" cy="2" r="3" onclick="alert(1)"/>',
    });
    const svg = renderWaypointSvg({ ...input, provider: hostile });

    expect(svg).toContain('<path d="M0 0h24"/><circle cx="1" cy="2" r="3"/></g></svg>');
    expect(svg).not.toContain("<img");
    expect(svg).not.toContain("script");
    expect(svg).not.toContain("alert");
  });

  it.each([
    ["NaN", Number.NaN],
    ["zero", 0],
    ["a negative number", -48],
    ["Infinity", Number.POSITIVE_INFINITY],
  ])("refuses a size of %s, naming the option", (_label, size) => {
    // Written into the markup, a size that is no length is a canvas with no box: the cursor
    // paints nothing and the value that caused it is three attributes deep in a data URL.
    expect(() => renderWaypointSvg({ ...input, size })).toThrow(MountayaElementsError);
    expect(() => renderWaypointSvg({ ...input, size })).toThrow(
      `renderWaypointSvg: size is ${String(size)}`,
    );
  });

  it.each([
    ["twice the ring's inset, a radius of zero", 6],
    ["less than twice the ring's inset, a radius below zero", 4],
    ["a fraction of a pixel", 0.5],
  ])("refuses a size of %s, which leaves the ring no radius", (_label, size) => {
    // The ring is drawn at half the size less its inset. A radius of zero is a ring of nothing
    // and one below zero is an error in SVG, so the circle is dropped and the cursor is a glyph
    // with nothing behind it, from a size that reads as a length.
    expect(() => renderWaypointSvg({ ...input, size })).toThrow(MountayaElementsError);
    expect(() => renderWaypointSvg({ ...input, size })).toThrow(
      `renderWaypointSvg: size is ${String(size)}; pass the marker sprite's size in CSS pixels, a finite number above 6.`,
    );
  });

  it("draws the smallest ring a size above twice the inset leaves", () => {
    expect(renderWaypointSvg({ ...input, size: 8 })).toContain('cx="4" cy="4" r="1"');
  });
});

describe("a glyph that paints a shape in the current colour", () => {
  const dotted = providerOf({
    markup: (glyph) =>
      glyph === "tent"
        ? '<path d="TENT"/><circle cx="7.5" cy="7.5" r=".5" fill="currentColor"/>'
        : undefined,
  });

  it("keeps the shape's fill, and states the colour it resolves to", () => {
    // A cursor image inherits no colour from the page, so `currentColor` is black there unless
    // the drawing states one. The glyph is white, and so is the dot of a stroke set.
    const svg = renderWaypointSvg({ ...input, provider: dotted });

    expect(svg).toContain('<circle cx="7.5" cy="7.5" r=".5" fill="currentColor"/>');
    expect(svg).toMatch(
      /<g transform="translate\(12 12\) scale\(1\)" color="white" fill="none" stroke="white"/,
    );
  });

  it("states it for a fill set too", () => {
    const svg = renderWaypointSvg({ ...input, provider: providerOf({ paint: "fill" }) });

    expect(svg).toMatch(
      /<g transform="translate\(12 12\) scale\(1\)" color="white" fill="white" stroke="none"/,
    );
  });
});

describe("buildWaypointCursor", () => {
  it("puts the hotspot at the glyph's centre, not at its corner", () => {
    // A hotspot at 0,0 makes the click land up and left of where the marker appears, which
    // reads as the map being off by a few pixels rather than as the cursor being wrong.
    expect(buildWaypointCursor({ ...input, size: 48 })).toContain("') 24 24, crosshair");
    expect(buildWaypointCursor({ ...input, size: 64 })).toContain("') 32 32, crosshair");
  });

  it("keeps `crosshair` behind the data URL", () => {
    // Fires when the browser refuses the data URL (an exotic UA, a CSP that blocks them). What
    // must not happen is reverting to an arrow, which says nothing about being in an edit.
    expect(buildWaypointCursor(input).endsWith(", crosshair")).toBe(true);
  });

  it("percent-encodes the markup so a colour or a quote cannot end the URL early", () => {
    // `#` is the character that matters: unencoded it starts a fragment, and every draft colour
    // in this product begins with one. The cursor would silently stop resolving.
    const cursor = buildWaypointCursor(input);

    expect(cursor).toContain("%23e9501e");
    expect(cursor).not.toContain("#e9501e");
    expect(decodeURIComponent(/utf8,(.*)'\) /.exec(cursor)?.[1] ?? "")).toBe(
      renderWaypointSvg(input),
    );
  });

  it.each([
    ["a colour", { ...input, color: "red') , url('https://example.invalid/x" }],
    [
      "a provider's attribute value",
      {
        ...input,
        provider: providerOf({
          markup: () => "<path d=\"M0 0') , url('https://example.invalid/y\"/>",
        }),
      },
    ],
  ])("keeps %s that holds an apostrophe inside the one quoted URL", (_label, hostile) => {
    // The value is written between single quotes, and `encodeURIComponent` leaves an apostrophe
    // as it is. One that reached the URL would end the quote, and what follows it would be read
    // as a second image of the cursor list: an address of the caller's that the page requests.
    const cursor = buildWaypointCursor(hostile);

    // One opening quote and the one that closes it, and nothing between them that is either.
    expect(cursor.split("url('")).toHaveLength(2);
    expect(cursor.split("'")).toHaveLength(3);
    expect(decodeURIComponent(/utf8,(.*)'\) /.exec(cursor)?.[1] ?? "")).toBe(
      renderWaypointSvg(hostile),
    );
  });

  it("refuses a size that is no length under its own name", () => {
    expect(() => buildWaypointCursor({ ...input, size: Number.NaN })).toThrow(
      "buildWaypointCursor: size is NaN",
    );
  });

  it("refuses a size that leaves the ring no radius under its own name", () => {
    expect(() => buildWaypointCursor({ ...input, size: 6 })).toThrow(
      "buildWaypointCursor: size is 6",
    );
  });

  it("draws the same body as the DOM cursor does", () => {
    // Both visible cursors call `renderWaypointSvg`, which is what keeps them from drifting.
    // Asserted rather than assumed, because the drift would show as two cursors that look
    // almost the same and nobody compares them side by side.
    expect(buildWaypointCursor(input)).toContain(encodeURIComponent(renderWaypointSvg(input)));
  });
});
