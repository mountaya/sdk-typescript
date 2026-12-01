import { describe, expect, it } from "vite-plus/test";

import { isWebAddress, webAddressShape } from "./webAddress.js";

/**
 * The predicate is the reading half of a rule the API enforces on a write, so it is never
 * stricter than the API: a form that refuses a value the API accepts is a field its author
 * cannot fill.
 */
describe("isWebAddress", () => {
  it("accepts an absolute http or https address", () => {
    expect(isWebAddress("https://refuge-example.fr")).toBe(true);
    expect(isWebAddress("http://refuge-example.fr/reserver?jour=12")).toBe(true);
  });

  it("refuses the schemes a renderer would execute", () => {
    // These values reach an anchor's href and an image's src on an anonymous embed, where the
    // reader has no relationship with whoever wrote them.
    expect(isWebAddress("javascript:alert(1)")).toBe(false);
    expect(isWebAddress("data:text/html,<script>alert(1)</script>")).toBe(false);
    expect(isWebAddress("file:///etc/passwd")).toBe(false);
  });

  it("refuses an address with no host, and anything relative", () => {
    expect(isWebAddress("https://")).toBe(false);
    expect(isWebAddress("/reserver")).toBe(false);
    expect(isWebAddress("refuge-example.fr")).toBe(false);
    expect(isWebAddress("ask at the bar")).toBe(false);
    expect(isWebAddress("")).toBe(false);
  });

  it("refuses a scheme in capitals, which the contract's pattern refuses", () => {
    // The capital is what a phone keyboard writes at the start of a field.
    expect(isWebAddress("Https://www.example.com")).toBe(false);
    expect(isWebAddress("HTTP://example.com")).toBe(false);
  });

  it("refuses an address with one slash or none after the scheme", () => {
    // The platform's URL parser reads both as naming a host. The API finds none.
    expect(isWebAddress("https:example.com")).toBe(false);
    expect(isWebAddress("https:/example.com")).toBe(false);
  });

  it("refuses an address whose host does not follow the two slashes", () => {
    // The parser skips extra slashes and reads a backslash as one, so each of these parses
    // with a host the API does not find.
    expect(isWebAddress("https:///example.com")).toBe(false);
    expect(isWebAddress("https://\\example.com")).toBe(false);
    expect(isWebAddress("https://?jour=12")).toBe(false);
    expect(isWebAddress("https://#haut")).toBe(false);
  });

  it("refuses white space before the address and in its host", () => {
    expect(isWebAddress(" https://example.com")).toBe(false);
    expect(isWebAddress("https://example.com ")).toBe(false);
    expect(isWebAddress("https://exa mple.com")).toBe(false);
  });

  it.each([
    "https://example.com/a\tb",
    "https://example.com/a\u0001b",
    "https://example.com/a\u007fb",
  ])("refuses a control character in %j, as the API's parser does", (address) => {
    expect(isWebAddress(address)).toBe(false);
  });

  it.each([
    "https://example.com/sale-50%-off",
    "https://example.com/100%",
    "https://example.com/%zz",
    "https://example.com/#%",
    "https://example.com/?jour=12#a%2",
    "https://mar%ie@example.com/",
  ])("refuses the percent sign of %j, which two hexadecimal digits do not follow", (address) => {
    expect(isWebAddress(address)).toBe(false);
  });

  it("refuses an escape in the host that spells an ASCII character", () => {
    expect(isWebAddress("https://exa%6dple.com/")).toBe(false);
  });

  it("accepts a percent sign in the query and a well-formed escape anywhere", () => {
    // The API reads the query as written, so a bare percent sign passes there and nowhere else.
    expect(isWebAddress("https://example.com/?remise=50%")).toBe(true);
    expect(isWebAddress("https://example.com?remise=50%&code=%zz")).toBe(true);
    expect(isWebAddress("https://example.com/caf%C3%A9")).toBe(true);
    expect(isWebAddress("https://example.com/a%20b#c%20d")).toBe(true);
    expect(isWebAddress("https://marie%40refuge@example.com/")).toBe(true);
  });

  it("refuses a name ending in a number of another script's digits, on every runtime", () => {
    // Node 22's URL parser keeps the first of these, encoded into an ASCII label; Node 26 refuses
    // it. The rule decides before the parser does, so the answer is the same on both.
    expect(isWebAddress("https://refuge.example.١٢/")).toBe(false);
    expect(isWebAddress("https://refuge.example.١٢./")).toBe(false);
    expect(isWebAddress("https://refuge.example.۱۲/")).toBe(false);
    expect(isWebAddress("https://refuge.example.१२:8080/")).toBe(false);
    expect(isWebAddress("https://marie@refuge.example.１２/")).toBe(false);
  });

  it("leaves a name ending in ASCII digits, and an address literal, to the parser", () => {
    expect(isWebAddress("https://127.0.0.1/")).toBe(true);
    expect(isWebAddress("https://example.12/")).toBe(false);
    expect(isWebAddress("https://refuge.example.١٢a/")).toBe(false);
    expect(isWebAddress("https://[2001:db8::1]:8080/")).toBe(true);
    expect(isWebAddress("https://refuge2.example/")).toBe(true);
  });

  it("accepts a port, credentials, an address literal and a path that holds a space", () => {
    expect(isWebAddress("http://example.com:8080/reserver")).toBe(true);
    expect(isWebAddress("https://marie:secret@example.com/")).toBe(true);
    expect(isWebAddress("https://[2001:db8::1]/")).toBe(true);
    expect(isWebAddress("https://example.com/carte du refuge.pdf")).toBe(true);
  });
});

describe("webAddressShape", () => {
  it("is the contract's pattern, character for character and with no flag", () => {
    // The contract states `^https?://` on every web address a waypoint carries, and the API
    // holds a value to it as written.
    expect(webAddressShape.source).toBe("^https?:\\/\\/");
    expect(webAddressShape.flags).toBe("");
  });
});
