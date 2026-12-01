// @vitest-environment happy-dom

import { MantineProvider, rem } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import type { QuestionEntry, SuggestionsEntry, TranscriptEntry } from "@mountaya/elements/agent";
import type { UnitFormatOptions } from "@mountaya/elements/profile";

import { SWATCH_SIZE } from "../../rules/sizing.js";
import {
  ChatTranscript,
  type QuestionsSlotProps,
  type SuggestionsSlotProps,
} from "./ChatTranscript.js";

/** Refuses anything but `false`, so a probe that stopped being false fails to compile. */
const refuted = <T extends false>(_probe: T): void => {};

/** Requires `true`, so a positive control cannot go vacuous. */
const held = <T extends true>(_probe: T): void => {};

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

// The suggestions card's cost IS its Intl work: three formats per candidate row.
// Counting the calls counts the card's renders, at the exact place a lost memo
// would be paid for. The real formatters still run, so the rows render for real.
const formats = vi.hoisted(() => ({ distance: vi.fn() }));

vi.mock("@mountaya/elements/profile", async () => {
  const actual = await vi.importActual<typeof import("@mountaya/elements/profile")>(
    "@mountaya/elements/profile",
  );

  return {
    ...actual,
    formatDistance: (meters: number, options: UnitFormatOptions) => {
      formats.distance();

      return actual.formatDistance(meters, options);
    },
  };
});

// The elements' reading of the build, behind a holder a case sets. The transcript asks that rule
// whether a developer reads the page and keeps no reading of its own, so a case that states the
// answer here decides what an unslotted turn does. Unset, the rule answers for itself.
const developerPage = vi.hoisted(() => ({ current: undefined as boolean | undefined }));

vi.mock("@mountaya/elements", async (importOriginal) => {
  const elements = await importOriginal<typeof import("@mountaya/elements")>();

  return {
    ...elements,
    inDevelopment: () => developerPage.current ?? elements.inDevelopment(),
  };
});

// The question card renders no metrics, so its render is counted at the one glyph
// a settled card draws: the check beside the option the user picked. The thumbs pair
// is counted the same way, at its own glyph: it is the turn body mounted under every
// settled reply, and each mount carries two floating-ui-backed tooltips.
const glyphs = vi.hoisted(() => ({ check: vi.fn(), thumbsUp: vi.fn() }));

// Counted at the seam every studio surface draws through rather than at a glyph package:
// the transcript asks for a ROLE, and the set that answers is a provider the host installs.
vi.mock("../../internal/components/Glyph.js", async () => {
  const actual = await vi.importActual<typeof import("../../internal/components/Glyph.js")>(
    "../../internal/components/Glyph.js",
  );

  return {
    ...actual,
    Glyph: ({ name }: { name: string }) => {
      if (name === "check") {
        glyphs.check();
      }

      if (name === "feedback-positive") {
        glyphs.thumbsUp();
      }

      return null;
    },
  };
});

// The error turn is counted at the alert it draws: a turn the stream does not touch renders it
// once, however many tokens the streaming reply below it commits.
const alerts = vi.hoisted(() => ({ error: vi.fn() }));

vi.mock("../../primitives/components/ErrorAlert.js", async () => {
  const actual = await vi.importActual<typeof import("../../primitives/components/ErrorAlert.js")>(
    "../../primitives/components/ErrorAlert.js",
  );

  return {
    ...actual,
    ErrorAlert: (props: Parameters<typeof actual.ErrorAlert>[0]) => {
      alerts.error();

      return actual.ErrorAlert(props);
    },
  };
});

// Mantine 9 reads matchMedia + ResizeObserver on mount under happy-dom, which ships
// neither, and the transcript's ScrollArea needs both.
beforeEach(() => {
  alerts.error.mockClear();
  formats.distance.mockClear();
  glyphs.check.mockClear();
  glyphs.thumbsUp.mockClear();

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
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  developerPage.current = undefined;
});

// Built once: a fresh i18n instance per render would push a new context value on
// every re-render and re-render every card through the context, which is not what
// these tests are measuring.

const Providers = ({ children }: { children: ReactNode }) => (
  <MountayaElementsProvider>
    <MantineProvider>{children}</MantineProvider>
  </MountayaElementsProvider>
);

/**
 * unitFormat is one stable reader unit format, declared once so a re-render hands
 * the cards the same reference, the identity useStudioUnits memoizes for.
 */
const unitFormat: UnitFormatOptions = {
  language: "en",
  length: "metric",
  pace: "per-time",
  slope: "degrees",
  temperature: "celsius",
};

/**
 * inert stands in for a slot handler a test does not drive. It is module-level so a
 * re-render hands the slot the same reference, which is the condition the latched
 * slot context (and therefore each card's memo) holds under.
 */
const inert = () => undefined;

/** settledSuggestions is one decided route-candidate batch: three rows, one picked. */
const settledSuggestions: SuggestionsEntry = {
  candidates: [
    { ascentMeters: 800, color: "#1c7ed6", distanceMeters: 12000, durationSeconds: 5400, seed: 1 },
    { ascentMeters: 400, color: "#e8590c", distanceMeters: 9000, durationSeconds: 4200, seed: 2 },
    { ascentMeters: 0, color: "#2f9e44", distanceMeters: 6000, durationSeconds: 3000, seed: 3 },
  ],
  chosenSeed: 1,
  id: "suggestions-1",
  role: "suggestions",
  settled: true,
};

/** settledQuestion is one answered structured question, its pick marked. */
const settledQuestion: QuestionEntry = {
  id: "question-1",
  options: [
    { description: null, label: "On foot" },
    { description: null, label: "By bike" },
  ],
  question: "How are you travelling?",
  role: "question",
  selected: "On foot",
  settled: true,
};

// One of every turn kind the transcript renders, so the live-region count below is
// taken over the whole grammar rather than a convenient subset.
const ENTRIES: TranscriptEntry[] = [
  { content: "Suggest me three loops.", id: "ask-1", role: "user" },
  settledQuestion,
  settledSuggestions,
  { content: "Here are three options.", id: "reply-1", role: "assistant" },
  { id: "warning-2", lines: ["The ascent target is unverified."], role: "warning" },
  { content: "The provider is overloaded.", id: "error-1", role: "error" },
];

/**
 * noPins is a live suggest session holding no candidate, declared once so a re-render hands the
 * suggestions slot the same reference.
 */
const noPins: ReadonlyMap<number, boolean> = new Map();

/**
 * suggestionsSlot mounts the route-suggestion capability, taking only the handlers a test drives;
 * the rest ride {@link inert}, so a re-render hands the card the same references throughout.
 */
const suggestionsSlot = (onSelect: () => void, onPreview: () => void = inert) => (
  <ChatTranscript.Suggestions
    onPreview={onPreview}
    onRequestMore={inert}
    onSelect={onSelect}
    onToggle={inert}
    pins={noPins}
    previewedSeed={null}
    staging={false}
    unitFormat={unitFormat}
  />
);

/**
 * transcript renders the shared view over the settled conversation above, mounting a
 * slot for every turn kind that conversation carries. Every value is a module-level
 * constant or a caller-owned callback, so a re-render hands the cards byte-identical
 * props: the condition their memoization is claimed for.
 */
const transcript = (onSelect: () => void, onAnswer: () => void) => (
  <Providers>
    <ChatTranscript entries={ENTRIES} running={false}>
      <ChatTranscript.Questions onAnswer={onAnswer} />
      {suggestionsSlot(onSelect)}
    </ChatTranscript>
  </Providers>
);

test("a settled suggestions card re-formats nothing when the transcript re-renders", () => {
  // The transcript re-renders on every committed token of a streaming reply. An
  // unmemoized card would re-run three Intl formats per candidate row each time,
  // for a batch whose numbers were decided turns ago.
  const onSelect = vi.fn();
  const onAnswer = vi.fn();
  const { rerender } = render(transcript(onSelect, onAnswer));

  const afterMount = formats.distance.mock.calls.length;
  expect(afterMount, "the card formatted no distances at all").toBe(
    settledSuggestions.candidates.length,
  );

  rerender(transcript(onSelect, onAnswer));
  rerender(transcript(onSelect, onAnswer));

  expect(formats.distance.mock.calls.length).toBe(afterMount);
});

test("a settled question card is not rebuilt when the transcript re-renders", () => {
  const onSelect = vi.fn();
  const onAnswer = vi.fn();
  const { rerender } = render(transcript(onSelect, onAnswer));

  // Two checks on mount: the answered option, and the chosen suggestion row.
  const afterMount = glyphs.check.mock.calls.length;
  expect(afterMount).toBe(2);

  rerender(transcript(onSelect, onAnswer));

  expect(glyphs.check.mock.calls.length).toBe(afterMount);
});

/**
 * SlottedParent owns the transcript the way a store-connected wrapper does: its own
 * state changes for reasons the conversation knows nothing about, and each commit
 * rebuilds the slot ELEMENTS while their values stay identical.
 */
const SlottedParent = ({ onAnswer, onSelect }: { onAnswer: () => void; onSelect: () => void }) => {
  const [commits, setCommits] = useState(0);

  return (
    <Providers>
      <button onClick={() => setCommits(commits + 1)} type="button">
        commit
      </button>
      <ChatTranscript entries={ENTRIES} running={false}>
        <ChatTranscript.Questions onAnswer={onAnswer} />
        {suggestionsSlot(onSelect)}
      </ChatTranscript>
    </Providers>
  );
};

test("a parent commit with unchanged slots rebuilds no turn in the transcript", () => {
  // JSX rebuilds each slot's props object on every commit of the surface that owns
  // the transcript, so publishing one straight into context would hand every card a
  // new context value per streamed token, and a context change re-renders a consumer
  // that React.memo would otherwise have held on its props. The slots are latched on
  // their own values for exactly this: the cards' memos have to survive the
  // indirection, or the latch buys nothing.
  const onAnswer = vi.fn();
  const onSelect = vi.fn();
  render(<SlottedParent onAnswer={onAnswer} onSelect={onSelect} />);

  const formatted = formats.distance.mock.calls.length;
  const checks = glyphs.check.mock.calls.length;
  expect(formatted).toBe(settledSuggestions.candidates.length);
  expect(checks).toBe(2);

  const commit = screen.getByRole("button", { name: "commit" });
  fireEvent.click(commit);
  fireEvent.click(commit);

  expect(formats.distance.mock.calls.length).toBe(formatted);
  expect(glyphs.check.mock.calls.length).toBe(checks);
});

test("a turn kind the surface mounted no slot for is refused in development", () => {
  // The contract this shape exists for. A question turn on a surface that passes no answer
  // handler renders the card READ-ONLY under a branching card: the options draw, the taps do
  // nothing, and nothing says so. It is a wiring mistake, so it reads as one.
  expect(() =>
    render(
      <Providers>
        <ChatTranscript entries={[settledQuestion]} running={false} />
      </Providers>,
    ),
  ).toThrow(/ChatTranscript\.Questions/);
});

test("in production the unslotted turn drops out and the conversation stands", () => {
  // A throw in the browser would trade one missing card for a blanked conversation:
  // the studio mounts every chat surface inside StudioSectionBoundary, so the panel
  // would fall back to its retry card and take the reader's answer with it. Dropping
  // the one turn nothing can render is the smaller failure, and the only one the
  // reader could not already see coming.
  // The elements' rule reads `process.env.NODE_ENV`, so this is what a production build looks
  // like to it. `vi.stubEnv` writes the same object the rule reads.
  vi.stubEnv("NODE_ENV", "production");

  render(
    <Providers>
      <ChatTranscript
        entries={[
          { content: "Suggest me three loops.", id: "ask-1", role: "user" },
          settledQuestion,
          { content: "The provider is overloaded.", id: "error-1", role: "error" },
        ]}
        running={false}
      />
    </Providers>,
  );

  expect(screen.queryByText("How are you travelling?")).toBeNull();
  expect(screen.getByText("Suggest me three loops.")).not.toBeNull();
  expect(screen.getByText("The provider is overloaded.")).not.toBeNull();
});

test("the unslotted turn asks the elements' reading of the build, and no reading of its own", () => {
  // The suite runs under a mode that is not production, so a reading kept in this module would
  // refuse the turn. The elements' rule says a visitor reads the page: the turn drops.
  developerPage.current = false;

  render(
    <Providers>
      <ChatTranscript
        entries={[
          { content: "Suggest me three loops.", id: "ask-1", role: "user" },
          settledQuestion,
        ]}
        running={false}
      />
    </Providers>,
  );

  expect(screen.queryByText("How are you travelling?")).toBeNull();
  expect(screen.getByText("Suggest me three loops.")).not.toBeNull();

  cleanup();

  // The other way round: the mode reads production, and the rule says a developer reads the page.
  vi.stubEnv("NODE_ENV", "production");
  developerPage.current = true;

  expect(() =>
    render(
      <Providers>
        <ChatTranscript entries={[settledQuestion]} running={false} />
      </Providers>,
    ),
  ).toThrow(/ChatTranscript\.Questions/);
});

test("a slot refuses a prop belonging to another capability", () => {
  // A slot's props ARE its capability, so a handler from a different turn kind is not
  // an extra option on this one: accepting it is how a component with a prop for every
  // turn kind starts. A question option is words: there is no route behind it to stage.
  const onAnswer = vi.fn();

  // Stated as the claim rather than as a suppressed attribute. A suppression on a JSX prop
  // says only that something on that line does not type-check, which is also what a renamed
  // slot or a mistyped handler would say; the pair below says WHICH prop belongs where, and
  // the controls are what keep an empty props interface from refuting everything.
  held<"onAnswer" extends keyof QuestionsSlotProps ? true : false>(true);
  held<"onSelect" extends keyof SuggestionsSlotProps ? true : false>(true);
  refuted<"onSelect" extends keyof QuestionsSlotProps ? true : false>(false);

  render(
    <Providers>
      <ChatTranscript entries={[settledQuestion]} running={false}>
        <ChatTranscript.Questions onAnswer={onAnswer} />
      </ChatTranscript>
    </Providers>,
  );

  expect(screen.getByText("How are you travelling?")).not.toBeNull();
});

test("the conversation declares exactly one live region", () => {
  // Nested live regions announce twice, or garble the pair into one run-on
  // utterance. The scroller's log covers every turn as an addition, so no card
  // inside it declares a region of its own.
  const { container } = render(
    <Providers>
      <ChatTranscript entries={ENTRIES} running>
        <ChatTranscript.Questions onAnswer={inert} />
        {suggestionsSlot(inert)}
        <ChatTranscript.Confirmations
          onResolve={vi.fn()}
          pending={{ name: "studio.itinerary.delete", summary: null }}
        />
      </ChatTranscript>
    </Providers>,
  );

  const live = container.querySelectorAll("[aria-live]");
  expect(live.length).toBe(1);
  expect(live[0]?.getAttribute("role")).toBe("log");
});

test("a rating after a reload names the run's index, not the restarted local count", () => {
  // A reload mid-run rebuilds no transcript (the URL carries the thread and run ids
  // and nothing else), so the next reply is the only one on screen. Counted locally
  // it is message 0, while in the run's conversation it is the sixth answer, and a
  // rating filed as 0 is a verdict on an answer the reader never saw. Nothing reads
  // that table back, so the mislabel is silent. The number rides on the turn itself,
  // set when the run's `message` event completed the reply.
  const onRate = vi.fn();
  render(
    <Providers>
      <ChatTranscript
        entries={[
          {
            content: "Here is the next leg.",
            id: "reply-after-reload",
            messageIndex: 5,
            role: "assistant",
          },
        ]}
        running={false}
      >
        <ChatTranscript.Feedback onRate={onRate} ratings={{ 5: "down" }} />
      </ChatTranscript>
    </Providers>,
  );

  // The already-recorded rating is read at the run's index too, or the thumb would
  // render unset for a message the reader has already rated.
  expect(screen.getByRole("button", { name: "Not helpful" }).getAttribute("aria-pressed")).toBe(
    "true",
  );

  fireEvent.click(screen.getByRole("button", { name: "Helpful" }));

  expect(onRate).toHaveBeenCalledWith(5, "up");
});

test("a reply carrying no index of its own falls back to the local count", () => {
  // A turn is numbered when its `message` event completes it, so a reply still
  // accumulating tokens carries nothing yet and has to stay rateable the moment it
  // settles. The local count is wrong after a reload and right in the common case,
  // which is exactly what a fallback is for.
  const onRate = vi.fn();
  render(
    <Providers>
      <ChatTranscript
        entries={[
          { content: "First answer.", id: "reply-a", role: "assistant" },
          { content: "Second answer.", id: "reply-b", role: "assistant" },
        ]}
        running={false}
      >
        <ChatTranscript.Feedback onRate={onRate} ratings={{}} />
      </ChatTranscript>
    </Providers>,
  );

  fireEvent.click(screen.getAllByRole("button", { name: "Helpful" })[1] as HTMLElement);

  expect(onRate).toHaveBeenCalledWith(1, "up");
});

/**
 * ratings is one empty rating table, declared once so a re-render hands the feedback
 * slot the same reference.
 */
const ratings: Readonly<Record<number, "up" | "down">> = {};

/**
 * ratedTranscript renders the shared view with feedback wired, over a conversation
 * whose entries are a module-level constant, so a re-render hands every turn body
 * byte-identical props: the condition their memoization is claimed for.
 */
const ratedTranscript = (onRate: () => void) => (
  <Providers>
    <ChatTranscript entries={ENTRIES} running={false}>
      <ChatTranscript.Questions onAnswer={inert} />
      {suggestionsSlot(inert)}
      <ChatTranscript.Feedback onRate={onRate} ratings={ratings} />
    </ChatTranscript>
  </Providers>
);

test("the thumbs under a settled reply are not rebuilt when the transcript re-renders", () => {
  // This pair is mounted under every settled reply in the conversation and each mount
  // carries two floating-ui-backed tooltips, so without the memo one committed token
  // re-renders both of them for every earlier answer. The memo only holds because the
  // reply's index rides as a prop: an arrow closing over it at the call site would be a
  // fresh identity per render and defeat it, and so would a slot that rebuilt its handler.
  const onRate = vi.fn();
  const { rerender } = render(ratedTranscript(onRate));

  const afterMount = glyphs.thumbsUp.mock.calls.length;
  expect(afterMount, "no thumbs rendered at all").toBe(1);

  rerender(ratedTranscript(onRate));
  rerender(ratedTranscript(onRate));

  expect(glyphs.thumbsUp.mock.calls.length).toBe(afterMount);
});

test("a settled card's options stay reachable by keyboard and refuse a second answer", () => {
  // The button the user activates settles the card under their own focus. Natively
  // disabled, it would drop that focus to <body> and take the settled card out of the
  // tab order with it, so the record of what was asked and chosen could no longer be
  // read back. It reports inertness instead, and the press guard is what refuses the
  // second answer.
  const onAnswer = vi.fn();
  render(
    <Providers>
      <ChatTranscript entries={[settledQuestion]} running={false}>
        <ChatTranscript.Questions onAnswer={onAnswer} />
      </ChatTranscript>
    </Providers>,
  );

  const option = screen.getByRole("button", { name: /On foot/ }) as HTMLButtonElement;
  expect(option.disabled).toBe(false);
  expect(option.getAttribute("aria-disabled")).toBe("true");
  expect(option.hasAttribute("data-disabled")).toBe(true);

  fireEvent.click(option);

  expect(onAnswer).not.toHaveBeenCalled();
});

test("a decided suggestions row neither re-stages its route nor previews it again", () => {
  // Same trade as the question card, plus the hover preview: a settled batch that
  // still painted routes on the map on mouseover would drive the map off a decision
  // taken turns ago.
  const onSelect = vi.fn();
  const onPreview = vi.fn();
  render(
    <Providers>
      <ChatTranscript entries={[settledSuggestions]} running={false}>
        {suggestionsSlot(onSelect, onPreview)}
      </ChatTranscript>
    </Providers>,
  );

  const row = screen.getByRole("button", { name: "Route 2" }) as HTMLButtonElement;
  expect(row.disabled).toBe(false);
  expect(row.getAttribute("aria-disabled")).toBe("true");

  // mouseOver, not mouseEnter: React synthesizes onMouseEnter off the delegated
  // mouseover, and a directly dispatched non-bubbling mouseenter never reaches it.
  fireEvent.mouseOver(row);
  fireEvent.click(row);

  expect(onPreview).not.toHaveBeenCalled();
  expect(onSelect).not.toHaveBeenCalled();
});

/** openSuggestions is the batch above before any pick: the card a reader can still act on. */
const openSuggestions: SuggestionsEntry = {
  ...settledSuggestions,
  chosenSeed: null,
  id: "suggestions-open",
  settled: false,
};

/** openCard renders an open suggestions card, its slot overridden where a case drives it. */
const openCard = (overrides: Partial<SuggestionsSlotProps> = {}) =>
  render(
    <Providers>
      <ChatTranscript entries={[openSuggestions]} running={false}>
        <ChatTranscript.Suggestions
          onPreview={inert}
          onRequestMore={inert}
          onSelect={inert}
          onToggle={inert}
          pins={noPins}
          previewedSeed={null}
          staging={false}
          unitFormat={unitFormat}
          {...overrides}
        />
      </ChatTranscript>
    </Providers>,
  );

/** rowOf is the row a candidate's metric line sits in, by the line's accessible name. */
const rowOf = (name: string): HTMLElement => {
  const row = screen.getByRole("button", { name }).closest<HTMLElement>(".mantine-Group-root");
  if (row === null) {
    throw new Error(`no row holds ${name}`);
  }

  return row;
};

test("a suggestions card offers its candidates in the suggestions panel's frame and row", () => {
  // The panel and the conversation offer the same candidates, so they draw them through one
  // frame and one row: the dimmed label with the hint behind its info mark, the count, and a
  // bordered box with one row per candidate, each anchored by the editor rows' swatch.
  const { container } = openCard();

  expect(screen.getByText("Suggested routes")).not.toBeNull();
  expect(screen.getByText("3")).not.toBeNull();
  expect(
    screen.getByRole("img", { name: "Pin up to three to carry them into the next set." }),
  ).not.toBeNull();
  // The hint rides the tooltip, never a line of the card's chrome.
  expect(screen.queryByText("Pin up to three to carry them into the next set.")).toBeNull();

  const box = container.querySelector(".mtya-suggestion-list-box") as HTMLElement;
  expect(box.children).toHaveLength(openSuggestions.candidates.length);

  const swatches = [...box.querySelectorAll<HTMLElement>(".mantine-ColorSwatch-root")];
  expect(swatches).toHaveLength(openSuggestions.candidates.length);
  for (const swatch of swatches) {
    expect(swatch.style.getPropertyValue("--cs-size")).toBe(rem(SWATCH_SIZE));
  }
});

test("the previewed row takes the selected edge and bolder metrics, and only that row", () => {
  openCard({ previewedSeed: 2 });

  expect(rowOf("Route 2").hasAttribute("data-selected")).toBe(true);
  expect(rowOf("Route 1").hasAttribute("data-selected")).toBe(false);
  // The metric line reads bolder on the selected row, the panel's emphasis.
  const metric = rowOf("Route 2").querySelector<HTMLElement>(".mantine-Text-root");
  expect(metric?.style.fontWeight).toBe("600");
});

test("hovering or focusing a row previews it, and a click on its metric line picks it", () => {
  const onPreview = vi.fn();
  const onSelect = vi.fn();
  openCard({ onPreview, onSelect });

  // mouseOver, not mouseEnter: React synthesizes onMouseEnter off the delegated mouseover.
  fireEvent.mouseOver(screen.getByRole("button", { name: "Route 2" }));
  expect(onPreview).toHaveBeenLastCalledWith(2);

  fireEvent.focusIn(screen.getByRole("button", { name: "Route 3" }));
  expect(onPreview).toHaveBeenLastCalledWith(3);

  // The conversation has no footer to commit from, so the click is the pick, carrying the
  // label the reply will read back.
  fireEvent.click(screen.getByRole("button", { name: "Route 1" }));
  expect(onSelect).toHaveBeenCalledWith(
    "suggestions-open",
    1,
    expect.stringContaining("I picked route 1"),
  );
});

test("an open card pins through its slot, off the pins the live session holds", () => {
  const onSelect = vi.fn();
  const onToggle = vi.fn();
  openCard({
    onSelect,
    onToggle,
    pins: new Map([
      [1, true],
      [2, false],
      [3, false],
    ]),
  });

  const pins = screen.getAllByRole("checkbox", { name: "Pin this route" }) as HTMLInputElement[];
  expect(pins.map((pin) => pin.checked)).toEqual([true, false, false]);

  fireEvent.click(pins[1] as HTMLInputElement);

  // Pinning is not picking: the pin is a sibling of the metric line, so its click reaches
  // the pin alone.
  expect(onToggle).toHaveBeenCalledWith(2);
  expect(onSelect).not.toHaveBeenCalled();
});

test("focusing a pin previews nothing", () => {
  const onPreview = vi.fn();
  openCard({ onPreview, pins: new Map([[2, false]]) });

  // Focus bubbles to the row, which previews on focus; a Tab onto the pin must not repaint
  // the map with a route the reader only meant to pin.
  fireEvent.focusIn(screen.getAllByRole("checkbox")[1] as HTMLElement);

  expect(onPreview).not.toHaveBeenCalled();
});

test("an unpinned pin is held once the session keeps a full set, and a pinned one stays free", () => {
  // Seed 9 is pinned in the session but not on this card: the cap counts the session's pins.
  openCard({
    pins: new Map([
      [1, true],
      [2, true],
      [3, false],
      [9, true],
    ]),
  });

  const pins = screen.getAllByRole("checkbox") as HTMLInputElement[];
  expect(pins.map((pin) => pin.disabled)).toEqual([false, false, true]);
});

test("a row of a batch the live session no longer holds takes no pin change", () => {
  // The session moved on (a regenerate in the panel, a discard): only seed 1 is still in it.
  openCard({ pins: new Map([[1, false]]) });

  const pins = screen.getAllByRole("checkbox") as HTMLInputElement[];
  expect(pins.map((pin) => pin.disabled)).toEqual([false, true, true]);
});

test("a settled card drops its pins, keeps its pick singled out and dims the rest", () => {
  render(
    <Providers>
      <ChatTranscript entries={[settledSuggestions]} running={false}>
        {suggestionsSlot(inert)}
      </ChatTranscript>
    </Providers>,
  );

  expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
  // The check marks the pick in place of the pin.
  expect(glyphs.check).toHaveBeenCalledTimes(1);

  expect(rowOf("Route 1").hasAttribute("data-selected")).toBe(true);
  expect(rowOf("Route 2").hasAttribute("data-selected")).toBe(false);
  for (const name of ["Route 1", "Route 2", "Route 3"]) {
    expect(rowOf(name).hasAttribute("data-inert")).toBe(true);
  }

  // The caption and the request for more belong to an open card.
  expect(screen.queryByText("Show different options")).toBeNull();
});

test("deciding an approval returns focus to the conversation", () => {
  // The decision unmounts the card the reader's focus is sitting on (the Deny button
  // it focused on mount), and a removed element takes its focus to <body>, stranding a
  // keyboard user at the top of the document. The log region is where the run's
  // response to the decision arrives, so that is where focus goes.
  const onResolve = vi.fn();
  const { container } = render(
    <Providers>
      <ChatTranscript entries={ENTRIES} running={false}>
        <ChatTranscript.Questions onAnswer={inert} />
        {suggestionsSlot(inert)}
        <ChatTranscript.Confirmations
          onResolve={onResolve}
          pending={{ name: "studio.itinerary.delete", summary: null }}
        />
      </ChatTranscript>
    </Providers>,
  );

  fireEvent.click(screen.getByRole("button", { name: "Deny" }));

  expect(onResolve).toHaveBeenCalledWith(false);
  expect(document.activeElement).toBe(container.querySelector('[role="log"]'));
});

test("the live region announces additions, and holds while the reply streams", () => {
  // `additions text` would make every token mutation an announceable change: the reader
  // would hear the answer re-read at itself, word by word, as it arrived. The busy flag
  // carries the reply-complete boundary instead: assistive tech defers while it is
  // set and speaks once it clears.
  const { container, rerender } = render(
    <Providers>
      <ChatTranscript entries={ENTRIES} running>
        <ChatTranscript.Questions onAnswer={inert} />
        {suggestionsSlot(inert)}
      </ChatTranscript>
    </Providers>,
  );

  const log = container.querySelector('[role="log"]');
  expect(log?.getAttribute("aria-relevant")).toBe("additions");
  expect(log?.getAttribute("aria-busy")).toBe("true");

  rerender(
    <Providers>
      <ChatTranscript entries={ENTRIES} running={false}>
        <ChatTranscript.Questions onAnswer={inert} />
        {suggestionsSlot(inert)}
      </ChatTranscript>
    </Providers>,
  );

  expect(container.querySelector('[role="log"]')?.getAttribute("aria-busy")).toBe("false");
});

test("repeated warning lines each render their own row", () => {
  // The wire array is carried verbatim, so two retrieved skills promising the same
  // criterion produce the same sentence twice. Keyed by the sentence, the second
  // row would collide with the first and never render.
  const repeated = "The workspace has no data backing this claim.";
  render(
    <Providers>
      <ChatTranscript
        entries={[{ id: "warning-1", lines: [repeated, repeated], role: "warning" }]}
        running={false}
      />
    </Providers>,
  );

  expect(screen.getAllByText(repeated)).toHaveLength(2);
});

test("a streaming reply reads the conversation's height at most once per frame", () => {
  // Every committed token grows the reply, and following it to the bottom reads the scroller's
  // height. Read in the commit, each read forces a layout of the whole panel, and a fast stream
  // commits more than once a frame. Read in the frame, the reads fold into one, before the paint
  // that shows the new line, so the reply never settles a frame low and then jumps.
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.push(callback);

    return frames.length;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {});
  const runFrame = () => {
    for (const frame of frames.splice(0)) {
      frame(0);
    }
  };

  let reads = 0;
  const height = vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(function (
    this: Element,
  ) {
    if (this.classList.contains("mantine-ScrollArea-viewport")) {
      reads += 1;
    }

    return 2_000;
  });
  const offsets: number[] = [];
  const scrolled = vi.spyOn(Element.prototype, "scrollTop", "set").mockImplementation(function (
    this: Element,
    value: number,
  ) {
    if (this.classList.contains("mantine-ScrollArea-viewport")) {
      offsets.push(value);
    }
  });

  const view = (reply: string) => (
    <Providers>
      <ChatTranscript
        entries={[
          { content: "Suggest me three loops.", id: "ask-1", role: "user" },
          { content: reply, id: "reply-1", role: "assistant" },
        ]}
        running
      />
    </Providers>
  );

  let reply = "Here";
  const { rerender } = render(view(reply));
  runFrame();
  reads = 0;
  offsets.length = 0;

  // Ten tokens commit inside one frame.
  for (let token = 0; token < 10; token += 1) {
    reply += " are";
    rerender(view(reply));
  }
  runFrame();

  expect(reads, `${reads} height reads in one frame`).toBeLessThanOrEqual(1);
  // And the reader, pinned at the bottom, is still taken to the newest line.
  expect(offsets).toEqual([2_000]);
  expect(height).toHaveBeenCalled();
  expect(scrolled).toHaveBeenCalled();
});

test("a scroll event between a grown reply's commit and its frame leaves the reader following it", () => {
  // The browser dispatches the scroll event the last follow's own write queued in the frame's
  // scroll steps, before that frame's follow runs, so the event measures a reply that grew since
  // the follow rather than a reader who moved. Read as the reader's scroll, it unpins the
  // transcript whenever a reply grows past the pin's threshold within a frame (a paragraph, a
  // list item), and a streaming reply stops following in the middle of the stream.
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.push(callback);

    return frames.length;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {});
  const runFrame = () => {
    for (const frame of frames.splice(0)) {
      frame(0);
    }
  };

  // A viewport a hundred pixels tall over content `contentHeight` tall, whose offset clamps as a
  // browser's does.
  let contentHeight = 500;
  let top = 0;
  const isViewport = (element: Element) =>
    element.classList.contains("mantine-ScrollArea-viewport");
  vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(function (this: Element) {
    return isViewport(this) ? contentHeight : 0;
  });
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    return isViewport(this) ? 100 : 0;
  });
  vi.spyOn(Element.prototype, "scrollTop", "get").mockImplementation(function (this: Element) {
    return isViewport(this) ? top : 0;
  });
  vi.spyOn(Element.prototype, "scrollTop", "set").mockImplementation(function (
    this: Element,
    value: number,
  ) {
    if (isViewport(this)) {
      top = Math.max(0, Math.min(value, contentHeight - 100));
    }
  });

  const view = (reply: string) => (
    <Providers>
      <ChatTranscript
        entries={[
          { content: "Suggest me three loops.", id: "ask-1", role: "user" },
          { content: reply, id: "reply-1", role: "assistant" },
        ]}
        running
      />
    </Providers>
  );

  const { container, rerender } = render(view("Here are three loops."));
  runFrame();
  expect(top).toBe(400);

  // A new paragraph grows the reply by more than the pin's threshold, and the scroll event
  // arrives between its commit and the frame that follows it.
  contentHeight = 540;
  rerender(view("Here are three loops.\n\nThe first circles the lake."));
  const viewport = container.querySelector(".mantine-ScrollArea-viewport");
  expect(viewport).not.toBeNull();
  fireEvent.scroll(viewport ?? container);
  runFrame();

  expect(top).toBe(440);

  // And a reader who does scroll up is still left where they are.
  top = 200;
  fireEvent.scroll(viewport ?? container);
  contentHeight = 600;
  rerender(view("Here are three loops.\n\nThe first circles the lake.\n\nThe second climbs."));
  runFrame();

  expect(top).toBe(200);
});

test("a settled reply keeps its thumbs, inert, while the next run thinks", () => {
  // Between the reader's next message and the first token of the reply to it, the last reply
  // on screen is the settled one before: its thumbs stay where they are rather than leave and
  // come back once the new reply starts.
  render(
    <Providers>
      <ChatTranscript
        entries={[
          { content: "Suggest a loop.", id: "ask-1", role: "user" },
          { content: "Here is one.", id: "reply-1", messageIndex: 0, role: "assistant" },
          { content: "Make it shorter.", id: "ask-2", role: "user" },
        ]}
        running
      >
        <ChatTranscript.Feedback onRate={inert} ratings={ratings} />
      </ChatTranscript>
    </Providers>,
  );

  const thumbs = screen.getAllByRole("button", { name: "Helpful" });
  expect(thumbs).toHaveLength(1);
  expect((thumbs[0] as HTMLButtonElement).disabled).toBe(true);
});

/** The turns ahead of a streaming reply, the same objects on every commit of the stream. */
const AHEAD_OF_STREAM: readonly TranscriptEntry[] = [
  { content: "Suggest a loop.", id: "ask-1", role: "user" },
  { content: "The provider is overloaded.", id: "error-1", role: "error" },
  { content: "Try again.", id: "ask-2", role: "user" },
];

/** streamed renders the conversation with its reply streamed up to `content`. */
const streamed = (content: string) => (
  <Providers>
    <ChatTranscript
      entries={[...AHEAD_OF_STREAM, { content, id: "reply-1", role: "assistant" }]}
      running
    />
  </Providers>
);

test("a token on the streaming reply re-renders no other turn", () => {
  const { rerender } = render(streamed("Here"));
  const afterMount = alerts.error.mock.calls.length;
  expect(afterMount, "no error turn rendered at all").toBeGreaterThan(0);

  rerender(streamed("Here is"));
  rerender(streamed("Here is one"));

  expect(alerts.error.mock.calls.length).toBe(afterMount);
});
