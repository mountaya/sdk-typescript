// @vitest-environment happy-dom

import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import {
  createUiStore,
  type StudioToolContext,
  type ToolBusDispatch,
  type ToolResult,
  type UiStore,
} from "@mountaya/studio";
import { fakeStudioToolContext, studioToolBus } from "@mountaya/studio/testing";

import { makeItineraryFixture } from "../../testing/itinerary.js";
import { StudioProvider } from "../providers/studio.js";
import { type UseEditActionsOptions, useEditActions } from "./useEditActions.js";

/**
 * The save of a segment edit, held to what its `beforeSave` option promises: a value written
 * onto the draft before the commit rides the commit it was written for.
 *
 * Through the studio's checking bus, so the session, the recolor and the commit are the
 * studio's own verbs and each answer is held to its tool's stated output.
 */

afterEach(cleanup);

const SEGMENT_ID = "seg-draft";

/** A studio with a from-scratch segment draft open in `color`, and its save mounted. */
const drafting = async (color: string, options: (bus: EditBus) => UseEditActionsOptions) => {
  const bus = studioToolBus();
  const store = createUiStore();
  const context = fakeStudioToolContext({ bus, ui: store });
  const begun = await bus.dispatch(context, "studio.itinerary.segment.editBegin", {
    color,
    mode: "linestring",
    // The name is what makes the draft a from-scratch one, whose name and colour ride the commit.
    name: "Segment 1",
    seedVias: [
      [6.86, 45.83],
      [6.88, 45.85],
    ],
    segmentId: SEGMENT_ID,
  });
  expect(begun).toEqual(expect.objectContaining({ ok: true }));

  const dispatched = vi.spyOn(bus, "dispatchUnsafe");
  const recolor = (next: string) =>
    bus.dispatch(context, "studio.itinerary.segment.recolor", {
      color: next,
      itineraryId: "",
      segmentId: SEGMENT_ID,
    });
  const hook = renderHook(() => useEditActions(options({ recolor })), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <StudioProvider data={{ bus, context, store }}>{children}</StudioProvider>
    ),
  });

  return { dispatched, hook, store };
};

/** What a `beforeSave` of these cases writes with. */
interface EditBus {
  readonly recolor: (color: string) => Promise<unknown>;
}

/** The input of the one commit a save dispatched. */
const committedInput = (dispatched: Awaited<ReturnType<typeof drafting>>["dispatched"]) =>
  dispatched.mock.calls.find(([, name]) => name === "studio.itinerary.segment.editCommit")?.[2];

test("a colour beforeSave writes onto the segment draft rides the commit", async () => {
  // The option's own promise: what a surface writes onto the draft first lands before the
  // commit reads it. Read at the last render, the colour is the one the draft holds before
  // `beforeSave` runs, and the segment is saved in it.
  const { dispatched, hook, store } = await drafting("#111111", ({ recolor }) => ({
    beforeSave: async () => {
      await recolor("#222222");
    },
    draftSource: {
      getSegmentDraft: () => [
        [6.86, 45.83],
        [6.88, 45.85],
      ],
    },
  }));
  expect(store.getState().segmentEditSession?.draftColor).toBe("#111111");

  await act(async () => {
    await hook.result.current.save();
  });

  expect(store.getState().segmentEditSession?.draftColor ?? "#222222").toBe("#222222");
  expect(committedInput(dispatched)).toEqual(expect.objectContaining({ color: "#222222" }));
});

test("a save with no beforeSave commits the draft as the store holds it", async () => {
  const { dispatched, hook } = await drafting("#111111", () => ({
    draftSource: {
      getSegmentDraft: () => [
        [6.86, 45.83],
        [6.88, 45.85],
      ],
    },
  }));

  await act(async () => {
    await hook.result.current.save();
  });

  expect(committedInput(dispatched)).toEqual(
    expect.objectContaining({ color: "#111111", name: "Segment 1" }),
  );
});

test("a via that holds no pair of numbers is no handle of the commit", async () => {
  const { dispatched, hook } = await drafting("#111111", () => ({
    draftSource: {
      getSegmentDraft: () => [[6.86, 45.83], [6.87], [6.88, 45.85]],
    },
  }));

  await act(async () => {
    await hook.result.current.save();
  });

  expect(committedInput(dispatched)).toEqual(
    expect.objectContaining({
      line: [
        [6.86, 45.83],
        [6.88, 45.85],
      ],
    }),
  );
});

/** A segment draft with `handles` seed handles, begun through the studio's own verb. */
const segmentDraftOf = async (handles: [number, number][]) => {
  const bus = studioToolBus();
  const store = createUiStore();
  const context = fakeStudioToolContext({ bus, ui: store });
  const begun = await bus.dispatch(context, "studio.itinerary.segment.editBegin", {
    color: "#111111",
    mode: "linestring",
    name: "Segment 1",
    seedVias: handles,
    segmentId: SEGMENT_ID,
  });
  expect(begun).toEqual(expect.objectContaining({ ok: true }));

  return { bus, context, store };
};

/** The hook over a studio as it stands, with the bus's dispatches recorded. */
const mountedOver = (
  studio: Awaited<ReturnType<typeof segmentDraftOf>>,
  options: UseEditActionsOptions = {},
) => {
  const dispatched = vi.spyOn(studio.bus, "dispatchUnsafe");
  const hook = renderHook(() => useEditActions(options), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <StudioProvider data={{ bus: studio.bus, context: studio.context, store: studio.store }}>
        {children}
      </StudioProvider>
    ),
  });

  return { dispatched, hook };
};

/** A studio with no edit open. */
const idleStudio = () => {
  const bus = studioToolBus();
  const store = createUiStore();

  return { bus, context: fakeStudioToolContext({ bus, ui: store }), store };
};

/** Opens a waypoint session on the store, placed at `lngLat` or not placed yet. */
const beginWaypoint = (
  store: ReturnType<typeof createUiStore>,
  lngLat: [number, number] | null,
): void => {
  store.getState().beginWaypointEdit({
    initialColor: "#1971c2",
    initialIcon: "map-pin",
    initialLngLat: lngLat,
    initialName: "",
    intent: "create",
    mode: "point",
    waypointId: "wp-draft",
  });
};

test("with no session there is no family, nothing to save, and a save answers null and dispatches nothing", async () => {
  const beforeSave = vi.fn();
  const { dispatched, hook } = mountedOver(idleStudio(), { beforeSave });

  expect(hook.result.current.family).toBeNull();
  expect(hook.result.current.canSave).toBe(false);
  await expect(hook.result.current.save()).resolves.toBeNull();
  expect(beforeSave).not.toHaveBeenCalled();
  expect(dispatched).not.toHaveBeenCalled();
});

test("a segment session reads as the segment family, and a waypoint session as the waypoint's", async () => {
  const segment = mountedOver(
    await segmentDraftOf([
      [6.86, 45.83],
      [6.88, 45.85],
    ]),
  );
  expect(segment.hook.result.current.family).toBe("segment");

  const studio = idleStudio();
  beginWaypoint(studio.store, [6.86, 45.83]);
  expect(mountedOver(studio).hook.result.current.family).toBe("waypoint");
});

test("with both sessions armed the segment's wins: its family, its save", async () => {
  // The tools refuse a second session, and the store does not: a state that holds both is read
  // one way, and the way is the segment's.
  const studio = await segmentDraftOf([
    [6.86, 45.83],
    [6.88, 45.85],
  ]);
  beginWaypoint(studio.store, [6.86, 45.83]);
  const { dispatched, hook } = mountedOver(studio, {
    draftSource: {
      getSegmentDraft: () => [
        [6.86, 45.83],
        [6.88, 45.85],
      ],
    },
  });

  expect(hook.result.current.family).toBe("segment");
  await act(async () => {
    await hook.result.current.save();
  });

  expect(dispatched.mock.calls.map(([, name]) => name)).toEqual([
    "studio.itinerary.segment.editCommit",
  ]);
});

test("canSave reads the seed's handles before the first draft frame, and crosses at two", async () => {
  const one = mountedOver(await segmentDraftOf([[6.86, 45.83]]));
  expect(one.hook.result.current.canSave).toBe(false);

  const two = mountedOver(
    await segmentDraftOf([
      [6.86, 45.83],
      [6.88, 45.85],
    ]),
  );
  expect(two.hook.result.current.canSave).toBe(true);
});

test("canSave follows the draft's own handle count once the map has drawn a frame", async () => {
  const studio = await segmentDraftOf([
    [6.86, 45.83],
    [6.88, 45.85],
  ]);
  const { hook } = mountedOver(studio);

  // The draft the map reports wins over the seed it was begun with: one handle left.
  act(() =>
    studio.store
      .getState()
      .setSegmentEditDraft({ coordinates: [[6.86, 45.83]], type: "MultiPoint" }),
  );
  expect(hook.result.current.canSave).toBe(false);

  act(() =>
    studio.store.getState().setSegmentEditDraft({
      coordinates: [
        [6.86, 45.83],
        [6.87, 45.84],
      ],
      type: "MultiPoint",
    }),
  );
  expect(hook.result.current.canSave).toBe(true);
});

test("a segment commit reads its handles from the draft source when Save is pressed", async () => {
  // The handles live on the map and move with every drag. Read at render, the commit would
  // save the line as it stood a drag ago.
  const handles: [number, number][] = [
    [6.86, 45.83],
    [6.88, 45.85],
  ];
  const { dispatched, hook } = mountedOver(await segmentDraftOf(handles), {
    draftSource: { getSegmentDraft: () => handles },
  });

  handles.push([6.9, 45.87]);
  await act(async () => {
    await hook.result.current.save();
  });

  expect(committedInput(dispatched)).toEqual(
    expect.objectContaining({
      line: [
        [6.86, 45.83],
        [6.88, 45.85],
        [6.9, 45.87],
      ],
    }),
  );
});

test("a beforeSave that rejects dispatches nothing, and the save rejects with it", async () => {
  const refused = new Error("the name could not be written");
  const { dispatched, hook } = mountedOver(
    await segmentDraftOf([
      [6.86, 45.83],
      [6.88, 45.85],
    ]),
    {
      beforeSave: () => Promise.reject(refused),
      draftSource: { getSegmentDraft: () => [] },
    },
  );

  await expect(hook.result.current.save()).rejects.toBe(refused);
  expect(dispatched).not.toHaveBeenCalled();
});

test("a waypoint can be saved once it is placed, and its save commits it into the itinerary named", async () => {
  const unplaced = idleStudio();
  beginWaypoint(unplaced.store, null);
  expect(mountedOver(unplaced).hook.result.current.canSave).toBe(false);

  const placed = idleStudio();
  beginWaypoint(placed.store, [6.86, 45.83]);
  const { dispatched, hook } = mountedOver(placed, { itineraryId: "itin-1" });
  expect(hook.result.current.canSave).toBe(true);

  await act(async () => {
    await hook.result.current.save();
  });

  expect(dispatched.mock.calls.map(([, name, input]) => ({ input, name }))).toEqual([
    {
      input: { itineraryId: "itin-1", waypointId: "wp-draft" },
      name: "studio.itinerary.waypoint.editCommit",
    },
  ]);
});

test("a save whose beforeSave spans the adoption of its session commits the saved segment", async () => {
  // A create that lands on a draft changed since leaves its session open as an edit of the
  // segment it saved: under the saved id, with no draft name. A save that awaits its
  // `beforeSave` across that landing was built for the session as it was drawn, and a commit
  // spelled from that render would name the segment again and create a second one.
  const studio = await segmentDraftOf([
    [6.86, 45.83],
    [6.88, 45.85],
  ]);
  const saved = {
    color: "#111111",
    id: "seg-saved",
    itinerary_id: "itin-1",
    name: "Segment 1",
  } as unknown as Parameters<UiStore["adoptCreatedSegment"]>[0];
  const { dispatched, hook } = mountedOver(studio, {
    beforeSave: () => studio.store.getState().adoptCreatedSegment(saved),
    draftSource: {
      getSegmentDraft: () => [
        [6.86, 45.83],
        [6.9, 45.87],
      ],
    },
    itineraryId: "itin-1",
  });

  await act(async () => {
    await hook.result.current.save();
  });

  expect(committedInput(dispatched)).toEqual({
    itineraryId: "itin-1",
    line: [
      [6.86, 45.83],
      [6.9, 45.87],
    ],
    mode: "linestring",
    segmentId: "seg-saved",
  });
});

test("a save whose session closed while its beforeSave was out commits nothing and answers null", async () => {
  // The session a Save was pressed for can be cancelled while `beforeSave` is awaited. Nothing
  // is open to commit by then, which is the answer a save gives with no session: a commit of
  // the render's values would create the segment its reader had just discarded.
  const studio = await segmentDraftOf([
    [6.86, 45.83],
    [6.88, 45.85],
  ]);
  const { dispatched, hook } = mountedOver(studio, {
    beforeSave: () => studio.store.getState().cancelSegmentEdit(),
    draftSource: {
      getSegmentDraft: () => [
        [6.86, 45.83],
        [6.88, 45.85],
      ],
    },
  });

  let answered: unknown;
  await act(async () => {
    answered = await hook.result.current.save();
  });

  expect(answered).toBeNull();
  expect(committedInput(dispatched)).toBeUndefined();
});

/** The commits a save dispatched, by verb, whatever else the bus was asked meanwhile. */
const commitsAsked = (dispatched: Awaited<ReturnType<typeof drafting>>["dispatched"]) =>
  dispatched.mock.calls.flatMap(([, name]) => (name.endsWith(".editCommit") ? [name] : []));

test("a save pressed for a segment commits no waypoint session opened while its beforeSave was out", async () => {
  // The session that was left is not the only one a store can hold by then: its reader may have
  // cancelled the segment and begun a waypoint. Nobody pressed Save on the waypoint.
  const studio = await segmentDraftOf([
    [6.86, 45.83],
    [6.88, 45.85],
  ]);
  const { dispatched, hook } = mountedOver(studio, {
    beforeSave: () => {
      studio.store.getState().cancelSegmentEdit();
      beginWaypoint(studio.store, [6.86, 45.83]);
    },
    draftSource: {
      getSegmentDraft: () => [
        [6.86, 45.83],
        [6.88, 45.85],
      ],
    },
  });

  let answered: unknown;
  await act(async () => {
    answered = await hook.result.current.save();
  });

  expect(commitsAsked(dispatched)).toEqual([]);
  expect(answered).toBeNull();
  // The session opened meanwhile is its reader's still.
  expect(studio.store.getState().waypointEditSession?.waypointId).toBe("wp-draft");
});

test("a save pressed for one segment commits no other segment begun while its beforeSave was out", async () => {
  // The same press, with the session that stands by then of the pressed family: another
  // segment's, begun through the studio's own verb once the first was cancelled.
  const studio = await segmentDraftOf([
    [6.86, 45.83],
    [6.88, 45.85],
  ]);
  const { dispatched, hook } = mountedOver(studio, {
    beforeSave: async () => {
      studio.store.getState().cancelSegmentEdit();
      const begun = await studio.bus.dispatch(
        studio.context,
        "studio.itinerary.segment.editBegin",
        {
          color: "#222222",
          mode: "linestring",
          name: "Segment 2",
          seedVias: [
            [7.0, 46.0],
            [7.1, 46.1],
          ],
          segmentId: "seg-other",
        },
      );
      expect(begun).toEqual(expect.objectContaining({ ok: true }));
    },
    draftSource: {
      getSegmentDraft: () => [
        [7.0, 46.0],
        [7.1, 46.1],
      ],
    },
  });

  let answered: unknown;
  await act(async () => {
    answered = await hook.result.current.save();
  });

  expect(commitsAsked(dispatched)).toEqual([]);
  expect(answered).toBeNull();
  expect(studio.store.getState().segmentEditSession?.segmentId).toBe("seg-other");
});

test("a save pressed for a waypoint commits the waypoint, whatever segment session a store write armed meanwhile", async () => {
  // The tools refuse a second session and the store does not. A save is for the family it was
  // pressed for: a segment armed beside the waypoint while `beforeSave` was out is not its own.
  const studio = idleStudio();
  beginWaypoint(studio.store, [6.86, 45.83]);
  const { dispatched, hook } = mountedOver(studio, {
    beforeSave: () =>
      studio.store.getState().beginSegmentEdit({
        draftColor: "#222222",
        draftName: "Segment 2",
        mode: "linestring",
        seedVias: [
          [7.0, 46.0],
          [7.1, 46.1],
        ],
        segmentId: "seg-other",
      }),
    draftSource: {
      getSegmentDraft: () => [
        [7.0, 46.0],
        [7.1, 46.1],
      ],
    },
    itineraryId: "itin-1",
  });

  await act(async () => {
    await hook.result.current.save();
  });

  expect(commitsAsked(dispatched)).toEqual(["studio.itinerary.waypoint.editCommit"]);
});

test("a save answers its commit's own data, so a commit that left the edit open reads as one", async () => {
  // A commit that lands on a draft changed since answers `closed: false` and keeps its session.
  // The save hands that answer on typed by the verb, so a surface reads the member and tells the
  // reader the edit is still open, where a bare result would have it parse the answer by hand.
  const store = createUiStore();
  beginWaypoint(store, [6.86, 45.83]);
  const keptOpen: ToolResult<{ closed: boolean }> = {
    data: { closed: false },
    ok: true,
    summary: "",
  };
  const answer = vi.fn(async (..._asked: unknown[]) => keptOpen);
  const bus = { dispatch: answer, dispatchUnsafe: answer } as unknown as ToolBusDispatch<
    StudioToolContext,
    never
  >;
  const hook = renderHook(() => useEditActions({ itineraryId: "itin-1" }), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <StudioProvider data={{ bus, context: fakeStudioToolContext({ ui: store }), store }}>
        {children}
      </StudioProvider>
    ),
  });

  const result = await hook.result.current.save();

  // Read with no narrowing but the result's own: the member is the verb's stated output.
  const closed: boolean | null = result?.ok ? result.data.closed : null;
  expect(closed).toBe(false);
});

test("a waypoint saved with no itinerary sends no scope, and the draft's sink answers", async () => {
  // While only a draft is open there is no itinerary to scope the save to, and the draft's sink
  // keys on the waypoint's own id.
  const studio = idleStudio();
  beginWaypoint(studio.store, [6.86, 45.83]);
  const { dispatched, hook } = mountedOver(studio);

  let answered: unknown;
  await act(async () => {
    answered = await hook.result.current.save();
  });

  expect(dispatched.mock.calls.map(([, name, input]) => ({ input, name }))).toEqual([
    {
      input: { itineraryId: null, waypointId: "wp-draft" },
      name: "studio.itinerary.waypoint.editCommit",
    },
  ]);
  expect(answered).not.toMatchObject({ code: "invalid-input" });
});

test("a waypoint saved with no itinerary named commits to the itinerary open in the editor", async () => {
  // A host that mounts the save with no `itineraryId` leaves the scope to the commit, which
  // reads the itinerary open in the editor. An empty scope would name another itinerary.
  const studio = idleStudio();
  studio.store.getState().setActiveItinerary(makeItineraryFixture());
  beginWaypoint(studio.store, [6.86, 45.83]);
  const { dispatched, hook } = mountedOver(studio);

  let answered: unknown;
  await act(async () => {
    answered = await hook.result.current.save();
  });

  expect(dispatched.mock.calls[0]?.[2]).toEqual({ itineraryId: null, waypointId: "wp-draft" });
  expect(answered).not.toMatchObject({ code: "not-found" });
});
