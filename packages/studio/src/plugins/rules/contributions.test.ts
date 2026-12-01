import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { fakeStudioToolContext } from "../../testing/plugins.js";
import { fakeViewer } from "../../testing/studio.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioPluginGate } from "../contracts/plugin.js";
import {
  availableStudioContributions,
  isStudioContributionAvailable,
  sortStudioContributions,
} from "./contributions.js";

/**
 * The two render-time questions: does this show, and where does it sit.
 *
 * Both are pure functions over a contribution and a context, which is what lets them be tested
 * with no registry at all, and is why they live in `rules` rather than on the engine. The
 * identity assertions matter as much as the boolean ones: these run once per segment row.
 */

const gated = (gate?: StudioPluginGate): { readonly gate?: StudioPluginGate } =>
  gate === undefined ? {} : { gate };

/**
 * Every task queued on a microtask while a test runs, where the runtime would raise a gate's
 * fault uncaught.
 */
let surfaced: (() => void)[] = [];

beforeEach(() => {
  surfaced = [];
  vi.stubGlobal("queueMicrotask", (task: () => void) => {
    surfaced.push(task);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("whether a contribution's gate passes", () => {
  it("passes a contribution with no gate at all", () => {
    expect(isStudioContributionAvailable({}, fakeStudioToolContext())).toBe(true);
  });

  it("passes an empty gate, because an absent clause is no constraint", () => {
    expect(isStudioContributionAvailable(gated({}), fakeStudioToolContext())).toBe(true);
  });

  it("checks every capability named, and only those", () => {
    const ctx = fakeStudioToolContext({
      capabilities: new Set<StudioCapability>(["editor"]),
    });

    expect(isStudioContributionAvailable(gated({ capabilities: ["editor"] }), ctx)).toBe(true);
    expect(isStudioContributionAvailable(gated({ capabilities: ["authenticated"] }), ctx)).toBe(
      false,
    );
    expect(
      isStudioContributionAvailable(gated({ capabilities: ["editor", "authenticated"] }), ctx),
    ).toBe(false);
  });

  it("checks entitlements through the viewer seam, live", () => {
    const viewer = fakeViewer();
    const ctx = fakeStudioToolContext({ viewer });
    const contribution = gated({ entitlements: ["video-export"] });

    expect(isStudioContributionAvailable(contribution, ctx)).toBe(false);

    viewer.setEntitlements("video-export");

    expect(isStudioContributionAvailable(contribution, ctx)).toBe(true);
  });

  it("ANDs the three clauses", () => {
    const viewer = fakeViewer();
    viewer.setEntitlements("copilot");
    const ctx = fakeStudioToolContext({
      capabilities: new Set<StudioCapability>(["editor"]),
      viewer,
    });

    expect(
      isStudioContributionAvailable(
        gated({ capabilities: ["editor"], entitlements: ["copilot"], when: () => true }),
        ctx,
      ),
    ).toBe(true);

    // Each clause alone is enough to refuse, which is what "ANDed" means and what a gate naming
    // two of three must not accidentally stop being.
    expect(
      isStudioContributionAvailable(
        gated({ capabilities: ["editor"], entitlements: ["copilot"], when: () => false }),
        ctx,
      ),
    ).toBe(false);
  });

  it("hands `when` the live context", () => {
    const ctx = fakeStudioToolContext();
    let seen: unknown;

    isStudioContributionAvailable(
      gated({
        when: (given) => {
          seen = given;

          return true;
        },
      }),
      ctx,
    );

    expect(seen).toBe(ctx);
  });

  it("treats a `when` that THROWS as unavailable", () => {
    // A predicate that cannot answer has not said yes. And this runs inside somebody else's
    // render: letting the throw out would take the whole menu down over one plugin's bad guard.
    expect(
      isStudioContributionAvailable(
        gated({
          when: () => {
            throw new Error("the plugin read something that was not there");
          },
        }),
        fakeStudioToolContext(),
      ),
    ).toBe(false);
  });

  it("hands the fault of a gate that throws to the program once, however often it is asked", () => {
    // A plugin author whose item never shows needs a signal, and the gate is asked at every
    // render: the fault reaches the program's uncaught-error handling once per gate.
    const fault = new Error("the plugin read something that was not there");
    const contribution = gated({
      when: () => {
        throw fault;
      },
    });

    for (let asked = 0; asked < 3; asked += 1) {
      expect(isStudioContributionAvailable(contribution, fakeStudioToolContext())).toBe(false);
    }

    expect(surfaced).toHaveLength(1);
    expect(surfaced[0]).toThrow(fault);
  });

  it("treats a gate that is no object as unavailable, and hands its fault on once", () => {
    // A plugin the type checker never read may write `gate: null`. Reading it throws, which is
    // a gate that has not said yes, and the answer still reaches the render as false.
    const contribution = {};
    Reflect.set(contribution, "gate", null);

    for (let asked = 0; asked < 3; asked += 1) {
      expect(isStudioContributionAvailable(contribution, fakeStudioToolContext())).toBe(false);
    }

    expect(surfaced).toHaveLength(1);
    expect(surfaced[0]).toThrow(TypeError);
  });

  it("treats a `when` that answers anything but true as unavailable", () => {
    // A plugin written without the type checker returns what it likes, and a gate that has not
    // said yes is shut: no answer, null, a truthy word and a number are none of them a yes.
    const answering = (answer: unknown) => (): boolean => answer as boolean;

    for (const answer of [undefined, null, "yes", 1, {}, false]) {
      expect(
        isStudioContributionAvailable(gated({ when: answering(answer) }), fakeStudioToolContext()),
        String(answer),
      ).toBe(false);
    }

    expect(
      isStudioContributionAvailable(gated({ when: answering(true) }), fakeStudioToolContext()),
    ).toBe(true);
  });

  it("treats a viewer seam that THROWS as unavailable", () => {
    // `hasEntitlement` is a HOST-implemented seam, not the plugin's own code, and it is asked
    // during render exactly like `when` is. A throw from it escaping would take the menu down
    // over the host's bug rather than the plugin's: the same outcome, and the same answer: a
    // gate that cannot answer has not said yes.
    expect(
      isStudioContributionAvailable(gated({ entitlements: ["video-export"] }), {
        ...fakeStudioToolContext(),
        viewer: {
          ...fakeViewer(),
          hasEntitlement: () => {
            throw new Error("the entitlements endpoint is down");
          },
        },
      }),
    ).toBe(false);
  });

  it("treats a capability set that THROWS as unavailable", () => {
    // The third one: `capabilities` is a Set a CALLER passed, and a host holding a lazy or
    // proxied one is not a shape this rule may assume away. A subclass rather than an object
    // literal, so the double really is a `ReadonlySet` instead of a cast claiming to be one.
    class HostileGrants extends Set<StudioCapability> {
      override has(): boolean {
        throw new Error("the grants are not resolved yet");
      }
    }

    expect(
      isStudioContributionAvailable(gated({ capabilities: ["editor"] }), {
        ...fakeStudioToolContext(),
        capabilities: new HostileGrants(["editor"]),
      }),
    ).toBe(false);
  });
});

describe("filtering a list to what is available", () => {
  it("returns THE SAME REFERENCE when nothing was dropped", () => {
    // The property this function exists for. Its caller is a `useMemo` feeding a list that
    // re-renders per segment row, and the common case by far is that every gate passes.
    const entries = [gated(), gated({ capabilities: ["editor"] })];

    expect(availableStudioContributions(entries, fakeStudioToolContext())).toBe(entries);
  });

  it("returns a new list when something was dropped", () => {
    const kept = gated();
    const entries = [kept, gated({ capabilities: ["authenticated"] })];
    const filtered = availableStudioContributions(
      entries,
      fakeStudioToolContext({ capabilities: new Set<StudioCapability>(["editor"]) }),
    );

    expect(filtered).not.toBe(entries);
    expect(filtered).toEqual([kept]);
  });

  it("returns an empty list when everything is refused", () => {
    expect(
      availableStudioContributions(
        [gated({ capabilities: ["authenticated"] })],
        fakeStudioToolContext({ capabilities: new Set<StudioCapability>(["editor"]) }),
      ),
    ).toEqual([]);
  });
});

describe("the order contributions render in", () => {
  const at = (order: number | undefined, sequence: number) => ({ order, sequence });

  it("sorts by order ascending", () => {
    expect(sortStudioContributions([at(10, 0), at(-5, 1), at(3, 2)])).toEqual([
      at(-5, 1),
      at(3, 2),
      at(10, 0),
    ]);
  });

  it("breaks a tie on install order, deterministically", () => {
    // `order` is an uncoordinated number a plugin author picks alone, so two plugins choosing
    // 100 is the normal case rather than the edge one.
    expect(sortStudioContributions([at(100, 7), at(100, 2), at(100, 4)])).toEqual([
      at(100, 2),
      at(100, 4),
      at(100, 7),
    ]);
  });

  it("treats an absent order as 0", () => {
    expect(sortStudioContributions([at(1, 0), at(undefined, 1), at(-1, 2)])).toEqual([
      at(-1, 2),
      at(undefined, 1),
      at(1, 0),
    ]);
  });

  it("treats a non-finite order as 0 rather than producing NaN", () => {
    // `Infinity - Infinity` is NaN, a comparator returning NaN makes `sort` implementation-
    // defined, and the symptom is a menu that shuffles between renders with nothing in the
    // source looking wrong.
    const sorted = sortStudioContributions([
      at(Number.NaN, 0),
      at(Number.POSITIVE_INFINITY, 1),
      at(-2, 2),
    ]);

    expect(sorted).toEqual([at(-2, 2), at(Number.NaN, 0), at(Number.POSITIVE_INFINITY, 1)]);
  });

  it("leaves its input alone", () => {
    const entries = [at(2, 0), at(1, 1)];
    const sorted = sortStudioContributions(entries);

    expect(entries).toEqual([at(2, 0), at(1, 1)]);
    expect(sorted).not.toBe(entries);
  });
});
