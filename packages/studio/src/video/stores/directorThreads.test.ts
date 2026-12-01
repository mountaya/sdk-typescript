import { describe, expect, it } from "vite-plus/test";

import { createVideoDirectorStore, selectDirecting } from "./directorThreads.js";

describe("createVideoDirectorStore", () => {
  it("appends a user instruction as its own turn and clears the prior tool summary", () => {
    const store = createVideoDirectorStore();
    store.getState().setActiveTool("Added a camera shot at 0.5.");
    store.getState().appendUserMessage("orbit the summit");

    const { activeTool, transcript } = store.getState();
    expect(transcript).toHaveLength(1);
    expect(transcript[0]).toMatchObject({ content: "orbit the summit", role: "user" });
    // The fresh instruction resets the activity line off the previous turn's verb.
    expect(activeTool).toBeNull();
  });

  it("accumulates streamed deltas into one assistant turn under a stable id", () => {
    const store = createVideoDirectorStore();
    store.getState().appendUserMessage("fly the ridge");
    store.getState().appendAssistantDelta("Adding ");
    store.getState().appendAssistantDelta("an orbit.");

    const assistant = store.getState().transcript.at(-1);
    expect(assistant).toMatchObject({ content: "Adding an orbit.", role: "assistant" });

    // A further delta keeps the same render key as the running turn grows.
    const idBefore = assistant?.id;
    store.getState().appendAssistantDelta(" Done.");
    const after = store.getState().transcript.at(-1);
    expect(after?.id).toBe(idBefore);
    expect(after).toMatchObject({ content: "Adding an orbit. Done.", role: "assistant" });
  });

  it("settles the running assistant turn to its full text, keeping its id", () => {
    const store = createVideoDirectorStore();
    store.getState().appendUserMessage("circle the peak");
    store.getState().appendAssistantDelta("Working");
    const runningId = store.getState().transcript.at(-1)?.id;

    store.getState().setAssistantMessage("Added an orbit of 1 turn at 0.5.");
    const settled = store.getState().transcript.at(-1);
    expect(settled?.id).toBe(runningId);
    expect(settled).toMatchObject({
      content: "Added an orbit of 1 turn at 0.5.",
      role: "assistant",
    });
    expect(store.getState().transcript).toHaveLength(2);
  });

  it("keeps the tool summary while running and clears it when the turn settles", () => {
    const store = createVideoDirectorStore();
    store.getState().setSessionState("running");
    store.getState().setActiveTool("Added an orbit of 1 turn at 0.5.");
    expect(store.getState().activeTool).toBe("Added an orbit of 1 turn at 0.5.");

    // Leaving `running` yields the camera back, so the activity line clears.
    store.getState().setSessionState("awaiting_input");
    expect(store.getState().activeTool).toBeNull();
  });

  it("appends a failure as an error turn in the conversation", () => {
    const store = createVideoDirectorStore();
    store.getState().appendUserMessage("pan across the valley");
    store.getState().appendError("The director ran into a problem.");

    // The failure reads as the reply to the turn that failed and stays in the
    // history: an error turn, never a transient field.
    const error = store.getState().transcript.at(-1);
    expect(error).toMatchObject({ content: "The director ran into a problem.", role: "error" });
  });

  it("records a tool call as a permanent activity row and settles it in place", () => {
    const store = createVideoDirectorStore();
    store.getState().appendToolActivity({
      input: '{\n  "at": 0.5\n}',
      name: "studio.video.shot.add",
      toolCallId: "call-1",
    });

    const running = store.getState().transcript.at(-1);
    expect(running).toMatchObject({
      id: "call-1",
      name: "studio.video.shot.add",
      role: "activity",
      status: "running",
    });

    // A duplicate call id appends no second row.
    store.getState().appendToolActivity({
      input: null,
      name: "studio.video.shot.add",
      toolCallId: "call-1",
    });
    expect(store.getState().transcript).toHaveLength(1);

    store.getState().settleToolActivity("call-1", {
      status: "ok",
      summary: "Added a camera shot at 0.5.",
    });
    const settled = store.getState().transcript.at(-1);
    expect(settled).toMatchObject({
      id: "call-1",
      label: "Added a camera shot at 0.5.",
      role: "activity",
      status: "ok",
    });
  });

  it("stopRun parks the conversation without touching the transcript", () => {
    const store = createVideoDirectorStore();
    store.getState().appendUserMessage("pan across the valley");
    store.getState().appendAssistantDelta("On it.");
    store.getState().setRunId("run-1");
    store.getState().setSessionState("running");
    store.getState().setActiveTool("Adding an orbit.");

    store.getState().stopRun();

    // A Stop is the user's deliberate choice: the run parks, the composer
    // re-enables, and NOTHING the run did flashes and vanishes.
    expect(store.getState()).toMatchObject({
      activeTool: null,
      runId: null,
      state: "awaiting_input",
    });
    expect(store.getState().transcript).toHaveLength(2);
  });

  it("reset returns the store to idle for a fresh mount", () => {
    const store = createVideoDirectorStore();
    store.getState().appendUserMessage("pan across the valley");
    store.getState().appendAssistantDelta("On it.");
    store.getState().setRunId("run-1");
    store.getState().setSessionState("running");

    store.getState().reset();

    expect(store.getState()).toMatchObject({
      activeTool: null,
      runId: null,
      state: "awaiting_input",
      transcript: [],
    });
  });

  it("selectDirecting tracks the running lifecycle", () => {
    const store = createVideoDirectorStore();
    expect(selectDirecting(store.getState())).toBe(false);

    store.getState().setSessionState("running");
    expect(selectDirecting(store.getState())).toBe(true);

    store.getState().setSessionState("awaiting_input");
    expect(selectDirecting(store.getState())).toBe(false);
  });
});
