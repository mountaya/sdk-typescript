import { describe, expect, test, vi } from "vite-plus/test";

import {
  type ActivityEntry,
  accumulateAssistant,
  answerQuestionEntry,
  appendActivityEntry,
  appendErrorEntry,
  appendQuestionEntry,
  appendSuggestionsEntry,
  appendUserEntry,
  appendWarningEntry,
  chooseSuggestionEntry,
  mintEntryId,
  replaceAssistant,
  type SuggestionCardCandidate,
  settleActivityEntry,
  settleOpenQuestionEntries,
  settleOpenSuggestionEntries,
  type TranscriptEntry,
} from "./conversation.js";

/**
 * ActionLike mirrors a chat transcript's content-less tool-action row: it carries
 * an id and a role but no `content`, so a union that includes it proves the
 * streaming helpers accept a transcript whose arms do not all carry text.
 */
interface ActionLike {
  id: string;
  role: "action";
  status: string;
}

/** MessageLike mirrors a spoken turn: the user's message, a reply, or an error. */
interface MessageLike {
  content: string;
  id: string;
  /** Present on a reply the run has completed, absent while it is still streaming. */
  messageIndex?: number;
  role: "assistant" | "error" | "user";
}

/** ChatEntry mirrors a studio chat's transcript: spoken turns plus action rows. */
type ChatEntry = ActionLike | MessageLike;

/** SoloEntry mirrors a single-conversation transcript: spoken turns only. */
interface SoloEntry {
  content: string;
  id: string;
  role: "assistant" | "user";
}

describe("the conversation kernel", () => {
  test("accumulates streamed deltas under one stable assistant id", () => {
    let transcript: ChatEntry[] = [];
    transcript = accumulateAssistant(transcript, "Hel");
    const firstId = transcript[0]?.id;
    transcript = accumulateAssistant(transcript, "lo");

    expect(transcript).toHaveLength(1);
    expect(transcript[0]).toMatchObject({ content: "Hello", role: "assistant" });
    // The running turn keeps its render key across tokens.
    expect(transcript[0]?.id).toBe(firstId);
  });

  test("starts a new assistant turn after a user turn", () => {
    const withUser: ChatEntry[] = [{ content: "hi", id: "u1", role: "user" }];
    const next = accumulateAssistant(withUser, "reply");

    expect(next).toHaveLength(2);
    expect(next[1]).toMatchObject({ content: "reply", role: "assistant" });
    expect(next[1]?.id).not.toBe("u1");
  });

  test("breaks the accumulation chain after an error turn", () => {
    // A reply, then an error turn, then a delta from a retry: the delta must NOT
    // grow the reply that preceded the error; it starts a fresh assistant turn.
    const transcript: ChatEntry[] = [
      { content: "partial", id: "a1", role: "assistant" },
      { content: "went wrong", id: "e1", role: "error" },
    ];
    const next = accumulateAssistant(transcript, "retry");

    expect(next).toHaveLength(3);
    expect(next[2]).toMatchObject({ content: "retry", role: "assistant" });
    expect(next[2]?.id).not.toBe("a1");
  });

  test("breaks the accumulation chain after a settled reply", () => {
    // Two assistant turns can sit next to each other with nothing between them:
    // the run continues itself after a response cut at the provider's length
    // ceiling, so the next turn's tokens arrive straight after a settled reply.
    // They must open a new bubble rather than growing the finished one.
    const settled: ChatEntry[] = [
      { content: "The route climbs until", id: "a1", messageIndex: 0, role: "assistant" },
    ];
    const next = accumulateAssistant(settled, " the col");

    expect(next).toHaveLength(2);
    expect(next[0]).toMatchObject({ content: "The route climbs until", id: "a1" });
    expect(next[1]).toMatchObject({ content: " the col", role: "assistant" });
    expect(next[1]?.id).not.toBe("a1");
  });

  test("replaceAssistant keeps the running turn's id and appends after a non-assistant turn", () => {
    const running: ChatEntry[] = [{ content: "streaming…", id: "a1", role: "assistant" }];
    const replaced = replaceAssistant(running, "final");

    expect(replaced).toHaveLength(1);
    expect(replaced[0]).toMatchObject({ content: "final", id: "a1", role: "assistant" });

    const afterUser: ChatEntry[] = [{ content: "hi", id: "u1", role: "user" }];
    const appended = replaceAssistant(afterUser, "reply");

    expect(appended).toHaveLength(2);
    expect(appended[1]).toMatchObject({ content: "reply", role: "assistant" });
  });

  test("a replayed run rebuilds each reply as its own turn", () => {
    // Reconnecting replays the run's whole history, so the settled messages arrive
    // back to back with no user turn between them to break the chain. Keyed on the
    // last entry's role alone they would collapse into one bubble showing only the
    // final answer; keyed on the run's own index they stay three replies.
    let transcript: SoloEntry[] = [];
    transcript = replaceAssistant(transcript, "First leg mapped.", 0);
    transcript = replaceAssistant(transcript, "Second leg mapped.", 1);
    transcript = replaceAssistant(transcript, "Third leg mapped.", 2);

    expect(transcript).toHaveLength(3);
    expect(transcript.map((entry) => entry.content)).toEqual([
      "First leg mapped.",
      "Second leg mapped.",
      "Third leg mapped.",
    ]);
  });

  test("a settling message replaces the turn its own tokens streamed", () => {
    // The live case: the deltas mint the turn, the settled message carries the index,
    // and a second settle at that same index is the same reply (a replayed frame or
    // a re-settle), never a new bubble.
    let transcript: SoloEntry[] = [];
    transcript = accumulateAssistant(transcript, "Mapping ");
    transcript = accumulateAssistant(transcript, "the leg");
    transcript = replaceAssistant(transcript, "Mapped the leg.", 0);
    const settledId = transcript[0]?.id;
    transcript = replaceAssistant(transcript, "Mapped the leg.", 0);

    expect(transcript).toHaveLength(1);
    expect(transcript[0]).toMatchObject({ content: "Mapped the leg.", messageIndex: 0 });
    // The render key survives the settle, so the reply does not remount.
    expect(transcript[0]?.id).toBe(settledId);
  });

  test("a gateway that numbers no message keeps replacing in place", () => {
    // A gateway that sends no index, and the video director: with no index on either
    // side there is nothing to compare, so a settled message is the full text of the
    // turn already at the end of the transcript.
    let transcript: SoloEntry[] = [];
    transcript = replaceAssistant(transcript, "Working on it.");
    transcript = replaceAssistant(transcript, "Added an orbit of 1 turn.");

    expect(transcript).toHaveLength(1);
    expect(transcript[0]).toMatchObject({ content: "Added an orbit of 1 turn." });
  });

  test("grows a multi-role transcript and a message-only transcript with no cast", () => {
    // The multi-role transcript carries a content-less action arm; the helpers
    // accept it and round-trip back to its own type with no cast at the call site.
    let chat: ChatEntry[] = [{ id: "call-1", role: "action", status: "running" }];
    chat = accumulateAssistant(chat, "on it");
    chat = replaceAssistant(chat, "done");

    expect(chat).toHaveLength(2);
    expect(chat.at(-1)).toMatchObject({ content: "done", role: "assistant" });

    // The message-only transcript (no action arm) round-trips the same way.
    let solo: SoloEntry[] = [{ content: "go", id: "u1", role: "user" }];
    solo = accumulateAssistant(solo, "sure");
    solo = replaceAssistant(solo, "sure thing");

    expect(solo.at(-1)).toMatchObject({ content: "sure thing", role: "assistant" });
  });

  test("mintEntryId returns a distinct key each call", () => {
    expect(mintEntryId()).not.toBe(mintEntryId());
  });
});

describe("on a page outside a secure context", () => {
  /** uuidV4 is the shape of a version 4 UUID, the id every entry is keyed by. */
  const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

  test("every entry still gets its id, drawn from the random source the page does have", () => {
    // A browser exposes `crypto.randomUUID` in a secure context only. A page served over plain
    // HTTP from a LAN address has `crypto` and `crypto.getRandomValues` and no generator.
    const runtime = globalThis.crypto;
    vi.stubGlobal("crypto", {
      getRandomValues: runtime.getRandomValues.bind(runtime),
    });

    const transcript = replaceAssistant(
      accumulateAssistant(
        appendWarningEntry(appendErrorEntry(appendUserEntry([], "hi"), "no"), ["careful"]),
        "Hel",
      ),
      "Hello",
    );
    const settled = replaceAssistant(appendUserEntry(transcript, "again"), "Sure", 1);

    expect(settled.map((entry) => entry.role)).toEqual([
      "user",
      "error",
      "warning",
      "assistant",
      "user",
      "assistant",
    ]);
    for (const entry of settled) {
      expect(entry.id).toMatch(uuidV4);
    }
    expect(new Set(settled.map((entry) => entry.id)).size).toBe(settled.length);
    expect(mintEntryId()).toMatch(uuidV4);
  });
});

test("appendWarningEntry appends a warning row and drops an empty one", () => {
  const withWarning = appendWarningEntry([], ["a draft segment is open for you to save"]);

  expect(withWarning).toHaveLength(1);
  expect(withWarning[0]).toMatchObject({
    lines: ["a draft segment is open for you to save"],
    role: "warning",
  });

  // A warning with nothing to say would render an empty orange box, which reads
  // as a rendering bug rather than information.
  expect(appendWarningEntry(withWarning, [])).toBe(withWarning);
});

describe("a call reported more than once", () => {
  // The engine reports a call once where it can, and the stream still says some things twice: a
  // failed result behind the abandonment of a confirmation nobody decided, an outcome a resumed
  // stream replays. The row keeps the first word it was given.

  test("a second append of one call id is dropped, and the transcript is the same array", () => {
    const call = { input: '{"zoom":14}', name: "studio.terrain.sample", toolCallId: "call_1" };
    const once = appendActivityEntry([], call);

    const twice = appendActivityEntry(once, { ...call, input: null, name: "another.name" });

    expect(twice).toBe(once);
    expect(once).toEqual([
      {
        abandonedReason: null,
        error: null,
        id: "call_1",
        input: '{"zoom":14}',
        label: null,
        name: "studio.terrain.sample",
        recovery: null,
        role: "activity",
        status: "running",
      },
    ]);
  });

  test.each([
    ["abandoned", { status: "abandoned" }],
    ["ok", { status: "ok", summary: "Sampled two cells." }],
    ["error", { error: "it did not work", status: "error" }],
  ] as const)("a row settled %s is never settled again", (_label, first) => {
    const settled = settleActivityEntry(
      appendActivityEntry([], { input: null, name: "studio.zone.delete", toolCallId: "call_1" }),
      "call_1",
      first,
    );

    const again = settleActivityEntry(settled, "call_1", {
      error: "the user declined",
      recovery: "Ask before deleting.",
      status: "error",
    });

    // The same array: nothing a store would have to write, and nothing a reader re-renders.
    expect(again).toBe(settled);
    expect(again[0]).toMatchObject({ status: first.status });
  });

  test("an id with no row is appended already settled, with no name and no input", () => {
    // A server tool emits no call event, and the engine drops the call frame of a settled call.
    const transcript: TranscriptEntry[] = [{ content: "plan a route", id: "u1", role: "user" }];

    const settled = settleActivityEntry(transcript, "call_server", {
      abandonedReason: "timeout",
      status: "abandoned",
    });

    expect(settled).toHaveLength(2);
    expect(settled[1]).toEqual({
      abandonedReason: "timeout",
      error: null,
      id: "call_server",
      input: null,
      label: null,
      name: null,
      recovery: null,
      role: "activity",
      status: "abandoned",
    });
    // The outcome appended is settled like any other: a second report of it changes nothing.
    expect(settleActivityEntry(settled, "call_server", { status: "ok" })).toBe(settled);
  });

  test("a run that reuses a call id settles its latest row and leaves the earlier one", () => {
    // The append dedups on the id, so the second running row is written as a store that kept
    // both would hold it.
    const row = (status: ActivityEntry["status"]): ActivityEntry => ({
      abandonedReason: null,
      error: null,
      id: "call_1",
      input: null,
      label: null,
      name: "studio.terrain.sample",
      recovery: null,
      role: "activity",
      status,
    });

    const settled = settleActivityEntry([row("ok"), row("running")], "call_1", {
      error: "the second use failed",
      status: "error",
    });

    expect(settled.map((entry) => (entry.role === "activity" ? entry.status : null))).toEqual([
      "ok",
      "error",
    ]);
  });
});

test("a failure carries the run's recovery line onto the settled row", () => {
  // The run already sends this to the model. Surfacing it to the user too is what
  // stops a silent retry reading as a stall: they see the failure AND the shape of
  // what happens next, in the row that failed.
  const running = appendActivityEntry([], {
    input: null,
    name: "studio.itinerary.segment.editPropose",
    toolCallId: "call_1",
  });

  const settled = settleActivityEntry(running, "call_1", {
    error: "an edit is already armed",
    recovery: "Read the live draft and iterate on it rather than starting a new one.",
    status: "error",
  });

  const row = settled[0];
  expect(row?.role).toBe("activity");
  expect(row?.role === "activity" ? row.recovery : null).toBe(
    "Read the live draft and iterate on it rather than starting a new one.",
  );
});

test("a success carries no recovery line", () => {
  // Recovery is guidance about a failure. A successful row showing one would be
  // describing a problem that did not happen.
  const running = appendActivityEntry([], {
    input: null,
    name: "studio.state.get",
    toolCallId: "call_2",
  });

  const settled = settleActivityEntry(running, "call_2", { status: "ok", summary: "Read state." });

  const row = settled[0];
  expect(row?.role === "activity" ? row.recovery : "unset").toBeNull();
});

test("a failure the playbook has nothing for settles without a recovery line", () => {
  // Coverage is deliberately partial, so most failures carry none. The row must
  // still settle cleanly rather than rendering an empty line.
  const running = appendActivityEntry([], {
    input: null,
    name: "studio.map.getView",
    toolCallId: "call_3",
  });

  const settled = settleActivityEntry(running, "call_3", { error: "boom", status: "error" });

  const row = settled[0];
  expect(row?.role === "activity" ? row.recovery : "unset").toBeNull();
});

test("a timed-out action settles with the reason it was given up on", () => {
  // A timeout and a stopped run settle the same row and mean different things: one
  // is something going wrong, the other is the user's own decision. Without the
  // reason the row can only say "not run" for both.
  const running = appendActivityEntry([], {
    input: null,
    name: "studio.itinerary.getActive",
    toolCallId: "call_1",
  });

  const settled = settleActivityEntry(running, "call_1", {
    abandonedReason: "timeout",
    status: "abandoned",
  });

  const row = settled[0];
  expect(row?.role === "activity" ? row.abandonedReason : null).toBe("timeout");
});

test("an action abandoned by a closed run says so", () => {
  const running = appendActivityEntry([], {
    input: null,
    name: "studio.state.get",
    toolCallId: "call_2",
  });

  const settled = settleActivityEntry(running, "call_2", {
    abandonedReason: "closed",
    status: "abandoned",
  });

  const row = settled[0];
  expect(row?.role === "activity" ? row.abandonedReason : null).toBe("closed");
});

test("an ordinary outcome carries no abandon reason", () => {
  const running = appendActivityEntry([], {
    input: null,
    name: "studio.state.get",
    toolCallId: "call_3",
  });

  const settled = settleActivityEntry(running, "call_3", { status: "ok", summary: "Read." });

  const row = settled[0];
  expect(row?.role === "activity" ? row.abandonedReason : "unset").toBeNull();
});

test("appendQuestionEntry appends an open card once per call id and drops an option-less one", () => {
  const appended = appendQuestionEntry([], {
    options: [
      { description: "Shorter, but steeper.", label: "North side" },
      { description: null, label: "South side" },
    ],
    question: "Which side of the valley?",
    toolCallId: "call-q1",
  });

  expect(appended).toHaveLength(1);
  const entry = appended[0];
  if (entry?.role !== "question") {
    throw new Error("expected a question entry");
  }
  expect(entry.id).toBe("call-q1");
  expect(entry.selected).toBeNull();
  expect(entry.settled).toBe(false);

  // A replayed frame emitting the same asking call appends no duplicate card.
  expect(
    appendQuestionEntry(appended, {
      options: [{ description: null, label: "North side" }],
      question: "Which side of the valley?",
      toolCallId: "call-q1",
    }),
  ).toBe(appended);

  // No options, no card: it would render a question the user cannot answer.
  expect(appendQuestionEntry([], { options: [], question: "?", toolCallId: "c2" })).toEqual([]);
});

test("answerQuestionEntry marks the pick once; a second answer loses the race", () => {
  const open = appendQuestionEntry([], {
    options: [
      { description: null, label: "North side" },
      { description: null, label: "South side" },
    ],
    question: "Which side?",
    toolCallId: "call-q1",
  });

  const answered = answerQuestionEntry(open, "call-q1", "North side");
  const entry = answered[0];
  if (entry?.role !== "question") {
    throw new Error("expected a question entry");
  }
  expect(entry.selected).toBe("North side");
  expect(entry.settled).toBe(true);

  // A double click races the send; the first answer is the one that was sent.
  const again = answerQuestionEntry(answered, "call-q1", "South side");
  const settled = again[0];
  if (settled?.role !== "question") {
    throw new Error("expected a question entry");
  }
  expect(settled.selected).toBe("North side");
});

test("settleOpenQuestionEntries goes inert with no pick, and no-ops when nothing is open", () => {
  const open = appendQuestionEntry([], {
    options: [
      { description: null, label: "A" },
      { description: null, label: "B" },
    ],
    question: "Pick",
    toolCallId: "call-q1",
  });

  const swept = settleOpenQuestionEntries(open);
  const entry = swept[0];
  if (entry?.role !== "question") {
    throw new Error("expected a question entry");
  }
  expect(entry.settled).toBe(true);
  expect(entry.selected).toBeNull();

  // Already settled: the sweep returns the same array, so a user message on a
  // question-less transcript churns nothing.
  expect(settleOpenQuestionEntries(swept)).toBe(swept);
});

test("a question card swallows its tool call's settle instead of growing a stray row", () => {
  const withQuestion = appendQuestionEntry([], {
    options: [
      { description: null, label: "A" },
      { description: null, label: "B" },
    ],
    question: "Pick",
    toolCallId: "call-q1",
  });

  // The asking tool returns ok like any client tool; the card is that call's
  // whole representation, so the settle must append no already-settled row.
  expect(settleActivityEntry(withQuestion, "call-q1", { status: "ok", summary: "asked" })).toBe(
    withQuestion,
  );
});

/** candidate builds one suggestions-card candidate with per-seed metrics. */
const candidate = (seed: number): SuggestionCardCandidate => ({
  ascentMeters: seed * 10,
  color: `#00000${seed}`,
  distanceMeters: 10000 + seed,
  durationSeconds: 7200 + seed,
  seed,
});

test("appendSuggestionsEntry dedups by id, drops an empty batch, and supersedes the open card", () => {
  const first = appendSuggestionsEntry([], {
    candidates: [candidate(1), candidate(2)],
    entryId: "call-g1:card",
  });

  expect(first).toHaveLength(1);
  const open = first[0];
  if (open?.role !== "suggestions") {
    throw new Error("expected a suggestions entry");
  }
  expect(open.chosenSeed).toBeNull();
  expect(open.settled).toBe(false);

  // A replayed frame emitting the same settle appends no duplicate card.
  expect(
    appendSuggestionsEntry(first, { candidates: [candidate(1)], entryId: "call-g1:card" }),
  ).toBe(first);

  // No candidates, no card: it would render a list with nothing to pick.
  expect(appendSuggestionsEntry([], { candidates: [], entryId: "call-g2:card" })).toEqual([]);

  // A fresh batch supersedes the open one (a regenerate replaced those
  // candidates in the live session), so the old card settles inert in the same
  // write.
  const second = appendSuggestionsEntry(first, {
    candidates: [candidate(3)],
    entryId: "call-g2:card",
  });
  expect(second).toHaveLength(2);
  expect(second[0]).toMatchObject({ chosenSeed: null, role: "suggestions", settled: true });
  expect(second[1]).toMatchObject({ role: "suggestions", settled: false });
});

test("chooseSuggestionEntry marks the pick once; a second pick loses the race", () => {
  const open = appendSuggestionsEntry([], {
    candidates: [candidate(1), candidate(2)],
    entryId: "call-g1:card",
  });

  const chosen = chooseSuggestionEntry(open, "call-g1:card", 2);
  expect(chosen[0]).toMatchObject({ chosenSeed: 2, role: "suggestions", settled: true });

  // A double click races the staging chain; the first pick is the one that ran.
  const again = chooseSuggestionEntry(chosen, "call-g1:card", 1);
  expect(again[0]).toMatchObject({ chosenSeed: 2, role: "suggestions", settled: true });
});

test("settleOpenSuggestionEntries goes inert with no pick, and no-ops when nothing is open", () => {
  const open = appendSuggestionsEntry([], {
    candidates: [candidate(1)],
    entryId: "call-g1:card",
  });

  const swept = settleOpenSuggestionEntries(open);
  expect(swept[0]).toMatchObject({ chosenSeed: null, role: "suggestions", settled: true });

  // Already settled: the sweep returns the same array, so a user message on a
  // card-less transcript churns nothing.
  expect(settleOpenSuggestionEntries(swept)).toBe(swept);
});

describe("a transcript held as a readonly array", () => {
  test("is taken by every helper, and one a helper leaves unchanged comes back as itself", () => {
    // An immutable store holds its transcript readonly. Each helper reads the transcript and
    // answers a new one, so none of them asks for a mutable array.
    const held: readonly TranscriptEntry[] = Object.freeze([
      { content: "hi", id: "u1", role: "user" },
    ]);

    expect(appendQuestionEntry(held, { options: [], question: "?", toolCallId: "q" })).toBe(held);
    expect(answerQuestionEntry(held, "q", "yes")).toEqual(held);
    expect(settleOpenQuestionEntries(held)).toBe(held);
    expect(appendSuggestionsEntry(held, { candidates: [], entryId: "s" })).toBe(held);
    expect(chooseSuggestionEntry(held, "s", 0)).toEqual(held);
    expect(settleOpenSuggestionEntries(held)).toBe(held);
    expect(appendWarningEntry(held, [])).toBe(held);
    expect(appendActivityEntry(held, { input: null, name: "t", toolCallId: "u1" })).toBe(held);
    expect(settleActivityEntry(held, "c1", { status: "ok" })).toHaveLength(2);
    expect(appendErrorEntry(held, "failed")).toHaveLength(2);
    expect(appendUserEntry(held, "again")).toHaveLength(2);
    expect(accumulateAssistant(held, "x")).toHaveLength(2);
    expect(replaceAssistant(held, "x")).toHaveLength(2);
  });
});
