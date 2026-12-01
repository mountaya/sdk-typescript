// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { SectionHead } from "./SectionHead.js";

// The vitest config leaves `globals` off, so cleanup is registered explicitly.
afterEach(cleanup);

// Mantine reads matchMedia; happy-dom omits it.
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
});

afterEach(() => vi.unstubAllGlobals());

test("a section opens on its name, as a heading under the surface's own, and one sentence", () => {
  render(
    <MantineProvider>
      <SectionHead description="What the table states about each row." title="Columns" />
    </MantineProvider>,
  );

  // A level under the surface's title, so a reader moving by headings lands on the open section.
  const heading = screen.getByRole("heading", { level: 3, name: "Columns" });

  expect(heading.classList.contains("mtya-section-title")).toBe(true);
  expect(screen.getByText("What the table states about each row.")).toBeTruthy();
});

test("the heading ends on the section's one act, where it has one", () => {
  const { container } = render(
    <MantineProvider>
      <SectionHead
        action={<button type="button">Reset columns</button>}
        description="What the table states about each row."
        title="Columns"
      />
    </MantineProvider>,
  );

  const action = container.querySelector(".mtya-section-head-action");

  expect(action?.contains(screen.getByRole("button", { name: "Reset columns" }))).toBe(true);
  // The act stands beside the words and never among them.
  expect(container.querySelector(".mtya-section-head-words")?.contains(action)).toBe(false);
});

test("a section with no act of its own draws no slot for one", () => {
  const { container } = render(
    <MantineProvider>
      <SectionHead action={null} description="What a site needs to show this map." title="Code" />
    </MantineProvider>,
  );

  expect(container.querySelector(".mtya-section-head-action")).toBeNull();
  expect(container.querySelector(".mtya-section-head")).not.toBeNull();
});
