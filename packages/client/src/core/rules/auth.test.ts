import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vite-plus/test";

import {
  assertCredential,
  type CookieCredential,
  type Credential,
  credentialHeaders,
  type PublishableCredential,
  type SessionTokenSource,
  sessionExpiryOf,
  sessionUserOf,
  wantsCookies,
} from "./auth.js";
import { MountayaConfigurationError } from "./errors.js";

/** Refuses anything but `false`, so a probe that stopped being false fails to compile. */
const refuted = <T extends false>(_probe: T): void => {};

/** Requires `true`, so a positive control cannot go vacuous. */
const held = <T extends true>(_probe: T): void => {};

/**
 * A credential as a JavaScript caller, or a TypeScript one past a cast, can pass it: typed as
 * the union so the call compiles, and carrying whatever the case needs.
 */
const unchecked = (value: unknown): Credential => value as Credential;

/** A session source as a JavaScript caller can write one, typed as one for the same reason. */
const uncheckedSource = (value: unknown): SessionTokenSource => value as SessionTokenSource;

/** The operations that mint, rotate and disable a share link, by the contract's operationId. */
const SHARE_LINK_WRITES = [
  "postItineraryShareLink",
  "postItineraryShareLinkRotate",
  "deleteItineraryShareLink",
  "postCollectionShareLink",
  "postCollectionShareLinkRotate",
  "deleteCollectionShareLink",
];

describe("the credential types", () => {
  it("admit each shape a credential takes", () => {
    // The controls, so a union that resolved to `never` cannot refute everything below while
    // reading exactly like one that resolved correctly.
    held<{ publishableKey: string } extends Credential ? true : false>(true);
    held<{ publishableKey: string; sessionToken: string } extends Credential ? true : false>(true);
    held<{ secretKey: string } extends Credential ? true : false>(true);
    held<{ shareToken: string; cookie: boolean } extends Credential ? true : false>(true);
    held<{ cookie: true } extends Credential ? true : false>(true);
  });

  it("name no user: the session token does", () => {
    // A credential member naming the user would be a second statement of what the token states,
    // free to disagree with it.
    type Members = keyof PublishableCredential | keyof CookieCredential;
    refuted<"userId" extends Members ? true : false>(false);
  });

  it("admit a session token that is a function answering a token, and no other function", () => {
    // The function is how one client follows a token that rotates, and `undefined` is its
    // answer before the first mint. A function answering anything else is no session token.
    held<
      { publishableKey: string; sessionToken: () => string | undefined } extends Credential
        ? true
        : false
    >(true);
    refuted<
      { publishableKey: string; sessionToken: () => number } extends Credential ? true : false
    >(false);
    refuted<{ cookie: true; sessionToken: () => string } extends Credential ? true : false>(false);
  });

  it("admit no cookie beside a key, and no cookie credential that is false or carries a key", () => {
    // Read as a cookie credential, `{ publishableKey, cookie: false }` would send no key: every
    // REST call answers 401 while the map, handed the key, works. A key credential takes no
    // `cookie`, and the cookie credential takes no key.
    refuted<{ publishableKey: string; cookie: false } extends Credential ? true : false>(false);
    refuted<{ publishableKey: string; cookie: true } extends Credential ? true : false>(false);
    refuted<{ secretKey: string; cookie: false } extends Credential ? true : false>(false);
    refuted<{ cookie: false } extends Credential ? true : false>(false);
    refuted<{ cookie: true; sessionToken: string } extends Credential ? true : false>(false);
  });
});

describe("assertCredential refusing a credential that cannot work", () => {
  it.each([
    ["a publishable key beside cookie: false", { cookie: false, publishableKey: "pk_live_1" }],
    ["a publishable key beside cookie: true", { cookie: true, publishableKey: "pk_live_1" }],
    ["a secret key beside cookie: false", { cookie: false, secretKey: "sk_live_1" }],
    // Read as a cookie credential, a secret pasted into the publishable slot would skip the
    // prefix refusal and reach the map in a browser.
    ["a secret pasted as publishable beside a cookie", { cookie: false, publishableKey: "sk_1" }],
  ])("refuses %s, since a cookie carries no key", (_label, credential) => {
    expect(() => assertCredential(unchecked(credential))).toThrow(MountayaConfigurationError);
    expect(() => assertCredential(unchecked(credential))).toThrow(/cookie/);
  });

  it.each([
    [
      "a publishable key",
      { publishableKey: "pk_test_abc", secretKey: "sk_test_abc" },
      "publishableKey",
    ],
    ["a share token", { secretKey: "sk_test_abc", shareToken: "share_abc" }, "shareToken"],
    ["a session token", { secretKey: "sk_test_abc", sessionToken: "sess_abc" }, "sessionToken"],
    [
      "a session token that is a function",
      { secretKey: "sk_test_abc", sessionToken: () => "sess_abc" },
      "sessionToken",
    ],
  ])(
    "refuses a secret key beside %s, since a secret key is sent alone, naming no value",
    (_label, credential, part) => {
      // Read as a secret credential, the other part would never be sent, and read as the other
      // kind, the secret would reach whatever that kind is sent to.
      expect(() => assertCredential(unchecked(credential))).toThrow(
        `credential carries secretKey beside ${part}, which no credential does: a secret key is sent alone, to postSession. Drop ${part} to mint sessions with the secret key, or drop secretKey `,
      );
    },
  );

  it("names the credential a secret key's session token belongs in", () => {
    expect(() =>
      assertCredential(unchecked({ secretKey: "sk_test_abc", sessionToken: "sess_abc" })),
    ).toThrow(
      /or drop secretKey and pass \{ publishableKey, sessionToken \}, since a session token accompanies a publishable key\.$/,
    );
    expect(() =>
      assertCredential(unchecked({ secretKey: "sk_test_abc", shareToken: "share_abc" })),
    ).toThrow(/or drop secretKey to authenticate with the shareToken\.$/);
  });

  it("reads a part left blank beside a secret key as none, as an unset environment variable leaves it", () => {
    expect(() =>
      assertCredential(
        unchecked({ publishableKey: " ", secretKey: "sk_test_abc", shareToken: "" }),
      ),
    ).not.toThrow();
  });

  it.each([
    ["an empty object", {}],
    ["cookie: false alone", { cookie: false }],
    ["a user id alone, which no credential takes", { userId: "u1" }],
    ["a session token with no publishable key", { cookie: true, sessionToken: "sess_1" }],
  ])("refuses %s, which is no credential at all", (_label, credential) => {
    expect(() => assertCredential(unchecked(credential))).toThrow(MountayaConfigurationError);
    expect(() => assertCredential(unchecked(credential))).toThrow(/publishableKey/);
  });

  it.each([
    ["undefined", undefined],
    ["null", null],
    ["a bare key", "pk_live_1"],
  ])("refuses a credential that is %s, naming the option", (_label, credential) => {
    // `credential: process.env.KEY` in a JavaScript caller, or a configuration read that came
    // back empty: a TypeError from deep inside the transport names neither.
    expect(() => assertCredential(unchecked(credential))).toThrow(MountayaConfigurationError);
    expect(() => assertCredential(unchecked(credential))).toThrow(/^credential is /);
  });

  it.each([
    ["publishableKey", { publishableKey: 42 }],
    ["secretKey", { secretKey: { key: "sk_1" } }],
    ["shareToken", { shareToken: 1 }],
    ["sessionToken", { publishableKey: "pk_live_1", sessionToken: 5 }],
    ["cookie", { cookie: "yes" }],
  ])(
    "refuses a %s of the wrong type, naming the member and never its value",
    (member, credential) => {
      const refusal = (): void => {
        assertCredential(unchecked(credential));
      };

      expect(refusal).toThrow(MountayaConfigurationError);
      expect(refusal).toThrow(`credential.${member} is a`);
      // A key's value is a secret, whatever its type, so a refusal names its type alone.
      expect(refusal).not.toThrow(/42|sk_1/);
    },
  );

  it("reads a member written as undefined as omitted, as every client option does", () => {
    // A host forwarding an optional token writes `{ publishableKey, shareToken: route.token }`
    // off a share route, and the absent token must leave a publishable key rather than a share
    // credential whose token is `undefined`.
    expect(() =>
      assertCredential(unchecked({ publishableKey: "pk_live_1", shareToken: undefined })),
    ).not.toThrow();
    expect(() =>
      assertCredential(unchecked({ cookie: undefined, publishableKey: "pk_live_1" })),
    ).not.toThrow();
    expect(() =>
      assertCredential(unchecked({ cookie: true, publishableKey: undefined })),
    ).not.toThrow();
    expect(
      credentialHeaders(unchecked({ publishableKey: "pk_1", shareToken: undefined }), {
        acceptsShareToken: true,
        method: "GET",
      }),
    ).toEqual({ "X-API-Key": "pk_1" });
    expect(wantsCookies(unchecked({ cookie: true, publishableKey: undefined }))).toBe(true);
  });
});

describe("assertCredential", () => {
  it("accepts each of the four credentials", () => {
    expect(() => assertCredential({ publishableKey: "pk_live_1" })).not.toThrow();
    expect(() =>
      assertCredential({ publishableKey: "pk_live_1", sessionToken: "sess_a" }),
    ).not.toThrow();
    expect(() => assertCredential({ secretKey: "sk_live_1" })).not.toThrow();
    expect(() => assertCredential({ shareToken: "share_abc" })).not.toThrow();
  });

  it("names the specific mistake when a secret key is passed as publishable", () => {
    // The two are copied from adjacent rows of the same settings page, so this is the
    // most likely confusion of the four and the one worth spelling out.
    expect(() => assertCredential({ publishableKey: "sk_live_1" })).toThrow(
      /looks like a secret key/,
    );
  });

  it("rejects a wrong prefix in every slot", () => {
    expect(() => assertCredential({ publishableKey: "nope" })).toThrow(MountayaConfigurationError);
    expect(() => assertCredential({ secretKey: "pk_live_1" })).toThrow(MountayaConfigurationError);
    expect(() => assertCredential({ shareToken: "pk_live_1" })).toThrow(MountayaConfigurationError);
    expect(() =>
      assertCredential({ publishableKey: "pk_live_1", sessionToken: "pk_live_1" }),
    ).toThrow(/sessionToken must start/);
  });
});

describe("assertCredential naming the member it refuses", () => {
  it.each<[string, Credential, string]>([
    [
      "a secret key",
      { secretKey: "live_1" },
      'credential.secretKey must start with "sk_". Pass the secret key as it was issued: nothing of the value is quoted here.',
    ],
    [
      "a secret key holding a publishable one",
      { secretKey: "pk_live_1" },
      'credential.secretKey must start with "sk_". This looks like a publishable key: pass it as { publishableKey }.',
    ],
    [
      "a publishable key",
      { publishableKey: "nope" },
      'credential.publishableKey must start with "pk_". Received a value starting with "nop".',
    ],
    [
      "a publishable key holding a secret one",
      { publishableKey: "sk_live_1" },
      'credential.publishableKey must start with "pk_". This looks like a secret key: pass it as { secretKey }, and only from a server.',
    ],
    [
      "a share token",
      { shareToken: "pk_live_1" },
      'credential.shareToken must start with "share_".',
    ],
    [
      "a session token",
      { publishableKey: "pk_live_1", sessionToken: "pk_live_1" },
      'credential.sessionToken must start with "sess_".',
    ],
  ])("names %s by the path a caller writes it at", (_slot, credential, message) => {
    const refuse = () => assertCredential(credential);

    expect(refuse).toThrow(MountayaConfigurationError);
    expect(refuse).toThrow(message);
  });

  it.each(["0123456789abcdef0123456789abcdef", "Sk_qvz7_0001", "9f8e7d6c5b4a39281706"])(
    "quotes nothing of the value %j in the secret key's slot",
    (secretKey) => {
      // A value that lands in the secret slot is a secret until proven otherwise: a key pasted
      // without its prefix, or another service's. Three of its characters in a log are three
      // too many, where the publishable slot's are what tells a reader which value landed there.
      let refusal = "";
      try {
        assertCredential({ secretKey });
      } catch (error) {
        refusal = error instanceof MountayaConfigurationError ? error.message : String(error);
      }

      expect(refusal).toMatch(/^credential\.secretKey must start with "sk_"\./);
      expect(refusal).not.toContain("starting with");
      for (let start = 0; start + 3 <= secretKey.length; start += 1) {
        expect(refusal).not.toContain(secretKey.slice(start, start + 3));
      }
    },
  );

  it("quotes the first three characters of a value in the publishable key's slot", () => {
    expect(() => assertCredential({ publishableKey: "0123456789abcdef" })).toThrow(
      'credential.publishableKey must start with "pk_". Received a value starting with "012".',
    );
  });

  it("reads the prefix and never what follows it, its length least of all", () => {
    // The contract's rule: the local check is the prefix, since the server alone knows what it
    // issued and a second copy of its format would refuse the day the format widens.
    expect(() => assertCredential({ secretKey: "sk_" })).not.toThrow();
    expect(() => assertCredential({ publishableKey: "pk_" })).not.toThrow();
    expect(() => assertCredential({ shareToken: "share_" })).not.toThrow();
    expect(() =>
      assertCredential({ publishableKey: "pk_bad", sessionToken: "sess_" }),
    ).not.toThrow();
  });

  it.each<[string, Credential, string]>([
    ["a line break inside a key", { publishableKey: "pk_live\n_1" }, "credential.publishableKey"],
    ["a NUL inside a secret key", { secretKey: "sk_live\u0000_1" }, "credential.secretKey"],
    [
      "a control character inside a share token",
      { shareToken: "share_abc\u0001def" },
      "credential.shareToken",
    ],
    [
      "a character outside Latin-1 in a session token",
      { publishableKey: "pk_live_1", sessionToken: "sess_\u20ac1" },
      "credential.sessionToken",
    ],
    [
      "a letter of Latin-1 inside a key",
      { publishableKey: "pk_live_\u00e9" },
      "credential.publishableKey",
    ],
    [
      "a no-break space inside a session token",
      { publishableKey: "pk_live_1", sessionToken: "sess_a\u00a0bc" },
      "credential.sessionToken",
    ],
    ["a tab inside a share token", { shareToken: "share_abc\tdef" }, "credential.shareToken"],
  ])(
    "refuses %s, which no request header carries, without quoting it",
    (_what, credential, member) => {
      // Sent as it is, the runtime's fetch refuses the request and the call is reported, after
      // its retries, as a connection failure telling the reader to check the network, or the
      // runtime sends a letter of Latin-1 as bytes the API reads as other letters.
      const refuse = () => assertCredential(credential);

      expect(refuse).toThrow(MountayaConfigurationError);
      expect(refuse).toThrow(
        `${member} holds a character no request header carries, since a header carries printable ASCII alone: a line break, a tab or another control character, at either end or inside it, or a character past ASCII, a letter of Latin-1 such as \u00e9 among them. Pass it as it was issued, with no line break around it.`,
      );
      expect(refuse).not.toThrow(/live|abc|usr/);
    },
  );

  it("reads a key that holds an ellipsis as the placeholder it is", () => {
    // What a reader pastes from a snippet that writes a key as "pk_" and an ellipsis.
    expect(() => assertCredential({ publishableKey: "pk_\u2026" })).toThrow(
      "credential.publishableKey holds a character no request header carries, since a header carries printable ASCII alone: a line break, a tab or another control character, at either end or inside it, or a character past ASCII, a letter of Latin-1 such as \u00e9 among them. It reads as a placeholder: replace it with the value your organization was issued.",
    );
  });

  it("refuses a key read with the line break that closes its file, and takes one with spaces around it", () => {
    // A header carries printable ASCII alone, its ends included: a runtime may send the value
    // without the line break, and the contract holds every SDK to one answer rather than to
    // what each runtime does at the ends. Spaces are printable, so a key they stand around is
    // carried, and is refused only where they stand before its prefix.
    expect(() => assertCredential({ secretKey: "sk_live_1\n" })).toThrow(
      /^credential\.secretKey holds a character no request header carries/,
    );
    expect(() =>
      assertCredential({ publishableKey: "pk_live_1", sessionToken: "sess_1\n" }),
    ).toThrow(/^credential\.sessionToken holds a character no request header carries/);
    expect(() => assertCredential({ publishableKey: "pk_live_1 " })).not.toThrow();
    expect(() => assertCredential({ publishableKey: " pk_live_1" })).toThrow(
      'credential.publishableKey must start with "pk_".',
    );
  });

  it("reads a key of whitespace alone, a line break or a tab included, as a missing one", () => {
    // What an unset environment variable read with its closing line break arrives as: no key at
    // all, refused as a credential carrying none rather than as a character no header carries.
    expect(() => assertCredential({ publishableKey: "\n" })).toThrow(
      /^credential carries no publishableKey, secretKey, shareToken or cookie: true/,
    );
    expect(() => assertCredential({ publishableKey: "pk_live_1", shareToken: "\t" })).not.toThrow();
  });

  it("takes every character a key and a token are issued with", () => {
    expect(() =>
      assertCredential({
        publishableKey: "pk_0123456789abcdefABCDEF-_.~",
        sessionToken: "sess_eyJhbGciOiJIUzI1NiJ9.e30.abc+/=",
      }),
    ).not.toThrow();
    expect(() => assertCredential({ shareToken: "share_0123456789abcdef" })).not.toThrow();
    expect(() => assertCredential({ cookie: true })).not.toThrow();
  });
});

describe("the secret-key browser guard", () => {
  it("refuses a secret key where window and document exist", () => {
    // The second of two defences. The browser entry point not exporting the credential
    // is the first; this catches a bundler resolving the Node condition into a browser
    // build, which that entry point cannot.
    vi.stubGlobal("window", {});
    vi.stubGlobal("document", {});

    expect(() => assertCredential({ secretKey: "sk_live_1" })).toThrow(/never reach a browser/);
  });

  it("still allows a publishable key and a session token in a browser", () => {
    vi.stubGlobal("window", {});
    vi.stubGlobal("document", {});

    expect(() =>
      assertCredential({ publishableKey: "pk_live_1", sessionToken: "sess_a" }),
    ).not.toThrow();
  });

  it("refuses a secret key in a React Native application, whose bundle ships to every device", () => {
    // React Native resolves no browser entry point and holds no document, so the entry point
    // that leaves the secret key out never reaches it: the runtime refusal is the one defence.
    vi.stubGlobal("navigator", { product: "ReactNative" });

    expect(() => assertCredential({ secretKey: "sk_live_1" })).toThrow(/or a mobile application/);
    expect(() =>
      assertCredential({ publishableKey: "pk_live_1", sessionToken: "sess_a" }),
    ).not.toThrow();
  });

  it("reads a navigator naming another product, or none, as a server", () => {
    // Node's own `navigator` names no product, and a worker's names `Gecko`.
    for (const navigator of [{}, { product: "Gecko" }, { product: 42 }, undefined]) {
      vi.stubGlobal("navigator", navigator);

      expect(
        () => assertCredential({ secretKey: "sk_live_1" }),
        JSON.stringify(navigator),
      ).not.toThrow();
    }
  });

  it("answers for a page alone: a worker's scope, which a server-side runtime has too, is not refused", () => {
    // The reach the guard states. A browser's worker and a server-side worker runtime both hold
    // a worker scope and no document, and a secret key belongs in the second.
    vi.stubGlobal("WorkerGlobalScope", class {});
    vi.stubGlobal("self", globalThis);

    expect(() => assertCredential({ secretKey: "sk_live_1" })).not.toThrow();

    vi.stubGlobal("window", {});

    expect(() => assertCredential({ secretKey: "sk_live_1" })).not.toThrow();
  });
});

describe("credentialHeaders", () => {
  it("sends the session token ALONGSIDE the publishable key, not instead of it", () => {
    // The single most consequential detail of the credential model. A client that
    // replaced the key with the session would 401 on every request.
    expect(
      credentialHeaders({ publishableKey: "pk_1", sessionToken: "sess_1" }, { method: "GET" }),
    ).toEqual({
      "X-API-Key": "pk_1",
      "X-Session-Token": "sess_1",
    });
  });

  it("sends a share token INSTEAD of an API key where the operation accepts one", () => {
    const headers = credentialHeaders(
      { shareToken: "share_1" },
      { acceptsShareToken: true, method: "GET" },
    );

    expect(headers).toEqual({ "X-Share-Token": "share_1" });
    expect(headers).not.toHaveProperty("X-API-Key");
  });

  it("sends the share token alone when a key rides beside it", () => {
    // A share token REPLACES the key, and the server, sent both, reads the key and ignores the
    // token, so the pair is resolved here rather than sent. The type admits the pair, because
    // a union of object types accepts the members of every alternative.
    const both: Credential = { publishableKey: "pk_1", shareToken: "share_1" };

    expect(credentialHeaders(both, { acceptsShareToken: true, method: "GET" })).toEqual({
      "X-Share-Token": "share_1",
    });
    expect(() => credentialHeaders(both, { method: "GET" })).toThrow(MountayaConfigurationError);
  });

  it("refuses a share token wherever the operation does not declare one, read or write", () => {
    // Read off the declaration, never the method. A write refuses a share token because no
    // write declares one, and a read no share link reaches refuses it the same way: the server
    // would answer both with a 401 as if no credential had been sent, or a 400 when validation
    // fails first, and neither names the rule.
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      expect(() => credentialHeaders({ shareToken: "share_1" }, { method })).toThrow(/read-only/);
    }
    expect(() =>
      credentialHeaders(
        { shareToken: "share_1" },
        { method: "GET", operationId: "getItineraries" },
      ),
    ).toThrow(/getItineraries does not accept a share token/);
  });

  it("names, for a share token on a write, the scope the share link's own writes declare", () => {
    // The sentence sends its reader to a key that mints, rotates and disables a link, so the
    // scope it names is the one those operations state, read here from their generated doc
    // comments: a scope the contract renames reddens this case and not a caller's log.
    const operations = readFileSync(
      join(import.meta.dirname, "../../rest/operations.gen.ts"),
      "utf8",
    );
    const scopes = new Set<string>();
    for (const operationId of SHARE_LINK_WRITES) {
      const comment = new RegExp(
        `Requires a publishable key with the \`([a-z-]+)\` scope\\.\\n(?: \\* [^\\n]*\\n)* \\*/\\nexport const ${operationId} = `,
      ).exec(operations);
      scopes.add(comment?.[1] ?? `no scope sentence above ${operationId}`);
    }
    expect([...scopes]).toEqual(["studio-embedded"]);

    let refusal = "";
    try {
      credentialHeaders(
        { shareToken: "share_1" },
        { method: "POST", operationId: "postItineraryShareLink" },
      );
    } catch (error) {
      refusal = error instanceof MountayaConfigurationError ? error.message : String(error);
    }
    expect(refusal).toContain(
      "take a publishable key with the `studio-embedded` scope and a session token minted for `studio-embedded` naming a member",
    );
    expect(refusal.match(/`[a-z-]+` scope/g)).toEqual(["`studio-embedded` scope"]);
  });

  it("allows a share token wherever the operation declares one, whatever the method says", () => {
    for (const method of ["get", "GET", "head", "OPTIONS"]) {
      expect(() =>
        credentialHeaders({ shareToken: "share_1" }, { acceptsShareToken: true, method }),
      ).not.toThrow();
    }
  });

  it("refuses every credential that carries no session token where the operation requires one", () => {
    // The server's answer is a 401 naming nothing; the local one names the session token.
    const without: readonly Credential[] = [
      { publishableKey: "pk_1" },
      { secretKey: "sk_1" },
      { shareToken: "share_1" },
    ];

    for (const credential of without) {
      expect(() => credentialHeaders(credential, { method: "GET", requiresSession: true })).toThrow(
        MountayaConfigurationError,
      );
    }

    expect(
      credentialHeaders(
        { publishableKey: "pk_1", sessionToken: "sess_1" },
        { method: "GET", requiresSession: true },
      ),
    ).toEqual({ "X-API-Key": "pk_1", "X-Session-Token": "sess_1" });
  });

  it("requires no session token where the operation declares none", () => {
    // The control on the rule above: absent means "a publishable key alone may call it".
    expect(credentialHeaders({ publishableKey: "pk_1" }, { method: "GET" })).toEqual({
      "X-API-Key": "pk_1",
    });
  });

  it("names no user in any header: the session token does", () => {
    expect(
      credentialHeaders(
        { publishableKey: "pk_1", sessionToken: "sess_1" },
        { actsAsMember: true, method: "POST", requiresSession: true },
      ),
    ).toEqual({ "X-API-Key": "pk_1", "X-Session-Token": "sess_1" });
  });
});

describe("the secret key's reach", () => {
  /** What `postSession` declares: a secret key authenticates it, and it names no person. */
  const postSessionDeclaration = {
    method: "POST",
    operationId: "postSession",
    requiresSecretKey: true,
  } as const;

  it("sends a secret key to the operation a secret key authenticates", () => {
    expect(credentialHeaders({ secretKey: "sk_1" }, postSessionDeclaration)).toEqual({
      "X-API-Key": "sk_1",
    });
  });

  it("refuses a secret key on every other operation that takes a credential, a read as much as a write", () => {
    // The API answers a secret key on an operation it does not authenticate with a 401 as if
    // nothing had been sent, so the key a server holds is refused where it would be ignored.
    for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE"]) {
      expect(() => credentialHeaders({ secretKey: "sk_1" }, { method })).toThrow(
        MountayaConfigurationError,
      );
    }
    expect(() =>
      credentialHeaders({ secretKey: "sk_1" }, { method: "GET", operationId: "getItinerary" }),
    ).toThrow(/getItinerary does not take a secret key/);
    expect(() =>
      credentialHeaders(
        { secretKey: "sk_1" },
        { method: "GET", operationId: "getOrganizationMembers", requiresSession: true },
      ),
    ).toThrow(/mint a session token/i);
  });

  it("refuses every other credential on the operation a secret key authenticates", () => {
    // A browser minting its own session is the mistake: a publishable key there is answered
    // with a 401 naming nothing, and a share token or a session token cannot mint one either.
    const others: readonly Credential[] = [
      { publishableKey: "pk_1" },
      { publishableKey: "pk_1", sessionToken: "sess_1" },
      { shareToken: "share_1" },
      { publishableKey: "pk_1", shareToken: "share_1" },
    ];

    for (const credential of others) {
      expect(() => credentialHeaders(credential, postSessionDeclaration)).toThrow(
        /postSession is authenticated by a secret key alone/,
      );
    }
  });

  it("reads neither refusal against a cookie credential, which is outside the published contract", () => {
    expect(credentialHeaders({ cookie: true }, postSessionDeclaration)).toEqual({});
  });
});

describe("a session token for the member a call acts as", () => {
  /** What a `studio-embedded` write declares: it acts as a member, with a session token. */
  const memberWrite = {
    actsAsMember: true,
    method: "PATCH",
    operationId: "patchItinerary",
    requiresSession: true,
  } as const;

  /** A source holding `token`, minted for `userId`: `null` for none, undefined where untold. */
  const sourceOf = (token: string | undefined, userId?: string | null): SessionTokenSource => ({
    getSnapshot: () => ({ error: undefined, isLoading: false, token, userId }),
    subscribe: () => () => undefined,
  });

  it("sends the call under a source that reports a token minted for a user", () => {
    expect(
      credentialHeaders(
        { publishableKey: "pk_1", sessionToken: sourceOf("sess_1", "usr_1") },
        memberWrite,
      ),
    ).toEqual({ "X-API-Key": "pk_1", "X-Session-Token": "sess_1" });
  });

  it("refuses the call under a source that reports a token minted without user_id", () => {
    // The API answers it with a 401 that names no rule; the refusal names the mint.
    const refuse = () =>
      credentialHeaders(
        { publishableKey: "pk_1", sessionToken: sourceOf("sess_1", null) },
        memberWrite,
      );

    expect(refuse).toThrow(MountayaConfigurationError);
    expect(refuse).toThrow(
      /^patchItinerary acts as the user its session token was minted for, and credential\.sessionToken holds a token minted without user_id.*postSession's user_id/,
    );
  });

  it("sends the call where the client is not told whom the token names, for the API to decide", () => {
    for (const sessionToken of ["sess_1", () => "sess_1", sourceOf("sess_1")]) {
      expect(credentialHeaders({ publishableKey: "pk_1", sessionToken }, memberWrite)).toEqual({
        "X-API-Key": "pk_1",
        "X-Session-Token": "sess_1",
      });
    }
  });

  it("refuses nothing for a user where the operation does not act as one", () => {
    // A management read and an operation acting as nobody take a token minted without `user_id`.
    for (const actsAsMember of [false, undefined]) {
      expect(
        credentialHeaders(
          { publishableKey: "pk_1", sessionToken: sourceOf("sess_1", null) },
          { actsAsMember, method: "GET", requiresSession: true },
        ),
      ).toEqual({ "X-API-Key": "pk_1", "X-Session-Token": "sess_1" });
    }
  });

  it("names the user_id to mint for where a member's call carries no token", () => {
    const refuse = () => credentialHeaders({ publishableKey: "pk_1" }, memberWrite);

    expect(refuse).toThrow(MountayaConfigurationError);
    expect(refuse).toThrow(
      /^patchItinerary acts as a member, so it requires a session token minted for that member beside the publishable key\. .*giving user_id the user it acts as, and pass \{ publishableKey, sessionToken \}/,
    );
  });

  it("names the user_id where a token held as a function or a source answers none", () => {
    for (const sessionToken of [() => undefined, sourceOf(undefined)]) {
      expect(() =>
        credentialHeaders({ publishableKey: "pk_1", sessionToken }, memberWrite),
      ).toThrow(/mint the token with postSession's user_id set to the user it acts as/);
    }
  });

  it("names no user where the call that requires a token acts as nobody", () => {
    // A management read and every Data API query take a token minted without `user_id`, so the
    // refusal asks for a token and nothing more.
    expect(() =>
      credentialHeaders(
        { publishableKey: "pk_1" },
        { method: "GET", operationId: "getOrganizationMembers", requiresSession: true },
      ),
    ).toThrow(
      /^getOrganizationMembers requires a session token beside the publishable key\.(?!.*user_id)/,
    );
  });

  it("tells a secret key on a member's call to mint for that member", () => {
    expect(() => credentialHeaders({ secretKey: "sk_1" }, memberWrite)).toThrow(
      /giving postSession's user_id the member this call acts as/,
    );
  });
});

describe("what a session source reports of its token", () => {
  it("reads the user and the expiry a source reports, and nothing of a string or a function", () => {
    const expiresAt = new Date("2026-10-23T09:00:00Z");
    const source: SessionTokenSource = {
      getSnapshot: () => ({
        error: undefined,
        expiresAt,
        isLoading: false,
        token: "sess_1",
        userId: "usr_1",
      }),
      subscribe: () => () => undefined,
    };

    expect(sessionUserOf({ publishableKey: "pk_1", sessionToken: source })).toBe("usr_1");
    expect(sessionExpiryOf({ publishableKey: "pk_1", sessionToken: source })).toBe(expiresAt);
    for (const credential of [
      { publishableKey: "pk_1", sessionToken: "sess_1" },
      { publishableKey: "pk_1", sessionToken: () => "sess_1" },
      { cookie: true },
    ] satisfies Credential[]) {
      expect(sessionUserOf(credential)).toBeUndefined();
      expect(sessionExpiryOf(credential)).toBeUndefined();
    }
  });

  it("reads what a source of the caller's own answers as nothing where it is no user or no instant", () => {
    // A source a JavaScript caller writes may report anything there.
    const answering = (userId: unknown, expiresAt: unknown): SessionTokenSource =>
      uncheckedSource({
        getSnapshot: () => ({
          error: undefined,
          expiresAt,
          isLoading: false,
          token: "sess_1",
          userId,
        }),
        subscribe: () => () => undefined,
      });

    expect(
      sessionUserOf({ publishableKey: "pk_1", sessionToken: answering(42, "soon") }),
    ).toBeUndefined();
    expect(
      sessionExpiryOf({
        publishableKey: "pk_1",
        sessionToken: answering(null, new Date(Number.NaN)),
      }),
    ).toBeUndefined();
    expect(
      sessionUserOf({ publishableKey: "pk_1", sessionToken: answering(null, undefined) }),
    ).toBeNull();
  });
});

describe("an operation that takes no credential", () => {
  it("is sent nothing any credential holds, and refuses none", () => {
    // `postOrganizationLookup` declares an empty `security`: the key it resolves rides in the
    // body. A share token is not refused there, and a secret key is not sent there.
    const lookup = {
      method: "POST",
      operationId: "postOrganizationLookup",
      takesNoCredential: true,
    } as const;
    const credentials: readonly Credential[] = [
      { publishableKey: "pk_1", sessionToken: "sess_1" },
      { secretKey: "sk_1" },
      { shareToken: "share_1" },
      { cookie: true, shareToken: "share_1" },
      { cookie: true },
    ];

    for (const credential of credentials) {
      expect(credentialHeaders(credential, lookup)).toEqual({});
    }
  });
});

describe("the cookie credential", () => {
  it("sends no auth header, because the browser attaches the cookie", () => {
    // The SPA cannot read an httpOnly session cookie, so it cannot build a header from
    // one. This credential exists precisely for that case.
    expect(credentialHeaders({ cookie: true }, { method: "GET" })).toEqual({});
  });

  it("is read against no operation's declaration, being outside the published contract", () => {
    // The web application's own session. It is not refused where an operation accepts no share
    // token, requires a session token or acts as a member, its session already naming its user:
    // whatever the server makes of it is the server's answer.
    expect(
      credentialHeaders(
        { cookie: true },
        { actsAsMember: true, method: "POST", operationId: "postAgentRun", requiresSession: true },
      ),
    ).toEqual({});
  });

  it("asks for ambient cookies; a publishable key does NOT", () => {
    // Sending a cookie alongside a scoped key lets the cookie's broader session outrank
    // the key, so an embed would silently see more than its key permits.
    expect(wantsCookies({ cookie: true })).toBe(true);
    expect(wantsCookies({ publishableKey: "pk_1" })).toBe(false);
    expect(wantsCookies({ secretKey: "sk_1" })).toBe(false);
  });

  it("lets a share link opt into cookies, for a visitor who is also signed in", () => {
    // The server answers a signed-in visitor a richer projection than an anonymous one.
    expect(wantsCookies({ shareToken: "share_1" })).toBe(false);
    expect(wantsCookies({ cookie: true, shareToken: "share_1" })).toBe(true);
    // And the share header still replaces the API key either way.
    expect(
      credentialHeaders(
        { cookie: true, shareToken: "share_1" },
        { acceptsShareToken: true, method: "GET" },
      ),
    ).toEqual({
      "X-Share-Token": "share_1",
    });
  });

  it("lets that visitor read through their own session where no share token is taken", () => {
    // A signed-in visitor of a share view may read beyond the link, their own itineraries for
    // one, and no such read declares a share token. The server ignores the token there and
    // answers the session, so the read is sent with the cookie alone rather than refused, and
    // the token stays off an operation that does not declare it. The Data API's POST is a read.
    const visitor = { cookie: true, shareToken: "share_1" } as const;

    expect(credentialHeaders(visitor, { method: "GET", operationId: "getItineraries" })).toEqual(
      {},
    );
    expect(
      credentialHeaders(visitor, {
        method: "POST",
        operationId: "getDirections",
        read: true,
        requiresSession: true,
      }),
    ).toEqual({});
    // Asking for no cookie is asking for the token alone, which is refused there.
    expect(() =>
      credentialHeaders(
        { shareToken: "share_1" },
        { method: "GET", operationId: "getItineraries" },
      ),
    ).toThrow(/getItineraries does not accept a share token/);
  });

  it("still refuses that visitor a write, the link being read-only whatever rides with it", () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      expect(() => credentialHeaders({ cookie: true, shareToken: "share_1" }, { method })).toThrow(
        MountayaConfigurationError,
      );
    }
  });

  it("is accepted without a prefix check, having no secret to check", () => {
    expect(() => assertCredential({ cookie: true })).not.toThrow();
  });
});

describe("a session token that is a function", () => {
  it("is accepted at construction without being called", () => {
    // Before the first mint it has nothing to answer, and a check at construction would read
    // a token that is gone by the first request.
    const sessionToken = vi.fn((): string | undefined => undefined);

    expect(() => assertCredential({ publishableKey: "pk_live_1", sessionToken })).not.toThrow();
    expect(sessionToken).not.toHaveBeenCalled();
  });

  it("is called on every request, so the request after a rotation carries the new token", () => {
    let current = "sess_1";
    const credential = { publishableKey: "pk_1", sessionToken: () => current };

    expect(credentialHeaders(credential, { method: "GET" })).toEqual({
      "X-API-Key": "pk_1",
      "X-Session-Token": "sess_1",
    });

    current = "sess_2";

    expect(credentialHeaders(credential, { method: "GET" })).toEqual({
      "X-API-Key": "pk_1",
      "X-Session-Token": "sess_2",
    });
  });

  it("refuses an answer without the session prefix at the request that reads it", () => {
    // A string's prefix is checked at construction and a function's answer at each read, where
    // there is something to check. A publishable key answered in its place is the likely slip.
    const credential = { publishableKey: "pk_1", sessionToken: () => "pk_1" };

    expect(() => assertCredential(credential)).not.toThrow();
    expect(() => credentialHeaders(credential, { method: "GET" })).toThrow(
      MountayaConfigurationError,
    );
    expect(() => credentialHeaders(credential, { method: "GET" })).toThrow(
      /sessionToken must start with "sess_"/,
    );
  });

  it("refuses an answer no request header carries at the request that reads it, without quoting it", () => {
    const credential = { publishableKey: "pk_1", sessionToken: () => "sess_a\nb" };

    expect(() => assertCredential(credential)).not.toThrow();
    expect(() => credentialHeaders(credential, { method: "GET" })).toThrow(
      MountayaConfigurationError,
    );
    expect(() => credentialHeaders(credential, { method: "GET" })).toThrow(
      /^credential\.sessionToken holds a character no request header carries/,
    );
    expect(() => credentialHeaders(credential, { method: "GET" })).not.toThrow(/sess_a/);
  });

  it("sends the key alone while it answers undefined, and refuses an operation that requires a session", () => {
    // Before the first mint lands: a read that takes the key alone goes out, and one whose
    // every requirement names a session token is refused as a client given no token is.
    const credential = { publishableKey: "pk_1", sessionToken: () => undefined };

    expect(credentialHeaders(credential, { method: "GET" })).toEqual({ "X-API-Key": "pk_1" });
    expect(() =>
      credentialHeaders(credential, {
        method: "POST",
        operationId: "directions",
        read: true,
        requiresSession: true,
      }),
    ).toThrow(/directions requires a session token/);
  });

  it("refuses an answer that is not a string, naming its type and never its value", () => {
    const refusal = (): void => {
      credentialHeaders(unchecked({ publishableKey: "pk_1", sessionToken: () => 42 }), {
        method: "GET",
      });
    };

    expect(refusal).toThrow(MountayaConfigurationError);
    expect(refusal).toThrow("credential.sessionToken answered a number");
    expect(refusal).not.toThrow(/42/);
  });

  it("is never called for an operation that takes no credential", () => {
    const sessionToken = vi.fn(() => "sess_1");

    expect(
      credentialHeaders(
        { publishableKey: "pk_1", sessionToken },
        { method: "POST", operationId: "postOrganizationLookup", takesNoCredential: true },
      ),
    ).toEqual({});
    expect(sessionToken).not.toHaveBeenCalled();
  });
});

describe("assertCredential over a key an unset environment variable left empty", () => {
  it.each([
    ["publishableKey", ""],
    ["publishableKey", " \t"],
    ["secretKey", ""],
    ["secretKey", "  "],
    ["shareToken", ""],
    ["shareToken", " "],
  ])(
    "refuses a %s of %j as a missing credential, naming the member and quoting nothing",
    (member, value) => {
      // `publishableKey: process.env.MOUNTAYA_KEY ?? ""` is how an unset variable arrives, and a
      // refusal about a prefix says nothing of the variable that was never set.
      let refusal = "";
      try {
        assertCredential(unchecked({ [member]: value }));
      } catch (error) {
        refusal = error instanceof MountayaConfigurationError ? error.message : String(error);
      }

      expect(refusal).toMatch(
        /^credential carries no publishableKey, secretKey, shareToken or cookie: true/,
      );
      expect(refusal).toContain(
        `(credential.${member} is empty or blank, which is how an unset environment variable arrives, and counts as none)`,
      );
      expect(refusal).not.toContain("starting with");
      expect(refusal).not.toContain("must start with");
    },
  );

  it("names every member left blank, and none where nothing was written", () => {
    const refusalOf = (credential: Record<string, unknown>): string => {
      try {
        assertCredential(unchecked(credential));
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }

      return "";
    };

    expect(refusalOf({ publishableKey: "", secretKey: " " })).toContain(
      "(credential.publishableKey and credential.secretKey are empty or blank,",
    );
    expect(refusalOf({})).not.toContain("empty or blank");
  });

  it.each([
    ["publishableKey", ""],
    ["secretKey", " "],
    ["shareToken", ""],
  ])("refuses cookie: true beside a %s of %j, naming both", (member, value) => {
    // `{ publishableKey: process.env.MOUNTAYA_KEY ?? "", cookie: true }` with the variable unset:
    // read as the browser's own session it would send the visitor's cookies where a key was meant.
    expect(() => assertCredential(unchecked({ cookie: true, [member]: value }))).toThrow(
      `credential carries cookie beside an empty ${member}, which is how an unset environment variable arrives: set ${member}, or pass { cookie: true } alone to ride the browser's own session.`,
    );
  });

  it.each([
    ["", "an empty string"],
    [" ", "whitespace alone"],
  ])("refuses a session token of %j by what it is", (sessionToken, what) => {
    expect(() => assertCredential({ publishableKey: "pk_1", sessionToken })).toThrow(
      `credential.sessionToken is ${what}; pass the token your server minted, or leave it out.`,
    );
  });
});
