import { expect, test } from "vite-plus/test";

import { isStudioSessionToken, sessionTokenSurface } from "./sessionSurface.js";

/** A signature of the length the API signs with. It is never read, so any one stands. */
const SIGNATURE = "9f2c4e1a7b3d5f6081a2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718";

/** tokenOf mints a token's shape the way the API lays it out: `sess_`, payload, `.`, signature. */
const tokenOf = (payload: unknown, signature: string = SIGNATURE): string =>
  `sess_${Buffer.from(JSON.stringify(payload)).toString("base64url")}.${signature}`;

/** The members a token minted for an organization's key carries beside its surface. */
const minted = {
  organization_id: "d5a83e17-92c6-4b0f-a7d3-1e6482f9c05b",
  publishable_key_id: "3f6b2c9e-1a47-4d85-b0e2-7c91d4a3f568",
};

test("a token minted for studio-embedded is taken, naming a member or nobody", () => {
  const member = tokenOf({ ...minted, surface: "studio-embedded", user_id: "user-1" });
  const nobody = tokenOf({ ...minted, surface: "studio-embedded" });

  expect(sessionTokenSurface(member)).toBe("studio-embedded");
  expect(isStudioSessionToken(member)).toBe(true);
  expect(isStudioSessionToken(nobody)).toBe(true);
});

test("a token minted for another surface is refused, and the surface it names is answered", () => {
  for (const surface of ["api", "mcp", "Studio-Embedded", "studio-online"]) {
    const token = tokenOf({ ...minted, surface, user_id: "user-1" });

    expect(sessionTokenSurface(token), surface).toBe(surface);
    expect(isStudioSessionToken(token), surface).toBe(false);
  }
});

test("a payload naming no surface was minted for api, and is refused", () => {
  const token = tokenOf({ ...minted, user_id: "user-1" });

  expect(sessionTokenSurface(token)).toBe("api");
  expect(isStudioSessionToken(token)).toBe(false);
});

test("a payload is read as UTF-8, whatever it carries beside the surface", () => {
  const token = tokenOf({ label: "Équipe Zürich ⛰", surface: "studio-embedded" });

  expect(sessionTokenSurface(token)).toBe("studio-embedded");
});

test("a token that is not the API's layout answers no surface, and is refused", () => {
  const payload = Buffer.from(JSON.stringify({ surface: "studio-embedded" })).toString("base64url");
  const padded = Buffer.from(JSON.stringify({ surface: "studio-embedded", x: 1 })).toString(
    "base64",
  );

  for (const token of [
    // No signature: no `.`, or nothing after it.
    `sess_${payload}`,
    `sess_${payload}.`,
    // No payload before the `.`.
    `sess_.${SIGNATURE}`,
    // Another prefix: the token is not a session token at all.
    `share_${payload}.${SIGNATURE}`,
    payload,
    // A character outside base64url, padding among them.
    `sess_not*base64url.${SIGNATURE}`,
    `sess_${padded}.${SIGNATURE}`,
    // A length no encoding produces.
    `sess_${payload}A.${SIGNATURE}`,
    // A payload that decodes, and is not JSON, or not an object.
    `sess_${Buffer.from("studio-embedded").toString("base64url")}.${SIGNATURE}`,
    tokenOf(["studio-embedded"]),
    tokenOf("studio-embedded"),
    tokenOf(null),
    // Bytes that are not UTF-8.
    `sess_${Buffer.from([0xff, 0xfe, 0x7b, 0x7d]).toString("base64url")}.${SIGNATURE}`,
  ]) {
    expect(sessionTokenSurface(token), token).toBeUndefined();
    expect(isStudioSessionToken(token), token).toBe(false);
  }
});

test("a surface that is not a string answers none, and is refused", () => {
  for (const surface of [1, true, ["studio-embedded"], { name: "studio-embedded" }, null]) {
    const token = tokenOf({ ...minted, surface });

    expect(sessionTokenSurface(token), JSON.stringify(surface)).toBeUndefined();
    expect(isStudioSessionToken(token), JSON.stringify(surface)).toBe(false);
  }
});

test("the signature is never read: any one after the `.` stands", () => {
  for (const signature of ["0", "not-hex.at.all", SIGNATURE]) {
    expect(
      isStudioSessionToken(tokenOf({ surface: "studio-embedded" }, signature)),
      signature,
    ).toBe(true);
  }
});
