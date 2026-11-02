import { expect, test } from "vitest";

import { accessRefusalStatus, accessRefusalUrl } from "./accessRefusal.js";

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
