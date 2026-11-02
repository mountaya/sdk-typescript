/**
 * The serializable command surface the studio-edit harness exposes on window. Each
 * method drives the production segment-edit MapClient surface against a real
 * MapLibre map, the real terra-draw runtime and the real directions SDK, and
 * returns a structured-clonable readout the Playwright spec asserts through
 * page.evaluate: no renderer, TerraDraw or SDK object crosses the boundary, only
 * plain data. This module is the single contract shared by the in-page harness
 * (which implements it) and the spec (which reads it).
 */

/**
 * EngineMode picks which engine an edit behaviour exercises: the directions SDK
 * (routed vias) or TerraDraw (freehand linestring). The mount and teardown and
 * style-reload behaviours run for BOTH so the spec proves parity.
 */
export type EngineMode = "directions" | "linestring";

/**
 * MountReport proves a segment edit mounts and tears down cleanly: the count of the
 * engine's style layers and sources while editing (both above zero: the engine rendered
 * the editable feature), the counts after endSegmentEdit (both zero: nothing
 * leaked), and the net change in the map's total layer and source counts across the
 * full edit cycle (zero: the map is back to its pre-edit shape). The layer prefix
 * the counts scope to differs per engine (the directions SDK against TerraDraw), so
 * the harness picks the right one for the mode.
 */
export interface MountReport {
  layersWhileEditing: number;
  sourcesWhileEditing: number;
  layersAfterEnd: number;
  sourcesAfterEnd: number;
  netLayerDelta: number;
  netSourceDelta: number;
}

/**
 * DirectionsRenderReport proves the directions SDK renders the route and draggable
 * waypoints from a seeded existing segment: whether the routed-line layer is
 * present after the seed (the route the injected routeFn returned), whether the
 * waypoint layer is present (the draggable vias), the line-color the routed line
 * carries after a setEditColor recolour (the live recolour the hidden tile copy
 * cannot show), and the number of features the routed-line source actually holds
 * after the route resolves (above zero: the line painted, not just the layer existing).
 */
export interface DirectionsRenderReport {
  routeLinePresent: boolean;
  waypointLayerPresent: boolean;
  lineColorAfterRecolor: string | null;
  routeLineFeatureCount: number;
}

/**
 * SupersededRouteReport reads what a directions edit draws once the route of a request it
 * replaced lands after the route of the request that replaced it. Each span is the longitudes
 * the routed line on the source runs between, west then east, or `null` where no line is drawn.
 */
export interface SupersededRouteReport {
  /** The span of the newer vias, which the line holds while the newer route is drawn. */
  newerSpan: [number, number];
  /** How many routes the router was asked for. */
  routesAsked: number;
  /** The span of the line once the newer request's route has landed. */
  spanAfterNewer: [number, number] | null;
  /** The span of the line once the replaced request's route has landed after it. */
  spanAfterReplaced: [number, number] | null;
}

/**
 * ContextLossEditReport reads a live segment edit across a lost WebGL context: what the engine
 * has on the style before the loss and once the context is back, where its line ends after a
 * write made while the context was lost and after one made once it is back, and what was thrown
 * or reported on the way.
 */
export interface ContextLossEditReport {
  /** Every error the renderer reported from the loss on, by message. */
  errors: string[];
  /** The far end of the engine's line once the context is back, or `null` where none is drawn. */
  endAfterReturn: [number, number] | null;
  /** The far end of the engine's line after a write made once the context is back. */
  endAfterWrite: [number, number] | null;
  /** Whether the page had a context to lose: `false` where the extension is not offered. */
  lost: boolean;
  layersAfterEnd: number;
  layersAfterReturn: number;
  layersBefore: number;
  sourcesAfterReturn: number;
  sourcesBefore: number;
  /** What ending the edit threw once the context was back, or `null`. */
  teardownError: string | null;
  /** What a write made while the context was lost threw, or `null`. */
  thrownWhileLost: string | null;
  /** The far end of the vias written while the context was lost. */
  writtenWhileLost: [number, number];
  /** The far end of the vias written once the context was back. */
  writtenAfterReturn: [number, number];
}

/**
 * ContextLossSwitchReport reads one family the client draws across a base-map switch asked of
 * the client while the WebGL context is lost: the layers the family has before the loss and on
 * the style the switch brings in, and what was thrown or reported on the way.
 */
export interface ContextLossSwitchReport {
  /** Every error the renderer reported from the switch on, by message. */
  errors: string[];
  /** The family's layers once the style asked for is on the map and its replay has run. */
  layersAfterSwitch: number;
  layersBefore: number;
  /**
   * Whether the context was lost as the switch was asked for: `false` for the control, and
   * where the page offers no context to lose.
   */
  lost: boolean;
  /** Whether the style asked for is the one on the map at the end. */
  switched: boolean;
  /** What taking the family off the switched style threw, or `null`. */
  teardownError: string | null;
}

/**
 * AddWaypointReport proves the "add segment" click-to-add path: the via count the
 * draft seam reported after a synthetic map click on an empty directions edit. Above
 * zero means the click placed the first waypoint and the draft flowed out.
 */
export interface AddWaypointReport {
  /** The highest via count the draft seam reported while the edit was open. */
  viaCountAfterClick: number;
  /**
   * The via count the last draft carried, read after `endSegmentEdit`.
   *
   * The teardown destroys the directions instance, which empties its waypoints, and the engine
   * emits no draft for it. Reported rather than assumed: a draft with no vias at teardown would
   * read, to a host that persists on every change, as the user clearing the segment.
   */
  viaCountAfterEnd: number;
}

/**
 * EditEmphasisReport proves the dual-render reconciliation against a real itinerary tile
 * layer: the edited segment's tile copy is DE-EMPHASISED rather than hidden, so the saved
 * version stays visible under the editable overlay drawn on top of it. That matters most in
 * directions mode, where the draft appears only once the route request answers: hiding the
 * copy would blank the segment for the whole round trip.
 *
 * `ghostWhileEditing` is the dash, the filter and the opacity of the layer that draws the edited
 * segment during the edit, as JSON, or null when no such layer stands; `ghostAfterEnd` is
 * whether that layer still stands once the edit has ended. `lineDasharrayWhileEditing` is the
 * line layer's own `line-dasharray` during the edit, as JSON. Engine-agnostic: the client paints
 * the same way for either.
 */
export interface EditEmphasisReport {
  ghostAfterEnd: boolean;
  ghostWhileEditing: string | null;
  lineDasharrayWhileEditing: string;
}

/**
 * StyleReplayReport proves an active edit survives a base-map switch: the engine's
 * layer count after a setStyle reload (above zero: the engine attached and seeded its
 * feature again onto the fresh style rather than vanishing). Run for both engines.
 *
 * `teardownError` is what ending the edit afterwards threw, caught rather than raised (and
 * asserted null) for the reason {@link OverlayReplayReport.teardownError} gives at length.
 */
export interface StyleReplayReport {
  layersAfterReload: number;
  teardownError: string | null;
}

/**
 * SplitPickReport proves the split-point pick's whole map-side lifecycle: the
 * cursor lock the container carries while the pick is armed (the affordance that
 * says the map is waiting for a click) and after it is torn down, the [lng, lat]
 * the pick emitted for a click, and the net change in the map's layer + source
 * counts across the cycle (zero: a pick renders nothing of its own and must leave
 * nothing behind).
 *
 * The pick captures a coordinate and nothing more: the projection onto a segment,
 * the fraction, and the reach tolerance are all resolved above the map, so this
 * report deliberately carries no geometry. What cannot be proven anywhere else is
 * that a real canvas hands the click over at all and releases its cursor after.
 */
export interface SplitPickReport {
  cursorWhileArmed: string | null;
  cursorAfterEnd: string | null;
  pickedLngLat: [number, number] | null;
  netLayerDelta: number;
  netSourceDelta: number;
}

/**
 * HoverHitTestReport proves the feature-hover seam against a real renderer: what a burst of
 * pointer moves inside one animation frame costs in hit-tests, and what each subscription
 * hears as the pointer walks over, between and off the features.
 *
 * The count is the half a Node fake cannot take. MapLibre answers a layer-scoped listener
 * with a `queryRenderedFeatures` of its own on every mousemove, inside the renderer, so a fake
 * map sees none of them; here the calls are counted on the map itself.
 */
export interface HoverHitTestReport {
  /** The canvas cursor after the pointer left the canvas from over the features. */
  cursorAfterLeavingCanvas: string;
  /** The canvas cursor with the pointer over empty map. */
  cursorOffFeatures: string;
  /** The canvas cursor with the pointer over the features. */
  cursorOverFeatures: string;
  /**
   * What each subscription heard, in order: `segment:enter:<id>`, `waypoint:enter:<id>`,
   * `zone:enter`, and `<subscription>:leave`.
   */
  events: string[];
  /** The `queryRenderedFeatures` calls a burst of pointer moves in one animation frame costs. */
  hitTestsForBurst: number;
  /** How many of the hover layers the renderer answered a feature on before the walk. */
  layersRendered: number;
}

/**
 * PinnedDrawSide names which end of an inserted segment the chain already fixes:
 * "start" is an insert after a predecessor (its tail is the pin, the far end is the
 * user's to place), "end" is the head-of-chain mirror.
 */
export type PinnedDrawSide = "start" | "end";

/**
 * PinnedDrawReport proves a seam insert's one-pinned-end draw: the engine rendered
 * (layers above zero), and the terminal coordinates of the line it actually drew, read
 * back off the engine's own source rather than from the draft seam, which emits on
 * CHANGE and so stays silent for a freshly armed edit nobody has touched yet.
 *
 * The two ends must DIFFER. Pinning both ends of an inserted segment would collapse
 * the draw onto a single point with no length to draw and nothing to aim at, so a
 * report whose ends coincide is the failure shape this exists to catch.
 */
export interface PinnedDrawReport {
  layersWhileEditing: number;
  firstVia: [number, number] | null;
  lastVia: [number, number] | null;
}

/**
 * DrawPaintReport proves an authoring engine put a shape on the CANVAS rather than only on the
 * style.
 *
 * The distinction is the whole reason it exists. `layersWhileEditing` is what a layer-count
 * assertion already proves and what a map that draws nothing also satisfies; `painted` is the
 * pixel. Between the two sits the failure class these harnesses exist for: MapLibre logs
 * and carries on, so a draw mode that arms, a feature that lands in the store and a shape that
 * never rasterizes are indistinguishable from everything except a frame.
 *
 * `netLayerDelta` and `netSourceDelta` close the cycle: an engine that paints and leaks is a
 * map that accumulates a draw layer per edit for the life of the session.
 */
export interface DrawPaintReport {
  layersWhileEditing: number;
  netLayerDelta: number;
  netSourceDelta: number;
  painted: boolean;
  pixel: [number, number, number, number];
  /**
   * The same pixel BEFORE the edit was armed, which is what the one above has to be compared
   * against rather than against zero.
   *
   * "Non-blank" is not an assertion on this scene: the base style paints a solid dark blue, so
   * every channel test a blank-pixel check can make is already satisfied by the background. A
   * draw that arms and paints nothing reads as `painted: true` against that bar. The honest
   * claim is that the canvas CHANGED, and it needs both readings to make it.
   */
  pixelBefore: [number, number, number, number];
  /** The draft the engine reported back, so the spec can tell a paint from a phantom. */
  draftIsPresent: boolean;
}

/**
 * WaypointArmReport is what the spec needs in hand BEFORE it clicks: where on the page the map
 * puts the coordinate under test, and the state the canvas was in beforehand.
 *
 * The click is the spec's to make rather than the harness's, and that is the point of splitting
 * the behaviour in two. TerraDraw's MapLibre adapter listens for real pointer events on the
 * canvas container, so a `map.fire("click", …)` (which is how the directions SDK's own
 * delegated handler is driven two methods up) reaches nothing here. What a click-to-drop needs
 * proving against is a browser dispatching a real gesture at a real pixel, which only
 * Playwright's mouse can produce.
 */
export interface WaypointArmReport {
  /** The page pixel the target coordinate projects to, for `page.mouse`. */
  clickPoint: [number, number];
  /** Whether the draft marker's layer is already on the style. A create session has none. */
  markerPresentBeforeClick: boolean;
  pixelBefore: [number, number, number, number];
}

/**
 * WaypointDropReport is what the click produced.
 *
 * `draftFeatureCount` is the single-draft-point invariant, and it is the assertion a second
 * click exists to make: a waypoint edit authors ONE point, so a second placement has to MOVE
 * the marker rather than add a neighbour. An engine that appended would paint two markers and
 * report two drafts, and the side panel (which reads one draft) would show the first while
 * the map showed both.
 *
 * `spriteRegistered` is the other half. The marker's `icon-image` is the same
 * `section-icon-{icon}-{hex}` id a tile-rendered waypoint references, so it resolves through
 * the shared `styleimagemissing` handler rather than through a parallel sprite system, and an
 * id that drifted from that contract renders nothing at all, with no throw and no error event.
 */
export interface WaypointDropReport {
  /** How many interactive draft changes the seam reported. */
  draftCount: number;
  /** How many features the shared draft marker's source holds. */
  draftFeatureCount: number;
  lastLngLat: [number, number] | null;
  markerPresent: boolean;
  netLayerDelta: number;
  netSourceDelta: number;
  pixel: [number, number, number, number];
  pixelBefore: [number, number, number, number];
  /** The image id the marker asked the renderer for. */
  spriteId: string;
  spriteRegistered: boolean;
}

/**
 * SegmentClickArmReport is the page pixels a freehand draw will be clicked at.
 *
 * Projected by the harness rather than chosen by the spec, for the reason the waypoint arm
 * gives: a page pixel is a function of the camera and the container, and a spec that hard-coded
 * one would be asserting against wherever the map happened to be pointing.
 */
export interface SegmentClickArmReport {
  clickPoints: Array<[number, number]>;
  pixelBefore: [number, number, number, number];
}

/**
 * SegmentClickReport is what a run of real clicks produced on a freehand segment edit.
 *
 * `viaCount` is the grammar. This engine gives a freehand line the DIRECTIONS click grammar
 * (one click, one point, and Save completes it, with no native draw session and no finish
 * gesture), so N clicks must be N vertices. A mode left on terra-draw's own grammar would
 * swallow clicks into a draw session and finish on a double-click, which is a line the user
 * cannot end and a Save button that commits two points.
 *
 * `painted` is the other deferral from the same docblock: the fake suite proves the store-API
 * contract the grammar rests on, and this reading proves the line reaches a canvas.
 */
export interface SegmentClickReport {
  netLayerDelta: number;
  netSourceDelta: number;
  pixel: [number, number, number, number];
  pixelBefore: [number, number, number, number];
  viaCount: number;
}

/**
 * ZoneAstrideArmReport is what the spec holds before it drags: what the canvas shows of a zone
 * seeded astride the antimeridian, and the page pixels of the gesture.
 *
 * The ring runs from 179.4 to 180.6, one continuous ring past 180. The three readings say where
 * it was drawn. `eastPixel` and `westPixel` are the canvas centre with the camera inside the
 * ring on each side of the line, and `paintedShare` is how much of that east frame is not the
 * background. A ring wrapped position by position paints everything but the ring, so it leaves
 * the east reading at the background and the share near one.
 */
export interface ZoneAstrideArmReport {
  backgroundPixel: [number, number, number, number];
  /** The page pixel of the ring's south-east corner, east of the line, for `page.mouse`. */
  dragFrom: [number, number];
  /** The page pixel the corner is dragged to, further east and south. */
  dragTo: [number, number];
  /** The world position under `dragTo`, its longitude continuous past 180. */
  dragToLngLat: [number, number];
  /** The canvas centre east of the line again, on the frame the drag is made in. */
  eastAgainPixel: [number, number, number, number];
  eastPixel: [number, number, number, number];
  /** The share of the east frame that is not the background, from 0 to 1. */
  paintedShare: number;
  westPixel: [number, number, number, number];
}

/** ZoneAstrideReport is what the drag left: the ring the client answers, and what it heard. */
export interface ZoneAstrideReport {
  netLayerDelta: number;
  netSourceDelta: number;
  /** The outer ring of the draft the client answers after the drag, as world positions. */
  ring: Array<[number, number]>;
  /** How many settled drafts a pointer produced, where a programmatic one is not counted. */
  settledByPointer: number;
}

/**
 * OverlayFamily names one thing the client paints that a base-map switch wipes and a replay
 * has to put back.
 *
 * The two segment modes also have the style-replay probe; every other member's replay path is
 * exercised here alone. That matters because a restyle is not exotic (a terrain toggle is
 * one), and what a missing replay produces is an edit the user is halfway through vanishing
 * off a map that is otherwise fine.
 */
export type OverlayFamily =
  | "boundary"
  | "itineraryPreview"
  | "searchHighlight"
  | "waypoint"
  | "zone";

/**
 * OverlayReplayReport is one family's survival across a base-map switch.
 *
 * Three pixels rather than a layer count, and the difference is the whole point. A layer count
 * says the replay added something again; only a pixel says the something draws. A replay that
 * adds a source again and forgets to seed it leaves a layer bound to an empty feature
 * collection, which counts as one layer and paints nothing at all.
 */
export interface OverlayReplayReport {
  layersAfterReload: number;
  pixelAfterReload: [number, number, number, number];
  pixelBefore: [number, number, number, number];
  pixelWhileShown: [number, number, number, number];
  /**
   * What tearing the overlay down after the switch threw, or null when it came down cleanly.
   *
   * Caught rather than raised: a family whose replay dropped its scene reaches a teardown that
   * writes to sources the switch removed, and letting that escape would name the probe's
   * failure a TypeError one call downstream of the reading it was taken for.
   *
   * The spec asserts it null, and it is the reading that catches the case the other two
   * cannot: `waypoint`'s visible overlay is the shared draft marker, which the client adds again
   * itself, so a pixel and a count both pass over a library that did not survive at all.
   */
  teardownError: string | null;
}

/** Which rung of the `way` fallback chain a search highlight came to rest on. */
export type SearchHighlightVariant = "bounds" | "pin" | "polyline";

/**
 * SearchHighlightReport is which rung the chain took, and whether it drew.
 *
 * The whole content of `searchHighlight.ts` is a three-rung fallback: a polyline when the way
 * carries one, a dashed rectangle when it carries only a bbox, and the generic pin when it
 * carries neither. Each rung is a DIFFERENT renderer primitive (a line layer, a dashed line
 * layer, a DOM marker), so "it rendered something" is not an assertion about the chain; which
 * primitive appeared is.
 */
export interface SearchHighlightReport {
  boundsLayerPresent: boolean;
  lineLayerPresent: boolean;
  markerCount: number;
  /**
   * How much of the frame differs from the scene the probe started from.
   *
   * The rectangle rung needs this and the polyline rung does not: an outline never crosses the
   * centre of its own bounding box, so the centre read below reports the bare scene for a
   * rectangle that painted correctly, and moving the read onto the edge makes it depend on
   * which dash the sample landed between.
   */
  paintedPixels: number;
  pixel: [number, number, number, number];
  pixelBefore: [number, number, number, number];
}

/**
 * The animated surfaces the reduced-motion preference is supposed to hold still.
 *
 * Two engines, each with its own loop, its own layer and its own paint property: what they
 * share is the preference and nothing else, which is why the probe takes a name rather than
 * reading a list off anything.
 */
export type AnimatedSurface = "directionFlow" | "peerDraft";

/**
 * MotionReport is what an animated paint property did over a span of frames.
 *
 * Two readings of the SAME property rather than a count of ticks, because the loop is the
 * thing under test and a counter would have to be wired into it. The property either changed
 * between the two reads or it did not, and that is exactly the difference the preference is
 * supposed to make.
 *
 * `reducedMotion` is the page's own answer to the media query, carried back so a spec can prove
 * the emulation reached the page at all. Without it a test whose `emulateMedia` silently failed
 * would assert the still-frame case against a page that was never asked to hold still, and it
 * would pass or fail on timing.
 */
export interface MotionReport {
  first: unknown;
  reducedMotion: boolean;
  second: unknown;
}

/**
 * SpriteNetReport is every sprite the live style asks for, and whether the map holds it.
 *
 * A symbol layer naming an id nothing registered draws nothing, raises nothing, and lists
 * correctly, so the reference and the registration are two strings nothing checks against each
 * other. The rows are collected by walking the style rather than from a list, so a surface
 * added later is covered the day it paints an icon.
 *
 * `referencingLayers` is the anchor that keeps the walk honest. An empty table satisfies "no
 * unresolved reference" perfectly, and a probe whose arrangement silently failed to raise
 * anything would report exactly that, so the spec asserts which layers were SEEN before it
 * asserts anything about what they asked for.
 *
 * `prewarmedId` is the id `prewarmItineraryIcons` registered under, built by the published
 * helper. The prewarm exists so the first paint of the itinerary's tiles finds its sprites
 * already there, and it is the one surface with no layer of its own to walk.
 */
export interface SpriteNetReport {
  prewarmedId: string;
  prewarmedRegistered: boolean;
  referencingLayers: string[];
  unresolved: Array<{ imageId: string; layerId: string; registered: boolean }>;
}

/**
 * SnapAgreementRow is one camera's four readings of the same magnet query.
 *
 * `uncached` is `snapToActiveSegments`, which re-projects every coordinate on every call and is
 * the behaviour the cached index claims to match byte for byte. `cached` is that index answering
 * from a projection it built earlier. `fresh` is a brand-new index at the same camera, which is
 * what `cached` has to equal once the camera has moved under it: the cache is keyed on a string
 * describing the camera, and a channel missing from that string is a projection that never
 * rebuilds.
 */
export interface SnapAgreementRow {
  cached: [number, number];
  camera: string;
  fresh: [number, number];
  snapped: boolean;
  uncached: [number, number];
}

/** SnapAgreementReport is the camera table, one row each. */
export interface SnapAgreementReport {
  rows: SnapAgreementRow[];
}

/**
 * StudioEditHarness is the window contract the in-page harness implements. The
 * specs await init() once, then drive one edit behaviour per assertion. The
 * mount/teardown and style-replay behaviours take an EngineMode so the spec runs them
 * for both engines and asserts parity.
 */
export interface StudioEditHarness {
  /** Arms an empty freehand segment edit and reports where to click. */
  armSegmentClicks(): Promise<SegmentClickArmReport>;
  /** Arms a waypoint edit and reports where to click. See {@link WaypointArmReport}. */
  armWaypointEdit(mode: string, seedLngLat: [number, number] | null): Promise<WaypointArmReport>;
  /** Arms a zone edit on a ring astride the antimeridian and reports what the canvas shows. */
  armZoneAstride(): Promise<ZoneAstrideArmReport>;
  init(): Promise<void>;
  /** Reads one animated surface's paint property over a span of frames. */
  proveAnimatedPaint(surface: AnimatedSurface): Promise<MotionReport>;
  proveBoundaryDraw(): Promise<DrawPaintReport>;
  proveMountAndTeardown(mode: EngineMode): Promise<MountReport>;
  proveOverlayReplay(family: OverlayFamily): Promise<OverlayReplayReport>;
  proveZoneDraw(mode: string): Promise<DrawPaintReport>;
  proveDirectionsRender(): Promise<DirectionsRenderReport>;
  /** Lands the route of a replaced request after the newer one's and reads what is drawn. */
  proveSupersededRoute(): Promise<SupersededRouteReport>;
  /** Loses the WebGL context under a live segment edit, gives it back and reads the edit. */
  proveEditAcrossContextLoss(mode: EngineMode): Promise<ContextLossEditReport>;
  /** Asks for a base-map switch, with or without a context, and reads one family across it. */
  proveSwitchAcrossContextLoss(
    family: OverlayFamily,
    loseContext: boolean,
  ): Promise<ContextLossSwitchReport>;
  proveAddWaypointOnClick(): Promise<AddWaypointReport>;
  proveEditEmphasis(mode: EngineMode): Promise<EditEmphasisReport>;
  /** Walks a real pointer over the hover layers and counts what the hit-tests cost. */
  proveHoverHitTests(): Promise<HoverHitTestReport>;
  proveStyleReplay(mode: EngineMode): Promise<StyleReplayReport>;
  proveEditLockLeavesPanEnabled(mode: EngineMode): Promise<{
    panWhileEditing: boolean;
    panAfterEnd: boolean;
  }>;
  proveSearchHighlight(variant: SearchHighlightVariant): Promise<SearchHighlightReport>;
  proveSnapAgreement(): Promise<SnapAgreementReport>;
  proveSpriteNet(): Promise<SpriteNetReport>;
  proveSplitPick(): Promise<SplitPickReport>;
  /** Reads back what the spec's clicks drew, and tears the edit down. */
  readSegmentClicks(): Promise<SegmentClickReport>;
  /** Reads back what the spec's clicks produced, and tears the edit down. */
  readWaypointEdit(): Promise<WaypointDropReport>;
  /** Reads back the ring the spec's drag left, and tears the edit down. */
  readZoneAstride(): Promise<ZoneAstrideReport>;
  provePinnedDraw(mode: EngineMode, side: PinnedDrawSide): Promise<PinnedDrawReport>;
  /**
   * Opens an edit pinned at one end over a seed that leaves the pin out, and reads the ends of
   * the line the engine drew.
   */
  provePinnedOpening(mode: EngineMode, side: PinnedDrawSide): Promise<PinnedDrawReport>;
}

declare global {
  interface Window {
    studioEditHarness: StudioEditHarness;
  }
}
