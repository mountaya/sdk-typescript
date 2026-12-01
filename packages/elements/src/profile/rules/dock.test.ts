import { describe, expect, expectTypeOf, it, test } from "vite-plus/test";

import type { ProfileVisibilityInput } from "../index.js";
import {
  EMBED_FIT_BASE_MARGIN,
  EMBED_PROFILE_ANALYSIS_HEIGHT,
  EMBED_PROFILE_ANCHOR_INSET,
  EMBED_PROFILE_CHARACTERISTICS_HEIGHT,
  EMBED_PROFILE_PANEL_CHROME,
  EMBED_PROFILE_SECTION_GAP,
  type EmbedProfileSections,
  embedFitPadding,
  estimateProfileHeight,
  PROFILE_PANEL_MIN_GAP,
  type ProfileVisibility,
  resolveProfileVisibility,
} from "./dock.js";
import { PROFILE_CHART_HEIGHT } from "./profileLayout.js";

/**
 * asObject narrows a FitBoundsPadding the helper returns to its per-edge object form,
 * failing the test if it came back as a bare number: every section-enabled case returns
 * the per-edge object, so a caller can read its bottom inset.
 */
const asObject = (
  padding: ReturnType<typeof embedFitPadding>,
): { bottom: number; left: number; right: number; top: number } => {
  if (typeof padding === "number") {
    throw new Error("expected a per-edge padding object");
  }

  return padding;
};

test("returns the base margin on every side as a bare number when no profile section is enabled", () => {
  // With every section off the panel is not mounted, so the bottom reserves nothing
  // extra and the padding collapses to the single base margin.
  const padding = embedFitPadding({
    showAnalysis: false,
    showCharacteristics: false,
    showElevation: false,
  });

  expect(padding).toBe(EMBED_FIT_BASE_MARGIN);
});

test("keeps the base margin on top/left/right whenever any section is enabled", () => {
  const padding = asObject(
    embedFitPadding({ showAnalysis: false, showCharacteristics: true, showElevation: false }),
  );

  expect(padding.top).toBe(EMBED_FIT_BASE_MARGIN);
  expect(padding.left).toBe(EMBED_FIT_BASE_MARGIN);
  expect(padding.right).toBe(EMBED_FIT_BASE_MARGIN);
});

test("reserves the characteristics row height plus the panel chrome and anchor in the bottom inset", () => {
  // Only the characteristics row: no inter-section gap (one section), so the bottom is
  // the base margin + anchor + panel chrome + the row height.
  const padding = asObject(
    embedFitPadding({ showAnalysis: false, showCharacteristics: true, showElevation: false }),
  );

  expect(padding.bottom).toBe(
    EMBED_FIT_BASE_MARGIN +
      EMBED_PROFILE_ANCHOR_INSET +
      EMBED_PROFILE_PANEL_CHROME +
      EMBED_PROFILE_CHARACTERISTICS_HEIGHT,
  );
});

test("sums every enabled section plus the inter-section gaps in the bottom inset", () => {
  // All three sections on: three heights and two gaps between them.
  const padding = asObject(
    embedFitPadding({ showAnalysis: true, showCharacteristics: true, showElevation: true }),
  );

  expect(padding.bottom).toBe(
    EMBED_FIT_BASE_MARGIN +
      EMBED_PROFILE_ANCHOR_INSET +
      EMBED_PROFILE_PANEL_CHROME +
      EMBED_PROFILE_CHARACTERISTICS_HEIGHT +
      PROFILE_CHART_HEIGHT +
      EMBED_PROFILE_ANALYSIS_HEIGHT +
      2 * EMBED_PROFILE_SECTION_GAP,
  );
});

test("a taller profile reserves a larger bottom inset than a shorter one", () => {
  // More enabled sections must reserve strictly more bottom room, so the route clears a
  // bigger panel.
  const onlyCharacteristics = asObject(
    embedFitPadding({ showAnalysis: false, showCharacteristics: true, showElevation: false }),
  );
  const everything = asObject(
    embedFitPadding({ showAnalysis: true, showCharacteristics: true, showElevation: true }),
  );

  expect(everything.bottom).toBeGreaterThan(onlyCharacteristics.bottom);
});

test("reserves only the chart height (no gap) when the elevation chart is the lone section", () => {
  const padding = asObject(
    embedFitPadding({ showAnalysis: false, showCharacteristics: false, showElevation: true }),
  );

  expect(padding.bottom).toBe(
    EMBED_FIT_BASE_MARGIN +
      EMBED_PROFILE_ANCHOR_INSET +
      EMBED_PROFILE_PANEL_CHROME +
      PROFILE_CHART_HEIGHT,
  );
});

test("drives the bottom inset from the measured panel height when one is supplied", () => {
  // A real ResizeObserver measurement of the docked panel's box overrides the constant
  // sum: the bottom inset is the measured height plus the anchor gap and the base margin,
  // so the fit clears the actual rendered panel at any section combination.
  const measured = 150;
  const padding = asObject(
    embedFitPadding(
      { showAnalysis: true, showCharacteristics: true, showElevation: true },
      measured,
    ),
  );

  expect(padding.bottom).toBe(measured + EMBED_PROFILE_ANCHOR_INSET + EMBED_FIT_BASE_MARGIN);
  expect(padding.top).toBe(EMBED_FIT_BASE_MARGIN);
  expect(padding.left).toBe(EMBED_FIT_BASE_MARGIN);
  expect(padding.right).toBe(EMBED_FIT_BASE_MARGIN);
});

test("the measured height overrides the constant estimate for the same sections", () => {
  // The measured box already includes the panel's chrome, sections, and gaps, so a measured
  // inset tracks the real panel rather than the constant sum: the two need not agree, and
  // the measurement wins whenever it is present.
  const sections = { showAnalysis: true, showCharacteristics: true, showElevation: false };
  const measured = asObject(embedFitPadding(sections, 96));
  const estimated = asObject(embedFitPadding(sections));

  expect(measured.bottom).toBe(96 + EMBED_PROFILE_ANCHOR_INSET + EMBED_FIT_BASE_MARGIN);
  expect(measured.bottom).not.toBe(estimated.bottom);
});

test("collapses the bottom to the base margin when the measured panel is empty (a 2D profile)", () => {
  // A measured height of zero is an empty/unlaid-out panel (a 2D itinerary whose profile
  // renders nothing), so there is no panel to clear and the bottom keeps only the base
  // margin: the same bare number the no-section case returns.
  expect(
    embedFitPadding({ showAnalysis: true, showCharacteristics: true, showElevation: true }, 0),
  ).toBe(EMBED_FIT_BASE_MARGIN);
});

test("falls back to the constant section sum when no measurement exists yet", () => {
  // Before the observer fires (or in a render-free/test context) no measurement is passed,
  // so the padding is the constant estimate, and the first tick still frames the route.
  const sections = { showAnalysis: false, showCharacteristics: true, showElevation: true };

  expect(embedFitPadding(sections, null)).toEqual(embedFitPadding(sections));
});

test("keeps the base margin modest but clear so a short preview frame is not forced past the pan floor", () => {
  // The base margin frames the route away from the viewport edges, the watermark, and the
  // controls without over-insetting: a heavier margin pushes the fit to zoom further out
  // in a small viewport (the 480px preview), which can force the route past the
  // organization's minimum zoom and overflow. Guard the band so it stays reduced for the short
  // embed frame yet never collapses to a cramped inset.
  expect(EMBED_FIT_BASE_MARGIN).toBeGreaterThanOrEqual(48);
  expect(EMBED_FIT_BASE_MARGIN).toBeLessThanOrEqual(64);
});

test("the section-sum fallback equals the base margin, the anchor, and the full-profile estimate for every combo", () => {
  // The fallback branch delegates to estimateProfileHeight; assert the padding it returns
  // is exactly the base margin, the anchor gap, and the full-profile estimate for every
  // section combination, so the padding and the shared estimator state one height.
  const combos: EmbedProfileSections[] = [];
  for (const showCharacteristics of [false, true]) {
    for (const showElevation of [false, true]) {
      for (const showAnalysis of [false, true]) {
        combos.push({ showAnalysis, showCharacteristics, showElevation });
      }
    }
  }

  for (const sections of combos) {
    const estimated = estimateProfileHeight(sections, { collapsed: false });
    const padding = embedFitPadding(sections);

    if (estimated === 0) {
      expect(padding).toBe(EMBED_FIT_BASE_MARGIN);
    } else {
      expect(padding).toEqual({
        bottom: EMBED_FIT_BASE_MARGIN + EMBED_PROFILE_ANCHOR_INSET + estimated,
        left: EMBED_FIT_BASE_MARGIN,
        right: EMBED_FIT_BASE_MARGIN,
        top: EMBED_FIT_BASE_MARGIN,
      });
    }
  }
});

test("the section-sum fallback still reserves the explicit chrome-plus-sections-plus-gaps total", () => {
  // A formula-independent parity check: spell out the all-on bottom inset the section-sum
  // branch produces (chrome + three sections + two gaps, over the anchor and base margin)
  // so a drift in the estimator that changed this total would fail here too.
  const padding = embedFitPadding({
    showAnalysis: true,
    showCharacteristics: true,
    showElevation: true,
  });

  expect(padding).toEqual({
    bottom:
      EMBED_FIT_BASE_MARGIN +
      EMBED_PROFILE_ANCHOR_INSET +
      EMBED_PROFILE_PANEL_CHROME +
      EMBED_PROFILE_CHARACTERISTICS_HEIGHT +
      PROFILE_CHART_HEIGHT +
      EMBED_PROFILE_ANALYSIS_HEIGHT +
      2 * EMBED_PROFILE_SECTION_GAP,
    left: EMBED_FIT_BASE_MARGIN,
    right: EMBED_FIT_BASE_MARGIN,
    top: EMBED_FIT_BASE_MARGIN,
  });
});

test("the measured-height branch stays independent of the section estimator", () => {
  // A supplied measurement drives the bottom inset directly and never consults the section
  // estimator, so it stays byte-for-byte what it was: the measured box plus the anchor gap
  // and the base margin.
  const sections = { showAnalysis: true, showCharacteristics: false, showElevation: true };
  const measured = 132;

  expect(embedFitPadding(sections, measured)).toEqual({
    bottom: measured + EMBED_PROFILE_ANCHOR_INSET + EMBED_FIT_BASE_MARGIN,
    left: EMBED_FIT_BASE_MARGIN,
    right: EMBED_FIT_BASE_MARGIN,
    top: EMBED_FIT_BASE_MARGIN,
  });
});

const allOn: EmbedProfileSections = {
  showAnalysis: true,
  showCharacteristics: true,
  showElevation: true,
};

const characteristicsOnly: EmbedProfileSections = {
  showAnalysis: false,
  showCharacteristics: true,
  showElevation: false,
};

const elevationOnly: EmbedProfileSections = {
  showAnalysis: false,
  showCharacteristics: false,
  showElevation: true,
};

const analysisOnly: EmbedProfileSections = {
  showAnalysis: true,
  showCharacteristics: false,
  showElevation: false,
};

const none: EmbedProfileSections = {
  showAnalysis: false,
  showCharacteristics: false,
  showElevation: false,
};

/**
 * resolve is a thin reader over resolveProfileVisibility: pass a panel to open one at the
 * given bottom edge, or omit it for the no-panel case, so a test reads as the geometry it
 * exercises rather than a full input object.
 */
const resolve = (
  rootHeight: number,
  sections: EmbedProfileSections,
  panel?: { bottom: number },
): ProfileVisibility =>
  resolveProfileVisibility({
    panelBottom: panel?.bottom ?? 0,
    panelOpen: panel !== undefined,
    rootHeight,
    sections,
  });

describe("estimateProfileHeight", () => {
  it("sums the paper chrome, every enabled section, and the inter-section gaps for the full profile", () => {
    expect(estimateProfileHeight(allOn, { collapsed: false })).toBe(
      EMBED_PROFILE_PANEL_CHROME +
        EMBED_PROFILE_CHARACTERISTICS_HEIGHT +
        PROFILE_CHART_HEIGHT +
        EMBED_PROFILE_ANALYSIS_HEIGHT +
        2 * EMBED_PROFILE_SECTION_GAP,
    );
  });

  it("defaults to the full profile when no options are passed", () => {
    expect(estimateProfileHeight(allOn)).toBe(estimateProfileHeight(allOn, { collapsed: false }));
  });

  it("reserves a single section with no inter-section gap", () => {
    expect(estimateProfileHeight(characteristicsOnly, { collapsed: false })).toBe(
      EMBED_PROFILE_PANEL_CHROME + EMBED_PROFILE_CHARACTERISTICS_HEIGHT,
    );
  });

  it("keeps only the characteristics row when a collapse hides the chart and the analysis bars", () => {
    // Collapsed with the characteristics row present: the chart hides behind it and the
    // analysis bars drop, so the stat bar is just the chrome plus that row.
    expect(estimateProfileHeight(allOn, { collapsed: true })).toBe(
      EMBED_PROFILE_PANEL_CHROME + EMBED_PROFILE_CHARACTERISTICS_HEIGHT,
    );
  });

  it("keeps the chart on collapse when there is no characteristics row to summarize it", () => {
    // The chart hides on collapse only when the characteristics row stays as the visible
    // summary; with characteristics off the chart is the sole content, so it stays and the
    // collapsed estimate equals the full one.
    expect(estimateProfileHeight(elevationOnly, { collapsed: true })).toBe(
      EMBED_PROFILE_PANEL_CHROME + PROFILE_CHART_HEIGHT,
    );
    expect(estimateProfileHeight(elevationOnly, { collapsed: true })).toBe(
      estimateProfileHeight(elevationOnly, { collapsed: false }),
    );
  });

  it("returns zero on collapse for an analysis-only profile that has no stat bar", () => {
    // Analysis is a no-collapse section: it drops whenever a panel is open, so an
    // analysis-only profile collapses to nothing.
    expect(estimateProfileHeight(analysisOnly, { collapsed: true })).toBe(0);
    expect(estimateProfileHeight(analysisOnly, { collapsed: false })).toBe(
      EMBED_PROFILE_PANEL_CHROME + EMBED_PROFILE_ANALYSIS_HEIGHT,
    );
  });

  it("returns zero for both collapse states when no section is enabled", () => {
    expect(estimateProfileHeight(none, { collapsed: false })).toBe(0);
    expect(estimateProfileHeight(none, { collapsed: true })).toBe(0);
  });
});

describe("resolveProfileVisibility", () => {
  it("shows the full chart when a roomy surface clears the full profile with no panel open", () => {
    const fullHeight = estimateProfileHeight(allOn, { collapsed: false });

    expect(resolve(EMBED_PROFILE_ANCHOR_INSET + fullHeight + 200, allOn)).toBe("chart");
  });

  it("shows the full chart at exactly the height that fits it", () => {
    // The comparison is inclusive: a capacity equal to the full height still shows the
    // chart rather than dropping to the bar.
    const fullHeight = estimateProfileHeight(allOn, { collapsed: false });

    expect(resolve(EMBED_PROFILE_ANCHOR_INSET + fullHeight, allOn)).toBe("chart");
  });

  it("collapses to the stat bar with no panel when the surface fits the bar but not the full chart", () => {
    const barHeight = estimateProfileHeight(allOn, { collapsed: true });
    const fullHeight = estimateProfileHeight(allOn, { collapsed: false });
    const midCapacity = Math.floor((barHeight + fullHeight) / 2);

    expect(resolve(EMBED_PROFILE_ANCHOR_INSET + midCapacity, allOn)).toBe("bar");
  });

  it("collapses to the stat bar at exactly the bar height with no panel open", () => {
    const barHeight = estimateProfileHeight(allOn, { collapsed: true });

    expect(resolve(EMBED_PROFILE_ANCHOR_INSET + barHeight, allOn)).toBe("bar");
  });

  it("hides the profile one pixel below the bar height with no panel open", () => {
    const barHeight = estimateProfileHeight(allOn, { collapsed: true });

    expect(resolve(EMBED_PROFILE_ANCHOR_INSET + barHeight - 1, allOn)).toBe("hidden");
  });

  it("collapses to the stat bar (never the chart) while a panel is open with room to spare", () => {
    // Even when the surface could fit the full chart, an open panel keeps the chart hidden
    // and the profile resolves to its stat bar.
    expect(resolve(1000, allOn, { bottom: 120 })).toBe("bar");
  });

  it("collapses to the stat bar at exactly the room the bar needs under an open panel", () => {
    const barHeight = estimateProfileHeight(allOn, { collapsed: true });
    const panelBottom = 100;
    const rootHeight = EMBED_PROFILE_ANCHOR_INSET + PROFILE_PANEL_MIN_GAP + panelBottom + barHeight;

    expect(resolve(rootHeight, allOn, { bottom: panelBottom })).toBe("bar");
  });

  it("hides the profile when an open panel leaves one pixel less than the stat bar needs", () => {
    const barHeight = estimateProfileHeight(allOn, { collapsed: true });
    const panelBottom = 100;
    const rootHeight =
      EMBED_PROFILE_ANCHOR_INSET + PROFILE_PANEL_MIN_GAP + panelBottom + barHeight - 1;

    expect(resolve(rootHeight, allOn, { bottom: panelBottom })).toBe("hidden");
  });

  it("hides the profile when the open panel is taller than the whole surface", () => {
    // A panel bottom past the surface height yields a negative capacity, which the
    // comparisons treat as "hidden" so the profile never overlaps the overflowing panel.
    expect(resolve(300, allOn, { bottom: 340 })).toBe("hidden");
  });

  it("hides an analysis-only profile whenever a panel is open because it has no stat bar", () => {
    // Analysis drops on collapse, so an analysis-only profile has no bar tier to fall back
    // to; an open panel hides it outright no matter how much room remains.
    expect(resolve(1000, analysisOnly, { bottom: 50 })).toBe("hidden");
  });

  it("shows the analysis-only profile with no panel when it fits", () => {
    const fullHeight = estimateProfileHeight(analysisOnly, { collapsed: false });

    expect(resolve(EMBED_PROFILE_ANCHOR_INSET + fullHeight + 10, analysisOnly)).toBe("chart");
  });

  it("collapses characteristics-only and elevation-only profiles to the stat bar under an open panel with room", () => {
    expect(resolve(1000, characteristicsOnly, { bottom: 80 })).toBe("bar");
    expect(resolve(1000, elevationOnly, { bottom: 80 })).toBe("bar");
  });

  it("treats an all-off profile as fitting with no panel and hidden under an open panel", () => {
    // With no section enabled the profile has no height; upstream showProfile keeps it
    // unmounted, but the resolver treats a zero-height full profile as fitting and a
    // zero-height stat bar as nothing to show once a panel is open.
    expect(resolve(500, none)).toBe("chart");
    expect(resolve(500, none, { bottom: 50 })).toBe("hidden");
  });
});

describe("ProfileVisibilityInput", () => {
  it("is published beside the rule that takes it, so a caller names what it builds", () => {
    // Read from the entry, as a binding outside the package does: one that measures a surface
    // types the object it fills before it hands it over.
    const measured: ProfileVisibilityInput = {
      panelBottom: 0,
      panelOpen: false,
      rootHeight: 600,
      sections: { showAnalysis: true, showCharacteristics: true, showElevation: true },
    };

    expect(resolveProfileVisibility(measured)).toBe("chart");
    expectTypeOf(resolveProfileVisibility).parameter(0).toEqualTypeOf<ProfileVisibilityInput>();
  });

  it("is read and never written, so a frozen measurement is taken as it is", () => {
    const measured: Readonly<ProfileVisibilityInput> = Object.freeze({
      panelBottom: 400,
      panelOpen: true,
      rootHeight: 420,
      sections: { showAnalysis: true, showCharacteristics: true, showElevation: true },
    });

    expect(resolveProfileVisibility(measured)).toBe("hidden");
  });
});
