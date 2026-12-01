import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { mintIdempotencyKey } from "./idempotencyKey.js";

/** A version 4 UUID in its lowercase canonical form, RFC 9562's variant. */
const uuidV4Pattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("mintIdempotencyKey", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("draws a version 4 UUID, a new one each time", () => {
    const keys = new Set(Array.from({ length: 64 }, () => mintIdempotencyKey()));

    expect(keys.size).toBe(64);
    for (const key of keys) {
      expect(key).toMatch(uuidV4Pattern);
    }
  });

  it("builds one from getRandomValues where the runtime has no randomUUID", () => {
    vi.stubGlobal("crypto", {
      getRandomValues: <T extends Uint8Array>(array: T): T => {
        array.fill(0xff);

        return array;
      },
    });

    // Every byte drawn as 0xff, then the version and the variant written over their bits.
    expect(mintIdempotencyKey()).toBe("ffffffff-ffff-4fff-bfff-ffffffffffff");
  });

  it("draws none where the runtime offers no cryptographic source, never a weaker one", () => {
    const random = vi.spyOn(Math, "random");

    for (const runtime of [undefined, {}, { randomUUID: "not a function" }]) {
      vi.stubGlobal("crypto", runtime);

      expect(mintIdempotencyKey()).toBeUndefined();
    }
    expect(random).not.toHaveBeenCalled();
  });
});
