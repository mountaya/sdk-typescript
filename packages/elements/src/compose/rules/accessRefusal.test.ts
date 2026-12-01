import { expect, test } from "vite-plus/test";

import {
  ACCESS_REFUSAL_STATUSES,
  accessRefusalSource,
  accessRefusalStatus,
  accessRefusalUrl,
  CREDENTIAL_REFUSAL_STATUSES,
  refusesSupersededCredential,
} from "./accessRefusal.js";

test("access is refused by 401, 402 and 403 alone", () => {
  expect(ACCESS_REFUSAL_STATUSES).toEqual([401, 402, 403]);
});

test("the credential a request carried is refused by 401 and 403 alone", () => {
  expect(CREDENTIAL_REFUSAL_STATUSES).toEqual([401, 403]);
});

test.each([401, 403])(
  "a %i of a request that left under a credential the map has replaced since refuses it",
  (status) => {
    expect(refusesSupersededCredential(status, true)).toBe(true);
  },
);

test.each([401, 403])(
  "a %i of a request that left under the credential sent now is told",
  (status) => {
    expect(refusesSupersededCredential(status, false)).toBe(false);
  },
);

test("a 402 is told whatever credential its request left under", () => {
  // It refuses the organization's agreement, not the credential that asked.
  expect(refusesSupersededCredential(402, true)).toBe(false);
  expect(refusesSupersededCredential(402, false)).toBe(false);
});

test.each([401, 402, 403])("a failure carrying %i refuses access", (status) => {
  expect(accessRefusalStatus(Object.assign(new Error("refused"), { status }))).toBe(status);
  // MapLibre's request error and the client's API error share the member and nothing else.
  expect(accessRefusalStatus({ status, url: "https://tiles.test/v1/zones/1/2/3" })).toBe(status);
});

test.each([400, 404, 409, 429, 500, 503])("a failure carrying %i refuses no access", (status) => {
  // A missing tile, a rate limit and a server error are faults a map recovers from.
  expect(accessRefusalStatus(Object.assign(new Error("failed"), { status }))).toBeNull();
});

test.each([
  ["an error with no status", new Error("style is not done loading")],
  ["a status that is not a number", { status: "403" }],
  ["a string", "403"],
  ["null", null],
  ["undefined", undefined],
])("%s refuses no access", (_label, failure) => {
  expect(accessRefusalStatus(failure)).toBeNull();
});

test("the address of a refused request is its url, and empty where the failure states none", () => {
  expect(accessRefusalUrl({ status: 403, url: "https://tiles.test/v1/zones/1/2/3" })).toBe(
    "https://tiles.test/v1/zones/1/2/3",
  );
  expect(accessRefusalUrl(Object.assign(new Error("refused"), { status: 401 }))).toBe("");
  expect(accessRefusalUrl({ url: 3 })).toBe("");
  expect(accessRefusalUrl(undefined)).toBe("");
});

test("a refusal names the source it came from, and a style's or a sprite's none", () => {
  expect(accessRefusalSource({ error: new Error("refused"), sourceId: "zones" })).toBe("zones");
  expect(accessRefusalSource({ error: new Error("refused") })).toBeNull();
  expect(accessRefusalSource({ sourceId: 7 })).toBeNull();
  expect(accessRefusalSource(undefined)).toBeNull();
});
