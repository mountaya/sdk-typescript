// @vitest-environment happy-dom
import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { EditShortcutHint, type EditShortcutHintProps } from "./EditShortcutHint.js";

afterEach(cleanup);

const MACOS = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 Safari/605.1.15";
const WINDOWS =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36";
const LINUX = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131 Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile";

const everything: EditShortcutHintProps = {
  canCommit: true,
  canRedo: true,
  canUndo: true,
  escape: "cancel",
};

/** hintOn renders the hint as a reader on `userAgent` sees it, and answers its keys and words. */
const hintOn = (userAgent: string, props: EditShortcutHintProps = everything) => {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
  render(
    <MantineProvider>
      <EditShortcutHint {...props} />
    </MantineProvider>,
  );
  const group = screen.queryByRole("group", { name: "Keyboard shortcuts" });

  return {
    keys: group === null ? null : [...group.querySelectorAll("kbd")].map((key) => key.textContent),
    marginBottom: group?.style.marginBottom ?? null,
    text: group?.textContent ?? null,
  };
};

describe("EditShortcutHint", () => {
  it("spells the chords with ⌘ on a Mac, the glyphs run together", () => {
    expect(hintOn(MACOS).keys).toEqual(["⌘Z", "⇧⌘Z", "Esc", "Enter"]);
  });

  it.each([
    ["Windows", WINDOWS],
    ["Linux", LINUX],
  ])("spells the chords with Ctrl on %s, joined by a plus", (_name, userAgent) => {
    expect(hintOn(userAgent).keys).toEqual(["Ctrl+Z", "Ctrl+Y", "Esc", "Enter"]);
  });

  it("names each key beside what it does", () => {
    expect(hintOn(LINUX).text).toBe("Ctrl+Z UndoCtrl+Y RedoEsc CancelEnter Save");
  });

  it("names no undo or redo while the edit has no step on that side", () => {
    expect(hintOn(LINUX, { ...everything, canRedo: false, canUndo: false }).keys).toEqual([
      "Esc",
      "Enter",
    ]);
  });

  it("names Escape as going back where the surface takes the key", () => {
    expect(hintOn(LINUX, { ...everything, escape: "back" }).text).toContain("Esc Back");
  });

  it("keeps a gap below it, between the line and the button it sits above", () => {
    expect(hintOn(MACOS).marginBottom).toBe("var(--mantine-spacing-xs)");
  });

  it("renders nothing on a phone, whose keyboard has none of these keys", () => {
    expect(hintOn(IPHONE).text).toBeNull();
  });

  it("renders nothing when no shortcut would do anything", () => {
    expect(
      hintOn(LINUX, { canCommit: false, canRedo: false, canUndo: false, escape: null }).text,
    ).toBeNull();
  });
});
