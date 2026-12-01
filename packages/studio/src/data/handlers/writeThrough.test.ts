import { describe, expect, test, vi } from "vite-plus/test";
import { z } from "zod";

import { type ItineraryWithDetails, MountayaApiError } from "@mountaya/client";
import { createMapClientSpy } from "@mountaya/elements/testing";

import { fakeStudioClient } from "../../../test/clientTestHelpers.js";
import { makeItinerary } from "../../../test/itineraryTestHelpers.js";
import { toolNoDataSchema } from "../../bus/contracts/shared.js";
import type { ThrownRecognizer } from "../../bus/rules/errors.js";
import { STUDIO_HANDLER_RECOGNIZERS } from "../../bus/rules/handlerErrors.js";
import type { ToolResult } from "../../bus/rules/types.js";
import { createUiStore } from "../../chrome/stores/uiStore.js";
import { restStudioPersistence } from "../../data/rules/persistence.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { isOlderItinerary } from "../../segments/rules/itineraryEcho.js";
import { createCheckedToolBus } from "../../testing/checkedBus.js";
import { fakeStudioCache, fakeViewer } from "../../testing/studio.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { RevisionConflictError, SegmentDeleteNotEdgeError } from "../rules/restErrors.js";
import { writeThrough } from "./writeThrough.js";

// The rule that orders two copies of an itinerary, as itself and watched: a case below holds
// the read-back to this one declaration, and every other case runs it unchanged.
vi.mock("../../segments/rules/itineraryEcho.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../segments/rules/itineraryEcho.js")>();

  return { ...actual, isOlderItinerary: vi.fn(actual.isOlderItinerary) };
});

/**
 * makeCtx wires a StudioToolContext whose api seam is present (so writeThrough does
 * not short-circuit on the no-persistence branch) and whose map is a
 * MapClient spy so the tile-refresh seam is observable.
 */
const makeCtx = () => {
  const cache = fakeStudioCache();
  const map = createMapClientSpy(vi.fn);
  const ui = createUiStore();

  const ctx: StudioToolContext = {
    api: {
      cache,
      client: fakeStudioClient(),
      persistence: restStudioPersistence(fakeStudioClient()),
    },
    capabilities: new Set(),
    map,
    saveFile: inertStudioSaveFile,
    ui,
    viewer: fakeViewer(),
  };

  return { cache, ctx, map, ui };
};

/** deferred hands back a promise and what settles it, so a test decides when a write answers. */
const deferred = <T>() => {
  const settle: { reject: (reason: unknown) => void; resolve: (value: T) => void } = {
    reject: () => {},
    resolve: () => {},
  };
  const promise = new Promise<T>((resolve, reject) => {
    settle.reject = reject;
    settle.resolve = resolve;
  });

  return { promise, ...settle };
};

/** The open itinerary's segment with an id, as the store holds it now. */
const segmentOf = (ui: ReturnType<typeof makeCtx>["ui"], id: string) =>
  ui.getState().activeItinerary?.segments.find((segment) => segment.id === id);

/**
 * dispatchFailedWrite registers a write-through whose persist throws `thrown` on a bus asking
 * `recognizers` after the studio's own, dispatches it, and answers what the bus returned: the
 * path a host's dispatch takes from a re-throw to the result a surface reads.
 */
const dispatchFailedWrite = async (
  thrown: unknown,
  recognizers: readonly ThrownRecognizer[] = [],
): Promise<ToolResult> => {
  const bus = createCheckedToolBus<StudioToolContext, Record<string, unknown>>({
    recognizers: [...STUDIO_HANDLER_RECOGNIZERS, ...recognizers],
  });
  bus.register({
    capability: "authenticated",
    description: "A write the API refuses.",
    handler: (ctx) =>
      writeThrough(ctx, {
        itineraryId: "itin-1",
        optimistic: () => {},
        persist: async () => {
          throw thrown;
        },
        summary: () => "should not run",
      }),
    input: z.object({}),
    name: "test.writeThrough.refused",
    // A write-through answers no data, so the tool over it states as much and is held to it.
    output: toolNoDataSchema,
  });

  const { ctx } = makeCtx();
  ctx.capabilities = new Set(["authenticated"]);

  return bus.dispatchUnsafe(ctx, "test.writeThrough.refused", {});
};

describe("writeThrough's rollback", () => {
  /** A recolor of `seg-a` whose write fails whenever the test says, left in flight. */
  const failingRecolor = (context: ReturnType<typeof makeCtx>) => {
    const answer = deferred<never>();
    const write = writeThrough(context.ctx, {
      itineraryId: "itin-1",
      optimistic: () => context.ui.getState().recolorSegment("seg-a", "#aa0000"),
      persist: () => answer.promise,
      summary: () => "should not run",
    });

    return { answer, write };
  };

  test("keeps a concurrent write that succeeded", async () => {
    // Two recolors in flight at once, the second answering first. Restoring the whole
    // pre-write itinerary when the first fails would wipe the second, which the server kept.
    const context = makeCtx();
    context.ui.getState().setActiveItinerary(makeItinerary());
    const { answer, write } = failingRecolor(context);

    const second = await writeThrough(context.ctx, {
      itineraryId: "itin-1",
      optimistic: () => context.ui.getState().recolorSegment("seg-b", "#00bb00"),
      persist: async () => "saved",
      summary: () => "recolored",
    });
    answer.reject(new Error("boom"));
    await expect(write).rejects.toThrow("boom");

    expect(second.ok).toBe(true);
    expect(segmentOf(context.ui, "seg-a")?.color).toBeNull();
    expect(segmentOf(context.ui, "seg-b")?.color).toBe("#00bb00");
  });

  test("keeps a change that arrived while the write was in flight", async () => {
    // A collaborator's rename, mirrored in from the change feed, is the same case with no
    // write of the reader's own behind it.
    const context = makeCtx();
    context.ui.getState().setActiveItinerary(makeItinerary());
    const { answer, write } = failingRecolor(context);

    context.ui.getState().renameSegment("seg-b", "Renamed by a peer");
    context.ui.getState().renameSegment("seg-a", "Also renamed by a peer");
    answer.reject(new Error("boom"));
    await expect(write).rejects.toThrow("boom");

    // seg-b was never the write's. seg-a's rename is a later change and stands, while the
    // colour it carried along is still the failed patch's and goes back.
    expect(segmentOf(context.ui, "seg-b")?.name).toBe("Renamed by a peer");
    expect(segmentOf(context.ui, "seg-a")?.name).toBe("Also renamed by a peer");
    expect(segmentOf(context.ui, "seg-a")?.color).toBeNull();
  });

  test("undoes its own field beside a concurrent write to the same segment that succeeded", async () => {
    // The rename's patch spreads seg-a as it stands, the failed colour included, so a rollback
    // that compares whole segments would keep that colour on screen beside the saved name.
    const context = makeCtx();
    context.ui.getState().setActiveItinerary(makeItinerary());
    const { answer, write } = failingRecolor(context);

    const rename = await writeThrough(context.ctx, {
      itineraryId: "itin-1",
      optimistic: () => context.ui.getState().renameSegment("seg-a", "Saved name"),
      persist: async () => "saved",
      summary: () => "renamed",
    });
    answer.reject(new Error("boom"));
    await expect(write).rejects.toThrow("boom");

    expect(rename.ok).toBe(true);
    expect(segmentOf(context.ui, "seg-a")?.name).toBe("Saved name");
    expect(segmentOf(context.ui, "seg-a")?.color).toBeNull();
  });

  test("keeps a later change to the very field it patched", async () => {
    const context = makeCtx();
    context.ui.getState().setActiveItinerary(makeItinerary());
    const { answer, write } = failingRecolor(context);

    context.ui.getState().recolorSegment("seg-a", "#0000cc");
    answer.reject(new Error("boom"));
    await expect(write).rejects.toThrow("boom");

    expect(segmentOf(context.ui, "seg-a")?.color).toBe("#0000cc");
  });

  test("undoes its own change to the itinerary's fields and keeps a later one", async () => {
    const context = makeCtx();
    const itinerary = makeItinerary();
    context.ui.getState().setActiveItinerary(itinerary);
    const answer = deferred<never>();
    const write = writeThrough(context.ctx, {
      itineraryId: "itin-1",
      optimistic: () => context.ui.getState().renameActiveItinerary("Renamed"),
      persist: () => answer.promise,
      summary: () => "should not run",
    });

    const now = context.ui.getState().activeItinerary;
    if (now === null) {
      throw new Error("the itinerary is open");
    }
    context.ui.getState().setActiveItinerary({ ...now, description: "Set by a peer" });
    answer.reject(new Error("boom"));
    await expect(write).rejects.toThrow("boom");

    expect(context.ui.getState().activeItinerary?.name).toBe(itinerary.name);
    expect(context.ui.getState().activeItinerary?.description).toBe("Set by a peer");
  });

  test("puts back an entity the patch removed, where it was", async () => {
    const context = makeCtx();
    const itinerary = makeItinerary();
    context.ui.getState().setActiveItinerary(itinerary);
    const answer = deferred<never>();
    const write = writeThrough(context.ctx, {
      itineraryId: "itin-1",
      optimistic: () =>
        context.ui.getState().setActiveItinerary({
          ...itinerary,
          segments: itinerary.segments.filter((segment) => segment.id !== "seg-a"),
        }),
      persist: () => answer.promise,
      summary: () => "should not run",
    });

    context.ui.getState().recolorSegment("seg-b", "#00bb00");
    answer.reject(new Error("boom"));
    await expect(write).rejects.toThrow("boom");

    expect(context.ui.getState().activeItinerary?.segments.map((segment) => segment.id)).toEqual([
      "seg-a",
      "seg-b",
    ]);
    expect(segmentOf(context.ui, "seg-b")?.color).toBe("#00bb00");
  });

  test("leaves another itinerary the reader opened in the meantime alone", async () => {
    const context = makeCtx();
    context.ui.getState().setActiveItinerary(makeItinerary());
    const { answer, write } = failingRecolor(context);

    const other: ItineraryWithDetails = { ...makeItinerary(), id: "itin-2", name: "Another" };
    context.ui.getState().setActiveItinerary(other);
    answer.reject(new Error("boom"));
    await expect(write).rejects.toThrow("boom");

    expect(context.ui.getState().activeItinerary).toBe(other);
  });

  test("keeps the itinerary the store holds when a later change replaced every field the patch set", async () => {
    // Nothing of the failed patch is left on screen, so the store keeps the object it holds: an
    // equal copy would re-render every subscriber and recompute every memo keyed by its identity.
    const context = makeCtx();
    context.ui.getState().setActiveItinerary(makeItinerary());
    const { answer, write } = failingRecolor(context);

    context.ui.getState().recolorSegment("seg-a", "#0000cc");
    const now = context.ui.getState().activeItinerary;
    answer.reject(new Error("boom"));
    await expect(write).rejects.toThrow("boom");

    expect(context.ui.getState().activeItinerary).toBe(now);
  });

  test("keeps the itinerary the store holds when the failed write patched nothing", async () => {
    // A geometry commit patches nothing optimistically, and a peer's change meanwhile is all
    // the store holds that the write did not see.
    const context = makeCtx();
    context.ui.getState().setActiveItinerary(makeItinerary());
    const answer = deferred<never>();
    const write = writeThrough(context.ctx, {
      itineraryId: "itin-1",
      optimistic: () => {},
      persist: () => answer.promise,
      summary: () => "should not run",
    });

    context.ui.getState().renameSegment("seg-b", "Renamed by a peer");
    const now = context.ui.getState().activeItinerary;
    answer.reject(new Error("boom"));
    await expect(write).rejects.toThrow("boom");

    expect(context.ui.getState().activeItinerary).toBe(now);
  });
});

describe("writeThrough's read-back on an untiled seam", () => {
  test("does not install a record older than the view it would replace", async () => {
    // Two writes' read-backs can answer out of order on a seam whose reads are remote. The
    // later write's record is already on screen, so the earlier one's would roll it back.
    const context = makeCtx();
    const readBack = deferred<ItineraryWithDetails>();
    if (context.ctx.api === undefined) {
      throw new Error("makeCtx wires an api seam");
    }
    context.ctx.api.persistence = {
      ...context.ctx.api.persistence,
      fetchItineraryRecord: () => readBack.promise,
      tiled: false,
    };
    const itinerary = makeItinerary();
    context.ui.getState().setActiveItinerary(itinerary);

    const write = writeThrough(context.ctx, {
      itineraryId: "itin-1",
      optimistic: () => {},
      persist: async () => "saved",
      summary: () => "saved",
    });
    const bump = (revision: number): ItineraryWithDetails => ({
      ...itinerary,
      segments: itinerary.segments.map((segment) =>
        segment.id === "seg-a" ? { ...segment, name: `revision ${revision}`, revision } : segment,
      ),
    });
    const newer = bump(3);
    context.ui.getState().setActiveItinerary(newer);
    readBack.resolve(bump(2));
    await expect(write).resolves.toMatchObject({ ok: true });

    expect(context.ui.getState().activeItinerary).toBe(newer);
  });

  test("installs a record at least as new as the view", async () => {
    const context = makeCtx();
    if (context.ctx.api === undefined) {
      throw new Error("makeCtx wires an api seam");
    }
    const itinerary = makeItinerary();
    const persisted: ItineraryWithDetails = { ...itinerary, name: "Read back" };
    context.ctx.api.persistence = {
      ...context.ctx.api.persistence,
      fetchItineraryRecord: async () => persisted,
      tiled: false,
    };
    context.ui.getState().setActiveItinerary(itinerary);

    await writeThrough(context.ctx, {
      itineraryId: "itin-1",
      optimistic: () => {},
      persist: async () => "saved",
      summary: () => "saved",
    });

    expect(context.ui.getState().activeItinerary).toBe(persisted);
  });

  test("orders the record against the view by the rule a write's echo is ordered by", async () => {
    // One declaration of "older": a second one here would order a read-back and an echo of
    // the same two copies differently the day either changed.
    const context = makeCtx();
    if (context.ctx.api === undefined) {
      throw new Error("makeCtx wires an api seam");
    }
    const itinerary = makeItinerary();
    const persisted: ItineraryWithDetails = { ...itinerary, name: "Read back" };
    context.ctx.api.persistence = {
      ...context.ctx.api.persistence,
      fetchItineraryRecord: async () => persisted,
      tiled: false,
    };
    context.ui.getState().setActiveItinerary(itinerary);

    await writeThrough(context.ctx, {
      itineraryId: "itin-1",
      optimistic: () => {},
      persist: async () => "saved",
      summary: () => "saved",
    });

    expect(vi.mocked(isOlderItinerary)).toHaveBeenCalledWith(persisted, itinerary);
  });
});

describe("writeThrough", () => {
  test("refreshes the itinerary tiles after a successful persist", async () => {
    const { ctx, map } = makeCtx();

    const result = await writeThrough(ctx, {
      itineraryId: "itin-1",
      optimistic: () => {},
      persist: async () => "ok",
      summary: () => "persisted",
    });

    expect(result.ok).toBe(true);
    expect(map.refreshItineraryTiles).toHaveBeenCalledTimes(1);
  });

  test("rolls back and re-throws an error it does not itself recognise", async () => {
    // The rollback is the part that must happen HERE: once the optimistic patch is undone,
    // classifying the throw needs the host's recognizers and belongs to the bus. Asserted
    // together because a re-throw before the rollback would leave the user looking at an edit
    // the server refused.
    const { ctx, map, ui } = makeCtx();
    const before = ui.getState().activeItinerary;

    await expect(
      writeThrough(ctx, {
        itineraryId: "itin-1",
        optimistic: () => ui.getState().setActiveItinerary(null),
        persist: async () => {
          throw new Error("boom");
        },
        summary: () => "should not run",
      }),
    ).rejects.toThrow("boom");

    expect(ui.getState().activeItinerary).toBe(before);
    expect(map.refreshItineraryTiles).not.toHaveBeenCalled();
  });

  test("the bus turns that re-throw into the failure the host's recognizers name", async () => {
    // The end-to-end half, and the reason the re-throw is right rather than merely tidy: a host's
    // own domain error is a fact only the HOST knows, and its recognizer lives on the bus the host
    // built. Classifying inside writeThrough would have to either restate the recognizer list or
    // answer `internal`, which states a different fact than the host's recognizer names.
    class HostOfflineError extends Error {}

    const result = await dispatchFailedWrite(new HostOfflineError("offline"), [
      (error) => (error instanceof HostOfflineError ? "unavailable" : undefined),
    ]);

    expect(result).toMatchObject({ code: "unavailable", ok: false });
  });

  test("a ceiling the API names reaches the bus as limit-reached, with no recognizer of the host's", async () => {
    // The published classifier reads the code the refusal carries, so a re-thrown ceiling is told
    // apart from a product not held on every bus, a licensee's included.
    const result = await dispatchFailedWrite(
      new MountayaApiError("postItineraryPublication: 429", 429, [
        {
          extensions: { code: "LIMIT_REACHED" },
          message: "The organization has published as many itineraries as its agreement allows.",
          path: ["request", "params", "itinerary_id"],
        },
      ]),
    );
    const notHeld = await dispatchFailedWrite(
      new MountayaApiError("postItineraryPublish: 402", 402, [
        { extensions: { code: "PAYMENT_REQUIRED" }, message: "Not part of the agreement." },
      ]),
    );

    expect(result).toMatchObject({
      code: "limit-reached",
      detail: "The organization has published as many itineraries as its agreement allows.",
      ok: false,
    });
    expect(notHeld).toMatchObject({ code: "upgrade-required", ok: false });
  });

  test("after a RevisionConflictError only the cache eviction runs, and the tiles are not refreshed", async () => {
    const { cache, ctx, map } = makeCtx();

    const result = await writeThrough(ctx, {
      itineraryId: "itin-1",
      optimistic: () => {},
      persist: async () => {
        throw new RevisionConflictError("stale revision");
      },
      summary: () => "should not run",
    });

    expect(result.ok).toBe(false);
    // A revision conflict is classified so a consumer can offer a reload rather
    // than a generic retry.
    expect(result.ok ? null : result.code).toBe("conflict");
    expect(map.refreshItineraryTiles).not.toHaveBeenCalled();
    expect(cache.invalidated).toEqual([{ id: "itin-1", kind: "itinerary" }]);
  });

  test("returns the segment-delete-not-last refusal as a conflict, reading the itinerary again", async () => {
    // The chain's shape forbids the delete: the editor offered an end where the API holds an
    // interior segment, so the itinerary is read again, and the tiles are left as they are.
    const { cache, ctx, map } = makeCtx();

    const result = await writeThrough(ctx, {
      itineraryId: "itin-1",
      optimistic: () => {},
      persist: async () => {
        throw new SegmentDeleteNotEdgeError("not the last segment");
      },
      summary: () => "should not run",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      // The backend's own message rides through unchanged.
      expect(result.code).toBe("conflict");
      expect(result.error).toContain("not the last segment");
    }
    expect(map.refreshItineraryTiles).not.toHaveBeenCalled();
    expect(cache.invalidated).toEqual([{ id: "itin-1", kind: "itinerary" }]);
  });

  test("hands the refusal's own sentence on as the detail a surface renders", async () => {
    // The server writes it in the reader's language and it names the rule, where the per-code
    // copy a surface falls back on can only say the input was refused.
    const { ctx } = makeCtx();
    const sentence = "Only the first or last segment of an itinerary can be deleted";

    const result = await writeThrough(ctx, {
      itineraryId: "itin-1",
      optimistic: () => {},
      persist: async () => {
        throw new SegmentDeleteNotEdgeError(`deleteItinerarySegment: 409 ${sentence}`, sentence);
      },
      summary: () => "should not run",
    });

    expect(result).toMatchObject({ code: "conflict", detail: sentence, ok: false });
  });
});

describe("writeThrough, once its write has landed", () => {
  /** A recolor of `seg-a` whose write lands, over a context a test has broken one seam of. */
  const landedRecolor = (context: ReturnType<typeof makeCtx>, summary = () => "recolored") =>
    writeThrough(context.ctx, {
      itineraryId: "itin-1",
      optimistic: () => context.ui.getState().recolorSegment("seg-a", "#aa0000"),
      persist: async () => "saved",
      summary,
    });

  test("answers ok and keeps its patch when the cache's eviction rejects", async () => {
    // The cache is a seam a host writes. One whose eviction refetches and fails is the host's
    // to report: the edit is saved, and rolling the patch back would show the reader the
    // itinerary as it was before a write that landed.
    const context = makeCtx();
    context.ui.getState().setActiveItinerary(makeItinerary());
    if (!context.ctx.api) throw new Error("the fixture wires the api seam");
    context.ctx.api.cache = {
      ...context.cache,
      invalidate: async () => {
        throw new Error("the host's refetch failed");
      },
    };

    const result = await landedRecolor(context);

    expect(result).toEqual({ ok: true, summary: "recolored" });
    expect(segmentOf(context.ui, "seg-a")?.color).toBe("#aa0000");
    expect(context.map.refreshItineraryTiles).toHaveBeenCalledTimes(1);
  });

  test("answers ok and keeps its patch when the map's tile refresh throws", async () => {
    const context = makeCtx();
    context.ui.getState().setActiveItinerary(makeItinerary());
    vi.mocked(context.map.refreshItineraryTiles).mockImplementation(() => {
      throw new Error("the style is reloading");
    });

    const result = await landedRecolor(context);

    expect(result).toEqual({ ok: true, summary: "recolored" });
    expect(segmentOf(context.ui, "seg-a")?.color).toBe("#aa0000");
    expect(context.cache.invalidated).toEqual([{ id: "itin-1", kind: "itinerary" }]);
  });

  test("answers ok with a plain summary when the caller's summary throws", async () => {
    const context = makeCtx();
    context.ui.getState().setActiveItinerary(makeItinerary());

    const result = await landedRecolor(context, () => {
      throw new TypeError("the answer had no name");
    });

    expect(result).toEqual({ ok: true, summary: "Saved the change to itinerary itin-1." });
    expect(segmentOf(context.ui, "seg-a")?.color).toBe("#aa0000");
  });

  test("still answers the conflict when the eviction after it rejects", async () => {
    const context = makeCtx();
    if (!context.ctx.api) throw new Error("the fixture wires the api seam");
    context.ctx.api.cache = {
      ...context.cache,
      invalidate: async () => {
        throw new Error("the host's refetch failed");
      },
    };

    const result = await writeThrough(context.ctx, {
      itineraryId: "itin-1",
      optimistic: () => {},
      persist: async () => {
        throw new RevisionConflictError("stale revision");
      },
      summary: () => "should not run",
    });

    expect(result).toEqual({
      code: "conflict",
      error: "The itinerary changed since this edit started. Reloaded the latest version.",
      ok: false,
    });
  });
});

describe("writeThrough, when the write's Idempotency-Key answers rather than the write", () => {
  /** The 409 a write's key is answered with, coded as the API codes it. */
  const keyAnswer = (code: "IDEMPOTENCY_ANSWER_UNAVAILABLE" | "IDEMPOTENCY_KEY_IN_USE") =>
    new MountayaApiError(`postItinerarySegment: 409 ${code}`, 409, [
      { extensions: { code }, message: "The key answered." },
    ]);

  /** An append of a segment whose write fails with `thrown`, over a fresh context. */
  const append = async (thrown: unknown) => {
    const context = makeCtx();
    context.ui.getState().setActiveItinerary(makeItinerary());
    const [first] = makeItinerary().segments;
    if (first === undefined) throw new Error("the fixture holds a segment");
    const appended = { ...first, id: "seg-new" };
    const write = writeThrough(context.ctx, {
      itineraryId: "itin-1",
      optimistic: () => {
        const open = context.ui.getState().activeItinerary;
        if (open) {
          context.ui
            .getState()
            .setActiveItinerary({ ...open, segments: [...open.segments, appended] });
        }
      },
      persist: async () => {
        throw thrown;
      },
      summary: () => "appended",
    });

    return { context, write };
  };

  test("a write the API made whose answer cannot be given again is kept, read again and ok", async () => {
    // Rolled back, the segment would leave the view while the API holds it, and a co-pilot
    // told the append failed would append it again: two segments where one was asked for.
    const { context, write } = await append(keyAnswer("IDEMPOTENCY_ANSWER_UNAVAILABLE"));

    const result = await write;

    expect(result).toEqual({
      ok: true,
      summary:
        "Saved the change to itinerary itin-1. Its answer could not be given again, so it was read again.",
    });
    expect(segmentOf(context.ui, "seg-new")).toBeDefined();
    expect(context.cache.invalidated).toEqual([{ id: "itin-1", kind: "itinerary" }]);
    expect(context.map.refreshItineraryTiles).toHaveBeenCalledTimes(1);
  });

  test("a write whose first request is still running is kept, read again and re-thrown", async () => {
    // The write may still be made, so nothing is undone; the refusal goes to the bus, which
    // answers a conflict: read again, never the write again under a new key.
    const failure = keyAnswer("IDEMPOTENCY_KEY_IN_USE");
    const { context, write } = await append(failure);

    await expect(write).rejects.toBe(failure);
    expect(segmentOf(context.ui, "seg-new")).toBeDefined();
    expect(context.cache.invalidated).toEqual([{ id: "itin-1", kind: "itinerary" }]);
    expect(context.map.refreshItineraryTiles).not.toHaveBeenCalled();
  });

  test("the bus answers a key still in use as a conflict, never as a lost revision's reload", async () => {
    const result = await dispatchFailedWrite(keyAnswer("IDEMPOTENCY_KEY_IN_USE"));

    expect(result).toMatchObject({ code: "conflict", ok: false });
    expect(result.ok ? undefined : result.error).not.toContain("Reloaded the latest version");
  });

  test("any other failure is still rolled back", async () => {
    const { context, write } = await append(new Error("offline"));

    await expect(write).rejects.toThrow("offline");
    expect(segmentOf(context.ui, "seg-new")).toBeUndefined();
  });
});

test("a write-through answers no data, which is the answer of a verb that states none", () => {
  /** holds asserts a type-level fact: it compiles only when the probe resolves to `expected`. */
  const holds = <T extends boolean>(expected: T): T => expected;

  type Written = Awaited<ReturnType<typeof writeThrough>>;

  // A handler whose verb states `toolNoDataSchema` returns the write as it comes. Typed as a
  // bare result its `data` would be `unknown`, which no stated output takes.
  expect(holds<Written extends ToolResult<undefined> ? true : false>(true)).toBe(true);
  expect(holds<ToolResult<undefined> extends Written ? true : false>(true)).toBe(true);
});
