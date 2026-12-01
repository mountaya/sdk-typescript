// @vitest-environment happy-dom

import { cleanup, render, renderHook, screen } from "@testing-library/react";
import { memo, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { ToolResult } from "@mountaya/studio";

import {
  type StudioBillingGate,
  StudioBillingGateProvider,
  type StudioBillingGateSeam,
  useStudioBillingGate,
} from "./billingGate.js";

/**
 * The billing gate seam: a host's answer per organization, and with no host a gate that places
 * no prompt and takes no refusal.
 */

afterEach(cleanup);

/** Refuses anything but `false`, so a probe that stopped being false fails to compile. */
const refuted = <T extends false>(_probe: T): void => {};

/** Requires `true`, so a positive control cannot go vacuous. */
const held = <T extends true>(_probe: T): void => {};

const refusal: ToolResult = { code: "limit-reached", error: "ceiling reached", ok: false };

describe("with no provider", () => {
  it.each([
    ["an organization", "org-1"],
    ["the personal scope", null],
  ])("%s gets a gate that shows no prompt", (_what, organizationId) => {
    const gate = renderHook(() => useStudioBillingGate(organizationId)).result.current;

    expect(gate.limitPrompt).toBeUndefined();
    expect(gate.publicationPrompt).toBeUndefined();
  });

  it("takes no refusal: it answers false and never retries", () => {
    const retry = vi.fn();
    const gate = renderHook(() => useStudioBillingGate("org-1")).result.current;

    expect(gate.handleRefusal(refusal, retry, "itinerary")).toBe(false);
    expect(retry).not.toHaveBeenCalled();
  });

  it("answers one gate for every organization and every render", () => {
    const hook = renderHook(
      (organizationId: string | null) => useStudioBillingGate(organizationId),
      {
        initialProps: "org-1" as string | null,
      },
    );
    const first = hook.result.current;

    hook.rerender("org-2");
    expect(hook.result.current).toBe(first);
    hook.rerender(null);
    expect(hook.result.current).toBe(first);
  });
});

describe("the gate's members", () => {
  it("holds no create back on the host's word and asks no payment method of it", () => {
    // Whether a create is held before it is attempted is the studio's own reading of the
    // viewer: the host words a prompt where one is held, and has no member that holds anything
    // back or offers a payment method. The controls keep the probes from going vacuous.
    held<"limitPrompt" extends keyof StudioBillingGate ? true : false>(true);
    held<"publicationPrompt" extends keyof StudioBillingGate ? true : false>(true);
    refuted<"blockedReason" extends keyof StudioBillingGate ? true : false>(false);
    refuted<"paymentPrompt" extends keyof StudioBillingGate ? true : false>(false);

    const gate = renderHook(() => useStudioBillingGate("org-1")).result.current;
    expect(Object.keys(gate)).toEqual(["handleRefusal"]);
  });
});

describe("with a host's seam", () => {
  const gateFor = (organizationId: string | null): StudioBillingGate => ({
    handleRefusal: () => true,
    limitPrompt: organizationId === null ? undefined : `${organizationId} is at its ceiling`,
  });

  const under =
    (seam: StudioBillingGateSeam) =>
    ({ children }: { children: ReactNode }) => (
      <StudioBillingGateProvider seam={seam}>{children}</StudioBillingGateProvider>
    );

  it("hands the seam the organization asked for, the personal scope's null included", () => {
    const seam = vi.fn(gateFor);

    renderHook(() => useStudioBillingGate("org-7"), { wrapper: under(seam) });
    renderHook(() => useStudioBillingGate(null), { wrapper: under(seam) });

    expect(seam.mock.calls).toEqual([["org-7"], [null]]);
  });

  it("answers the seam's own gate, unchanged", () => {
    const gate = gateFor("org-7");
    const hook = renderHook(() => useStudioBillingGate("org-7"), { wrapper: under(() => gate) });

    expect(hook.result.current).toBe(gate);
    expect(hook.result.current.limitPrompt).toBe("org-7 is at its ceiling");
    expect(hook.result.current.handleRefusal(refusal, () => {}, "itinerary")).toBe(true);
  });

  it("a seam written over the host's own state answers anew under a memoized surface", () => {
    // The provider hands on the function it is given and holds none. A host whose seam closes
    // over its own state hands a new function when that state moves, and a surface that reads
    // the gate renders again for it, a memoized one included: held behind one stable function,
    // the surface would go on drawing the prompt of the render before.
    const LimitPrompt = memo(() => (
      <span data-testid="prompt">{useStudioBillingGate("org-7").limitPrompt ?? "none"}</span>
    ));
    const Host = ({ atCeiling }: { readonly atCeiling: boolean }) => (
      <StudioBillingGateProvider
        seam={() => ({
          handleRefusal: () => false,
          limitPrompt: atCeiling ? "org-7 is at its ceiling" : undefined,
        })}
      >
        <LimitPrompt />
      </StudioBillingGateProvider>
    );

    const view = render(<Host atCeiling={false} />);
    expect(screen.getByTestId("prompt").textContent).toBe("none");

    view.rerender(<Host atCeiling />);
    expect(screen.getByTestId("prompt").textContent).toBe("org-7 is at its ceiling");
  });

  it("a seam declared once renders no surface of its own accord", () => {
    // The other half of the same statement: with one function for every render of the host, a
    // memoized surface that reads the gate renders once.
    let renders = 0;
    const Counted = memo(() => {
      renders += 1;
      useStudioBillingGate("org-7");

      return null;
    });
    const seam: StudioBillingGateSeam = () => gateFor("org-7");
    const Host = ({ tick }: { readonly tick: number }) => (
      <StudioBillingGateProvider seam={seam}>
        <Counted />
        <span>{tick}</span>
      </StudioBillingGateProvider>
    );

    const view = render(<Host tick={0} />);
    view.rerender(<Host tick={1} />);

    expect(renders).toBe(1);
  });

  it("an inner provider's seam answers for its subtree", () => {
    const outer = gateFor("outer");
    const inner = gateFor("inner");
    const hook = renderHook(() => useStudioBillingGate("org-7"), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <StudioBillingGateProvider seam={() => outer}>
          <StudioBillingGateProvider seam={() => inner}>{children}</StudioBillingGateProvider>
        </StudioBillingGateProvider>
      ),
    });

    expect(hook.result.current).toBe(inner);
  });
});
