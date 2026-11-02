/**
 * The serializable command surface the editing page of the studio-viewer harness exposes on
 * window: a studio host over a real editor map whose itinerary and zone are drawn from vector
 * tiles, and what a click on them left behind, as plain data.
 */

/** One dispatch the host's bus settled: the verb, and how it ended. */
export interface EditorDispatch {
  /** The code of a refusal, or null for a verb that answered. */
  code: string | null;
  name: string;
  ok: boolean;
}

/** What the studio holds once a click has been dispatched. */
export interface EditorState {
  /** Whether an authoring engine holds the map. */
  editLocked: boolean;
  /** The segment whose geometry an edit session holds, by its id, or null. */
  editing: string | null;
  /** The entity the store holds as selected, or null. A session that begins clears it. */
  selected: { id: string; kind: string } | null;
  /** The zone the store holds as open, by its id, or null. */
  zoneId: string | null;
}

export interface StudioEditorHarness {
  /** Every dispatch the bus settled since the mount, in order. */
  dispatches(): Promise<EditorDispatch[]>;
  /**
   * A point of the canvas, in CSS pixels from its top-left corner, where the renderer draws the
   * itinerary's line and, as the case asks, the zone's fill under it or no zone at all. Null when
   * the middle of the canvas holds no such point.
   */
  linePoint(where: "inside-zone" | "outside-zone"): Promise<[number, number] | null>;
  /**
   * Mounts the host over the editor's map and resolves once the itinerary is open in the store
   * and its tiles and the zone's are drawn.
   */
  mount(): Promise<void>;
  /** Every request the page's API had no answer for. */
  refusedRequests(): Promise<string[]>;
  state(): Promise<EditorState>;
}

declare global {
  interface Window {
    studioEditorHarness: StudioEditorHarness;
  }
}
