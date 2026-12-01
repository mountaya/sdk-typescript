import { expect, test } from "vite-plus/test";

import { failureAlertFor } from "../../strings/rules/failureAlert.js";
import { studioStrings } from "../../strings/rules/studioCopy.js";
import { alertToolContracts } from "../contracts/alert.js";
import { mapAlertSchema } from "../stores/chrome.js";
import { MAP_ALERT_MESSAGE_MAX } from "./mapAlert.js";

/**
 * One bound for the alert strip, read by every place that states it: the store's alert, the
 * tool that raises one, and the line a refused dispatch composes. Copies of a number agree until
 * one of them moves, and the one that moves is the one a reader meets as an alert that never
 * shows.
 */

const showInput = alertToolContracts["studio.alert.show"].input;

test("the bound is the 280 characters the published docblocks state", () => {
  // `mapAlertSchema` and `failureAlertFor` state the number itself, because no entry publishes
  // the constant and a consumer's editor never resolves a link to it. Moving the bound moves
  // those two sentences with it.
  expect(MAP_ALERT_MESSAGE_MAX).toBe(280);
});

test("the store's alert and the tool's input take a message of exactly the bound", () => {
  const longest = "a".repeat(MAP_ALERT_MESSAGE_MAX);
  const over = "a".repeat(MAP_ALERT_MESSAGE_MAX + 1);

  expect(mapAlertSchema.safeParse({ level: "error", message: longest }).success).toBe(true);
  expect(mapAlertSchema.safeParse({ level: "error", message: over }).success).toBe(false);
  expect(showInput.safeParse({ level: "error", message: longest }).success).toBe(true);
  expect(showInput.safeParse({ level: "error", message: over }).success).toBe(false);
});

test("a refusal with a long server sentence still composes an alert the tool accepts", () => {
  // The composed line ends with the server's sentence, which has no bound of its own.
  const alert = failureAlertFor(
    { code: "invalid-input", detail: "b".repeat(1_000), error: "refused", ok: false },
    "This segment could not be saved.",
    studioStrings.en.failure,
  );

  expect(alert?.message).toHaveLength(MAP_ALERT_MESSAGE_MAX);
  expect(showInput.safeParse(alert).success).toBe(true);
});
