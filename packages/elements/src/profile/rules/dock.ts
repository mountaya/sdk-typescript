/**
 * A docked elevation panel: how tall it is, what a camera must clear to avoid it, and which
 * tier of it fits the surface it is docked to.
 *
 * Every constant here is a height in CSS pixels and every function is arithmetic over them:
 * how tall the panel is with a given set of sections enabled, and the per-edge padding a fit
 * has to keep so the framed route never ends up behind it. Nothing reads a canvas, a DOM node
 * or a React tree: a measurement arrives as a number, from whatever measured it.
 *
 * It names no React, which is the test this repository states for where a rule lives: a Dart,
 * Swift or Kotlin port draws its own panel and needs exactly this arithmetic to keep the camera
 * off it. Under `./profile` rather than `./camera` because every INPUT is a profile-panel
 * measurement and `PROFILE_CHART_HEIGHT` is already here; the one function that speaks camera
 * does so only by returning a `FitBoundsPadding`, which is `./geo`'s type rather than
 * `./camera`'s.
 *
 * The constants are the values Mountaya's own embed uses. A port whose panel chrome measures
 * differently substitutes its own and keeps the rule, which is the direction that matters:
 * the structure (base margin, anchor inset, chrome, sections, gaps) is the contract, and the
 * numbers are this product's answer to it.
 *
 * Each name says what it measures rather than which component draws it:
 * `EMBED_PROFILE_PANEL_CHROME` is "the panel's own padding and border", and no identifier here
 * names a design system's component, as no import of this package does.
 */

import type { FitBoundsPadding } from "../../geo/rules/types.js";
import { PROFILE_CHART_HEIGHT } from "./profileLayout.js";

// Published from here, where a dock's fit takes it, and declared in `geo/rules/types.ts` with the
// other camera shapes.
export type { FitBoundsPadding } from "../../geo/rules/types.js";

/**
 * EMBED_FIT_BASE_MARGIN is the breathing room (CSS pixels) the embed keeps on every
 * side between the framed route and the viewport edge, so the route sits clear of the
 * edges, the top-left watermark, and the top-right controls rather than running up
 * against them. Sized for the short embed frame (a 480px preview): a heavier margin
 * pushes the fit to zoom further out to leave the inset, which in a small viewport can
 * force the route past the organization's minimum zoom and overflow, so it stays modest
 * here while the bottom side adds the docked-profile inset on top of it.
 */
export const EMBED_FIT_BASE_MARGIN = 56;

/**
 * EMBED_PROFILE_ANCHOR_INSET is the docked profile's bottom offset from the viewport
 * edge, the gap the embed positions the panel with.
 * The profile's reserved bottom inset starts from this gap, so the camera clears the
 * panel AND the gap beneath it.
 */
export const EMBED_PROFILE_ANCHOR_INSET = 16;

/**
 * EMBED_PROFILE_PANEL_CHROME is the docked panel's own vertical chrome (its padding, top
 * and bottom, plus its border), reserved once whenever any profile section shows, so the
 * camera clears the panel's full painted box rather than just its inner content.
 */
export const EMBED_PROFILE_PANEL_CHROME = 24;

/**
 * EMBED_PROFILE_CHARACTERISTICS_HEIGHT is the height the characteristics row occupies:
 * the activity badge (36px) and the single-line key-figures / segment-chooser row fit
 * within it. Reserved when the characteristics section is enabled.
 */
export const EMBED_PROFILE_CHARACTERISTICS_HEIGHT = 40;

/**
 * EMBED_PROFILE_ANALYSIS_HEIGHT is the height the two analysis bars (way type +
 * surface) and the gap between them occupy. Reserved when the analysis section is
 * enabled. A route with neither classified renders no bar at all and comes in under
 * the reservation, which is the safe direction: the padding is a floor for fitting
 * the map around the profile, so over-reserving leaves a little slack rather than
 * clipping the bars.
 */
export const EMBED_PROFILE_ANALYSIS_HEIGHT = 36;

/**
 * EMBED_PROFILE_SECTION_GAP is the vertical gap between two stacked sections, added once
 * per gap between the enabled sections so the reserved height tracks the rendered layout.
 */
export const EMBED_PROFILE_SECTION_GAP = 12;

/**
 * PROFILE_PANEL_MIN_GAP is the breathing gap (CSS pixels) kept between an open floating
 * panel's bottom edge and the docked profile's top edge, so the profile never butts
 * directly against the panel. The visibility resolver subtracts it from the room beneath
 * an open panel before deciding which profile tier fits.
 */
export const PROFILE_PANEL_MIN_GAP = 12;

/**
 * EmbedProfileSections is which profile sections the embed config enables: the same
 * three flags the docked panel renders from. They decide how tall the reserved bottom
 * inset is: an embed showing only the characteristics row reserves far less than one
 * showing the chart and the analysis bars.
 */
export interface EmbedProfileSections {
  showAnalysis: boolean;
  showCharacteristics: boolean;
  showElevation: boolean;
}

/**
 * estimateProfileHeight estimates the docked profile panel's rendered box height (CSS
 * pixels) for a section combination: its inner content plus the panel's own chrome,
 * excluding the anchor inset beneath it and the base breathing margin above it.
 *
 * Which sections contribute follows the docked profile's collapse rules: the characteristics
 * row renders whenever it is enabled; the elevation chart renders when it is enabled AND
 * is not collapsed away (a panel hides the chart only while the characteristics row stays
 * as the visible summary); the analysis bars render only while no panel collapses them.
 * With `collapsed` false the estimate is the full profile; with it true the estimate is
 * the stat bar an open panel shrinks the profile to. Pure: it reads only the section flags
 * and the layout constants.
 *
 * @returns 0 when nothing renders (the panel is not mounted), otherwise the panel chrome plus
 * the enabled section heights and the gaps between them.
 */
export const estimateProfileHeight = (
  sections: EmbedProfileSections,
  options?: { collapsed?: boolean | undefined },
): number => {
  const collapsed = options?.collapsed ?? false;

  const enabledHeights: number[] = [];
  if (sections.showCharacteristics) {
    enabledHeights.push(EMBED_PROFILE_CHARACTERISTICS_HEIGHT);
  }

  // The chart hides on collapse only when the characteristics row stays as the kept
  // summary; with characteristics off the chart is the sole content, so it stays.
  if (sections.showElevation && !(collapsed && sections.showCharacteristics)) {
    enabledHeights.push(PROFILE_CHART_HEIGHT);
  }

  // The analysis bars are a no-collapse section: an open panel drops them outright, so
  // they never contribute to the collapsed stat-bar estimate.
  if (sections.showAnalysis && !collapsed) {
    enabledHeights.push(EMBED_PROFILE_ANALYSIS_HEIGHT);
  }

  if (enabledHeights.length === 0) {
    return 0;
  }

  const sectionsHeight = enabledHeights.reduce((total, height) => total + height, 0);
  const gaps = (enabledHeights.length - 1) * EMBED_PROFILE_SECTION_GAP;

  return EMBED_PROFILE_PANEL_CHROME + sectionsHeight + gaps;
};

/**
 * embedFitPadding derives the camera padding the embed frames its route with: the base
 * breathing margin on every side, plus a BOTTOM inset sized to the docked profile so
 * the framed route never hides behind it.
 *
 * When `measuredPanelHeight` is supplied (the docked panel's real rendered box height,
 * measured via a ResizeObserver on its anchor container), the bottom inset is that
 * height plus the panel's anchor offset and the base margin, so the fit tracks the
 * actual panel at every profile-section combination rather than a constant estimate. A
 * zero/negative measurement (a 2D itinerary whose profile renders nothing, or a
 * not-yet-laid-out box) means no visible panel, so the bottom keeps only the base
 * margin.
 *
 * When no measurement exists yet (the first tick before the observer fires, or a
 * render-free/test context) it falls back to the shared full-profile estimate
 * ({@link estimateProfileHeight}): the enabled sections' heights, the gaps between them, and
 * the panel's own chrome, plus its anchor offset. With no section enabled the estimate is
 * zero (the profile is suppressed entirely), so the bottom side keeps only the base margin.
 *
 * Pure: it reads the section flags, the optional measured height, and the profile layout
 * constants and returns the per-edge padding, with no store, map, or DOM access.
 */
export const embedFitPadding = (
  sections: EmbedProfileSections,
  measuredPanelHeight?: number | null,
): FitBoundsPadding => {
  // A real measurement drives the bottom inset directly: the measured box already
  // includes the panel's chrome, the enabled sections, and their gaps, so the inset is
  // that height plus the anchor gap beneath the panel and the base breathing margin
  // above it. A non-positive measurement is an empty/unlaid-out panel with nothing to
  // clear, so the bottom collapses to the base margin like the no-section case.
  if (measuredPanelHeight !== undefined && measuredPanelHeight !== null) {
    if (measuredPanelHeight <= 0) {
      return EMBED_FIT_BASE_MARGIN;
    }

    return {
      bottom: measuredPanelHeight + EMBED_PROFILE_ANCHOR_INSET + EMBED_FIT_BASE_MARGIN,
      left: EMBED_FIT_BASE_MARGIN,
      right: EMBED_FIT_BASE_MARGIN,
      top: EMBED_FIT_BASE_MARGIN,
    };
  }

  // No measurement yet: fall back to the shared full-profile estimate so this branch and
  // the visibility resolver read one source of truth. A zero estimate means no section is
  // enabled, so the panel is not mounted and the bottom keeps only the base margin.
  const estimated = estimateProfileHeight(sections, { collapsed: false });
  if (estimated === 0) {
    return EMBED_FIT_BASE_MARGIN;
  }

  // The estimate already carries the panel chrome, the enabled sections, and their gaps;
  // add the panel's anchor offset and the base margin so the camera clears the whole
  // docked panel and the gap beneath it.
  return {
    bottom: EMBED_FIT_BASE_MARGIN + EMBED_PROFILE_ANCHOR_INSET + estimated,
    left: EMBED_FIT_BASE_MARGIN,
    right: EMBED_FIT_BASE_MARGIN,
    top: EMBED_FIT_BASE_MARGIN,
  };
};

/**
 * ProfileVisibility is the docked profile's three-state visibility on the embed: the full
 * area chart ("chart"), the collapsed stat bar an open floating panel shrinks it to
 * ("bar"), or fully removed ("hidden") when even the stat bar cannot clear an open panel
 * on a short surface.
 */
export type ProfileVisibility = "chart" | "bar" | "hidden";

/**
 * ProfileVisibilityInput is the measured geometry {@link resolveProfileVisibility} reads.
 *
 * Every length is in CSS pixels, in the embed root's own coordinate space, so a root that is
 * offset on its page measures the same as one that is not. A caller measures the root and the
 * open panel, fills this, and hands it over: the rule reads it and never writes to it.
 */
export interface ProfileVisibilityInput {
  /**
   * The open panel's bottom edge, measured down from the root's top edge. Read only while
   * `panelOpen` is true.
   */
  readonly panelBottom: number;
  /** Whether a floating panel is open over the surface, which the profile has to clear. */
  readonly panelOpen: boolean;
  /**
   * The root's rendered height. Zero or less reads as a surface not laid out yet, which shows
   * the full chart.
   */
  readonly rootHeight: number;
  /** The profile sections the embed's configuration enables. */
  readonly sections: EmbedProfileSections;
}

/**
 * resolveProfileVisibility picks the docked profile's visibility tier from the measured
 * surface geometry, so the profile stays out of an open floating panel's way on a short
 * surface.
 *
 * An unmeasured or degenerate layout (rootHeight <= 0) fails open to the full chart, so the
 * profile never flashes to hidden before the first real measurement lands. For a real
 * (positive) height it computes the vertical room below any open panel (the root height less
 * the anchor inset and, when a panel is open, the panel's bottom plus a breathing gap) and
 * compares it against the profile's estimated full and collapsed heights: with no panel open
 * the full chart shows when it fits, else the stat bar, else nothing; with a panel open the
 * chart stays hidden (preserving the collapse UX), so it resolves to the stat bar when that
 * fits and hidden otherwise. A panel taller than the surface yields a negative capacity,
 * which every comparison treats as "hidden".
 *
 * Pure geometry: no store, map, or DOM access.
 */
export const resolveProfileVisibility = (input: ProfileVisibilityInput): ProfileVisibility => {
  const { panelBottom, panelOpen, rootHeight, sections } = input;

  // Fail open on an unmeasured or degenerate layout: a root not yet laid out (or a
  // zero-size box) has no real capacity to compare against, so show the full profile
  // rather than hide it, and the profile never flashes to hidden before the first real
  // measurement. The panel-open/no-panel branches below run only for a real (> 0) height.
  if (rootHeight <= 0) {
    return "chart";
  }

  const obstruction = panelOpen ? panelBottom + PROFILE_PANEL_MIN_GAP : 0;
  const capacity = rootHeight - EMBED_PROFILE_ANCHOR_INSET - obstruction;
  const fullHeight = estimateProfileHeight(sections, { collapsed: false });
  const barHeight = estimateProfileHeight(sections, { collapsed: true });

  // A panel is open: never re-show the chart (the collapse UX keeps it hidden). Fall to
  // the stat bar when it fits, otherwise remove the profile so the panel is fully usable.
  if (panelOpen) {
    return barHeight > 0 && capacity >= barHeight ? "bar" : "hidden";
  }

  // No panel: prefer the full chart, then the stat bar, then nothing as the surface
  // shrinks below each tier's height.
  if (capacity >= fullHeight) {
    return "chart";
  }

  return barHeight > 0 && capacity >= barHeight ? "bar" : "hidden";
};
