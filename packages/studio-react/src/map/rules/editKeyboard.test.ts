// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";

import { createMapClientSpy } from "@mountaya/elements/testing";
import {
  createStaticViewer,
  createUiStore,
  type EditFamily,
  type StudioToolContext,
  type StudioToolInputs,
  type ToolBus,
  type ToolResult,
  type Zone,
} from "@mountaya/studio";
import { inertStudioSaveFile } from "@mountaya/studio/seams";

import { buildEditKeydownHandler, editCommitKept, shouldIgnoreEditingKey } from "./editKeyboard.js";

/**
 * BusStub is the structural slice the keydown handler reaches for, with the
 * dispatch typed as a spy so a test asserts the dispatched name + payload. The
 * handler builds its tool name from the family prefix at key time, so it routes
 * through `dispatchUnsafe`, and the stub mirrors exactly that.
 */
type BusStub = Pick<ToolBus<StudioToolContext, StudioToolInputs>, "dispatchUnsafe">;

/**
 * makeBus returns a structural bus stub whose dispatchUnsafe is a vitest spy. The full bus
 * carries many other methods the keydown handler does not touch; the structural
 * Pick<ToolBus<StudioToolContext, StudioToolInputs>, "dispatchUnsafe"> the handler accepts
 * means the test wires only what it asserts on.
 */
const makeBus = (): BusStub => {
  const dispatchUnsafe: BusStub["dispatchUnsafe"] = vi.fn(async (): Promise<ToolResult> => ({
    ok: true,
    summary: "ok",
  }));

  return { dispatchUnsafe };
};

/**
 * makeCtx wires a render-free StudioToolContext with the editor capability so the
 * handler can dispatch through any tool: the test asserts the dispatched
 * name, not the bus response (the bus is a spy here).
 */
const makeCtx = (): StudioToolContext => ({
  capabilities: new Set(["authenticated", "editor"]),
  map: createMapClientSpy(vi.fn),
  saveFile: inertStudioSaveFile,
  ui: createUiStore(),
  viewer: createStaticViewer(),
});

/**
 * entityIdFor is the fixture entity id each family's armed session uses, so a test can
 * name the same entity the session opened on when raising a lock or a hand-off.
 */
const entityIdFor = (family: EditFamily): string =>
  family === "segment" ? "seg-handoff" : "wp-handoff";

/**
 * armSession opens an edit session for one family on {@link entityIdFor}'s entity: an
 * armed engine and nothing more, which is the state the agent's own in-flight edit leaves
 * behind.
 */
const armSession = (ctx: StudioToolContext, family: EditFamily): void => {
  const id = entityIdFor(family);

  if (family === "segment") {
    ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: id });

    return;
  }

  ctx.ui.getState().beginWaypointEdit({
    initialColor: "#fa5252",
    initialIcon: "flag",
    initialLngLat: [6, 45],
    initialName: "Col",
    intent: "update",
    mode: "point",
    waypointId: id,
  });
};

/**
 * armHandoffSession arms the session AND names its entity as the one the run handed back:
 * the state an editPropose leaves behind. The carve-out needs both, so this wires the pair
 * a test would otherwise repeat per family.
 */
const armHandoffSession = (ctx: StudioToolContext, family: EditFamily): void => {
  armSession(ctx, family);
  ctx.ui.getState().setAgentHandoff({ id: entityIdFor(family), kind: family });
};

/** The saved zone a panel is bound to: a hand-drawn polygon. */
const boundZone = (): Zone => ({
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: null,
  end_at: null,
  etag: '"d1"',
  geojson: {
    geometry: {
      coordinates: [
        [
          [6, 45],
          [6.1, 45],
          [6.1, 45.1],
          [6, 45],
        ],
      ],
      type: "Polygon",
    },
    properties: {},
    type: "Feature",
  },
  has_unpublished_changes: false,
  id: "zone-1",
  is_private: false,
  level: "danger",
  mode: "polygon",
  name: "Test zone",
  organization_id: "org-1",
  published_at: null,
  revision: 1,
  source: null,
  start_at: null,
  status: "draft",
  updated_at: new Date("2024-01-01T00:00:00Z"),
});

/**
 * fireKey builds a KeyboardEvent the same way a real keydown would arrive
 * at a window listener: with bubbles + cancelable so a preventDefault is
 * observable, and the meta/ctrl/shift modifiers the keymap reads. Each
 * field defaults to `false` so a test only declares the modifiers it cares
 * about.
 */
const fireKey = (
  key: string,
  modifiers: { code?: string; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean } = {},
): KeyboardEvent =>
  new KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    code: modifiers.code ?? "",
    ctrlKey: modifiers.ctrlKey ?? false,
    key,
    metaKey: modifiers.metaKey ?? false,
    shiftKey: modifiers.shiftKey ?? false,
  });

/**
 * focusEditable mounts and focuses an editable target so a test exercising
 * the text-input guard sees the activeElement the runtime check reads. It
 * returns the element so the test can blur it on teardown (the next test's
 * activeElement starts at the body).
 */
const focusEditable = (kind: "input" | "textarea" | "contenteditable"): HTMLElement => {
  if (kind === "input") {
    const input = document.createElement("input");
    document.body.append(input);
    input.focus();

    return input;
  }

  if (kind === "textarea") {
    const textarea = document.createElement("textarea");
    document.body.append(textarea);
    textarea.focus();

    return textarea;
  }

  const div = document.createElement("div");
  div.contentEditable = "true";
  div.tabIndex = 0;
  document.body.append(div);
  div.focus();

  return div;
};

afterEach(() => {
  document.body.innerHTML = "";
});

describe("shouldIgnoreEditingKey", () => {
  test("returns false when no editable target is focused: the canvas / body keystrokes always reach the editing seam", () => {
    const event = fireKey("z", { metaKey: true });
    expect(shouldIgnoreEditingKey(event)).toBe(false);
  });

  test.each([
    ["input", "z", { metaKey: true }],
    ["input", "y", { metaKey: true }],
    ["input", "z", { metaKey: true, shiftKey: true }],
    ["input", "s", { metaKey: true }],
    ["input", "Enter", {}],
    ["textarea", "z", { metaKey: true }],
    ["textarea", "Enter", {}],
    ["contenteditable", "z", { metaKey: true }],
    ["contenteditable", "Enter", {}],
  ] as const)(
    "returns true while typing in a %s for the shortcut %s+%j: the native input keeps its undo / submit semantics",
    (kind, key, modifiers) => {
      focusEditable(kind);
      const event = fireKey(key, modifiers);
      expect(shouldIgnoreEditingKey(event)).toBe(true);
    },
  );

  test.each(["input", "textarea", "contenteditable"] as const)(
    "lets Escape through while typing in a %s so the abort verb stays reachable from anywhere",
    (kind) => {
      focusEditable(kind);
      const event = fireKey("Escape");
      expect(shouldIgnoreEditingKey(event)).toBe(false);
    },
  );

  test("does not swallow arrow keys or letters that the keymap doesn't bind, even on an editable target", () => {
    focusEditable("input");
    expect(shouldIgnoreEditingKey(fireKey("ArrowLeft"))).toBe(false);
    expect(shouldIgnoreEditingKey(fireKey("a"))).toBe(false);
  });
});

describe.each<EditFamily>(["segment", "waypoint"])(
  "buildEditKeydownHandler [%s family]",
  (family) => {
    let bus: ReturnType<typeof makeBus>;
    let ctx: StudioToolContext;
    let handler: (event: KeyboardEvent) => void;
    let buildCommitInput: () => unknown;

    beforeEach(() => {
      bus = makeBus();
      ctx = makeCtx();
      buildCommitInput = vi.fn(() => ({ stub: "commit-input" }));
      handler = buildEditKeydownHandler({ buildCommitInput, bus, ctx, family });
    });

    test("Escape dispatches editCancel for the matching family", () => {
      handler(fireKey("Escape"));
      expect(bus.dispatchUnsafe).toHaveBeenCalledWith(
        ctx,
        `studio.itinerary.${family}.editCancel`,
        {},
      );
    });

    test.each([["Escape"], ["Enter"]])(
      "%s that a nearer surface took, preventing its default, dispatches nothing",
      (key) => {
        const event = fireKey(key);
        event.preventDefault();

        handler(event);

        expect(bus.dispatchUnsafe).not.toHaveBeenCalled();
      },
    );

    test("Escape pressed inside a dialog is the dialog's", () => {
      const dialog = document.createElement("div");
      dialog.setAttribute("role", "dialog");
      document.body.append(dialog);
      const event = fireKey("Escape");
      window.addEventListener("keydown", handler);
      try {
        dialog.dispatchEvent(event);
      } finally {
        window.removeEventListener("keydown", handler);
        dialog.remove();
      }

      expect(bus.dispatchUnsafe).not.toHaveBeenCalled();
    });

    test("Enter dispatches editCommit with the built commit input", () => {
      handler(fireKey("Enter"));
      expect(buildCommitInput).toHaveBeenCalled();
      expect(bus.dispatchUnsafe).toHaveBeenCalledWith(
        ctx,
        `studio.itinerary.${family}.editCommit`,
        {
          stub: "commit-input",
        },
      );
    });

    test("the commit's answer reaches the surface's reporter", async () => {
      // A refused commit leaves the session open and the map unchanged, which from
      // the keyboard alone is indistinguishable from the key never registering. The
      // click path reports the same refusal, so this is what keeps Enter and the
      // sidebar's Save from diverging.
      const refusal: ToolResult = {
        code: "invalid-input",
        detail: "This segment could not be routed along the line you drew.",
        error: "update segment seg-a: 400",
        ok: false,
      };
      const onCommitResult = vi.fn();
      vi.mocked(bus.dispatchUnsafe).mockResolvedValueOnce(refusal);

      buildEditKeydownHandler({ buildCommitInput, bus, ctx, family, onCommitResult })(
        fireKey("Enter"),
      );
      await vi.waitFor(() => expect(onCommitResult).toHaveBeenCalledWith(refusal));
    });

    test("the local keys take no reporter: none of them can be refused", async () => {
      // Cancel, undo, and redo are store operations with no server round-trip, so
      // there is no answer to wait for and nothing to report.
      const onCommitResult = vi.fn();
      const reporting = buildEditKeydownHandler({
        buildCommitInput,
        bus,
        ctx,
        family,
        onCommitResult,
      });

      reporting(fireKey("Escape"));
      reporting(fireKey("z", { metaKey: true }));
      reporting(fireKey("z", { metaKey: true, shiftKey: true }));
      await Promise.resolve();

      expect(onCommitResult).not.toHaveBeenCalled();
    });

    test("the whole keymap is inert while the co-pilot drives the workspace", () => {
      // The agent can hold an armed edit session open through a multi-second LLM
      // pause; a human key press during that window must not reach a tool. With the
      // run-state mirror true on the ui store, every key the keymap binds is a no-op,
      // so a stray Esc/Cmd-Z/Enter cannot tear down or mutate the agent's edit.
      ctx.ui.getState().setAgentDriving(true);

      handler(fireKey("Escape"));
      handler(fireKey("Enter"));
      handler(fireKey("z", { metaKey: true }));
      handler(fireKey("z", { metaKey: true, shiftKey: true }));
      handler(fireKey("s", { metaKey: true }));

      expect(bus.dispatchUnsafe).not.toHaveBeenCalled();
    });

    test("the keymap stays live over a session the run HANDED OVER", () => {
      // editPropose arms a draft for the user to adjust while the run carries on, and
      // Escape is that draft's only way out (the panel's back button stays frozen for the
      // router guard's own reasons). Suppressing the keymap here would leave the user
      // holding a draft they can neither commit nor abandon.
      armHandoffSession(ctx, family);
      ctx.ui.getState().setAgentDriving(true);

      handler(fireKey("Escape"));

      expect(bus.dispatchUnsafe).toHaveBeenCalledWith(
        ctx,
        `studio.itinerary.${family}.editCancel`,
        {},
      );
    });

    test("the keymap stays inert over a session the run merely LOCKED", () => {
      // The distinction the hand-off slot exists for: an entity in agentEditLocks is one
      // the run touched, which includes one it is midway through editing itself. A key
      // press there would still mutate the agent's in-flight draft.
      armSession(ctx, family);
      ctx.ui.getState().agentLockEntity(family, entityIdFor(family));
      ctx.ui.getState().setAgentDriving(true);

      handler(fireKey("Escape"));
      handler(fireKey("Enter"));

      expect(bus.dispatchUnsafe).not.toHaveBeenCalled();
    });

    test.each([{ ctrlKey: true }, { metaKey: true }])(
      "Cmd/Ctrl+S dispatches editCommit and suppresses the browser save dialog (%j)",
      (modifiers) => {
        const event = fireKey("s", modifiers);
        handler(event);
        expect(event.defaultPrevented).toBe(true);
        expect(bus.dispatchUnsafe).toHaveBeenCalledWith(
          ctx,
          `studio.itinerary.${family}.editCommit`,
          {
            stub: "commit-input",
          },
        );
      },
    );

    test.each([{ ctrlKey: true }, { metaKey: true }])(
      "Cmd/Ctrl+Z (no shift) dispatches editUndo (%j)",
      (modifiers) => {
        handler(fireKey("z", modifiers));
        expect(bus.dispatchUnsafe).toHaveBeenCalledWith(
          ctx,
          `studio.itinerary.${family}.editUndo`,
          {},
        );
      },
    );

    test.each([
      { ctrlKey: true, shiftKey: true },
      { metaKey: true, shiftKey: true },
    ])("Cmd/Ctrl+Shift+Z dispatches editRedo (%j)", (modifiers) => {
      handler(fireKey("z", modifiers));
      expect(bus.dispatchUnsafe).toHaveBeenCalledWith(
        ctx,
        `studio.itinerary.${family}.editRedo`,
        {},
      );
    });

    test.each([{ ctrlKey: true }, { metaKey: true }])(
      "Cmd/Ctrl+Y dispatches editRedo (%j)",
      (modifiers) => {
        handler(fireKey("y", modifiers));
        expect(bus.dispatchUnsafe).toHaveBeenCalledWith(
          ctx,
          `studio.itinerary.${family}.editRedo`,
          {},
        );
      },
    );

    test.each([
      ["я", "KeyZ", {}, "editUndo"],
      ["Я", "KeyZ", { shiftKey: true }, "editRedo"],
      ["н", "KeyY", {}, "editRedo"],
      ["ы", "KeyS", {}, "editCommit"],
    ] as const)(
      "a chord typed on a layout with no Latin letter is matched on its physical key: Ctrl+%s (%s)",
      (key, code, modifiers, verb) => {
        handler(fireKey(key, { ...modifiers, code, ctrlKey: true }));

        expect(bus.dispatchUnsafe).toHaveBeenCalledWith(
          ctx,
          `studio.itinerary.${family}.${verb}`,
          verb === "editCommit" ? { stub: "commit-input" } : {},
        );
      },
    );

    test("a Latin letter is the layout's own answer, whatever physical key printed it", () => {
      // AZERTY prints Z where QWERTY prints W: the chord is Ctrl+Z on the key that says Z.
      handler(fireKey("w", { code: "KeyZ", ctrlKey: true }));
      expect(bus.dispatchUnsafe).not.toHaveBeenCalled();

      handler(fireKey("z", { code: "KeyW", ctrlKey: true }));
      expect(bus.dispatchUnsafe).toHaveBeenCalledWith(
        ctx,
        `studio.itinerary.${family}.editUndo`,
        {},
      );
    });

    test("while typing in an input, a chord of another layout is left to the input as well", () => {
      focusEditable("input");
      handler(fireKey("я", { code: "KeyZ", ctrlKey: true }));
      expect(bus.dispatchUnsafe).not.toHaveBeenCalled();
    });

    test("a commit that lands and keeps its session open reaches the reporter as it is", async () => {
      // A saved entity's commit answers `closed: false` when its draft changed while the write
      // was out. It is an `ok` answer: the session and its draft stay on screen, and the
      // reporter, which raises refusals, is handed it like any other.
      const kept: ToolResult = { data: { closed: false }, ok: true, summary: "Saved." };
      const onCommitResult = vi.fn();
      vi.mocked(bus.dispatchUnsafe).mockResolvedValueOnce(kept);

      buildEditKeydownHandler({ buildCommitInput, bus, ctx, family, onCommitResult })(
        fireKey("Enter"),
      );
      await vi.waitFor(() => expect(onCommitResult).toHaveBeenCalledWith(kept));
    });

    test("Escape cancels the edit armed beside a bound zone and leaves the zone bound", () => {
      // The saved zone bound to the panel takes nothing of this family's Escape: the armed edit
      // is the nearer thing, and the press is its cancel wherever the package is mounted, with
      // or without a surface that binds the key for the zone. The press is prevented, as every
      // stroke the keymap takes is.
      ctx.ui.getState().setActiveZone(boundZone());
      const event = fireKey("Escape");

      handler(event);

      expect(vi.mocked(bus.dispatchUnsafe).mock.calls.map(([, name]) => name)).toEqual([
        `studio.itinerary.${family}.editCancel`,
      ]);
      expect(event.defaultPrevented).toBe(true);
      expect(ctx.ui.getState().activeZone?.id).toBe("zone-1");
    });

    test("the other keys stay the edit's while a saved zone is bound", () => {
      ctx.ui.getState().setActiveZone(boundZone());

      handler(fireKey("Enter"));
      handler(fireKey("z", { metaKey: true }));

      expect(vi.mocked(bus.dispatchUnsafe).mock.calls.map(([, name]) => name)).toEqual([
        `studio.itinerary.${family}.editCommit`,
        `studio.itinerary.${family}.editUndo`,
      ]);
    });

    test("a key that is not bound is a no-op (the input falls through to the focused element)", () => {
      handler(fireKey("ArrowLeft"));
      handler(fireKey("Tab"));
      handler(fireKey("a"));
      expect(bus.dispatchUnsafe).not.toHaveBeenCalled();
    });

    test("while typing in an input, Cmd+Z does NOT dispatch the editing undo (native text undo fires)", () => {
      focusEditable("input");
      handler(fireKey("z", { metaKey: true }));
      expect(bus.dispatchUnsafe).not.toHaveBeenCalled();
    });

    test("while typing in an input, Enter does NOT dispatch the editing commit (native form submission semantics)", () => {
      focusEditable("input");
      handler(fireKey("Enter"));
      expect(bus.dispatchUnsafe).not.toHaveBeenCalled();
    });

    test("while typing in an input, Escape STILL dispatches editCancel: the abort verb stays reachable", () => {
      focusEditable("input");
      handler(fireKey("Escape"));
      expect(bus.dispatchUnsafe).toHaveBeenCalledWith(
        ctx,
        `studio.itinerary.${family}.editCancel`,
        {},
      );
    });
  },
);

describe("buildEditKeydownHandler [zone family]", () => {
  let bus: ReturnType<typeof makeBus>;
  let ctx: StudioToolContext;

  beforeEach(() => {
    bus = makeBus();
    ctx = makeCtx();
  });

  test("a create, with no saved zone bound, cancels its draw on Escape", () => {
    const handler = buildEditKeydownHandler({
      buildCommitInput: () => ({}),
      bus,
      ctx,
      family: "zone",
    });

    handler(fireKey("Escape"));

    expect(bus.dispatchUnsafe).toHaveBeenCalledWith(ctx, "studio.zone.editCancel", {});
  });

  test("a reshape of the saved zone leaves Escape to the panel, unprevented", () => {
    // The zone panel owns Escape while a saved zone is bound: its `studio.sidenav.back` asks
    // about the reshape before it ends it. The keymap defers, with no editCancel and no
    // preventDefault, so the panel's window listener still reads the key.
    const handler = buildEditKeydownHandler({
      buildCommitInput: () => ({}),
      bus,
      ctx,
      family: "zone",
    });
    ctx.ui.getState().setActiveZone(boundZone());
    const event = fireKey("Escape");

    handler(event);

    expect(bus.dispatchUnsafe).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  test("the bound zone is read when the key lands: Escape cancels the draw once the zone is released", () => {
    const handler = buildEditKeydownHandler({
      buildCommitInput: () => ({}),
      bus,
      ctx,
      family: "zone",
    });
    ctx.ui.getState().setActiveZone(boundZone());
    ctx.ui.getState().setActiveZone(null);

    handler(fireKey("Escape"));

    expect(bus.dispatchUnsafe).toHaveBeenCalledWith(ctx, "studio.zone.editCancel", {});
  });

  test("a reshape of the saved zone keeps every other key: Enter and Cmd+S commit, Cmd+Z undoes, Cmd+Shift+Z redoes", () => {
    const buildCommitInput = vi.fn(() => ({ stub: "commit" }));
    const handler = buildEditKeydownHandler({ buildCommitInput, bus, ctx, family: "zone" });
    ctx.ui.getState().setActiveZone(boundZone());
    const dispatched = vi.mocked(bus.dispatchUnsafe);

    handler(fireKey("Enter"));
    expect(bus.dispatchUnsafe).toHaveBeenCalledWith(ctx, "studio.zone.editCommit", {
      stub: "commit",
    });

    handler(fireKey("s", { metaKey: true }));
    expect(
      dispatched.mock.calls.filter((call) => call[1] === "studio.zone.editCommit"),
    ).toHaveLength(2);

    handler(fireKey("z", { metaKey: true }));
    expect(bus.dispatchUnsafe).toHaveBeenCalledWith(ctx, "studio.zone.editUndo", {});

    handler(fireKey("z", { metaKey: true, shiftKey: true }));
    expect(bus.dispatchUnsafe).toHaveBeenCalledWith(ctx, "studio.zone.editRedo", {});
  });
});

describe("editCommitKept, the keymap's reading of a commit's answer", () => {
  test("a commit that landed and left its session open is kept", () => {
    expect(editCommitKept({ data: { closed: false }, ok: true, summary: "Saved." })).toBe(true);
  });

  test("a commit that closed its session is not", () => {
    expect(editCommitKept({ data: { closed: true }, ok: true, summary: "Saved." })).toBe(false);
  });

  test("a refused commit is not: its session stays open for another reason, which its refusal states", () => {
    expect(editCommitKept({ code: "internal", error: "down", ok: false })).toBe(false);
  });

  test.each([
    ["no data", undefined],
    ["a zone's created id", { id: "zone-1" }],
    ["null", null],
    ["a closed that is no boolean", { closed: "false" }],
  ])("an answer that states no `closed: false` is not: %s", (_label, data) => {
    // The zone's commit answers the zone it created, or nothing, and leaves its session armed
    // by design: only the member the segment's and the waypoint's commits state is read.
    expect(editCommitKept({ data, ok: true, summary: "Saved." })).toBe(false);
  });
});
