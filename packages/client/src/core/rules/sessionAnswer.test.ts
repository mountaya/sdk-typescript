import { runInNewContext } from "node:vm";

import { describe, expect, it } from "vite-plus/test";

import { MountayaConnectionError } from "./errors.js";
import { readSessionAnswer } from "./sessionAnswer.js";

describe("readSessionAnswer", () => {
  it("reads the session the REST surface answers, whose expiry is a Date", () => {
    const expiresAt = new Date("2026-01-01T00:05:00.000Z");

    expect(readSessionAnswer({ expires_at: expiresAt, token: "sess_1" })).toEqual({
      expiresAt,
      token: "sess_1",
    });
  });

  it.each<[string, unknown, string | null | undefined]>([
    ["a user id as the user the token names", "user-1", "user-1"],
    ["null as a token minted without user_id", null, null],
    ["an absent user_id as a user it was not told", undefined, undefined],
    ["an empty user_id as a user it was not told", "", undefined],
    ["a user_id that is no string as a user it was not told", 42, undefined],
  ])("reads %s", (_shape, user, userId) => {
    const read = readSessionAnswer({
      expires_at: "2026-01-01T00:05:00.000Z",
      token: "sess_1",
      user_id: user,
    });

    expect(read.userId).toStrictEqual(userId);
  });

  it("reads an expiry that is a Date of another realm", () => {
    // A Date built in a frame or in another context is no instance of this realm's `Date`, and
    // is the same instant.
    const expiresAt: unknown = runInNewContext('new Date("2026-01-01T00:05:00.000Z")');

    expect(expiresAt).not.toBeInstanceOf(Date);
    expect(readSessionAnswer({ expires_at: expiresAt, token: "sess_1" })).toEqual({
      expiresAt: new Date("2026-01-01T00:05:00.000Z"),
      token: "sess_1",
    });
  });

  it("reads an expiry that came back through JSON as a string", () => {
    expect(readSessionAnswer({ expires_at: "2026-01-01T00:05:00.000Z", token: "sess_1" })).toEqual({
      expiresAt: new Date("2026-01-01T00:05:00.000Z"),
      token: "sess_1",
    });
  });

  it("reads an expiry written as a number as the instant a Date built from it names", () => {
    // Milliseconds since the epoch, as an endpoint answers that writes `Date.now()` plus a
    // lifetime rather than the instant's text.
    expect(readSessionAnswer({ expires_at: 1_767_225_900_000, token: "sess_1" })).toEqual({
      expiresAt: new Date("2026-01-01T00:05:00.000Z"),
      token: "sess_1",
    });
  });

  it.each<[string, unknown]>([
    ["a string that names no instant", "soon"],
    ["an empty string", ""],
    ["an invalid Date", new Date(Number.NaN)],
    ["a number that is not one", Number.NaN],
    ["a number past the last instant a Date holds", 8.64e15 + 1],
  ])("keeps the token and reports no expiry for %s", (_shape, expiry) => {
    expect(readSessionAnswer({ expires_at: expiry, token: "sess_1" })).toEqual({
      expiresAt: undefined,
      token: "sess_1",
    });
  });

  it.each<[string, unknown, string]>([
    ["undefined", undefined, "mint: the answer is undefined, so it is no session."],
    ["null", null, "mint: the answer is null, so it is no session."],
    ["a string", "sess_1", "mint: the answer is a string, so it is no session."],
    ["a function", () => ({}), "mint: the answer is a function, so it is no session."],
    [
      "an empty object",
      {},
      "mint: the answer holds no token (token is undefined), so it is no session.",
    ],
    [
      "a token that is a number",
      { expires_at: "2026-01-01T00:05:00.000Z", token: 42 },
      "mint: the answer holds no token (token is a number), so it is no session.",
    ],
    [
      "an empty token",
      { expires_at: "2026-01-01T00:05:00.000Z", token: "" },
      "mint: the answer holds no token (token is an empty string), so it is no session.",
    ],
    [
      "no expiry beside the token",
      { token: "sess_1" },
      "mint: the answer holds no expiry to read (expires_at is undefined), so it is no session.",
    ],
    [
      "an expiry that is a boolean",
      { expires_at: true, token: "sess_1" },
      "mint: the answer holds no expiry to read (expires_at is a boolean), so it is no session.",
    ],
    [
      "an expiry that is an object",
      { expires_at: { seconds: 1_767_225_900 }, token: "sess_1" },
      "mint: the answer holds no expiry to read (expires_at is an object), so it is no session.",
    ],
    [
      "an expiry that is null",
      { expires_at: null, token: "sess_1" },
      "mint: the answer holds no expiry to read (expires_at is null), so it is no session.",
    ],
  ])("refuses %s, naming what is missing and the shape to answer", (_shape, answer, opening) => {
    const refuse = () => readSessionAnswer(answer);

    expect(refuse).toThrow(MountayaConnectionError);
    expect(refuse).toThrow(
      `${opening} Answer the { token, expires_at, user_id } that POST /v1/sessions returns, and reject where your endpoint fails, as a mint that checks the response's status does.`,
    );
  });

  it("names a member by its type and never by its value", () => {
    const refuse = () => readSessionAnswer({ token: { secretKey: "sk_live_leak" } });

    expect(refuse).toThrow("token is an object");
    expect(refuse).not.toThrow(/sk_live_leak/);
  });
});
