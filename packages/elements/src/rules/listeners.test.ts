import { afterEach, describe, expect, test, vi } from "vite-plus/test";

import { notifyListeners, surfaceFault } from "./listeners.js";

/** Holds every task queued on a microtask, where the runtime would raise it uncaught. */
const heldMicrotasks = (): (() => void)[] => {
  const held: (() => void)[] = [];
  vi.stubGlobal("queueMicrotask", (task: () => void) => {
    held.push(task);
  });

  return held;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("surfaceFault", () => {
  test("throws nothing where it is called, and the fault as thrown on a microtask", () => {
    const held = heldMicrotasks();
    const fault = { reason: "not even an Error" };

    expect(() => {
      surfaceFault(fault);
    }).not.toThrow();

    expect(held).toHaveLength(1);
    expect(held[0]).toThrow(expect.objectContaining(fault));
  });
});

describe("notifyListeners", () => {
  test("tells every listener, in order, with what the round carries", () => {
    const held = heldMicrotasks();
    const told: string[] = [];

    notifyListeners(
      [
        (event: string, count: number) => told.push(`first ${event} ${count}`),
        (event: string, count: number) => told.push(`second ${event} ${count}`),
      ],
      "changed",
      2,
    );

    expect(told).toEqual(["first changed 2", "second changed 2"]);
    expect(held).toEqual([]);
  });

  test("tells the listeners after one that throws, and surfaces the first fault once", () => {
    const held = heldMicrotasks();
    const first = new Error("the first listener broke");
    const after = vi.fn();

    expect(() => {
      notifyListeners([
        () => {
          throw first;
        },
        () => {
          throw new Error("the second listener broke too");
        },
        after,
      ]);
    }).not.toThrow();

    expect(after).toHaveBeenCalledTimes(1);
    expect(held).toHaveLength(1);
    expect(held[0]).toThrow(first);
  });

  test("tells the listeners held when the round starts, whatever one does to the set", () => {
    heldMicrotasks();
    const listeners = new Set<() => void>();
    const late = vi.fn();
    const detached = vi.fn();

    listeners.add(() => {
      listeners.add(late);
      listeners.delete(detached);
    });
    listeners.add(detached);

    notifyListeners(listeners);

    expect(detached).toHaveBeenCalledTimes(1);
    expect(late).not.toHaveBeenCalled();
  });

  test("surfaces a fault that is no Error as thrown", () => {
    const held = heldMicrotasks();

    notifyListeners([
      () => {
        throw undefined;
      },
    ]);

    expect(held).toHaveLength(1);

    let raised: unknown = "nothing was raised";

    try {
      held[0]?.();
    } catch (thrown) {
      raised = thrown;
    }

    expect(raised).toBeUndefined();
  });

  test("tells no one and surfaces nothing over an empty round", () => {
    const held = heldMicrotasks();

    expect(() => {
      notifyListeners(new Set<(event: string) => void>(), "changed");
    }).not.toThrow();

    expect(held).toEqual([]);
  });
});
