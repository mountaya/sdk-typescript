import { describe, expect, test, vi } from "vite-plus/test";

import { SlotRequestEngine } from "./slotRequests.js";

/** An engine over named contents, with every change it reports itself recorded. */
const engineOf = () => {
  const changes: [string | undefined, string | undefined][] = [];
  const engine = new SlotRequestEngine<string>((before, after) => {
    changes.push([before, after]);
  });

  return { changes, engine };
};

describe("SlotRequestEngine", () => {
  test("hands every request a token of its own, and only the latest owns the slot", () => {
    const { engine } = engineOf();

    const first = engine.take("itinerary");
    const second = engine.take("itinerary");

    expect(second.token).toBeGreaterThan(first.token);
    expect(engine.owns("itinerary", first.token)).toBe(false);
    expect(engine.owns("itinerary", second.token)).toBe(true);
    expect(engine.tokenOf("itinerary")).toBe(second.token);
  });

  test("a later request withdraws the mount still waiting, and the slot asks again for what it displaced", () => {
    const { changes, engine } = engineOf();
    engine.ask("itinerary", "A");
    const claim = engine.take("itinerary");
    const pending = engine.beginMount("itinerary", claim.token, "B");
    const ended = vi.fn();
    pending.endWait = ended;
    expect(engine.asked("itinerary")).toBe("B");

    const later = engine.claim("itinerary");

    expect(ended).toHaveBeenCalledOnce();
    expect(engine.pending("itinerary")).toBeUndefined();
    expect(engine.asked("itinerary")).toBe("A");
    // The claim reports the change the withdrawal made, and answers what the slot asks for now.
    expect(changes).toEqual([["B", "A"]]);
    expect(later.before).toBe("A");
  });

  test("a call that gives its slot back hands it to the request it took it from, mount included", async () => {
    const { changes, engine } = engineOf();
    const earlier = engine.take("itinerary");
    engine.beginMount("itinerary", earlier.token, "A");

    const superseded = engine.supersede("itinerary");
    const call = engine.claim("itinerary", true);
    const regaining = engine.regains("itinerary", earlier.token);
    expect(engine.waitsToRegain(earlier.token)).toBe(true);

    engine.giveBack("itinerary", call.token, superseded);

    await expect(regaining).resolves.toBe(true);
    expect(engine.owns("itinerary", earlier.token)).toBe(true);
    expect(engine.asked("itinerary")).toBe("A");
    expect(engine.pending("itinerary")?.token).toBe(earlier.token);
    expect(changes.at(-1)).toEqual([undefined, "A"]);
  });

  test("a request no signal withdraws takes the slot for good from every request waiting for it", async () => {
    const { engine } = engineOf();
    const earlier = engine.take("itinerary");
    engine.supersede("itinerary");
    engine.claim("itinerary", true);
    const regaining = engine.regains("itinerary", earlier.token);

    engine.take("itinerary");

    await expect(regaining).resolves.toBe(false);
    expect(engine.waitsToRegain(earlier.token)).toBe(false);
  });

  test("abandons every request and settles every wait as the map is destroyed", async () => {
    const { engine } = engineOf();
    const earlier = engine.take("itinerary");
    engine.beginMount("itinerary", earlier.token, "A");
    engine.supersede("itinerary");
    engine.claim("itinerary", true);
    const regaining = engine.regains("itinerary", earlier.token);

    engine.abandon();
    engine.settleSuperseded();

    await expect(regaining).resolves.toBe(false);
    expect([...engine.requestedSlots()]).toEqual([]);
    expect(engine.pending("itinerary")).toBeUndefined();
  });
});
