import { expect, test } from "vite-plus/test";

import { originBase } from "./origin.js";

test("an origin with one trailing slash reads as the same origin", () => {
  expect(originBase("https://example.com/")).toBe("https://example.com");
  expect(originBase("https://example.com")).toBe("https://example.com");
});
