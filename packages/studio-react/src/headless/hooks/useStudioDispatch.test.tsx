// @vitest-environment happy-dom

import { act, render, renderHook, waitFor } from "@testing-library/react";
import { memo, type ReactNode } from "react";
import { expect, test, vi } from "vite-plus/test";

import type {
  StudioToolContext,
  StudioToolInputs,
  StudioToolOutputs,
  ToolBusDispatch,
  ToolOutputRegistry,
  ToolResultOf,
} from "@mountaya/studio";

import { StudioProvider } from "../providers/studio.js";
import {
  type StudioDispatchFn,
  type StudioDispatchOverrides,
  type UseStudioDispatch,
  useStudioDispatch,
} from "./useStudioDispatch.js";

/**
 * The hook's contract has three halves and each is a different failure it prevents: the verb
 * and its payload are checked against the published contracts, an absent provider refuses
 * rather than throws, and overlapping dispatches do not clear each other's spinner.
 *
 * The first is a COMPILE-time property, so it is asserted at the type level rather than by a
 * runtime case: a runtime test would pass on the exact program the checking exists to reject.
 * It is written as conditional-type probes rather than `@ts-expect-error` for two reasons: this
 * repository forbids suppressions outright, and a suppression only says that SOMETHING here
 * fails to compile, where a probe says which claim is false.
 */

/** Refuses anything but `false`, so a probe that stopped being false fails to compile. */
const refuted = <T extends false>(_probe: T): void => {};

/** The dispatches a budget run makes: a burst of row clicks, each one its own verb. */
const DISPATCHES = 20;

/**
 * The re-renders a dispatch may cost a caller that never reads `pending`: none. The count it
 * waits on is the hook's own, and a row handler written `void dispatch(…)` has no use for it, so
 * every re-render it caused would be paid for by a list re-rendering through a burst of clicks.
 */
const DISPATCH_RENDERS_BUDGET = 0;

/** Requires `true`, so the vocabulary's positive control cannot go vacuous. */
const held = <T extends true>(_probe: T): void => {};

type Names = keyof StudioToolInputs & string;
type Rename = StudioToolInputs["studio.itinerary.rename"];

/**
 * Whether two types are one type. Mutual assignability would call a dispatch answering a plain
 * result the same as one answering each verb's own, since every answer is assignable to the
 * plain one, so the comparison is the compiler's identity.
 */
type Same<TLeft, TRight> =
  (<T>() => T extends TLeft ? 1 : 2) extends <T>() => T extends TRight ? 1 : 2 ? true : false;

/**
 * The hook's dispatch as it is declared, over any outputs map: the verb and its payload from the
 * studio's inputs, and the answer read from `TOutputs`.
 *
 * The answers are probed through a local map. Which data each verb of {@link StudioToolOutputs}
 * states is the contracts' to say, and a probe written against one of them would hold or fail
 * with a contract and say nothing of this hook.
 *
 * {@link Same} holds the hook's own alias to an instantiation of this one, and never two
 * instantiations to each other: the compiler compares those by the variance of `TOutputs`, which
 * it measures as none, and calls any two of them one type.
 */
type DispatchOver<TOutputs> = <TName extends Names>(
  name: TName,
  input: StudioToolInputs[TName],
  options?: StudioDispatchOverrides,
) => Promise<ToolResultOf<TOutputs, TName>>;

/** Verbs of the studio with an answer each: one holding an object, one holding no data. */
interface LocalOutputs {
  "studio.alert.show": undefined;
  "studio.itinerary.rename": { renamed: boolean };
}

/** The `ok` arm of an answer, which is where its data is. */
type Answered<TResult> = Extract<TResult, { ok: true }>;

const wrapWith =
  (bus: unknown, context: unknown) =>
  ({ children }: { children: ReactNode }) => (
    <StudioProvider
      data={{
        bus: bus as NonNullable<Parameters<typeof StudioProvider>[0]["data"]>["bus"],
        context: context as StudioToolContext,
      }}
    >
      {children}
    </StudioProvider>
  );

test("the verb vocabulary and the payload shapes are the published contracts", () => {
  // The positive control first. Both probes below are `extends` tests, and an EMPTY vocabulary
  // would refute everything, reporting the checking as working while it checked nothing.
  held<"studio.itinerary.rename" extends Names ? true : false>(true);

  // A misspelled verb is not in the vocabulary, so `dispatch` refuses it at the call site.
  refuted<"studio.itinerary.renam" extends Names ? true : false>(false);

  // And the payload is the tool's own input: a rename without a name is not one.
  refuted<{ itineraryId: string } extends Rename ? true : false>(false);
  held<Rename extends { name: string } ? true : false>(true);
});

test("dispatch is typed as answering the ToolResult of the named verb's data", () => {
  // The controls first. The comparison tells one outputs map from another, so the lines under
  // them cannot hold for a dispatch that reads another map or none. The second is the registry a
  // host augments: the hook is bound to the studio's outputs whether or not a host merged them.
  refuted<Same<StudioDispatchFn, DispatchOver<LocalOutputs>>>(false);
  refuted<Same<StudioDispatchFn, DispatchOver<ToolOutputRegistry>>>(false);

  // The hook's own type is that form over the studio's outputs: on the alias, on the member a
  // caller destructures, and on what the hook returns.
  held<Same<StudioDispatchFn, DispatchOver<StudioToolOutputs>>>(true);
  held<Same<UseStudioDispatch["dispatch"], DispatchOver<StudioToolOutputs>>>(true);
  held<Same<ReturnType<typeof useStudioDispatch>["dispatch"], DispatchOver<StudioToolOutputs>>>(
    true,
  );
});

test("a verb an outputs map holds answers its own data, with no narrowing past ok", async () => {
  // The hook's body over the local map: a slice of the bus read by that map, and the verb passed
  // through to it.
  const answers = vi.fn(async (_context: StudioToolContext, name: string) =>
    name === "studio.itinerary.rename"
      ? { data: { renamed: true }, ok: true as const, summary: "renamed" }
      : { ok: true as const, summary: "answered" },
  );
  const slice = { dispatch: answers, dispatchUnsafe: answers } as unknown as ToolBusDispatch<
    StudioToolContext,
    StudioToolInputs,
    LocalOutputs
  >;
  const context = {} as StudioToolContext;
  const dispatch: DispatchOver<LocalOutputs> = (name, input, options) =>
    slice.dispatch(options?.context ?? context, name, input);

  const renamed = await dispatch("studio.itinerary.rename", { itineraryId: "i1", name: "x" });

  // A member of the verb's data, read after `ok` and after nothing else.
  expect(renamed.ok && renamed.data.renamed).toBe(true);
  type Renamed = Answered<Awaited<ReturnType<typeof dispatch<"studio.itinerary.rename">>>>;
  held<Same<Renamed["data"], { renamed: boolean }>>(true);
  // A member the verb's data does not hold is no member of its answer.
  refuted<"parked" extends keyof Renamed["data"] ? true : false>(false);

  // A verb that answers no data reads `undefined`, and a verb the map does not hold reads
  // `unknown`, which is every verb of a studio whose contract states no output.
  type Shown = Answered<Awaited<ReturnType<typeof dispatch<"studio.alert.show">>>>;
  held<Same<Shown["data"], undefined>>(true);
  type Deleted = Answered<Awaited<ReturnType<typeof dispatch<"studio.itinerary.delete">>>>;
  held<Same<Deleted["data"], unknown>>(true);
  refuted<Same<Deleted["data"], undefined>>(false);
});

test("no provider refuses with the shape a real failure has, rather than throwing", async () => {
  // The case a headless package exists to serve: a surface rendered in a story, a unit test or
  // a print view with no studio around it still renders, and its button reports why.
  const { result } = renderHook(() => useStudioDispatch());
  const reported = vi.spyOn(console, "error").mockImplementation(() => {});

  const outcome = await result.current.dispatch("studio.itinerary.rename", {
    itineraryId: "i1",
    name: "Tour du Mont Blanc",
  });

  expect(outcome.ok).toBe(false);
  expect(outcome.ok === false && outcome.code).toBe("internal");

  // And it is AUDIBLE. `result.error` carries the fix and almost nothing reads it: a row's
  // handler is `void dispatch(…)`, because a verb reports its own failures through the notify
  // seam. So a consumer who mounts `SegmentList` without a provider (a standalone surface the
  // README offers) would get a studio where every click does nothing and nothing anywhere
  // says why.
  expect(reported).toHaveBeenCalledOnce();
  expect(reported.mock.calls[0]?.[0]).toContain("MountayaStudioHost");
  expect(reported.mock.calls[0]?.[0]).toContain("studio.itinerary.rename");

  // Once per session, not once per dispatch. A bus-less list re-rendering through a drag would
  // otherwise write a line per row per frame, which is how a console stops being read.
  await result.current.dispatch("studio.itinerary.rename", { itineraryId: "i2", name: "Again" });
  expect(reported).toHaveBeenCalledOnce();

  reported.mockRestore();
});

test("a bus that rejects is answered as a refusal under every verb", async () => {
  // The dispatch never rejects, which is what lets a caller write `void dispatch(…)` and a
  // footer release its latch in a `finally` with no handler behind it.
  const dispatch = vi.fn(async () => {
    throw new Error("the bridge is closed");
  });
  const { result } = renderHook(() => useStudioDispatch(), {
    wrapper: wrapWith({ dispatch, dispatchUnsafe: dispatch }, {} as StudioToolContext),
  });

  const outcome = await act(() =>
    result.current.dispatch("studio.itinerary.rename", { itineraryId: "i1", name: "x" }),
  );

  expect(outcome).toEqual({
    code: "internal",
    error: "studio.itinerary.rename was rejected by the tool bus: the bridge is closed",
    ok: false,
  });
});

test("a dispatch reaches the bus with the context the provider carries", async () => {
  const dispatch = vi.fn(async () => ({ ok: true, summary: "renamed" }) as const);
  const context = { capabilities: new Set(), map: null, ui: null } as unknown as StudioToolContext;

  const { result } = renderHook(() => useStudioDispatch(), {
    wrapper: wrapWith({ dispatch, dispatchUnsafe: dispatch }, context),
  });

  await act(async () => {
    await result.current.dispatch("studio.itinerary.rename", { itineraryId: "i1", name: "x" });
  });

  // The CONTEXT is threaded, not rebuilt: a handler reads the same object the host composed.
  expect(dispatch).toHaveBeenCalledWith(context, "studio.itinerary.rename", {
    itineraryId: "i1",
    name: "x",
  });
});

test("a dispatch resolves with the answer the bus gave, its data untouched", async () => {
  // The hook reads the provider's bus by the studio's outputs and parses nothing, so the object
  // the verb's handler returned is the object the caller holds.
  const answer = { data: { parked: true }, ok: true as const, summary: "parked" };
  const dispatch = vi.fn(async () => answer);

  const { result } = renderHook(() => useStudioDispatch(), {
    wrapper: wrapWith({ dispatch, dispatchUnsafe: dispatch }, {} as StudioToolContext),
  });

  let outcome: unknown;
  await act(async () => {
    outcome = await result.current.dispatch("studio.alert.show", { level: "info", message: "a" });
  });

  expect(outcome).toBe(answer);
});

test("two overlapping dispatches do not clear each other's spinner", async () => {
  // Counted rather than flagged. With a flag, the first to settle unsets it while the second is
  // still running, and the surface reports itself idle mid-write.
  let releaseFirst: () => void = () => {};
  const first = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });

  const dispatch = vi
    .fn()
    .mockImplementationOnce(async () => {
      await first;

      return { ok: true, summary: "one" };
    })
    .mockImplementationOnce(async () => ({ ok: true, summary: "two" }));

  const { result } = renderHook(() => useStudioDispatch(), {
    wrapper: wrapWith({ dispatch, dispatchUnsafe: dispatch }, {} as StudioToolContext),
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

test("hot-path budget dispatch-renders: a caller that never reads pending re-renders at most DISPATCH_RENDERS_BUDGET times per dispatch", async () => {
  // Each verb answers on a later task than the click that sent it, as a real one does, so the
  // start and the settle each get a commit of their own rather than one batched pair.
  const answers: Array<() => void> = [];
  const dispatch = vi.fn(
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
      const { dispatch: run } = useStudioDispatch();

      return run;
    },
    { wrapper: wrapWith({ dispatch, dispatchUnsafe: dispatch }, {} as StudioToolContext) },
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
  ).toBeLessThanOrEqual(DISPATCH_RENDERS_BUDGET);
  // And every dispatch still reached the bus, so the budget was not met by dispatching nothing.
  expect(dispatch).toHaveBeenCalledTimes(DISPATCHES);
});

test("a caller that reads pending sees it true while its dispatch runs, then false", async () => {
  // The spinner a caller draws from the flag still follows the dispatch: it re-renders when the
  // answer it waits on changes, and only then.
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const dispatch = vi.fn(async () => {
    await held;

    return { ok: true as const, summary: "" };
  });
  const seen: boolean[] = [];

  const { result } = renderHook(
    () => {
      const studio = useStudioDispatch();
      seen.push(studio.pending);

      return studio;
    },
    { wrapper: wrapWith({ dispatch, dispatchUnsafe: dispatch }, {} as StudioToolContext) },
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

test("a memoized child handed the object sees pending follow the dispatch", async () => {
  // Reading the flag subscribes the hook's CALLER, wherever the read happens. A child that reads
  // it in its own render is current only if the caller's re-render reaches it past `memo`, which
  // it does because every render of the caller hands out a fresh object.
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const dispatch = vi.fn(async () => {
    await held;

    return { ok: true as const, summary: "" };
  });
  const Spinner = memo(({ studio }: { studio: UseStudioDispatch }) => (
    <output>{studio.pending ? "busy" : "idle"}</output>
  ));
  const latest: { dispatch?: StudioDispatchFn } = {};
  const Row = () => {
    const studio = useStudioDispatch();
    latest.dispatch = studio.dispatch;

    return <Spinner studio={studio} />;
  };
  const Wrapper = wrapWith({ dispatch, dispatchUnsafe: dispatch }, {} as StudioToolContext);

  const { container } = render(
    <Wrapper>
      <Row />
    </Wrapper>,
  );
  expect(container.textContent).toBe("idle");

  let running: Promise<unknown> = Promise.resolve();
  act(() => {
    running =
      latest.dispatch?.("studio.alert.show", { level: "info", message: "a" }) ?? Promise.resolve();
  });
  await waitFor(() => {
    expect(container.textContent).toBe("busy");
  });

  await act(async () => {
    release();
    await running;
  });

  expect(container.textContent).toBe("idle");
  expect(dispatch).toHaveBeenCalledOnce();
});

test("a layered context replaces the studio's own for that dispatch alone", async () => {
  const seen: unknown[] = [];
  const bus = {
    dispatch: async (context: unknown, name: string) => {
      seen.push([context, name]);

      return { ok: true as const, summary: "" };
    },
    dispatchUnsafe: async () => ({ ok: true as const, summary: "" }),
  };
  const context = { marker: "the studio's" } as unknown as StudioToolContext;
  const layered = { marker: "the caller's" } as unknown as StudioToolContext;

  const { result } = renderHook(() => useStudioDispatch(), {
    wrapper: ({ children }) => (
      <StudioProvider data={{ bus: bus, context: context }}>{children}</StudioProvider>
    ),
  });

  await act(async () => {
    await result.current.dispatch("studio.alert.show", { level: "info", message: "a" });
    await result.current.dispatch(
      "studio.alert.show",
      { level: "info", message: "b" },
      { context: layered },
    );
  });

  // The layered context is for ONE call. A surface that wanted it for all of them would mount
  // its own provider; what this serves is the dialog putting its own confirmation in front of
  // the studio's for a single verb, where a second provider would change the tree beneath it.
  expect(seen).toEqual([
    [context, "studio.alert.show"],
    [layered, "studio.alert.show"],
  ]);
});
