import type { Position } from "geojson";
import { expect, test, vi } from "vitest";

import { DEFAULT_SEGMENT_COLOR } from "@mountaya/elements/style";

import { dataClientStub } from "../../../test/dataTestHelpers.js";
import { createUiStore } from "../../chrome/stores/uiStore.js";
import { enStrings } from "../../strings/rules/en.js";
import type { SegmentEditBegin, SegmentEditSession } from "../stores/segmentEdit.js";
import {
  buildSegmentEditOptions,
  type RouteHazardPromptTexts,
  routeHazardConfirmation,
} from "./segmentArming.js";

/**
 * What arming the map's segment editor for an open session hands it, and what the route-hazard
 * prompt it raises asks.
 */

/**
 * sessionOf opens a segment edit on a fresh store, the way the editBegin tool does, and returns
 * the session it holds.
 */
const sessionOf = (begin: Partial<SegmentEditBegin> = {}): SegmentEditSession => {
  const store = createUiStore();
  store.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-1", ...begin });
  const session = store.getState().segmentEditSession;
  if (session === null) {
    throw new Error("the store opened no segment edit");
  }

  return session;
};

/**
 * directionsAnswer is what the Data API's directions answers for one routed line, with a tollway
 * on it when asked for. A tollway with no stretch to place it with is one occurrence per edit.
 */
const directionsAnswer = (tollway: boolean) => ({
  routes: [
    {
      analysis: {
        advisories: { restrictedAccess: false, roadAccessInfo: [], tollway, tollwayInfo: [] },
        slopeInfo: [],
        speedInfo: [],
        surfaceInfo: [],
        trailDifficultyInfo: [],
        wayTypeInfo: [],
      },
      avoidance: "NOT_REQUESTED",
      distance: 1200,
      duration: 900,
      elevation: null,
      geometry: {
        coordinates: [
          [6, 45],
          [6.1, 45.1],
        ],
        type: "LineString",
      },
      steps: [],
      summary: "",
    },
  ],
});

/** The words the English bundle gives the hazard prompt. */
const texts: RouteHazardPromptTexts = {
  description: enStrings.editing.routeHazardDescription,
  restrictedAccess: enStrings.editing.routeHazardRestrictedAccess,
  tollway: enStrings.editing.routeHazardTollway,
};

test("the options carry the session's segment, mode, colour, activity, pins and seed", () => {
  const session = sessionOf({
    activitySlug: "hiking-and-trail",
    draftColor: "#1c7ed6",
    pinnedEnd: [6.3, 45.3],
    pinnedStart: [6, 45],
    seedVias: [
      [6, 45],
      [6.1, 45.1],
    ],
  });

  const options = buildSegmentEditOptions(session, { client: undefined });

  expect(options).toMatchObject({
    activitySlug: "hiking-and-trail",
    color: "#1c7ed6",
    featureId: "seg-1",
    mode: "directions",
    pinnedEnd: [6.3, 45.3],
    pinnedStart: [6, 45],
    seedVias: [
      [6, 45],
      [6.1, 45.1],
    ],
  });
  // Copies, so the map engine owns what it was handed and the session keeps its own.
  expect(options.pinnedStart).not.toBe(session.pinnedStart);
  expect(options.seedVias?.[0]).not.toBe(session.seedVias[0]);
});

test("an absent activity and pin arm as the editor's own defaults, and no colour as the segment default", () => {
  const options = buildSegmentEditOptions(sessionOf(), { client: undefined });

  expect(options.activitySlug).toBeUndefined();
  // The editor refuses a colour that is neither #rrggbb nor #rgb, so a segment saved with no
  // colour opens in the colour the map draws it in.
  expect(options.color).toBe(DEFAULT_SEGMENT_COLOR);
  expect(options.pinnedEnd).toBeUndefined();
  expect(options.pinnedStart).toBeUndefined();
  expect(options.seedVias).toEqual([]);
});

test("a directions edit routes through the client and a freehand edit analyses through it", () => {
  const client = dataClientStub({ analyzeGeometry: vi.fn(), directions: vi.fn() });

  const directions = buildSegmentEditOptions(sessionOf(), { client });
  const freehand = buildSegmentEditOptions(sessionOf({ mode: "linestring" }), { client });

  expect(directions.routeFn).toBeTypeOf("function");
  expect(directions.analyzeFn).toBeUndefined();
  expect(freehand.analyzeFn).toBeTypeOf("function");
  expect(freehand.routeFn).toBeUndefined();
});

test("with no client the editor is armed with neither resolver", () => {
  const options = buildSegmentEditOptions(sessionOf(), { client: undefined });

  expect(options.routeFn).toBeUndefined();
  expect(options.analyzeFn).toBeUndefined();
});

test("the via ceiling's refusal is handed to the editor as given", () => {
  const onViaCapRefused = vi.fn();

  buildSegmentEditOptions(sessionOf(), { client: undefined, onViaCapRefused }).onViaCapRefused?.();

  expect(onViaCapRefused).toHaveBeenCalledOnce();
});

test("the routing function asks about a new hazard and records the answer in the memo", async () => {
  const client = dataClientStub({ directions: vi.fn(async () => directionsAnswer(true)) });
  const confirmHazards = vi.fn(async () => true);
  const accepted: string[] = [];
  const hazardMemo = {
    accept: (keys: readonly string[]) => {
      accepted.push(...keys);
    },
    accepted: () => accepted,
  };
  const { routeFn } = buildSegmentEditOptions(sessionOf(), { client, confirmHazards, hazardMemo });

  await routeFn?.("hiking-and-trail", [
    [6, 45],
    [6.1, 45.1],
  ]);
  await routeFn?.("hiking-and-trail", [
    [6, 45],
    [6.2, 45.2],
  ]);

  expect(confirmHazards).toHaveBeenCalledExactlyOnceWith(["tollway"]);
  expect(accepted).not.toEqual([]);
});

test("the opening shape's own hazards are adopted without asking", async () => {
  const seedVias: [number, number][] = [
    [6, 45],
    [6.1, 45.1],
  ];
  const client = dataClientStub({ directions: vi.fn(async () => directionsAnswer(true)) });
  const confirmHazards = vi.fn(async () => true);
  const { routeFn } = buildSegmentEditOptions(sessionOf({ seedVias }), { client, confirmHazards });

  await routeFn?.(
    "hiking-and-trail",
    seedVias.map((via): Position => [...via]),
  );

  expect(confirmHazards).not.toHaveBeenCalled();
});

test("the hazard prompt names each hazard in the reader's words, in the order asked", () => {
  const request = routeHazardConfirmation(["restrictedAccess", "tollway"], texts);
  const hazards = "an access-restricted way, a tollway";

  expect(request).toEqual({
    confirmLabel: "editing.routeHazardConfirm",
    description: enStrings.editing.routeHazardDescription(hazards),
    descriptionLabel: "editing.routeHazardDescription",
    input: { hazards: ["restrictedAccess", "tollway"] },
    name: "studio.segment.route.hazard",
    titleLabel: "editing.routeHazardTitle",
    tone: "cautionary",
    values: { hazards },
  });
});

test("a single hazard is named alone", () => {
  expect(routeHazardConfirmation(["tollway"], texts).values).toEqual({ hazards: "a tollway" });
});
