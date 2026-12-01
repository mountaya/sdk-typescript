import { fc, test } from "@fast-check/vitest";
import { describe, expect, it } from "vite-plus/test";

import { parseRateLimit } from "./rateLimit.js";

/** The headers of an answer that sends the two fields as given, each left out where undefined. */
const answer = (policy: string | undefined, state?: string): Headers => {
  const headers = new Headers();
  if (policy !== undefined) {
    headers.set("RateLimit-Policy", policy);
  }
  if (state !== undefined) {
    headers.set("RateLimit", state);
  }

  return headers;
};

describe("parseRateLimit", () => {
  it("reads each policy with the figures the state field gives it", () => {
    expect(parseRateLimit(answer('"minute";q=60;w=60', '"minute";r=59;t=42'))).toStrictEqual({
      policies: [{ name: "minute", quota: 60, remaining: 59, resetSeconds: 42, windowSeconds: 60 }],
    });
  });

  it("keeps the order the policy field lists, whatever order the state field uses", () => {
    const read = parseRateLimit(
      answer(
        '"minute";q=600;w=60, "month";q=1000000;w=2678400',
        '"month";r=420000;t=1209600, "minute";r=0;t=17',
      ),
    );

    expect(read?.policies.map(({ name }) => name)).toStrictEqual(["minute", "month"]);
    expect(read?.policies[1]?.remaining).toBe(420000);
  });

  it("describes nothing where no policy is listed, whatever the state field says", () => {
    expect(parseRateLimit(answer(undefined))).toBeUndefined();
    expect(parseRateLimit(answer(undefined, '"minute";r=59;t=42'))).toBeUndefined();
  });

  it("leaves a figure the answer does not state undefined", () => {
    expect(parseRateLimit(answer('"minute";q=60'))).toStrictEqual({
      policies: [
        {
          name: "minute",
          quota: 60,
          remaining: undefined,
          resetSeconds: undefined,
          windowSeconds: undefined,
        },
      ],
    });
  });

  it("leaves out a member that is no String, has no quota, or a quota that is no whole number", () => {
    expect(
      parseRateLimit(answer('minute;q=60;w=60, "month";q=100000;w=2592000'))?.policies.map(
        ({ name }) => name,
      ),
    ).toStrictEqual(["month"]);
    expect(parseRateLimit(answer('"minute";w=60'))).toBeUndefined();
    expect(parseRateLimit(answer('"minute";q=60.5;w=60, "share";q=-1;w=60'))).toBeUndefined();
    expect(parseRateLimit(answer('"minute";q=?1;w=60'))).toBeUndefined();
  });

  it("reads a state named twice from its first member, for every policy of that name", () => {
    // A name the state field gives twice has one reading, the first, whichever policy asks it:
    // a policy listed twice is kept twice, each with that same remaining figure and reset.
    expect(
      parseRateLimit(
        answer('"minute";q=60;w=60, "minute";q=600;w=600', '"minute";r=59;t=42, "minute";r=0;t=17'),
      ),
    ).toStrictEqual({
      policies: [
        { name: "minute", quota: 60, remaining: 59, resetSeconds: 42, windowSeconds: 60 },
        { name: "minute", quota: 600, remaining: 59, resetSeconds: 42, windowSeconds: 600 },
      ],
    });
  });

  it("drops a state member naming no listed policy, since its quota is unknown", () => {
    expect(
      parseRateLimit(answer('"minute";q=60;w=60', '"minute";r=59;t=42, "hour";r=3;t=900')),
    ).toStrictEqual({
      policies: [{ name: "minute", quota: 60, remaining: 59, resetSeconds: 42, windowSeconds: 60 }],
    });
  });

  it("ignores the parameters it does not know, of every kind RFC 9651 allows", () => {
    expect(
      parseRateLimit(
        answer(
          '"minute";q=60;qu="requests";w=60;pk=:Y2xpZW50:;f;d=@1659578233;s=%"caf%c3%a9";x=1.5',
          '"minute";r=59;t=42;pk=:Y2xpZW50:',
        ),
      ),
    ).toStrictEqual({
      policies: [{ name: "minute", quota: 60, remaining: 59, resetSeconds: 42, windowSeconds: 60 }],
    });
  });

  it("ignores a field that does not parse, whole", () => {
    // RFC 9651 has a recipient ignore such a field rather than read part of it.
    for (const policy of [
      '"minute;q=60;w=60',
      '"minute";q=60,',
      '"minute";Q=60',
      '"minute";q=60 "month";q=1',
      '"min\\ute";q=60',
      '"minute";q=1234567890123456',
      '"minute";q=1.2345',
      ":not base64",
    ]) {
      expect(parseRateLimit(answer(policy)), policy).toBeUndefined();
    }

    // A state field that does not parse leaves the policies, with no figure.
    expect(parseRateLimit(answer('"minute";q=60;w=60', '"minute";r=59;t='))).toStrictEqual({
      policies: [
        {
          name: "minute",
          quota: 60,
          remaining: undefined,
          resetSeconds: undefined,
          windowSeconds: 60,
        },
      ],
    });
  });

  it("reads the members of an inner list as no policy, and the rest of the list as written", () => {
    expect(
      parseRateLimit(answer('("minute" "month");q=60, "share";q=30;w=60'))?.policies,
    ).toStrictEqual([
      {
        name: "share",
        quota: 30,
        remaining: undefined,
        resetSeconds: undefined,
        windowSeconds: 60,
      },
    ]);
  });

  it("reads a name holding a comma or an escaped quote whole", () => {
    expect(parseRateLimit(answer('"a,b";q=1, "say \\"hi\\"";q=2'))?.policies).toStrictEqual([
      {
        name: "a,b",
        quota: 1,
        remaining: undefined,
        resetSeconds: undefined,
        windowSeconds: undefined,
      },
      {
        name: 'say "hi"',
        quota: 2,
        remaining: undefined,
        resetSeconds: undefined,
        windowSeconds: undefined,
      },
    ]);
  });

  test.prop([
    fc.array(
      fc.record({
        name: fc.stringMatching(/^[a-z]{1,12}$/),
        quota: fc.nat({ max: 999_999_999 }),
        remaining: fc.nat({ max: 999_999_999 }),
        window: fc.nat({ max: 999_999_999 }),
      }),
      { maxLength: 6, minLength: 1 },
    ),
  ])("reads back every policy a well-formed pair of fields states", (policies) => {
    const unique = [...new Map(policies.map((policy) => [policy.name, policy])).values()];
    const read = parseRateLimit(
      answer(
        unique.map(({ name, quota, window }) => `"${name}";q=${quota};w=${window}`).join(", "),
        unique.map(({ name, remaining }) => `"${name}";r=${remaining};t=0`).join(", "),
      ),
    );

    expect(read?.policies).toStrictEqual(
      unique.map(({ name, quota, remaining, window }) => ({
        name,
        quota,
        remaining,
        resetSeconds: 0,
        windowSeconds: window,
      })),
    );
  });

  test.prop([fc.string()])("never throws, whatever a field holds", (field) => {
    expect(() => parseRateLimit(answer(field, field))).not.toThrow();
  });
});
