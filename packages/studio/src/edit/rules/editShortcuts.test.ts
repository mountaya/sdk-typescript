import { describe, expect, it } from "vite-plus/test";

import { type EditKeyStroke, editKeyIntent } from "./editKeyboard.js";
import {
  type EditShortcut,
  type EditShortcutKey,
  type EditShortcutsInput,
  editShortcuts,
} from "./editShortcuts.js";

/** Every key the keyboard sends, as the keymap reads it. */
const keyNames: Readonly<
  Record<Exclude<EditShortcutKey, "command" | "control" | "shift">, string>
> = { enter: "Enter", escape: "Escape", y: "y", z: "z" };

/** strokeOf plays a shortcut's keys back as the one stroke a keyboard would send for them. */
const strokeOf = (shortcut: EditShortcut): EditKeyStroke => {
  const modifiers = new Set<EditShortcutKey>(shortcut.keys);
  const last = shortcut.keys.at(-1);
  if (last === undefined || last === "command" || last === "control" || last === "shift") {
    throw new Error(`A shortcut ends on a key, not a modifier: ${shortcut.keys.join("+")}`);
  }

  return {
    key: keyNames[last],
    meta: modifiers.has("command") || modifiers.has("control"),
    shift: modifiers.has("shift"),
  };
};

const everything: EditShortcutsInput = {
  apple: false,
  canCommit: true,
  canRedo: true,
  canUndo: true,
  escape: "cancel",
};

describe("editShortcuts", () => {
  it("names undo, redo, Escape and Enter in that order", () => {
    expect(editShortcuts(everything).map((shortcut) => shortcut.action)).toEqual([
      "undo",
      "redo",
      "cancel",
      "commit",
    ]);
  });

  it("spells the chords with ⌘ on an Apple platform and Ctrl elsewhere", () => {
    expect(editShortcuts({ ...everything, apple: true }).map((shortcut) => shortcut.keys)).toEqual([
      ["command", "z"],
      ["shift", "command", "z"],
      ["escape"],
      ["enter"],
    ]);
    expect(editShortcuts(everything).map((shortcut) => shortcut.keys)).toEqual([
      ["control", "z"],
      ["control", "y"],
      ["escape"],
      ["enter"],
    ]);
  });

  it("leaves out every shortcut that would do nothing now", () => {
    expect(
      editShortcuts({
        apple: false,
        canCommit: false,
        canRedo: false,
        canUndo: false,
        escape: null,
      }),
    ).toEqual([]);
    expect(
      editShortcuts({ ...everything, canRedo: false, canUndo: false }).map((s) => s.action),
    ).toEqual(["cancel", "commit"]);
  });

  it("names Escape as going back on a surface that takes the key from the keymap", () => {
    expect(editShortcuts({ ...everything, escape: "back" }).map((s) => s.action)).toContain("back");
  });

  it.each([true, false])(
    "names only keys the keymap binds to the same verb (apple %s)",
    (apple) => {
      for (const escapeAction of ["cancel", "back"] as const) {
        for (const shortcut of editShortcuts({ ...everything, apple, escape: escapeAction })) {
          const stroke = strokeOf(shortcut);
          if (shortcut.action === "back") {
            // A surface that names Escape as back takes the key from the keymap, which then binds
            // nothing to it, and the surface's own listener goes back.
            expect(editKeyIntent(stroke, { escapeCancels: false })).toBeNull();
          } else {
            expect(editKeyIntent(stroke)).toBe(shortcut.action);
          }
        }
      }
    },
  );
});
