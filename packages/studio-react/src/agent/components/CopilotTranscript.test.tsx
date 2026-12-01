// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import type {
  ActivityEntry,
  MessageEntry,
  PendingConfirmation,
  QuestionEntry,
  SuggestionsEntry,
  TranscriptEntry,
} from "@mountaya/elements/agent";
import { createUiStore, type SuggestionCandidate } from "@mountaya/studio";
import type { AgentThreadsState, ThreadState } from "@mountaya/studio/agent";

import { StudioProvider } from "../../headless/providers/studio.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

// A hoisted holder backs the provider-store mock so each test drives the active
// thread's transcript + live run state the CopilotTranscript reads. useAgentThreadsStore
// applies the real selector to a minimal state built from the holder, so the
// component exercises its real transcript + run-flag reads.
const snapshot = vi.hoisted(() => ({
  pendingConfirmation: null as PendingConfirmation | null,
  // A rating names a run, so the thumbs stay hidden until a test seeds one.
  runId: null as string | null,
  running: false,
  transcript: [] as TranscriptEntry[],
}));

// Captures the feedback POST so a test can assert WHICH message a pressed thumb was filed
// against: the one thing about a rating nothing else can observe, since the table it lands in
// has no read path.
//
// The published OPERATION rather than a host helper: the transcript posts through the client the
// studio was mounted with, which is a generated `client.agent.runs` method, so the stand-in is
// the seam the surface actually reaches.
const feedback = vi.hoisted(() => ({ fn: vi.fn(() => Promise.resolve()) }));

vi.mock("../../headless/hooks/useStudioApi.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useStudioApi.js")>()),
  useStudioApi: () => ({ client: { agent: { runs: { postAgentRunFeedback: feedback.fn } } } }),
}));

// Captures resolveConfirmation so a test can assert the card's buttons settle the
// active chat's decision through the provider seam.
const confirm = vi.hoisted(() => ({ fn: vi.fn() }));

// Captures answerQuestion so a test can assert a question card's option tap
// settles the card and sends the label through the provider seam.
const answer = vi.hoisted(() => ({ fn: vi.fn() }));

// Captures previewCandidate so a test can assert hovering a route option paints
// that candidate on the map through the provider seam.
const preview = vi.hoisted(() => ({ fn: vi.fn() }));

// Captures chooseSuggestion so a test can assert a suggestions-card row tap
// stages that route through the provider seam with the card-composed label.
const choose = vi.hoisted(() => ({ fn: vi.fn() }));

// Captures submit so a test can assert the suggestions card's footer action
// sends the "different options" request as an ordinary message.
const send = vi.hoisted(() => ({ fn: vi.fn() }));

// Captures the pin so a test can assert a suggestions-card pin flips its candidate through the
// handler the suggestions panel's rows pin with; that handler's own dispatch is the panel row
// suite's to assert.
const pin = vi.hoisted(() => ({ fn: vi.fn() }));

vi.mock("../../itinerary/hooks/useSuggestionPin.js", () => ({ useSuggestionPin: () => pin.fn }));

vi.mock("../providers/AgentThreadsProvider.js", () => ({
  useAgentThreads: () => ({
    answerQuestion: answer.fn,
    chooseSuggestion: choose.fn,
    previewCandidate: preview.fn,
    resolveConfirmation: confirm.fn,
    submit: send.fn,
  }),
  useAgentThreadsStore: <T,>(selector: (state: AgentThreadsState) => T): T => {
    const thread: ThreadState = {
      pendingConfirmation: snapshot.pendingConfirmation,
      runId: snapshot.runId,
      state: snapshot.running ? "running" : "awaiting_input",
      transcript: snapshot.transcript,
    };

    return selector({ activeId: "a", activeTabId: "a", order: ["a"], threads: { a: thread } });
  },
}));

/**
 * The animation frames a render asked for, which {@link flushFrames} runs.
 *
 * Mantine's Collapse measures and advances inside `requestAnimationFrame`, committing each step
 * with `flushSync`. A frame queued here runs after the commit that asked for it, as it does in a
 * browser. Run on the spot, it would run inside that commit's effect, where React cannot flush
 * and says so on `console.error`.
 *
 * A handle this queue did not hand out is the document's, and so is cancelling it. Handles count
 * down from -1, so none is mistaken for one the document handed out.
 */
const frames = new Map<number, FrameRequestCallback>();
let nextFrame = 0;

/** Runs every queued frame, and the frames those ask for in turn, inside `act`. */
const flushFrames = () => {
  act(() => {
    while (frames.size > 0) {
      const due = [...frames.values()];
      frames.clear();

      for (const callback of due) {
        callback(0);
      }
    }
  });
};

// AgentMarkdown pulls react-markdown behind React.lazy; stub it to render the
// content verbatim so the transcript assertions stay on the text.
vi.mock("./AgentMarkdown.js", () => ({
  AgentMarkdown: ({ content }: { content: string }) => <span>{content}</span>,
}));

beforeEach(() => {
  snapshot.pendingConfirmation = null;
  snapshot.runId = null;
  snapshot.running = false;
  snapshot.transcript = [];
  feedback.fn.mockClear();
  confirm.fn.mockClear();
  answer.fn.mockClear();
  preview.fn.mockClear();
  choose.fn.mockClear();
  send.fn.mockClear();
  pin.fn.mockClear();
  uiStore = createUiStore();

  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matches: false,
      media: query,
      onchange: null,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    })),
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      disconnect() {}
      observe() {}
      unobserve() {}
    },
  );
  frames.clear();
  const cancelDocumentFrame = globalThis.cancelAnimationFrame;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    nextFrame -= 1;
    frames.set(nextFrame, callback);

    return nextFrame;
  });
  vi.stubGlobal("cancelAnimationFrame", (handle: number) => {
    if (!frames.delete(handle)) {
      cancelDocumentFrame(handle);
    }
  });
});

const { CopilotTranscript } = await import("./CopilotTranscript.js");

// The ui store backs the suggestions card's live reads (the previewed seed and
// the staging flag); a test seeds it before render and beforeEach replaces it so
// state never leaks across tests.
let uiStore = createUiStore();

// IdentityProvider backs useStudioUnits (question options carrying route metrics
// render in the reader's units); a fresh store per render keeps the metric
// defaults (km, degrees, English) deterministic. StudioProvider backs the
// CopilotTranscript's suggest-session reads.
const wrapper = ({ children }: { children: ReactNode }) => (
  <MountayaElementsProvider>
    <MantineProvider>
      <StudioProvider data={{ store: uiStore }}>{children}</StudioProvider>
    </MantineProvider>
  </MountayaElementsProvider>
);

/** entry builds a spoken message turn with a deterministic render key. */
const entry = (role: MessageEntry["role"], content: string): MessageEntry => ({
  content,
  id: `${role}-${content}`,
  role,
});

/** activityEntry builds a tool-activity row; overrides tune name/input/label/status. */
const activityEntry = (
  overrides: Partial<ActivityEntry> & Pick<ActivityEntry, "id">,
): ActivityEntry => ({
  abandonedReason: null,
  error: null,
  input: null,
  label: null,
  name: null,
  recovery: null,
  role: "activity",
  status: "ok",
  ...overrides,
});

test("renders unmet checks as an orange warning under the reply, not an error", () => {
  snapshot.transcript = [
    entry("user", "reroute this"),
    entry("assistant", "Done, I rerouted it."),
    { id: "w1", lines: ["a draft segment is open for you to save"], role: "warning" },
  ];

  const { container } = render(<CopilotTranscript />, { wrapper });

  // The criterion sentence renders verbatim, under the localized framing title.
  expect(screen.getByText("a draft segment is open for you to save")).not.toBeNull();
  expect(screen.getByText("The workspace doesn't back part of this answer")).not.toBeNull();

  // Orange, not red: the run answered and is still healthy. Red would claim a
  // failure that did not happen.
  const alert = container.querySelector(".mantine-Alert-root");
  expect(alert?.getAttribute("style") ?? "").toContain("orange");
});

test("renders several unmet checks as a list", () => {
  snapshot.transcript = [
    {
      id: "w1",
      lines: ["an itinerary is active in the studio", "at least one waypoint was added"],
      role: "warning",
    },
  ];

  render(<CopilotTranscript />, { wrapper });

  expect(screen.getByText("an itinerary is active in the studio")).not.toBeNull();
  expect(screen.getByText("at least one waypoint was added")).not.toBeNull();
});

test("renders an assistant-side error as an error alert in the transcript", () => {
  snapshot.transcript = [entry("user", "do it"), entry("error", "Model overloaded, try later")];

  const { container } = render(<CopilotTranscript />, { wrapper });

  // The failure reads as the assistant's reply: the shared error alert carries the
  // message, not a plain-text turn.
  expect(screen.getByText("Model overloaded, try later")).not.toBeNull();
  expect(container.querySelector(".mantine-Alert-root")).not.toBeNull();
});

test("wraps a long unbroken user message so the bubble can never widen the panel", () => {
  snapshot.transcript = [
    entry("user", "https://example.com/a/very/long/unbroken/path/token/that/would/overflow"),
  ];

  const { container } = render(<CopilotTranscript />, { wrapper });

  // The user turn carries the bubble wrap treatment, so a pasted URL or long token
  // breaks inside the bubble rather than stretching the column past the panel width.
  expect(container.querySelector(".mtya-chat-user-bubble")).not.toBeNull();
});

test("shows the animated thinking dots while the run streams", () => {
  snapshot.running = true;
  snapshot.transcript = [entry("user", "plan a route")];

  render(<CopilotTranscript />, { wrapper });

  // The typing-style loader stands in for the pending reply and carries an
  // accessible name so a screen reader announces the working state.
  expect(screen.getByRole("img", { name: /Thinking/ })).not.toBeNull();
});

test("hides the thinking indicator once the run settles", () => {
  snapshot.running = false;
  snapshot.transcript = [entry("user", "done"), entry("assistant", "All set.")];

  render(<CopilotTranscript />, { wrapper });

  expect(screen.queryByRole("img", { name: /Thinking/ })).toBeNull();
  expect(screen.getByText("All set.")).not.toBeNull();
});

test("renders a settled server tool action as a permanent one-liner with no disclosure", () => {
  snapshot.transcript = [
    entry("user", "plan a route"),
    activityEntry({ id: "call_server", label: "Computed a 12 km route", status: "ok" }),
  ];

  render(<CopilotTranscript />, { wrapper });

  // The action stays in the transcript rather than flashing and vanishing; with
  // nothing more than its summary to show, it reads as a plain one-liner (no chevron).
  expect(screen.getByText("Computed a 12 km route")).not.toBeNull();
  expect(screen.queryByRole("button", { name: /details/i })).toBeNull();
});

test("expands a tool activity row to reveal the tool name and input on click", () => {
  snapshot.transcript = [
    activityEntry({
      id: "call_1",
      input: '{\n  "terrain": "satellite"\n}',
      label: "Switched to satellite",
      name: "studio.terrain.set",
      status: "ok",
    }),
  ];

  render(<CopilotTranscript />, { wrapper });

  // Collapsed by default: the disclosure reports its closed state.
  const toggle = screen.getByRole("button", { name: /details/i });
  expect(toggle.getAttribute("aria-expanded")).toBe("false");

  fireEvent.click(toggle);
  flushFrames();

  // Expanding flips the disclosure open; the details carry the tool name, which the
  // collapsed summary line does not.
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByText("studio.terrain.set")).not.toBeNull();
});

test("scrolls a long tool input inside its own block so wide JSON never widens the panel", () => {
  snapshot.transcript = [
    activityEntry({
      id: "call_json",
      input: `{\n  "coordinates": "${"9".repeat(120)}"\n}`,
      label: "Computed a route",
      name: "studio.directions.compute",
      status: "ok",
    }),
  ];

  const { container } = render(<CopilotTranscript />, { wrapper });

  // Expanding reveals the captured input; it carries the internal-scroll treatment,
  // so a long JSON line scrolls inside its own block rather than widening the row.
  fireEvent.click(screen.getByRole("button", { name: /details/i }));
  flushFrames();
  expect(container.querySelector(".mtya-activity-row-input")).not.toBeNull();
});

test("renders a running tool action as its technical tool name", () => {
  snapshot.running = true;
  snapshot.transcript = [
    activityEntry({ id: "call_1", name: "studio.itinerary.segment.editBegin", status: "running" }),
  ];

  render(<CopilotTranscript />, { wrapper });

  // The running row surfaces the tool name in a quiet technical treatment until it
  // settles to a human summary.
  expect(screen.getAllByText("studio.itinerary.segment.editBegin").length).toBeGreaterThan(0);
});

test("renders a failed tool action so its error stays in the transcript", () => {
  snapshot.transcript = [
    activityEntry({
      error: "Segment not found",
      id: "call_1",
      name: "studio.itinerary.segment.edit",
      status: "error",
    }),
  ];

  render(<CopilotTranscript />, { wrapper });

  // The failure reads as the row's label (the error's first line) rather than
  // disappearing with the reply.
  expect(screen.getAllByText("Segment not found").length).toBeGreaterThan(0);
});

test("a declined (abandoned) tool action settles with the dimmed slash, not the red cross", () => {
  snapshot.transcript = [
    activityEntry({ id: "call_declined", name: "studio.itinerary.delete", status: "abandoned" }),
  ];

  render(<CopilotTranscript />, { wrapper });

  // A user's decline reads as abandoned: the dimmed slash glyph, never the red error
  // cross a genuine failure shows, since declining is a choice, not a failure. Each settled
  // glyph names its outcome, so the row settles the same way for a screen reader: as a
  // named `img`, which is what a glyph carrying the only name has to be.
  expect(screen.getByRole("img", { name: "Action not run" })).not.toBeNull();
  expect(screen.queryByRole("img", { name: "Action failed" })).toBeNull();
});

test("renders the confirmation card in place of the thinking dots while a decision is pending", () => {
  snapshot.running = true;
  snapshot.pendingConfirmation = {
    name: "studio.itinerary.delete",
    summary: "Delete the itinerary?",
  };
  snapshot.transcript = [entry("user", "delete this route")];

  render(<CopilotTranscript />, { wrapper });

  // The card names the action (title interpolates the tool name) and shows its
  // summary, with an approve/deny pair; the thinking dots do not render while the
  // run waits on the user's decision.
  expect(screen.getByText(/studio\.itinerary\.delete/)).not.toBeNull();
  expect(screen.getByText("Delete the itinerary?")).not.toBeNull();
  expect(screen.getByRole("button", { name: "Approve" })).not.toBeNull();
  expect(screen.getByRole("button", { name: "Deny" })).not.toBeNull();
  expect(screen.queryByRole("img", { name: /Thinking/ })).toBeNull();
});

test("the card's Approve and Deny buttons resolve the active chat's confirmation", () => {
  snapshot.running = true;
  snapshot.pendingConfirmation = { name: "studio.zone.delete", summary: null };
  snapshot.transcript = [entry("user", "remove the zone")];

  render(<CopilotTranscript />, { wrapper });

  fireEvent.click(screen.getByRole("button", { name: "Approve" }));
  expect(confirm.fn).toHaveBeenCalledWith(true);

  fireEvent.click(screen.getByRole("button", { name: "Deny" }));
  expect(confirm.fn).toHaveBeenCalledWith(false);
});

/**
 * defineGeometry gives a happy-dom element the scroll geometry the stick-to-bottom
 * effect reads (happy-dom reports 0 for scrollHeight/clientHeight and does not move
 * scrollTop), with a writable scrollTop so a test can observe where the transcript
 * scrolled to.
 */
const defineGeometry = (
  element: HTMLElement,
  layout: { clientHeight: number; scrollHeight: number; scrollTop: number },
): void => {
  let top = layout.scrollTop;
  Object.defineProperty(element, "scrollHeight", {
    configurable: true,
    get: () => layout.scrollHeight,
  });
  Object.defineProperty(element, "clientHeight", {
    configurable: true,
    get: () => layout.clientHeight,
  });
  Object.defineProperty(element, "scrollTop", {
    configurable: true,
    get: () => top,
    set: (value: number) => {
      top = value;
    },
  });
};

/** viewportOf resolves the ScrollArea's scroll viewport by its stable data hook. */
const viewportOf = (container: HTMLElement): HTMLElement => {
  const viewport = container.querySelector<HTMLElement>("[data-scrollarea-viewport]");
  if (!viewport) {
    throw new Error("scroll viewport not found");
  }

  return viewport;
};

test("constrains the transcript scroll to the vertical axis so a wide turn cannot surface a horizontal scrollbar", () => {
  snapshot.transcript = [entry("user", "plan a route")];

  const { container } = render(<CopilotTranscript />, { wrapper });

  // scrollbars="y" clips the viewport's horizontal axis (overflow-x: hidden), so a
  // stray wide child degrades to a clipped edge rather than a panel-level horizontal
  // scrollbar. The chosen axis lands on the viewport as a stable data attribute.
  expect(viewportOf(container).getAttribute("data-scrollbars")).toBe("y");
});

test("follows new content to the bottom while the reader is at the latest turn", async () => {
  snapshot.transcript = [entry("user", "hi")];
  const { container, rerender } = render(<CopilotTranscript />, { wrapper });

  // A tall transcript sitting at its bottom (nothing hidden below the fold), and the
  // reader has not scrolled up, so the view stays pinned.
  const viewport = viewportOf(container);
  defineGeometry(viewport, { clientHeight: 100, scrollHeight: 500, scrollTop: 400 });

  // A streamed reply grows the content: the pinned view follows it down to the new
  // bottom on its own, so the latest line is in view without the reader chasing it.
  snapshot.transcript = [entry("user", "hi"), entry("assistant", "hello there")];
  rerender(<CopilotTranscript />);
  flushFrames();

  await waitFor(() => expect(viewport.scrollTop).toBe(viewport.scrollHeight));
});

test("does not follow new content when the reader has scrolled up to read history", async () => {
  snapshot.transcript = [entry("user", "hi"), entry("assistant", "an earlier answer")];
  const { container, rerender } = render(<CopilotTranscript />, { wrapper });

  // The reader scrolled up: 300px of content sits below the fold, past the pin
  // threshold. The scroll event drops the follow.
  const viewport = viewportOf(container);
  defineGeometry(viewport, { clientHeight: 100, scrollHeight: 500, scrollTop: 100 });
  fireEvent.scroll(viewport);

  // A new reply arrives while they are up in the history.
  snapshot.transcript = [
    entry("user", "hi"),
    entry("assistant", "an earlier answer"),
    entry("assistant", "a newer answer"),
  ];
  rerender(<CopilotTranscript />);
  flushFrames();

  // The reply renders, but the scroll position is left exactly where the reader put
  // it rather than being yanked to the bottom.
  await waitFor(() => expect(screen.getByText("a newer answer")).not.toBeNull());
  expect(viewport.scrollTop).toBe(100);
});

/** question builds a question-card turn with a deterministic render key. */
const question = (overrides?: Partial<QuestionEntry>): QuestionEntry => ({
  id: "call-q1",
  options: [
    { description: "Shorter, but steeper on the final climb.", label: "North side" },
    { description: null, label: "South side" },
  ],
  question: "Which side of the valley?",
  role: "question",
  selected: null,
  settled: false,
  ...overrides,
});

test("renders an open question card and sends the tapped option through the provider seam", () => {
  snapshot.transcript = [question()];
  render(<CopilotTranscript />, { wrapper });

  expect(screen.getByText("Which side of the valley?")).not.toBeNull();
  expect(screen.getByText("Shorter, but steeper on the final climb.")).not.toBeNull();
  // The open card invites a tap or a typed reply.
  expect(screen.getByText("Choose one, or reply in your own words.")).not.toBeNull();

  fireEvent.click(screen.getByRole("button", { name: /North side/ }));

  expect(answer.fn).toHaveBeenCalledWith("call-q1", "North side");
});

test("a settled question card is inert and drops its caption", () => {
  snapshot.transcript = [question({ selected: "North side", settled: true })];
  render(<CopilotTranscript />, { wrapper });

  // The card stays in the history as the record of what was asked and chosen,
  // but no option invites a second answer the run is not waiting for.
  const north = screen.getByRole("button", { name: /North side/ });
  expect(north.hasAttribute("disabled") || north.getAttribute("data-disabled") === "true").toBe(
    true,
  );
  expect(screen.queryByText("Choose one, or reply in your own words.")).toBeNull();
});

test("a question option is words only, and never a route with metrics to preview", () => {
  // A question answer is text: tapping an option says something, and there is no
  // entity behind it to stage or paint. Route candidates therefore render through
  // the suggestions card, off the live session, which is what stops a model
  // retyping five routes' metrics and getting three of them wrong.
  snapshot.transcript = [
    question({
      options: [
        { description: "The shaded ascent", label: "North side" },
        { description: null, label: "South side" },
      ],
    }),
  ];
  render(<CopilotTranscript />, { wrapper });

  expect(screen.getByText("The shaded ascent")).not.toBeNull();

  fireEvent.mouseEnter(screen.getByRole("button", { name: /North side/ }));
  expect(preview.fn).not.toHaveBeenCalled();
});

/** suggestions builds a suggestions-card turn; overrides tune chosen/settled state. */
const suggestions = (overrides?: Partial<SuggestionsEntry>): SuggestionsEntry => ({
  candidates: [
    { ascentMeters: 480, color: "#e8590c", distanceMeters: 12300, durationSeconds: 11100, seed: 7 },
    { ascentMeters: 0, color: "#2f9e44", distanceMeters: 11800, durationSeconds: 9900, seed: 9 },
  ],
  chosenSeed: null,
  id: "call-g1:card",
  role: "suggestions",
  settled: false,
  ...overrides,
});

test("renders an open suggestions card with the panel's row grammar and stages the tapped row", () => {
  snapshot.transcript = [suggestions()];
  render(<CopilotTranscript />, { wrapper });

  expect(screen.getByText("Suggested routes")).not.toBeNull();
  // The rows carry the panel's metric grammar in the reader's units; the flat
  // second candidate drops its ascent part entirely.
  expect(screen.getByText("12.3 km")).not.toBeNull();
  expect(screen.getByText("480 m")).not.toBeNull();
  expect(screen.getByText("11.8 km")).not.toBeNull();
  // The open card invites the pick.
  expect(
    screen.getByText("Hover to preview on the map. Pick one to start editing."),
  ).not.toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Route 2" }));

  // The tap stages that candidate through the provider seam, carrying the
  // card-composed label the conversation will show as the user's reply.
  expect(choose.fn).toHaveBeenCalledWith(
    "call-g1:card",
    9,
    expect.stringContaining("I picked route 2"),
  );
});

test("hovering a suggestions row previews that candidate on the map", () => {
  snapshot.transcript = [suggestions()];
  render(<CopilotTranscript />, { wrapper });

  fireEvent.mouseEnter(screen.getByRole("button", { name: "Route 1" }));

  expect(preview.fn).toHaveBeenCalledWith(7);
});

test("the previewed row reads emphasized off the live suggest session", () => {
  // The highlight follows the SESSION's selected seed (the same value the map
  // paints from), so the emphasized row and the drawn line cannot disagree.
  uiStore.getState().openSuggest({ picking: null });
  uiStore.getState().selectSuggestionCandidate(7);
  snapshot.transcript = [suggestions()];
  render(<CopilotTranscript />, { wrapper });

  // The row the button sits in carries the edge, the way the panel's selected row does.
  expect(screen.getByRole("button", { name: "Route 1" }).closest("[data-selected]")).not.toBeNull();
  expect(screen.getByRole("button", { name: "Route 2" }).closest("[data-selected]")).toBeNull();
});

test("the picked row carries the loader while its pick applies, and the other rows go inert", () => {
  // The session with a request out is what a pick looks like from here: applyCandidate
  // raises the marker for the length of the chain, and the row the user tapped is the
  // previewed one (hover and focus both preview before the click lands).
  uiStore.getState().openSuggest({ picking: null });
  uiStore.getState().selectSuggestionCandidate(9);
  uiStore.getState().setSuggestionStatus({ kind: "generating" });
  snapshot.transcript = [suggestions()];
  render(<CopilotTranscript />, { wrapper });

  // The tapped row alone reads busy, so the loader points at the route being applied
  // rather than at the card as a whole.
  expect(screen.getByRole("button", { name: "Route 2" }).getAttribute("aria-busy")).toBe("true");

  // Every other row is inert for the duration: a second pick while the first is landing
  // would apply two routes to one itinerary.
  const other = screen.getByRole("button", { name: "Route 1" });
  expect(other.getAttribute("aria-busy")).toBeNull();
  expect(other.getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(other);
  expect(choose.fn).not.toHaveBeenCalled();

  // The footer goes with them: a regenerate mid-apply would replace the batch under
  // the pick that is still landing.
  fireEvent.click(screen.getByRole("button", { name: "Show different options" }));
  expect(send.fn).not.toHaveBeenCalled();
});

test("an idle suggest session leaves every row pickable", () => {
  // The counterpart, so the loader is asserted against a live baseline rather than
  // against a card that would have rendered inert anyway: with the session merely
  // open and nothing in flight, no row is busy and a tap goes through.
  uiStore.getState().openSuggest({ picking: null });
  uiStore.getState().selectSuggestionCandidate(9);
  snapshot.transcript = [suggestions()];
  render(<CopilotTranscript />, { wrapper });

  expect(screen.getByRole("button", { name: "Route 2" }).getAttribute("aria-busy")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Route 1" }));
  expect(choose.fn).toHaveBeenCalledWith("call-g1:card", 7, expect.stringContaining("route 1"));
});

test("a settled suggestions card is inert and keeps the pick marked", () => {
  snapshot.transcript = [suggestions({ chosenSeed: 7, settled: true })];
  render(<CopilotTranscript />, { wrapper });

  // The card stays in the history as the record of what was offered and chosen,
  // but invites nothing further: rows are inert and the caption + footer drop.
  expect(screen.queryByText("Hover to preview on the map. Pick one to start editing.")).toBeNull();
  expect(screen.queryByText("Show different options")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Route 2" }));
  expect(choose.fn).not.toHaveBeenCalled();
});

/**
 * sessionCandidate is one candidate of the live suggest session, the full shape the session
 * holds; the card reads only its seed and its pin.
 */
const sessionCandidate = (seed: number, kept: boolean): SuggestionCandidate => ({
  analysis: {
    slopeInfo: [],
    speedInfo: [],
    surfaceInfo: [],
    trailDifficultyInfo: [],
    wayTypeInfo: [],
  },
  ascentMeters: 480,
  color: "#e8590c",
  descentMeters: 480,
  distanceMeters: 12300,
  durationSeconds: 11100,
  elevation: {
    altitudeMax: 0,
    altitudeMin: 0,
    ascent: 480,
    descent: 480,
    gradientMax: 0,
    gradientMin: 0,
  },
  geometry: { coordinates: [], type: "MultiLineString" },
  kept,
  seed,
  summary: "",
});

test("the card's pins read the live suggest session and flip through the panel's pin", () => {
  // The pins are the session's own, the ones the suggestions panel shows: a pin set in either
  // place is the one the next batch keeps.
  uiStore.getState().openSuggest({ picking: null });
  uiStore
    .getState()
    .setSuggestionCandidates([sessionCandidate(7, true), sessionCandidate(9, false)], [7, 9]);
  snapshot.transcript = [suggestions()];
  render(<CopilotTranscript />, { wrapper });

  const pins = screen.getAllByRole("checkbox", { name: "Pin this route" }) as HTMLInputElement[];
  expect(pins.map((entry) => entry.checked)).toEqual([true, false]);

  fireEvent.click(pins[1] as HTMLInputElement);

  expect(pin.fn).toHaveBeenCalledWith(9);
  expect(choose.fn).not.toHaveBeenCalled();
});

test("with no suggest session open, the card's pins take no change", () => {
  // The batch on the card is not the session's, so there is nothing a pin could keep.
  snapshot.transcript = [suggestions()];
  render(<CopilotTranscript />, { wrapper });

  const pins = screen.getAllByRole("checkbox") as HTMLInputElement[];
  expect(pins.map((entry) => entry.disabled)).toEqual([true, true]);
});

test("the footer action asks for different options through the ordinary send path", () => {
  snapshot.transcript = [suggestions()];
  render(<CopilotTranscript />, { wrapper });

  fireEvent.click(screen.getByRole("button", { name: "Show different options" }));

  // The request travels the same submit path a typed message takes, so it shows
  // as the user's own bubble and the open cards settle inert.
  expect(send.fn).toHaveBeenCalledWith("Show me different route options.");
});

test("a rating after a reload is filed against the run's message, not the first on screen", () => {
  // The reload case, end to end through the panel's own wiring. A browser that
  // reconnects mid-run rebuilds no transcript (the URL carries the thread and run
  // ids, not the conversation), so the next reply is the only turn on screen while
  // being the run's sixth answer. Filed by position it would be message 0, and the
  // rating would be a verdict on an answer the reader never saw. Nothing reads that
  // table back, so the mislabel is silent.
  snapshot.runId = "run-1";
  snapshot.transcript = [
    {
      content: "Here is the next leg.",
      id: "reply-after-reload",
      messageIndex: 5,
      role: "assistant",
    },
  ];
  render(<CopilotTranscript />, { wrapper });

  fireEvent.click(screen.getByRole("button", { name: "Helpful" }));

  expect(feedback.fn).toHaveBeenCalledWith({
    body: { message_index: 5, rating: "up" },
    run_id: "run-1",
  });
});

test("a rating on a reply the run numbered no index for falls back to its position", () => {
  // A reply from a gateway that sends no index still has to be rateable. The local
  // count is right everywhere except the reload above, which is exactly what makes
  // it a sound fallback rather than a second source of truth.
  snapshot.runId = "run-1";
  snapshot.transcript = [
    { content: "First answer.", id: "reply-a", role: "assistant" },
    { content: "Second answer.", id: "reply-b", role: "assistant" },
  ];
  render(<CopilotTranscript />, { wrapper });

  fireEvent.click(screen.getAllByRole("button", { name: "Helpful" })[1] as HTMLElement);

  expect(feedback.fn).toHaveBeenCalledWith({
    body: { message_index: 1, rating: "up" },
    run_id: "run-1",
  });
});

test("a thumb pressed in one chat does not appear under another chat's reply", () => {
  // This component mounts ONCE and every AI tab renders through it, so the rating
  // state survives a tab switch. Keyed by index alone, thread B's reply at the same
  // position would wear thread A's thumb: a verdict the reader never gave, on an answer
  // they may not agree with. The write path and the display are both scoped to the run.
  snapshot.runId = "run-a";
  snapshot.transcript = [
    { content: "Answer in chat A.", id: "reply-a", messageIndex: 0, role: "assistant" },
  ];
  const view = render(<CopilotTranscript />, { wrapper });

  fireEvent.click(screen.getByRole("button", { name: "Helpful" }));
  expect(screen.getByRole("button", { name: "Helpful" }).getAttribute("aria-pressed")).toBe("true");

  // Switch tabs: same mounted component, different run, a reply at the same index.
  snapshot.runId = "run-b";
  snapshot.transcript = [
    { content: "Answer in chat B.", id: "reply-b", messageIndex: 0, role: "assistant" },
  ];
  view.rerender(<CopilotTranscript />);

  expect(screen.getByText("Answer in chat B.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Helpful" }).getAttribute("aria-pressed")).toBe(
    "false",
  );

  // And coming back shows the rating that WAS given, so the state is scoped to the run
  // rather than discarded.
  snapshot.runId = "run-a";
  snapshot.transcript = [
    { content: "Answer in chat A.", id: "reply-a", messageIndex: 0, role: "assistant" },
  ];
  view.rerender(<CopilotTranscript />);

  expect(screen.getByRole("button", { name: "Helpful" }).getAttribute("aria-pressed")).toBe("true");
});
