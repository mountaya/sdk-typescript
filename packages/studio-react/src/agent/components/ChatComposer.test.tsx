// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import { createUiStore } from "@mountaya/studio";

import { studioTranslations } from "../../../test/studioLanguages.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { ChatComposer } from "./ChatComposer.js";

afterEach(cleanup);

// The composer's textarea autosizes, which reads the document's fonts; happy-dom has none.
beforeEach(() => {
  if (!document.fonts) {
    Object.defineProperty(document, "fonts", {
      configurable: true,
      value: { addEventListener: vi.fn(), removeEventListener: vi.fn() },
    });
  }
});

/** mount draws the composer, `running` or not, with spies for what it hands back. */
const mount = (running = false) => {
  const onSend = vi.fn();
  const onStop = vi.fn();
  render(
    <MountayaElementsProvider>
      <MantineProvider env="test">
        <StudioProvider
          data={{ store: createUiStore() }}
          i18n={{ language: "en", studioTranslations }}
        >
          <ChatComposer
            onSend={onSend}
            onStop={onStop}
            placeholder="Ask for a loop"
            running={running}
            stopLabel="Stop the co-pilot"
          />
        </StudioProvider>
      </MantineProvider>
    </MountayaElementsProvider>,
  );

  return { onSend, onStop };
};

/** The composer's text box. */
const box = (): HTMLTextAreaElement =>
  screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message the assistant" });

test("a draft of white space sends nothing, and its send control is disabled", () => {
  const { onSend } = mount();

  fireEvent.change(box(), { target: { value: "   " } });
  fireEvent.keyDown(box(), { key: "Enter" });

  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Send" }).disabled).toBe(true);
  expect(onSend).not.toHaveBeenCalled();
});

test("Enter sends the trimmed draft and clears the box", () => {
  const { onSend } = mount();

  fireEvent.change(box(), { target: { value: "  Add a loop  " } });
  fireEvent.keyDown(box(), { key: "Enter" });

  expect(onSend).toHaveBeenCalledWith("Add a loop");
  expect(box().value).toBe("");
});

test("Shift+Enter sends nothing", () => {
  const { onSend } = mount();

  fireEvent.change(box(), { target: { value: "Add a loop" } });
  fireEvent.keyDown(box(), { key: "Enter", shiftKey: true });

  expect(onSend).not.toHaveBeenCalled();
});

test("while a turn streams the control is the Stop, and Enter sends nothing", () => {
  const { onSend, onStop } = mount(true);

  fireEvent.change(box(), { target: { value: "Add a loop" } });
  fireEvent.keyDown(box(), { key: "Enter" });
  fireEvent.click(screen.getByRole("button", { name: "Stop the co-pilot" }));

  expect(onSend).not.toHaveBeenCalled();
  expect(onStop).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
  expect(box().value).toBe("Add a loop");
});
