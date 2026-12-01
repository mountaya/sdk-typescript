import { expect, test } from "vite-plus/test";

import { shareLinkTargetSchema } from "../../share/rules/link.js";
import { embedToolContracts } from "./embed.js";

const { input } = embedToolContracts["studio.embed.open"];

test("studio.embed.open takes the target a share link takes: a kind and an id", () => {
  expect(input).toBe(shareLinkTargetSchema);
  expect(input.parse({ id: "col-1", kind: "collection" })).toEqual({
    id: "col-1",
    kind: "collection",
  });
  expect(input.parse({ id: "itin-1", kind: "itinerary" })).toEqual({
    id: "itin-1",
    kind: "itinerary",
  });
});

test("studio.embed.open refuses a resource named by its id key, and a kind it does not embed", () => {
  expect(input.safeParse({ itineraryId: "itin-1" }).success).toBe(false);
  expect(input.safeParse({ collectionId: "col-1" }).success).toBe(false);
  expect(input.safeParse({ id: "zone-1", kind: "zone" }).success).toBe(false);
  expect(input.safeParse({ kind: "itinerary" }).success).toBe(false);
});
