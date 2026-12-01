// @vitest-environment happy-dom

import { cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { ItineraryWithDetails } from "@mountaya/elements/data";
import { createUiStore, type UiStoreApi, type VideoExport } from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";

/**
 * The owner the video wizard gates on: the organization that owns the itinerary being exported,
 * read off the itinerary's detail. Nobody's is stated two ways, as the detail states it: null for
 * a personal itinerary, and undefined until there is a detail to read.
 */

// The read is published, so the override names the package that owns it. Each case sets the
// detail the read answers for an itinerary that is named, and the mock records the id asked.
// Asked for no itinerary, the read is idle and answers nothing, as the published one does.
const itineraryRead = vi.hoisted(() => ({
  asked: [] as (string | undefined)[],
  data: undefined as ItineraryWithDetails | undefined,
}));

vi.mock("@mountaya/client-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/client-react")>()),
  useItinerary: (itineraryId: string | undefined) => {
    itineraryRead.asked.push(itineraryId);

    return { data: itineraryId === undefined ? undefined : itineraryRead.data };
  },
}));

const { useVideoOrganizationId } = await import("./useVideoOrganizationId.js");

afterEach(cleanup);

beforeEach(() => {
  itineraryRead.asked.length = 0;
  itineraryRead.data = undefined;
});

/** The wizard's state, open on `itin-1` at its first step. */
const openWizard: VideoExport = {
  itineraryId: "itin-1",
  plan: {
    mode: "smart",
    output: {
      aspect: "16:9",
      format: "mp4",
      fps: 30,
      preset: "widescreen",
      quality: "high",
      resolution: "1080p",
    },
    shots: [],
    targetDurationMs: 20_000,
    version: 1,
  },
  route: null,
  segmentId: null,
  status: { kind: "idle" },
  step: "format",
};

/** A detail that carries the one member the hook reads. */
const ownedBy = (organizationId: string | null): ItineraryWithDetails =>
  ({ id: "itin-1", organization_id: organizationId }) as ItineraryWithDetails;

const mount = (store: UiStoreApi) =>
  renderHook(() => useVideoOrganizationId(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <StudioProvider data={{ store }}>{children}</StudioProvider>
    ),
  });

test("answers undefined while no wizard is open, and asks for no itinerary", () => {
  itineraryRead.data = ownedBy("org-1");

  const hook = mount(createUiStore());

  // With no itinerary to name, the read is asked for none, and there is no owner to state.
  expect(itineraryRead.asked).toEqual([undefined]);
  expect(hook.result.current).toBeUndefined();
});

test("answers undefined until the exported itinerary's detail loads", () => {
  const store = createUiStore();
  store.getState().setVideoExport(openWizard);

  const hook = mount(store);

  // Not null: a detail still on its way says nothing of who owns the itinerary, and null is
  // what a personal one states.
  expect(itineraryRead.asked).toEqual(["itin-1"]);
  expect(hook.result.current).toBeUndefined();
});

test("answers the owning organization's id once the detail is there", () => {
  const store = createUiStore();
  store.getState().setVideoExport(openWizard);
  itineraryRead.data = ownedBy("org-7");

  expect(mount(store).result.current).toBe("org-7");
});

test("answers null for a personal itinerary, which no organization owns", () => {
  const store = createUiStore();
  store.getState().setVideoExport(openWizard);
  itineraryRead.data = ownedBy(null);

  expect(mount(store).result.current).toBeNull();
});
