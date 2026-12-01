import { describe, expect, it, vi } from "vite-plus/test";

import type { AgentDraftWarning, AgentErrorCopy } from "@mountaya/elements/agent";

import { transcriptObserver } from "./transcriptObserver.js";

/**
 * The half of a conversation's observer the co-pilot and the video director share: what each
 * session event writes, and how a run error is phrased.
 *
 * Every case drives the observer the way a session does, through its callbacks alone, over a
 * writer whose every member is a spy, so what is asserted is the write a store would receive.
 */

/** copy builds an error copy whose every line names the variant it came from. */
const copy = (variant: string): AgentErrorCopy => ({
  accessRevoked: `${variant}: access revoked`,
  budget: {
    cost: `${variant}: cost`,
    generic: `${variant}: budget`,
    turns: `${variant}: turns`,
  },
  generic: `${variant}: generic`,
  looping: `${variant}: looping`,
  notConfigured: `${variant}: not configured`,
  rateLimited: `${variant}: rate limited`,
});

/** writerSpies is a writer whose every member records, the two optional ones included. */
const writerSpies = () => ({
  appendAssistantDelta: vi.fn<(delta: string) => void>(),
  appendChecksUnmet: vi.fn<(unmet: readonly string[]) => void>(),
  appendError: vi.fn<(message: string) => void>(),
  appendToolActivity:
    vi.fn<(activity: { input: string | null; name: string; toolCallId: string }) => void>(),
  setActiveTool: vi.fn<(summary: string | null) => void>(),
  setAssistantMessage: vi.fn<(content: string, messageIndex?: number) => void>(),
  setRunId: vi.fn<(runId: string | null) => void>(),
  setSessionState: vi.fn<(state: "awaiting_input" | "ended" | "running") => void>(),
  settleToolActivity: vi.fn(),
});

describe("transcriptObserver", () => {
  it("writes every session event into the conversation", () => {
    const writer = writerSpies();
    const observer = transcriptObserver({ errorCopy: () => copy("en"), writer });

    observer.onMessageDelta?.("Here");
    observer.onMessage?.("Here is the leg.", 3);
    observer.onRunId?.("run-1");
    observer.onStateChange?.("running");
    observer.onChecksUnmet?.(["a draft is open"]);
    observer.onToolActivity?.("Framing the route");
    observer.onToolCall?.("studio.terrain.set", { terrain: "satellite" }, "call-1");
    observer.onToolResult?.("call-1", { status: "ok", summary: "Switched" });

    expect(writer.appendAssistantDelta).toHaveBeenCalledWith("Here");
    expect(writer.setAssistantMessage).toHaveBeenCalledWith("Here is the leg.", 3);
    expect(writer.setRunId).toHaveBeenCalledWith("run-1");
    expect(writer.setSessionState).toHaveBeenCalledWith("running");
    expect(writer.appendChecksUnmet).toHaveBeenCalledWith(["a draft is open"]);
    expect(writer.setActiveTool).toHaveBeenCalledWith("Framing the route");
    // The row carries the input as the transcript renders it: bounded, pretty-printed JSON.
    expect(writer.appendToolActivity).toHaveBeenCalledWith({
      input: '{\n  "terrain": "satellite"\n}',
      name: "studio.terrain.set",
      toolCallId: "call-1",
    });
    expect(writer.settleToolActivity).toHaveBeenCalledWith("call-1", {
      status: "ok",
      summary: "Switched",
    });
  });

  it("leaves a callback unset when the writer has nothing to render it into", () => {
    const { appendChecksUnmet: _checks, setActiveTool: _tool, ...writer } = writerSpies();
    const observer = transcriptObserver({ errorCopy: () => copy("en"), writer });

    // A session reports nothing to a callback that is absent, which is the defined answer for a
    // surface that draws no warning row and no live activity line.
    expect(observer.onChecksUnmet).toBeUndefined();
    expect(observer.onToolActivity).toBeUndefined();
    expect(observer.onToolCall).toBeTypeOf("function");
  });

  it("phrases a run error with the copy in force when the error arrives", () => {
    const writer = writerSpies();
    let current = copy("en");
    const observer = transcriptObserver({ errorCopy: () => current, writer });

    observer.onError?.("slow down", "rate-limited");
    // The reader switched language mid-run: the next error reads the copy they chose, which a
    // copy captured when the observer was built would miss.
    current = copy("fr");
    observer.onError?.("slow down", "rate-limited");
    // An unknown code surfaces the message the gateway forwarded, and an empty one the generic
    // line.
    observer.onError?.("the provider refused", "provider-error");
    observer.onError?.("", undefined);

    expect(writer.appendError.mock.calls.map(([message]) => message)).toEqual([
      "en: rate limited",
      "fr: rate limited",
      "the provider refused",
      "fr: generic",
    ]);
  });

  it("warns about an open draft on a budget ceiling, read when the run ends", () => {
    const writer = writerSpies();
    const warning: AgentDraftWarning = { note: "A draft is still open.", open: false };
    const observer = transcriptObserver({
      draftWarning: () => warning,
      errorCopy: () => copy("en"),
      writer,
    });

    observer.onError?.("turns", "budget-exhausted");
    warning.open = true;
    observer.onError?.("cost", "budget-exhausted");

    expect(writer.appendError.mock.calls.map(([message]) => message)).toEqual([
      "en: turns",
      "en: cost A draft is still open.",
    ]);
  });

  it("warns about nothing for a surface that names no draft", () => {
    const writer = writerSpies();
    const observer = transcriptObserver({ errorCopy: () => copy("en"), writer });

    observer.onError?.("turns", "budget-exhausted");

    expect(writer.appendError).toHaveBeenCalledWith("en: turns");
  });
});
