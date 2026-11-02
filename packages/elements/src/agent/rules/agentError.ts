/**
 * AgentBudgetCopy is the per-dimension usage-limit copy resolveAgentError chooses
 * between when a run ends on a budget ceiling: one line for each exhausted
 * dimension the gateway reports (`turns` / `cost`) plus a `generic` fallback for an
 * unrecognized dimension. Every line explains the conversation reached its limit
 * and that a new chat continues the work.
 */
export interface AgentBudgetCopy {
  cost: string;
  generic: string;
  turns: string;
}

/**
 * AgentDraftWarning is the unsaved-work annexe a budget line carries when, and
 * only when, the surface that ran actually owns a draft. `note` warns that
 * unsaved work is still on the map and is appended to whichever dimension line
 * applies, because every one of them tells the user to start a new chat, which is
 * the action that loses the draft; `open` is whether one is armed right now.
 *
 * It is a separate argument rather than a field on {@link AgentBudgetCopy} because it
 * is not per-surface phrasing of the same thing: a surface that can never arm an
 * edit session has no draft to warn about, and omitting the argument says so far
 * more honestly than supplying copy that can never be reached.
 */
export interface AgentDraftWarning {
  note: string;
  open: boolean;
}

/**
 * AgentErrorCopy is the localized copy resolveAgentError chooses between for a
 * terminal agent error. The caller passes the already-translated strings so the
 * resolver stays a pure, i18n-free mapping that is trivial to unit-test.
 */
export interface AgentErrorCopy {
  /**
   * The line for a run the gateway stopped because the member who started it may not run it in
   * its organization any more, for either of the two causes the code carries: they hold no write
   * role there (they left it, or their role reads only), or the organization's agreement does
   * not include Map Studio. One line answers both, so it names the loss of access and not a cause.
   */
  accessRevoked: string;
  budget: AgentBudgetCopy;
  generic: string;
  looping: string;
  notConfigured: string;
  rateLimited: string;
}

/**
 * resolveAgentError maps a terminal agent error onto the copy shown as the error
 * turn in the transcript.
 *
 * A known machine `code` wins localized copy (`rate-limited` → the busy message,
 * `ai-provider-not-configured` → the setup message, `looping` → the repeated-action message,
 * `access-revoked` → the lost-access message, `budget-exhausted` → per-dimension usage-limit copy
 * chosen from the reason carried in `message`). An unknown or absent code surfaces the provider's
 * own error message verbatim, trimmed, when the gateway forwarded a non-empty one, and the generic
 * fallback otherwise. The gateway sends the provider's error text in the SSE `error` event, so a
 * code the host does not localize still reads meaningfully instead of collapsing to the generic
 * line: the assistant "replies" with what actually went wrong.
 *
 * @param message The error's text, or the exhausted dimension (`turns` or `cost`) when
 *   `code` is `budget-exhausted`.
 * @param code The machine-readable reason the run error carries, absent for a fault the
 *   engine raised itself.
 * @param copy The already-translated lines to choose between.
 * @param draft The unsaved-work annexe of a surface that owns a draft; its `note` is
 *   appended to a budget line while `open` is true. A surface that can never arm an edit
 *   omits it.
 * @returns The line to show as the error turn.
 */
export const resolveAgentError = (
  message: string,
  code: string | undefined,
  copy: AgentErrorCopy,
  draft?: AgentDraftWarning,
): string => {
  if (code === "rate-limited") {
    return copy.rateLimited;
  }

  if (code === "ai-provider-not-configured") {
    return copy.notConfigured;
  }

  // The run stopped itself because the model repeated one action. The gateway
  // sends an English sentence with it, which must NOT reach the user: every other
  // terminal the run raises itself is localized here, and this one is no different.
  if (code === "looping") {
    return copy.looping;
  }

  // The run stopped before its next turn because the member who started it may not run it there
  // any more: no write role in its organization, or an agreement that does not include Map
  // Studio. The gateway's sentence is English, so the line is the host's.
  if (code === "access-revoked") {
    return copy.accessRevoked;
  }

  // A budget ceiling ends the run: the message carries the exhausted dimension
  // (turns/cost), so map it to that dimension's usage-limit copy (never the raw
  // reason), and fall back to the generic budget line for an unknown one.
  if (code === "budget-exhausted") {
    const line = ((): string => {
      switch (message.trim()) {
        case "turns":
          return copy.budget.turns;
        case "cost":
          return copy.budget.cost;
        default:
          return copy.budget.generic;
      }
    })();

    // Every budget line ends by telling the user to start a new chat, and that is
    // exactly the action that abandons an armed edit. The run stopped mid-task, so
    // a draft it opened is still sitting on the map with nobody having decided
    // about it. A caller that passes no draft owns none, so it warns about
    // nothing.
    return draft?.open ? `${line} ${draft.note}` : line;
  }

  const trimmed = message.trim();

  return trimmed.length > 0 ? trimmed : copy.generic;
};
