// @vitest-environment happy-dom
import { act, render, renderHook, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, test, vi } from "vite-plus/test";

import type { ToolBusContext, ToolBusDispatch, ToolCapability, ToolResult } from "@mountaya/studio";

import { useStudioDispatchUnsafe } from "./headless/hooks/useStudioDispatchUnsafe.js";
import { useStudioStore } from "./headless/hooks/useStudioStore.js";
import {
  StudioProvider,
  useCapability,
  useStudioAppOrigin,
  useStudioContext,
  useStudioPeerName,
} from "./headless/providers/studio.js";

/**
 * The headless entry's promises to a consumer who has none of Mountaya's own surfaces.
 *
 * Every assertion below is about the case this package exists for: a hook used OUTSIDE the
 * studio it was written for. The provider-less defaults, the refusal shape, the subscription
 * that survives an absent store. Mountaya's own app exercises the happy path constantly and
 * would pass whether or not any of these held.
 */

afterEach(() => {
  vi.restoreAllMocks();
});

interface TestContext extends ToolBusContext {
  readonly seen: string[];
}

const ctx: TestContext = { capabilities: new Set<ToolCapability>(["editor"]), seen: [] };

/**
 * minimalStore is the smallest thing satisfying `ReadableStore`: subscribe, read, and a setter
 * the test drives. A handful of lines, and it is the whole contract the hook asks for.
 */
const minimalStore = <T extends object>(initial: T) => {
  let state = initial;
  const listeners = new Set<() => void>();

  return {
    getState: () => state,
    setState: (patch: Partial<T>) => {
      state = { ...state, ...patch };
      for (const listener of listeners) {
        listener();
      }
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
  };
};

/** A bus that records what it was asked for and answers however the test says. */
const fakeBus = (
  answer: (name: string, input: unknown) => ToolResult = () => ({ ok: true, summary: "done" }),
) => {
  const calls: Array<{ input: unknown; name: string }> = [];

  return {
    bus: {
      dispatch: async (_c: TestContext, name: string, input: unknown) => {
        calls.push({ input, name });

        return answer(name, input);
      },
      dispatchUnsafe: async (_c: TestContext, name: string, input: unknown) => {
        calls.push({ input, name });

        return answer(name, input);
      },
    } as unknown as ToolBusDispatch<TestContext>,
    calls,
  };
};

const wrapper =
  (
    bus: ToolBusDispatch<TestContext> | null,
    capabilities: readonly ToolCapability[] = ["editor"],
  ) =>
  ({ children }: { children: React.ReactNode }) => (
    <StudioProvider data={{ bus, capabilities, context: ctx }}>{children}</StudioProvider>
  );

describe("a studio hook used with no provider", () => {
  it("reports no capabilities rather than throwing", () => {
    const { result } = renderHook(() => useCapability("editor"));

    expect(result.current).toBe(false);
  });

  it("resolves an inert context rather than throwing", () => {
    const { result } = renderHook(() => useStudioContext());

    expect(result.current).toMatchObject({ bus: null, context: null, navigation: null });
    expect(result.current.capabilities.size).toBe(0);
  });

  it("REFUSES a dispatch with a structured failure, in the shape a real failure has", async () => {
    // The promise that makes the absent provider safe. A hook that threw here would be
    // unusable in a story, a unit test, or a print view, which is most of the reason a
    // headless entry point exists at all. A hook that resolved `{ ok: true }` would be worse:
    // a caller would believe a mutation happened.
    const reported = vi.spyOn(console, "error").mockImplementation(() => {});
    const { result } = renderHook(() => useStudioDispatchUnsafe());

    const outcome = await act(() => result.current.dispatch("studio.itinerary.segment.rename", {}));

    expect(outcome).toMatchObject({ code: "internal", ok: false });
    // And the refusal is said, once, with the fix: a row's handler reads no result.
    expect(reported).toHaveBeenCalledOnce();
    expect(reported.mock.calls[0]?.[0]).toContain("studio.itinerary.segment.rename");
  });
});

describe("the peer-name seam", () => {
  /**
   * Reads a name for one id, through the seam, so a test can see what arrived.
   *
   * The testid is per-case: this file registers no `cleanup`, so a second render lands beside
   * the first in one document and a shared id would match both.
   */
  const Named = ({
    organizationId,
    testId,
  }: {
    readonly organizationId: string | null;
    readonly testId: string;
  }) => <span data-testid={testId}>{useStudioPeerName(organizationId)("u_1") ?? "no name"}</span>;

  it("answers null with no host binding, which every caller reads as initials", () => {
    // The absence a studio with no directory of people meets. It is a resolver answering null
    // rather than an absent seam, so a surface asks one way and never branches on whether a
    // host supplied one.
    render(<Named organizationId="org_1" testId="unbound" />);

    expect(screen.getByTestId("unbound").textContent).toBe("no name");
  });

  it("hands the organization to the host's binding", () => {
    // The seam is a FACTORY over the organization, because the answer is per-organization and
    // the host cannot know which one in advance: the active resource lives in the studio's
    // own store, which the host creates. A seam that resolved once would name a peer from
    // whichever organization happened to be open when it was bound.
    const asked: (string | null)[] = [];

    render(
      <StudioProvider
        behavior={{
          resolvePeerName: (organizationId) => {
            asked.push(organizationId);

            return (userId) => `${userId}@${organizationId}`;
          },
        }}
      >
        <Named organizationId="org_1" testId="bound" />
      </StudioProvider>,
    );

    expect(asked).toEqual(["org_1"]);
    expect(screen.getByTestId("bound").textContent).toBe("u_1@org_1");
  });
});

describe("the provider's capability set", () => {
  it("answers what the surface holds and refuses what it does not", () => {
    const { result } = renderHook(
      () => ({ editor: useCapability("editor"), embedding: useCapability("embedding") }),
      { wrapper: wrapper(null, ["editor"]) },
    );

    expect(result.current).toEqual({ editor: true, embedding: false });
  });

  it("keeps the same Set across renders when the MEMBERS have not changed", () => {
    // A studio derives its capabilities from a membership role and re-derives them on every
    // render of whatever owns them. A fresh Set per render would re-render every action hook
    // in the tree over a value that did not change, which is exactly the cost this entry point
    // is supposed to remove rather than add.
    const seen: ReadonlySet<ToolCapability>[] = [];
    const Probe = () => {
      seen.push(useStudioContext().capabilities);

      return null;
    };

    const { rerender } = render(
      <StudioProvider data={{ capabilities: ["editor", "authenticated"] }}>
        <Probe />
      </StudioProvider>,
    );
    rerender(
      <StudioProvider data={{ capabilities: ["authenticated", "editor"] }}>
        <Probe />
      </StudioProvider>,
    );

    expect(seen).toHaveLength(2);
    expect(seen[0]).toBe(seen[1]);
  });
});

describe("useStudioDispatchUnsafe", () => {
  it("routes through the bus and returns its result", async () => {
    const { bus, calls } = fakeBus();
    const { result } = renderHook(() => useStudioDispatchUnsafe(), { wrapper: wrapper(bus) });

    const outcome = await act(() =>
      result.current.dispatch("studio.itinerary.export.open", { a: 1 }),
    );

    expect(outcome).toMatchObject({ ok: true });
    expect(calls).toEqual([{ input: { a: 1 }, name: "studio.itinerary.export.open" }]);
  });

  it("does not reject when the bus reports a failure", async () => {
    const { bus } = fakeBus(() => ({ code: "conflict", error: "stale", ok: false }));
    const { result } = renderHook(() => useStudioDispatchUnsafe(), { wrapper: wrapper(bus) });

    await expect(
      act(() => result.current.dispatch("studio.itinerary.segment.remove", {})),
    ).resolves.toMatchObject({ code: "conflict", ok: false });
  });
});

describe("useStudioStore", () => {
  it("re-renders on the slice it selected and not on an unrelated write", () => {
    // A hand-rolled emitter rather than a zustand store, deliberately: `ReadableStore` is
    // structural so a consumer driving these hooks from their own state library satisfies it
    // by having the two methods. Testing against the one store the studio happens to use would
    // assert nothing about that.
    const store = minimalStore({ a: 0, b: 0 });
    let renders = 0;
    const Probe = () => {
      renders += 1;
      const a = useStudioStore(store, (s) => s.a, 0);

      return <span>{a}</span>;
    };

    render(<Probe />);
    expect(renders).toBe(1);

    act(() => store.setState({ b: 1 }));
    expect(renders).toBe(1);

    act(() => store.setState({ a: 1 }));
    expect(renders).toBe(2);
    expect(screen.getByText("1")).toBeTruthy();
  });

  it("returns the fallback with no store at all", () => {
    const { result } = renderHook(() => useStudioStore(null, (s: { a: number }) => s.a, 7));

    expect(result.current).toBe(7);
  });
});

/**
 * useStudioAppOrigin is the one origin every link that leaves the tab is built from. Its
 * default is what makes the zero-config case correct (a studio and a viewer served together),
 * and the provider's value is what makes the split case correct without a call site knowing
 * which deployment it is in.
 */
test("the app origin falls back to the window's own, and the provider's value wins", () => {
  const bare = renderHook(() => useStudioAppOrigin());
  expect(bare.result.current).toBe(window.location.origin);

  const { result } = renderHook(() => useStudioAppOrigin(), {
    wrapper: ({ children }) => (
      <StudioProvider behavior={{ appOrigin: "https://app.mountaya.com" }}>
        {children}
      </StudioProvider>
    ),
  });

  expect(result.current).toBe("https://app.mountaya.com");
  // The default is not merely "some string": a call site reaching for window.location itself is
  // the mistake this replaces, so the two must be distinguishable in a test that has both.
  expect(result.current).not.toBe(window.location.origin);
});
