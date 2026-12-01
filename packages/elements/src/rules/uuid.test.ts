import { describe, expect, test, vi } from "vite-plus/test";

import { localId, randomUuid } from "./uuid.js";

/** uuidV4 is the shape of a version 4 UUID: the version nibble 4, the variant bits 10. */
const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("randomUuid", () => {
  test("answers the runtime's own UUID where the runtime has a generator", () => {
    vi.stubGlobal("crypto", { randomUUID: () => "the-runtime's-own" });

    expect(randomUuid()).toBe("the-runtime's-own");
  });

  test("builds a version 4 UUID from the runtime's random bytes where it has no generator", () => {
    const runtime = globalThis.crypto;
    vi.stubGlobal("crypto", {
      getRandomValues: runtime.getRandomValues.bind(runtime),
    });

    const ids = Array.from({ length: 200 }, () => randomUuid());

    for (const id of ids) {
      expect(id).toMatch(uuidV4);
    }
    expect(new Set(ids).size).toBe(ids.length);
  });

  test.each([
    ["every byte clear", 0x00, "00000000-0000-4000-8000-000000000000"],
    ["every byte set", 0xff, "ffffffff-ffff-4fff-bfff-ffffffffffff"],
  ])("writes the version and the variant over the random bytes (%s)", (_label, byte, expected) => {
    vi.stubGlobal("crypto", {
      getRandomValues: (array: Uint8Array): Uint8Array => array.fill(byte),
    });

    expect(randomUuid()).toBe(expected);
  });

  test("never draws from Math.random", () => {
    const runtime = globalThis.crypto;
    vi.stubGlobal("crypto", {
      getRandomValues: runtime.getRandomValues.bind(runtime),
    });
    const draw = vi.spyOn(Math, "random");

    randomUuid();

    expect(draw).not.toHaveBeenCalled();
  });

  test.each([
    ["no crypto at all", undefined],
    ["a crypto with neither source", {}],
  ])("answers no UUID, and throws nothing, on a runtime with %s", (_label, crypto) => {
    // A run start then carries no key, as the client sends none where it can draw none: a key
    // drawn from a weaker source could be another start's.
    vi.stubGlobal("crypto", crypto);
    const draw = vi.spyOn(Math, "random");

    expect(randomUuid()).toBeUndefined();
    expect(draw).not.toHaveBeenCalled();
  });
});

describe("localId", () => {
  test("answers a version 4 UUID where the runtime draws one", () => {
    expect(localId()).toMatch(uuidV4);
  });

  test("counts an id unique in the page where the runtime draws none, never from Math.random", () => {
    // A conversation and an edit still open on such a runtime: their ids are read in the page
    // and sent nowhere.
    vi.stubGlobal("crypto", undefined);
    const draw = vi.spyOn(Math, "random");

    const ids = Array.from({ length: 50 }, () => localId());

    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) {
      expect(id).toMatch(/^local-[0-9a-z]+$/);
    }
    expect(draw).not.toHaveBeenCalled();
  });
});
