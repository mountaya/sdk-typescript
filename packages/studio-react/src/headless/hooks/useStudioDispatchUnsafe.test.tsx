// @vitest-environment happy-dom

import { act, render, renderHook, waitFor } from "@testing-library/react";
import { memo, type ReactNode } from "react";
import { expect, test, vi } from "vite-plus/test";

import type { ToolBusContext } from "@mountaya/studio";

import { StudioProvider } from "../providers/studio.js";
import {
  type StudioDispatchUnsafeFn,
  type UseStudioDispatchUnsafe,
  useStudioDispatchUnsafe,
} from "./useStudioDispatchUnsafe.js";

/**
 * What the hook's `pending` costs, and what it still answers.
 *
 * The verb and its routing are `headless.test.tsx`'s subject. This file holds the in-flight
 * count: a caller that never reads `pending` pays no re-render for a dispatch, a caller that
 * reads it sees it follow the dispatch, and two overlapping dispatches do not clear each other's
 * spinner.
 */

/** The dispatches a budget run makes: a burst of row clicks, each one its own verb. */
const DISPATCHES = 20;

/**
 * The re-renders a dispatch may cost a caller that never reads `pending`: none. A row, list or
 * action hook destructures `dispatch` alone, so a re-render per start and per settle would be
 * paid by each of them through a burst of clicks.
 */
const NAMED_DISPATCH_RENDERS_BUDGET = 0;

const wrapWith =
  (bus: unknown) =>
  ({ children }: { children: ReactNode }) => (
    <StudioProvider
      data={{
        bus: bus as NonNullable<Parameters<typeof StudioProvider>[0]["data"]>["bus"],
        context: {} as ToolBusContext,
      }}
    >
      {children}
    </StudioProvider>
  );

test("hot-path budget named-dispatch-renders: a caller that never reads pending re-renders at most NAMED_DISPATCH_RENDERS_BUDGET times per unsafe dispatch", async () => {
  // Each verb answers on a later task than the click that sent it, as a real one does, so the
  // start and the settle each get a commit of their own rather than one batched pair.
  const answers: Array<() => void> = [];
  const dispatchUnsafe = vi.fn(
    () =>
      new Promise<{ ok: true; summary: string }>((resolve) => {
        answers.push(() => resolve({ ok: true, summary: "" }));
      }),
  );
  let renders = 0;

  const { result } = renderHook(
    () => {
      renders += 1;

      // Destructured as a row does it: the function, and not the flag.
      const { dispatch: run } = useStudioDispatchUnsafe();

      return run;
    },
    { wrapper: wrapWith({ dispatch: dispatchUnsafe, dispatchUnsafe }) },
  );

  const before = renders;
  for (let index = 0; index < DISPATCHES; index += 1) {
    let running: Promise<unknown> = Promise.resolve();
    act(() => {
      running = result.current("studio.alert.show", { level: "info", message: `click ${index}` });
    });
    await act(async () => {
      answers[index]?.();
      await running;
    });
  }

  const perDispatch = (renders - before) / DISPATCHES;
  expect(
    perDispatch,
    `${renders - before} re-renders for ${DISPATCHES} dispatches`,
  ).toBeLessThanOrEqual(NAMED_DISPATCH_RENDERS_BUDGET);
  // And every dispatch still reached the bus, so the budget was not met by dispatching nothing.
  expect(dispatchUnsafe).toHaveBeenCalledTimes(DISPATCHES);
});

test("a caller that reads pending sees it true while its dispatch runs, then false", async () => {
  // The spinner a caller draws from the flag still follows the dispatch: it re-renders when the
  // answer it waits on changes, and only then.
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const dispatchUnsafe = vi.fn(async () => {
    await held;

    return { ok: true as const, summary: "" };
  });
  const seen: boolean[] = [];

  const { result } = renderHook(
    () => {
      const studio = useStudioDispatchUnsafe();
      seen.push(studio.pending);

      return studio;
    },
    { wrapper: wrapWith({ dispatch: dispatchUnsafe, dispatchUnsafe }) },
  );

  let running: Promise<unknown> = Promise.resolve();
  act(() => {
    running = result.current.dispatch("studio.alert.show", { level: "info", message: "a" });
  });
  await waitFor(() => {
    expect(seen.at(-1)).toBe(true);
  });

  await act(async () => {
    release();
    await running;
  });

  expect(seen.at(-1)).toBe(false);
  // One render for the start and one for the settle, on top of the first.
  expect(seen).toEqual([false, true, false]);
});

test("two overlapping unsafe dispatches do not clear each other's spinner", async () => {
  // Counted rather than flagged. With a flag, the first to settle unsets it while the second is
  // still running, and the surface reports itself idle mid-write.
  let releaseFirst: () => void = () => {};
  const first = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  const dispatchUnsafe = vi
    .fn()
    .mockImplementationOnce(async () => {
      await first;

      return { ok: true, summary: "one" };
    })
    .mockImplementationOnce(async () => ({ ok: true, summary: "two" }));

  const { result } = renderHook(() => useStudioDispatchUnsafe(), {
    wrapper: wrapWith({ dispatch: dispatchUnsafe, dispatchUnsafe }),
  });

  act(() => {
    void result.current.dispatch("studio.itinerary.rename", { itineraryId: "a", name: "a" });
    void result.current.dispatch("studio.itinerary.rename", { itineraryId: "b", name: "b" });
  });

  await waitFor(() => {
    expect(result.current.pending).toBe(true);
  });

  // The second settles immediately; the first is still held.
  await act(async () => {
    await Promise.resolve();
  });
  expect(result.current.pending).toBe(true);

  await act(async () => {
    releaseFirst();
    await first;
  });

  await waitFor(() => {
    expect(result.current.pending).toBe(false);
  });
});

test("a memoized child handed the object sees pending follow the unsafe dispatch", async () => {
  // Reading the flag subscribes the hook's CALLER, wherever the read happens. A child that reads
  // it in its own render is current only if the caller's re-render reaches it past `memo`, which
  // it does because every render of the caller hands out a fresh object.
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const dispatchUnsafe = vi.fn(async () => {
    await held;

    return { ok: true as const, summary: "" };
  });
  const Spinner = memo(({ studio }: { studio: UseStudioDispatchUnsafe }) => (
    <output>{studio.pending ? "busy" : "idle"}</output>
  ));
  const latest: { dispatch?: StudioDispatchUnsafeFn } = {};
  const Row = () => {
    const studio = useStudioDispatchUnsafe();
    latest.dispatch = studio.dispatch;

    return <Spinner studio={studio} />;
  };
  const Wrapper = wrapWith({ dispatch: dispatchUnsafe, dispatchUnsafe });

  const { container } = render(
    <Wrapper>
      <Row />
    </Wrapper>,
  );
  expect(container.textContent).toBe("idle");

  let running: Promise<unknown> = Promise.resolve();
  act(() => {
    running = latest.dispatch?.("studio.alert.show", { level: "info" }) ?? Promise.resolve();
  });
  await waitFor(() => {
    expect(container.textContent).toBe("busy");
  });

  await act(async () => {
    release();
    await running;
  });

  expect(container.textContent).toBe("idle");
  expect(dispatchUnsafe).toHaveBeenCalledOnce();
});

test("a dispatch with no bus above it starts no count, re-renders nothing and says so once", async () => {
  // The refusal is answered before anything is counted, so a surface rendered with no studio
  // around it never shows a spinner for a verb that ran nowhere.
  const reported = vi.spyOn(console, "error").mockImplementation(() => {});
  const seen: boolean[] = [];
  const { result } = renderHook(() => {
    const studio = useStudioDispatchUnsafe();
    seen.push(studio.pending);

    return studio;
  });

  const outcome = await act(() => result.current.dispatch("studio.alert.show", {}));

  expect(outcome).toMatchObject({ code: "internal", ok: false });
  expect(seen).toEqual([false]);

  // A surface mounted with no studio above it meets this hook as it meets the typed one:
  // silent here, every click does nothing and nothing says why. One line names the verb and
  // the fix, once, however many rows ask.
  expect(reported).toHaveBeenCalledOnce();
  expect(reported.mock.calls[0]?.[0]).toContain("MountayaStudioHost");
  expect(reported.mock.calls[0]?.[0]).toContain("studio.alert.show");

  await act(() => result.current.dispatch("studio.itinerary.rename", {}));
  expect(reported).toHaveBeenCalledOnce();
});

test("a bus that rejects is answered as a refusal, and the count settles", async () => {
  // The hook's dispatch never rejects, and every caller is written to that: a row's handler is
  // `void dispatch(…)`, so a rejection handed on from a host's own bus is one nobody handles.
  const dispatchUnsafe = vi.fn(async () => {
    throw new Error("the bridge is closed");
  });
  const seen: boolean[] = [];
  const { result } = renderHook(
    () => {
      const studio = useStudioDispatchUnsafe();
      seen.push(studio.pending);

      return studio;
    },
    { wrapper: wrapWith({ dispatch: dispatchUnsafe, dispatchUnsafe }) },
  );

  const outcome = await act(() => result.current.dispatch("studio.alert.show", {}));

  expect(outcome).toEqual({
    code: "internal",
    error: "studio.alert.show was rejected by the tool bus: the bridge is closed",
    ok: false,
  });
  await waitFor(() => expect(seen.at(-1)).toBe(false));
});
