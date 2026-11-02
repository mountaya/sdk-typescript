import { describe, expect, it } from "vitest";

import { isEmptyHeaderValue, isHeaderValue } from "./headerValue.js";

describe("isHeaderValue", () => {
  it.each<[string, string]>([
    ["a key as it is issued", "pk_0123456789abcdef"],
    ["a token with the characters base64 writes", "sess_eyJhbGciOiJIUzI1NiJ9.e30.abc+/="],
    ["an id holding a colon and a bar", "auth0|user:1"],
    ["a list of languages with their weights", "fr-CH, fr;q=0.9, en;q=0.8"],
    ["a tab between two words", "a\tb"],
    ["a character of Latin-1", "café"],
    ["the last character of Latin-1", "ÿ"],
    ["nothing at all", ""],
  ])("takes %s", (_what, value) => {
    expect(isHeaderValue(value)).toBe(true);
  });

  it.each<[string, string]>([
    ["a line feed", "pk_1\n"],
    ["a carriage return and a line feed", "pk_1\r\n"],
    ["a space before it and a tab after it", " pk_1\t"],
  ])("takes a value with %s at its end, which a request is sent without", (_what, value) => {
    expect(isHeaderValue(value)).toBe(true);
  });

  it.each<[string, string]>([
    ["a line feed inside it", "pk\n_1"],
    ["a carriage return inside it", "pk\r_1"],
    ["a NUL", "pk_\u0000"],
    ["a control character", "pk_\u0001x"],
    ["the delete character", "pk_\u007fx"],
    ["a character past Latin-1", "pk_€"],
    ["the ellipsis a placeholder is written with", "pk_…"],
    ["half of a surrogate pair", "pk_\ud83d"],
  ])("refuses %s", (_what, value) => {
    expect(isHeaderValue(value)).toBe(false);
  });

  it("agrees with the runtime's own Headers on what it refuses to hold", () => {
    // The runtime refuses less than a request does: it holds a control character that the
    // request is then refused for. So every value it refuses is one this rule refuses, and the
    // rule is never the looser of the two.
    for (const value of ["pk\n_1", "pk\r_1", "pk_\u0000", "pk_€", "pk_…"]) {
      expect(() => new Headers({ "X-Probe": value }), JSON.stringify(value)).toThrow(TypeError);
      expect(isHeaderValue(value), JSON.stringify(value)).toBe(false);
    }

    for (const value of ["pk_1\n", " pk_1\t", "café", "a\tb", ""]) {
      expect(() => new Headers({ "X-Probe": value }), JSON.stringify(value)).not.toThrow();
      expect(isHeaderValue(value), JSON.stringify(value)).toBe(true);
    }
  });
});

describe("isEmptyHeaderValue", () => {
  it.each<[string, string]>([
    ["nothing at all", ""],
    ["a space", " "],
    ["a tab", "\t"],
    ["a line break", "\r\n"],
    ["every whitespace a request drops", " \t\r\n "],
  ])("answers true for %s, which a request sends as an empty value", (_what, value) => {
    expect(isEmptyHeaderValue(value)).toBe(true);
    expect(new Headers({ "X-Probe": value }).get("X-Probe")).toBe("");
  });

  it.each<[string, string, string]>([
    ["an id", "usr_1", "usr_1"],
    ["an id with whitespace at its ends", " usr_1\n", "usr_1"],
    ["a space between two words", "a b", "a b"],
    ["whitespace a request keeps, which is none of the four", " ", " "],
  ])("answers false for %s, which a request sends something of", (_what, value, sent) => {
    expect(isEmptyHeaderValue(value)).toBe(false);
    expect(new Headers({ "X-Probe": value }).get("X-Probe")).toBe(sent);
  });
});
