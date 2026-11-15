/**
 * Which keyboard shortcuts an editing surface names, and how each is spelled.
 *
 * The keymap (`editKeyIntent`) decides what a press means. This module decides what a
 * surface tells the reader about it: the shortcuts that do something right now, in the order a
 * reader scans them, each spelled as the keys of the platform the reader is on. Both read the
 * same bindings, and `editShortcuts.test.ts` plays every spelled shortcut back through the keymap,
 * so a hint never names a key the keymap leaves unbound.
 *
 * Which platform the reader is on is the binding's question (a browser reads it off the user
 * agent, a port off its own runtime), so it arrives here as one flag.
 */

/**
 * EditShortcutKey is one key a shortcut is pressed with, named by what it is rather than by the
 * glyph a platform prints on it: `command` is ⌘ on an Apple keyboard, `control` is Ctrl
 * elsewhere, and a surface spells each one in its reader's language.
 */
export type EditShortcutKey = "command" | "control" | "enter" | "escape" | "shift" | "y" | "z";

/**
 * EditShortcutAction is what a shortcut does, named for the reader.
 *
 * Four of them are the keymap's own intents (`EditKeyIntent`). `back` is the fifth: Escape on a
 * surface that takes the key back from the keymap (a saved zone, whose Escape leaves the panel
 * and asks about unsaved work first) means going back, not cancelling the edit.
 */
export type EditShortcutAction = "back" | "cancel" | "commit" | "redo" | "undo";

/** EditShortcut is one shortcut a surface names: what it does and the keys it is pressed with. */
export interface EditShortcut {
  readonly action: EditShortcutAction;
  /** The keys, in the order a platform prints them: modifiers first, the key last. */
  readonly keys: readonly EditShortcutKey[];
}

/** EditShortcutsInput is what a surface knows about its edit when it names the shortcuts. */
export interface EditShortcutsInput {
  /** Whether the reader is on an Apple platform, where the modifier is ⌘ and redo is ⇧⌘Z. */
  readonly apple: boolean;
  /** Whether Enter would save the edit now. */
  readonly canCommit: boolean;
  /** Whether the edit has a step to redo. */
  readonly canRedo: boolean;
  /** Whether the edit has a step to undo. */
  readonly canUndo: boolean;
  /**
   * What Escape does on the surface: `cancel` abandons the edit, `back` leaves the panel (asking
   * about unsaved work first), and null names no Escape at all.
   */
  readonly escape: "back" | "cancel" | null;
}

/**
 * editShortcuts answers the shortcuts an editing surface names, in the order undo, redo, Escape,
 * Enter, leaving out each one that would do nothing now.
 *
 * Undo and redo are named only while the edit has a step on their side. On an Apple platform
 * undo is ⌘Z and redo ⇧⌘Z; elsewhere undo is Ctrl+Z and redo Ctrl+Y, the redo every desktop
 * outside Apple's names. The keymap binds both redo spellings on every platform, so either one
 * named is one that works.
 *
 * @example
 * ```ts
 * import { editShortcuts } from "@mountaya/studio";
 *
 * const shortcuts = editShortcuts({
 *   apple: true,
 *   canCommit: true,
 *   canRedo: false,
 *   canUndo: true,
 *   escape: "cancel",
 * });
 * // undo (⌘Z), cancel (Esc), commit (Enter)
 * console.log(shortcuts.map((shortcut) => shortcut.action));
 * ```
 */
export const editShortcuts = (input: EditShortcutsInput): readonly EditShortcut[] => {
  const modifier: EditShortcutKey = input.apple ? "command" : "control";
  const shortcuts: EditShortcut[] = [];

  if (input.canUndo) {
    shortcuts.push({ action: "undo", keys: [modifier, "z"] });
  }

  if (input.canRedo) {
    shortcuts.push({
      action: "redo",
      keys: input.apple ? ["shift", "command", "z"] : ["control", "y"],
    });
  }

  if (input.escape !== null) {
    shortcuts.push({ action: input.escape, keys: ["escape"] });
  }

  if (input.canCommit) {
    shortcuts.push({ action: "commit", keys: ["enter"] });
  }

  return shortcuts;
};
