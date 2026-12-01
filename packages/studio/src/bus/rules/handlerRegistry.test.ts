import { describe, expect, it } from "vite-plus/test";

import { createUiStore } from "../../chrome/stores/uiStore.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { createCheckedToolBus } from "../../testing/checkedBus.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { createStaticViewer } from "../../viewer/rules/viewer.js";
import type { StudioToolInputs, StudioToolOutputs } from "../contracts/studioTools.js";
import {
  createStudioHandlers,
  overrideStudioHandler,
  type StudioToolDefaults,
} from "./handlerRegistry.js";
import { registerStudioTools } from "./studioRegistry.js";

/**
 * Two of the things `@mountaya/studio/handlers` publishes, and the one hazard between them.
 *
 * `overrideStudioHandler` is named in `AGENTS.md` as "how one verb is replaced without
 * restating the rest", in this package's CHANGELOG and in its README table, and a symbol named
 * in three documents with no call site anywhere, no example and no assertion is one whose
 * contract is whatever its implementation currently happens to do.
 *
 * What makes it worth more than a smoke test is the hazard its own docblock describes. A
 * default entry may be a bare function OR a definition carrying policy (`requiresConfirmation`,
 * a confirmation body, `agentHidden`), and those are per-deployment product decisions the
 * CONTRACT deliberately does not carry. So a consumer who wraps a verb by reaching for the
 * default directly and returning a function has silently turned a confirmable action into one
 * that fires on the first click. Nothing errors. The prompt simply stops appearing.
 *
 * These assertions are about that: the helper hands the current entry over, and the entry it
 * hands over is the one carrying the policy, so a wrapper can preserve it deliberately rather
 * than discover it.
 */

/** A shipped default that carries policy: merging a segment asks first. */
const CONFIRMABLE = "studio.itinerary.segment.merge" as const;

/** A shipped default with no policy on it, for the other arm of the union. */
const PLAIN = "studio.alert.dismiss" as const;

describe("createStudioHandlers", () => {
  it("answers a fresh map each call, so spreading one cannot reach another", () => {
    // A function rather than a frozen constant, and this is the property that buys: a consumer
    // takes the defaults, edits their copy, and the next consumer (or the next mount in the
    // same process) gets the shipped answer rather than the previous caller's.
    const first = createStudioHandlers();
    const second = createStudioHandlers();

    expect(first).not.toBe(second);

    const mutated: Record<string, unknown> = first;
    mutated[PLAIN] = undefined;

    expect(second[PLAIN]).toBeDefined();
  });

  it("carries both entry shapes, which is what the override hazard is about", () => {
    // The control for everything below. If every default were a definition, or every one a bare
    // function, the wrapper problem would not exist and neither would this file, so the union
    // being genuinely inhabited on both sides is a fact worth pinning rather than assuming.
    const handlers = createStudioHandlers();

    const confirmable = handlers[CONFIRMABLE];
    expect(confirmable, `${CONFIRMABLE} is not a shipped default`).toBeDefined();
    expect(
      typeof confirmable === "object" && confirmable.requiresConfirmation,
      `${CONFIRMABLE} does not ask first: pick another confirmable default for this file`,
    ).toBe(true);

    expect(handlers[PLAIN], `${PLAIN} is not a shipped default`).toBeDefined();
  });
});

describe("overrideStudioHandler", () => {
  it("hands the replace function the entry it is replacing", () => {
    // The whole reason the helper exists rather than a spread. The common override is a WRAPPER
    // (log it, refuse it under a condition of your own, then delegate), and a wrapper needs the
    // thing it wraps. Without this the consumer reaches for the default map themselves, which is
    // the moment the policy below stops travelling with it.
    const handlers = createStudioHandlers();
    const seen: unknown[] = [];

    overrideStudioHandler(handlers, CONFIRMABLE, (current) => {
      seen.push(current);

      return { handler: () => ({ ok: true, summary: "wrapped" }) };
    });

    expect(seen).toHaveLength(1);
    expect(seen[0]).toBe(handlers[CONFIRMABLE]);
  });

  it("hands over the policy, so a wrapper can carry it rather than drop it", () => {
    // The failure this file is really about, written as the fix. The entry arrives as the
    // definition it is, so a consumer spreads it and replaces only `handler`, and the
    // confirmation survives. Doing the same edit against a bare function loses it, silently,
    // and the symptom is a destructive verb that stopped asking.
    const handlers = createStudioHandlers();
    let delegated = false;

    const overridden = overrideStudioHandler(handlers, CONFIRMABLE, (current) => {
      const definition = typeof current === "function" ? { handler: current } : current;

      // Thrown rather than asserted, because the narrowing is the point: a wrapper that cannot
      // see a non-optional `handler` cannot delegate to it, and an `expect` here would leave the
      // closure below reaching through an optional and inventing a failure result to fall back
      // on, which is the shape this whole file exists to discourage.
      if (definition === undefined) {
        throw new Error(`${CONFIRMABLE} has no default to wrap`);
      }

      return {
        ...definition,
        handler: (ctx, input) => {
          delegated = true;

          return definition.handler(ctx, input);
        },
      };
    });

    const next = overridden[CONFIRMABLE];

    expect(typeof next === "object" && next.requiresConfirmation).toBe(true);
    expect(next).not.toBe(handlers[CONFIRMABLE]);
    expect(delegated).toBe(false);
  });

  it("replaces the named entry and returns every other one unchanged", () => {
    // A replacement is one edit. A helper that rebuilt the map, reordered it, or dropped the
    // entries it did not recognise would pass a test that only looked at the name it touched.
    const handlers = createStudioHandlers();
    const overridden = overrideStudioHandler(handlers, PLAIN, () => ({
      handler: () => ({ ok: true, summary: "replaced" }),
    }));

    expect(Object.keys(overridden).sort()).toEqual(Object.keys(handlers).sort());

    const untouched = Object.keys(handlers).filter((name) => name !== PLAIN);
    expect(untouched.length).toBeGreaterThan(200);

    for (const name of untouched) {
      expect(
        overridden[name as keyof typeof overridden],
        `${name} changed identity while ${PLAIN} was overridden`,
      ).toBe(handlers[name as keyof typeof handlers]);
    }
  });

  it("leaves the map it was given alone", () => {
    // It returns a new map rather than editing in place, which is what lets a caller chain two
    // overrides, and what stops the second one from being applied to a map somebody else is
    // still holding.
    const handlers = createStudioHandlers();
    const before = handlers[PLAIN];

    overrideStudioHandler(handlers, PLAIN, () => ({
      handler: () => ({ ok: true, summary: "replaced" }),
    }));

    expect(handlers[PLAIN]).toBe(before);
  });
});

/**
 * The verb the dispatch cases below register, and why it is a hand-built entry rather than a
 * shipped one.
 *
 * The assertions here are about what the BUS does with an overridden entry, which needs a real
 * dispatch, and a shipped default is the wrong subject for that: `mergeSegment` reaches a REST
 * adapter, a chain model and a store, so a test driving it would be asserting those and
 * reporting it as an override failure when one of them moved. The helper is generic over the
 * map, so a map of one is the whole of what it operates on.
 *
 * `studio.itinerary.segment.rename` because its contract takes three strings and nothing else.
 */
const RENAME = "studio.itinerary.segment.rename" as const;

const renameInput = { itineraryId: "it-1", name: "Col du Galibier", segmentId: "seg-1" };

/**
 * The smallest thing satisfying `StudioToolContext`.
 *
 * Every member beyond `capabilities` is required rather than a seam: a studio always has a
 * store, a viewer, a map slot and a place a file it produces goes (`map` is nullable because a
 * headless surface has none, not because it is optional). Built from the published builders
 * rather than cast, so this stays a real context and the day one grows a member the compiler
 * says so here.
 */
const studioContext = (confirm?: () => Promise<boolean>): StudioToolContext => ({
  capabilities: new Set(["editor" as const]),
  map: null,
  saveFile: inertStudioSaveFile,
  ui: createUiStore(),
  viewer: createStaticViewer(),
  ...(confirm === undefined ? {} : { confirm }),
});

/**
 * busWith registers a handler map on the bus the fixtures build, which holds every `ok` answer
 * to the `output` its tool states. The handlers below are this suite's own, written under a
 * studio contract, so an answer of theirs that left that contract would reject its dispatch.
 */
const busWith = (handlers: StudioToolDefaults) => {
  const bus = createCheckedToolBus<StudioToolContext, StudioToolInputs, StudioToolOutputs>();
  registerStudioTools(bus, handlers);

  return bus;
};

describe("an overridden handler, dispatched", () => {
  it("runs the wrapper, and the wrapper reaches the default it wrapped", async () => {
    // The end-to-end claim the structural assertions above only imply. A helper that handed over
    // the right entry and produced a map the bus then ignored would satisfy every one of them.
    const order: string[] = [];
    const defaults: StudioToolDefaults = {
      [RENAME]: () => {
        order.push("default");

        return { ok: true, summary: "renamed by the default" };
      },
    };

    const overridden = overrideStudioHandler(defaults, RENAME, (current) => {
      const definition = typeof current === "function" ? { handler: current } : current;
      if (definition === undefined) {
        throw new Error("nothing to wrap");
      }

      return {
        ...definition,
        handler: (ctx, input) => {
          order.push("wrapper");

          return definition.handler(ctx, input);
        },
      };
    });

    const result = await busWith(overridden).dispatchUnsafe(studioContext(), RENAME, renameInput);

    // The wrapper first, then the thing it delegated to, which is the whole shape of "log it,
    // refuse it under a condition of your own, then delegate".
    expect(order).toEqual(["wrapper", "default"]);
    expect(result).toMatchObject({ ok: true, summary: "renamed by the default" });
  });

  it("still asks first, when the wrapper carried the policy across", async () => {
    // The payoff. `requiresConfirmation` is not advice the handler reads: it is a gate the BUS
    // owns, so preserving it through an override is only worth anything if the bus still sees
    // it afterwards. This is that, asserted where it actually happens.
    const asked: string[] = [];
    const defaults: StudioToolDefaults = {
      [RENAME]: { handler: () => ({ ok: true, summary: "renamed" }), requiresConfirmation: true },
    };

    const overridden = overrideStudioHandler(defaults, RENAME, (current) => {
      const definition = typeof current === "function" ? { handler: current } : current;
      if (definition === undefined) {
        throw new Error("nothing to wrap");
      }

      // The spread is the whole technique: replace the handler, keep everything the default
      // said about how the verb is allowed to run.
      return { ...definition, handler: definition.handler };
    });

    const confirm = async () => {
      asked.push(RENAME);

      return true;
    };
    const result = await busWith(overridden).dispatchUnsafe(
      studioContext(confirm),
      RENAME,
      renameInput,
    );

    expect(asked).toEqual([RENAME]);
    expect(result).toMatchObject({ ok: true });
  });

  it("refuses rather than proceeds when the gate survived and no confirm is wired", async () => {
    // An absent `confirm` is a REFUSAL, not a bypass: a surface with no prompt declines a
    // destructive verb by construction. Worth pinning on the OVERRIDDEN entry specifically,
    // because an override is exactly where the flag goes missing.
    const defaults: StudioToolDefaults = {
      [RENAME]: { handler: () => ({ ok: true, summary: "renamed" }), requiresConfirmation: true },
    };

    const overridden = overrideStudioHandler(defaults, RENAME, (current) => {
      const definition = typeof current === "function" ? { handler: current } : current;
      if (definition === undefined) {
        throw new Error("nothing to wrap");
      }

      return { ...definition, handler: definition.handler };
    });

    const result = await busWith(overridden).dispatchUnsafe(studioContext(), RENAME, renameInput);

    expect(result).toMatchObject({ code: "confirmation-denied", ok: false });
  });

  it("loses the gate when the wrapper returns a bare function, which is the hazard", async () => {
    // The failure the helper's docblock describes, demonstrated rather than asserted in prose.
    // Returning a function is the obvious thing to write (it is what the union's other arm
    // looks like), and it drops `requiresConfirmation` silently. Nothing errors, no type
    // complains, and a destructive verb starts firing on the first click.
    //
    // This test passing is not a bug being tolerated: it is the reason `overrideStudioHandler`
    // hands the entry over instead of leaving a consumer to fetch it. If the shape below ever
    // stops being possible, this fails and the docblock's warning can go with it.
    const asked: string[] = [];
    const defaults: StudioToolDefaults = {
      [RENAME]: { handler: () => ({ ok: true, summary: "renamed" }), requiresConfirmation: true },
    };

    const overridden = overrideStudioHandler(defaults, RENAME, (current) => {
      const definition = typeof current === "function" ? { handler: current } : current;
      if (definition === undefined) {
        throw new Error("nothing to wrap");
      }

      // No spread. The policy is gone.
      return (ctx, input) => definition.handler(ctx, input);
    });

    const confirm = async () => {
      asked.push(RENAME);

      return true;
    };
    const result = await busWith(overridden).dispatchUnsafe(
      studioContext(confirm),
      RENAME,
      renameInput,
    );

    expect(asked, "the confirm gate survived a bare-function wrapper").toEqual([]);
    expect(result).toMatchObject({ ok: true });
  });

  it("chains, so two overrides both land", async () => {
    // Claimed by the helper returning a new map rather than editing one. A consumer adding
    // logging in one place and a policy check in another writes two calls, and the second is
    // applied to the first's result.
    const order: string[] = [];
    const defaults: StudioToolDefaults = {
      [RENAME]: () => {
        order.push("default");

        return { ok: true, summary: "renamed" };
      },
    };

    const wrap = (label: string) => (handlers: StudioToolDefaults) =>
      overrideStudioHandler(handlers, RENAME, (current) => {
        const definition = typeof current === "function" ? { handler: current } : current;
        if (definition === undefined) {
          throw new Error("nothing to wrap");
        }

        return {
          ...definition,
          handler: (ctx, input) => {
            order.push(label);

            return definition.handler(ctx, input);
          },
        };
      });

    const overridden = wrap("outer")(wrap("inner")(defaults));

    await busWith(overridden).dispatchUnsafe(studioContext(), RENAME, renameInput);

    // Outer wraps inner wraps the default, so the LAST override applied is the first to run.
    expect(order).toEqual(["outer", "inner", "default"]);
  });
});
