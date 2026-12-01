import { expect, test } from "vite-plus/test";

import { createUiStore } from "../../chrome/stores/uiStore.js";
import {
  draftSessionIdentity,
  draftSurfaceNames,
  holdsDraftSession,
  showingDraft,
  showingDraftSession,
  showingDraftSurface,
} from "./draftSurface.js";
import type { ItineraryDraft } from "./import.js";

const emptyDraft = (): ItineraryDraft => ({ activityId: null, segments: [], waypoints: [] });

/** A store whose import and suggest sessions both hold a draft, with no surface showing. */
const twoKeptDrafts = () => {
  const ui = createUiStore();
  ui.getState().openImport("gpx");
  ui.getState().stageImportDraft(emptyDraft());
  ui.getState().openSuggest({ picking: null });
  ui.getState().stageSuggestDraft(emptyDraft());

  return ui;
};

test("no draft answers for the editor while no draft-staging surface shows", () => {
  const ui = twoKeptDrafts();

  for (const content of [null, "create", "zone"] as const) {
    ui.getState().setOpenContent(content);

    expect(showingDraftSurface(ui.getState())).toBeNull();
    expect(showingDraftSession(ui.getState())).toBeNull();
    expect(showingDraft(ui.getState())).toBeNull();
  }
});

test("the surface that shows decides which of two kept drafts answers", () => {
  const ui = twoKeptDrafts();

  ui.getState().setOpenContent("import");
  expect(showingDraftSurface(ui.getState())).toBe("import");
  expect(showingDraftSession(ui.getState())).toBe(ui.getState().importSession);
  expect(showingDraft(ui.getState())).toBe(ui.getState().importSession?.draft);

  ui.getState().setOpenContent("suggest");
  expect(showingDraftSurface(ui.getState())).toBe("suggest");
  expect(showingDraftSession(ui.getState())).toBe(ui.getState().suggestSession);
  expect(showingDraft(ui.getState())).toBe(ui.getState().suggestSession?.draft);
});

test("a showing surface whose session holds no draft answers with none, whatever the other session keeps", () => {
  const ui = createUiStore();
  ui.getState().openImport("gpx");
  ui.getState().stageImportDraft(emptyDraft());
  ui.getState().openSuggest();
  ui.getState().setOpenContent("suggest");

  expect(showingDraftSurface(ui.getState())).toBe("suggest");
  expect(showingDraftSession(ui.getState())).toBeNull();
  expect(showingDraft(ui.getState())).toBeNull();
});

test.each([["import"], ["suggest"]] as const)(
  "a slot that names the %s surface with no session behind it shows no draft-staging surface",
  (content) => {
    const ui = createUiStore();
    ui.getState().setOpenContent(content);

    expect(showingDraftSurface(ui.getState())).toBeNull();
    expect(showingDraftSession(ui.getState())).toBeNull();
  },
);

test("a slot holds the session it was read with through an edit of its draft, and no other", () => {
  const ui = createUiStore();
  expect(draftSessionIdentity(ui.getState(), "import")).toBeNull();
  // Nothing was sent for an empty slot, so an empty slot holds nothing either.
  expect(holdsDraftSession(ui.getState(), "import", null)).toBe(false);

  ui.getState().openImport("gpx");
  ui.getState().stageImportDraft(emptyDraft());
  const sent = draftSessionIdentity(ui.getState(), "import");

  // An edit replaces the draft object and keeps the working copy.
  ui.getState().setImportDraft({ ...emptyDraft(), activityId: "act-1" });
  ui.getState().setImportName("Renamed since");
  expect(holdsDraftSession(ui.getState(), "import", sent)).toBe(true);
  // The other slot is another session, whatever it holds.
  expect(holdsDraftSession(ui.getState(), "suggest", sent)).toBe(false);

  // A preview read again is another working copy of the same session.
  ui.getState().stageImportDraft(emptyDraft());
  expect(holdsDraftSession(ui.getState(), "import", sent)).toBe(false);
});

test.each([
  ["closed", (ui: ReturnType<typeof createUiStore>) => ui.getState().closeSuggest()],
  [
    "opened again",
    (ui: ReturnType<typeof createUiStore>) => {
      ui.getState().closeSuggest();
      ui.getState().openSuggest();
      ui.getState().stageSuggestDraft(emptyDraft());
    },
  ],
  [
    "cleared of its draft",
    (ui: ReturnType<typeof createUiStore>) => ui.getState().setSuggestDraft(null),
  ],
] as const)(
  "a slot whose session was %s no longer holds what it was read with",
  (_name, change) => {
    const ui = createUiStore();
    ui.getState().openSuggest();
    ui.getState().stageSuggestDraft(emptyDraft());
    const sent = draftSessionIdentity(ui.getState(), "suggest");
    expect(holdsDraftSession(ui.getState(), "suggest", sent)).toBe(true);

    change(ui);

    expect(holdsDraftSession(ui.getState(), "suggest", sent)).toBe(false);
  },
);

test("each draft-staging surface has one word, the one its open and every refusal names it by", () => {
  expect(draftSurfaceNames).toEqual({ import: "import", suggest: "suggest-itineraries" });
  expect(Object.isFrozen(draftSurfaceNames)).toBe(true);
});
