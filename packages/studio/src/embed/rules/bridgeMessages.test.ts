import { expect, test } from "vite-plus/test";

import {
  CAMERA_MESSAGE,
  cameraMessageSchema,
  embedSetContentInput,
  inboundBridgeMessageSchema,
  READY_MESSAGE,
  REQUEST_CAMERA_MESSAGE,
  REQUEST_SESSION_TOKEN_MESSAGE,
  readyMessageSchema,
  requestCameraMessageSchema,
  requestSessionTokenMessageSchema,
  SET_ITINERARY_MESSAGE,
  SET_SESSION_TOKEN_MESSAGE,
  setSessionTokenMessageSchema,
} from "./bridgeMessages.js";

test("inbound setItinerary parses with the target id and optional overrides", () => {
  const parsed = inboundBridgeMessageSchema.parse({
    itineraryId: "itin-1",
    terrain: "topo",
    type: SET_ITINERARY_MESSAGE,
    withStreetviewControl: false,
  });

  expect(parsed.type).toBe(SET_ITINERARY_MESSAGE);
  if (parsed.type === SET_ITINERARY_MESSAGE) {
    expect(parsed.itineraryId).toBe("itin-1");
  }

  expect(parsed.terrain).toBe("topo");
  expect(parsed.withStreetviewControl).toBe(false);
});

test("inbound message rejects a setItinerary missing its id", () => {
  const result = inboundBridgeMessageSchema.safeParse({ type: SET_ITINERARY_MESSAGE });

  expect(result.success).toBe(false);
});

test("inbound setItinerary takes a null id, which names the base map alone", () => {
  const parsed = inboundBridgeMessageSchema.safeParse({
    itineraryId: null,
    type: SET_ITINERARY_MESSAGE,
    withStreetviewControl: false,
  });

  expect(parsed.success).toBe(true);
  expect(parsed.success ? parsed.data.itineraryId : "unparsed").toBeNull();
  // Stated as null, never left out: a message with no id is still refused, so a host that
  // dropped the member by mistake does not clear its embed.
  expect(inboundBridgeMessageSchema.safeParse({ type: SET_ITINERARY_MESSAGE }).success).toBe(false);
});

test("the content tool's input is the message less its type, a null id included", () => {
  expect(embedSetContentInput.safeParse({ itineraryId: null }).success).toBe(true);
  expect(embedSetContentInput.safeParse({ itineraryId: "itin-1" }).success).toBe(true);
  expect(embedSetContentInput.safeParse({}).success).toBe(false);
  expect(embedSetContentInput.safeParse({ itineraryId: 7 }).success).toBe(false);
  // One statement of the id: the message's shape is the input's with the discriminant added.
  expect(Object.keys(inboundBridgeMessageSchema.options[0].shape).sort()).toEqual(
    [...Object.keys(embedSetContentInput.shape), "type"].sort(),
  );
});

test("inbound message rejects an unknown type", () => {
  const result = inboundBridgeMessageSchema.safeParse({ type: "mountaya:setSomethingElse" });

  expect(result.success).toBe(false);
});

test("inbound message rejects a non-object payload", () => {
  expect(inboundBridgeMessageSchema.safeParse("hello").success).toBe(false);
  expect(inboundBridgeMessageSchema.safeParse(null).success).toBe(false);
  expect(inboundBridgeMessageSchema.safeParse(42).success).toBe(false);
});

test("inbound message rejects a malformed override type", () => {
  const result = inboundBridgeMessageSchema.safeParse({
    itineraryId: "itin-1",
    type: SET_ITINERARY_MESSAGE,
    withOverlays: "should-be-an-array",
  });

  expect(result.success).toBe(false);
});

test("inbound setItinerary accepts null array overrides as leave-unchanged", () => {
  // A host that clears an overlay/terrain override by sending an explicit null must not
  // reject the whole content switch: withOverlays/withTerrains tolerate null (treated the
  // same as omitting them), so the itinerary still activates.
  const parsed = inboundBridgeMessageSchema.parse({
    itineraryId: "itin-1",
    type: SET_ITINERARY_MESSAGE,
    withOverlays: null,
    withTerrains: null,
  });

  expect(parsed.type).toBe(SET_ITINERARY_MESSAGE);
  expect(parsed.withOverlays).toBeNull();
  expect(parsed.withTerrains).toBeNull();
});

test("ready message parses a successful load payload", () => {
  const parsed = readyMessageSchema.parse({
    bounds: [1, 2, 3, 4],
    error: null,
    itineraryId: "itin-1",
    terrain: "topo",
    type: READY_MESSAGE,
  });

  expect(parsed.type).toBe(READY_MESSAGE);
  expect(parsed.bounds).toEqual([1, 2, 3, 4]);
  expect(parsed.error).toBeNull();
});

test("ready message parses an error payload with null bounds", () => {
  const parsed = readyMessageSchema.parse({
    bounds: null,
    error: "not_found",
    itineraryId: null,
    terrain: "topo",
    type: READY_MESSAGE,
  });

  expect(parsed.error).toBe("not_found");
  expect(parsed.bounds).toBeNull();
});

test("ready message rejects an out-of-enum error reason", () => {
  const result = readyMessageSchema.safeParse({
    bounds: null,
    error: "exploded",
    itineraryId: null,
    terrain: "topo",
    type: READY_MESSAGE,
  });

  expect(result.success).toBe(false);
});

test("request-camera message parses its payload-free type", () => {
  const parsed = requestCameraMessageSchema.parse({ type: REQUEST_CAMERA_MESSAGE });

  expect(parsed.type).toBe(REQUEST_CAMERA_MESSAGE);
});

test("request-camera message rejects another type", () => {
  expect(requestCameraMessageSchema.safeParse({ type: "mountaya:ready" }).success).toBe(false);
  expect(requestCameraMessageSchema.safeParse("nope").success).toBe(false);
});

test("camera message round-trips the full anchor (center + zoom/bearing/pitch)", () => {
  const parsed = cameraMessageSchema.parse({
    bearing: 137,
    center: [6.88, 45.85],
    pitch: 62,
    type: CAMERA_MESSAGE,
    zoom: 14.2,
  });

  expect(parsed.center).toEqual([6.88, 45.85]);
  expect(parsed.zoom).toBe(14.2);
  expect(parsed.bearing).toBe(137);
  expect(parsed.pitch).toBe(62);
});

test("camera message rejects a non-numeric channel, a malformed center, or the wrong type", () => {
  expect(
    cameraMessageSchema.safeParse({
      bearing: 0,
      center: [6.88, 45.85],
      pitch: 0,
      type: CAMERA_MESSAGE,
      zoom: "lots",
    }).success,
  ).toBe(false);
  // A center that is not a two-number tuple is rejected (the reply must carry a real
  // coordinate, not a single number or a string).
  expect(
    cameraMessageSchema.safeParse({
      bearing: 0,
      center: [6.88],
      pitch: 0,
      type: CAMERA_MESSAGE,
      zoom: 12,
    }).success,
  ).toBe(false);
  // A missing center fails: the field is required.
  expect(
    cameraMessageSchema.safeParse({ bearing: 0, pitch: 0, type: CAMERA_MESSAGE, zoom: 12 }).success,
  ).toBe(false);
  expect(
    cameraMessageSchema.safeParse({
      bearing: 0,
      center: [6.88, 45.85],
      pitch: 0,
      type: "mountaya:ready",
      zoom: 12,
    }).success,
  ).toBe(false);
});

const TOKEN = "sess_eyJzdXJmYWNlIjoiYXBpIn0.c2lnbmF0dXJl";

test("a session token request is its type alone, and nothing else reads as one", () => {
  expect(
    requestSessionTokenMessageSchema.safeParse({ type: REQUEST_SESSION_TOKEN_MESSAGE }).success,
  ).toBe(true);
  expect(requestSessionTokenMessageSchema.safeParse({ type: REQUEST_CAMERA_MESSAGE }).success).toBe(
    false,
  );
  expect(requestSessionTokenMessageSchema.safeParse(null).success).toBe(false);
});

test("a session token message carries a sess_ token and the instant it expires", () => {
  const parsed = setSessionTokenMessageSchema.parse({
    expiresAt: "2026-10-27T12:05:00Z",
    token: TOKEN,
    type: SET_SESSION_TOKEN_MESSAGE,
  });

  expect(parsed).toEqual({
    expiresAt: "2026-10-27T12:05:00Z",
    token: TOKEN,
    type: SET_SESSION_TOKEN_MESSAGE,
  });
  // The expiry as the API writes it, fractions and an offset included.
  expect(
    setSessionTokenMessageSchema.safeParse({
      expiresAt: "2026-10-27T14:05:00.123456789+02:00",
      token: TOKEN,
      type: SET_SESSION_TOKEN_MESSAGE,
    }).success,
  ).toBe(true);
});

test.each([
  ["a publishable key", { token: "pk_test_123" }],
  ["a secret key", { token: "sk_test_123" }],
  ["the bare prefix", { token: "sess_" }],
  ["a token with whitespace", { token: "sess_abc def" }],
  ["a number for the token", { token: 42 }],
  ["no token", { token: undefined }],
  ["an expiry with no time", { expiresAt: "2026-10-27" }],
  ["an expiry in milliseconds", { expiresAt: 1_793_106_300_000 }],
  ["no expiry", { expiresAt: undefined }],
  ["another type", { type: SET_ITINERARY_MESSAGE }],
])("a session token message refuses %s", (_label, change) => {
  expect(
    setSessionTokenMessageSchema.safeParse({
      expiresAt: "2026-10-27T12:05:00Z",
      token: TOKEN,
      type: SET_SESSION_TOKEN_MESSAGE,
      ...change,
    }).success,
  ).toBe(false);
});

test("a session token message is no content switch", () => {
  // The token rides its own message: the content-switch union, which the bridge maps onto
  // tools, never reads one.
  expect(
    inboundBridgeMessageSchema.safeParse({
      expiresAt: "2026-10-27T12:05:00Z",
      token: TOKEN,
      type: SET_SESSION_TOKEN_MESSAGE,
    }).success,
  ).toBe(false);
});
