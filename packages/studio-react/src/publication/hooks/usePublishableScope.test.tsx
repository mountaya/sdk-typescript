// @vitest-environment happy-dom

import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, test } from "vite-plus/test";

import {
  type StudioOrganizations,
  StudioOrganizationsProvider,
} from "../../headless/providers/organizations.js";
import { usePublishableScope } from "./usePublishableScope.js";

/**
 * A host roster that files personal resources under a shared root organization, which is the
 * third spelling of "personal" and the one only the host's own predicate knows.
 */
const organizations: StudioOrganizations = {
  isPersonalScope: (id) => id === null || id === undefined || id === "org-root",
  readable: { isPending: false, options: [] },
  writable: {
    defaultOrganizationId: "org-1",
    options: [{ id: "org-1", label: "Alps", role: "contributor" }],
    writableOrgIds: new Set(["org-1"]),
  },
};

const wrapper = ({ children }: { children: ReactNode }) => (
  <StudioOrganizationsProvider organizations={organizations}>
    {children}
  </StudioOrganizationsProvider>
);

test("the gate asks the host's own predicate, so a host's root organization is personal", () => {
  const { result } = renderHook(() => usePublishableScope("org-root"), { wrapper });

  // The studio's defined absence would read "org-root" as a real organization; only the roster
  // the host mounted knows it is where personal resources are filed.
  expect(result.current).toBe(false);
});

test("a real organization under the host's roster can produce published output", () => {
  const { result } = renderHook(() => usePublishableScope("org-1"), { wrapper });

  expect(result.current).toBe(true);
});

test("with no roster mounted, only an absent owner is refused", () => {
  const absent = renderHook(() => usePublishableScope(null));
  const loading = renderHook(() => usePublishableScope(""));
  const owned = renderHook(() => usePublishableScope("org-root"));

  expect(absent.result.current).toBe(false);
  expect(loading.result.current).toBe(false);
  expect(owned.result.current).toBe(true);
});
