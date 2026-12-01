import { expect, test } from "vite-plus/test";

import { studioToolContracts } from "../../bus/contracts/studioTools.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { fakeViewer, studioToolBus } from "../../testing/studio.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { createUiStore } from "../stores/uiStore.js";

const makeCtx = (): StudioToolContext => ({
  capabilities: new Set<StudioCapability>(["authenticated"]),
  map: null,
  saveFile: inertStudioSaveFile,
  ui: createUiStore(),
  viewer: fakeViewer(),
});

test("studio.question.ask acknowledges a valid question and teaches the answer channel", async () => {
  const bus = studioToolBus();

  const result = await bus.dispatch(makeCtx(), "studio.question.ask", {
    options: [
      { description: "Shorter, but steeper on the final climb.", label: "North side" },
      { label: "South side" },
    ],
    question: "Which side of the valley should the detour take?",
  });

  expect(result.ok).toBe(true);
  // The summary is what the model reads: it must say the choice arrives as the
  // NEXT MESSAGE, or the model will wait for a tool result that never comes.
  const summary = result.ok ? result.summary : "";
  expect(summary).toContain("2 options");
  expect(summary).toContain("next message");
});

test("studio.question.ask rejects option counts outside 2-4", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const one = await bus.dispatch(ctx, "studio.question.ask", {
    options: [{ label: "Yes" }],
    question: "Proceed?",
  });
  expect(one.ok).toBe(false);
  expect(one.ok ? "" : one.code).toBe("invalid-input");

  const five = await bus.dispatch(ctx, "studio.question.ask", {
    options: [{ label: "A" }, { label: "B" }, { label: "C" }, { label: "D" }, { label: "E" }],
    question: "Pick one",
  });
  expect(five.ok).toBe(false);
  expect(five.ok ? "" : five.code).toBe("invalid-input");
});

test("questionAskSchema bounds labels and descriptions so the card stays scannable", () => {
  expect(
    studioToolContracts["studio.question.ask"].input.safeParse({
      options: [{ label: "x".repeat(61) }, { label: "Hut" }],
      question: "Pick a start",
    }).success,
  ).toBe(false);

  expect(
    studioToolContracts["studio.question.ask"].input.safeParse({
      options: [{ description: "y".repeat(201), label: "Village" }, { label: "Hut" }],
      question: "Pick a start",
    }).success,
  ).toBe(false);
});
