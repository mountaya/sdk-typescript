// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import type { TranscriptEntry } from "@mountaya/elements/agent";

import { ChatTranscript } from "./ChatTranscript.js";
import { MessageFeedback } from "./MessageFeedback.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

// Mantine 9 reads matchMedia + ResizeObserver on mount under happy-dom, which ships
// neither, and the transcript's ScrollArea needs both.
beforeEach(() => {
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

const wrapper = ({ children }: { children: ReactNode }) => (
  <MountayaElementsProvider>
    <MantineProvider>{children}</MantineProvider>
  </MountayaElementsProvider>
);

/** reply builds one settled assistant turn. */
const reply = (id: string, content: string): TranscriptEntry => ({
  content,
  id,
  role: "assistant",
});

test("pressing a thumb reports it against the message it sits under", () => {
  // The index rides as a prop rather than being closed over by the caller's handler:
  // an arrow baked per render would hand this memoized pair a fresh identity on every
  // streamed token, which is the cost the memo exists to avoid.
  const onRate = vi.fn();
  render(<MessageFeedback messageIndex={3} onRate={onRate} />, { wrapper });

  fireEvent.click(screen.getByRole("button", { name: "Helpful" }));

  expect(onRate).toHaveBeenCalledTimes(1);
  expect(onRate).toHaveBeenCalledWith(3, "up");
});

test("pressing the thumb already set reports nothing", () => {
  // The recorded row is append-only, so a no-op press would write a duplicate that
  // reads as a second, separate opinion rather than the same one.
  const onRate = vi.fn();
  render(<MessageFeedback messageIndex={0} onRate={onRate} rating="up" />, { wrapper });

  fireEvent.click(screen.getByRole("button", { name: "Helpful" }));

  expect(onRate).not.toHaveBeenCalled();
});

test("changing your mind reports the new thumb", () => {
  const onRate = vi.fn();
  render(<MessageFeedback messageIndex={0} onRate={onRate} rating="up" />, { wrapper });

  fireEvent.click(screen.getByRole("button", { name: "Not helpful" }));

  expect(onRate).toHaveBeenCalledWith(0, "down");
});

test("both thumbs are disabled while the chat's run drives the workspace", () => {
  const onRate = vi.fn();
  render(<MessageFeedback disabled messageIndex={0} onRate={onRate} />, { wrapper });

  const up = screen.getByRole("button", { name: "Helpful" }) as HTMLButtonElement;
  const down = screen.getByRole("button", { name: "Not helpful" }) as HTMLButtonElement;
  expect(up.disabled).toBe(true);
  expect(down.disabled).toBe(true);

  fireEvent.click(up);
  expect(onRate).not.toHaveBeenCalled();
});

test("the pressed thumb is announced to assistive technology", () => {
  render(<MessageFeedback messageIndex={0} onRate={vi.fn()} rating="down" />, { wrapper });

  expect(screen.getByRole("button", { name: "Not helpful" }).getAttribute("aria-pressed")).toBe(
    "true",
  );
  expect(screen.getByRole("button", { name: "Helpful" }).getAttribute("aria-pressed")).toBe(
    "false",
  );
});

/** emptyRatings is the empty rating table a run that has collected none starts from. */
const emptyRatings: Readonly<Record<number, "up" | "down">> = {};

test("a surface that collects no feedback renders no thumbs", () => {
  // The control is opt-in per surface rather than something every chat inherits:
  // the video director's chat mounts this same transcript, mounts no feedback slot,
  // and has nowhere to send a rating.
  render(<ChatTranscript entries={[reply("a", "Here is the route.")]} running={false} />, {
    wrapper,
  });

  expect(screen.queryByRole("button", { name: "Helpful" })).toBeNull();
});

test("each assistant reply is rated by its own index, skipping the other turns", () => {
  // The index counts assistant replies only. A raw transcript index would shift the
  // moment an activity row or an error lands between two replies, and the rating
  // would then name a different message than the one that was pressed.
  const onRate = vi.fn();
  render(
    <ChatTranscript
      entries={[
        reply("a", "First answer."),
        { content: "something failed", id: "err", role: "error" },
        reply("b", "Second answer."),
      ]}
      running={false}
    >
      <ChatTranscript.Feedback onRate={onRate} ratings={emptyRatings} />
    </ChatTranscript>,
    { wrapper },
  );

  const thumbs = screen.getAllByRole("button", { name: "Helpful" });
  expect(thumbs).toHaveLength(2);

  fireEvent.click(thumbs[1] as HTMLElement);

  expect(onRate).toHaveBeenCalledWith(1, "up");
});

test("a reply still streaming cannot be rated", () => {
  // Thumbs under an unfinished sentence would ask for a verdict on something the
  // assistant has not finished saying.
  render(
    <ChatTranscript entries={[reply("a", "Done."), reply("b", "Still typ")]} running={true}>
      <ChatTranscript.Feedback onRate={vi.fn()} ratings={emptyRatings} />
    </ChatTranscript>,
    { wrapper },
  );

  expect(screen.getAllByRole("button", { name: "Helpful" })).toHaveLength(1);
});

test("a user turn carries no thumbs", () => {
  render(
    <ChatTranscript
      entries={[{ content: "make it steeper", id: "u", role: "user" }]}
      running={false}
    >
      <ChatTranscript.Feedback onRate={vi.fn()} ratings={emptyRatings} />
    </ChatTranscript>,
    { wrapper },
  );

  expect(screen.queryByRole("button", { name: "Helpful" })).toBeNull();
});
