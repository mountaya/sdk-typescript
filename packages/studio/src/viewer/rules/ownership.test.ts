import { describe, expect, it } from "vite-plus/test";

import { makeItinerary } from "../../../test/itineraryTestHelpers.js";
import { createUiStore } from "../../chrome/stores/uiStore.js";
import { fakeViewer } from "../../testing/studio.js";
import { canEditItinerary, canEditOwnedResource, refuseUngrantedItinerary } from "./ownership.js";
import type { StudioScopeSeam, StudioWriteRefusal } from "./scope.js";

/** The organizations the viewer holds a write role in. */
const writableOrganizationIds: ReadonlySet<string> = new Set(["org-write"]);

describe("canEditOwnedResource", () => {
  it.each([
    [
      "a writer in the owning organization",
      { createdById: "you", organizationId: "org-write" },
      "me",
      true,
    ],
    [
      "the creator, holding a write role in the owning organization",
      { createdById: "me", organizationId: "org-write" },
      "me",
      true,
    ],
    [
      "the creator, reading only in the owning organization",
      { createdById: "me", organizationId: "org-read" },
      "me",
      false,
    ],
    [
      "a reader in the owning organization",
      { createdById: "you", organizationId: "org-read" },
      "me",
      false,
    ],
    ["the creator of a personal resource", { createdById: "me", organizationId: null }, "me", true],
    [
      "the creator of a personal resource with no organization field",
      { createdById: "me", organizationId: undefined },
      "me",
      true,
    ],
    [
      "anyone else, on a personal resource",
      { createdById: "you", organizationId: null },
      "me",
      false,
    ],
    ["a signed-out viewer", { createdById: "you", organizationId: "org-read" }, null, false],
    [
      "a writer, when the creator is gone",
      { createdById: null, organizationId: "org-write" },
      "me",
      true,
    ],
  ] as const)(
    "answers %s as the platform's write grant does",
    (_who, resource, userId, expected) => {
      // An organization's resource is the write roles' in it, whoever created it, and a personal
      // resource, which has no owning organization, is its creator's.
      expect(canEditOwnedResource(resource, userId, writableOrganizationIds)).toBe(expected);
    },
  );

  it("refuses the creator of an organization's resource who holds no role there", () => {
    // The creator of a resource kept by an organization they left holds nothing in it: the
    // organization keeps the resource and its write roles edit it.
    const resource = { createdById: "me", organizationId: "org-left" };

    expect(canEditOwnedResource(resource, "me", new Set())).toBe(false);
    expect(canEditOwnedResource(resource, "me", writableOrganizationIds)).toBe(false);
    expect(canEditOwnedResource(resource, "me", new Set(["org-left"]))).toBe(true);
  });

  it("answers a personal resource by its creator alone, whatever roles the viewer holds", () => {
    const resource = { createdById: "you", organizationId: null };

    expect(canEditOwnedResource(resource, "me", new Set(["org-write", "org-other"]))).toBe(false);
    expect(canEditOwnedResource(resource, "you", new Set())).toBe(true);
  });

  it.each([
    ["null", null],
    ["undefined", undefined],
  ] as const)(
    "grants no authorship when the creator is %s, a signed-out viewer included",
    (_label, absent) => {
      // An absent creator grants no authorship: two absent ids are not the same user, so a
      // signed-out viewer (an absent `userId`) is no more its author than anyone else. With no
      // owning organization either, nobody may edit it.
      const resource = { createdById: absent, organizationId: absent };

      expect(canEditOwnedResource(resource, absent, writableOrganizationIds)).toBe(false);
      expect(canEditOwnedResource(resource, null, new Set())).toBe(false);
      expect(canEditOwnedResource(resource, "me", writableOrganizationIds)).toBe(false);
    },
  );

  it("refuses an organization the viewer only reads, whoever created the resource", () => {
    expect(
      canEditOwnedResource({ createdById: "you", organizationId: "org-read" }, "me", new Set()),
    ).toBe(false);
  });
});

/** A host whose `org-lapsed` holds no Map Studio, and whose personal space keeps itineraries. */
const writeRefusal = (
  _resource: "collection" | "itinerary" | "zone",
  organizationId: string | null | undefined,
): StudioWriteRefusal | null => (organizationId === "org-lapsed" ? "agreement" : null);

describe("canEditItinerary", () => {
  it.each([
    ["a writer in an organization that holds Map Studio", "you", "org-write", true],
    ["a reader in an organization that holds Map Studio", "you", "org-read", false],
    ["a writer in an organization whose agreement lapsed", "you", "org-lapsed", false],
    ["the author of a personal itinerary", "me", null, true],
    ["anyone else, on a personal itinerary", "you", null, false],
  ] as const)("answers %s", (_who, createdById, organizationId, expected) => {
    // Both facts the platform asks of an itinerary write: the write grant, and a scope that
    // takes the write.
    const writable = new Set(["org-write", "org-lapsed"]);

    expect(canEditItinerary({ createdById, organizationId }, "me", writable, writeRefusal)).toBe(
      expected,
    );
  });

  it("answers by the grant alone for a host that states no refusal", () => {
    const writable = new Set(["org-lapsed"]);

    expect(
      canEditItinerary({ createdById: "you", organizationId: "org-lapsed" }, "me", writable),
    ).toBe(true);
    expect(
      canEditItinerary({ createdById: "you", organizationId: "org-read" }, "me", writable),
    ).toBe(false);
  });

  it("asks the scope about an itinerary write", () => {
    const asked: string[] = [];
    const refusal: NonNullable<StudioScopeSeam["writeRefusal"]> = (resource) => {
      asked.push(resource);

      return null;
    };

    canEditItinerary(
      { createdById: "you", organizationId: "org-write" },
      "me",
      writableOrganizationIds,
      refusal,
    );

    expect(asked).toEqual(["itinerary"]);
  });
});

describe("refuseUngrantedItinerary", () => {
  /** A context whose open itinerary is `itin-1`, owned as stated, read by `me`. */
  const contextOf = (
    owner: { readonly createdById: string; readonly organizationId: string | null },
    writable: StudioScopeSeam["writable"],
  ) => {
    const ui = createUiStore();
    ui.getState().setActiveItinerary({
      ...makeItinerary(),
      created_by: { id: owner.createdById },
      organization_id: owner.organizationId,
    });
    const viewer = fakeViewer();
    viewer.setUserId("me");

    return {
      scope: { isPersonalScope: (id: string | null | undefined) => id == null, writable },
      ui,
      viewer,
    };
  };

  it("refuses a reader who holds no write role in the organization that owns the open itinerary", () => {
    const ctx = contextOf(
      { createdById: "you", organizationId: "org-read" },
      { writableOrgIds: new Set(["org-write"]) },
    );

    expect(refuseUngrantedItinerary(ctx, "itin-1")).toMatchObject({
      code: "forbidden",
      error: expect.stringContaining("org-read"),
      ok: false,
    });
  });

  it("refuses a personal itinerary to anyone but its author", () => {
    const ctx = contextOf(
      { createdById: "you", organizationId: null },
      {
        writableOrgIds: new Set(["org-write"]),
      },
    );

    expect(refuseUngrantedItinerary(ctx, "itin-1")).toMatchObject({
      code: "forbidden",
      error: expect.stringContaining("personal"),
      ok: false,
    });
  });

  it("takes a writer of the owning organization and the author of a personal itinerary", () => {
    const writer = contextOf(
      { createdById: "you", organizationId: "org-write" },
      { writableOrgIds: new Set(["org-write"]) },
    );
    const author = contextOf(
      { createdById: "me", organizationId: null },
      {
        writableOrgIds: new Set(),
      },
    );

    expect(refuseUngrantedItinerary(writer, "itin-1")).toBeNull();
    expect(refuseUngrantedItinerary(author, "itin-1")).toBeNull();
  });

  it("judges only the open itinerary, and only where the scope states the reader's roles", () => {
    const viewerOfOpen = contextOf(
      { createdById: "you", organizationId: "org-read" },
      { writableOrgIds: new Set() },
    );
    const rolesUnstated = contextOf({ createdById: "you", organizationId: "org-read" }, undefined);

    // Another itinerary is the API's to judge, and so is a reader whose roles nobody states.
    expect(refuseUngrantedItinerary(viewerOfOpen, "itin-other")).toBeNull();
    expect(refuseUngrantedItinerary(rolesUnstated, "itin-1")).toBeNull();
  });
});
