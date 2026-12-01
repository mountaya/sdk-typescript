import { expect, test } from "vite-plus/test";

import { makeCtx } from "../../../test/importTestHelpers.js";
import type { StudioToolInputs } from "../../bus/contracts/studioTools.js";
import type { ToolErrorCode, ToolResult } from "../../bus/rules/types.js";
import { alertToolContracts } from "../../chrome/contracts/alert.js";
import { editInProgressError } from "../../edit/handlers/editLock.js";
import { type DraftSurface, holdDuringDraftCommit } from "../../itinerary/rules/draftSurface.js";
import { failureAlertFor } from "./failureAlert.js";
import { studioStrings } from "./studioCopy.js";

const failure = studioStrings.en.failure;

test("a success is not a failure, so there is nothing to raise", () => {
  expect(failureAlertFor({ ok: true, summary: "" }, "Action.", failure)).toBeNull();
});

test("both confirm dismissals raise nothing", () => {
  // Two spellings of one outcome: the user declined, or walked away from the prompt. Reporting
  // either back to the person who made the decision would be noise.
  expect(
    failureAlertFor({ code: "confirmation-denied", error: "", ok: false }, "A.", failure),
  ).toBeNull();
  expect(
    failureAlertFor({ code: "confirmation-timeout", error: "", ok: false }, "A.", failure),
  ).toBeNull();
});

test("the one-edit-at-a-time gate reads as a rule, at info, with no action prefix", () => {
  expect(
    failureAlertFor({ code: "edit-in-progress", error: "", ok: false }, "A.", failure),
  ).toEqual({
    level: "info",
    message: failure["edit-in-progress"],
  });
});

test("a refusal while a create holds the editor says the itinerary is being created", () => {
  // Nothing is for the reader to finish or cancel: the create's request is out, and the
  // itinerary opens once it lands.
  expect(failureAlertFor(editInProgressError("create"), "A.", failure)).toEqual({
    level: "info",
    message: failure.createInProgress,
  });
  expect(failure.createInProgress).not.toBe(failure["edit-in-progress"]);
});

/**
 * heldDraftCommitRefusal is the refusal a verb meets while a staged draft of `surface` is being
 * committed: its session is held, and the hold answers `conflict`.
 */
const heldDraftCommitRefusal = (surface: DraftSurface): ToolResult => {
  const ctx = makeCtx();
  ctx.ui.getState().reserveEditor({ kind: "create", session: surface });

  return holdDuringDraftCommit(ctx, surface, "discard draft") ?? { ok: true, summary: "" };
};

test.each([["import"], ["suggest"]] as const)(
  "a verb refused while a staged %s draft is saved says the itinerary is being created",
  (surface) => {
    // The hold answers `conflict`, and nothing changed under the reader: the itinerary the draft
    // makes is being created, and opens once it lands.
    expect(failureAlertFor(heldDraftCommitRefusal(surface), "A.", failure)).toEqual({
      level: "info",
      message: failure.createInProgress,
    });
  },
);

test("the server's own sentence wins over the category for the same code", () => {
  const detail = "The split point is too close to the start of the segment.";
  const withDetail = failureAlertFor(
    { code: "conflict", detail, error: "", ok: false },
    "A.",
    failure,
  );
  const without = failureAlertFor({ code: "conflict", error: "", ok: false }, "A.", failure);

  expect(withDetail?.message).toBe(`A. ${detail}`);
  expect(without?.message).toBe(`A. ${failure.conflict}`);
  expect(failure.conflict).not.toBe(detail);
});

test("an empty detail is treated as absent rather than as a sentence", () => {
  // A trailing blank would read as a truncated sentence, which is worse than the category.
  expect(
    failureAlertFor({ code: "conflict", detail: "", error: "", ok: false }, "A.", failure)?.message,
  ).toBe(`A. ${failure.conflict}`);
});

test("a blank detail is treated as absent rather than as a sentence", () => {
  expect(
    failureAlertFor({ code: "conflict", detail: "  \n", error: "", ok: false }, "A.", failure)
      ?.message,
  ).toBe(`A. ${failure.conflict}`);
});

test("a code the copy does not hold reads the generic sentence", () => {
  // A host's own tool, a JavaScript caller or a wire code the bus learns first can answer a
  // code outside the studio's vocabulary; the cast states that case, which the type refuses.
  const outside: ToolResult = { code: "host-refused" as ToolErrorCode, error: "", ok: false };

  expect(failureAlertFor(outside, "A.", failure)?.message).toBe(`A. ${failure.generic}`);
});

test("an unclassified failure falls back to the generic sentence", () => {
  expect(failureAlertFor({ error: "", ok: false }, "A.", failure)?.message).toBe(
    `A. ${failure.generic}`,
  );
});

test("the composed line is clamped to what the alert tool's own schema accepts", () => {
  // The server's sentence carries no client-side length bound, so an unclamped line would fail
  // mapAlertSchema and the user would be shown nothing at all: the failure this rule exists to
  // end. 280 characters, truncated rather than silent.
  const alert = failureAlertFor({ detail: "x".repeat(500), error: "", ok: false }, "A.", failure);

  expect(alert?.message).toHaveLength(280);
  expect(alert?.message.startsWith("A. xxx")).toBe(true);
});

test("every alert it raises is an input studio.alert.show accepts", () => {
  // Tied twice. The annotation fails to type-check if the answer drifts from the tool's input,
  // and the parse fails if the contract tightens past what the rule produces.
  const input = alertToolContracts["studio.alert.show"].input;
  const raised: (StudioToolInputs["studio.alert.show"] | null)[] = [
    failureAlertFor({ code: "edit-in-progress", error: "", ok: false }, "A.", failure),
    failureAlertFor({ code: "conflict", error: "", ok: false }, "A.", failure),
    failureAlertFor({ detail: "x".repeat(500), error: "", ok: false }, "A.", failure),
  ];

  for (const alert of raised) {
    expect(input.safeParse(alert).success, JSON.stringify(alert)).toBe(true);
  }
});

test.each([
  ["write still running", failure.writeRunning],
  ["write made", failure.writeMade],
] as const)(
  "a write answering its key (%s) reads as saving, at info, over the server's sentence",
  (tag, message) => {
    // The server's sentence would ask for the request again, which the studio sends under a new
    // key, making the write twice.
    expect(
      failureAlertFor(
        { code: "conflict", detail: "Send it again in a moment.", error: `${tag}: x`, ok: false },
        "The zone could not be saved.",
        failure,
      ),
    ).toEqual({ level: "info", message });
  },
);
