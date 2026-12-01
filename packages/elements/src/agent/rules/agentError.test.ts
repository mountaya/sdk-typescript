import { describe, expect, test } from "vite-plus/test";

import { type AgentDraftWarning, resolveAgentError } from "./agentError.js";

const copy = {
  accessRevoked: "ACCESS_REVOKED",
  budget: {
    cost: "BUDGET_COST",
    generic: "BUDGET_GENERIC",
    turns: "BUDGET_TURNS",
  },
  generic: "GENERIC",
  looping: "LOOPING",
  notConfigured: "NOT_CONFIGURED",
  rateLimited: "RATE_LIMITED",
};

/** openDraft is the annexe a surface passes when it has unsaved work armed. */
const openDraft: AgentDraftWarning = { note: "DRAFT_OPEN", open: true };

/** closedDraft is the same surface with nothing armed at the moment the run ended. */
const closedDraft: AgentDraftWarning = { note: "DRAFT_OPEN", open: false };

describe("resolveAgentError", () => {
  test("maps the looping code to its own copy rather than the gateway's English", () => {
    // The run raises this terminal itself and sends an English sentence with it.
    // Surfacing that sentence would put untranslated text in a French transcript.
    expect(resolveAgentError("The assistant repeated the same action.", "looping", copy)).toBe(
      "LOOPING",
    );
  });

  test("maps the rate-limited code to the busy copy", () => {
    expect(resolveAgentError("provider says slow down", "rate-limited", copy)).toBe("RATE_LIMITED");
  });

  test("maps the access-revoked code to its own copy rather than the gateway's English", () => {
    // The run's member lost the write role in its organization, and the run stopped before its
    // next turn: the gateway's sentence is English, so the host's line stands for it.
    expect(resolveAgentError("The member holds no write role.", "access-revoked", copy)).toBe(
      "ACCESS_REVOKED",
    );
    expect(resolveAgentError("", "access-revoked", copy, openDraft)).toBe("ACCESS_REVOKED");
  });

  test("maps the ai-provider-not-configured code to the setup copy", () => {
    expect(resolveAgentError("no credential", "ai-provider-not-configured", copy)).toBe(
      "NOT_CONFIGURED",
    );
  });

  test("maps each budget-exhausted dimension to its usage-limit copy", () => {
    // The budget reason rides in the message; each known dimension picks its own
    // localized line rather than surfacing the raw "turns"/"cost" reason.
    expect(resolveAgentError("turns", "budget-exhausted", copy)).toBe("BUDGET_TURNS");
    expect(resolveAgentError("cost", "budget-exhausted", copy)).toBe("BUDGET_COST");
  });

  test("falls back to the generic budget copy for an unknown budget dimension", () => {
    // A dimension the host does not recognize still reads as a usage-limit line,
    // never the raw reason string. `tokens` is one: the contract declares no such dimension.
    expect(resolveAgentError("requests", "budget-exhausted", copy)).toBe("BUDGET_GENERIC");
    expect(resolveAgentError("tokens", "budget-exhausted", copy)).toBe("BUDGET_GENERIC");
  });

  test("surfaces the provider message verbatim for a code the host does not localize", () => {
    // The gateway forwards the provider's own error text; an unknown code trusts
    // that message (trimmed) rather than dropping to the generic fallback.
    expect(resolveAgentError("  Model overloaded  ", "provider_overloaded", copy)).toBe(
      "Model overloaded",
    );
  });

  test("surfaces the provider message verbatim when no code is tagged", () => {
    expect(resolveAgentError("Context length exceeded", undefined, copy)).toBe(
      "Context length exceeded",
    );
  });

  test("falls back to the generic copy when the message is empty", () => {
    expect(resolveAgentError("   ", undefined, copy)).toBe("GENERIC");
  });
});

describe("the unsaved-draft annexe", () => {
  test.each([
    ["turns", "BUDGET_TURNS"],
    ["cost", "BUDGET_COST"],
    ["requests", "BUDGET_GENERIC"],
  ] as const)("appends the note to the %s budget line", (reason, line) => {
    // Every budget line ends by telling the user to start a new chat, which is
    // the action that abandons an armed edit, so the warning rides whichever
    // dimension ended the run, including the unrecognized one.
    expect(resolveAgentError(reason, "budget-exhausted", copy, openDraft)).toBe(
      `${line} DRAFT_OPEN`,
    );
  });

  test("says nothing when the surface has no draft armed", () => {
    // The warning has to stay rare to stay read. A run that left nothing unsaved
    // gets the plain line.
    expect(resolveAgentError("turns", "budget-exhausted", copy, closedDraft)).toBe("BUDGET_TURNS");
  });

  test("says nothing when the caller passes no draft at all", () => {
    // The video director owns no map draft (its bus is camera verbs, none of
    // which arms an edit session), so it omits the argument entirely and CANNOT
    // warn about work that does not exist.
    expect(resolveAgentError("turns", "budget-exhausted", copy)).toBe("BUDGET_TURNS");
    expect(resolveAgentError("requests", "budget-exhausted", copy)).toBe("BUDGET_GENERIC");
  });

  test("stays off a terminal that is not a budget ceiling", () => {
    // A rate limit or a provider failure is not the user walking away from a
    // draft: the chat is still there and the draft with it.
    expect(resolveAgentError("", "rate-limited", copy, openDraft)).toBe("RATE_LIMITED");
    expect(resolveAgentError("", "looping", copy, openDraft)).toBe("LOOPING");
  });
});
