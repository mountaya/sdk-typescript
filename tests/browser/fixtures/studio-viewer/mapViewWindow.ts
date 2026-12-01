/**
 * The serializable command surface the `<MapView>` page of the studio-viewer harness exposes on
 * window: the published component over a real map, and what its callbacks were handed.
 */

/** What a case states about the scene the page mounts. */
export interface MapViewMountOptions {
  /** Whether the map holds a control stack, which draws the zoom pair and the compass. */
  controls?: boolean;
  /** The edge inset the provider around the map states. Left out, the sheet's own. */
  edgeInset?: string;
  /** The status the layers manifest is refused with. Left out, the manifest is answered. */
  manifestStatus?: number;
}

/** What the component's callbacks were handed since the mount, in order. */
export interface MapViewHeard {
  /** Each refusal of access, as `<status> <path>`. */
  accessRequired: string[];
  /** How many maps `onDestroy` was handed. */
  destroyed: number;
  /** The message of each error. */
  errors: string[];
  /** How many maps `onReady` was handed. */
  ready: number;
}

export interface MapViewHarness {
  /** How many canvases the page holds, which a destroyed map leaves none of. */
  canvases(): Promise<number>;
  heard(): Promise<MapViewHeard>;
  /** Mounts `<MapView>` under React's strict mode and resolves once React has committed it. */
  mount(options: MapViewMountOptions): Promise<void>;
  unmount(): Promise<void>;
}

declare global {
  interface Window {
    mapViewHarness: MapViewHarness;
  }
}
