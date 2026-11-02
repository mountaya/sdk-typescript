/**
 * The serializable command surface the studio-viewer harness exposes on window.
 *
 * Every method mounts or drives the published viewer and returns what the map and the ready
 * callback reported, as plain data: no React element, map or store crosses the boundary.
 */

/** A `[west, south, east, north]` box, in degrees. */
export type ViewerBounds = [number, number, number, number];

/**
 * The itineraries the harness's API answers for, named by the shape of their extent, which is
 * what decides the axis a fit runs out of room on.
 */
export type ViewerItineraryId = "compact" | "east-west" | "north-south" | "short";

/**
 * The ids the harness's API holds no itinerary for: the detail and the tile specification of each
 * answer 404, the way the API answers for an itinerary that was deleted or never published. More
 * than one, so a spec can switch from one failure to another and back to the first.
 */
export type ViewerMissingItineraryId = "missing" | "missing-too";

/** How one mount is configured. */
export interface ViewerMountOptions {
  /** The size of the frame the viewer fills, in CSS pixels, which is the size of its canvas. */
  canvas: { height: number; width: number };
  /** The itinerary the viewer opens on, or null for the base map alone. */
  itineraryId: ViewerItineraryId | null;
  /**
   * A publisher's own view, written to the address bar as `#view=<value>` before the map is
   * built (`zoom/latitude/longitude`), or omitted for an embed the route frames.
   */
  publisherView?: string;
  /** The organization's zoom range, or omitted for no zoom clamp. */
  zoomRange?: { zoomMax: number; zoomMin: number };
  /**
   * What a tile of the itinerary holds. `"drawn"` answers each one with a line that states its
   * segment and its itinerary as attributes and no feature id, as the Tile API writes it. Left
   * out, every tile is empty.
   */
  tiles?: "drawn";
}

/** One call of the viewer's `onReady`, as the host page receives it. */
export interface ViewerReadyEvent {
  bounds: ViewerBounds | null;
  error: "not_found" | "timeout" | null;
  itineraryId: string | null;
  terrain: string;
}

/** A camera position: where the map is centred, and how far in. */
export interface ViewerCamera {
  center: [number, number];
  zoom: number;
}

/**
 * ViewerCameraReport is the camera a settled viewer shows, beside the framing it was fitted to
 * and the lock it was put under.
 *
 * `framing` is what the fit lands on with nothing constraining it: the renderer's own camera for
 * the itinerary's extent, under the padding and the zoom ceiling the viewer fits with. `camera`
 * is what the map shows. A pan lock narrower than the canvas makes the renderer zoom in until
 * the canvas fits inside it, so the two differ exactly when the lock clamped the framing.
 */
export interface ViewerCameraReport {
  camera: ViewerCamera;
  /** The canvas as the map measured it, in CSS pixels. */
  canvas: { height: number; width: number };
  framing: ViewerCamera | null;
  /** The pan lock on the map, or null when it has none. */
  maxBounds: ViewerBounds | null;
  /** The ground the canvas shows. */
  view: ViewerBounds;
}

/** What a click or a hover on the itinerary left behind. */
export interface ViewerSelection {
  /** The cursor the map's canvas states, or an empty string where it states none. */
  cursor: string;
  /** The entity the studio's store holds as selected, or null. */
  selected: { id: string; kind: string } | null;
}

/**
 * StudioViewerHarness is the window contract the in-page harness implements. A spec mounts once
 * per assertion, waits on the ready events, and reads the camera back.
 */
export interface StudioViewerHarness {
  /**
   * Makes the API hold every itinerary's detail for that long before it answers, from the next
   * request on and across mounts, so a spec can act while a load is still under way. Zero
   * answers at once, which is what a page starts from.
   */
  holdItineraryDetails(milliseconds: number): Promise<void>;
  /** Mounts the viewer in a frame of the given size. Resolves once React has committed it. */
  mount(options: ViewerMountOptions): Promise<void>;
  /**
   * A point of the canvas, in CSS pixels from its top-left corner, that the renderer draws the
   * itinerary's line at, or null when it draws none in the middle of the canvas.
   */
  linePoint(): Promise<[number, number] | null>;
  /**
   * Waits until the map is under a pan lock, and resolves with whether it is. The viewer applies
   * the lock in the step that asks for the framing fit, so a spec that acts right after this
   * acts while that fit is still on its way to its paint.
   */
  panLocked(): Promise<boolean>;
  /**
   * Reads the camera the map shows, beside the unconstrained framing of an itinerary's extent.
   */
  readCamera(itineraryId: ViewerItineraryId): Promise<ViewerCameraReport>;
  /** Resizes the frame under a mounted viewer, the way a host page resizes its iframe. */
  resize(canvas: { height: number; width: number }): Promise<void>;
  /**
   * Resizes the frame through `canvases`, one per animation frame, the way a host page animates
   * its iframe; a null leaves the frame as it is for that frame. Each size is set at the start
   * of its frame, before the callbacks the viewer and its map asked for from the frame before,
   * so a step lands while those are still pending.
   *
   * Resolves with the number of ready events posted by the start of the frame after the first
   * one. A page tells its resize observers at the end of the frame a size lands in, so an event
   * posted by then is a view that settled before the viewer heard of the resize, and a view with
   * none settles after it.
   */
  resizeEachFrame(canvases: Array<{ height: number; width: number } | null>): Promise<number>;
  /** Every ready event posted since the mount, in order. */
  readyEvents(): Promise<ViewerReadyEvent[]>;
  /** Every request the page's API had no answer for, which a spec expects to be none. */
  refusedRequests(): Promise<string[]>;
  /** The entity the store holds as selected and the cursor over the map, as they stand. */
  selection(): Promise<ViewerSelection>;
  /**
   * Switches the viewer's content the way a host page's `mountaya:setItinerary` does: through
   * `studio.embed.setContent` on the tool bus. A missing id is an itinerary whose detail fails
   * to load.
   */
  setItinerary(itineraryId: ViewerItineraryId | ViewerMissingItineraryId): Promise<void>;
  /**
   * Takes the frame out of the page's layout, as a host that hides the embed does, or puts it
   * back at the size it had. Resolves a frame later.
   */
  setShown(shown: boolean): Promise<void>;
  /**
   * Waits until at least `count` ready events have been posted and the map has then gone quiet,
   * so an event still on its way has had the time to arrive. Resolves with every event so far,
   * also when the count is never reached: the spec's own assertion says what is missing.
   */
  settled(count: number): Promise<ViewerReadyEvent[]>;
  /** Unmounts the viewer and clears the address bar's `#view`. */
  unmount(): Promise<void>;
}

declare global {
  interface Window {
    studioViewerHarness: StudioViewerHarness;
  }
}
