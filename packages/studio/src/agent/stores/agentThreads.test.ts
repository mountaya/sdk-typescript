import { describe, expect, test } from "vite-plus/test";

import {
  createAgentThreadsStore,
  type MessageEntry,
  SEARCH_TAB_ID,
  selectAgentDriving,
  type TranscriptEntry,
} from "./agentThreads.js";

/**
 * turns maps a transcript's spoken messages to their role + content pairs,
 * dropping the render-key id and skipping tool-activity rows (which carry no
 * content), so a message-order assertion stays terse.
 */
const turns = (transcript: TranscriptEntry[] | undefined) =>
  (transcript ?? [])
    .filter((entry): entry is MessageEntry => entry.role !== "activity")
    .map((entry) => ({ content: entry.content, role: entry.role }));

describe("the agent threads store", () => {
  test("creates threads, tracks order, and activates the newest", () => {
    const store = createAgentThreadsStore();
    store.getState().createThread("a");
    store.getState().createThread("b");

    expect(store.getState().order).toEqual(["a", "b"]);
    expect(store.getState().activeId).toBe("b");
  });

  test("holds each thread's transcript independently", () => {
    const store = createAgentThreadsStore();
    store.getState().createThread("a");
    store.getState().createThread("b");

    store.getState().appendUserMessage("a", "hello from a");
    store.getState().appendAssistantDelta("a", "reply a");
    store.getState().appendUserMessage("b", "hello from b");

    expect(turns(store.getState().threads.a?.transcript)).toEqual([
      { content: "hello from a", role: "user" },
      { content: "reply a", role: "assistant" },
    ]);
    expect(turns(store.getState().threads.b?.transcript)).toEqual([
      { content: "hello from b", role: "user" },
    ]);
  });

  test("accumulates streamed deltas into the running assistant turn", () => {
    const store = createAgentThreadsStore();
    store.getState().createThread("a");

    store.getState().appendUserMessage("a", "go");
    store.getState().appendAssistantDelta("a", "Hel");
    store.getState().appendAssistantDelta("a", "lo");

    expect(turns(store.getState().threads.a?.transcript)).toEqual([
      { content: "go", role: "user" },
      { content: "Hello", role: "assistant" },
    ]);
  });

  test("starts a new assistant turn after a user turn rather than concatenating", () => {
    const store = createAgentThreadsStore();
    store.getState().createThread("a");

    store.getState().appendAssistantDelta("a", "first");
    store.getState().appendUserMessage("a", "again");
    store.getState().appendAssistantDelta("a", "second");

    expect(turns(store.getState().threads.a?.transcript)).toEqual([
      { content: "first", role: "assistant" },
      { content: "again", role: "user" },
      { content: "second", role: "assistant" },
    ]);
  });

  test("a settled reply keeps the run's own index, not its position in this transcript", () => {
    // The reload case: a browser that reconnects mid-run rebuilds no transcript (the
    // URL carries the thread and run ids, not the conversation), so the next reply is
    // the first turn this store holds while being the run's sixth answer. Filed by
    // position it would be message 0, and the rating would be a verdict on an answer
    // the reader never saw, in a table with no read path to notice.
    const store = createAgentThreadsStore();
    store.getState().createThread("a");

    store.getState().setAssistantMessage("a", "Here is the next leg.", 5);

    const reply = store.getState().threads.a?.transcript[0] as MessageEntry | undefined;
    expect(reply?.role).toBe("assistant");
    expect(reply?.messageIndex).toBe(5);
  });

  test("a settled reply the run numbered no index for carries none", () => {
    // A gateway that sends no index still has to produce a rateable reply. The entry
    // simply leaves the field absent and the view falls back to its own count, which
    // is right everywhere except the reload above.
    const store = createAgentThreadsStore();
    store.getState().createThread("a");

    store.getState().setAssistantMessage("a", "Here is the next leg.");

    const reply = store.getState().threads.a?.transcript[0] as MessageEntry | undefined;
    expect(reply?.content).toBe("Here is the next leg.");
    expect(reply?.messageIndex).toBeUndefined();
  });

  test("a settled reply stamps its index onto the turn its own deltas built", () => {
    // The index arrives on the settled `message` event, after the deltas have already
    // minted the turn. Stamping it onto a NEW entry instead would leave the streamed
    // reply on screen unrateable and duplicate the text.
    const store = createAgentThreadsStore();
    store.getState().createThread("a");

    store.getState().appendAssistantDelta("a", "Here is ");
    store.getState().appendAssistantDelta("a", "the next leg.");
    store.getState().setAssistantMessage("a", "Here is the next leg.", 5);

    const transcript = store.getState().threads.a?.transcript ?? [];
    expect(transcript).toHaveLength(1);
    expect((transcript[0] as MessageEntry).messageIndex).toBe(5);
  });

  test("appendChecksUnmet adds a warning row, not an error", () => {
    const store = createAgentThreadsStore();
    store.getState().createThread("t1");

    store.getState().appendChecksUnmet("t1", ["a draft segment is open for you to save"]);

    const transcript = store.getState().threads.t1?.transcript ?? [];
    expect(transcript).toHaveLength(1);
    // Warning, not error: the run answered and is still healthy, and red would
    // claim a failure that did not happen.
    expect(transcript[0]).toMatchObject({
      lines: ["a draft segment is open for you to save"],
      role: "warning",
    });
  });

  test("a question card appends, settles on the pick, and a typed reply sweeps the rest", () => {
    const store = createAgentThreadsStore();
    store.getState().createThread("t1");

    store.getState().appendQuestion("t1", {
      options: [
        { description: "Shorter, but steeper.", label: "North side" },
        { description: null, label: "South side" },
      ],
      question: "Which side of the valley?",
      toolCallId: "call-q1",
    });

    const open = store.getState().threads.t1?.transcript ?? [];
    expect(open[0]).toMatchObject({ role: "question", selected: null, settled: false });

    // The tap path: the pick is recorded, then the label goes out as the user's
    // message, which must NOT clear the recorded pick.
    store.getState().answerQuestion("t1", "call-q1", "North side");
    store.getState().appendUserMessage("t1", "North side");

    const answered = store.getState().threads.t1?.transcript ?? [];
    expect(answered[0]).toMatchObject({
      role: "question",
      selected: "North side",
      settled: true,
    });
    expect(answered[1]).toMatchObject({ content: "North side", role: "user" });
  });

  test("a typed reply settles an open question card with no pick", () => {
    const store = createAgentThreadsStore();
    store.getState().createThread("t1");

    store.getState().appendQuestion("t1", {
      options: [
        { description: null, label: "A" },
        { description: null, label: "B" },
      ],
      question: "Pick",
      toolCallId: "call-q1",
    });
    store.getState().appendUserMessage("t1", "neither, actually: go around the lake");

    const transcript = store.getState().threads.t1?.transcript ?? [];
    // The reply supersedes the buttons: the card goes inert with nothing marked
    // as chosen, and stays in the history as the record of what was asked.
    expect(transcript[0]).toMatchObject({ role: "question", selected: null, settled: true });
  });

  test("a suggestions card appends, settles on the pick, and the pick label rides out as the reply", () => {
    const store = createAgentThreadsStore();
    store.getState().createThread("t1");

    store.getState().appendSuggestions("t1", {
      candidates: [
        {
          ascentMeters: 480,
          color: "#e8590c",
          distanceMeters: 12300,
          durationSeconds: 11100,
          seed: 7,
        },
        {
          ascentMeters: 120,
          color: "#2f9e44",
          distanceMeters: 11800,
          durationSeconds: 9900,
          seed: 9,
        },
      ],
      entryId: "call-g1:card",
    });

    const open = store.getState().threads.t1?.transcript ?? [];
    expect(open[0]).toMatchObject({ chosenSeed: null, role: "suggestions", settled: false });

    // The tap path: the pick is recorded, then the label goes out as the user's
    // message, which must NOT clear the recorded pick.
    store.getState().chooseSuggestion("t1", "call-g1:card", 9);
    store.getState().appendUserMessage("t1", "I picked route 2 (11.8 km · ↗ 120 m · 2 h 45).");

    const chosen = store.getState().threads.t1?.transcript ?? [];
    expect(chosen[0]).toMatchObject({ chosenSeed: 9, role: "suggestions", settled: true });
    expect(chosen[1]).toMatchObject({ role: "user" });
  });

  test("a typed reply settles an open suggestions card with no pick", () => {
    const store = createAgentThreadsStore();
    store.getState().createThread("t1");

    store.getState().appendSuggestions("t1", {
      candidates: [
        {
          ascentMeters: 0,
          color: "#1971c2",
          distanceMeters: 10000,
          durationSeconds: 7200,
          seed: 3,
        },
      ],
      entryId: "call-g1:card",
    });
    store.getState().appendUserMessage("t1", "make them longer");

    const transcript = store.getState().threads.t1?.transcript ?? [];
    // The reply supersedes the rows (the run may be about to regenerate), so
    // the card goes inert with nothing marked as chosen.
    expect(transcript[0]).toMatchObject({ chosenSeed: null, role: "suggestions", settled: true });
  });

  test("appendError adds an assistant-side error turn to the transcript", () => {
    const store = createAgentThreadsStore();
    store.getState().createThread("a");

    store.getState().appendUserMessage("a", "do it");
    store.getState().appendError("a", "The assistant ran into a problem.");

    expect(turns(store.getState().threads.a?.transcript)).toEqual([
      { content: "do it", role: "user" },
      { content: "The assistant ran into a problem.", role: "error" },
    ]);
  });

  test("a streamed delta after an error starts a new assistant turn, not a grow of the pre-error reply", () => {
    const store = createAgentThreadsStore();
    store.getState().createThread("a");

    store.getState().appendAssistantDelta("a", "partial reply");
    store.getState().appendError("a", "Something failed.");
    store.getState().appendAssistantDelta("a", "retry reply");

    // The error turn breaks the accumulation chain: the retry's delta opens a
    // fresh assistant entry instead of concatenating onto the pre-error reply.
    expect(turns(store.getState().threads.a?.transcript)).toEqual([
      { content: "partial reply", role: "assistant" },
      { content: "Something failed.", role: "error" },
      { content: "retry reply", role: "assistant" },
    ]);
  });

  test("closing the active thread re-points the active thread to a neighbour", () => {
    const store = createAgentThreadsStore();
    store.getState().createThread("a");
    store.getState().createThread("b");
    store.getState().setActive("a");

    store.getState().closeThread("a");

    expect(store.getState().order).toEqual(["b"]);
    expect(store.getState().activeId).toBe("b");
    expect(store.getState().threads.a).toBeUndefined();
  });

  test("a late callback for a closed thread is a no-op, not a crash", () => {
    const store = createAgentThreadsStore();
    store.getState().createThread("a");
    store.getState().closeThread("a");

    store.getState().appendAssistantDelta("a", "stray token");
    store.getState().setSessionState("a", "running");

    expect(store.getState().threads.a).toBeUndefined();
  });

  test("setActiveTab activates the search pseudo-tab without creating a thread", () => {
    const store = createAgentThreadsStore();
    store.getState().createThread("a");

    store.getState().setActiveTab(SEARCH_TAB_ID);

    expect(store.getState().activeTabId).toBe(SEARCH_TAB_ID);
    expect(store.getState().activeId).toBe("a");
  });

  test("setActiveTab points the active tab and the active AI thread at the given id", () => {
    const store = createAgentThreadsStore();
    store.getState().createThread("a");
    store.getState().createThread("b");
    store.getState().setActiveTab(SEARCH_TAB_ID);

    store.getState().setActiveTab("a");

    expect(store.getState().activeTabId).toBe("a");
    expect(store.getState().activeId).toBe("a");
  });

  test("setActiveTab rejects an unknown AI thread id", () => {
    const store = createAgentThreadsStore();
    store.getState().createThread("a");
    store.getState().setActiveTab("a");

    store.getState().setActiveTab("does-not-exist");

    expect(store.getState().activeTabId).toBe("a");
  });

  test("addCopilotTab creates a thread and activates its tab", () => {
    const store = createAgentThreadsStore();
    store.getState().setActiveTab(SEARCH_TAB_ID);

    store.getState().addCopilotTab("ai-1");

    expect(store.getState().order).toEqual(["ai-1"]);
    expect(store.getState().activeId).toBe("ai-1");
    expect(store.getState().activeTabId).toBe("ai-1");
  });

  test("closeCopilotTab falls back to the search tab when the last AI tab closes", () => {
    const store = createAgentThreadsStore();
    store.getState().addCopilotTab("ai-1");

    store.getState().closeCopilotTab("ai-1");

    expect(store.getState().order).toEqual([]);
    expect(store.getState().activeId).toBeNull();
    expect(store.getState().activeTabId).toBe(SEARCH_TAB_ID);
  });

  test("closeCopilotTab refuses to close the search pseudo-tab", () => {
    const store = createAgentThreadsStore();
    store.getState().addCopilotTab("ai-1");
    store.getState().setActiveTab(SEARCH_TAB_ID);

    store.getState().closeCopilotTab(SEARCH_TAB_ID);

    expect(store.getState().activeTabId).toBe(SEARCH_TAB_ID);
    expect(store.getState().order).toEqual(["ai-1"]);
  });

  // Every object answers these names through its prototype, and a thread id is a string a URL
  // or a caller spells.
  test.each(["constructor", "toString", "__proto__", "hasOwnProperty", "valueOf"])(
    "holds no thread named %s until one is created",
    (id) => {
      const store = createAgentThreadsStore();

      store.getState().setActiveTab(id);
      store.getState().setActive(id);
      store.getState().setSessionState(id, "running");

      expect(store.getState().activeId).toBeNull();
      expect(store.getState().activeTabId).toBeNull();
      expect(Object.keys(store.getState().threads)).toEqual([]);

      store.getState().createThread(id, "run-1");

      expect(store.getState().order).toEqual([id]);
      expect(Object.keys(store.getState().threads)).toEqual([id]);
      expect(Object.entries(store.getState().threads)[0]?.[1]).toEqual({
        pendingConfirmation: null,
        runId: "run-1",
        state: "awaiting_input",
        transcript: [],
      });

      store.getState().setActiveTab(id);
      expect(store.getState().activeTabId).toBe(id);
    },
  );

  test.each(["constructor", "__proto__"])(
    "opens a copilot tab named %s as a thread of its own",
    (id) => {
      const store = createAgentThreadsStore();

      store.getState().addCopilotTab(id);

      expect(store.getState().order).toEqual([id]);
      expect(Object.keys(store.getState().threads)).toEqual([id]);
      expect(store.getState().activeTabId).toBe(id);
    },
  );
});

describe("selectAgentDriving", () => {
  test("is false when no thread is running", () => {
    const store = createAgentThreadsStore();
    store.getState().createThread("a");
    store.getState().createThread("b");

    expect(selectAgentDriving(store.getState())).toBe(false);
  });

  test("is true when any thread is running", () => {
    const store = createAgentThreadsStore();
    store.getState().createThread("a");
    store.getState().createThread("b");

    store.getState().setSessionState("b", "running");

    expect(selectAgentDriving(store.getState())).toBe(true);
  });

  test("is false again once the running thread yields", () => {
    const store = createAgentThreadsStore();
    store.getState().createThread("a");
    store.getState().setSessionState("a", "running");

    store.getState().setSessionState("a", "awaiting_input");

    expect(selectAgentDriving(store.getState())).toBe(false);
  });
});

describe("tool activity rows", () => {
  test("appendToolActivity adds a running activity turn keyed by the tool call id", () => {
    const store = createAgentThreadsStore();
    store.getState().createThread("a");

    store.getState().appendToolActivity("a", {
      input: '{\n  "terrain": "satellite"\n}',
      name: "studio.terrain.set",
      toolCallId: "call_1",
    });

    expect(store.getState().threads.a?.transcript).toEqual([
      {
        abandonedReason: null,
        error: null,
        id: "call_1",
        input: '{\n  "terrain": "satellite"\n}',
        label: null,
        name: "studio.terrain.set",
        recovery: null,
        role: "activity",
        status: "running",
      },
    ]);
  });

  test("appendToolActivity is a no-op when the tool call id already has a row", () => {
    const store = createAgentThreadsStore();
    store.getState().createThread("a");
    const activity = { input: null, name: "studio.terrain.set", toolCallId: "call_1" };
    store.getState().appendToolActivity("a", activity);

    store.getState().appendToolActivity("a", activity);

    expect(store.getState().threads.a?.transcript).toHaveLength(1);
  });

  test("settleToolActivity settles the matching row to ok with the summary as its label", () => {
    const store = createAgentThreadsStore();
    store.getState().createThread("a");
    store
      .getState()
      .appendToolActivity("a", { input: null, name: "studio.terrain.set", toolCallId: "call_1" });

    store
      .getState()
      .settleToolActivity("a", "call_1", { status: "ok", summary: "Switched to satellite" });

    expect(store.getState().threads.a?.transcript).toEqual([
      {
        abandonedReason: null,
        error: null,
        id: "call_1",
        input: null,
        label: "Switched to satellite",
        name: "studio.terrain.set",
        recovery: null,
        role: "activity",
        status: "ok",
      },
    ]);
  });

  test("settleToolActivity records an error outcome with its failure text", () => {
    const store = createAgentThreadsStore();
    store.getState().createThread("a");
    store
      .getState()
      .appendToolActivity("a", { input: null, name: "studio.terrain.set", toolCallId: "call_1" });

    store
      .getState()
      .settleToolActivity("a", "call_1", { error: "Invalid terrain", status: "error" });

    expect(store.getState().threads.a?.transcript.at(0)).toMatchObject({
      error: "Invalid terrain",
      label: null,
      status: "error",
    });
  });

  test("settleToolActivity for an unknown id appends an already-settled server-tool row", () => {
    const store = createAgentThreadsStore();
    store.getState().createThread("a");

    // A server tool emits no call event, so its result settles an id with no row.
    store
      .getState()
      .settleToolActivity("a", "call_server", { status: "ok", summary: "Computed a 12 km route" });

    expect(store.getState().threads.a?.transcript).toEqual([
      {
        abandonedReason: null,
        error: null,
        id: "call_server",
        input: null,
        label: "Computed a 12 km route",
        name: null,
        recovery: null,
        role: "activity",
        status: "ok",
      },
    ]);
  });

  test("settleToolActivity leaves an already-terminal row unchanged on a stray second settle", () => {
    const store = createAgentThreadsStore();
    store.getState().createThread("a");
    store
      .getState()
      .appendToolActivity("a", { input: null, name: "studio.terrain.set", toolCallId: "call_1" });
    store
      .getState()
      .settleToolActivity("a", "call_1", { status: "ok", summary: "Switched to satellite" });

    // A stray second settle (a double result/close race) must NOT re-settle the
    // already-terminal row: the ok status and its summary label stand.
    store.getState().settleToolActivity("a", "call_1", { error: "late", status: "abandoned" });

    expect(store.getState().threads.a?.transcript).toEqual([
      {
        abandonedReason: null,
        error: null,
        id: "call_1",
        input: null,
        label: "Switched to satellite",
        name: "studio.terrain.set",
        recovery: null,
        role: "activity",
        status: "ok",
      },
    ]);
  });

  test("a streamed assistant delta after an activity row starts a new assistant turn", () => {
    const store = createAgentThreadsStore();
    store.getState().createThread("a");

    store.getState().appendAssistantDelta("a", "Working on it");
    store
      .getState()
      .appendToolActivity("a", { input: null, name: "studio.terrain.set", toolCallId: "call_1" });
    store.getState().appendAssistantDelta("a", "Done");

    // The activity entry breaks the accumulation chain exactly as an error entry
    // does: the delta after it opens a fresh assistant turn rather than growing the
    // reply that preceded the action.
    const roles = (store.getState().threads.a?.transcript ?? []).map((entry) => entry.role);
    expect(roles).toEqual(["assistant", "activity", "assistant"]);
    expect(store.getState().threads.a?.transcript.at(-1)).toMatchObject({
      content: "Done",
      role: "assistant",
    });
  });
});

describe("the in-chat confirmation", () => {
  test("setPendingConfirmation carries the pending destructive tool on the thread", () => {
    const store = createAgentThreadsStore();
    store.getState().createThread("a");

    store.getState().setPendingConfirmation("a", {
      name: "studio.itinerary.delete",
      summary: "Delete the itinerary?",
    });

    expect(store.getState().threads.a?.pendingConfirmation).toEqual({
      name: "studio.itinerary.delete",
      summary: "Delete the itinerary?",
    });
  });

  test("a thread starts with no pending confirmation", () => {
    const store = createAgentThreadsStore();
    store.getState().createThread("a");

    expect(store.getState().threads.a?.pendingConfirmation).toBeNull();
  });

  test("clearPendingConfirmation drops the pending confirmation", () => {
    const store = createAgentThreadsStore();
    store.getState().createThread("a");
    store.getState().setPendingConfirmation("a", { name: "studio.zone.delete", summary: null });

    store.getState().clearPendingConfirmation("a");

    expect(store.getState().threads.a?.pendingConfirmation).toBeNull();
  });

  test("a fresh user message does NOT clear a pending confirmation", () => {
    const store = createAgentThreadsStore();
    store.getState().createThread("a");
    store.getState().setPendingConfirmation("a", {
      name: "studio.itinerary.segment.remove",
      summary: "Remove this segment?",
    });

    // Only a decision, a stop, or session teardown clears the card; a new message
    // typed while it is showing leaves the run still blocked on the approval.
    store.getState().appendUserMessage("a", "actually, wait");

    expect(store.getState().threads.a?.pendingConfirmation).toEqual({
      name: "studio.itinerary.segment.remove",
      summary: "Remove this segment?",
    });
  });

  test("setPendingConfirmation for a closed thread is a no-op, not a crash", () => {
    const store = createAgentThreadsStore();
    store.getState().createThread("a");
    store.getState().closeThread("a");

    store
      .getState()
      .setPendingConfirmation("a", { name: "studio.itinerary.delete", summary: null });

    expect(store.getState().threads.a).toBeUndefined();
  });
});
