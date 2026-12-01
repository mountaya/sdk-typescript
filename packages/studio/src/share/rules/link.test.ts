import { expect, test } from "vite-plus/test";

import { refuted } from "../../../test/typeProbes.js";
import { shareSearchSchema } from "../../search/rules/params.js";
import {
  buildShareSearch,
  buildShareSrc,
  type ShareLinkInput,
  shareLinkTargetSchema,
} from "./link.js";

/** Requires `true`, so a positive control cannot go vacuous. */
const held = <T extends true>(_probe: T): void => {};

test("buildShareSearch encodes the itinerary id and share token as ordered pairs", () => {
  expect(buildShareSearch({ itineraryId: "it-1", shareToken: "share_abc" })).toEqual([
    ["itinerary_id", "it-1"],
    ["share_token", "share_abc"],
  ]);
});

test("buildShareSrc composes the /studio/share URL with the encoded params", () => {
  const src = buildShareSrc("https://app.test", { itineraryId: "it-1", shareToken: "share_abc" });

  expect(src).toBe("https://app.test/studio/share?itinerary_id=it-1&share_token=share_abc");
});

test("buildShareSrc round-trips through shareSearchSchema", () => {
  const src = buildShareSrc("https://app.test", { itineraryId: "it-9", shareToken: "share_xyz" });
  const query = src.slice(src.indexOf("?") + 1);
  const parsed = shareSearchSchema.parse(Object.fromEntries(new URLSearchParams(query)));

  expect(parsed.itinerary_id).toBe("it-9");
  expect(parsed.share_token).toBe("share_xyz");
});

test("shareSearchSchema resolves absent or empty params to undefined", () => {
  const absent = shareSearchSchema.parse({});
  expect(absent.itinerary_id).toBeUndefined();
  expect(absent.share_token).toBeUndefined();

  const empty = shareSearchSchema.parse({ itinerary_id: "", share_token: "" });
  expect(empty.itinerary_id).toBeUndefined();
  expect(empty.share_token).toBeUndefined();
});

test("shareSearchSchema keeps a present itinerary id and token", () => {
  const parsed = shareSearchSchema.parse({ itinerary_id: "it-9", share_token: "share_xyz" });

  expect(parsed.itinerary_id).toBe("it-9");
  expect(parsed.share_token).toBe("share_xyz");
});

test("shareLinkTargetSchema accepts both share kinds", () => {
  expect(shareLinkTargetSchema.parse({ id: "col-1", kind: "collection" })).toEqual({
    id: "col-1",
    kind: "collection",
  });
  expect(shareLinkTargetSchema.parse({ id: "it-1", kind: "itinerary" })).toEqual({
    id: "it-1",
    kind: "itinerary",
  });
});

test("shareLinkTargetSchema rejects a target with no kind or an unknown one", () => {
  // The kind is what decides which endpoint a token is minted against and how wide the
  // grant is (an itinerary token reaches one itinerary, a collection token reaches the whole
  // folder), so it can never be inferred from the id or defaulted.
  expect(shareLinkTargetSchema.safeParse({ id: "col-1" }).success).toBe(false);
  expect(shareLinkTargetSchema.safeParse({ id: "z-1", kind: "zone" }).success).toBe(false);
});

test("a share link names one resource: both, and neither, do not type-check", () => {
  // A token is minted for one resource. An input carrying both ids would link one of them in
  // silence, so neither arm of the union admits the other's id.
  refuted<
    { collectionId: string; itineraryId: string; shareToken: string } extends ShareLinkInput
      ? true
      : false
  >(false);
  refuted<{ shareToken: string } extends ShareLinkInput ? true : false>(false);

  held<{ collectionId: string; shareToken: string } extends ShareLinkInput ? true : false>(true);
  held<{ itineraryId: string; shareToken: string } extends ShareLinkInput ? true : false>(true);

  expect(buildShareSearch({ collectionId: "col-1", shareToken: "share_abc" })).toEqual([
    ["collection_id", "col-1"],
    ["share_token", "share_abc"],
  ]);
});

test("an id forwarded as undefined is an id not stated, so the link names the one that is", () => {
  // The resource is read off the id that holds a value, never off which key the object
  // carries: an arm states the other's id as undefined, and that is an id not stated.
  expect(
    buildShareSearch({ collectionId: undefined, itineraryId: "it-1", shareToken: "share_abc" }),
  ).toEqual([
    ["itinerary_id", "it-1"],
    ["share_token", "share_abc"],
  ]);
});

test("buildShareSrc reads an origin with a trailing slash as the same origin", () => {
  const src = buildShareSrc("https://app.test/", { itineraryId: "it-1", shareToken: "share_abc" });

  expect(src).toBe("https://app.test/studio/share?itinerary_id=it-1&share_token=share_abc");
});
