import { afterEach, expect, test, vi } from "vite-plus/test";

import { localStudioStorage, memoryStudioStorage } from "./storage.js";

/**
 * The seam's one promise, which the file above states as a rule: "a private-mode browser that
 * refuses `localStorage` must not take a panel down with it."
 *
 * Three distinct failures are behind that sentence and each is an environment this studio really
 * ships into. `localStorage` is ABSENT in a worker and in Node. It EXISTS and throws on ACCESS in
 * a private-mode Safari window and under a blocked-cookies policy, which is the one a `typeof`
 * guard does not catch, because the guard itself is the throwing expression. And `setItem` throws
 * on WRITE when the origin's quota is full, long after everything else worked.
 *
 * None of the three is reachable in a normal test environment, so each is modelled: the
 * degradation is the whole reason this module is not three inline calls.
 */

afterEach(() => {
  vi.unstubAllGlobals();
});

const KEY = "import.routingGuideSeen";

test("reads null, writes nothing and throws nothing where there is no localStorage at all", () => {
  // A worker, a Node render, a React Native runtime. `globalThis.localStorage` is undefined, so
  // every method takes the `?.` branch.
  vi.stubGlobal("localStorage", undefined);

  const storage = localStudioStorage();

  expect(() => storage.write(KEY, "true")).not.toThrow();
  expect(storage.read(KEY)).toBeNull();
  expect(() => storage.remove(KEY)).not.toThrow();
});

test("survives a localStorage whose ACCESS throws, which no typeof guard can catch", () => {
  // Private-mode Safari and a blocked-cookies enterprise policy both do this: the property is
  // declared, and reading it throws. A `typeof localStorage === "undefined"` check is itself the
  // throwing expression, which is why the module wraps the property read in a try and not the
  // call.
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get() {
      throw new DOMException("The operation is insecure.", "SecurityError");
    },
  });

  try {
    const storage = localStudioStorage();

    expect(() => storage.write(KEY, "true")).not.toThrow();
    expect(storage.read(KEY)).toBeNull();
    expect(() => storage.remove(KEY)).not.toThrow();
  } finally {
    Reflect.deleteProperty(globalThis, "localStorage");
  }
});

test("survives a write that throws on a full quota, and still reads", () => {
  // The late failure: everything works until the origin fills up, and then one `setItem` throws
  // from inside a preference toggle. A read after it still has to answer.
  const area = {
    getItem: vi.fn(() => "true"),
    removeItem: vi.fn(),
    setItem: vi.fn(() => {
      throw new DOMException("QuotaExceededError", "QuotaExceededError");
    }),
  };
  vi.stubGlobal("localStorage", area);

  const storage = localStudioStorage();

  expect(() => storage.write(KEY, "true")).not.toThrow();
  expect(storage.read(KEY)).toBe("true");
});

test("namespaces every key it writes, so a host's own area cannot collide", () => {
  // The other half of the closed-vocabulary decision: the type says which keys exist, and this
  // says where they land. A studio embedded in an application shares one storage area with
  // everything else that application keeps.
  const area = {
    getItem: vi.fn(() => null),
    removeItem: vi.fn(),
    setItem: vi.fn(),
  };
  vi.stubGlobal("localStorage", area);

  const storage = localStudioStorage();
  storage.write(KEY, "true");
  storage.read(KEY);
  storage.remove(KEY);

  expect(area.setItem).toHaveBeenCalledWith(`mtya:${KEY}`, "true");
  expect(area.getItem).toHaveBeenCalledWith(`mtya:${KEY}`);
  expect(area.removeItem).toHaveBeenCalledWith(`mtya:${KEY}`);
});

test("the in-memory seam remembers within its own lifetime and nothing beyond it", () => {
  // The stated absence a kiosk or a preview render wires deliberately. Two instances share
  // nothing, which is what makes "remembers nothing between sessions" true rather than hoped.
  const first = memoryStudioStorage();
  first.write(KEY, "true");

  expect(first.read(KEY)).toBe("true");
  expect(memoryStudioStorage().read(KEY)).toBeNull();

  first.remove(KEY);

  expect(first.read(KEY)).toBeNull();
});
