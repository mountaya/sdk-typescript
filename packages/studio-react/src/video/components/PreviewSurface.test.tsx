// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { Mountaya } from "@mountaya/client/browser";
import {
  cameraPlanGenerators,
  type RouteGeometry,
  representativeStillFraction,
} from "@mountaya/elements/camera";
import type { MapClient, TileRequestTransform } from "@mountaya/elements/editor";
import { WATERMARK_URL } from "@mountaya/elements/video";
import {
  createStaticViewer,
  createUiStore,
  type StudioToolContext,
  type ToolBus,
} from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";
import { StudioHostRegistryProvider } from "../../host/providers/hostRegistry.js";
import { fakeStudioHostRegistry } from "../../testing/hostRegistry.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

/**
 * The two host answers the surface is handed, as fixtures.
 *
 * `hostTransform` is asserted by IDENTITY below rather than by shape: the surface's whole job
 * with it is to hand it on unchanged, and a `typeof … === "function"` check would pass for one
 * the surface built itself, which is exactly what this seam exists to stop.
 *
 * `hostClient` is a real client rather than a shape: where no transform is handed, the surface
 * derives one from the client's transport, and a case reads what that derivation sends.
 */
const hostTransform: TileRequestTransform = (url) => ({ url });
const TILES = "https://tiles.example.test";
const hostClient = new Mountaya({
  baseUrls: { tiles: TILES },
  credential: { publishableKey: "pk_test_preview" },
});

/**
 * A live-map placeholder. The surface reads its `client` for truthiness and identity alone
 * (it never calls a method on it), so a full `MapClient` double would be scaffolding this suite
 * does not use.
 */
const liveClient = {} as MapClient;

// The wizard map cannot run under happy-dom; stub MapView to a plain element that
// records the props it was mounted with, so the test asserts the surface wires a
// tile-request transform onto it (without which the itinerary tiles 401).
const mapViewProps = vi.hoisted(() => ({
  value: undefined as Record<string, unknown> | undefined,
}));

// MAX_TILE_CACHE_SIZE is re-exported from the same entry the surface imports it
// from; the mock provides the same value the surface forwards to the wizard map so
// the prop assertion can pin it.
const MAX_TILE_CACHE_SIZE = 2_048;

vi.mock("@mountaya/elements-react/editor", async (importOriginal) => ({
  // Only the canvas is replaced. The rest of the entry is the studio's store-to-map bindings,
  // and a stub that named them would have to grow an entry every time one is adopted, while
  // silently reporting the studio as working with none of them wired.
  ...(await importOriginal<typeof import("@mountaya/elements-react/editor")>()),
  // Both views are stubbed, so a case can say which one the preview mounts.
  EditorMapView: () => <div data-testid="editor-map" />,
  ViewerMapView: (props: Record<string, unknown>) => {
    mapViewProps.value = props;

    return <div data-testid="preview-map" />;
  },
}));

// Every preview surface reads the bus + ctx + video-map register/unregister
// through useStudio; a spy bus and no-op registrars keep the surface mounting
// without the real provider.
//
// The spy answers as the tools do: a seek says whether it parked the camera, and every other
// verb answers no data.
const seekParks = { current: true };
const dispatch = vi.fn(async (name: string, _input: unknown) =>
  name === "studio.video.preview.seek"
    ? { data: { parked: seekParks.current }, ok: true as const, summary: "" }
    : { ok: true as const, summary: "" },
);
const bus = { dispatch } as unknown as ToolBus<StudioToolContext>;
// A viewer is the one member the empty context cannot get away with: the preview's brand mark
// reads `white-label` off this seam, so an absent viewer is a crash rather than a default. The
// static one holds nothing, which is the ordinary case: the mark is on.
const ctx = { viewer: createStaticViewer() } as StudioToolContext;

// The spy bus is typed off a zero-arg factory, so its recorded calls are read through
// this bus call shape (ctx, tool name, input) rather than the empty tuple TS infers.
type DispatchCall = [name: string, input: { fraction: number }];

// The wizard's map registers itself into the host registry rather than into a module the
// harness can stub, so the harness mounts one, with the spy bus on it, since the video verbs
// this suite asserts on ride the same seam a surface reaches for.
const registry = fakeStudioHostRegistry({ bus });

// The seeding + plan-refresh hooks read the query infrastructure and drive the
// client; stub them to no-ops so the surface mounts in isolation: the transform
// wiring under test is independent of them.
vi.mock("../hooks/useVideoPreviewSeed.js", () => ({ useVideoPreviewSeed: () => {} }));
vi.mock("../hooks/usePreviewPlanRefresh.js", async (importOriginal) => ({
  // The hook is stood in, and the park the surface makes on open is the module's own.
  ...(await importOriginal<typeof import("../hooks/usePreviewPlanRefresh.js")>()),
  usePreviewPlanRefresh: () => {},
}));

const { PreviewSurface } = await import("./PreviewSurface.js");

const plan = {
  mode: "smart" as const,
  output: {
    aspect: "16:9" as const,
    format: "mp4" as const,
    fps: 30 as const,
    preset: "widescreen" as const,
    quality: "high" as const,
    resolution: "1080p" as const,
  },
  shots: [],
  targetDurationMs: 20_000,
  version: 1 as const,
};

// A short two-point route so the Smart generator yields a real plan with an intro
// establishing beat, so its representative still fraction then lands inside the travel.
const styledRoute: RouteGeometry = {
  line: [
    [6.86, 45.83],
    [6.9, 45.87],
  ],
};

beforeEach(() => {
  mapViewProps.value = undefined;
  dispatch.mockClear();
  seekParks.current = true;
});

vi.mock("../../headless/hooks/useStudioDispatch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useStudioDispatch.js")>()),
  // The studio's own dispatch, which is what every surface here reaches for: the published
  // hook over the provider's bus, so the spy records `(name, input)` (the verb and its
  // payload) rather than a context nothing asserts on.
  useStudioDispatch: () => ({ dispatch, pending: false }),
}));
test("the wizard map is mounted with a tile-request transform", () => {
  const store = createUiStore();

  render(
    <StudioProvider data={{ bus: bus, context: ctx, store: store }}>
      <StudioHostRegistryProvider registry={registry}>
        <MantineProvider>
          <PreviewSurface
            client={null}
            mapClient={hostClient}
            onClient={() => {}}
            plan={plan}
            transformRequest={hostTransform}
          />
        </MantineProvider>
      </StudioHostRegistryProvider>
    </StudioProvider>,
  );

  // The transform is the tile-auth seam: without it the itinerary and zone vector tiles fetch
  // unauthenticated and 401, so the route never renders. What the surface owes is to pass on
  // the one the HOST handed it, asserted by identity, because a transform the surface built
  // itself would satisfy a shape check and 401 every tile silently.
  expect(mapViewProps.value).toBeDefined();
  expect(mapViewProps.value?.transformRequest).toBe(hostTransform);
  expect(mapViewProps.value?.client).toBe(hostClient);
  // The wizard map is non-interactive and preserves its drawing buffer for capture.
  expect(mapViewProps.value?.interactive).toBe(false);
  expect(mapViewProps.value?.preserveDrawingBuffer).toBe(true);
  // It is built with the enlarged resident tile cache so the flight-zoom tiles the
  // pre-flight warm pass loads survive the flight rather than being evicted and
  // refetched (which would capture black mid-export).
  expect(mapViewProps.value?.maxTileCacheSize).toBe(MAX_TILE_CACHE_SIZE);
});

test("with no transform handed, the map rides one that asks for the published snapshot", () => {
  render(
    <StudioProvider data={{ bus: bus, context: ctx, store: createUiStore() }}>
      <StudioHostRegistryProvider registry={registry}>
        <MantineProvider>
          <PreviewSurface client={null} mapClient={hostClient} onClient={() => {}} plan={plan} />
        </MantineProvider>
      </StudioHostRegistryProvider>
    </StudioProvider>,
  );

  // A map handed no transform derives its own, which reads the itinerary's DRAFT: a recording of
  // it would hold geometry no embed serves. So the surface always hands one, and the one it
  // derives carries the client's key to the client's Tile API and asks it for the publication.
  // The stub records its props untyped; this one is the view's `transformRequest`.
  const transform = mapViewProps.value?.transformRequest as TileRequestTransform | undefined;
  const tile = `${TILES}/v1/itineraries/itinerary-id/12/2093/1425.pbf`;

  expect(transform?.(tile)?.url).toBe(`${tile}?surface=published`);
  expect(transform?.(tile)?.headers?.["X-API-Key"]).toBe("pk_test_preview");
  expect(transform?.("https://basemaps.example.org/3/4/5.png")).toBeUndefined();
});

test("the preview map is the view-only map: it records and is never edited", () => {
  render(
    <StudioProvider data={{ bus: bus, context: ctx, store: createUiStore() }}>
      <StudioHostRegistryProvider registry={registry}>
        <MantineProvider>
          <PreviewSurface client={null} mapClient={hostClient} onClient={() => {}} plan={plan} />
        </MantineProvider>
      </StudioHostRegistryProvider>
    </StudioProvider>,
  );

  expect(screen.getByTestId("preview-map")).toBeTruthy();
  expect(screen.queryByTestId("editor-map")).toBeNull();
  expect(mapViewProps.value?.preserveDrawingBuffer).toBe(true);
  expect(typeof mapViewProps.value?.video).toBe("function");
});

test("opening the surface parks once at the plan's representative fraction", async () => {
  const store = createUiStore();
  // A real preset plan (with an intro beat), so its representative still fraction is a
  // travelling pose past frame 0: the framing the selected style should open on.
  const styledPlan = cameraPlanGenerators.smart(styledRoute, { targetDurationMs: 20_000 });
  const fraction = representativeStillFraction(styledPlan);
  expect(fraction).toBeGreaterThan(0);

  render(
    <StudioProvider data={{ bus: bus, context: ctx, store: store }}>
      <StudioHostRegistryProvider registry={registry}>
        <MantineProvider>
          <PreviewSurface
            client={liveClient}
            mapClient={hostClient}
            onClient={() => {}}
            plan={styledPlan}
            transformRequest={hostTransform}
          />
        </MantineProvider>
      </StudioHostRegistryProvider>
    </StudioProvider>,
  );

  // Once the client is live the surface parks: a single seek to the representative
  // travelling fraction, then a pause, with no storm of dispatches on open.
  await waitFor(() => expect(dispatch).toHaveBeenCalledWith("studio.video.preview.pause", {}));
  const seekCalls = (dispatch.mock.calls as unknown as DispatchCall[]).filter(
    (call) => call[0] === "studio.video.preview.seek",
  );
  expect(seekCalls).toHaveLength(1);
  expect(seekCalls[0]?.[1]).toEqual({ fraction });
});

test("a Play pressed while the opening park still warms is not stopped by that park's pause", async () => {
  // A preview's run is open from before its warms, so the opening seek is overtaken by a Play
  // on every cold open. It then answers that it parked nothing, and nothing pauses the flight.
  seekParks.current = false;

  render(
    <StudioProvider data={{ bus: bus, context: ctx, store: createUiStore() }}>
      <StudioHostRegistryProvider registry={registry}>
        <MantineProvider>
          <PreviewSurface
            client={liveClient}
            mapClient={hostClient}
            onClient={() => {}}
            plan={plan}
            transformRequest={hostTransform}
          />
        </MantineProvider>
      </StudioHostRegistryProvider>
    </StudioProvider>,
  );

  await waitFor(() =>
    expect(dispatch).toHaveBeenCalledWith("studio.video.preview.seek", expect.anything()),
  );
  await Promise.all(dispatch.mock.results.map((result) => result.value));
  await Promise.resolve();

  expect(dispatch).not.toHaveBeenCalledWith("studio.video.preview.pause", {});
});

test("the watermark overlays the frame as a sibling of the map, on a size-container frame", () => {
  const store = createUiStore();

  const { container } = render(
    <StudioProvider data={{ bus: bus, context: ctx, store: store }}>
      <StudioHostRegistryProvider registry={registry}>
        <MantineProvider>
          <PreviewSurface
            client={null}
            mapClient={hostClient}
            onClient={() => {}}
            plan={plan}
            transformRequest={hostTransform}
          />
        </MantineProvider>
      </StudioHostRegistryProvider>
    </StudioProvider>,
  );

  // The brand watermark sits inside the framed box as a sibling of the map surface, so it
  // stacks over the map like the recorder's baked-in corner mark.
  const frame = container.querySelector<HTMLElement>('[data-testid="preview-map"]')?.parentElement;
  expect(frame).not.toBeNull();
  const marks = [...(frame?.querySelectorAll("img") ?? [])].filter(
    (img) => img.getAttribute("src") === WATERMARK_URL,
  );
  expect(marks).toHaveLength(1);

  // The frame is a size container so the watermark's cqmin sizing resolves against the
  // frame's short side rather than the viewport.
  expect(frame?.style.containerType).toBe("size");
});

test("the frame is held out of session replay so nothing samples the canvas mid-export", () => {
  const store = createUiStore();

  const { container } = render(
    <StudioProvider data={{ bus: bus, context: ctx, store: store }}>
      <StudioHostRegistryProvider registry={registry}>
        <MantineProvider>
          <PreviewSurface
            client={null}
            mapClient={hostClient}
            onClient={() => {}}
            plan={plan}
            transformRequest={hostTransform}
          />
        </MantineProvider>
      </StudioHostRegistryProvider>
    </StudioProvider>,
  );

  // The recorder reads this exact canvas back with a frozen clock and a retry loop
  // that treats a slow frame as a black one, so the session recorder must not be
  // sampling it at the same time. rrweb checks ancestors for the block class, so
  // asserting on the map's own closest() is what proves the whole frame is excluded.
  const map = container.querySelector<HTMLElement>('[data-testid="preview-map"]');
  expect(map?.closest(".ph-no-capture")).toBeTruthy();
});
