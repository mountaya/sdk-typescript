// @vitest-environment happy-dom

import { act, cleanup, renderHook } from "@testing-library/react";
import type { Polygon } from "geojson";
import type { ReactNode } from "react";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";

import { zoneLevelColors } from "@mountaya/elements";
import type { MapClient, ZoneDraft } from "@mountaya/elements/editor";
import { createMapClientSpy } from "@mountaya/elements/testing";
import {
  createUiStore,
  selectZoneEditDirty,
  type ToolBusContext,
  type ToolBusDispatch,
  type UiStoreApi,
} from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";
import type { PeerDraftSink } from "./useStudioMapEditSeams.js";
import { useStudioZoneEditing } from "./useStudioZoneEditing.js";

/**
 * What a zone edit does with the drafts its map reports, seen through the hook a studio mounts.
 *
 * The zone twin of `useStudioSegmentEditing.test.tsx`: the live frames of a drag move the store's
 * draft and record nothing, and the settled draft closing it records one undo step. Recording
 * every frame would make a drag one step per frame, so an undo would walk a reshape back one
 * pointer event at a time. A person's change while the co-pilot drives is dropped, a programmatic
 * echo is forwarded and never recorded, and every draft that is not dropped reaches the zone's
 * collaborators.
 */

/** The frames a simulated drag is made of: one per animation frame at 60 Hz, for about a second. */
const DRAG_FRAMES = 60;

/** The zone every case edits. */
const ZONE_ID = "zone-1";

// Arming dispatches nothing the assertions read; the bus answers ok so a stray dispatch cannot
// throw somewhere unrelated.
const bus: ToolBusDispatch<ToolBusContext> = {
  dispatch: async () => ({ ok: true, summary: "" }),
  dispatchUnsafe: async () => ({ ok: true, summary: "" }),
};

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

/** boxOf is a closed square ring whose side grows with the step, one frame of a drag. */
const boxOf = (step: number): Polygon => ({
  coordinates: [
    [
      [6, 45],
      [6.1 + step / 1000, 45],
      [6.1 + step / 1000, 45.1],
      [6, 45.1],
      [6, 45],
    ],
  ],
  type: "Polygon",
});

/** frameOf is one draft of the drag at the given step. */
const frameOf = (step: number, phase: ZoneDraft["phase"], programmatic = false): ZoneDraft => ({
  geometry: boxOf(step),
  mode: "polygon",
  phase,
  programmatic,
});

/** Harness is one mounted edit and the handles a case drives it through. */
interface Harness {
  readonly client: MapClient;
  /** Delivers a draft to the listener the hook subscribed last. */
  readonly emit: (draft: ZoneDraft) => void;
  /** Whether the hook subscribed to the map's zone drafts at all. */
  readonly listening: () => boolean;
  /** How many times the component holding the hook has rendered. */
  readonly renders: () => number;
  readonly store: UiStoreApi;
}

/**
 * arrange opens a polygon create on a fresh store (or none, when `open` is false), renders the hook
 * over a map double, and returns the store with the function that delivers a draft to the listener
 * the hook subscribed.
 */
const arrange = (collab: PeerDraftSink | null = null, open = true): Harness => {
  const store = createUiStore();
  if (open) {
    store.getState().beginZoneEdit({
      intent: "create",
      level: "warning",
      mode: "polygon",
      zoneId: ZONE_ID,
    });
  }

  let listener: ((draft: ZoneDraft) => void) | null = null;
  const client: MapClient = createMapClientSpy(vi.fn, {
    onZoneDraftChange: (subscriber) => {
      listener = subscriber;

      return () => {
        listener = null;
      };
    },
  });

  // The tooltip mounts inside the studio's root, so the root has to exist.
  const root = document.createElement("div");
  root.setAttribute("data-studio-root", "");
  document.body.append(root);

  const context = { capabilities: new Set<string>(), map: client, ui: store };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <StudioProvider data={{ bus, context, store }}>{children}</StudioProvider>
  );
  let renders = 0;
  renderHook(
    () => {
      renders += 1;
      useStudioZoneEditing(client, collab);
    },
    { wrapper },
  );

  return {
    client,
    emit: (draft) => listener?.(draft),
    listening: () => listener !== null,
    renders: () => renders,
    store,
  };
};

test("a sixty-frame zone drag records one history entry", () => {
  const { emit, store } = arrange();
  // The create's first settled shape records no step, so the drag starts from it.
  emit(frameOf(0, "settled"));

  for (let step = 1; step <= DRAG_FRAMES; step += 1) {
    emit(frameOf(step, "live"));
  }
  emit(frameOf(DRAG_FRAMES, "settled"));

  // One step, holding the shape the drag started from.
  const session = store.getState().zoneEditSession;
  expect(session?.past).toHaveLength(1);
  expect(session?.past[0]?.geometry).toEqual(boxOf(0));
  expect(session?.draft).toEqual(boxOf(DRAG_FRAMES));
});

test("a zone drag renders the component holding the hook no more than its arming did", () => {
  // The studio's host holds this hook, so a render per frame would render the whole host once per
  // pointer move for the length of the drag.
  const { emit, renders } = arrange();
  act(() => emit(frameOf(0, "settled")));
  const armed = renders();

  for (let step = 1; step <= DRAG_FRAMES; step += 1) {
    act(() => emit(frameOf(step, "live")));
  }
  act(() => emit(frameOf(DRAG_FRAMES, "settled")));

  expect(renders()).toBe(armed);
});

test("a live zone frame moves the draft and records nothing", () => {
  const { emit, store } = arrange();

  emit(frameOf(1, "live"));

  const session = store.getState().zoneEditSession;
  expect(session?.draft).toEqual(boxOf(1));
  expect(session?.past).toEqual([]);
});

test("every frame of a drag reaches a collaborator, live ones included", () => {
  // A peer previews the reshape as it happens, so the live frames are forwarded as they arrive;
  // the collaboration session paces them at its own cadence.
  const sendDraft = vi.fn();
  const { emit } = arrange({ sendDraft });

  emit(frameOf(1, "live"));
  emit(frameOf(2, "live"));
  emit(frameOf(2, "settled"));

  expect(sendDraft).toHaveBeenCalledTimes(3);
  expect(sendDraft).toHaveBeenLastCalledWith({ id: ZONE_ID, kind: "zone" }, boxOf(2));
});

test("a programmatic zone draft records nothing in either phase", () => {
  const { emit, store } = arrange();

  // The echo of an undo or a redo restore: the store already holds the shape it restored.
  emit(frameOf(1, "settled", true));
  emit(frameOf(2, "live", true));

  const session = store.getState().zoneEditSession;
  expect(session?.draft).toBeNull();
  expect(session?.past).toEqual([]);
});

test("a person's reshape while the co-pilot drives records nothing and reaches no collaborator", () => {
  const sendDraft = vi.fn();
  const { emit, store } = arrange({ sendDraft });
  store.getState().setAgentDriving(true);

  emit(frameOf(1, "settled"));

  expect(store.getState().zoneEditSession?.draft).toBeNull();
  expect(store.getState().zoneEditSession?.past).toEqual([]);
  expect(sendDraft).not.toHaveBeenCalled();
});

test("the co-pilot's own zone draft while it drives reaches a collaborator and records nothing", () => {
  const sendDraft = vi.fn();
  const { emit, store } = arrange({ sendDraft });
  store.getState().setAgentDriving(true);

  emit(frameOf(1, "settled", true));

  expect(store.getState().zoneEditSession?.past).toEqual([]);
  expect(sendDraft).toHaveBeenCalledWith({ id: ZONE_ID, kind: "zone" }, boxOf(1));
});

test("a zone draft with no collaboration session reaches nobody and still records", () => {
  const { emit, store } = arrange(null);

  expect(() => emit(frameOf(1, "settled"))).not.toThrow();
  expect(() => emit(frameOf(2, "settled"))).not.toThrow();
  expect(store.getState().zoneEditSession?.past).toHaveLength(1);
  expect(store.getState().zoneEditSession?.draft).toEqual(boxOf(2));
});

test("the open session arms the map's zone editor once, in its level's colour", () => {
  const { client, emit } = arrange();

  emit(frameOf(1, "settled"));

  expect(client.beginZoneEdit).toHaveBeenCalledOnce();
  expect(client.beginZoneEdit).toHaveBeenCalledWith({
    color: zoneLevelColors.warning,
    featureId: ZONE_ID,
    mode: "polygon",
    onOutlineRefusedChange: expect.any(Function),
    seedGeometry: undefined,
  });
  expect(client.endZoneEdit).not.toHaveBeenCalled();
});

test("a step that states another mode arms the editor again under it, from the session's draft", () => {
  const { client, emit, store } = arrange();
  // The reader's own shape, then a reshape of it: the step a proposal lands over.
  emit(frameOf(0, "settled"));
  emit(frameOf(1, "settled"));
  const proposed = boxOf(500);

  // What `studio.zone.editPropose` writes over a draft its reader reshaped.
  act(() => {
    store.getState().pushZoneDraft(proposed, { mode: "circle", source: null });
  });

  expect(client.beginZoneEdit).toHaveBeenCalledTimes(2);
  expect(client.beginZoneEdit).toHaveBeenLastCalledWith({
    color: zoneLevelColors.warning,
    featureId: ZONE_ID,
    mode: "circle",
    onOutlineRefusedChange: expect.any(Function),
    seedGeometry: proposed,
  });
});

test("an undo of a step that moved the mode arms the editor again under the reader's own", () => {
  const { client, emit, store } = arrange();
  emit(frameOf(0, "settled"));
  emit(frameOf(1, "settled"));
  act(() => {
    store.getState().pushZoneDraft(boxOf(500), { mode: "circle", source: null });
  });

  act(() => {
    store.getState().undoZoneDraft();
  });

  // The reader's shape comes back in the mode they drew it in, so a save states that mode.
  expect(client.beginZoneEdit).toHaveBeenCalledTimes(3);
  expect(client.beginZoneEdit).toHaveBeenLastCalledWith({
    color: zoneLevelColors.warning,
    featureId: ZONE_ID,
    mode: "polygon",
    onOutlineRefusedChange: expect.any(Function),
    seedGeometry: boxOf(1),
  });
});

test("a step under the session's own mode leaves the editor armed as it is", () => {
  const { client, emit, store } = arrange();
  emit(frameOf(0, "settled"));
  emit(frameOf(1, "settled"));

  act(() => {
    store.getState().pushZoneDraft(boxOf(500), { mode: "polygon", source: null });
  });

  // The handler writes the shape onto the armed engine itself. Arming again would drop the
  // engine's selection and its handles for a shape it already holds.
  expect(client.beginZoneEdit).toHaveBeenCalledOnce();
});

test("with no zone edit open the hook arms nothing and listens to nothing", () => {
  const { client, listening } = arrange(null, false);

  expect(client.beginZoneEdit).not.toHaveBeenCalled();
  expect(client.lockCursor).not.toHaveBeenCalled();
  expect(listening()).toBe(false);
});

/** tooltipHint reads the second line of the tooltip that follows the pointer. */
const tooltipHint = (): string | null | undefined =>
  document.querySelector("[data-edit-tooltip-hint]")?.textContent;

test("a refused outline reads beside the pointer until the next gesture is admitted", () => {
  const { client } = arrange();
  const [options] = vi.mocked(client.beginZoneEdit).mock.calls[0] ?? [];
  expect(tooltipHint()).toBe("Press Enter to finish, Esc to cancel");

  act(() => {
    options?.onOutlineRefusedChange?.(true);
  });
  expect(tooltipHint()).toBe("The outline can't cross itself");

  act(() => {
    options?.onOutlineRefusedChange?.(false);
  });
  expect(tooltipHint()).toBe("Press Enter to finish, Esc to cancel");
});

describe("a person's gesture while the co-pilot drives", () => {
  // The gesture is not taken: the store records nothing of it. So the map is handed back the
  // store's draft as its gesture ends, and the shape on screen is the shape the edit holds, the
  // one a save stores and a leave asks about.

  /** reshaping opens a reshape of a saved zone and answers the harness it runs in. */
  const reshaping = (): Harness => {
    const harness = arrange(null, false);
    act(() => {
      harness.store.getState().beginZoneEdit({
        intent: "edit",
        level: "warning",
        mode: "polygon",
        seedGeometry: boxOf(0),
        zoneId: ZONE_ID,
      });
    });

    return harness;
  };

  test("a settled gesture is dropped, and the map is handed back the store's draft", () => {
    const { client, emit, store } = reshaping();
    store.getState().setAgentDriving(true);

    emit(frameOf(5, "settled"));

    expect(client.applyZoneDraft).toHaveBeenCalledOnce();
    expect(client.applyZoneDraft).toHaveBeenCalledWith(boxOf(0));
    const session = store.getState().zoneEditSession;
    expect(session?.draft).toEqual(boxOf(0));
    expect(session?.past).toEqual([]);
    expect(selectZoneEditDirty(store.getState())).toBe(false);
  });

  test("the echo of that write is recorded by nothing and hands nothing back", () => {
    const { client, emit, store } = reshaping();
    store.getState().setAgentDriving(true);
    emit(frameOf(5, "settled"));

    // The map reports the write it was handed, as a programmatic draft.
    emit({ geometry: boxOf(0), mode: "polygon", phase: "settled", programmatic: true });

    expect(client.applyZoneDraft).toHaveBeenCalledOnce();
    expect(store.getState().zoneEditSession?.past).toEqual([]);
  });

  test("a drag in progress is left to the pointer, and handed back once it ends", () => {
    const { client, emit, store } = reshaping();
    store.getState().setAgentDriving(true);

    for (let step = 1; step <= DRAG_FRAMES; step += 1) {
      emit(frameOf(step, "live"));
    }
    expect(client.applyZoneDraft).not.toHaveBeenCalled();

    emit(frameOf(DRAG_FRAMES, "settled"));
    expect(client.applyZoneDraft).toHaveBeenCalledOnce();
    expect(client.applyZoneDraft).toHaveBeenCalledWith(boxOf(0));
  });

  test("the co-pilot's own writes are never handed back", () => {
    const { client, emit, store } = reshaping();
    store.getState().setAgentDriving(true);
    // A proposal writes the store and the map itself: the map reports it as programmatic.
    act(() => {
      store.getState().pushZoneDraft(boxOf(3));
    });

    emit(frameOf(3, "settled", true));
    expect(client.applyZoneDraft).not.toHaveBeenCalled();

    // A person's gesture after it is handed back the co-pilot's shape, which the store holds.
    emit(frameOf(7, "settled"));
    expect(client.applyZoneDraft).toHaveBeenCalledWith(boxOf(3));
  });
});
