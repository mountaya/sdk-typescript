import { cleanup, renderHook } from "@testing-library/react";
// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { ItineraryWithDetails } from "@mountaya/elements/data";

/**
 * reads records every itinerary read the hook makes, so the assertions can pin WHICH
 * copy was asked for rather than only what came back. The surface argument is the whole
 * subject of this hook, and it is invisible in the returned value.
 */
const reads = vi.hoisted(() => ({
  calls: [] as { id: string | undefined; surface: string | undefined }[],
  draft: {} as Record<string, unknown>,
  published: {} as Record<string, unknown>,
}));

vi.mock("@mountaya/client-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/client-react")>()),
  useItinerary: (id: string | undefined, options?: { readonly surface?: string | undefined }) => {
    const surface = options?.surface;
    reads.calls.push({ id, surface });

    return surface === "published" ? reads.published : reads.draft;
  },
}));

const { usePublishedItinerary } = await import("./usePublishedItinerary.js");

/** itinerary builds only the two fields publicationStateOf folds into a state. */
const itinerary = (
  status: "draft" | "published",
  hasUnpublishedChanges: boolean,
  name = "Alpine crossing",
): ItineraryWithDetails =>
  ({ has_unpublished_changes: hasUnpublishedChanges, name, status }) as ItineraryWithDetails;

beforeEach(() => {
  reads.calls = [];
  reads.draft = { data: undefined, isError: false, isLoading: true };
  reads.published = { data: undefined, isError: false, isLoading: false };
});

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

const read = () => renderHook(() => usePublishedItinerary("itin-1")).result.current;

test("the state comes from the draft, because a publication cannot report it", () => {
  reads.draft = { data: itinerary("published", true), isError: false, isLoading: false };
  reads.published = { data: itinerary("published", false), isError: false, isLoading: false };

  // A published snapshot reports itself as published with no unpublished changes, by
  // construction, so asking IT whether the editor has moved ahead always answers no.
  expect(read().publication).toBe("dirty");
  expect(reads.calls[0]).toEqual({ id: "itin-1", surface: undefined });
});

test("the content comes from the publication, because that is what is handed over", () => {
  reads.draft = {
    data: itinerary("published", true, "Draft name"),
    isError: false,
    isLoading: false,
  };
  reads.published = {
    data: itinerary("published", false, "Live name"),
    isError: false,
    isLoading: false,
  };

  expect(read().itinerary?.name).toBe("Live name");
  expect(reads.calls[1]).toEqual({ id: "itin-1", surface: "published" });
});

test("a never-published itinerary is not asked for a publication it does not have", () => {
  reads.draft = { data: itinerary("draft", false), isError: false, isLoading: false };

  const result = read();

  // The published read answers 404 here, so firing it would make every blocked surface
  // flash an error on its way to the state it was always going to show. The id is
  // withheld, which is how itineraryQueryOptions disables the query.
  expect(result.publication).toBe("unpublished");
  expect(result.itinerary).toBeNull();
  expect(reads.calls[1]).toEqual({ id: undefined, surface: "published" });
});

test("a draft read that failed leaves the state unknown and asks for nothing", () => {
  reads.draft = { data: undefined, isError: true, isLoading: false };

  const result = read();

  // "error" means the DRAFT read was refused: the state is unknown, not bad. Warning
  // about something we cannot substantiate is worse than staying quiet.
  expect(result.publication).toBe("error");
  expect(reads.calls[1]).toEqual({ id: undefined, surface: "published" });
});

test("either read still in flight reports loading, so the surface holds its action", () => {
  reads.draft = { data: undefined, isError: false, isLoading: true };
  expect(read().loading).toBe(true);

  reads.calls = [];
  reads.draft = { data: itinerary("published", true), isError: false, isLoading: false };
  reads.published = { data: undefined, isError: false, isLoading: true };
  expect(read().loading).toBe(true);
});

test("a refused publication read is reported, so the surface can stand its action down", () => {
  reads.draft = { data: itinerary("published", false), isError: false, isLoading: false };
  reads.published = { data: undefined, isError: true, isLoading: false };

  const result = read();

  expect(result.failed).toBe(true);
  expect(result.itinerary).toBeNull();
});

test("the owner is unknown while the draft loads, and null once a personal draft has", () => {
  // Two different facts: a draft still in flight has reported no owner, and a personal draft
  // has reported that it has none. A surface gating on the owner holds for the first and
  // answers the second.
  expect(read().organizationId).toBeUndefined();

  reads.draft = {
    data: { ...itinerary("draft", false), organization_id: null },
    isError: false,
    isLoading: false,
  };
  expect(read().organizationId).toBeNull();

  reads.draft = {
    data: { ...itinerary("draft", false), organization_id: "org-1" },
    isError: false,
    isLoading: false,
  };
  expect(read().organizationId).toBe("org-1");
});
