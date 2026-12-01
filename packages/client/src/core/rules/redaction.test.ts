import { inspect } from "node:util";

import { describe, expect, it } from "vite-plus/test";

import { Mountaya } from "../../index.js";
import { SessionTokenEngine } from "../engines/sessionToken.js";
import type { Credential } from "./auth.js";
import {
  printableCredential,
  printableProjection,
  printsAs,
  redactedSecret,
  redactedSessionToken,
  secretDigest,
} from "./redaction.js";
import { MountayaTransport } from "./transport.js";

/**
 * printedForms are the texts JavaScript prints a value as: Node's `util.inspect`, which
 * `console.log` prints through, at every depth, `JSON.stringify`, and `String` with a template
 * literal.
 */
const printedForms = (value: unknown): readonly string[] => [
  inspect(value, { depth: Number.POSITIVE_INFINITY }),
  JSON.stringify(value),
  String(value),
  `${String(value)}`,
];

describe("secretDigest", () => {
  it("names a secret alike at every call and two secrets apart, holding no part of either", () => {
    const first = secretDigest("sess_0123456789abcdef");

    expect(secretDigest("sess_0123456789abcdef")).toBe(first);
    expect(secretDigest("sess_0123456789abcdeg")).not.toBe(first);
    expect(first).toMatch(/^[0-9a-z]+$/);
    expect(first).not.toContain("0123456789abcdef");
  });
});

describe("printableProjection", () => {
  it("prints each secret of a projection by its prefix alone, every member reading as it did", () => {
    const projection = printableProjection({ publishableKey: "pk_1", shareToken: "share_abc" });

    expect(projection.shareToken).toBe("share_abc");
    expect(JSON.stringify(projection)).toBe('{"publishableKey":"pk_1","shareToken":"share_…"}');
    expect(inspect(projection)).not.toContain("share_abc");
    expect(Object.keys(projection)).toEqual(["publishableKey", "shareToken"]);
  });
});

describe("redactedSessionToken", () => {
  it("prints a session token by the prefix every one starts with, and another value by none", () => {
    expect(redactedSessionToken("sess_8f14e45fceea167a")).toBe("sess_…");
    expect(redactedSessionToken("share_8f14e45fceea167a")).toBe("…");
  });
});

describe("redactedSecret", () => {
  it("prints a secret by its prefix alone, and one that does not start with it by nothing", () => {
    expect(redactedSecret("sess_8f14e45fceea167a", "sess_")).toBe("sess_…");
    expect(redactedSecret("share_8f14e45fceea167a", "share_")).toBe("share_…");
    // The start of a value that is not the secret it should be may be the start of another one.
    expect(redactedSecret("8f14e45fceea167a", "sess_")).toBe("…");
  });
});

describe("printsAs", () => {
  it("prints the form it is given in every form, and leaves the holder's members as they read", () => {
    const holder = printsAs({ secret: "sess_8f14e45fceea167a", visible: 1 }, (held) => ({
      secret: redactedSecret(held.secret, "sess_"),
      visible: held.visible,
    }));

    for (const printed of printedForms(holder)) {
      expect(printed).toContain("sess_…");
      expect(printed).not.toContain("8f14e45fceea167a");
    }
    expect(holder.secret).toBe("sess_8f14e45fceea167a");
    expect(Object.keys(holder)).toEqual(["secret", "visible"]);
    expect({ ...holder }).toStrictEqual({ secret: "sess_8f14e45fceea167a", visible: 1 });
    expect(structuredClone(holder)).toStrictEqual({ secret: "sess_8f14e45fceea167a", visible: 1 });
  });

  it("prints what the holder holds at each print", () => {
    const holder = printsAs({ count: 1 }, (held) => ({ count: held.count }));
    holder.count = 2;

    expect(JSON.stringify(holder)).toBe('{"count":2}');
  });

  it("prints as any object prints where its form holds a member JSON cannot write", () => {
    const cycle: { self?: unknown } = {};
    cycle.self = cycle;
    const holder = printsAs({}, () => ({ cycle }));

    expect(String(holder)).toBe("[object Object]");
  });
});

describe("printableCredential", () => {
  it("prints each secret by its prefix alone, and a publishable key whole", () => {
    const credentials: readonly [Credential, string, string][] = [
      [
        { publishableKey: "pk_live_4c1d", sessionToken: "sess_8f14e45fceea167a" },
        "sess_",
        "pk_live_4c1d",
      ],
      [{ shareToken: "share_8f14e45fceea167a" }, "share_", "share_"],
      [{ secretKey: "sk_live_8f14e45fceea167a" }, "sk_", "sk_"],
    ];

    for (const [credential, prefix, shown] of credentials) {
      for (const printed of printedForms(printableCredential(credential))) {
        expect(printed).toContain(`${prefix}…`);
        expect(printed).toContain(shown);
        expect(printed).not.toContain("8f14e45fceea167a");
      }
    }
  });

  it("reads each member from the caller's credential at every read", () => {
    let reads = 0;
    const given = {
      publishableKey: "pk_live_4c1d",
      get sessionToken(): string {
        reads += 1;

        return `sess_${reads}`;
      },
    };
    const view = printableCredential(given);

    expect(Reflect.get(view, "sessionToken")).toBe("sess_1");
    expect(Reflect.get(view, "sessionToken")).toBe("sess_2");
    expect(Reflect.get(view, "publishableKey")).toBe("pk_live_4c1d");
    expect(Reflect.get(view, "shareToken")).toBeUndefined();
  });

  it("prints a session token held as a function or a source with no token of its own", async () => {
    const engine = new SessionTokenEngine({
      mint: async () => ({
        expires_at: new Date(Date.now() + 300_000),
        token: "sess_8f14e45fceea167a",
        user_id: null,
      }),
    });
    const stop = engine.subscribe(() => undefined);
    await Promise.resolve();
    await Promise.resolve();

    try {
      expect(engine.getSnapshot().token).toBe("sess_8f14e45fceea167a");
      for (const sessionToken of [() => "sess_8f14e45fceea167a", engine]) {
        for (const printed of printedForms(
          printableCredential({ publishableKey: "pk_live_4c1d", sessionToken }),
        )) {
          expect(printed).not.toContain("8f14e45fceea167a");
        }
      }
    } finally {
      stop();
      engine.dispose();
    }
  });
});

describe("a client printed whole", () => {
  it("prints none of the secrets its credential holds, and still sends them", async () => {
    // What `console.log(mountaya)` and `JSON.stringify(mountaya)` print: the transport, the
    // credential it keeps among its members.
    const sent: Headers[] = [];
    const mountaya = new Mountaya({
      credential: { publishableKey: "pk_live_4c1d", sessionToken: "sess_8f14e45fceea167a" },
      fetch: async (_url, init) => {
        sent.push(new Headers(init?.headers));

        return new Response(JSON.stringify({ data: [] }), {
          headers: { "Content-Type": "application/json" },
        });
      },
    });

    for (const printed of [...printedForms(mountaya), ...printedForms(mountaya.transport)]) {
      expect(printed).not.toContain("8f14e45fceea167a");
    }
    expect(inspect(mountaya, { depth: Number.POSITIVE_INFINITY })).toContain("sess_…");

    await mountaya.transport.requestRaw({
      idempotent: true,
      method: "GET",
      operationId: "getActivities",
      path: "/v1/activities",
      surface: "rest",
    });

    expect(sent[0]?.get("X-Session-Token")).toBe("sess_8f14e45fceea167a");
  });

  it("prints no share token and no secret key", () => {
    for (const credential of [
      { shareToken: "share_8f14e45fceea167a" },
      { secretKey: "sk_live_8f14e45fceea167a" },
    ]) {
      for (const printed of printedForms(new MountayaTransport({ credential }))) {
        expect(printed).not.toContain("8f14e45fceea167a");
      }
    }
  });
});
