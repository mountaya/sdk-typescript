import { createHmac } from "node:crypto";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  isMountayaError,
  MountayaConfigurationError,
  MountayaError,
} from "../../core/rules/errors.js";
import {
  constructWebhookEvent,
  MountayaWebhookSignatureError,
  verifiedWebhookEvent,
  type WebhookSignatureFailure,
} from "./constructWebhookEvent.js";

/**
 * `constructWebhookEvent` is what stands between a receiver and a forged delivery, so each way a
 * delivery can be wrong is driven here and named by the reason it is refused for: a header that is
 * missing or malformed, a signature no `v1` matches, a timestamp outside the tolerance. The order
 * matters as much as the rules, since `t` is signed: a forged delivery is refused for its signature
 * whatever time it claims, and never for its time.
 *
 * The signatures are computed here with Node's own HMAC, a second implementation of the rule, and
 * the first case is the contract's own vector, so the suite agrees with the contract as well as
 * with itself.
 */

/** The secret of the contract's first signature vector. */
const SECRET = "whsk_8f3c2a71b845d0e4c7a6b3f180d92e5a17c4e9b0d36f2a58e1c7b4093d6a2f15";

/** The secret the vectors rotate to, which signs the second `v1` of a rotation. */
const ROTATED_SECRET = "whsk_2d9e41f7a0c35b86e2f1d4c907a3b58e6c1f2d4a9b07e35c8d6f1a2b4c3e5d70";

/** The `t` of the contract's vectors: the Unix second the delivery was signed at. */
const SIGNED_AT = 1763111564;

/** The body of the contract's vectors, an `organization.member.updated` event. */
const BODY =
  '{"id":"019a8eed-e1ad-7753-b049-b0e20d79577a","object":"webhook_event","type":"organization.member.updated","api_version":"0.8.0","created_at":"2026-11-14T09:12:44Z","organization_id":"d5a83e17-92c6-4b0f-a7d3-1e6482f9c05b","task":"organization.member.update","related_object":{"type":"organization.member","id":"7a4e1c98-3b52-4f60-9d81-c05e2f7a83b1"},"data":{"object":{"object":"organization.member","user_id":"7a4e1c98-3b52-4f60-9d81-c05e2f7a83b1","role":"contributor","joined_at":"2026-03-11T14:02:09Z"},"previous_attributes":{"role":"viewer"}},"request":{"id":"2c5ed6d8b8f7c706e9a0d5c5144ed90b"},"actor":{"type":"user","user_id":"1b9d4e72-0c35-4a8f-b6e1-5f2c7d904a18","key_id":"3b1f9c02-6d4e-4a87-b5c1-70e2af3d8916"}}';

/** The signature the contract's vectors give for {@link BODY} under {@link SECRET}. */
const VECTOR_SIGNATURE = "ad18de77c0892dba398f210f0f3205666e41c17025feaf8d42ae5998d8545f5d";

/** The signature of `body` signed at `timestamp` under `secret`, by Node's own HMAC. */
const signatureOf = (body: string, timestamp: number, secret: string): string =>
  createHmac("sha256", secret).update(`${timestamp}.${body}`, "utf8").digest("hex");

/** The clock, in milliseconds, `seconds` after the vectors' `t`. */
const after = (seconds: number) => (): number => (SIGNED_AT + seconds) * 1000;

/** The header of a delivery signed at the vectors' `t` with each signature given. */
const headerOf = (...signatures: string[]): string =>
  [`t=${SIGNED_AT}`, ...signatures.map((signature) => `v1=${signature}`)].join(",");

/**
 * verifyUntyped calls the verification as a caller outside the type system does, with whatever it
 * is given: a body a framework already parsed, a secret read from the wrong variable.
 */
const verifyUntyped = (...given: unknown[]): Promise<unknown> => {
  const answer: unknown = Reflect.apply(verifiedWebhookEvent, undefined, given);

  return Promise.resolve(answer);
};

/** The reason a call was refused for, or a failure where it was not refused as a signature. */
const refusalOf = async (call: Promise<unknown>): Promise<WebhookSignatureFailure> => {
  const error: unknown = await call.then(
    () => new Error("the delivery verified"),
    (thrown: unknown) => thrown,
  );

  if (!(error instanceof MountayaWebhookSignatureError)) {
    throw error;
  }

  return error.reason;
};

afterEach(() => {
  vi.useRealTimers();
});

describe("constructWebhookEvent", () => {
  it("answers the contract's vector as the event it carries, its instants decoded", async () => {
    // The header Node's HMAC writes is the vector's: the two implementations agree before
    // either is trusted.
    expect(signatureOf(BODY, SIGNED_AT, SECRET)).toBe(VECTOR_SIGNATURE);

    const event = await verifiedWebhookEvent(
      BODY,
      headerOf(VECTOR_SIGNATURE),
      SECRET,
      undefined,
      after(5),
    );

    expect(event.id).toBe("019a8eed-e1ad-7753-b049-b0e20d79577a");
    expect(event.type).toBe("organization.member.updated");
    expect(event.created_at).toEqual(new Date("2026-11-14T09:12:44Z"));

    if (event.type !== "organization.member.updated") {
      throw new Error("the vector is an organization.member.updated event");
    }
    expect(event.data.object.role).toBe("contributor");
    expect(event.data.object.joined_at).toEqual(new Date("2026-03-11T14:02:09Z"));
    expect(event.data.previous_attributes).toEqual({ role: "viewer" });
  });

  it("verifies the bytes of a Uint8Array body as it verifies the text they spell", async () => {
    const event = await verifiedWebhookEvent(
      new TextEncoder().encode(BODY),
      headerOf(VECTOR_SIGNATURE),
      SECRET,
      undefined,
      after(5),
    );

    expect(event.id).toBe("019a8eed-e1ad-7753-b049-b0e20d79577a");
  });

  it("verifies a body that is not ASCII by its UTF-8 bytes, as a string and as bytes", async () => {
    const body = BODY.replace('"task":"organization.member.update"', '"task":"organisation.café"');
    const header = headerOf(signatureOf(body, SIGNED_AT, SECRET));

    await expect(
      verifiedWebhookEvent(body, header, SECRET, undefined, after(0)),
    ).resolves.toMatchObject({ task: "organisation.café" });
    await expect(
      verifiedWebhookEvent(new TextEncoder().encode(body), header, SECRET, undefined, after(0)),
    ).resolves.toMatchObject({ task: "organisation.café" });
  });

  it("signs the header's t as written, as the docs and the Python sample do", async () => {
    const written = `0${SIGNED_AT}`;
    const asWritten = createHmac("sha256", SECRET)
      .update(`${written}.${BODY}`, "utf8")
      .digest("hex");
    const asNumber = signatureOf(BODY, SIGNED_AT, SECRET);

    await expect(
      verifiedWebhookEvent(BODY, `t=${written},v1=${asWritten}`, SECRET, undefined, after(30)),
    ).resolves.toMatchObject({ type: "organization.member.updated" });
    expect(
      await refusalOf(
        verifiedWebhookEvent(BODY, `t=${written},v1=${asNumber}`, SECRET, undefined, after(30)),
      ),
    ).toBe("signature");
  });

  it("accepts any v1 that matches, so either secret of a rotation verifies", async () => {
    const header = headerOf(VECTOR_SIGNATURE, signatureOf(BODY, SIGNED_AT, ROTATED_SECRET));

    await expect(
      verifiedWebhookEvent(BODY, header, SECRET, undefined, after(30)),
    ).resolves.toMatchObject({ type: "organization.member.updated" });
    await expect(
      verifiedWebhookEvent(BODY, header, ROTATED_SECRET, undefined, after(30)),
    ).resolves.toMatchObject({ type: "organization.member.updated" });

    // The control: a secret neither `v1` was signed with matches neither.
    expect(
      await refusalOf(
        verifiedWebhookEvent(BODY, header, `${SECRET.slice(0, -1)}0`, undefined, after(30)),
      ),
    ).toBe("signature");
  });

  it("refuses a body changed on the way, and one signed with another secret, for its signature", async () => {
    const tampered = BODY.replace('"role":"contributor"', '"role":"admin"');

    expect(
      await refusalOf(
        verifiedWebhookEvent(tampered, headerOf(VECTOR_SIGNATURE), SECRET, undefined, after(5)),
      ),
    ).toBe("signature");
    expect(
      await refusalOf(
        verifiedWebhookEvent(BODY, headerOf(VECTOR_SIGNATURE), ROTATED_SECRET, undefined, after(5)),
      ),
    ).toBe("signature");
    // One character off at the end, and a signature of another length, are each no match.
    expect(
      await refusalOf(
        verifiedWebhookEvent(
          BODY,
          headerOf(`${VECTOR_SIGNATURE.slice(0, -1)}e`),
          SECRET,
          undefined,
          after(5),
        ),
      ),
    ).toBe("signature");
    expect(
      await refusalOf(
        verifiedWebhookEvent(
          BODY,
          headerOf(VECTOR_SIGNATURE.slice(0, -2)),
          SECRET,
          undefined,
          after(5),
        ),
      ),
    ).toBe("signature");
  });

  it("refuses a timestamp past the tolerance either way, and accepts one at it", async () => {
    const header = headerOf(VECTOR_SIGNATURE);
    const at = (seconds: number) =>
      verifiedWebhookEvent(BODY, header, SECRET, undefined, after(seconds));

    await expect(at(300)).resolves.toMatchObject({ id: "019a8eed-e1ad-7753-b049-b0e20d79577a" });
    await expect(at(-300)).resolves.toMatchObject({ id: "019a8eed-e1ad-7753-b049-b0e20d79577a" });
    expect(await refusalOf(at(301))).toBe("timestamp");
    expect(await refusalOf(at(-301))).toBe("timestamp");
    expect(await refusalOf(at(300.5))).toBe("timestamp");
  });

  it("judges the signature before the time, so a forged delivery is refused for its signature", async () => {
    const tampered = BODY.replace('"role":"contributor"', '"role":"admin"');

    expect(
      await refusalOf(
        verifiedWebhookEvent(tampered, headerOf(VECTOR_SIGNATURE), SECRET, undefined, after(9000)),
      ),
    ).toBe("signature");
  });

  it("holds the timestamp to the tolerance it is given", async () => {
    const header = headerOf(VECTOR_SIGNATURE);

    await expect(
      verifiedWebhookEvent(BODY, header, SECRET, { toleranceSeconds: 600 }, after(599)),
    ).resolves.toMatchObject({ type: "organization.member.updated" });
    await expect(
      verifiedWebhookEvent(BODY, header, SECRET, { toleranceSeconds: 0 }, after(0)),
    ).resolves.toMatchObject({ type: "organization.member.updated" });
    await expect(
      verifiedWebhookEvent(BODY, header, SECRET, { toleranceSeconds: undefined }, after(300)),
    ).resolves.toMatchObject({ type: "organization.member.updated" });
    expect(
      await refusalOf(
        verifiedWebhookEvent(BODY, header, SECRET, { toleranceSeconds: 0 }, after(1)),
      ),
    ).toBe("timestamp");
    expect(
      await refusalOf(
        verifiedWebhookEvent(BODY, header, SECRET, { toleranceSeconds: 600 }, after(601)),
      ),
    ).toBe("timestamp");
  });

  it.each([
    ["null", null],
    ["undefined", undefined],
    ["empty", ""],
    ["blank", "  "],
  ])("refuses a %s header as missing", async (_, header) => {
    expect(await refusalOf(verifiedWebhookEvent(BODY, header, SECRET, undefined, after(5)))).toBe(
      "missing-header",
    );
  });

  it.each([
    ["no t", `v1=${VECTOR_SIGNATURE}`],
    ["no v1", `t=${SIGNED_AT}`],
    ["two t", `t=${SIGNED_AT},t=${SIGNED_AT},v1=${VECTOR_SIGNATURE}`],
    ["a t that is no number", `t=yesterday,v1=${VECTOR_SIGNATURE}`],
    ["a t with a fraction", `t=${SIGNED_AT}.5,v1=${VECTOR_SIGNATURE}`],
    ["a t with a sign", `t=-${SIGNED_AT},v1=${VECTOR_SIGNATURE}`],
    ["an empty t", `t=,v1=${VECTOR_SIGNATURE}`],
    ["a t past what a number holds exactly", `t=99999999999999999999,v1=${VECTOR_SIGNATURE}`],
    ["an element with no value", `t=${SIGNED_AT},v1`],
    ["a trailing comma", `t=${SIGNED_AT},v1=${VECTOR_SIGNATURE},`],
    ["a scheme it does not compute and no v1", `t=${SIGNED_AT},v0=${VECTOR_SIGNATURE}`],
  ])("refuses a header with %s as malformed", async (_, header) => {
    expect(await refusalOf(verifiedWebhookEvent(BODY, header, SECRET, undefined, after(5)))).toBe(
      "malformed-header",
    );
  });

  it("passes over a scheme it does not compute, and reads the header with spaces around an element", async () => {
    await expect(
      verifiedWebhookEvent(
        BODY,
        `t=${SIGNED_AT},v0=00ff,v1=${VECTOR_SIGNATURE}`,
        SECRET,
        undefined,
        after(5),
      ),
    ).resolves.toMatchObject({ type: "organization.member.updated" });
    await expect(
      verifiedWebhookEvent(
        BODY,
        `t=${SIGNED_AT}, v1=${VECTOR_SIGNATURE}`,
        SECRET,
        undefined,
        after(5),
      ),
    ).resolves.toMatchObject({ type: "organization.member.updated" });
  });

  it("decodes the instants of previous attributes as the object's own", async () => {
    const body = JSON.stringify({
      actor: { type: "user", user_id: "1b9d4e72-0c35-4a8f-b6e1-5f2c7d904a18" },
      api_version: "0.8.0",
      created_at: "2026-11-14T09:12:44Z",
      data: {
        object: {
          created_at: "2026-05-02T10:14:51Z",
          end_at: null,
          id: "5f1c8a94-2d63-4e07-b9a1-0c4e7d2f8b36",
          name: "Rockfall",
          object: "zone",
          start_at: "2026-11-20T06:00:00Z",
          updated_at: "2026-11-14T09:12:44Z",
        },
        previous_attributes: { name: "2026-01-01T00:00:00Z", start_at: "2026-11-18T06:00:00Z" },
      },
      id: "019a8d5b-1059-73c5-849c-ffaf86349866",
      object: "webhook_event",
      organization_id: "d5a83e17-92c6-4b0f-a7d3-1e6482f9c05b",
      related_object: { id: "5f1c8a94-2d63-4e07-b9a1-0c4e7d2f8b36", type: "zone" },
      request: null,
      task: "zone.update",
      type: "zone.updated",
    });

    const event = await verifiedWebhookEvent(
      body,
      headerOf(signatureOf(body, SIGNED_AT, SECRET)),
      SECRET,
      undefined,
      after(1),
    );

    if (event.type !== "zone.updated") {
      throw new Error("the body is a zone.updated event");
    }
    expect(event.data.object.start_at).toEqual(new Date("2026-11-20T06:00:00Z"));
    expect(event.data.previous_attributes?.start_at).toEqual(new Date("2026-11-18T06:00:00Z"));
    // A field the contract types as a string stays one, whatever it holds.
    expect(event.data.previous_attributes?.name).toBe("2026-01-01T00:00:00Z");
    expect(event.request).toBeNull();
  });

  it("refuses a body that is no string or bytes, as a parsed body is, before anything is computed", async () => {
    const parsed: unknown = JSON.parse(BODY);

    await expect(
      verifyUntyped(parsed, headerOf(VECTOR_SIGNATURE), SECRET, undefined, after(5)),
    ).rejects.toThrow(
      new MountayaConfigurationError(
        "constructWebhookEvent: rawBody is an object; pass the body exactly as it arrived, as a string or a Uint8Array, before any JSON parser reads it.",
      ),
    );
  });

  it("refuses a secret without its prefix, and never quotes it", async () => {
    const bare = SECRET.slice("whsk_".length);
    const error: unknown = await verifiedWebhookEvent(
      BODY,
      headerOf(VECTOR_SIGNATURE),
      bare,
      undefined,
      after(5),
    ).catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(MountayaConfigurationError);
    expect(String(error)).toContain("whsk_");
    expect(String(error)).not.toContain(bare);

    await expect(
      verifyUntyped(BODY, headerOf(VECTOR_SIGNATURE), 42, undefined, after(5)),
    ).rejects.toThrow(/secret is a number/);
  });

  it("refuses a secret key in place of the signing secret, though whsk_ ends the way sk_ begins", async () => {
    const secretKey = `sk_${SECRET.slice("whsk_".length)}`;
    const error: unknown = await verifiedWebhookEvent(
      BODY,
      headerOf(signatureOf(BODY, SIGNED_AT, secretKey)),
      secretKey,
      undefined,
      after(5),
    ).catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(MountayaConfigurationError);
    expect(String(error)).toContain("does not start with whsk_");
    expect(String(error)).not.toContain(secretKey);
  });

  it.each([
    ["negative", -1, "-1"],
    ["not a number", Number.NaN, "NaN"],
    ["infinite", Number.POSITIVE_INFINITY, "Infinity"],
    ["a string", "600", '"600"'],
  ])("refuses a toleranceSeconds that is %s, naming it", async (_, toleranceSeconds, printed) => {
    await expect(
      verifyUntyped(BODY, headerOf(VECTOR_SIGNATURE), SECRET, { toleranceSeconds }, after(5)),
    ).rejects.toThrow(
      new MountayaConfigurationError(
        `constructWebhookEvent: toleranceSeconds is ${printed}; pass a finite number of seconds from 0, or leave it out for 300.`,
      ),
    );
  });

  it("refuses options that are no object", async () => {
    await expect(
      verifyUntyped(BODY, headerOf(VECTOR_SIGNATURE), SECRET, 300, after(5)),
    ).rejects.toThrow(/constructWebhookEvent: options is 300/);
  });

  it("refuses to verify in a runtime with no Web Crypto", async () => {
    vi.stubGlobal("crypto", undefined);

    await expect(
      verifiedWebhookEvent(BODY, headerOf(VECTOR_SIGNATURE), SECRET, undefined, after(5)),
    ).rejects.toThrow(MountayaConfigurationError);
  });

  it("throws an error of the family, named by a literal and classified structurally", async () => {
    const error: unknown = await verifiedWebhookEvent(
      BODY,
      null,
      SECRET,
      undefined,
      after(5),
    ).catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(MountayaError);
    expect(error).toBeInstanceOf(MountayaWebhookSignatureError);
    expect(isMountayaError(error)).toBe(true);
    expect(error).toMatchObject({
      message: expect.stringMatching(
        /^constructWebhookEvent: the request carries no Mountaya-Signature header/,
      ),
      name: "MountayaWebhookSignatureError",
      reason: "missing-header",
    });
  });

  it("judges the time by the system clock when it is called", async () => {
    vi.useFakeTimers({ now: (SIGNED_AT + 5) * 1000, toFake: ["Date"] });

    await expect(
      constructWebhookEvent(BODY, headerOf(VECTOR_SIGNATURE), SECRET),
    ).resolves.toMatchObject({ type: "organization.member.updated" });

    vi.setSystemTime((SIGNED_AT + 301) * 1000);

    expect(await refusalOf(constructWebhookEvent(BODY, headerOf(VECTOR_SIGNATURE), SECRET))).toBe(
      "timestamp",
    );
    await expect(
      constructWebhookEvent(BODY, headerOf(VECTOR_SIGNATURE), SECRET, { toleranceSeconds: 301 }),
    ).resolves.toMatchObject({ type: "organization.member.updated" });
  });
});
