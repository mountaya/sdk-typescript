import { renderHook } from "@testing-library/react";
import { expect, test, vi } from "vite-plus/test";

import {
  createUiStore,
  inertViewer,
  type StudioHandlers,
  type StudioToolContext,
  type ThrownRecognizer,
  type ToolResult,
} from "@mountaya/studio";
import { createStudioHandlers } from "@mountaya/studio/handlers";
import { browserSaveFile } from "@mountaya/studio/seams";

import { useStudioToolBus } from "./useStudioToolBus.js";

/** An answer for `studio.alert.show`, which states no data, told apart by its summary. */
const summarized = (summary: string) => (): ToolResult<undefined> => ({ ok: true, summary });

/** A context with the whole editor granted and nothing mounted around it. */
const editorContext = (overrides: Partial<StudioToolContext> = {}): StudioToolContext => ({
  capabilities: new Set(["authenticated", "editor", "embedding", "share"]),
  map: null,
  saveFile: browserSaveFile,
  ui: createUiStore(),
  viewer: inertViewer,
  ...overrides,
});

/** What one render of the hook is handed. */
interface BusProps {
  readonly handlers?: StudioHandlers<StudioToolContext> | undefined;
  readonly recognizers?: readonly ThrownRecognizer[] | undefined;
}

/** renderBus renders the hook over `initialProps`, as an element a test renders again. */
const renderBus = (initialProps: BusProps = {}) =>
  renderHook(({ handlers, recognizers }: BusProps) => useStudioToolBus(handlers, recognizers), {
    initialProps,
  });

const alert = { level: "info", message: "ready" } as const;

test("the published handlers alone register one tool per verb, each filled from its contract", () => {
  const { result } = renderBus();
  const registered = result.current.registered();

  expect(registered.map((tool) => tool.name)).toEqual(Object.keys(createStudioHandlers()));
  expect(registered.find((tool) => tool.name === "studio.alert.show")).toMatchObject({
    capability: "embedding",
    name: "studio.alert.show",
  });
});

test("a host's handler stands in for the published one, and the other verbs keep theirs", async () => {
  const ctx = editorContext();
  const { result } = renderBus({ handlers: { "studio.alert.show": summarized("the host's") } });

  const shown = await result.current.dispatch(ctx, "studio.alert.show", alert);
  const toggled = await result.current.dispatch(ctx, "studio.panel.toggle", { panel: "layers" });

  expect(shown).toMatchObject({ ok: true, summary: "the host's" });
  expect(ctx.ui.getState().mapAlert).toBeNull();
  expect(toggled.ok).toBe(true);
  expect(ctx.ui.getState().openPanel).toBe("layers");
});

test("a verb stated as undefined is off the bus", async () => {
  const { result } = renderBus({ handlers: { "studio.alert.show": undefined } });
  const names = result.current.registered().map((tool) => tool.name);

  expect(names).not.toContain("studio.alert.show");
  expect(names).toContain("studio.panel.toggle");
  expect(await result.current.dispatch(editorContext(), "studio.alert.show", alert)).toMatchObject({
    code: "unknown-tool",
    ok: false,
  });
});

test("a key no contract names is refused at the render that states it", () => {
  // A caller with no type checker: the key is one the handler map's type refuses.
  const mistyped: Record<string, unknown> = { "studio.alert.shwo": summarized("never") };

  expect(() => renderBus({ handlers: mistyped as StudioHandlers<StudioToolContext> })).toThrow(
    /no studio tool is named "studio.alert.shwo"/,
  );
});

test("a confirmation policy that does not parse is refused at the render that states it", () => {
  // A caller with no type checker again: the tone is one the policy's type refuses.
  const unparsed: Record<string, unknown> = {
    "studio.alert.show": {
      confirmation: { tone: "catastrophic" },
      handler: summarized("never"),
      requiresConfirmation: true,
    },
  };

  expect(() => renderBus({ handlers: unparsed as StudioHandlers<StudioToolContext> })).toThrow(
    /studio.alert.show carries an invalid confirmation policy/,
  );
});

test("a handler restated on a later render is the one the same bus runs next", async () => {
  const ctx = editorContext();
  const { rerender, result } = renderBus({
    handlers: { "studio.alert.show": summarized("first") },
  });
  const bus = result.current;
  const first = await bus.dispatch(ctx, "studio.alert.show", alert);

  rerender({ handlers: { "studio.alert.show": summarized("second") } });
  const second = await bus.dispatch(ctx, "studio.alert.show", alert);

  expect(result.current).toBe(bus);
  expect(first).toMatchObject({ ok: true, summary: "first" });
  expect(second).toMatchObject({ ok: true, summary: "second" });
});

test("a map restated with the entries it held builds no tool again", () => {
  const handler = summarized("held");
  const { rerender, result } = renderBus({ handlers: { "studio.alert.show": handler } });
  const held = result.current.registered().find((tool) => tool.name === "studio.alert.show");
  const answered = held?.handler;

  rerender({ handlers: { "studio.alert.show": handler } });

  expect(held?.handler).toBe(answered);
  expect(held?.handler).toBe(handler);
});

test("a registered tool answers every member as the host states it when it is read", () => {
  const { rerender, result } = renderBus({
    handlers: { "studio.alert.show": summarized("plain") },
  });
  const tool = result.current.registered().find((entry) => entry.name === "studio.alert.show");

  expect(tool?.requiresConfirmation).toBeUndefined();
  expect(tool?.agentHidden).toBeUndefined();

  const handler = summarized("policed");
  rerender({
    handlers: { "studio.alert.show": { agentHidden: true, handler, requiresConfirmation: true } },
  });

  expect(tool?.handler).toBe(handler);
  expect(tool?.agentHidden).toBe(true);
  expect(tool?.requiresConfirmation).toBe(true);
  // A spread reads the same members, so a reader that copies a tool copies what stands now.
  expect({ ...tool }).toMatchObject({ agentHidden: true, name: "studio.alert.show" });
});

test("a confirmation a restated definition gains is asked on the bus that was built first", async () => {
  const confirm = vi.fn(() => Promise.resolve(false));
  const ctx = editorContext({ confirm });
  const handler = summarized("shown");
  const { rerender, result } = renderBus({ handlers: { "studio.alert.show": handler } });
  const bus = result.current;

  rerender({ handlers: { "studio.alert.show": { handler, requiresConfirmation: true } } });
  const asked = await bus.dispatch(ctx, "studio.alert.show", alert);

  expect(confirm).toHaveBeenCalledOnce();
  expect(asked).toMatchObject({ code: "confirmation-denied", ok: false });
});

test("a change of the set of verbs is the one statement that builds another bus", async () => {
  const handler = summarized("held");
  const { rerender, result } = renderBus({ handlers: { "studio.alert.show": handler } });
  const first = result.current;

  rerender({ handlers: { "studio.alert.show": undefined } });
  const second = result.current;

  expect(second).not.toBe(first);
  expect(second.registered().map((tool) => tool.name)).not.toContain("studio.alert.show");
  // A dispatch still out on the bus the host replaced answers as it would have.
  expect(await first.dispatch(editorContext(), "studio.alert.show", alert)).toMatchObject({
    ok: true,
    summary: "held",
  });

  rerender({ handlers: {} });

  expect(result.current).not.toBe(second);
  expect(result.current.registered().map((tool) => tool.name)).toContain("studio.alert.show");
});

test("the tools a bus registers are the views the studio's rule answers, and the hook binds none of its own", async () => {
  // A rule planted in the studio moves the bus with it, which a late binding restated in the
  // hook would not: the planted one binds a single verb whatever names it is handed. The hook
  // is imported again beside it, because a fresh module registry is what reads the planted rule.
  vi.resetModules();
  const asked: (readonly string[])[] = [];
  vi.doMock("@mountaya/studio", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@mountaya/studio")>();
    const lateBoundTools: typeof actual.lateBoundTools = (names, tools) => {
      asked.push(names);

      return actual.lateBoundTools(["studio.alert.show"], tools);
    };

    return { ...actual, lateBoundTools };
  });

  try {
    const planted = await import("./useStudioToolBus.js");
    const { result } = renderHook(() => planted.useStudioToolBus(undefined, undefined));

    expect(result.current.registered().map((tool) => tool.name)).toEqual(["studio.alert.show"]);
    // Asked once, for every verb the published handlers hold.
    expect(asked).toEqual([Object.keys(createStudioHandlers())]);
  } finally {
    vi.doUnmock("@mountaya/studio");
    vi.resetModules();
  }
});

test("a recognizer restated on a later render classifies the next throw, on the same bus", async () => {
  class HostFailure extends Error {}
  const handlers: StudioHandlers<StudioToolContext> = {
    "studio.alert.show": () => {
      throw new HostFailure("nope");
    },
  };
  const recognizing =
    (code: "limit-reached" | "conflict"): ThrownRecognizer =>
    (error) =>
      error instanceof HostFailure ? code : undefined;
  const ctx = editorContext();
  const { rerender, result } = renderBus({ handlers, recognizers: [recognizing("limit-reached")] });
  const bus = result.current;
  const first = await bus.dispatch(ctx, "studio.alert.show", alert);

  rerender({ handlers, recognizers: [recognizing("conflict")] });
  const second = await bus.dispatch(ctx, "studio.alert.show", alert);

  rerender({ handlers });
  const unrecognized = await bus.dispatch(ctx, "studio.alert.show", alert);

  expect(result.current).toBe(bus);
  expect(first).toMatchObject({ code: "limit-reached", ok: false });
  expect(second).toMatchObject({ code: "conflict", ok: false });
  expect(unrecognized).toMatchObject({ code: "internal", ok: false });
});

test("a recognizer that throws ends the asking, and the throw is classified without it", async () => {
  const later = vi.fn(() => "conflict" as const);
  const { result } = renderBus({
    handlers: {
      "studio.alert.show": () => {
        throw new Error("nope");
      },
    },
    recognizers: [
      () => {
        throw new Error("the recognizer's own fault");
      },
      later,
    ],
  });

  const answered = await result.current.dispatch(editorContext(), "studio.alert.show", alert);

  expect(answered).toMatchObject({ code: "internal", ok: false });
  expect(later).not.toHaveBeenCalled();
});
