// @vitest-environment happy-dom

import { cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";
import type { z } from "zod";

import type { MapClient } from "@mountaya/elements/editor";
import { embedFitPadding } from "@mountaya/elements/profile";
import type { TileSpecification } from "@mountaya/elements/style";
import { createMapClientSpy } from "@mountaya/elements/testing";
import {
  createUiStore,
  type EmbedConfig,
  embedConfigSchema,
  ITINERARY_FIT_MAX_ZOOM,
  type UiStoreApi,
} from "@mountaya/studio";

import type { StudioDispatchFn } from "../../headless/hooks/useStudioDispatch.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { useEmbedConstraints } from "../../map/hooks/useEmbedConstraints.js";
import { makeItineraryFixture, makeLineSegment } from "../../testing/itinerary.js";
import { useViewerFraming } from "./useViewerFraming.js";

/**
 * The read-only surface's cold-load framing, bound to a live constraints hook over a map double
 * whose paint lands at once: what the surface hands the bus to frame a collection embed or an
 * itinerary embed, and what it posts to its host once the view settles.
 *
 * The machine is `EmbedFramingEngine`, whose own suite holds every rule of a framing. What is
 * held here is what only this binding decides: which content frames, from which read, through
 * which verb, and with which padding.
 */

// The package's Vitest config leaves globals off: unmount each rendered hook explicitly so its
// engines park.
afterEach(() => {
  cleanup();
});

/** An embed configuration with every profile section on, holding the content a case states. */
const configWith = (content: {
  readonly collectionId: string | null;
  readonly itineraryId: string | null;
}): EmbedConfig =>
  embedConfigSchema.parse({
    activity: null,
    collectionId: content.collectionId,
    embedded: true,
    enrichments: [],
    itineraryId: content.itineraryId,
    overlay: null,
    preferredLanguage: "en",
    preferredTheme: "light",
    preferredUnitLength: "metric",
    preferredUnitPace: "per-time",
    preferredUnitSlope: "degrees",
    preferredUnitTemperature: "celsius",
    segmentsColor: "",
    terrain: "topo",
    terrainVariant: "light",
    withAccessRestrictions: true,
    withCollectionItineraries: null,
    withCollectionZones: null,
    withDirectionsControl: true,
    withDownloadControl: true,
    withNavigationControl: true,
    withOverlays: [],
    withOverlaysControl: true,
    withPreferencesControl: true,
    withProfileAnalysis: true,
    withProfileCharacteristics: true,
    withProfileElevation: true,
    withProfilePaceControl: true,
    withStreetviewControl: false,
    withTerrains: [],
  } satisfies z.input<typeof embedConfigSchema>);

/** A collection embed's configuration: the collection, and no itinerary. */
const collectionEmbed = configWith({ collectionId: "col-1", itineraryId: null });

/** The collection's specification as the Tile API answers it, spanning its itineraries. */
const answered = (bbox: TileSpecification["bbox"]): TileSpecification => ({ bbox, sources: [] });

/** The organization's zoom range every case is locked to. */
const zoomRange = { zoomMax: 14, zoomMin: 9 };

/** A map double whose paint has already landed, so a framing settles as soon as it is asked. */
const paintedMap = (): MapClient =>
  createMapClientSpy(vi.fn, {
    cameraForBounds: () => null,
    hadInitialViewHash: () => false,
    onResize: () => () => {},
    waitForRender: () => Promise.resolve(),
  });

/** The options of one case, every one the surface hands the framing. */
interface FramingCase {
  readonly collectionFailed: boolean;
  readonly collectionSpecification: TileSpecification | undefined;
  readonly config: EmbedConfig;
  readonly itineraryFailed: boolean;
}

/**
 * mount renders the framing beside a live constraints hook, the way the surface mounts them, and
 * returns the bus double and the host's ready handler for a case to read.
 */
const mount = (initial: FramingCase, store: UiStoreApi = createUiStore()) => {
  const dispatch = vi.fn(async () => ({ ok: true, summary: "done" }) as const);
  // The double answers every verb alike, which the dispatch's verb-keyed signature cannot spell:
  // the cast stands for a bus whose every fit succeeds.
  const dispatchRef = { current: dispatch as unknown as StudioDispatchFn };
  const onReady = vi.fn();
  const client = paintedMap();
  const rootRef = { current: null };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <StudioProvider data={{ store }}>{children}</StudioProvider>
  );

  const hook = renderHook(
    (current: FramingCase) => {
      const framing = useViewerFraming({
        ...current,
        dispatchRef,
        onReady,
        rootRef,
        zoomRange,
      });
      useEmbedConstraints(client, ...framing.constraints);

      return framing;
    },
    { initialProps: initial, wrapper },
  );

  return { client, dispatch, onReady, ...hook };
};

/** The verbs the bus was asked for, in order. */
const verbsOf = (dispatch: ReturnType<typeof vi.fn>): unknown[] =>
  dispatch.mock.calls.map((call) => call[0]);

test("opens a collection embed on the collection's extent: one instant fit, and the extent on the ready event", async () => {
  const { dispatch, onReady, result } = mount({
    collectionFailed: false,
    collectionSpecification: answered([6, 45, 8, 47]),
    config: collectionEmbed,
    itineraryFailed: false,
  });

  await waitFor(() => expect(onReady).toHaveBeenCalledTimes(1));

  // No profile docks without an itinerary, so the fit clears none, whatever the sections say.
  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(dispatch).toHaveBeenCalledWith("studio.map.fitBounds", {
    animate: false,
    bounds: [6, 45, 8, 47],
    maxZoom: ITINERARY_FIT_MAX_ZOOM,
    padding: embedFitPadding(
      { showAnalysis: false, showCharacteristics: false, showElevation: false },
      null,
    ),
  });
  expect(onReady).toHaveBeenCalledWith({
    bounds: [6, 45, 8, 47],
    error: null,
    itineraryId: null,
    terrain: "topo",
  });
  expect(result.current.covered).toBe(false);
});

test("holds the cover while the collection's specification has not answered, and frames it once it does", async () => {
  const { dispatch, onReady, rerender, result } = mount({
    collectionFailed: false,
    collectionSpecification: undefined,
    config: collectionEmbed,
    itineraryFailed: false,
  });

  // The paint has landed, yet nothing settles: the framing waits for the collection.
  await Promise.resolve();
  expect(dispatch).not.toHaveBeenCalled();
  expect(onReady).not.toHaveBeenCalled();
  expect(result.current.covered).toBe(true);

  rerender({
    collectionFailed: false,
    collectionSpecification: answered([6, 45, 8, 47]),
    config: collectionEmbed,
    itineraryFailed: false,
  });

  await waitFor(() => expect(onReady).toHaveBeenCalledTimes(1));
  expect(verbsOf(dispatch)).toEqual(["studio.map.fitBounds"]);
  expect(onReady).toHaveBeenCalledWith(expect.objectContaining({ bounds: [6, 45, 8, 47] }));
});

test("frames and locks a collection across the antimeridian the short way, as the API writes it west past east", async () => {
  // Itineraries near 179.8 and -179.9 degrees: the Tile API answers the RFC 7946 form, west
  // greater than east. Read as written it would be ordered into a box 359.7 degrees wide, and the
  // embed would open on, and lock to, the whole world.
  const { client, dispatch, onReady } = mount({
    collectionFailed: false,
    collectionSpecification: answered([179.8, -17, -179.9, -16]),
    config: collectionEmbed,
    itineraryFailed: false,
  });

  await waitFor(() => expect(onReady).toHaveBeenCalledTimes(1));

  expect(dispatch).toHaveBeenCalledWith(
    "studio.map.fitBounds",
    expect.objectContaining({ bounds: [179.8, -17, 180.1, -16] }),
  );
  expect(onReady).toHaveBeenCalledWith(
    expect.objectContaining({ bounds: [179.8, -17, 180.1, -16] }),
  );

  // The pan lock spans the short way across the line, never the whole world.
  const locks = vi
    .mocked(client.setConstraints)
    .mock.calls.flatMap(([constraints]) =>
      constraints.maxBounds === undefined || constraints.maxBounds === null
        ? []
        : [constraints.maxBounds],
    );
  expect(locks.length).toBeGreaterThan(0);
  for (const [west, , east] of locks) {
    expect(east - west).toBeGreaterThan(0);
    expect(east - west).toBeLessThan(10);
  }
});

test("frames an ordinary collection box as the API answers it", async () => {
  const { dispatch } = mount({
    collectionFailed: false,
    collectionSpecification: answered([-0.4, 51.3, 0.2, 51.7]),
    config: collectionEmbed,
    itineraryFailed: false,
  });

  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith(
      "studio.map.fitBounds",
      expect.objectContaining({ bounds: [-0.4, 51.3, 0.2, 51.7] }),
    ),
  );
});

test.each<[string, Pick<FramingCase, "collectionFailed" | "collectionSpecification">]>([
  ["answers a null extent", { collectionFailed: false, collectionSpecification: answered(null) }],
  [
    "answers no extent at all",
    { collectionFailed: false, collectionSpecification: { sources: [] } },
  ],
  ["fails to load", { collectionFailed: true, collectionSpecification: undefined }],
])("keeps the base map when the collection's specification %s", async (_, read) => {
  const { dispatch, onReady, result } = mount({
    ...read,
    config: collectionEmbed,
    itineraryFailed: false,
  });

  await waitFor(() => expect(onReady).toHaveBeenCalledTimes(1));

  expect(dispatch).not.toHaveBeenCalled();
  expect(onReady).toHaveBeenCalledWith(expect.objectContaining({ bounds: null, error: null }));
  expect(result.current.covered).toBe(false);
});

test("frames the itinerary of an embed that names both, and never the collection", async () => {
  const store = createUiStore();
  store.getState().setActiveItinerary({
    ...makeItineraryFixture(),
    id: "itin-1",
    segments: [
      makeLineSegment({
        color: "#1c7ed6",
        coordinates: [
          [6, 45],
          [7, 46],
        ],
        id: "seg-a",
        name: "seg-a",
      }),
    ],
    waypoints: [],
  });

  const { dispatch, onReady } = mount(
    {
      collectionFailed: false,
      collectionSpecification: answered([6, 45, 8, 47]),
      config: configWith({ collectionId: "col-1", itineraryId: "itin-1" }),
      itineraryFailed: false,
    },
    store,
  );

  await waitFor(() => expect(onReady).toHaveBeenCalledTimes(1));

  // The docked profile's sections are the itinerary fit's to clear.
  expect(verbsOf(dispatch)).toEqual(["studio.map.fitBoundsToSegment"]);
  expect(dispatch).toHaveBeenCalledWith("studio.map.fitBoundsToSegment", {
    animate: false,
    padding: embedFitPadding(
      { showAnalysis: true, showCharacteristics: true, showElevation: true },
      null,
    ),
    segmentId: null,
  });
  expect(onReady).toHaveBeenCalledWith(
    expect.objectContaining({ bounds: [6, 45, 7, 46], itineraryId: "itin-1" }),
  );
});

test("keeps the base map for an embed that names both when the itinerary fails, as it did before the collection framed", async () => {
  const { dispatch, onReady } = mount({
    collectionFailed: false,
    collectionSpecification: answered([6, 45, 8, 47]),
    config: configWith({ collectionId: "col-1", itineraryId: "itin-1" }),
    itineraryFailed: true,
  });

  await waitFor(() => expect(onReady).toHaveBeenCalledTimes(1));

  expect(dispatch).not.toHaveBeenCalled();
  expect(onReady).toHaveBeenCalledWith(
    expect.objectContaining({ bounds: null, error: "not_found" }),
  );
});
