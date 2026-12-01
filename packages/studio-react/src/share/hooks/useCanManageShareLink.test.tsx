// @vitest-environment happy-dom

import { renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { useCanManageShareLink } from "./useCanManageShareLink.js";

// The hook folds two sources: who is reading, from the viewer seam, and the writable-organization
// set off the organization roster. Both are stubbed so the predicate itself is what is under test:
// it mirrors the server's rule (a write role in the owning organization, or the author of a
// personal resource), and a divergence puts two destructive buttons in front of a caller the API
// answers 403 for.
const state = vi.hoisted(() => ({
  userId: "user-me" as string | null,
  writableOrgIds: new Set<string>(),
}));

// ONE override on this specifier, and partial rather than whole. Two `vi.mock` calls on one
// module keep only the LAST, so a second block adding a name silently discards the first; and a
// total mock lists everything the entry exports TODAY, so an export added later is absent.
vi.mock("../../headless/hooks/useStudioUserId.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useStudioUserId.js")>()),
  useStudioUserId: () => state.userId,
}));

vi.mock("../../headless/providers/organizations.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/providers/organizations.js")>()),
  useStudioOrganizations: () => ({
    isPersonalScope: (id: string | null) => id === null,
    readable: { isPending: false, options: [] },
    writable: {
      defaultOrganizationId: null,
      options: [],
      writableOrgIds: state.writableOrgIds,
    },
  }),
}));

const render = (owner: { createdById: string; organizationId: string | null } | null) =>
  renderHook(() => useCanManageShareLink(owner));

afterEach(() => {
  state.userId = "user-me";
  state.writableOrgIds = new Set<string>();
  vi.clearAllMocks();
});

test("a still-loading record resolves false rather than flickering the controls in", () => {
  state.writableOrgIds = new Set(["org-team"]);

  expect(render(null).result.current).toBe(false);
});

test("the author of an organization's itinerary may not manage its link without a write role", () => {
  // The organization keeps the itinerary and its link: an author who left it, or whose role there
  // reads only, holds nothing more than any other reader.
  const { result } = render({ createdById: "user-me", organizationId: "org-team" });

  expect(result.current).toBe(false);
});

test("the author of an organization's itinerary manages its link through a write role", () => {
  state.writableOrgIds = new Set(["org-team"]);

  const { result } = render({ createdById: "user-me", organizationId: "org-team" });

  expect(result.current).toBe(true);
});

test("a write role in the owning organization may manage a colleague's link", () => {
  state.writableOrgIds = new Set(["org-team"]);

  const { result } = render({ createdById: "user-colleague", organizationId: "org-team" });

  expect(result.current).toBe(true);
});

test("a viewer in the owning organization may not: minting, resetting and revoking alike", () => {
  // The server gates every verb of a link on the edit grant: a link hands the itinerary out,
  // and rotating breaks every URL already sent. A viewer holds no writable organization id, so
  // they may neither hand out a link nor invalidate one.
  state.writableOrgIds = new Set();

  const { result } = render({ createdById: "user-colleague", organizationId: "org-team" });

  expect(result.current).toBe(false);
});

test("a writer elsewhere may not manage a personal resource's link", () => {
  // A personal itinerary reads `organizationId` null, and no organization role reaches it:
  // a write role in every organization the viewer holds leaves its author the only manager.
  state.writableOrgIds = new Set(["org-team"]);

  const { result } = render({ createdById: "user-someone-else", organizationId: null });

  expect(result.current).toBe(false);
});

test("the author of a personal resource may still manage its link, which there means disabling it", () => {
  // Minting and resetting are refused for a personal resource whoever asks. That is the
  // resource's scope, which the dialog reads for itself; what this answers is the
  // capability, and the author keeps it so a link made before that rule can be cleared.
  state.writableOrgIds = new Set(["org-team"]);

  const { result } = render({ createdById: "user-me", organizationId: null });

  expect(result.current).toBe(true);
});

test("a signed-out visitor may not manage anything", () => {
  state.userId = null;

  expect(render({ createdById: "user-me", organizationId: "org-team" }).result.current).toBe(false);
  expect(render({ createdById: "user-me", organizationId: null }).result.current).toBe(false);
});
