import { expect, test } from "vite-plus/test";

import { inertStudioNotify } from "./notify.js";

/**
 * The notifier a host with no toast surface gets: every member is callable and does nothing, so
 * a handler reports an outcome without asking whether anyone shows it.
 */

test("inertStudioNotify takes an error, a success and a warning, and answers nothing for each", () => {
  expect(inertStudioNotify.error("The save failed.")).toBeUndefined();
  expect(inertStudioNotify.success("Saved.")).toBeUndefined();
  expect(inertStudioNotify.warning("The route crosses a private road.")).toBeUndefined();
});

test("inertStudioNotify is called detached from its object, as a destructured seam is", () => {
  const { error, success, warning } = inertStudioNotify;

  expect(() => {
    error("");
    success("");
    warning("");
  }).not.toThrow();
});
