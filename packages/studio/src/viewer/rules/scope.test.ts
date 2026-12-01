import { expect, test } from "vite-plus/test";

import { fakeStudioUrlSeam } from "../../testing/urlSeam.js";
import {
  activeStudioScope,
  defaultStudioScope,
  isPublishableScope,
  requireWritableScope,
  type StudioScopeSeam,
  type StudioWriteRefusal,
  type StudioWriteResource,
} from "./scope.js";

const ROOT = "root-org";

/**
 * hostIsPersonalScope is a host predicate for a product that files personal resources under a
 * shared root organization. The empty-string case below only means something against a predicate
 * of exactly this shape, which answers `false` for `""`.
 */
const hostIsPersonalScope = (organizationId: string | null | undefined): boolean =>
  organizationId === null || organizationId === undefined || organizationId === ROOT;

// One predicate covers every published output and both resources, so each case is stated once.
// The rule is a property of the ORGANIZATION (is there one to publish under), which is why neither
// the verb nor the resource kind enters it.

test("a resource owned by a real organization can produce published output", () => {
  expect(isPublishableScope("org-1", hostIsPersonalScope)).toBe(true);
});

test("a personal resource is refused: the root organization publishes nothing", () => {
  expect(isPublishableScope(ROOT, hostIsPersonalScope)).toBe(false);
});

test("a resource with no owning organization is refused", () => {
  expect(isPublishableScope(null, hostIsPersonalScope)).toBe(false);
});

test("an owner the caller cannot name yet is refused", () => {
  // The surface-side reading of `undefined`: a record still loading is offered nothing. The tool
  // handlers read the same `undefined` as "never refuse", and both readings are deliberate.
  expect(isPublishableScope(undefined, hostIsPersonalScope)).toBe(false);
});

test("the empty string is not an organization", () => {
  // The case the `Boolean` guard exists for, and the one the host predicate cannot answer on its
  // own: `""` is neither null, nor undefined, nor the root id, so the predicate reads it as a real
  // organization. A surface holds `""` while the record carrying `organization_id` is loading, so
  // without the guard a resource would be offered publish, download and share for the length of
  // its own fetch.
  expect(hostIsPersonalScope("")).toBe(false);
  expect(isPublishableScope("", hostIsPersonalScope)).toBe(false);
});

test("under the studio's defined absence, a real organization still qualifies", () => {
  // A host with no shared root answers false for every real id, which is the reading a
  // personal-content model already has. An unset root must not fail the gate closed for everyone.
  expect(isPublishableScope("org-1", defaultStudioScope.isPersonalScope)).toBe(true);
  expect(isPublishableScope(null, defaultStudioScope.isPersonalScope)).toBe(false);
  expect(isPublishableScope(undefined, defaultStudioScope.isPersonalScope)).toBe(false);
});

/**
 * hostScope is the scope seam of a host whose personal space holds itineraries and collections
 * and no zone, and where `org-lapsed` is an organization whose agreement does not include Map
 * Studio. `org-1` takes every write.
 */
const hostScope: StudioScopeSeam = {
  isPersonalScope: hostIsPersonalScope,
  writeRefusal: (resource, organizationId) => {
    if (hostIsPersonalScope(organizationId)) {
      return resource === "zone" ? "personal" : null;
    }

    return organizationId === "org-lapsed" ? "agreement" : null;
  },
};

const RESOURCES: readonly StudioWriteResource[] = ["collection", "itinerary", "zone"];

test("a scope the host refuses a write in answers the code its reason names", () => {
  // The whole matrix, so a refusal is never answered under the other reason's code.
  const expected: Record<string, Record<StudioWriteResource, string | null>> = {
    "": { collection: null, itinerary: null, zone: "forbidden" },
    "org-1": { collection: null, itinerary: null, zone: null },
    "org-lapsed": {
      collection: "upgrade-required",
      itinerary: "upgrade-required",
      zone: "upgrade-required",
    },
    [ROOT]: { collection: null, itinerary: null, zone: "forbidden" },
  };

  for (const [organization, byResource] of Object.entries(expected)) {
    for (const resource of RESOURCES) {
      const refused = requireWritableScope(
        { scope: hostScope },
        resource,
        organization === "" ? undefined : organization,
      );

      expect(refused?.code ?? null, `${resource} in ${organization || "(none)"}`).toBe(
        byResource[resource],
      );
      if (refused) {
        expect(refused.ok).toBe(false);
      }
    }
  }
});

test("a refusal names the resource and where it can be written", () => {
  expect(requireWritableScope({ scope: hostScope }, "zone", null)).toEqual({
    code: "forbidden",
    error:
      "the personal space holds no zone: write a zone in an organization whose agreement includes Map Studio",
    ok: false,
  });
  expect(requireWritableScope({ scope: hostScope }, "itinerary", "org-lapsed")).toEqual({
    code: "upgrade-required",
    error:
      "not part of the organization's agreement: writing an itinerary needs an organization whose agreement includes Map Studio",
    ok: false,
  });
});

test("a context whose scope states no write refusal refuses no write, the seam's defined absence", () => {
  // The negative control: the matrix above refuses because the host says so, and nothing here
  // refuses on its own.
  for (const scope of [undefined, defaultStudioScope, { isPersonalScope: hostIsPersonalScope }]) {
    for (const resource of RESOURCES) {
      for (const organization of [undefined, null, ROOT, "org-lapsed"]) {
        expect(requireWritableScope({ scope }, resource, organization)).toBeNull();
      }
    }
  }
});

test("the host is asked about the resource and the scope the write names", () => {
  const asked: [StudioWriteResource, string | null | undefined][] = [];
  const recording: StudioScopeSeam = {
    isPersonalScope: hostIsPersonalScope,
    writeRefusal: (resource, organizationId): StudioWriteRefusal | null => {
      asked.push([resource, organizationId]);

      return null;
    },
  };

  requireWritableScope({ scope: recording }, "collection", "org-1");
  requireWritableScope({ scope: recording }, "zone", undefined);

  expect(asked).toEqual([
    ["collection", "org-1"],
    ["zone", undefined],
  ]);
});

test("the active studio scope is the organization the URL names", () => {
  expect(
    activeStudioScope({ scope: hostScope, url: fakeStudioUrlSeam({ organization_id: "org-1" }) }),
  ).toBe("org-1");
});

test("the active studio scope is the personal space in every spelling of it", () => {
  // An absent key, an empty one and the host's own id for the personal space all fold to null,
  // the one spelling the overlays and the manifest read take.
  for (const url of [
    undefined,
    fakeStudioUrlSeam(),
    fakeStudioUrlSeam({ organization_id: "" }),
    fakeStudioUrlSeam({ organization_id: ROOT }),
  ]) {
    expect(activeStudioScope({ scope: hostScope, url })).toBeNull();
  }

  // With no host predicate only an absent id is personal, so a real id stands.
  expect(activeStudioScope({ url: fakeStudioUrlSeam({ organization_id: ROOT }) })).toBe(ROOT);
});
