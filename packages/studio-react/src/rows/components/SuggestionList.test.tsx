// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { SuggestionList, SuggestionListEmpty } from "./SuggestionList.js";

const HINT = "Pin up to three to carry them into the next set.";

beforeEach(() => {
  // The header's info tooltip opens through Mantine's floating UI, which reads matchMedia and
  // ResizeObserver on mount; happy-dom ships neither.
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
  cleanup();
  vi.unstubAllGlobals();
});

test("heads the frame with its title and count, and holds each row as one child of the box", () => {
  const { container } = render(
    <MantineProvider>
      <SuggestionList count={2} hint={HINT} title="Suggested routes">
        <div>first</div>
        <div>second</div>
      </SuggestionList>
    </MantineProvider>,
  );

  expect(screen.getByText("Suggested routes")).toBeTruthy();
  expect(screen.getByText("2")).toBeTruthy();

  // Each row is a direct child of the box: the stylesheet pads, hovers and divides direct
  // children, so a wrapper between the box and its rows would paint none of them.
  const box = container.querySelector(".mtya-suggestion-list-box") as HTMLElement;
  expect([...box.children].map((row) => row.textContent)).toEqual(["first", "second"]);
});

test("writes no count while the frame holds no candidate", () => {
  render(
    <MantineProvider>
      <SuggestionList count={0} hint={HINT} title="Suggested itineraries" />
    </MantineProvider>,
  );

  expect(screen.queryByText("0")).toBeNull();
});

test("keeps the hint behind the info mark rather than inline, and opens it on hover", async () => {
  render(
    <MantineProvider>
      <SuggestionList count={1} hint={HINT} title="Suggested routes" />
    </MantineProvider>,
  );

  expect(screen.queryByText(HINT)).toBeNull();

  fireEvent.mouseEnter(screen.getByRole("img", { name: HINT }));

  // The tooltip is written in its own colour, which inverts with the colour scheme as its
  // background does: a label forced white would vanish on the dark scheme's light bubble.
  const label = await screen.findByText(HINT);
  expect(label.getAttribute("style") ?? "").not.toMatch(/white/);
});

test("fills the box with the empty state, opted out of the row treatment", () => {
  const { container } = render(
    <MantineProvider>
      <SuggestionList count={0} hint={HINT} title="Suggested itineraries">
        <SuggestionListEmpty
          description="Try a longer distance, a different activity, or move the start point."
          title="No itineraries found"
        />
      </SuggestionList>
    </MantineProvider>,
  );

  // The explainer is the box's one child, under the same header, rather than a bare block
  // beside an empty frame.
  const box = container.querySelector(".mtya-suggestion-list-box") as HTMLElement;
  expect(box.children).toHaveLength(1);
  expect(box.firstElementChild?.classList.contains("mtya-suggestion-list-empty-row")).toBe(true);
  expect(screen.getByText("Suggested itineraries")).toBeTruthy();
  expect(box.textContent).toContain("No itineraries found");
  expect(box.textContent).toContain("Try a longer distance");
});
