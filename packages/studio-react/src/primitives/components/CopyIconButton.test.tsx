// @vitest-environment happy-dom
import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { CopyIconButton, type CopyIconButtonProps } from "./CopyIconButton.js";

afterEach(cleanup);

const writeText = vi.fn(() => Promise.resolve());

beforeEach(() => {
  writeText.mockClear();
  vi.stubGlobal("navigator", { clipboard: { writeText } });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const renderButton = (props: Partial<CopyIconButtonProps> = {}) =>
  render(
    <MantineProvider>
      <CopyIconButton
        ariaLabel="Copy value"
        copiedLabel="Copied"
        copyLabel="Copy"
        value="pk_live_abcd"
        {...props}
      />
    </MantineProvider>,
  );

test("exposes its accessible label", () => {
  renderButton();

  // Separate from the tooltip's own word: a tooltip may say "Copy" where a reader navigating by
  // name needs to know what is being copied.
  expect(screen.getByRole("button", { name: "Copy value" })).toBeTruthy();
});

test("writes the value to the clipboard on click", () => {
  renderButton();

  fireEvent.click(screen.getByRole("button", { name: "Copy value" }));

  expect(writeText).toHaveBeenCalledWith("pk_live_abcd");
});

test("turns teal in the copied state after a click", async () => {
  renderButton();

  fireEvent.click(screen.getByRole("button", { name: "Copy value" }));

  // Mantine's CopyButton flips copied briefly and the ActionIcon takes the teal colour, which
  // renders as the --ai-bg custom property off the teal scale, so the confirmation is
  // observable without driving floating-ui.
  await waitFor(() => {
    expect(screen.getByRole("button").getAttribute("style") ?? "").toContain("--ai-bg");
  });
});
