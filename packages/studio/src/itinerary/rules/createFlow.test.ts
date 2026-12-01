import { describe, expect, test } from "vite-plus/test";

import { LIVELY_PALETTE } from "@mountaya/elements/style";

import type { Activity } from "../../rules/types.js";
import { createFormChanged, firstSegmentEditInput } from "./createFlow.js";

/** activity builds the two members of a catalog activity the rule reads. */
const activity = (
  slug: Activity["slug"],
  capabilities: Partial<Activity["capabilities"]>,
): Pick<Activity, "capabilities" | "slug"> => ({
  capabilities: {
    analysis: false,
    default_speed: 4.5,
    directions: false,
    linestring: false,
    ...capabilities,
  },
  slug,
});

/** The draw that picks the palette's first colour. */
const firstDraw = (): number => 0;

test("a routable activity opens its first segment in directions, under the caller's id", () => {
  const input = firstSegmentEditInput(
    activity("hiking-and-trail", { directions: true, linestring: true }),
    "segment-1",
    firstDraw,
  );

  expect(input).toEqual({
    activitySlug: "hiking-and-trail",
    color: LIVELY_PALETTE[0],
    mode: "directions",
    name: "Segment #1",
    segmentId: "segment-1",
  });
});

test("an activity that cannot be routed opens its first segment as a freehand line", () => {
  const input = firstSegmentEditInput(
    activity("snowshoe-walking", { linestring: true }),
    "segment-1",
    firstDraw,
  );

  expect(input.mode).toBe("linestring");
  expect(input.activitySlug).toBe("snowshoe-walking");
});

test("an activity the catalog does not hold still opens a freehand line, with no routing profile", () => {
  for (const unknown of [null, undefined]) {
    const input = firstSegmentEditInput(unknown, "segment-1", firstDraw);

    expect(input.mode).toBe("linestring");
    expect(input.activitySlug).toBeUndefined();
  }
});

test("the colour is the caller's draw over the whole lively palette", () => {
  const last = firstSegmentEditInput(null, "segment-1", () => 0.999);

  expect(last.color).toBe(LIVELY_PALETTE.at(-1));
});

test("the first segment carries no seed and no pin, since the chain is empty", () => {
  const input = firstSegmentEditInput(null, "segment-1", firstDraw);

  expect(Object.keys(input).sort()).toEqual(["activitySlug", "color", "mode", "name", "segmentId"]);
});

describe("createFormChanged", () => {
  const opened = {
    activityId: "hiking",
    collectionIds: [],
    defaultActivityId: "hiking",
    defaultOrganizationId: "org-1",
    name: "Quiet Ridge",
    organizationId: "org-1",
    seededName: "Quiet Ridge",
  } as const;

  test("a form as it opened, its own choices landed or not, holds no change", () => {
    expect(createFormChanged(opened)).toBe(false);
    expect(createFormChanged({ ...opened, activityId: null, organizationId: null })).toBe(false);
  });

  test("a name, an activity, an organization or a collection the reader chose is a change", () => {
    expect(createFormChanged({ ...opened, name: "Loud Ridge" })).toBe(true);
    expect(createFormChanged({ ...opened, activityId: "cycling" })).toBe(true);
    expect(createFormChanged({ ...opened, organizationId: "org-2" })).toBe(true);
    expect(createFormChanged({ ...opened, collectionIds: ["col-1"] })).toBe(true);
  });
});
