import { Kbd, Text } from "@mantine/core";
import { useEffect, useState } from "react";

import type { EditShortcutKey, EditShortcutsInput } from "@mountaya/studio";
import { editShortcuts } from "@mountaya/studio";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";

const SECTIONS = ["editing"] as const;

/**
 * KeyboardPlatform is the keyboard a reader types editing shortcuts on.
 *
 * - `apple`: a Mac's, where the modifier is ⌘.
 * - `other`: any other desktop's, where it is Ctrl.
 * - `touch`: a phone's or a tablet's, whose keyboard is on the screen and has none of the
 *   editing shortcuts.
 */
type KeyboardPlatform = "apple" | "other" | "touch";

/** An iPhone, an iPad or an iPod, or an Android device: a keyboard on the screen. */
const touchDevice = /iPhone|iPad|iPod|Android/i;

/** A Mac. An iPad asking for the desktop site reads as one too, and is told apart by touch. */
const macintosh = /Mac/i;

/**
 * keyboardPlatformOf reads the platform off a user agent. A Mac that answers touch events is an
 * iPad asking for the desktop site.
 */
const keyboardPlatformOf = (userAgent: string, touchEvents: boolean): KeyboardPlatform => {
  if (touchDevice.test(userAgent)) {
    return "touch";
  }

  if (macintosh.test(userAgent)) {
    return touchEvents ? "touch" : "apple";
  }

  return "other";
};

/**
 * useKeyboardPlatform answers the keyboard the reader types on, or null until it is known.
 *
 * It is read after the first render, never during one, so a page rendered on a server and
 * hydrated in a browser renders the same first frame in both, and a surface that shows nothing
 * until it knows never shows the wrong modifier first. A platform it cannot name is a desktop
 * with Ctrl, the spelling every keyboard outside Apple's prints.
 */
const useKeyboardPlatform = (): KeyboardPlatform | null => {
  const [platform, setPlatform] = useState<KeyboardPlatform | null>(null);

  useEffect(() => {
    setPlatform(keyboardPlatformOf(navigator.userAgent, "ontouchend" in document));
  }, []);

  return platform;
};

/**
 * EditShortcutHintProps state what the edit under the hint can do right now. Which platform the
 * reader is on is the hint's own question.
 */
export type EditShortcutHintProps = Omit<EditShortcutsInput, "apple">;

/**
 * EditShortcutHint is the dimmed line of keyboard shortcuts an editing surface shows right above
 * its save button: undo, redo, Escape and Enter, each only while it would do something.
 *
 * The chords are spelled for the reader's platform, ⌘Z and ⇧⌘Z on Apple's and Ctrl+Z and
 * Ctrl+Y elsewhere, and the rule that picks them (`editShortcuts`) is the one the keymap is held
 * to. Nothing renders until the platform is known, so a first paint never shows Ctrl to an Apple
 * reader, and nothing renders on a phone or a tablet, where the keyboard is on the screen and has
 * none of these keys.
 */
export const EditShortcutHint = (props: EditShortcutHintProps) => {
  const platform = useKeyboardPlatform();
  const words = useStudioScopedStrings(SECTIONS);

  if (platform === null || platform === "touch") {
    return null;
  }

  const apple = platform === "apple";
  const shortcuts = editShortcuts({ ...props, apple });
  if (shortcuts.length === 0) {
    return null;
  }

  // An Apple keyboard prints a chord as its glyphs run together (⇧⌘Z); every other one joins
  // the key names with a plus (Ctrl+Y).
  const spell = (keys: readonly EditShortcutKey[]): string =>
    keys.map((key) => words.editing.keys[key]).join(apple ? "" : "+");

  return (
    <Text
      aria-label={words.editing.shortcuts.label}
      c="dimmed"
      className="mtya-edit-shortcuts"
      component="div"
      // Set apart from the button beneath it, which the footer's tight stack would otherwise
      // press it against: every footer that places the hint takes the same gap from here.
      mb="xs"
      role="group"
      size="xs"
    >
      {shortcuts.map((shortcut) => (
        <span className="mtya-edit-shortcut" key={shortcut.action}>
          <Kbd size="xs">{spell(shortcut.keys)}</Kbd> {words.editing.shortcuts[shortcut.action]}
        </span>
      ))}
    </Text>
  );
};
