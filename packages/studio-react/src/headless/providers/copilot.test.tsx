// @vitest-environment happy-dom

import { cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  StudioCopilotProvider,
  type StudioCopilotSeam,
  useCopilotAvailability,
  useCopilotModelLine,
  useCopilotSetupAction,
  useCopilotWithheldNotice,
} from "./copilot.js";

/**
 * The co-pilot seam: what a host answers per organization, each member read by its own hook,
 * and with no host a co-pilot that is settled, unavailable and silent.
 */

afterEach(cleanup);

describe("with no provider", () => {
  it("the availability is settled and all false", () => {
    expect(renderHook(() => useCopilotAvailability("org-1")).result.current).toEqual({
      canConfigure: false,
      configured: false,
      loading: false,
      notConfigured: false,
      writable: false,
    });
  });

  it("there is no model line, no withheld notice and no setup action", () => {
    expect(renderHook(() => useCopilotModelLine("org-1")).result.current).toBeNull();
    expect(renderHook(() => useCopilotWithheldNotice("org-1")).result.current).toBeNull();
    expect(renderHook(() => useCopilotSetupAction("org-1")).result.current).toBeNull();
  });

  it("the availability keeps its identity across renders and organizations", () => {
    const hook = renderHook(
      (organizationId: string | undefined) => useCopilotAvailability(organizationId),
      { initialProps: "org-1" as string | undefined },
    );
    const first = hook.result.current;

    hook.rerender(undefined);

    expect(hook.result.current).toBe(first);
  });
});

describe("with a host's seam", () => {
  const availability = {
    canConfigure: true,
    configured: true,
    loading: false,
    notConfigured: false,
    writable: true,
  };
  const answer = {
    availability,
    modelLine: "Claude, via the organization's key",
    withheldNotice: "The co-pilot is not part of this organization's agreement.",
    setupAction: "Add a key",
  };

  const under =
    (seam: StudioCopilotSeam) =>
    ({ children }: { children: ReactNode }) => (
      <StudioCopilotProvider seam={seam}>{children}</StudioCopilotProvider>
    );

  it("each hook reads its own member of the seam's answer", () => {
    const wrapper = under(() => answer);

    expect(renderHook(() => useCopilotAvailability("org-1"), { wrapper }).result.current).toBe(
      availability,
    );
    expect(renderHook(() => useCopilotModelLine("org-1"), { wrapper }).result.current).toBe(
      "Claude, via the organization's key",
    );
    expect(renderHook(() => useCopilotWithheldNotice("org-1"), { wrapper }).result.current).toBe(
      "The co-pilot is not part of this organization's agreement.",
    );
    expect(renderHook(() => useCopilotSetupAction("org-1"), { wrapper }).result.current).toBe(
      "Add a key",
    );
  });

  it("each hook asks the seam for the organization it was handed, an absent one included", () => {
    const seam = vi.fn<StudioCopilotSeam>(() => answer);
    const wrapper = under(seam);

    renderHook(() => useCopilotAvailability("org-a"), { wrapper });
    renderHook(() => useCopilotModelLine("org-b"), { wrapper });
    renderHook(() => useCopilotWithheldNotice("org-c"), { wrapper });
    renderHook(() => useCopilotSetupAction(undefined), { wrapper });

    expect(seam.mock.calls).toEqual([["org-a"], ["org-b"], ["org-c"], [undefined]]);
  });

  it("answers per organization: one organization's withheld notice is not another's", () => {
    const seam: StudioCopilotSeam = (organizationId) => ({
      ...answer,
      withheldNotice:
        organizationId === "org-without"
          ? "The co-pilot is not part of this organization's agreement."
          : null,
    });
    const wrapper = under(seam);

    expect(
      renderHook(() => useCopilotWithheldNotice("org-without"), { wrapper }).result.current,
    ).toBe("The co-pilot is not part of this organization's agreement.");
    expect(
      renderHook(() => useCopilotWithheldNotice("org-with"), { wrapper }).result.current,
    ).toBeNull();
  });
});
