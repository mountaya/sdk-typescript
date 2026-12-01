// @vitest-environment happy-dom

import { cleanup, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";

import {
  type StudioToolContext,
  ToolBus,
  type ToolBusContext,
  type ToolDispatchEvent,
} from "@mountaya/studio";

import { StudioProvider, useStudioToolContext } from "../providers/studio.js";
import { useStudioObserve } from "./useStudioObserve.js";

afterEach(cleanup);

/**
 * A bus stub that records its subscribers and can emit to them, which is the whole surface
 * these two hooks touch. Written by hand rather than built from the real bus: what is under
 * test is the SUBSCRIPTION (that it attaches once, survives a re-render, and detaches on
 * unmount), and a real bus would need a registered tool and a dispatch to say any of it.
 */
const fakeBus = () => {
  const observers = new Set<(event: ToolDispatchEvent) => void>();

  let subscriptions = 0;

  return {
    attached: () => observers.size,
    dispatch: async () => ({ ok: true as const, summary: "" }),
    dispatchUnsafe: async () => ({ ok: true as const, summary: "" }),
    subscriptions: () => subscriptions,
    emit: (event: ToolDispatchEvent) => {
      for (const observer of observers) {
        observer(event);
      }
    },
    observe: (observer: (event: ToolDispatchEvent) => void) => {
      subscriptions += 1;
      observers.add(observer);

      return () => {
        observers.delete(observer);
      };
    },
  };
};

/** An event the bus's own shape, in full, so no cast is needed to build one. */
const event = (name: string): ToolDispatchEvent => ({ latencyMs: 1, name, ok: true });

const Probe = ({ observer }: { observer: (event: ToolDispatchEvent) => void }) => {
  useStudioObserve(observer);

  return null;
};

const withBus = (bus: ReturnType<typeof fakeBus> | null, children: ReactNode) => (
  <StudioProvider data={{ bus: bus }}>{children}</StudioProvider>
);

test("every dispatch reaches the observer for as long as the component is mounted", () => {
  const bus = fakeBus();
  const seen = vi.fn();
  const { unmount } = render(withBus(bus, <Probe observer={seen} />));

  bus.emit(event("studio.alert.show"));
  expect(seen).toHaveBeenCalledOnce();

  // Detached on unmount, so a panel that comes and goes does not leave a subscriber behind
  // reporting on a surface that is no longer there.
  unmount();
  expect(bus.attached()).toBe(0);
});

test("a re-render with a fresh closure does not re-subscribe", () => {
  const bus = fakeBus();
  const { rerender } = render(withBus(bus, <Probe observer={() => {}} />));

  expect(bus.subscriptions()).toBe(1);
  rerender(withBus(bus, <Probe observer={() => {}} />));

  // Counted rather than measured live: an effect keyed on the closure DETACHES and re-attaches
  // on every render, so the live subscriber count reads 1 either way and says nothing. What it
  // costs is churn on every keystroke in any surface above this one, and reading the observer
  // through a ref is what removes it.
  expect(bus.subscriptions()).toBe(1);
  expect(bus.attached()).toBe(1);
});

test("the observer that runs is the LATEST one, not the one that subscribed", () => {
  const bus = fakeBus();
  const first = vi.fn();
  const second = vi.fn();
  const { rerender } = render(withBus(bus, <Probe observer={first} />));
  rerender(withBus(bus, <Probe observer={second} />));

  bus.emit(event("studio.alert.show"));

  // The other half of not re-subscribing: keeping the first subscription must not mean
  // keeping the first CLOSURE, or an observer would report against props it captured once.
  expect(first).not.toHaveBeenCalled();
  expect(second).toHaveBeenCalledOnce();
});

test("a provider with no bus observes nothing and does not throw", () => {
  const seen = vi.fn();
  render(<StudioProvider>{<Probe observer={seen} />}</StudioProvider>);

  // An observer reports on actions rather than performing them, so its absence loses a report
  // and never an action, which is why this is inert where useStudioToolContext throws.
  expect(seen).not.toHaveBeenCalled();
});

test("a bus with no observation half is the same defined absence", () => {
  const seen = vi.fn();
  const dispatchOnly = {
    dispatch: async () => ({ ok: true as const, summary: "" }),
    dispatchUnsafe: async () => ({ ok: true as const, summary: "" }),
  };

  // A host handing down a hand-written dispatch slice (a bridge, a scripted double) carries
  // no `observe`. The widened prop type is what lets that compile, and this is what it does.
  expect(() =>
    render(
      <StudioProvider data={{ bus: dispatchOnly }}>{<Probe observer={seen} />}</StudioProvider>,
    ),
  ).not.toThrow();
  expect(seen).not.toHaveBeenCalled();
});

test("an observer that throws changes no dispatch, and its fault is surfaced on a microtask", async () => {
  // The bus's own rule, held here through the hook because the hook's docblock states it: a
  // failing sink is no tool failure, and its fault is not dropped either.
  const surfaced: (() => void)[] = [];
  vi.stubGlobal("queueMicrotask", (task: () => void) => {
    surfaced.push(task);
  });
  const bus = new ToolBus<ToolBusContext>();
  bus.register({
    capability: "editor",
    description: "Answers, so the observers have a dispatch to be told of.",
    handler: async () => ({ ok: true, summary: "answered" }),
    input: z.object({}),
    name: "probe.answer",
  });
  const fault = new Error("the telemetry sink is down");
  const after = vi.fn();
  render(
    <StudioProvider data={{ bus }}>
      <Probe
        observer={() => {
          throw fault;
        }}
      />
      <Probe observer={after} />
    </StudioProvider>,
  );

  const result = await bus.dispatchUnsafe(
    { capabilities: new Set(["editor"]) },
    "probe.answer",
    {},
  );

  expect(result).toEqual({ ok: true, summary: "answered" });
  expect(after).toHaveBeenCalledOnce();
  expect(surfaced).toHaveLength(1);
  expect(() => surfaced[0]?.()).toThrow(fault);
});

const ContextProbe = () => {
  const context = useStudioToolContext<StudioToolContext>();

  return <output>{context.viewer.getUserId() ?? "anonymous"}</output>;
};

test("useStudioToolContext throws when no context is provided", () => {
  // The seam bag is host WIRING: a null threaded into an agent session or a bridge succeeds,
  // does nothing, and the studio quietly stops responding. The throw moves that to the mount.
  // The message names both remedies: the host, which builds the context, and the headless
  // provider with the member that carries one.
  expect(() => render(<StudioProvider>{<ContextProbe />}</StudioProvider>)).toThrow(
    "useStudioToolContext was called outside a studio. Mount <MountayaStudioHost> above it, or " +
      "<StudioProvider> carrying `data.context`.",
  );
});

test("useStudioToolContext answers the context the provider carries", () => {
  const context = { viewer: { getUserId: () => "user-1" } } as StudioToolContext;
  const { container } = render(
    <StudioProvider data={{ context: context }}>{<ContextProbe />}</StudioProvider>,
  );

  expect(container.textContent).toBe("user-1");
});
