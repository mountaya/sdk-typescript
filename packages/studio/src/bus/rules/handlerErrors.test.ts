import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import {
  MountayaElementsError,
  MountayaElementsForbiddenError,
  MountayaElementsNotFoundError,
} from "@mountaya/elements/errors";

import { localStudioPersistence } from "../../data/rules/persistence.js";
import { RevisionConflictError, SegmentDeleteNotEdgeError } from "../../data/rules/restErrors.js";
import { ToolBus } from "./bus.js";
import { codeForThrown, failureFromThrown, STUDIO_HANDLER_RECOGNIZERS } from "./handlerErrors.js";
import type { ToolBusContext } from "./types.js";

/**
 * The domain throws the studio's own handlers recognize.
 *
 * Each case throws the real class, so a class whose `name` moves fails here: the recognizers
 * read that name as a literal, and nothing else ties the two.
 */

/** refusalOf awaits a call that must reject and returns what it rejected with. */
const refusalOf = async (call: () => Promise<unknown>): Promise<unknown> => {
  try {
    await call();
  } catch (thrown) {
    return thrown;
  }

  throw new Error("expected the call to reject");
};

describe("what the local persistence seam throws", () => {
  it("answers `not-found` for an id the session does not hold", async () => {
    const persistence = localStudioPersistence();

    const thrown = await refusalOf(() => persistence.deleteSegment("it-1", "seg-gone"));

    expect(thrown).toBeInstanceOf(MountayaElementsNotFoundError);
    expect(codeForThrown(thrown)).toBe("not-found");
    expect(failureFromThrown(thrown)).toMatchObject({ code: "not-found", ok: false });
  });

  it("answers `no-api` for a verb only a backend answers", async () => {
    const persistence = localStudioPersistence();

    const thrown = await refusalOf(() => persistence.publishItinerary("it-1"));

    expect(codeForThrown(thrown)).toBe("no-api");
    expect(failureFromThrown(thrown)).toEqual({
      code: "no-api",
      detail: undefined,
      error: "Publishing an itinerary is not available in a local studio session",
      ok: false,
    });
  });

  it("reaches a reader classified through a bus that holds the studio's recognizers", async () => {
    const bus = new ToolBus<ToolBusContext>({ recognizers: STUDIO_HANDLER_RECOGNIZERS });
    const persistence = localStudioPersistence();
    bus.register({
      capability: "editor",
      description: "Delete a segment the session does not hold.",
      handler: async () => {
        await persistence.deleteSegment("it-1", "seg-gone");

        return { ok: true, summary: "deleted" };
      },
      input: z.object({}),
      name: "test.delete",
    });

    const result = await bus.dispatchUnsafe(
      { capabilities: new Set(["editor"]) },
      "test.delete",
      {},
    );

    expect(result).toMatchObject({ code: "not-found", ok: false });
  });
});

describe("a throw recognized by the name its class states", () => {
  it("is recognized across two copies of the class, where `instanceof` is false", () => {
    // What a host meets when its bundle holds a second copy of the package that declares the
    // class: the value is no instance of the copy these handlers import.
    const foreign = Object.assign(new Error("no marker m-1"), {
      name: "MountayaElementsNotFoundError",
    });

    expect(foreign).not.toBeInstanceOf(MountayaElementsNotFoundError);
    expect(codeForThrown(foreign)).toBe("not-found");
  });

  it("answers `forbidden` for a lock the host's own answer refuses, as the API's 403 for it does", () => {
    // The collaboration session refuses a member who only watches before the API is asked. The
    // API answers the same lock 403, which the status table reads as `forbidden`, so the two
    // refusals of one edit read alike.
    const refused = new MountayaElementsForbiddenError("no lock is asked for");
    const foreign = Object.assign(new Error("no lock is asked for"), {
      name: "MountayaElementsForbiddenError",
    });

    expect(codeForThrown(refused)).toBe("forbidden");
    expect(codeForThrown(Object.assign(new Error("refused"), { status: 403 }))).toBe("forbidden");
    expect(foreign).not.toBeInstanceOf(MountayaElementsForbiddenError);
    expect(codeForThrown(foreign)).toBe("forbidden");
    expect(failureFromThrown(refused)).toEqual({
      code: "forbidden",
      detail: undefined,
      error: "no lock is asked for",
      ok: false,
    });
  });

  it("leaves every other throw to the status table", () => {
    expect(codeForThrown(new MountayaElementsError("misuse"))).toBeUndefined();
    expect(codeForThrown(new Error("MountayaElementsNotFoundError"))).toBeUndefined();
    expect(codeForThrown("MountayaElementsNotFoundError")).toBeUndefined();
    expect(codeForThrown({ name: 404 })).toBeUndefined();
    expect(codeForThrown(null)).toBeUndefined();
  });
});

describe("a throw the editor's REST layer raises", () => {
  it("a lost revision is `conflict`, ahead of whatever status the throw also carries", () => {
    const lost = new RevisionConflictError("updateSegment: 409");

    expect(codeForThrown(lost)).toBe("conflict");
    // The status table would read a 404 as `not-found`: the recognizer is asked first.
    expect(codeForThrown(Object.assign(lost, { status: 404 }))).toBe("conflict");
    expect(failureFromThrown(lost)).toMatchObject({
      code: "conflict",
      error: "updateSegment: 409",
      ok: false,
    });
  });

  it("a delete of a segment that is no edge of the chain is `conflict`, ahead of its status", () => {
    // The chain's shape forbids it: a state of the itinerary, read again as a conflict is.
    const refused = new SegmentDeleteNotEdgeError("deleteSegment: 409", "Only an end is removed.");

    expect(codeForThrown(refused)).toBe("conflict");
    // The status table is not asked: a status the throw also carries changes nothing.
    expect(codeForThrown(Object.assign(refused, { status: 400 }))).toBe("conflict");
    expect(failureFromThrown(refused)).toMatchObject({
      code: "conflict",
      detail: "Only an end is removed.",
    });
  });

  it("is told by its name, so another copy of either class is the same refusal", () => {
    expect(codeForThrown(Object.assign(new Error("lost"), { name: "RevisionConflictError" }))).toBe(
      "conflict",
    );
    expect(
      codeForThrown(Object.assign(new Error("refused"), { name: "SegmentDeleteNotEdgeError" })),
    ).toBe("conflict");
  });
});

describe("what the studio's own classification leaves to the status table", () => {
  it("reads a status with no recognizer of its own off the table", () => {
    expect(codeForThrown(Object.assign(new Error("gone"), { status: 404 }))).toBe("not-found");
    expect(codeForThrown(Object.assign(new Error("taken"), { status: 409 }))).toBe("conflict");
    expect(codeForThrown(Object.assign(new Error("no"), { status: 403 }))).toBe("forbidden");
  });

  it("reads a ceiling off the code the API names it by, and never off where the API answers it", () => {
    // A branching handler converts with no host's recognizer, so the ceiling has to be the
    // classifier's to read: the code the refusal carries, not the field it was answered at.
    const seatLimit = Object.assign(new Error("limit reached"), {
      errors: [
        {
          extensions: { code: "LIMIT_REACHED" },
          message: "The seat limit is reached.",
          path: ["request", "body", "invitations"],
        },
      ],
      status: 429,
    });
    const notHeld = Object.assign(new Error("payment required"), {
      errors: [
        {
          extensions: { code: "PAYMENT_REQUIRED" },
          message: "Map Studio is not part of this organization's agreement.",
          path: ["request", "body", "invitations"],
        },
      ],
      status: 402,
    });

    expect(codeForThrown(seatLimit)).toBe("limit-reached");
    expect(failureFromThrown(seatLimit).code).toBe("limit-reached");
    expect(codeForThrown(notHeld)).toBe("upgrade-required");
    expect(failureFromThrown(notHeld).code).toBe("upgrade-required");
  });

  it("answers `internal` for a throw nothing classifies, with the message it carried", () => {
    expect(codeForThrown(new Error("boom"))).toBeUndefined();
    expect(failureFromThrown(new Error("boom"))).toMatchObject({
      code: "internal",
      error: "boom",
      ok: false,
    });
  });

  it("asks its recognizers in the order they are listed, and each answers for its own throw alone", () => {
    const lost = new RevisionConflictError("lost");

    expect(STUDIO_HANDLER_RECOGNIZERS.map((recognize) => recognize(lost))).toEqual([
      "conflict",
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    expect(
      STUDIO_HANDLER_RECOGNIZERS.map((recognize) =>
        recognize(new MountayaElementsNotFoundError("gone")),
      ),
    ).toEqual([undefined, undefined, "not-found", undefined, undefined]);
    expect(
      STUDIO_HANDLER_RECOGNIZERS.map((recognize) =>
        recognize(new MountayaElementsForbiddenError("no lock")),
      ),
    ).toEqual([undefined, undefined, undefined, undefined, "forbidden"]);
  });
});
