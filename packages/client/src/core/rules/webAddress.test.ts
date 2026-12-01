import { describe, expect, it } from "vite-plus/test";

import { MountayaConfigurationError } from "./errors.js";
import { assertWebAddresses, bareHostPattern, hasUrlScheme } from "./webAddress.js";
import { requestWebAddresses } from "./webAddresses.gen.js";

describe("hasUrlScheme", () => {
  it.each([
    ["an https address", "https://gateway.example.com/v1"],
    ["a scheme in capitals, which the text keeps", "HTTPS://GATEWAY.example:443/v1/../v2"],
    ["a scheme of letters, digits, plus, minus and dot", "git+ssh.v2-x://host"],
    ["a scheme with no slashes after it", "mailto:refuge@example.com"],
    ["a scheme and one character", "a:b"],
    ["a letter of Latin-1 after the scheme", "https://caf\u00e9.example"],
  ])("takes %s", (_what, text) => {
    expect(hasUrlScheme(text)).toBe(true);
  });

  it.each([
    ["a host alone", "gateway.example.com/v1"],
    ["a path", "/v1/x"],
    ["an address relative to the scheme", "//gateway.example.com"],
    ["a scheme and nothing after its colon", "https:"],
    ["a scheme opening on a digit", "1https://example.com"],
    ["a scheme holding an underscore", "my_scheme://example.com"],
    ["a colon with no scheme before it", ":example"],
    ["nothing at all", ""],
    ["a line feed after the scheme", "https://example.com/\n"],
    ["a carriage return inside it", "https://exa\rmple.com"],
    ["a line separator inside it", "https://exa\u2028mple.com"],
    ["a paragraph separator inside it", "https://exa\u2029mple.com"],
    ["a next line inside it", "https://exa\u0085mple.com"],
  ])("refuses %s", (_what, text) => {
    expect(hasUrlScheme(text)).toBe(false);
  });
});

describe("bareHostPattern", () => {
  it("reads a host, with a port or a path, as one, and an address with a scheme as none", () => {
    for (const host of ["gateway.example.com", "localhost:8080", "api.example.com/v1/x"]) {
      expect(bareHostPattern.test(host), host).toBe(true);
    }
    for (const other of ["https://gateway.example.com", "/v1", "gateway", ""]) {
      expect(bareHostPattern.test(other), other).toBe(false);
    }
  });
});

describe("assertWebAddresses", () => {
  /** The refusal a body is answered with, or undefined where it is taken. */
  const refusalOf = (operationId: string, body: unknown): string | undefined => {
    try {
      assertWebAddresses(operationId, JSON.stringify(body));

      return undefined;
    } catch (error) {
      expect(error).toBeInstanceOf(MountayaConfigurationError);

      return (error as Error).message;
    }
  };

  it("refuses a web address with no scheme where the contract types the member one", () => {
    expect(refusalOf("postOrganizationWebhookEndpoint", { url: "hooks.example.com/in" })).toBe(
      'postOrganizationWebhookEndpoint: body.url is "hooks.example.com/in"; pass it with its scheme, such as "https://hooks.example.com/in", since the contract types it an absolute address.',
    );
  });

  it("names the member by its path, a list's index included, in the order the mask names them", () => {
    const body = {
      contact: { booking_url: "https://refuge.example/book", website: "refuge.example" },
      media: { links: [{ url: "https://a.example" }, { url: "b.example/topo" }] },
    };

    expect(refusalOf("patchItineraryWaypoint", body)).toMatch(
      /^patchItineraryWaypoint: body\.contact\.website is "refuge\.example"; /,
    );
    expect(refusalOf("patchItineraryWaypoint", { media: body.media })).toMatch(
      /^patchItineraryWaypoint: body\.media\.links\[1\]\.url is "b\.example\/topo"; /,
    );
  });

  it("spells the fix generically where the value reads as no host", () => {
    expect(refusalOf("postOrganization", { website: "/our-page" })).toBe(
      'postOrganization: body.website is "/our-page"; pass it with its scheme, such as "https://" before its host, since the contract types it an absolute address.',
    );
  });

  it("never quotes an address that holds an @, where a password may stand", () => {
    const refusal = refusalOf("patchOrganizationAiProviderConfig", {
      base_url: "//admin:hunter2@gateway.example.com",
    });

    expect(refusal).toBe(
      'patchOrganizationAiProviderConfig: body.base_url is a web address with no scheme, and holds an "@", so its value is not quoted. Pass it with its scheme, such as "https://", since the contract types it an absolute address.',
    );
  });

  it("takes an address with a scheme, null, a value of another type, and a member it does not own", () => {
    // `null` clears an address the contract lets a caller clear, and a value of another shape is
    // the API's to answer for: only a string is an address to judge.
    for (const base_url of ["https://gateway.example.com", null, 42, { host: "x" }]) {
      expect(refusalOf("patchOrganizationAiProviderConfig", { base_url })).toBeUndefined();
    }
    expect(refusalOf("patchItineraryWaypoint", { contact: null, media: { links: "none" } })).toBe(
      undefined,
    );
    expect(refusalOf("patchItineraryWaypoint", [{ contact: { website: "x" } }])).toBeUndefined();
  });

  it("judges no string of an operation whose body holds no web address, and parses no body", () => {
    // The body is never parsed for such an operation, so even text that is no JSON costs nothing.
    expect(() => assertWebAddresses("patchItinerary", "not JSON")).not.toThrow();
    expect(() => assertWebAddresses("conformance", "{")).not.toThrow();
    // A name every object inherits names no operation.
    expect(() => assertWebAddresses("toString", "{")).not.toThrow();
    expect(() => assertWebAddresses("__proto__", "{")).not.toThrow();
  });

  it("reads the masks the contract prints, each operation's body a web address at least", () => {
    // The table's control: a printer that printed nothing would let every address through.
    expect(Object.keys(requestWebAddresses)).toContain("patchOrganizationAiProviderConfig");
    expect(requestWebAddresses.patchOrganizationAiProviderConfig).toEqual({ base_url: true });
  });
});
