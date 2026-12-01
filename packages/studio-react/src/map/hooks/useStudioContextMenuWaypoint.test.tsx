// @vitest-environment happy-dom

import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { createMapClientSpy } from "@mountaya/elements/testing";
import { createUiStore, type UiStoreApi } from "@mountaya/studio";
import { manualClock } from "@mountaya/studio/seams";
import { studioStrings } from "@mountaya/studio/strings";
import { fakeStudioToolContext, studioToolBus } from "@mountaya/studio/testing";

import { studioCopy, studioTranslations } from "../../../test/studioLanguages.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { makeItineraryFixture } from "../../testing/itinerary.js";
import { useStudioContextMenuWaypoint } from "./useStudioContextMenuWaypoint.js";

/**
 * The right-click menu's waypoint create over the checking bus, whose handlers answer as a
 * studio's do: what the reader is told when the create does not land, and what a second press
 * does while one is out.
 */

afterEach(cleanup);

/** The alert on the store, which is where a studio shows it. */
const alertOf = (store: UiStoreApi): unknown => store.getState().mapAlert;

/**
 * mount renders the hook over a store with the fixture itinerary open and no API to save to, in
 * `language`.
 */
const mount = (language: "en" | "fr" = "en") => {
  const store = createUiStore();
  store.getState().setActiveItinerary(makeItineraryFixture());
  const context = fakeStudioToolContext({
    capabilities: new Set(["authenticated", "editor", "embedding"]),
    // A clock nothing advances, so the alert's own dismissal arms no timer of the machine's.
    clock: manualClock(),
    map: createMapClientSpy(vi.fn),
    ui: store,
  });
  const bus = studioToolBus();
  const dispatched = vi.spyOn(bus, "dispatch");

  const { result } = renderHook(() => useStudioContextMenuWaypoint(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <StudioProvider data={{ bus, context, store }} i18n={{ language, studioTranslations }}>
        {children}
      </StudioProvider>
    ),
  });

  return {
    /** The inputs of every create dispatched so far. */
    creates: (): unknown[] =>
      dispatched.mock.calls
        .filter(([, name]) => name === "studio.itinerary.waypoint.create")
        .map(([, , input]) => input),
    dispatched,
    result,
    store,
  };
};

test.each([["en"], ["fr"]] as const)(
  "a create the studio cannot save is told on the map alert, the create named ahead of its reason, in %s",
  async (language) => {
    const { creates, result, store } = mount(language);

    let ran = false;
    await act(async () => {
      ran = await result.current.create({
        itineraryId: "itin-1",
        lngLat: [6.88, 45.85],
        poi: null,
      });
    });

    // A studio with no API answers `no-api`: the create ran, did not land, and the reader is told
    // what did not happen and why.
    const words = studioCopy[language];
    expect(ran).toBe(true);
    expect(creates()).toEqual([
      expect.objectContaining({ lngLat: [6.88, 45.85], mode: "point", name: "" }),
    ]);
    expect(alertOf(store)).toMatchObject({
      level: "error",
      message: `${words.contextmenu.createWaypointFailed} ${words.failure["no-api"]}`,
    });
    expect(result.current.creating).toBe(false);
  },
);

test("the sentence that names the create is the language's own", () => {
  expect(studioStrings.en.contextmenu.createWaypointFailed).toBe(
    "This waypoint could not be created.",
  );
  expect(studioCopy.fr.contextmenu.createWaypointFailed).not.toBe(
    studioStrings.en.contextmenu.createWaypointFailed,
  );
});

test("a point of interest with no name of its own is named after its icon", async () => {
  const { creates, result } = mount();

  await act(async () => {
    await result.current.create({
      itineraryId: "itin-1",
      lngLat: [6.88, 45.85],
      poi: { name: null, style: { color: "#228be6", icon: "droplet" } },
    });
  });

  // The icon's own word, numbered past the saved waypoints that carry it.
  expect(creates()).toEqual([
    expect.objectContaining({
      color: "#228be6",
      icon: "droplet",
      mode: "poi",
      name: expect.stringMatching(/^Water\b/),
    }),
  ]);
});

test("a second press while a create is out runs no second create and answers false", async () => {
  const { creates, result } = mount();

  let answers: boolean[] = [];
  await act(async () => {
    // Both in one turn, as two presses inside the first request's round trip.
    answers = await Promise.all([
      result.current.create({ itineraryId: "itin-1", lngLat: [6.88, 45.85], poi: null }),
      result.current.create({ itineraryId: "itin-1", lngLat: [6.88, 45.85], poi: null }),
    ]);
  });

  expect(answers).toEqual([true, false]);
  expect(creates()).toHaveLength(1);
});

test("a host bus that rejects a create leaves the next press free to run, and tells the reader", async () => {
  const { creates, dispatched, result, store } = mount();
  dispatched.mockRejectedValueOnce(new Error("the host's bus is down"));
  const request = { itineraryId: "itin-1", lngLat: [6.88, 45.85] as [number, number], poi: null };

  await act(async () => {
    await result.current.create(request);
  });
  expect(result.current.creating).toBe(false);
  expect(alertOf(store)).toMatchObject({ level: "error" });

  let ran = false;
  await act(async () => {
    ran = await result.current.create(request);
  });

  expect(ran).toBe(true);
  expect(creates()).toHaveLength(2);
});
