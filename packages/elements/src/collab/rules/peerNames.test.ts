import { expect, test } from "vite-plus/test";

import { emailLocalPart, peerDraftInitials } from "./peerNames.js";

test("emailLocalPart returns the portion of an address before the @, or the value whole", () => {
  expect(emailLocalPart("ada@mountaya.com")).toBe("ada");
  expect(emailLocalPart("no-at-sign")).toBe("no-at-sign");
});

test("peerDraftInitials reads the first letter of a user id's first two word-ish segments", () => {
  expect(peerDraftInitials("ada-lovelace")).toBe("AL");
  // Only the first two segments contribute; any later ones are ignored.
  expect(peerDraftInitials("grace-brewster-hopper")).toBe("GB");
});

test("peerDraftInitials falls back to the first two alphanumerics of a single-token id", () => {
  expect(peerDraftInitials("grace")).toBe("GR");
  expect(peerDraftInitials("x")).toBe("X");
});

test("peerDraftInitials yields a '?' placeholder when a user id carries no alphanumerics", () => {
  expect(peerDraftInitials("---")).toBe("?");
});
