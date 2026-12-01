// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import type { MapLanguage } from "@mountaya/elements/style";

import { elementTranslations, studioTranslations } from "../../../test/studioLanguages.js";
import { StudioProvider } from "../../headless/providers/studio.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

// The composer's Stop dispatches stopActive from the threads provider; spy on it.
const stop = vi.hoisted(() => ({ fn: vi.fn() }));
vi.mock("./AgentThreadsProvider.js", () => ({ useAgentThreads: () => ({ stopActive: stop.fn }) }));

// The transcript reads the threads store; it is stubbed out, since this suite is about the
// composer's send/stop morph and Enter behaviour, not the conversation body. The
// stub counts its renders, which is what proves a keystroke stops at the input.
const transcriptRenders = vi.hoisted(() => ({ count: 0 }));
vi.mock("../components/CopilotTranscript.js", () => ({
  CopilotTranscript: () => {
    transcriptRenders.count += 1;

    return null;
  },
}));

beforeEach(() => {
  stop.fn = vi.fn();
  transcriptRenders.count = 0;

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

afterEach(() => vi.unstubAllGlobals());

// The autosize prompt textarea subscribes to FontFaceSet "loadingdone" on mount;
// happy-dom omits document.fonts, so provide an EventTarget covering add/remove.
Object.defineProperty(document, "fonts", { configurable: true, value: new EventTarget() });

const { PromptPanelConversation, PromptPanelProvider, usePromptPanel } =
  await import("./PromptPanelConversation.js");

/**
 * renderComposer mounts the conversation body with a supplied panel context so a
 * test can drive the `running` flag and spy on the bound onSend. It returns the
 * onSend spy for the send-path assertions. The draft belongs to the composer, so a
 * test types into the textarea rather than seeding it from above.
 */
const renderComposer = (options: {
  /**
   * The language BOTH providers select. Narrowed to the elements' own union rather than
   * left a plain string: a locale neither bundle carries has to fail here rather than
   * silently render English.
   */
  locale?: MapLanguage;
  onSend?: (message: string) => void;
  placeholder?: string;
  running?: boolean;
}) => {
  const onSend = options.onSend ?? vi.fn();
  const value = {
    onSend,
    // The panel resolves the resource-specific composer placeholder and threads it
    // through this context; default to the itinerary example the composer helper reads.
    placeholder: options.placeholder ?? "Add 600 m of ascent and keep the route in the shade",
    running: options.running ?? false,
  };

  render(
    <MantineProvider>
      {/* The composer reads the studio's published strings, which resolve through the STUDIO
          provider's own language, so a French case selects it there. The elements' provider
          selects the same one, because a composer sitting in a French studio over an English
          map would be reporting a bug rather than a choice. */}
      <MountayaElementsProvider
        language={options.locale ?? "en"}
        translations={elementTranslations}
      >
        <StudioProvider i18n={{ language: options.locale ?? "en", studioTranslations }}>
          <PromptPanelProvider value={value}>
            <PromptPanelConversation />
          </PromptPanelProvider>
        </StudioProvider>
      </MountayaElementsProvider>
    </MantineProvider>,
  );

  return onSend;
};

const composer = () => screen.getByPlaceholderText<HTMLTextAreaElement>(/Add 600 m of ascent/);
const sendButton = () => screen.getByRole<HTMLButtonElement>("button", { name: "Send" });

/** draft types one message into the composer. */
const draft = (text: string) => fireEvent.change(composer(), { target: { value: text } });

test("disables the Send control while the draft is empty", () => {
  renderComposer({});

  // The circular send button reads as inactive until there is something to send.
  expect(sendButton().disabled).toBe(true);
  expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
});

test("enables the Send control once the composer has a drafted message", () => {
  renderComposer({});

  draft("shorten the climb");

  expect(sendButton().disabled).toBe(false);
});

test("a keystroke re-renders the input and nothing else", () => {
  // The draft lives in the composer precisely so this holds. Held on the panel it would
  // travel through the shared context, which the conversation body reads, and every
  // settled card in the transcript (with every distance, ascent and duration it formats)
  // would be rebuilt once per character.
  renderComposer({});
  const settled = transcriptRenders.count;
  expect(settled, "the transcript never rendered").toBeGreaterThan(0);

  draft("a");
  draft("ad");
  draft("add 300 m of ascent");

  expect(transcriptRenders.count).toBe(settled);
});

test("sending hands over the trimmed draft and clears the composer", () => {
  const onSend = renderComposer({});

  draft("  shorten the climb  ");
  fireEvent.click(sendButton());

  expect(onSend).toHaveBeenCalledTimes(1);
  expect(onSend).toHaveBeenCalledWith("shorten the climb");
  // The surface above never touches the text, so the composer clears itself.
  expect(composer().value).toBe("");
  expect(sendButton().disabled).toBe(true);
});

test("a draft of nothing but whitespace never opens a run", () => {
  const onSend = renderComposer({});

  draft("   ");
  fireEvent.keyDown(composer(), { key: "Enter" });

  expect(onSend).not.toHaveBeenCalled();
});

test("morphs the Send control into a Stop while a turn streams, and Stop aborts the run", () => {
  renderComposer({ running: true });

  // The streaming affordance replaces Send: only the Stop is on the composer.
  expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Stop" }));

  expect(stop.fn).toHaveBeenCalledTimes(1);
});

test("shows the composer keyboard hint", () => {
  renderComposer({});

  expect(screen.getByText(/Enter to send/)).toBeTruthy();
});

test("the keyboard hint can wrap to a second line instead of clipping to one truncated line", () => {
  renderComposer({});

  // The hint carries no truncate treatment, so a longer localization wraps to a second line
  // rather than ellipsing to one clipped line.
  const hint = screen.getByText(/Enter to send/);
  expect(hint.getAttribute("data-truncate")).toBeNull();

  // The control row is nowrap, so the fixed-size send control stays beside the hint
  // (the hint column grows vertically) rather than wrapping below it.
  const row = hint.closest<HTMLElement>("[class*='mantine-Group-root']");
  expect(row?.style.getPropertyValue("--group-wrap")).toBe("nowrap");
});

test("the longer French keyboard hint renders in full rather than being clipped", () => {
  renderComposer({ locale: "fr" });

  // The longer French hint (with the Shift+Enter clause spelled out) renders in full
  // and stays untruncated, so it can flow onto a second line.
  const hint = screen.getByText(/Entrée pour envoyer/);
  expect(hint.textContent).toContain("saut de ligne");
  expect(hint.getAttribute("data-truncate")).toBeNull();
});

test("Enter sends a settled composer", () => {
  const onSend = renderComposer({ running: false });

  draft("shorten the climb");
  fireEvent.keyDown(composer(), { key: "Enter" });

  expect(onSend).toHaveBeenCalledTimes(1);
  expect(onSend).toHaveBeenCalledWith("shorten the climb");
});

test.each([
  ["while a composition is in progress", { isComposing: true, key: "Enter" }],
  [
    "reported after the composition ended, under the input method's key code",
    { key: "Enter", keyCode: 229 },
  ],
])("an Enter that accepts an input method's candidate, %s, sends nothing", (_how, init) => {
  // A reader typing Japanese, Chinese or Korean presses Enter to accept a candidate. That key
  // belongs to the input method: the draft is half composed, so nothing is sent and the key's
  // default is left to the browser, which is what commits the candidate.
  const onSend = renderComposer({ running: false });

  draft("やま");
  const defaultKept = fireEvent.keyDown(composer(), init);

  expect(onSend).not.toHaveBeenCalled();
  expect(defaultKept).toBe(true);
  expect((composer() as HTMLTextAreaElement).value).toBe("やま");
});

test("Enter is inert while a turn streams so a stream cannot be cut by a second send", () => {
  const onSend = renderComposer({ running: true });

  draft("shorten the climb");
  fireEvent.keyDown(composer(), { key: "Enter" });

  expect(onSend).not.toHaveBeenCalled();
});

test("renders the resource-specific placeholder the panel threads through the context", () => {
  // The panel resolves the concrete itinerary-vs-zone example and threads it here, so
  // the composer shows exactly the placeholder it is given rather than a fixed string.
  renderComposer({ placeholder: "Draw a danger zone, or the area reachable in 30 min" });

  expect(
    screen.getByPlaceholderText("Draw a danger zone, or the area reachable in 30 min"),
  ).toBeTruthy();
});

test("a part of a host's own panel reads the state its provider was handed", () => {
  const onSend = vi.fn();
  const Part = () => {
    const { placeholder, running } = usePromptPanel();

    return <p>{`${placeholder}, ${running ? "streaming" : "settled"}`}</p>;
  };

  render(
    <PromptPanelProvider value={{ onSend, placeholder: "Ask for a loop", running: true }}>
      <Part />
    </PromptPanelProvider>,
  );

  expect(screen.getByText("Ask for a loop, streaming")).toBeTruthy();
});

test("outside a provider the hook refuses, and names the provider to mount", () => {
  const Part = () => <p>{usePromptPanel().placeholder}</p>;

  expect(() => render(<Part />)).toThrow(
    "usePromptPanel was called outside <PromptPanelProvider>. Mount one above it.",
  );
});
