import { afterEach, expect, test, vi } from "vite-plus/test";

import type { MirroredSearch } from "@mountaya/studio";

import { useCollectionScope } from "./useCollectionScope.js";

// The hook reads the studio's URL seam and folds the result. Stubbing the seam is what lets
// the FOLD be exercised directly against a mirrored slice, which is the whole logic here, and
// the part that decides whether the root organization silently becomes a scope of its own.
const search = vi.hoisted(() => ({ current: {} as MirroredSearch }));

vi.mock("./useStudioUrl.js", () => ({
  useStudioUrl: () => ({
    read: () => search.current,
    readOnce: () => search.current,
    subscribe: () => () => {},
    write: () => {},
  }),
}));

// The hook binds the seam's pair with `useSyncExternalStore`, and this suite calls it with no
// render: the binding is the read alone here, which is what it answers on a first render.
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useSyncExternalStore: <TSnapshot>(_subscribe: unknown, read: () => TSnapshot): TSnapshot =>
    read(),
}));

// The studio's rule for the personal scope's spelling, replaced by one case so that the case
// reads who folded the URL's id: the rule, or a spelling the hook keeps of its own.
const createScopeRule = vi.hoisted(() => ({
  current: null as ((organizationId: string | null | undefined) => string | undefined) | null,
}));

vi.mock("@mountaya/studio", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mountaya/studio")>();

  return {
    ...actual,
    collectionCreateScope: (...asked: Parameters<typeof actual.collectionCreateScope>) =>
      createScopeRule.current?.(asked[0]) ?? actual.collectionCreateScope(...asked),
  };
});

afterEach(() => {
  createScopeRule.current = null;
});

test("an absent key is the personal scope", () => {
  // Personal is the ABSENCE of the parameter, not a sentinel: the same spelling the
  // listing endpoints use, so the value can be forwarded to them unchanged.
  search.current = {};

  expect(useCollectionScope()).toBeUndefined();
});

vi.mock("../providers/organizations.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../providers/organizations.js")>();

  return {
    ...actual,
    // A host that DOES have a shared root organization. The seam's inert default knows only
    // the two absent spellings, so a harness exercising the third (the root organization's
    // own UUID, which is a personal URL spelled the long way) has to say what such a host
    // would.
    // Built rather than spread over the real hook: the real one reads a React context, and a
    // suite running under node has no render to read it in.
    useStudioOrganizations: () => ({
      isPersonalScope: (id: string | null | undefined) =>
        id === null || id === undefined || id === "org-root",
      readable: { isPending: false, options: [] },
      writable: { defaultOrganizationId: null, options: [], writableOrgIds: new Set<string>() },
    }),
  };
});

test("a present organization id is the scope", () => {
  search.current = { organization_id: "org-alps" };

  expect(useCollectionScope()).toBe("org-alps");
});

test("the root organization's own id is the personal scope, not an organization", () => {
  // The root organization IS the personal scope, and the listing endpoints answer it
  // 404 under its own id. A hand-edited or bookmarked URL naming it is a personal URL
  // spelled the long way, so it folds to the absent key here rather than reaching the
  // tree as a scope that 404s, paints the organization glyph, and shows a raw id in a
  // switcher that never offers it.
  search.current = { organization_id: "org-root" };

  expect(useCollectionScope()).toBeUndefined();
});

test("another mirrored key is not mistaken for a scope", () => {
  // The seam carries the whole mirrored slice, so a surface reading one key sees the others.
  // An itinerary being open is not an organization being browsed.
  search.current = { itinerary_id: "itin-1", terrain: "hillshade" };

  expect(useCollectionScope()).toBeUndefined();
});

test("the scope is what the studio's rule answers for the URL's id", () => {
  // One rule spells the personal scope, `collectionCreateScope`, for the tree that reads the
  // scope and for every surface that creates into it.
  search.current = { organization_id: "org-alps" };
  createScopeRule.current = (organizationId) => `ruled:${organizationId}`;

  expect(useCollectionScope()).toBe("ruled:org-alps");
});
