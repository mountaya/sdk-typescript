// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import type { ResourceRef } from "@mountaya/client";
import type { ItinerarySegment, ItineraryWithDetails } from "@mountaya/elements/data";
import { MountayaElementsProvider } from "@mountaya/elements-react";
import type {
  Activity,
  CategoryActivities,
  ItinerarySegmentGroup,
  StudioCache,
  StudioToolContext,
  ToolBus,
  UiStoreApi,
} from "@mountaya/studio";

import { useStudioToolContext } from "../../headless/providers/studio.js";
import { useStudioHostRegistry } from "../../host/providers/hostRegistry.js";
import { itineraryFixture } from "../../testing/itinerary.js";
import { viewerWith } from "../../testing/viewer.js";

// globals:false in the vitest config, so cleanup is registered explicitly.
afterEach(cleanup);

/**
 * The host resolves its client, its cache and its catalog through the data family, so the
 * package is stubbed at its own specifier: the read answers the grouped itinerary and the cache
 * answers the same record, which is what makes the activation the host dispatches on mount land
 * the chain in the store rather than leaving the panel blank.
 */
vi.mock("@mountaya/client-react", async () => {
  const actual =
    await vi.importActual<typeof import("@mountaya/client-react")>("@mountaya/client-react");

  return {
    ...actual,
    useActivities: () => ({ data: [] }),
    useItinerary: () => ({ data: groupedItinerary }),
    // A writing host asks its client at mount whether a session rides beside the key.
    useMountaya: () => ({
      transport: {
        actsAsMember: undefined,
        credentialScopePending: false,
        mapCredential: {},
        reachesSessionOperations: true,
        subscribeCredentialScope: () => () => {},
      },
    }),
    // The host PROBES for an inherited client through the nullable twin before it decides
    // whether to mount a provider, so a stub of one without the other is a tree with a
    // client for its reads and none for its host.
    useMountayaOrNull: () => ({}),
  };
});

/**
 * group is the segment group the last two fixture segments belong to. Its name,
 * colour, and speed are what the collapsed band must show in place of the members'.
 */
const group: ItinerarySegmentGroup = {
  color: "#e8590c",
  created_at: new Date("2026-01-01T00:00:00.000Z"),
  created_by: { id: "00000000-0000-0000-0000-000000000001" },
  id: "grp-1",
  itinerary_id: "itin-1",
  name: "Day 2",
  revision: 1,
  speed: 3.5,
};

/** groupedItinerary is the fixture with its last two segments grouped. */
const groupedItinerary: ItineraryWithDetails = {
  ...itineraryFixture,
  groups: [group],
  segments: itineraryFixture.segments.map((segment) =>
    segment.id === "seg-a" ? segment : { ...segment, group_id: group.id },
  ),
};

/**
 * The cache the activation handler resolves its itinerary out of: the published `StudioCache`
 * in full, answering the one resource this suite seeds.
 *
 * A fake answering nothing would let every assertion below pass while proving only that the
 * panel rendered against an empty store, so the itinerary read has to be real.
 */
const studioCache: StudioCache = {
  get: <T,>(key: ResourceRef): T | undefined =>
    key.kind === "itinerary" && key.id === groupedItinerary.id
      ? (groupedItinerary as unknown as T)
      : undefined,
  invalidate: () => Promise.resolve(),
  set: () => {},
};

const activityCatalog: readonly CategoryActivities[] = [
  {
    children: [{ id: itineraryFixture.activity_id, slug: "hiking-and-trail" } as Activity],
    id: "category-foot",
  } as CategoryActivities,
];

/**
 * CapturedProfileProps are the chain-shaped props the panel hands the profile: the
 * whole payload of the group projection. The chart itself is swapped for a probe:
 * what these tests assert IS the panel→profile contract.
 */
interface CapturedProfileProps {
  onSegmentSelect: (segmentId: string | null) => void;
  segmentCount: number;
  segmentOptions: { label: string; value: string }[];
  segments: ItinerarySegment[];
  selectedSegmentId: string | null;
}

let capturedProps: CapturedProfileProps | null = null;

vi.mock("./StudioItineraryProfile.js", () => ({
  StudioItineraryProfile: (props: CapturedProfileProps) => {
    capturedProps = props;

    return null;
  },
}));
vi.mock("../../cache/hooks/useStudioCache.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../cache/hooks/useStudioCache.js")>()),
  useStudioCache: () => studioCache,
}));

const { MountayaStudioHost } = await import("../../host/components/MountayaStudioHost.js");

/**
 * studioHandle exposes the host's real bus and its host-scoped UI store, so a
 * test can spy on dispatches and seed an edit session the way a consumer does: the
 * store is created by the host, so it is only reachable through this bridge.
 */
const studioHandle: {
  bus: ToolBus<StudioToolContext> | null;
  ctx: StudioToolContext | null;
  ui: UiStoreApi | null;
} = {
  bus: null,
  ctx: null,
  ui: null,
};

const CaptureStudio = () => {
  const { bus } = useStudioHostRegistry();
  const ctx = useStudioToolContext<StudioToolContext>();
  studioHandle.bus = bus;
  studioHandle.ctx = ctx;
  studioHandle.ui = ctx.ui;

  return null;
};

const renderPanel = async () => {
  capturedProps = null;
  studioHandle.bus = null;
  studioHandle.ui = null;
  const { ItineraryProfilePanel } = await import("./ItineraryProfilePanel.js");

  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <MantineProvider>
        <MountayaElementsProvider>
          <MountayaStudioHost
            data={{ viewer: viewerWith({ entitlements: ["profile-insights"] }) }}
            itineraryId={groupedItinerary.id}
          >
            <CaptureStudio />
            <ItineraryProfilePanel />
          </MountayaStudioHost>
        </MountayaElementsProvider>
      </MantineProvider>
    </QueryClientProvider>,
  );

  if (!capturedProps || !studioHandle.bus || !studioHandle.ui) {
    throw new Error("the test did not capture the panel's props or the studio seams");
  }

  return view;
};

test("the chooser lists a group once, under its own name, not once per member", async () => {
  await renderPanel();

  // Two entries for a three-segment chain: the ungrouped head, then the whole run.
  expect(capturedProps?.segmentOptions).toEqual([
    { label: "The Climb", value: "seg-a" },
    { label: "Day 2", value: "group:grp-1" },
  ]);
  expect(capturedProps?.segmentCount).toBe(2);
});

vi.mock("../../headless/providers/studio.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/providers/studio.js")>()),
  // The catalog is a context read rather than a query, so the override belongs to the
  // module that owns the context: on the data package it would name nothing.
  useStudioActivities: () => activityCatalog,
}));

test("the collapsed band carries the group's own name, colour, and speed", async () => {
  await renderPanel();

  // The hover readout, the characteristics row, and the chart's fill all read these
  // off the plotted chain, so resolving them here is what makes the run read as one
  // leg everywhere at once.
  const collapsed = capturedProps?.segments.find((segment) => segment.id === "group:grp-1");
  expect(collapsed?.name).toBe("Day 2");
  expect(collapsed?.color).toBe("#e8590c");
  expect(collapsed?.speed).toBe(3.5);
});

test("editing a member un-collapses its group and paints no phantom tail band", async () => {
  await renderPanel();

  const ui = studioHandle.ui;
  if (!ui) {
    throw new Error("the test did not capture the studio store");
  }

  // Arm an edit over a grouped member, exactly as editBegin does, and hand the live
  // slot the in-flight projection for that member.
  const member = groupedItinerary.segments[1];
  if (!member) {
    throw new Error("the fixture lost its grouped member");
  }

  act(() => {
    ui.getState().beginSegmentEdit({ mode: "directions", segmentId: member.id });
    ui.getState().setSegmentEditLiveSegment({ ...member, distance: 4242 });
  });

  const ids = capturedProps?.segments.map((segment) => segment.id) ?? [];

  // substituteLiveSegment runs last and APPENDS when it cannot find the live id, so a
  // group left collapsed here would both hide the band being edited and duplicate it
  // at the tail. The group un-collapses instead, and the chain stays exactly three.
  expect(ids).toEqual(["seg-a", "seg-b", "seg-c"]);
  expect(capturedProps?.segments.find((segment) => segment.id === member.id)?.distance).toBe(4242);
});

test("the group re-collapses once the edit is cancelled", async () => {
  await renderPanel();

  const ui = studioHandle.ui;
  if (!ui) {
    throw new Error("the test did not capture the studio store");
  }

  act(() => {
    ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-b" });
  });
  expect(capturedProps?.segments.map((segment) => segment.id)).toEqual(["seg-a", "seg-b", "seg-c"]);

  act(() => {
    ui.getState().cancelSegmentEdit();
  });
  expect(capturedProps?.segments.map((segment) => segment.id)).toEqual(["seg-a", "group:grp-1"]);
});

test("picking a group selects its FIRST member and frames the camera over the whole run", async () => {
  await renderPanel();

  const bus = studioHandle.bus;
  if (!bus || !capturedProps) {
    throw new Error("the test did not capture the bus or the panel's props");
  }

  const dispatch = vi.spyOn(bus, "dispatch");
  await act(async () => {
    capturedProps?.onSegmentSelect("group:grp-1");
  });

  // The selection vocabulary is never widened: the store still holds a real segment
  // id, which is what keeps groups out of the collab signal payload, the peer
  // selection rendering, and the map's emphasis filter.
  expect(dispatch).toHaveBeenCalledWith(studioHandle.ctx, "studio.itinerary.segment.select", {
    segmentId: "seg-b",
  });
  // The camera, unlike the selection, frames what the user pointed at: the whole run.
  expect(dispatch).toHaveBeenCalledWith(
    studioHandle.ctx,
    "studio.map.fitBounds",
    expect.objectContaining({ bounds: expect.any(Array) }),
  );
  expect(dispatch).not.toHaveBeenCalledWith(
    studioHandle.ctx,
    "studio.map.fitBoundsToSegment",
    expect.anything(),
  );
});

test("picking an ungrouped segment keeps the single-segment fit", async () => {
  await renderPanel();

  const bus = studioHandle.bus;
  if (!bus || !capturedProps) {
    throw new Error("the test did not capture the bus or the panel's props");
  }

  const dispatch = vi.spyOn(bus, "dispatch");
  await act(async () => {
    capturedProps?.onSegmentSelect("seg-a");
  });

  expect(dispatch).toHaveBeenCalledWith(studioHandle.ctx, "studio.map.fitBoundsToSegment", {
    segmentId: "seg-a",
  });
});

test("a segment being inserted is plotted in the gap it is bound for", async () => {
  await renderPanel();

  const ui = studioHandle.ui;
  const head = groupedItinerary.segments[0];
  if (!ui || !head) {
    throw new Error("the test did not capture the studio store, or the fixture lost its head");
  }

  // A draw opened from the gutter after the first segment: the draft carries a client id the
  // chain does not hold, and the session says which segment it follows.
  act(() => {
    ui.getState().beginSegmentEdit({
      insertAnchor: { afterSegmentId: "seg-a" },
      mode: "directions",
      segmentId: "seg-new",
    });
    ui.getState().setSegmentEditLiveSegment({ ...head, id: "seg-new", name: "Inserted" });
  });

  // Between the head and the run after it, as the segment list draws it, and not at the tail.
  expect(capturedProps?.segments.map((segment) => segment.id)).toEqual([
    "seg-a",
    "seg-new",
    "group:grp-1",
  ]);
});

test("a collaborator's live reshape of a segment moves the plotted series", async () => {
  await renderPanel();

  const ui = studioHandle.ui;
  const head = groupedItinerary.segments[0];
  if (!ui || !head) {
    throw new Error("the test did not capture the studio store, or the fixture lost its head");
  }

  // The header's totals follow a peer's draft, and the chart reads the same swap.
  const resource = { id: groupedItinerary.id, kind: "itineraries" } as const;
  act(() => {
    ui.getState().collabPeerJoin(resource, { connectedAt: 1, userId: "peer-1" });
    ui.getState().collabSetPeerDraft(resource, "segment", head.id, "peer-1", {
      ...head,
      distance: 6400,
    });
  });

  expect(capturedProps?.segments.find((segment) => segment.id === head.id)?.distance).toBe(6400);
});

/** The verbs dispatched through a spied bus, in order. */
const dispatchedNames = (dispatch: { mock: { calls: unknown[][] } }): string[] =>
  dispatch.mock.calls.map(([, name]) => String(name));

test("a pick refused while another segment's edit is armed moves no camera", async () => {
  await renderPanel();

  const { bus, ui } = studioHandle;
  if (!bus || !ui) {
    throw new Error("the test did not capture the studio seams");
  }

  // One edit at a time: the selection of another segment is refused with `edit-in-progress`.
  act(() => {
    ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-b" });
  });

  const dispatch = vi.spyOn(bus, "dispatch");
  await act(async () => {
    capturedProps?.onSegmentSelect("seg-a");
  });

  expect(ui.getState().selection).toBeNull();
  expect(dispatchedNames(dispatch)).toEqual(["studio.itinerary.segment.select"]);
});

test("a pick the open itinerary does not hold moves no camera", async () => {
  await renderPanel();

  const { bus } = studioHandle;
  if (!bus) {
    throw new Error("the test did not capture the bus");
  }

  // The selection answers `held: false`: it stands for an itinerary opened next, and the map
  // shows no such segment to frame.
  const dispatch = vi.spyOn(bus, "dispatch");
  await act(async () => {
    capturedProps?.onSegmentSelect("seg-gone");
  });

  expect(dispatchedNames(dispatch)).toEqual(["studio.itinerary.segment.select"]);
});

test("clearing the pick frames the whole itinerary", async () => {
  await renderPanel();

  const { bus } = studioHandle;
  if (!bus) {
    throw new Error("the test did not capture the bus");
  }

  const dispatch = vi.spyOn(bus, "dispatch");
  await act(async () => {
    capturedProps?.onSegmentSelect(null);
  });

  // A cleared selection names no entity, so it answers `held: false` and the fit follows `ok`.
  expect(dispatch).toHaveBeenCalledWith(studioHandle.ctx, "studio.itinerary.segment.select", {
    segmentId: null,
  });
  expect(dispatch).toHaveBeenCalledWith(studioHandle.ctx, "studio.map.fitBoundsToSegment", {
    segmentId: null,
  });
});

test("selecting a member shows the chooser its group, and scopes the chart to the run", async () => {
  await renderPanel();

  const bus = studioHandle.bus;
  if (!bus) {
    throw new Error("the test did not capture the bus");
  }

  const ui = studioHandle.ui;
  act(() => {
    ui?.getState().select({ id: "seg-c", kind: "segment" });
  });

  // The store holds a real member id; the chooser is shown the group it resolves to,
  // and the chart plots the whole collapsed run rather than one member of it.
  expect(capturedProps?.selectedSegmentId).toBe("group:grp-1");
  expect(capturedProps?.segments.map((segment) => segment.id)).toEqual(["group:grp-1"]);
});
