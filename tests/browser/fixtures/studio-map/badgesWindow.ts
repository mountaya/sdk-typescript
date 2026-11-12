/**
 * The serializable command surface the zone-badge page of the studio-map harness exposes on
 * window: the production editor client over zone tiles written on the page, and the clock badges
 * it draws for the zones outside their time window, as plain data.
 */

/**
 * Which zones the page draws: `few`, a closed zone four tiles wide, a small closed one beside it
 * and an open one; or `crowd`, a hundred small closed zones and eight closed combs whose badges
 * take long enough to place that a view's placement is spread over frames.
 */
export type ZoneBadgeScene = "crowd" | "few";

/** Where a view looks. */
export type ZoneBadgeSpot =
  /** The middle of the large zone: at a close zoom the canvas is wholly inside it. */
  | "middle"
  /** Its north-west corner: a quarter of the canvas is zone. */
  | "corner"
  /** The middle of its east edge: the small closed zone shows beside it. */
  | "edge"
  /** Inside it, a tile and a half from its middle: a tile the zone covers, off its centre. */
  | "inside"
  /** The middle of the crowd. */
  | "crowd"
  /** South of the large zone's middle, on the flank of the hill the relief raises there. */
  | "slope";

/** One view of the scene: where the camera looks, how close, and how turned and tilted. */
export interface ZoneBadgeView {
  /** The camera's bearing, in degrees. Left out, north up. */
  bearing?: number | undefined;
  /** The camera's tilt, in degrees. Left out, straight down. */
  pitch?: number | undefined;
  spot: ZoneBadgeSpot;
  zoom: number;
}

/**
 * ZoneBadgeReport is what one settled view drew, beside what it should have.
 *
 * `expected` is worked out from the zones' own outlines and the camera, with no question asked
 * of the renderer's feature index, so it cannot agree with the badges by reading the same
 * answer twice.
 */
export interface ZoneBadgeReport {
  /**
   * The zone each badge on the canvas belongs to, by its id, sorted. A zone badged twice is
   * listed twice, and a zone with none is missing.
   */
  badged: string[];
  /** The out-of-window zones any part of which the canvas shows, by id, sorted. */
  expected: string[];
  /** Where each badge stands, by zone id, as a longitude and a latitude. */
  places: Record<string, [number, number]>;
  /**
   * The badges that stand off the part of their zone the canvas shows, as `id@x,y` in CSS
   * pixels: outside the zone, or outside the canvas, or, over relief, behind relief that hides
   * them (`id@x,y hidden`).
   */
  strays: string[];
}

/** CrowdReport is what a view of the crowd drew at every `idle` the map fired on its way there. */
export interface CrowdReport {
  /** What the canvas held at each `idle`, in order. */
  idles: ZoneBadgeReport[];
  /**
   * How long placing every badge of the view in one go takes on this page, in milliseconds: the
   * work the engine has to spread over frames when it is more than a frame's budget.
   */
  workMs: number;
}

export interface ZoneBadgeHarness {
  /**
   * Mounts the editor's client over the zone tiles of a scene and resolves once they are drawn.
   *
   * @param scene The zones to draw. Left out, `few`.
   */
  init(scene?: ZoneBadgeScene): Promise<void>;
  /** Moves the camera to a view, waits for the map to settle, and reads the badges. */
  measure(view: ZoneBadgeView): Promise<ZoneBadgeReport>;
  /**
   * Moves the camera to a view and reads the badges at every `idle` the map fires until it has
   * settled, beside the time placing the view's badges in one go takes.
   */
  measureEveryIdle(view: ZoneBadgeView): Promise<CrowdReport>;
  /**
   * Raises relief under the scene: a hill 1,800 m tall about the large zone's middle, drawn from
   * elevation tiles written on the page, and resolves once the map has settled on it.
   */
  relief(): Promise<void>;
  /** Pans the camera by a number of CSS pixels, waits for the map to settle, and reads the badges. */
  pan(right: number, down: number): Promise<ZoneBadgeReport>;
  /**
   * Sets the instant the zones' windows are read against, in epoch seconds, waits for the map to
   * settle, and reads the badges.
   */
  setReference(epochSeconds: number): Promise<ZoneBadgeReport>;
  /**
   * Switches the base map to another style document through the editor's client, moves the
   * zones' instant on by a minute while the map holds the new style and it has not loaded, as
   * the studio's clock does each minute, waits for the map to settle, and reads the badges.
   * Rejects with what the tick threw.
   */
  switchBaseMap(): Promise<ZoneBadgeReport>;
}

declare global {
  interface Window {
    zoneBadgeHarness: ZoneBadgeHarness;
  }
}
