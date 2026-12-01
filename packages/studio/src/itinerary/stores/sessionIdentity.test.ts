import { expect, test } from "vite-plus/test";

import { createUiStore } from "../../chrome/stores/uiStore.js";
import type { ItineraryDraft } from "../rules/import.js";

/** An empty draft: the identity is the session's to keep, whatever the draft holds. */
const emptyDraft = (): ItineraryDraft => ({ activityId: null, segments: [], waypoints: [] });

test("each open of the import shell mints a session identity no earlier session carried", () => {
  const ui = createUiStore();

  ui.getState().openImport("gpx");
  const first = ui.getState().importSession?.sessionId;

  ui.getState().openImport("gpx");
  const second = ui.getState().importSession?.sessionId;

  expect(typeof first).toBe("number");
  expect(typeof second).toBe("number");
  expect(second).not.toBe(first);
});

test("each open of the suggest shell mints a session identity no earlier session carried", () => {
  const ui = createUiStore();

  ui.getState().openSuggest();
  const first = ui.getState().suggestSession?.sessionId;

  ui.getState().closeSuggest();
  ui.getState().openSuggest();
  const second = ui.getState().suggestSession?.sessionId;

  expect(typeof first).toBe("number");
  expect(typeof second).toBe("number");
  expect(second).not.toBe(first);
});

test("a setter of an open session keeps the identity it was opened with", () => {
  const ui = createUiStore();

  ui.getState().openImport("gpx");
  const importId = ui.getState().importSession?.sessionId;
  ui.getState().setImportName("Tour");
  ui.getState().setImportStatus({ kind: "previewing" });

  ui.getState().openSuggest();
  const suggestId = ui.getState().suggestSession?.sessionId;
  ui.getState().setSuggestDistance(5000);
  ui.getState().setSuggestionStatus({ kind: "generating" });

  expect(ui.getState().importSession?.sessionId).toBe(importId);
  expect(ui.getState().suggestSession?.sessionId).toBe(suggestId);
});

test("a session with no draft names no working copy", () => {
  const ui = createUiStore();

  ui.getState().openImport("gpx");
  ui.getState().openSuggest();

  expect(ui.getState().importSession?.draftId).toBeNull();
  expect(ui.getState().suggestSession?.draftId).toBeNull();
});

test("a staged import draft names a working copy that an edit keeps and a second staging replaces", () => {
  const ui = createUiStore();
  ui.getState().openImport("gpx");

  ui.getState().stageImportDraft(emptyDraft());
  const staged = ui.getState().importSession?.draftId;
  expect(typeof staged).toBe("number");

  // An edit replaces the draft object and is the same working copy.
  ui.getState().setImportDraft({ ...emptyDraft(), activityId: "activity-1" });
  ui.getState().setActiveDraft(emptyDraft());
  expect(ui.getState().importSession?.draftId).toBe(staged);

  // A preview read again stages another draft under the same positional ids.
  ui.getState().stageImportDraft(emptyDraft());
  const restaged = ui.getState().importSession?.draftId;
  expect(typeof restaged).toBe("number");
  expect(restaged).not.toBe(staged);

  ui.getState().setImportDraft(null);
  expect(ui.getState().importSession?.draftId).toBeNull();
});

test("a staged suggest draft names a working copy that an edit keeps and a second staging replaces", () => {
  const ui = createUiStore();
  ui.getState().openSuggest();

  ui.getState().stageSuggestDraft(emptyDraft());
  const staged = ui.getState().suggestSession?.draftId;
  expect(typeof staged).toBe("number");

  ui.getState().setSuggestDraft({ ...emptyDraft(), activityId: "activity-1" });
  ui.getState().setActiveDraft(emptyDraft());
  expect(ui.getState().suggestSession?.draftId).toBe(staged);

  ui.getState().stageSuggestDraft(emptyDraft());
  const restaged = ui.getState().suggestSession?.draftId;
  expect(typeof restaged).toBe("number");
  expect(restaged).not.toBe(staged);

  ui.getState().setSuggestDraft(null);
  expect(ui.getState().suggestSession?.draftId).toBeNull();
});

test("a draft written over none through the plain setter is a working copy of its own", () => {
  const ui = createUiStore();
  ui.getState().openImport("gpx");
  ui.getState().openSuggest();

  ui.getState().setImportDraft(emptyDraft());
  const first = ui.getState().importSession?.draftId;
  ui.getState().setImportDraft(null);
  ui.getState().setImportDraft(emptyDraft());
  const second = ui.getState().importSession?.draftId;

  ui.getState().setSuggestDraft(emptyDraft());
  const suggested = ui.getState().suggestSession?.draftId;

  expect(typeof first).toBe("number");
  expect(typeof second).toBe("number");
  expect(typeof suggested).toBe("number");
  expect(new Set([first, second, suggested]).size).toBe(3);
});

test("a working copy of the import shell and one of the suggest shell never share an identity", () => {
  const ui = createUiStore();

  ui.getState().openImport("gpx");
  ui.getState().stageImportDraft(emptyDraft());
  const imported = ui.getState().importSession?.draftId;
  ui.getState().closeImport();

  // The suggest shell opens where the import stood, and its first draft is another working copy.
  ui.getState().openSuggest();
  ui.getState().stageSuggestDraft(emptyDraft());

  expect(ui.getState().suggestSession?.draftId).not.toBe(imported);
});

test("staging a draft with no session open writes nothing", () => {
  const ui = createUiStore();

  ui.getState().stageImportDraft(emptyDraft());
  ui.getState().stageSuggestDraft(emptyDraft());

  expect(ui.getState().importSession).toBeNull();
  expect(ui.getState().suggestSession).toBeNull();
});
