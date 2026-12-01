import { describe, expect, it } from "vite-plus/test";

import type { RestSchema } from "@mountaya/client";

import type { StudioToolInputs } from "../../bus/contracts/studioTools.js";
import {
  DESCRIPTION_MAX_LENGTH,
  DISPLAY_NAME_MAX_LENGTH,
  DISPLAY_NAME_MIN_LENGTH,
} from "../../edit/rules/draftMetadata.js";
import {
  canDeleteCollection,
  canEditCollection,
  canEditCollectionMetadata,
  collectionCreateScope,
  collectionFormSchema,
} from "./collections.js";

/**
 * The two gates, held against every role rather than against the two that were on someone's mind.
 *
 * The list is spelled out because it is the CONTRACT's union: a role added to the platform with
 * no answer here defaults to whatever `Set.has` says, which is "refused": a silently
 * unreachable action rather than an error. Failing to compile is the outcome worth having, and
 * the annotation is what produces it.
 */
const ROLES: readonly RestSchema.OrganizationRole[] = ["owner", "admin", "contributor", "viewer"];

describe("canEditCollection", () => {
  it("admits everyone who may write, and refuses the reader", () => {
    expect(ROLES.filter(canEditCollection)).toEqual(["owner", "admin", "contributor"]);
  });
});

describe("canEditCollectionMetadata", () => {
  it("is narrower than contributing: a contributor fills a folder and cannot rename it", () => {
    // The distinction the two predicates exist for. Collapsing them would let a contributor
    // delete a colleague's collection from the UI and meet a 403 they had no way to anticipate.
    expect(canEditCollection("contributor")).toBe(true);
    expect(canEditCollectionMetadata("contributor", false)).toBe(false);
  });

  it("lets the author through on any write role, which is what makes a personal folder manageable", () => {
    // A personal collection reports "owner" on the wire, but the author arm is the one that
    // matters for a folder created inside an organization the author only contributes to.
    expect(ROLES.filter((role) => canEditCollectionMetadata(role, true))).toEqual([
      "owner",
      "admin",
      "contributor",
    ]);
  });

  it("refuses the author who no longer holds a write role, as the contract does", () => {
    // Authorship is ON TOP of a write role, never instead of one: the contract asks for a write
    // role, and then either authorship or owner/admin, and answers a member whose role is
    // read-only with a 403. Offering a demoted author the rename would be offering a refusal.
    expect(canEditCollectionMetadata("viewer", true)).toBe(false);
    expect(canDeleteCollection("viewer", true)).toBe(false);
  });

  it("otherwise admits only owner and admin", () => {
    expect(ROLES.filter((role) => canEditCollectionMetadata(role, false))).toEqual([
      "owner",
      "admin",
    ]);
  });
});

describe("canDeleteCollection", () => {
  it("is the metadata gate itself, not a copy of it", () => {
    // Identity rather than equivalence: the platform runs one authorization for both, so two
    // implementations agreeing today is not the property worth holding.
    expect(canDeleteCollection).toBe(canEditCollectionMetadata);
  });
});

describe("collectionFormSchema", () => {
  it("accepts a valid create/edit payload", () => {
    expect(
      collectionFormSchema.safeParse({
        description: "A handful of alpine classics",
        isPrivate: true,
        name: "Alpine Classics",
      }).success,
    ).toBe(true);
  });

  it("trims the name and description before applying the bounds", () => {
    const result = collectionFormSchema.safeParse({
      description: "  spaced  ",
      isPrivate: false,
      name: "  Trail set  ",
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.name).toBe("Trail set");
      expect(result.data.description).toBe("spaced");
    }
  });

  it("rejects a name that is too short once trimmed", () => {
    expect(
      collectionFormSchema.safeParse({ description: "", isPrivate: true, name: " a " }).success,
    ).toBe(false);
  });

  it("accepts a name at the minimum and at the maximum length", () => {
    for (const length of [DISPLAY_NAME_MIN_LENGTH, DISPLAY_NAME_MAX_LENGTH]) {
      expect(
        collectionFormSchema.safeParse({
          description: "",
          isPrivate: false,
          name: "x".repeat(length),
        }).success,
      ).toBe(true);
    }
  });

  it("rejects a name longer than the maximum", () => {
    expect(
      collectionFormSchema.safeParse({
        description: "",
        isPrivate: true,
        name: "x".repeat(DISPLAY_NAME_MAX_LENGTH + 1),
      }).success,
    ).toBe(false);
  });

  it("accepts an empty description and rejects one over the maximum", () => {
    expect(
      collectionFormSchema.safeParse({ description: "", isPrivate: true, name: "Valid name" })
        .success,
    ).toBe(true);
    expect(
      collectionFormSchema.safeParse({
        description: "x".repeat(DESCRIPTION_MAX_LENGTH + 1),
        isPrivate: false,
        name: "Valid name",
      }).success,
    ).toBe(false);
  });

  it("requires the privacy flag", () => {
    // Absent rather than false: a form that never rendered the control would otherwise create a
    // public collection while looking like it made a deliberate choice.
    expect(collectionFormSchema.safeParse({ description: "", name: "Valid name" }).success).toBe(
      false,
    );
  });
});

describe("collectionCreateScope", () => {
  /** A host whose reader's own scope is the organization `org-root`, as well as no id at all. */
  const isPersonalScope = (organizationId: string | null | undefined): boolean =>
    organizationId === null || organizationId === undefined || organizationId === "org-root";

  it("spells the personal scope as the absent key, however the record names it", () => {
    // The wire has one spelling for the reader's own scope on a create: no `organization_id`.
    expect(collectionCreateScope(null, isPersonalScope)).toBeUndefined();
    expect(collectionCreateScope(undefined, isPersonalScope)).toBeUndefined();
    // A record of personal content may carry the root organization's real id.
    expect(collectionCreateScope("org-root", isPersonalScope)).toBeUndefined();
  });

  it("names an organization the host does not read as the reader's own", () => {
    expect(collectionCreateScope("org-7", isPersonalScope)).toBe("org-7");
  });

  it("answers what `studio.collection.create` takes as its `organizationId`", () => {
    const scoped: StudioToolInputs["studio.collection.create"] = {
      isPrivate: true,
      name: "Alps",
      organizationId: collectionCreateScope("org-7", isPersonalScope),
    };

    expect(scoped.organizationId).toBe("org-7");
  });
});
