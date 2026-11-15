/**
 * The MapClient double every suite in this family is built over, and the only one.
 *
 * A `MapClient` is what `@mountaya/elements/editor` hands a tool bus, and the only real one
 * comes from mounting a MapLibre map, which a suite with no WebGL context can never do. The
 * studio handlers drive one on almost every dispatch, and so do the React editor hooks, so both
 * need a full double rather than a partial literal per test.
 *
 * **One file, not a copy per package.** Two copies, both full object literals over `MapClient`,
 * would fail to compile together when a method is added to the interface: a shared type stops
 * a copy from going STALE. It does nothing about a copy going DIFFERENT, and a fixture is
 * exactly where a suite reaches for one more affordance. `./testing` publishes the double, so
 * `@mountaya/elements-react` imports it from the package that declares the interface.
 *
 * The spy factory is taken as an argument rather than imported: a fixture inside a published
 * tarball may not name a test runner, so `vi.fn` and `jest.fn` both satisfy it and this entry
 * adds nothing to a consumer's dependency graph.
 */

import { containerExtension } from "../camera/rules/presets.js";
import type { WaypointDraftSnapshot, ZoneDraft } from "../editing/rules/types.js";
import type {
  RecordingCamera,
  RecordOutput,
  VideoRecordingResult,
} from "../editor/rules/camera.js";
import type {
  ContextMenuZone,
  FeatureHit,
  GeolocateResult,
  MapClient,
  MapViewport,
  OverlayFeature,
  PoiInfo,
} from "../editor/rules/contract.js";
import type { BoundingBox } from "../geo/rules/types.js";

/**
 * createMapClientStub builds a full MapClient whose every command is a no-op (and
 * whose readers return an empty/neutral default), so a test that drives the tool
 * bus or a studio hook can supply a client without mounting a real map. It is the
 * single home for the MapClient test double: growing the interface is a one-line
 * edit here rather than a fan-out across every test that hand-rolls a literal.
 *
 * It takes plain no-op functions rather than spies so it carries no test-runner
 * dependency and stays importable from any package. A test that asserts which
 * commands ran passes its own spies (e.g. vi.fn()) through `overrides`, which
 * shallow-merge over the defaults, so only the methods a test cares about are
 * spied and the rest stay silent no-ops.
 *
 * The readers return the neutral empties their types demand: getViewport a
 * zeroed viewport, project/unproject a zeroed pair, the query readers an empty
 * list, the subscription seams an unsubscribe that does nothing, waitForRender
 * a resolved promise, waitForCategoryOverlay a promise of `true` (the overlay is
 * drawn), and tryGeolocate a successful result. Override any of them to feed a
 * test a specific value.
 *
 * `recordPoses` answers as a map with no recorder does: no blob, `cancelled: true` and
 * `reason: "unavailable"`, with the extension the output's container resolves to. A test of a
 * finished recording, or of a cancel, overrides it.
 */
export const createMapClientStub = (overrides: Partial<MapClient> = {}): MapClient => ({
  addEnrichmentOverlay: () => {},
  addTileSources: () => {},
  applyBoundaryDraft: () => {},
  applyCamera: () => {},
  applyCursor: () => {},
  applySegmentDraft: () => {},
  applyWaypointDraft: () => {},
  clearWaypointDraft: () => {},
  applyZoneDraft: () => {},
  beginBoundaryEdit: () => {},
  beginPointPick: () => {},
  beginSegmentEdit: () => {},
  beginWaypointEdit: () => {},
  beginZoneEdit: () => {},
  cameraForBounds: (): MapViewport | null => null,
  clearBoundaryDraft: () => {},
  clearMiniBearingMarker: () => {},
  clearPeerDraft: () => {},
  endBoundaryEdit: () => {},
  endPointPick: () => {},
  endSegmentEdit: () => {},
  endWaypointEdit: () => {},
  endZoneEdit: () => {},
  ensureOverlayInZoomRange: () => {},
  fitBounds: () => {},
  getBearing: () => 0,
  getBoundaryDraft: (): BoundingBox | null => null,
  getCameraPose: (): RecordingCamera => ({ bearing: 0, center: [0, 0], pitch: 0, zoom: 0 }),
  getSegmentDraft: () => null,
  getViewport: (): MapViewport => ({ center: [0, 0], zoom: 0 }),
  getWaypointDraft: (): WaypointDraftSnapshot | null => null,
  getZoneDraft: (): ZoneDraft | null => null,
  hadInitialViewHash: () => false,
  isBoundaryEditing: () => false,
  isSegmentEditing: () => false,
  isTilesAccessRequired: () => false,
  isWaypointEditing: () => false,
  isZoneEditing: () => false,
  jumpToPose: () => {},
  lockCursor: () => {},
  onBoundaryDraftChange: () => () => {},
  onContextMenu: () => () => {},
  onFeatureClick: () => () => {},
  onFeatureHover: () => () => {},
  onMapClick: () => () => {},
  onPointerLeave: () => () => {},
  onPointerMove: () => () => {},
  onPointPickChange: () => () => {},
  onResize: () => () => {},
  onSegmentDraftChange: () => () => {},
  onSegmentViaPrompt: () => () => {},
  onTilesAccessRequired: () => () => {},
  onTilesAccessRestored: () => () => {},
  onViewportChange: () => () => {},
  onViewportSettle: () => () => {},
  onWaypointDraftChange: () => () => {},
  onZoneDraftChange: () => () => {},
  previewPoses: () => Promise.resolve(),
  prewarmItineraryIcons: () => {},
  prewarmTerrain: () => Promise.resolve(),
  project: (): [number, number] => [0, 0],
  queryOverlayFeaturesAt: (): OverlayFeature[] => [],
  queryPoisAt: (): PoiInfo[] => [],
  // A map with no recorder: the run could not start, which nobody cancelled. The extension is
  // the one the output's container resolves to, as the recorder answers it.
  recordPoses: (
    _poses: readonly RecordingCamera[],
    output: RecordOutput,
  ): Promise<VideoRecordingResult> =>
    Promise.resolve({
      blob: null,
      cancelled: true,
      extension: containerExtension(output.format),
      reason: "unavailable",
    }),
  refreshItineraryTiles: () => {},
  refreshItineraryTilesWhenSettled: () => {},
  refreshZoneTiles: () => {},
  removeEnrichmentOverlay: () => {},
  removeTileSources: () => {},
  reseedWaypointEdit: () => {},
  resetNorth: () => {},
  sampleOverlayAt: (): OverlayFeature | null => null,
  sampleTerrainElevation: (): number | null => null,
  setActiveItinerarySegments: () => {},
  setBaseTerrain: () => {},
  setCategoryOverlay: () => {},
  setConstraints: () => {},
  setHillshadeIllumination: () => {},
  setItineraryEmphasis: () => {},
  setItineraryExclusions: () => {},
  setItineraryPreview: () => {},
  setItinerarySegmentColor: () => {},
  setAccessRestrictionsVisibility: () => {},
  setMapLanguage: () => {},
  setMiniBearingMarker: () => {},
  setMiniCenter: () => {},
  setOverlayQueryLayers: () => {},
  setPeerDraft: () => {},
  setProfileMarker: () => {},
  setSearchHighlight: () => {},
  setSegmentDraftStyle: () => {},
  setSegmentViaPromptPending: () => {},
  setSourceTiles: () => {},
  setStreetviewCorridor: () => {},
  setStreetviewCoverage: () => {},
  setTileLayerVisibility: () => {},
  setVideoFocusMarker: () => {},
  setViewport: () => {},
  setWaypointDraftStyle: () => {},
  setZoneDraftStyle: () => {},
  setZoneTimeReference: () => {},
  tryGeolocate: (): Promise<GeolocateResult> => Promise.resolve({ ok: true }),
  unlockCursor: () => {},
  unproject: (): [number, number] => [0, 0],
  waitForCategoryOverlay: () => Promise.resolve(true),
  waitForRender: () => Promise.resolve(),
  warmPoses: () => Promise.resolve(),
  zoneAtPoint: (): ContextMenuZone | null => null,
  zoomIn: () => {},
  zoomOut: () => {},
  ...overrides,
});

/**
 * Wraps a function so its calls are recorded, returning something that still behaves as the
 * function it wrapped. `vi.fn` satisfies it exactly.
 *
 * Taken as an argument rather than imported, and that is the whole reason this type exists.
 * `vitest` is a devDependency of this package and is installed in nobody else's tree, so a
 * fixture that imported it would name a package the manifest cannot declare, and the failure
 * would not be a red suite here: it would be `publint` and `attw` reporting an unresolvable
 * specifier inside a tarball that built perfectly.
 */
export type SpyFactory = <F extends (...args: never[]) => unknown>(fn: F) => F;

/**
 * createMapClientSpy builds a MapClient whose every command is a spy, for
 * a test that asserts which commands the bus or a hook issued (toHaveBeenCalled…).
 * It wraps createMapClientStub and replaces each method with a spy that keeps the
 * stub's default behavior, so getViewport still returns its viewport and the
 * query readers still return empty lists, while every call is recorded. Growing
 * MapClient needs no edit here: the new method is spied automatically.
 *
 * `overrides` shallow-merge over the stub BEFORE spying, so a test can seed a
 * specific default (a non-zero viewport, a query result) and still get a spy
 * wrapping it. This is the spy counterpart to createMapClientStub; reach for the
 * stub when a test only needs a passive client, this when it asserts calls.
 */
export const createMapClientSpy = (
  spy: SpyFactory,
  overrides: Partial<MapClient> = {},
): MapClient => {
  const stub = createMapClientStub(overrides);

  // Replace each command with a spy that delegates to the stub's default, so a
  // call is recorded while the seeded return value (the viewport, the query
  // results) still flows through. Rebuilt as a fresh object, keyed off the
  // stub's own entries, so growing MapClient needs no edit here.
  //
  // Two assertions, each over what the lines around it establish. `typeof` narrows a member to
  // `Function`, which states no signature for the factory's bound to take. And
  // `Object.fromEntries` answers a record of unknowns: its entries are the stub's own, each
  // under its own key, so the record is a `MapClient`.
  return Object.fromEntries(
    Object.entries(stub).map(([key, value]) =>
      typeof value === "function"
        ? [key, spy(value as (...args: never[]) => unknown)]
        : [key, value],
    ),
  ) as MapClient;
};

/**
 * MapFeatureHit re-exports the seam's hit shape so a test asserting an
 * onFeatureClick/onFeatureHover override's payload can type it without reaching
 * into the client module directly.
 */
export type MapFeatureHit = FeatureHit;
