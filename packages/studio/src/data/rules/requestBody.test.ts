import { describe, expect, it } from "vite-plus/test";

import { type DeclaredFields, declaredBody } from "./requestBody.js";

interface Params {
  readonly description?: string | null | undefined;
  readonly name: string;
}

const paramsFields: DeclaredFields<Params> = { description: true, name: true };

describe("declaredBody", () => {
  it("keeps the members the body declares", () => {
    expect(declaredBody({ description: null, name: "Alps" }, paramsFields)).toEqual({
      description: null,
      name: "Alps",
    });
  });

  it("drops a member the body does not declare, which the API would refuse", () => {
    // A record read back and spread into a write carries members of the read: sent as they
    // stand, the closed body answers 400 naming the first of them.
    const read = { id: "itin-1", name: "Alps", revision: 3 };

    expect(declaredBody<Params>(read, paramsFields)).toEqual({ name: "Alps" });
    expect(Object.keys(declaredBody<Params>(read, paramsFields))).toEqual(["name"]);
  });

  it("leaves out a member set to undefined, as a JSON body does", () => {
    const body = declaredBody({ description: undefined, name: "Alps" }, paramsFields);

    expect(Object.hasOwn(body, "description")).toBe(false);
  });

  it("answers a new object and leaves the value it was handed alone", () => {
    const value = { name: "Alps", stray: true };

    expect(declaredBody<Params>(value, paramsFields)).not.toBe(value);
    expect(value).toEqual({ name: "Alps", stray: true });
  });
});
