/**
 * The serializable command surface the studio-profile harness exposes on window.
 *
 * Every method renders a published element at a controlled size and returns what the browser
 * laid out, as plain data: no React element and no DOM node crosses the boundary, only the
 * rectangles measured from them.
 */

/**
 * AxisLabelReading is one name under the distance scale, as the browser placed it.
 *
 * `crowded` is the element's own `data-crowded` marker, which is the component's decision
 * rendered, so the spec reads what a user would see rather than what a pure function returned
 * for boxes a test invented. `left` and `right` are the measured edges, which is the half no
 * environment without layout can produce: happy-dom answers every rect with zeroes, so every
 * label there is at the same place and the crowding rule is being asked about nothing.
 */
export interface AxisLabelReading {
  crowded: boolean;
  key: string;
  left: number;
  right: number;
}

/** AxisCullReport is the whole row at one container width. */
export interface AxisCullReport {
  labels: AxisLabelReading[];
  /** The width the row was laid out in, echoed so a failure names the case. */
  width: number;
}

/** What a case states about a scene the harness mounts. */
export interface ProfileSceneOptions {
  /** The accent the element is styled with. Left out, the stylesheet's own accent stands. */
  accent?: string;
  /** The width of the box the element is laid out in, in CSS pixels. */
  width: number;
}

/**
 * StudioProfileHarness is the window contract the in-page harness implements. The specs render
 * one row per assertion at a width they choose.
 */
export interface StudioProfileHarness {
  init(): Promise<void>;
  /**
   * Mounts the profile's chart over a flat itinerary ten kilometres long, sampled every hundred
   * metres, whose first half is coloured red and whose second half is left to the accent.
   */
  mountChart(options: ProfileSceneOptions): Promise<void>;
  /** Mounts the profile's navigator over the same flat itinerary, on its whole length. */
  mountNavigator(options: ProfileSceneOptions): Promise<void>;
  /**
   * Mounts the search control with no map, over a search that is never answered. The width is
   * the control's own, stated through its `--mtya-panel-width` token.
   */
  mountSearch(options: ProfileSceneOptions): Promise<void>;
  /** Renders the distance scale's name row at a container width and reads what was laid out. */
  proveAxisCulling(width: number): Promise<AxisCullReport>;
  /** Every window the navigator handed over since it was mounted, in metres, in order. */
  ranges(): { from: number; to: number }[];
  /** Every sample the chart was scrubbed to since it was mounted, by its index, in order. */
  scrubs(): (number | null)[];
}

declare global {
  interface Window {
    studioProfileHarness: StudioProfileHarness;
  }
}
