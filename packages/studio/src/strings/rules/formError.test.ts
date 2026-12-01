import { describe, expect, it } from "vite-plus/test";

import { makeCtx } from "../../../test/importTestHelpers.js";
import type { ToolErrorCode, ToolResult } from "../../bus/rules/types.js";
import { editInProgressError } from "../../edit/handlers/editLock.js";
import { type DraftSurface, holdDuringDraftCommit } from "../../itinerary/rules/draftSurface.js";
import { frStudioStrings } from "../fr/rules/fr.js";
import { type FormErrorCopy, mapRestError, mapToolError, versionMoved } from "./formError.js";
import { studioStrings } from "./studioCopy.js";

/** Each translation, keyed by its language. */
const translated = { en: studioStrings.en, fr: frStudioStrings } as const;

/**
 * heldDraftCommitRefusal is the refusal a verb meets while a staged draft of `surface` is being
 * committed: its session is held, and the hold answers `conflict`.
 */
const heldDraftCommitRefusal = (surface: DraftSurface): ToolResult => {
  const ctx = makeCtx();
  ctx.ui.getState().reserveEditor({ kind: "create", session: surface });

  return holdDuringDraftCommit(ctx, surface, "discard draft") ?? { ok: true, summary: "" };
};

/**
 * envelope builds a thrown REST failure the way the wire delivers it: a status and a list of
 * entries, on an ordinary Error.
 *
 * Deliberately NOT the client's own error classes. This package only PEERS the data family and
 * may not name it, and building the shape by hand is the stronger test anyway, because it is
 * what proves the mapper reads STRUCTURALLY. A suite constructing the real class would pass just
 * as well against an `instanceof`, which is the spelling that breaks the moment a consumer
 * resolves two copies of the client.
 */
const envelope = (status: number, entries: readonly object[]): Error =>
  Object.assign(new Error(`request failed: ${status}`), { errors: entries, status });

/**
 * makeCopy builds a `formError` section from the real published English one, with the
 * entries a case cares about overridden.
 *
 * Seeded from the shipped copy rather than from a literal so the tests exercise the shape
 * consumers actually get: a stub built to match would keep passing after the published
 * section changed under it, which is the failure a copy test exists to catch.
 */
const makeCopy = (overrides: Partial<FormErrorCopy> = {}): FormErrorCopy => ({
  ...studioStrings.en.formError,
  ...overrides,
});

describe("mapToolError", () => {
  it("returns an empty string for a successful result", () => {
    const result: ToolResult = { ok: true, summary: "done" };

    expect(mapToolError(result, { copy: makeCopy(), resource: "zone" })).toBe("");
  });

  it("says the itinerary is being created for a refusal while a create holds the editor", () => {
    // The refusal the editor lock answers while a create's reservation holds the editor.
    const result = editInProgressError("create");
    const copy = makeCopy();

    expect(mapToolError(result, { copy, resource: "itinerary" })).toBe(copy.createInProgress);
    expect(copy.createInProgress).not.toBe(copy["edit-in-progress"]);
  });

  it.each([["import"], ["suggest"]] as const)(
    "says the itinerary is being created for a verb refused while a staged %s draft is saved",
    (surface) => {
      // A back, a discard or another draft met while a staged draft's create is out is refused with
      // `conflict`, and nothing changed under the reader: the itinerary is being made.
      const result = heldDraftCommitRefusal(surface);
      const copy = makeCopy();

      expect(result.ok ? null : result.code).toBe("conflict");
      expect(mapToolError(result, { copy, resource: "itinerary" })).toBe(copy.createInProgress);
    },
  );

  it("prefers the resource-specific message for a conflict", () => {
    const result: ToolResult = { code: "conflict", error: "raw conflict", ok: false };
    const copy = makeCopy({
      conflict: "Something changed.",
      zone: { conflict: "This zone changed since you opened it." },
    });

    expect(mapToolError(result, { copy, resource: "zone" })).toBe(
      "This zone changed since you opened it.",
    );
  });

  it("gives each resource its own conflict wording", () => {
    const result: ToolResult = { code: "conflict", error: "raw conflict", ok: false };
    const copy = makeCopy({
      collection: { conflict: "This collection changed." },
      itinerary: { conflict: "This itinerary changed." },
    });

    expect(mapToolError(result, { copy, resource: "itinerary" })).toBe("This itinerary changed.");
    expect(mapToolError(result, { copy, resource: "collection" })).toBe("This collection changed.");
  });

  it("reads the shared conflict line for a refusal about no resource's name", () => {
    // A share link is neither resource's name, so a conflict over one names no taken name.
    const result: ToolResult = { code: "conflict", error: "raw conflict", ok: false };
    const copy = makeCopy({
      conflict: "Something changed.",
      itinerary: { conflict: "This itinerary changed." },
    });

    expect(mapToolError(result, { copy })).toBe("Something changed.");
  });

  it("uses the generic per-code message for a code that is not a conflict", () => {
    const result: ToolResult = { code: "not-found", error: "raw", ok: false };
    const copy = makeCopy({ "not-found": "That item no longer exists." });

    expect(mapToolError(result, { copy, resource: "itinerary" })).toBe(
      "That item no longer exists.",
    );
  });

  it("falls back to the server's own sentence for a code the copy does not name", () => {
    // The bus can learn a code before the copy does. That must read as the SERVER's sentence,
    // which is already in the reader's language: never as a raw key, and never as the result's
    // own `error`, which is written for a model and a log.
    const result: ToolResult = {
      code: "a_code_the_copy_has_not_named" as ToolErrorCode,
      detail: "Ce nom est déjà pris.",
      error: "the backend exploded",
      ok: false,
    };

    expect(mapToolError(result, { copy: makeCopy(), resource: "itinerary" })).toBe(
      "Ce nom est déjà pris.",
    );
  });

  it("never renders the result's own narration", () => {
    // The whole point of the chain: `error` is machine narration in the one language
    // `@mountaya/studio` has, and a form that showed it would be showing a French reader an
    // English sentence written for a model.
    const result: ToolResult = { error: "the backend exploded", ok: false };
    const copy = makeCopy({ generic: "Something went wrong." });

    expect(mapToolError(result, { copy, resource: "itinerary" })).toBe("Something went wrong.");
  });

  it("uses the server's sentence for an unclassified failure with no code", () => {
    const result: ToolResult = { detail: "No code here.", error: "narration", ok: false };

    expect(mapToolError(result, { copy: makeCopy(), resource: "collection" })).toBe(
      "No code here.",
    );
  });

  it("uses the generic last-resort line when the server sent no sentence either", () => {
    const result: ToolResult = { detail: "", error: "narration", ok: false };
    const copy = makeCopy({ generic: "Something went wrong." });

    expect(mapToolError(result, { copy, resource: "zone" })).toBe("Something went wrong.");
  });
});

describe("a REST refusal that states no sentence", () => {
  const copy = makeCopy();
  const options = { copy, resource: "itinerary" } as const;

  it.each([
    [403, "forbidden"],
    [404, "not-found"],
    [429, "rate-limited"],
  ] as const)(
    "a %i reads as the copy's line for %s, as the same refusal through a tool does",
    (status, code) => {
      const viaRest = mapRestError(envelope(status, [{}]), options);
      const viaTool = mapToolError({ code, error: "refused", ok: false }, options);

      expect(viaRest).toEqual({ fieldError: null, formError: copy[code] });
      expect(viaRest.formError).toBe(viaTool);
      // The category says more than the last-resort line does.
      expect(viaRest.formError).not.toBe(copy.generic);
    },
  );

  it("an envelope with no entry at all reads the same line", () => {
    expect(mapRestError(envelope(403, []), options)).toEqual({
      fieldError: null,
      formError: copy.forbidden,
    });
  });

  it("the server's own sentence still wins over the line for its status", () => {
    expect(
      mapRestError(envelope(403, [{ message: "This folder is read-only." }]), options),
    ).toEqual({ fieldError: null, formError: "This folder is read-only." });
  });

  it("a status the bus names no code for reads the last-resort line", () => {
    expect(mapRestError(envelope(418, [{}]), options)).toEqual({
      fieldError: null,
      formError: copy.generic,
    });
  });
});

describe("mapRestError", () => {
  it("maps a 409 envelope to the resource conflict copy on the field", () => {
    const copy = makeCopy({
      organization: { conflict: "This organization changed. Reload and try again." },
    });
    const result = mapRestError(envelope(409, []), {
      copy,
      resource: "organization",
    });

    expect(result).toEqual({
      fieldError: "This organization changed. Reload and try again.",
      formError: null,
    });
  });

  it("maps a 409 envelope to the shared conflict line where the options name no resource", () => {
    const copy = makeCopy({
      conflict: "Something changed.",
      itinerary: { conflict: "This itinerary changed." },
    });

    expect(mapRestError(envelope(409, []), { copy })).toEqual({
      fieldError: "Something changed.",
      formError: null,
    });
  });

  it("maps an entry coded CONFLICT to the resource conflict copy on the field", () => {
    const copy = makeCopy({ collection: { conflict: "This collection changed." } });
    const error = envelope(400, [{ extensions: { code: "CONFLICT" }, message: "duplicate" }]);

    expect(mapRestError(error, { copy, resource: "collection" })).toEqual({
      fieldError: "This collection changed.",
      formError: null,
    });
  });

  it("surfaces a non-conflict envelope's first message verbatim in the alert", () => {
    const error = envelope(400, [{ message: "Name is taken." }]);

    expect(mapRestError(error, { copy: makeCopy(), resource: "organization" })).toEqual({
      fieldError: null,
      formError: "Name is taken.",
    });
  });

  it("falls back to the generic alert line for a non-envelope failure", () => {
    const copy = makeCopy({ generic: "Something went wrong." });

    expect(mapRestError(new Error("network down"), { copy, resource: "organization" })).toEqual({
      fieldError: null,
      formError: "Something went wrong.",
    });
  });

  it("falls back to the line for its status when an envelope carries no entries, and to the generic one when the status names none", () => {
    const copy = makeCopy({
      generic: "Something went wrong.",
      "invalid-input": "Check the fields.",
    });

    expect(mapRestError(envelope(400, []), { copy, resource: "organization" })).toEqual({
      fieldError: null,
      formError: "Check the fields.",
    });
    expect(mapRestError(envelope(502, []), { copy, resource: "organization" })).toEqual({
      fieldError: null,
      formError: "Something went wrong.",
    });
  });
});

/**
 * The copy as it ships, rather than a stand-in, because the sentence IS the behaviour here.
 *
 * The 409 an itinerary, a collection or a zone form meets is a taken name: creating or renaming
 * one under a name another one carries (postItinerary, patchItinerary, postCollection,
 * patchCollection, postZone, patchZone). Asking that reader to reload fixes nothing, so each
 * resource's conflict names the name, in every language the studio ships.
 */
describe("the shipped conflict copy", () => {
  it.each([
    ["en", "itinerary", "Another itinerary already has this name. Choose a different one."],
    ["en", "collection", "Another collection already has this name. Choose a different one."],
    ["en", "zone", "Another zone already has this name. Choose a different one."],
    ["fr", "itinerary", "Un autre itinéraire porte déjà ce nom. Choisissez-en un autre."],
    ["fr", "collection", "Une autre collection porte déjà ce nom. Choisissez-en un autre."],
    ["fr", "zone", "Une autre zone porte déjà ce nom. Choisissez-en un autre."],
  ] as const)("reads a %s %s conflict as a taken name", (language, resource, sentence) => {
    const copy = translated[language].formError;
    const result: ToolResult = { code: "conflict", error: "raw conflict", ok: false };
    const thrown = envelope(409, [{ extensions: { code: "CONFLICT" }, message: "Name taken." }]);

    expect(mapToolError(result, { copy, resource })).toBe(sentence);
    expect(mapRestError(thrown, { copy, resource })).toEqual({
      fieldError: sentence,
      formError: null,
    });
  });

  it.each([
    ["en", "This changed since you opened it. Reload and try again."],
    ["fr", "Ceci a changé depuis son ouverture. Rechargez et réessayez."],
  ] as const)(
    "keeps the reload sentence for a conflict no name causes (%s)",
    (language, reload) => {
      // A concurrent change is the other kind of 409 (a segment write, a merge, a publication),
      // and no resource form meets one: the failure alert reports it. That sentence, and the
      // generic form one, still ask for a reload, which is what fixes a stale read. A
      // collaborator's lock answers `collab-locked`, which has its own sentence.
      const { failure, formError } = translated[language];

      expect(failure.conflict).toBe(reload);
      expect(formError.conflict).toBe(reload);
    },
  );
});

describe("one refusal read through a tool and through a REST dialog", () => {
  const SENTENCE = "The zone's end must be after its start.";

  it("reads as the server's sentence in both, where the copy also names the code", () => {
    // The same 400, met once as a tool's failure and once as a thrown REST error. A reader of
    // the panel and a reader of the dialog are told the same thing.
    const copy = studioStrings.en.formError;
    const viaTool = mapToolError(
      { code: "invalid-input", detail: SENTENCE, error: "raw narration", ok: false },
      { copy, resource: "zone" },
    );
    const viaRest = mapRestError(envelope(400, [{ message: SENTENCE }]), {
      copy,
      resource: "zone",
    });

    expect(copy["invalid-input"]).not.toBe(SENTENCE);
    expect(viaTool).toBe(SENTENCE);
    expect(viaRest).toEqual({ fieldError: null, formError: SENTENCE });
  });

  it("keeps the resource's conflict copy whatever the server said of the conflict", () => {
    const copy = studioStrings.en.formError;

    expect(
      mapToolError(
        { code: "conflict", detail: "name already exists", error: "raw", ok: false },
        { copy, resource: "collection" },
      ),
    ).toBe(copy.collection.conflict);
  });

  it("falls to the per-code copy for a refusal with no sentence, or with a blank one", () => {
    const copy = studioStrings.en.formError;

    for (const detail of [undefined, "", "   "]) {
      expect(
        mapToolError(
          {
            code: "forbidden",
            error: "raw",
            ok: false,
            ...(detail === undefined ? {} : { detail }),
          },
          { copy, resource: "itinerary" },
        ),
      ).toBe(copy.forbidden);
    }
  });

  it.each([
    ["an empty", ""],
    ["a blank", "   "],
    ["a line-break", "\n\t"],
  ])(
    "reads %s sentence of the envelope as none, and answers the line for its status",
    (_, message) => {
      // The tool mapper reads such a detail as absent. A dialog handed the same blank sentence
      // shows an alert with nothing in it: a form that refused and would not say why.
      const copy = studioStrings.en.formError;

      expect(mapRestError(envelope(400, [{ message }]), { copy, resource: "zone" })).toEqual({
        fieldError: null,
        formError: copy["invalid-input"],
      });
      expect(mapRestError(envelope(502, [{ message }]), { copy, resource: "zone" })).toEqual({
        fieldError: null,
        formError: copy.generic,
      });
    },
  );

  it("answers the server's sentence without the space around it, in both", () => {
    const copy = studioStrings.en.formError;
    const padded = `  ${SENTENCE}\n`;

    expect(
      mapToolError(
        { code: "invalid-input", detail: padded, error: "raw narration", ok: false },
        { copy, resource: "zone" },
      ),
    ).toBe(SENTENCE);
    expect(mapRestError(envelope(400, [{ message: padded }]), { copy, resource: "zone" })).toEqual({
      fieldError: null,
      formError: SENTENCE,
    });
  });
});

describe("an envelope whose entries are not all entries", () => {
  it("skips an entry that is no object, and answers the generic line when none is left", () => {
    const options = { copy: studioStrings.en.formError, resource: "itinerary" } as const;

    for (const entries of [[null], [undefined, 42, "refused"]]) {
      expect(mapRestError({ errors: entries, status: 502 }, options)).toEqual({
        fieldError: null,
        formError: options.copy.generic,
      });
    }
  });

  it("reads the first entry that is one, past the ones that are not", () => {
    const options = { copy: studioStrings.en.formError, resource: "itinerary" } as const;

    expect(
      mapRestError({ errors: [null, { message: "The name is too long." }], status: 400 }, options),
    ).toEqual({ fieldError: null, formError: "The name is too long." });
    expect(
      mapRestError({ errors: [null, { extensions: { code: "CONFLICT" } }], status: 400 }, options),
    ).toEqual({ fieldError: options.copy.itinerary.conflict, formError: null });
  });

  it("reads an entry whose extensions are no object as one that names no code", () => {
    const options = { copy: studioStrings.en.formError, resource: "itinerary" } as const;

    expect(
      mapRestError({ errors: [{ extensions: null, message: "Refused." }], status: 400 }, options),
    ).toEqual({ fieldError: null, formError: "Refused." });
  });
});

describe("a refusal answering the write's Idempotency-Key", () => {
  /** A refusal the bus answered for a 409 coded `code`, tagged as it tags one. */
  const keyed = (tag: "write made" | "write still running"): ToolResult => ({
    code: "conflict",
    detail: "The key answered.",
    error: `${tag}: postZone: 409`,
    ok: false,
  });

  it.each(["collection", "itinerary", "zone"] as const)(
    "never reads as a taken %s name, and asks for nothing again",
    (resource) => {
      const copy = makeCopy();

      expect(mapToolError(keyed("write still running"), { copy, resource })).toBe(
        copy.writeRunning,
      );
      expect(mapToolError(keyed("write made"), { copy, resource })).toBe(copy.writeMade);
      // A plain conflict keeps the resource's own sentence.
      expect(
        mapToolError({ code: "conflict", error: "postZone: 409", ok: false }, { copy, resource }),
      ).toBe(copy[resource].conflict);
    },
  );

  it("is read off the conflict alone: the tag on another code is no keyed refusal", () => {
    const copy = makeCopy();
    const result: ToolResult = { code: "timeout", error: "write still running: x", ok: false };

    expect(mapToolError(result, { copy, resource: "zone" })).toBe(copy.timeout);
  });

  it.each(["collection", "itinerary", "organization", "zone"] as const)(
    "reads through a REST dialog in the alert, never as a taken %s name",
    (resource) => {
      const copy = makeCopy();
      const running = envelope(409, [
        { extensions: { code: "IDEMPOTENCY_KEY_IN_USE" }, message: "Still running." },
      ]);
      const made = envelope(409, [
        { extensions: { code: "IDEMPOTENCY_ANSWER_UNAVAILABLE" }, message: "Answer lost." },
      ]);

      expect(mapRestError(running, { copy, resource })).toEqual({
        fieldError: null,
        formError: copy.writeRunning,
      });
      expect(mapRestError(made, { copy, resource })).toEqual({
        fieldError: null,
        formError: copy.writeMade,
      });
      // A plain 409 keeps the resource's own sentence on the field.
      expect(
        mapRestError(envelope(409, [{ extensions: { code: "CONFLICT" }, message: "Taken." }]), {
          copy,
          resource,
        }),
      ).toEqual({ fieldError: copy[resource].conflict, formError: null });
    },
  );

  it("answers the same sentence through a tool and through a REST dialog", () => {
    const copy = makeCopy();
    const running = envelope(409, [{ extensions: { code: "IDEMPOTENCY_KEY_IN_USE" } }]);
    const made = envelope(409, [{ extensions: { code: "IDEMPOTENCY_ANSWER_UNAVAILABLE" } }]);

    expect(mapRestError(running, { copy }).formError).toBe(
      mapToolError(keyed("write still running"), { copy }),
    );
    expect(mapRestError(made, { copy }).formError).toBe(
      mapToolError(keyed("write made"), { copy }),
    );
  });

  it("is read off a 409 alone: the same code under another status is no keyed refusal", () => {
    const copy = makeCopy();
    const elsewhere = envelope(400, [
      { extensions: { code: "IDEMPOTENCY_KEY_IN_USE" }, message: "Refused." },
    ]);

    expect(mapRestError(elsewhere, { copy, resource: "zone" })).toEqual({
      fieldError: null,
      formError: "Refused.",
    });
  });

  it.each(Object.entries(translated))("reads in %s through a REST dialog", (_language, words) => {
    const copy = words.formError;
    const made = envelope(409, [{ extensions: { code: "IDEMPOTENCY_ANSWER_UNAVAILABLE" } }]);

    expect(mapRestError(made, { copy, resource: "itinerary" }).formError).toBe(copy.writeMade);
  });

  it.each(Object.entries(translated))("words both in %s", (_language, words) => {
    expect(words.formError.writeRunning.length).toBeGreaterThan(0);
    expect(words.formError.writeMade.length).toBeGreaterThan(0);
    expect(words.formError.writeRunning).not.toBe(words.formError.writeMade);
    expect(words.failure.writeRunning.length).toBeGreaterThan(0);
    expect(words.failure.writeMade.length).toBeGreaterThan(0);
  });
});

describe("a refusal of a write made over a version that moved", () => {
  /** A refusal the bus answered for a 412, tagged as it tags one. */
  const moved: ToolResult = {
    code: "conflict",
    detail: "The collection changed since it was read.",
    error: "version moved: patchCollection: 412",
    ok: false,
  };

  it.each(["collection", "itinerary", "zone"] as const)(
    "reads as a change since the reader opened the %s, never as a taken name",
    (resource) => {
      const copy = makeCopy();

      expect(versionMoved(moved)).toBe(true);
      expect(mapToolError(moved, { copy, resource })).toBe(copy.conflict);
      expect(mapToolError(moved, { copy, resource })).not.toBe(copy[resource].conflict);
    },
  );

  it("reads the same where the form governs no resource", () => {
    const copy = makeCopy();

    expect(mapToolError(moved, { copy })).toBe(copy.conflict);
  });

  it("is read off the conflict alone, and a plain conflict keeps its resource's sentence", () => {
    const copy = makeCopy();
    const elsewhere: ToolResult = { code: "timeout", error: "version moved: x", ok: false };
    const taken: ToolResult = { code: "conflict", error: "patchCollection: 409", ok: false };

    expect(versionMoved(elsewhere)).toBe(false);
    expect(mapToolError(elsewhere, { copy, resource: "collection" })).toBe(copy.timeout);
    expect(versionMoved(taken)).toBe(false);
    expect(mapToolError(taken, { copy, resource: "collection" })).toBe(copy.collection.conflict);
    expect(versionMoved({ ok: true, summary: "Saved." })).toBe(false);
  });
});
