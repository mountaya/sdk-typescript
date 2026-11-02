import { expect, test, vi } from "vitest";

import type { RouteAdvisory } from "../../index.js";
import { createHazardPromptGate } from "./hazardPrompt.js";

/** deferred hands back a promise plus the resolver, so a test controls when a dialog answers. */
const deferred = () => {
  let resolve: (value: boolean) => void = () => undefined;
  const promise = new Promise<boolean>((r) => {
    resolve = r;
  });

  return { promise, resolve };
};

test("concurrent asks about the same hazard set raise ONE dialog", async () => {
  // The stacking defect. computeRoute awaits the routing function before it can tell whether its
  // own resolution has been superseded, and the host's confirm gate QUEUES rather than dedupes, so
  // placing three points quickly opens three dialogs without this, all asking about the same
  // restricted way.
  const pending = deferred();
  const ask = vi.fn(() => pending.promise);
  const gate = createHazardPromptGate(ask);

  const first = gate(["restrictedAccess"]);
  const second = gate(["restrictedAccess"]);
  const third = gate(["restrictedAccess"]);

  expect(ask).toHaveBeenCalledTimes(1);

  pending.resolve(true);

  // And one answer settles all three, so every superseded round-trip adopts what the user
  // actually said rather than hanging or defaulting.
  await expect(Promise.all([first, second, third])).resolves.toEqual([true, true, true]);
});

test("the hazard set's ORDER does not open a second dialog", async () => {
  const pending = deferred();
  const ask = vi.fn(() => pending.promise);
  const gate = createHazardPromptGate(ask);

  const first = gate(["restrictedAccess", "tollway"]);
  const second = gate(["tollway", "restrictedAccess"]);

  // One question, however the router happened to order the pair.
  expect(ask).toHaveBeenCalledTimes(1);

  pending.resolve(false);
  await expect(Promise.all([first, second])).resolves.toEqual([false, false]);
});

test("a DIFFERENT hazard set gets its own dialog", async () => {
  const answers = new Map<string, ReturnType<typeof deferred>>();
  const ask = vi.fn((hazards: RouteAdvisory[]) => {
    const entry = deferred();
    answers.set(hazards.join("|"), entry);

    return entry.promise;
  });
  const gate = createHazardPromptGate(ask);

  const restricted = gate(["restrictedAccess"]);
  const toll = gate(["tollway"]);

  // Two questions the user has not been asked are two dialogs; collapsing them would answer
  // one of them on the other's behalf.
  expect(ask).toHaveBeenCalledTimes(2);

  answers.get("restrictedAccess")?.resolve(true);
  answers.get("tollway")?.resolve(false);
  await expect(restricted).resolves.toBe(true);
  await expect(toll).resolves.toBe(false);
});

test("a settled question asks again, and a throw does not wedge the key", async () => {
  let call = 0;
  const ask = vi.fn(async () => {
    call += 1;
    if (call === 1) {
      throw new Error("the dialog blew up");
    }

    return true;
  });
  const gate = createHazardPromptGate(ask);

  await expect(gate(["tollway"])).rejects.toThrow("the dialog blew up");

  // The in-flight entry is cleared on settle whatever the outcome, so a failed dialog leaves
  // the gate usable rather than permanently swallowing that question.
  await expect(gate(["tollway"])).resolves.toBe(true);
  expect(ask).toHaveBeenCalledTimes(2);
});
