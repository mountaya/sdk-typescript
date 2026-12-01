import { createHmac } from "node:crypto";
import { runInNewContext } from "node:vm";

import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  isMountayaError,
  MountayaConfigurationError,
  MountayaError,
} from "../../core/rules/errors.js";
import {
  constructWebhookEvent,
  MountayaWebhookSignatureError,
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

/** The instant `seconds` after the vectors' `t`, as a receiver states its clock. */
const after = (seconds: number): Date => new Date((SIGNED_AT + seconds) * 1000);

/** The header of a delivery signed at the vectors' `t` with each signature given. */
const headerOf = (...signatures: string[]): string =>
  [`t=${SIGNED_AT}`, ...signatures.map((signature) => `v1=${signature}`)].join(",");

/**
 * verifyUntyped calls the verification as a caller outside the type system does, with whatever it
 * is given: a body a framework already parsed, a secret read from the wrong variable.
 */
const verifyUntyped = (...given: unknown[]): Promise<unknown> => {
  const answer: unknown = Reflect.apply(constructWebhookEvent, undefined, given);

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

    const event = await constructWebhookEvent(BODY, headerOf(VECTOR_SIGNATURE), SECRET, {
      now: after(5),
    });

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
    const event = await constructWebhookEvent(
      new TextEncoder().encode(BODY),
      headerOf(VECTOR_SIGNATURE),
      SECRET,
      { now: after(5) },
    );

    expect(event.id).toBe("019a8eed-e1ad-7753-b049-b0e20d79577a");
  });

  it("verifies a body that is not ASCII by its UTF-8 bytes, as a string and as bytes", async () => {
    const body = BODY.replace('"task":"organization.member.update"', '"task":"organisation.café"');
    const header = headerOf(signatureOf(body, SIGNED_AT, SECRET));

    await expect(
      constructWebhookEvent(body, header, SECRET, { now: after(0) }),
    ).resolves.toMatchObject({ task: "organisation.café" });
    await expect(
      constructWebhookEvent(new TextEncoder().encode(body), header, SECRET, { now: after(0) }),
    ).resolves.toMatchObject({ task: "organisation.café" });
  });

  it("signs the header's t as written, as the docs and the Python sample do", async () => {
    const written = `0${SIGNED_AT}`;
    const asWritten = createHmac("sha256", SECRET)
      .update(`${written}.${BODY}`, "utf8")
      .digest("hex");
    const asNumber = signatureOf(BODY, SIGNED_AT, SECRET);

    await expect(
      constructWebhookEvent(BODY, `t=${written},v1=${asWritten}`, SECRET, { now: after(30) }),
    ).resolves.toMatchObject({ type: "organization.member.updated" });
    expect(
      await refusalOf(
        constructWebhookEvent(BODY, `t=${written},v1=${asNumber}`, SECRET, { now: after(30) }),
      ),
    ).toBe("signature");
  });

  it("accepts any v1 that matches, so either secret of a rotation verifies", async () => {
    const header = headerOf(VECTOR_SIGNATURE, signatureOf(BODY, SIGNED_AT, ROTATED_SECRET));

    await expect(
      constructWebhookEvent(BODY, header, SECRET, { now: after(30) }),
    ).resolves.toMatchObject({ type: "organization.member.updated" });
    await expect(
      constructWebhookEvent(BODY, header, ROTATED_SECRET, { now: after(30) }),
    ).resolves.toMatchObject({ type: "organization.member.updated" });

    // The control: a secret neither `v1` was signed with matches neither.
    expect(
      await refusalOf(
        constructWebhookEvent(BODY, header, `${SECRET.slice(0, -1)}0`, { now: after(30) }),
      ),
    ).toBe("signature");
  });

  it("refuses a body changed on the way, and one signed with another secret, for its signature", async () => {
    const tampered = BODY.replace('"role":"contributor"', '"role":"admin"');

    expect(
      await refusalOf(
        constructWebhookEvent(tampered, headerOf(VECTOR_SIGNATURE), SECRET, { now: after(5) }),
      ),
    ).toBe("signature");
    expect(
      await refusalOf(
        constructWebhookEvent(BODY, headerOf(VECTOR_SIGNATURE), ROTATED_SECRET, { now: after(5) }),
      ),
    ).toBe("signature");
    // One character off at the end, and a signature of another length, are each no match.
    expect(
      await refusalOf(
        constructWebhookEvent(BODY, headerOf(`${VECTOR_SIGNATURE.slice(0, -1)}e`), SECRET, {
          now: after(5),
        }),
      ),
    ).toBe("signature");
    expect(
      await refusalOf(
        constructWebhookEvent(BODY, headerOf(VECTOR_SIGNATURE.slice(0, -2)), SECRET, {
          now: after(5),
        }),
      ),
    ).toBe("signature");
  });

  it("refuses a timestamp past the tolerance either way, and accepts one at it", async () => {
    const header = headerOf(VECTOR_SIGNATURE);
    const at = (seconds: number) =>
      constructWebhookEvent(BODY, header, SECRET, { now: after(seconds) });

    await expect(at(300)).resolves.toMatchObject({ id: "019a8eed-e1ad-7753-b049-b0e20d79577a" });
    await expect(at(-300)).resolves.toMatchObject({ id: "019a8eed-e1ad-7753-b049-b0e20d79577a" });
    expect(await refusalOf(at(301))).toBe("timestamp");
    expect(await refusalOf(at(-301))).toBe("timestamp");
    expect(await refusalOf(at(300.5))).toBe("timestamp");
  });

  it("refuses a t past what a date writes for its time, writing the t itself", async () => {
    // The largest t a double holds exactly is a header like any other: it verifies, then stands
    // too far from this clock. Past the year 9999 no instant is written for it, and past the
    // year 275760 the runtime's own date throws, so the refusal writes the t as the header did.
    const timestamp = Number.MAX_SAFE_INTEGER;
    const header = `t=${timestamp},v1=${signatureOf(BODY, timestamp, SECRET)}`;
    const refusal = await constructWebhookEvent(BODY, header, SECRET, { now: after(5) }).then(
      () => undefined,
      (thrown: unknown) => thrown,
    );

    expect(refusal).toBeInstanceOf(MountayaWebhookSignatureError);
    expect(refusal).toMatchObject({ reason: "timestamp" });
    expect(String(Reflect.get(Object(refusal), "message"))).toMatch(
      /^constructWebhookEvent: the delivery was signed at t=9007199254740991, \d+ seconds from this clock/,
    );

    // The last second of the year 9999 is still written as its instant.
    const last = 253_402_300_799;
    const latest = `t=${last},v1=${signatureOf(BODY, last, SECRET)}`;
    const written = await constructWebhookEvent(BODY, latest, SECRET, { now: after(5) }).then(
      () => undefined,
      (thrown: unknown) => thrown,
    );
    expect(String(Reflect.get(Object(written), "message"))).toContain(
      "signed at 9999-12-31T23:59:59.000Z,",
    );
  });

  it("judges the signature before the time, so a forged delivery is refused for its signature", async () => {
    const tampered = BODY.replace('"role":"contributor"', '"role":"admin"');

    expect(
      await refusalOf(
        constructWebhookEvent(tampered, headerOf(VECTOR_SIGNATURE), SECRET, { now: after(9000) }),
      ),
    ).toBe("signature");
  });

  it("refuses a delivery that verifies and holds no event as a configuration error naming no reason", async () => {
    // The signature vouches for the body, and still no event reads from it: not even the envelope
    // every event is delivered in. No answer and no status stands behind it, so it is no
    // signature refusal and names no reason, and the runtime's own `SyntaxError`, outside the
    // family a receiver catches, rides as its cause.
    for (const body of ["not an event", '{"id":'] as const) {
      const failure = await constructWebhookEvent(
        body,
        headerOf(signatureOf(body, SIGNED_AT, SECRET)),
        SECRET,
        { now: after(5) },
      ).catch((error: unknown) => error);

      expect(failure, body).toBeInstanceOf(MountayaConfigurationError);
      expect(failure, body).not.toBeInstanceOf(MountayaWebhookSignatureError);
      expect((failure as MountayaConfigurationError).cause, body).toBeInstanceOf(SyntaxError);
      expect(failure, body).not.toHaveProperty("reason");
      expect((failure as Error).message, body).toBe(
        "constructWebhookEvent: the delivery verified and its body holds no webhook event, not even the envelope every event is delivered in. Answer the request with a 400 and act on nothing it asks.",
      );
    }

    // JSON that is no object holds no envelope either, and nothing failed to parse.
    for (const body of ["42", "null", '["evt_1"]', '"evt_1"'] as const) {
      const failure = await constructWebhookEvent(
        body,
        headerOf(signatureOf(body, SIGNED_AT, SECRET)),
        SECRET,
        { now: after(5) },
      ).catch((error: unknown) => error);

      expect(failure, body).toBeInstanceOf(MountayaConfigurationError);
      expect("cause" in (failure as Error), body).toBe(false);
    }
  });

  it("holds the timestamp to the tolerance it is given", async () => {
    const header = headerOf(VECTOR_SIGNATURE);

    await expect(
      constructWebhookEvent(BODY, header, SECRET, { now: after(599), toleranceSeconds: 600 }),
    ).resolves.toMatchObject({ type: "organization.member.updated" });
    await expect(
      constructWebhookEvent(BODY, header, SECRET, { now: after(0), toleranceSeconds: 0 }),
    ).resolves.toMatchObject({ type: "organization.member.updated" });
    await expect(
      constructWebhookEvent(BODY, header, SECRET, { now: after(300), toleranceSeconds: undefined }),
    ).resolves.toMatchObject({ type: "organization.member.updated" });
    expect(
      await refusalOf(
        constructWebhookEvent(BODY, header, SECRET, { now: after(1), toleranceSeconds: 0 }),
      ),
    ).toBe("timestamp");
    expect(
      await refusalOf(
        constructWebhookEvent(BODY, header, SECRET, { now: after(601), toleranceSeconds: 600 }),
      ),
    ).toBe("timestamp");
  });

  it.each([
    ["null", null],
    ["undefined", undefined],
    ["empty", ""],
    ["blank", "  "],
  ])("refuses a %s header as missing", async (_, header) => {
    expect(await refusalOf(constructWebhookEvent(BODY, header, SECRET, { now: after(5) }))).toBe(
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
    expect(await refusalOf(constructWebhookEvent(BODY, header, SECRET, { now: after(5) }))).toBe(
      "malformed-header",
    );
  });

  it("passes over a scheme it does not compute, and reads the header with spaces around an element", async () => {
    await expect(
      constructWebhookEvent(BODY, `t=${SIGNED_AT},v0=00ff,v1=${VECTOR_SIGNATURE}`, SECRET, {
        now: after(5),
      }),
    ).resolves.toMatchObject({ type: "organization.member.updated" });
    await expect(
      constructWebhookEvent(BODY, `t=${SIGNED_AT}, v1=${VECTOR_SIGNATURE}`, SECRET, {
        now: after(5),
      }),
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

    const event = await constructWebhookEvent(
      body,
      headerOf(signatureOf(body, SIGNED_AT, SECRET)),
      SECRET,
      { now: after(1) },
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

  it("reads null at a member the event types required and nullable that the delivery leaves out", async () => {
    const body = JSON.stringify({
      actor: { type: "user", user_id: "1b9d4e72-0c35-4a8f-b6e1-5f2c7d904a18" },
      api_version: "0.8.0",
      created_at: "2026-11-14T09:12:44Z",
      data: {
        object: {
          created_at: "2026-05-02T10:14:51Z",
          id: "5f1c8a94-2d63-4e07-b9a1-0c4e7d2f8b36",
          name: "Rockfall",
          object: "zone",
          updated_at: "2026-11-14T09:12:44Z",
        },
        previous_attributes: { name: "Rockslide" },
      },
      id: "019a8d5b-1059-73c5-849c-ffaf86349866",
      object: "webhook_event",
      organization_id: "d5a83e17-92c6-4b0f-a7d3-1e6482f9c05b",
      related_object: { id: "5f1c8a94-2d63-4e07-b9a1-0c4e7d2f8b36", type: "zone" },
      task: "zone.update",
      type: "zone.updated",
    });

    const event = await constructWebhookEvent(
      body,
      headerOf(signatureOf(body, SIGNED_AT, SECRET)),
      SECRET,
      { now: after(1) },
    );

    if (event.type !== "zone.updated") {
      throw new Error("the body is a zone.updated event");
    }
    // The event's `request` and the zone's window are typed required and nullable, and left out.
    expect(event.request).toBeNull();
    expect(event.data.object.start_at).toBeNull();
    expect(event.data.object.end_at).toBeNull();
    // A field the change left as it was is no previous attribute, so none is written there.
    expect(event.data.previous_attributes).toEqual({ name: "Rockslide" });
  });

  it("refuses a body that is no string or bytes, as a parsed body is, before anything is computed", async () => {
    const parsed: unknown = JSON.parse(BODY);

    await expect(
      verifyUntyped(parsed, headerOf(VECTOR_SIGNATURE), SECRET, { now: after(5) }),
    ).rejects.toThrow(
      new MountayaConfigurationError(
        "constructWebhookEvent: rawBody is an object; pass the body exactly as it arrived, as a string or a Uint8Array, before any JSON parser reads it.",
      ),
    );
  });

  it("refuses a secret without its prefix, and never quotes it", async () => {
    const bare = SECRET.slice("whsk_".length);
    const error: unknown = await constructWebhookEvent(BODY, headerOf(VECTOR_SIGNATURE), bare, {
      now: after(5),
    }).catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(MountayaConfigurationError);
    expect(String(error)).toContain("whsk_");
    expect(String(error)).not.toContain(bare);

    await expect(
      verifyUntyped(BODY, headerOf(VECTOR_SIGNATURE), 42, { now: after(5) }),
    ).rejects.toThrow(/secret is a number/);
  });

  it("refuses a secret key in place of the signing secret, though whsk_ ends the way sk_ begins", async () => {
    const secretKey = `sk_${SECRET.slice("whsk_".length)}`;
    const error: unknown = await constructWebhookEvent(
      BODY,
      headerOf(signatureOf(BODY, SIGNED_AT, secretKey)),
      secretKey,
      { now: after(5) },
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
      verifyUntyped(BODY, headerOf(VECTOR_SIGNATURE), SECRET, { now: after(5), toleranceSeconds }),
    ).rejects.toThrow(
      new MountayaConfigurationError(
        `constructWebhookEvent: toleranceSeconds is ${printed}; pass a finite number of seconds from 0, or leave it out for 300.`,
      ),
    );
  });

  it("refuses options that are no object", async () => {
    await expect(verifyUntyped(BODY, headerOf(VECTOR_SIGNATURE), SECRET, 300)).rejects.toThrow(
      /constructWebhookEvent: options is 300/,
    );
  });

  it("refuses to verify in a runtime with no Web Crypto", async () => {
    vi.stubGlobal("crypto", undefined);

    await expect(
      constructWebhookEvent(BODY, headerOf(VECTOR_SIGNATURE), SECRET, { now: after(5) }),
    ).rejects.toThrow(MountayaConfigurationError);
  });

  it("throws an error of the family, named by a literal and classified structurally", async () => {
    const error: unknown = await constructWebhookEvent(BODY, null, SECRET, { now: after(5) }).catch(
      (thrown: unknown) => thrown,
    );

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

  it("judges the time by the instant now states, whatever the system clock reads", async () => {
    // The system clock stands far past the tolerance from the vectors' t, so a delivery that
    // verifies was judged by the stated instant.
    vi.useFakeTimers({ now: (SIGNED_AT + 9000) * 1000, toFake: ["Date"] });
    const header = headerOf(VECTOR_SIGNATURE);

    await expect(
      constructWebhookEvent(BODY, header, SECRET, { now: after(300) }),
    ).resolves.toMatchObject({ type: "organization.member.updated" });
    expect(await refusalOf(constructWebhookEvent(BODY, header, SECRET, { now: after(-301) }))).toBe(
      "timestamp",
    );

    // Left out, the instant is the system clock's, which stands past the tolerance.
    expect(await refusalOf(constructWebhookEvent(BODY, header, SECRET, { now: undefined }))).toBe(
      "timestamp",
    );

    // A Date built in another realm names its instant as one of this realm does.
    const foreign: unknown = runInNewContext(`new Date(${(SIGNED_AT + 5) * 1000})`);
    expect(foreign).not.toBeInstanceOf(Date);
    await expect(verifyUntyped(BODY, header, SECRET, { now: foreign })).resolves.toMatchObject({
      type: "organization.member.updated",
    });
  });

  it.each([
    ["a date that names no instant", new Date(Number.NaN), "Invalid Date"],
    ["a number of milliseconds", (SIGNED_AT + 5) * 1000, String((SIGNED_AT + 5) * 1000)],
    ["a string", "2025-11-14T09:12:49Z", '"2025-11-14T09:12:49Z"'],
    ["null", null, "null"],
    ["an object that only claims the tag", { [Symbol.toStringTag]: "Date" }, "[object Date]"],
  ])("refuses a now that is %s, naming it, before the header is read", async (_, now, printed) => {
    // The request carries no header, which is refused only once the options are read.
    await expect(verifyUntyped(BODY, null, SECRET, { now })).rejects.toThrow(
      new MountayaConfigurationError(
        `constructWebhookEvent: now is ${printed}; pass a Date that names an instant, or leave it out for the machine's wall clock.`,
      ),
    );
  });
});
