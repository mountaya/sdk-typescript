import { MantineProvider } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import type { ToolBusContext, ToolBusDispatch, ToolCapability, UiStoreApi } from "@mountaya/studio";
import { createUiStore } from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";
import { EditActions, type EditActionsProps } from "./EditActions.js";

afterEach(cleanup);

/**
 * One Save, two families, and the three places they differ.
 *
 * The tool it dispatches, where the draft comes from, and when it may be pressed at all. Each
 * is a place two implementations would drift, and none of them is visible from the button,
 * which reads the same either way, on purpose.
 */

const ctx: ToolBusContext = { capabilities: new Set<ToolCapability>(["editor"]) };

const segmentSession = (over: Record<string, unknown> = {}) => ({
  draft: null,
  draftColor: null,
  draftName: null,
  liveSegment: null,
  mode: "directions" as const,
  seedVias: [
    [6, 45],
    [7, 46],
  ],
  segmentId: "seg-1",
  ...over,
});

const waypointSession = (lngLat: [number, number] | null) => ({
  draft: { icon: null, lngLat, name: "" },
  intent: "create" as const,
  mode: "point" as const,
  waypointId: "wp-1",
});

const mount = (props: Partial<EditActionsProps> = {}, store: UiStoreApi = createUiStore()) => {
  const dispatchUnsafe = vi.fn(
    async (..._args: unknown[]) => ({ data: undefined, ok: true }) as const,
  );
  const bus = {
    dispatch: dispatchUnsafe,
    dispatchUnsafe,
  } as unknown as ToolBusDispatch<ToolBusContext>;

  const wrapper = ({ children }: { children: ReactNode }) => (
    <MantineProvider env="test">
      <StudioProvider data={{ bus: bus, context: ctx, store: store }}>{children}</StudioProvider>
    </MantineProvider>
  );

  render(<EditActions itineraryId="itin-1" {...props} />, { wrapper });

  return { dispatchUnsafe, store };
};

const save = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole("button"));
  });
};

test("renders nothing when no session is open", () => {
  // A surface that framed this in a sticky bar would otherwise draw a divider with nothing
  // above it; `useEditActions().family` is what lets it skip the frame too.
  mount();

  expect(screen.queryByRole("button")).toBeNull();
});

test("a segment save commits the handles read off the drawing surface, not off the store", () => {
  // The draft changes on every pointer move, so it lives on the canvas: a store write per frame
  // is a re-render per frame. The Save reads it once, at the press.
  const store = createUiStore();
  store.setState({ segmentEditSession: segmentSession() } as never);
  const draftSource = {
    getSegmentDraft: () => [
      [6, 45],
      [6.5, 45.5],
      [7, 46],
    ],
  };

  const { dispatchUnsafe } = mount({ draftSource }, store);

  return save().then(() => {
    expect(dispatchUnsafe.mock.calls[0]?.[1]).toBe("studio.itinerary.segment.editCommit");
    expect(dispatchUnsafe.mock.calls[0]?.[2]).toMatchObject({
      itineraryId: "itin-1",
      mode: "directions",
      segmentId: "seg-1",
      vias: [
        [6, 45],
        [6.5, 45.5],
        [7, 46],
      ],
    });
  });
});

test("a from-scratch segment commits as a create, with no client id", async () => {
  // The draft name is what says "this segment does not exist yet". Sending the client id would
  // make the sink PUT against something the server has never seen.
  const store = createUiStore();
  store.setState({
    segmentEditSession: segmentSession({ draftColor: "#e8590c", draftName: "Segment #3" }),
  } as never);

  const { dispatchUnsafe } = mount({ draftSource: { getSegmentDraft: () => [[6, 45]] } }, store);
  await save();

  const input = dispatchUnsafe.mock.calls[0]?.[2] as Record<string, unknown>;
  expect(input).toMatchObject({ color: "#e8590c", name: "Segment #3" });
  expect(input.segmentId).toBeUndefined();
});

test("a waypoint save commits the session the store holds", async () => {
  // The waypoint family has no canvas draft (the bus reads it from the store), so the Save
  // carries only the ids.
  const store = createUiStore();
  store.setState({ waypointEditSession: waypointSession([6, 45]) } as never);

  const { dispatchUnsafe } = mount({}, store);
  await save();

  expect(dispatchUnsafe.mock.calls[0]?.[1]).toBe("studio.itinerary.waypoint.editCommit");
  expect(dispatchUnsafe.mock.calls[0]?.[2]).toMatchObject({
    itineraryId: "itin-1",
    waypointId: "wp-1",
  });
});

test("a waypoint with nowhere to be cannot be saved", () => {
  const store = createUiStore();
  store.setState({ waypointEditSession: waypointSession(null) } as never);
  mount({}, store);

  expect(screen.getByRole("button").hasAttribute("disabled")).toBe(true);
});

test("a segment below the handle floor cannot be saved", () => {
  // The same floor the bus enforces on commit, so the render-time disable and the commit-side
  // guard agree rather than one of them being decorative.
  const store = createUiStore();
  store.setState({ segmentEditSession: segmentSession({ seedVias: [[6, 45]] }) } as never);
  mount({ draftSource: { getSegmentDraft: () => [[6, 45]] } }, store);

  expect(screen.getByRole("button").hasAttribute("disabled")).toBe(true);
});

test("the before-hook lands on the draft before the commit reads it", async () => {
  // The seam a surface writes an auto-generated name through. Ordering is the whole contract:
  // a name set after the commit is a name the saved entity does not carry.
  const store = createUiStore();
  store.setState({ waypointEditSession: waypointSession([6, 45]) } as never);

  const order: string[] = [];
  const beforeSave = vi.fn(async () => {
    order.push("before");
  });

  const { dispatchUnsafe } = mount({ beforeSave }, store);
  dispatchUnsafe.mockImplementation(async () => {
    order.push("commit");

    return { data: undefined, ok: true } as const;
  });

  await save();

  expect(order).toEqual(["before", "commit"]);
});

test("a run holding the workspace locks the Save, unless it handed this edit back", async () => {
  // editPropose opens a live edit and leaves it armed on purpose, for the user to adjust and
  // save while the run keeps going: the one place the run lock would otherwise strand someone
  // with a draft they can neither commit nor discard.
  const store = createUiStore();
  store.setState({ agentDriving: true, segmentEditSession: segmentSession() } as never);
  mount({ draftSource: { getSegmentDraft: () => [[6, 45]] } }, store);

  expect(screen.getByRole("button").hasAttribute("disabled")).toBe(true);

  cleanup();
  mount({ draftSource: { getSegmentDraft: () => [[6, 45]] }, handedBack: true }, store);

  expect(screen.getByRole("button").hasAttribute("disabled")).toBe(false);
});

test("the run's sentence reaches a reader who never hovers, in the Save's name", () => {
  const store = createUiStore();
  store.setState({ agentDriving: true, segmentEditSession: segmentSession() } as never);
  mount(
    {
      agentLockHint: "The co-pilot is working.",
      draftSource: { getSegmentDraft: () => [[6, 45]] },
    },
    store,
  );

  expect(
    screen.getByRole("button", { name: "Save segment (The co-pilot is working.)" }),
  ).toBeTruthy();
});

test("a refused commit reaches the host, and leaves the session open", async () => {
  const refusal = { code: "conflict" as const, error: "revision conflict", ok: false as const };
  const dispatchUnsafe = vi.fn(async (..._args: unknown[]) => refusal);
  const bus = {
    dispatch: dispatchUnsafe,
    dispatchUnsafe,
  } as unknown as ToolBusDispatch<ToolBusContext>;
  const store = createUiStore();
  store.setState({ waypointEditSession: waypointSession([6, 45]) } as never);
  const onRefused = vi.fn();

  render(
    <MantineProvider env="test">
      <StudioProvider data={{ bus: bus, context: ctx, store: store }}>
        <EditActions itineraryId="itin-1" onRefused={onRefused} />
      </StudioProvider>
    </MantineProvider>,
  );

  await save();

  expect(onRefused).toHaveBeenCalledWith(refusal);
  // The footer looks exactly as it did before the press, which is why reporting is what tells
  // the difference between saved and refused.
  expect(screen.getByRole("button")).toBeTruthy();
});

test("Save holds the press while its commit is in flight, so two presses commit once", async () => {
  // A from-scratch segment is created by its commit, so a second commit before the first
  // lands would create it twice. The dispatch is held open here, as a slow write holds it.
  let settle: (result: { data: undefined; ok: true }) => void = () => {};
  const held = new Promise<{ data: undefined; ok: true }>((resolve) => {
    settle = resolve;
  });
  const dispatchUnsafe = vi.fn((..._args: unknown[]) => held);
  const bus = {
    dispatch: dispatchUnsafe,
    dispatchUnsafe,
  } as unknown as ToolBusDispatch<ToolBusContext>;
  const store = createUiStore();
  store.setState({
    segmentEditSession: segmentSession({ draftColor: "#e8590c", draftName: "Segment #3" }),
  } as never);

  render(
    <MantineProvider env="test">
      <StudioProvider data={{ bus: bus, context: ctx, store: store }}>
        <EditActions
          draftSource={{
            getSegmentDraft: () => [
              [6, 45],
              [7, 46],
            ],
          }}
          itineraryId="itin-1"
        />
      </StudioProvider>
    </MantineProvider>,
  );

  await save();
  await save();

  expect(dispatchUnsafe).toHaveBeenCalledTimes(1);
  // The button shows the commit in flight and takes no press until it settles.
  expect(screen.getByRole("button").hasAttribute("disabled")).toBe(true);
  expect(screen.getByRole("button").hasAttribute("data-loading")).toBe(true);

  await act(async () => {
    settle({ data: undefined, ok: true });
    await held;
  });

  // The session stands in this harness, so the button is pressable again once the commit lands.
  expect(screen.getByRole("button").hasAttribute("disabled")).toBe(false);
  await save();
  expect(dispatchUnsafe).toHaveBeenCalledTimes(2);
});

test("two presses in one turn commit once, before the button has drawn the first", async () => {
  let settle: (result: { data: undefined; ok: true }) => void = () => {};
  const held = new Promise<{ data: undefined; ok: true }>((resolve) => {
    settle = resolve;
  });
  const dispatchUnsafe = vi.fn((..._args: unknown[]) => held);
  const bus = {
    dispatch: dispatchUnsafe,
    dispatchUnsafe,
  } as unknown as ToolBusDispatch<ToolBusContext>;
  const store = createUiStore();
  store.setState({ waypointEditSession: waypointSession([6, 45]) } as never);

  render(
    <MantineProvider env="test">
      <StudioProvider data={{ bus: bus, context: ctx, store: store }}>
        <EditActions itineraryId="itin-1" />
      </StudioProvider>
    </MantineProvider>,
  );

  // Both presses land inside one batch, so no render stands between them.
  await act(async () => {
    const button = screen.getByRole("button");
    fireEvent.click(button);
    fireEvent.click(button);
  });

  expect(dispatchUnsafe).toHaveBeenCalledTimes(1);

  await act(async () => {
    settle({ data: undefined, ok: true });
    await held;
  });
});

/**
 * unhandledDuring runs `press` and answers every rejection nothing held, read off the process
 * once the turn after the press has ended.
 */
const unhandledDuring = async (press: () => Promise<void>): Promise<unknown[]> => {
  const unhandled: unknown[] = [];
  const record = (reason: unknown): void => {
    unhandled.push(reason);
  };
  process.on("unhandledRejection", record);
  try {
    await press();
    // Node reports a rejection nothing held once the microtasks of its turn have drained.
    await new Promise((resolve) => setTimeout(resolve, 0));
  } finally {
    process.off("unhandledRejection", record);
  }

  return unhandled;
};

test("a before-hook that throws is held, reported as a refusal, and leaves Save live", async () => {
  // The press is not awaited by the button, so a hook of the host's that throws would leave a
  // rejection nothing holds and a save that failed in silence.
  const store = createUiStore();
  store.setState({ waypointEditSession: waypointSession([6, 45]) } as never);
  const onRefused = vi.fn();
  const beforeSave = vi.fn(async () => {
    throw new Error("no name could be written");
  });
  const { dispatchUnsafe } = mount({ beforeSave, onRefused }, store);

  const unhandled = await unhandledDuring(save);

  expect(unhandled).toEqual([]);
  expect(dispatchUnsafe).not.toHaveBeenCalled();
  expect(onRefused).toHaveBeenCalledExactlyOnceWith({
    code: "internal",
    error: "save edit: no name could be written",
    ok: false,
  });

  // The latch is released: the next press runs the hook again.
  await save();
  expect(beforeSave).toHaveBeenCalledTimes(2);
});

test("a draft source that throws is held and reported as a refusal", async () => {
  const store = createUiStore();
  store.setState({ segmentEditSession: segmentSession() } as never);
  const onRefused = vi.fn();
  const { dispatchUnsafe } = mount(
    {
      draftSource: {
        getSegmentDraft: () => {
          throw "the drawing surface is gone";
        },
      },
      onRefused,
    },
    store,
  );

  const unhandled = await unhandledDuring(save);

  expect(unhandled).toEqual([]);
  expect(dispatchUnsafe).not.toHaveBeenCalled();
  expect(onRefused).toHaveBeenCalledExactlyOnceWith({
    code: "internal",
    error: "save edit: the drawing surface is gone",
    ok: false,
  });
});

/**
 * uncaughtDuring runs `press` and answers every error the runtime was handed as uncaught, read
 * off the process once the turn after the press has ended.
 */
const uncaughtDuring = async (press: () => Promise<void>): Promise<unknown[]> => {
  const uncaught: unknown[] = [];
  const record = (thrown: unknown): void => {
    uncaught.push(thrown);
  };
  process.on("uncaughtException", record);
  try {
    await press();
    await new Promise((resolve) => setTimeout(resolve, 0));
  } finally {
    process.off("uncaughtException", record);
  }

  return uncaught;
};

test("a refusal handler that throws hears the refusal once, and is not told the save threw", async () => {
  // The bus answered and the host's reporter failed. A second report, as a save that threw, would
  // say the opposite of what happened.
  const refusal = {
    code: "collab-locked" as const,
    error: "commit: held by a peer",
    ok: false as const,
  };
  const dispatchUnsafe = vi.fn(async (..._args: unknown[]) => refusal);
  const bus = {
    dispatch: dispatchUnsafe,
    dispatchUnsafe,
  } as unknown as ToolBusDispatch<ToolBusContext>;
  const store = createUiStore();
  store.setState({ waypointEditSession: waypointSession([6, 45]) } as never);
  const fault = new Error("the host's reporter failed");
  const heard: unknown[] = [];
  const onRefused = (result: unknown): void => {
    heard.push(result);
    throw fault;
  };

  render(
    <MantineProvider env="test">
      <StudioProvider data={{ bus: bus, context: ctx, store: store }}>
        <EditActions itineraryId="itin-1" onRefused={onRefused} />
      </StudioProvider>
    </MantineProvider>,
  );

  let uncaught: unknown[] = [];
  const unhandled = await unhandledDuring(async () => {
    uncaught = await uncaughtDuring(save);
  });

  expect(heard).toEqual([refusal]);
  // The press holds the reporter's fault and hands it to the runtime once, as an uncaught error:
  // the button awaits no press, so a rejection of it would be one nothing holds.
  expect(unhandled).toEqual([]);
  expect(uncaught).toEqual([fault]);

  // The latch is released: the next press commits again.
  heard.length = 0;
  await uncaughtDuring(save);
  expect(dispatchUnsafe).toHaveBeenCalledTimes(2);
  expect(heard).toEqual([refusal]);
});
