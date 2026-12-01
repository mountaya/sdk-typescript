import { expect, test, vi } from "vite-plus/test";

import { currentMapHash } from "./urlHash.js";

/**
 * The camera in the URL.
 *
 * MapLibre writes `#view` with `history.replaceState`, which most routers never observe. A
 * navigation that serializes the router's own idea of the hash therefore writes an empty
 * one and drops the camera: a shared link opens on the default view instead of the view
 * that was shared. Nothing throws; the link is simply wrong.
 */

/** Replaces `window` with one whose location carries the given hash. */
const withHash = (hash: string) => {
  vi.stubGlobal("window", { location: { hash } });
};

test("currentMapHash answers the live hash without its leading marker", () => {
  // The value is handed to a router that adds its own `#`, so returning one here would
  // navigate to `##view=…` and lose the camera just as surely as returning nothing.
  withHash("#view=45.9/6.86/12");

  expect(currentMapHash()).toBe("view=45.9/6.86/12");
});

test("currentMapHash strips only the first marker", () => {
  withHash("##view=45.9/6.86/12");

  expect(currentMapHash()).toBe("#view=45.9/6.86/12");
});

test("currentMapHash answers empty for a URL with no hash", () => {
  withHash("");

  expect(currentMapHash()).toBe("");
});

test("currentMapHash answers empty outside a browser rather than throwing", () => {
  // This runs during server rendering and in a Node test, where `window` is absent.
  // Throwing here would take down a render over a value that is merely unavailable.
  vi.stubGlobal("window", undefined);

  expect(currentMapHash()).toBe("");
});
