/**
 * Which editing verb a key press means, for every authoring family.
 *
 * The keymap is one of the studio's rules and one of the least visible: Escape abandons a
 * draft, Enter and Cmd/Ctrl-S commit it, Cmd/Ctrl-Z undoes, Cmd/Ctrl-Shift-Z and Cmd/Ctrl-Y
 * redo, and the same five bindings drive the segment, waypoint and zone families against three
 * different tool surfaces. A port that reimplements the editor has to reproduce every one of
 * them or its editor is a different product, and reading them out of a React hook is how a
 * port gets four of the five.
 *
 * What stays in `@mountaya/studio-react` is the LISTENER: reading `document.activeElement` to
 * find out whether a text input has focus, calling `preventDefault`, registering at the window.
 * None of that ports, and this package's `boundary.test.ts` refuses to name the DOM at all.
 * The split is the same one the tooltip takes: the decision here, the event plumbing there.
 *
 * Modelled on a KeyStroke rather than a `KeyboardEvent` for exactly that reason: a Flutter
 * port has a `LogicalKeyboardKey`, a `PhysicalKeyboardKey` and a modifier set, not a DOM event,
 * and the fields below are the whole of what the decision reads.
 */

/**
 * EditFamily names which authoring family a key press dispatches into.
 *
 * The keymap is identical for all three (only the dispatched tool names differ), so the family
 * rides alongside the stroke as the single discriminator that picks the right tool surface. The
 * segment and waypoint families live under the itinerary namespace
 * (`studio.itinerary.<family>.editCommit` etc.); the zone family is top-level
 * (`studio.zone.editCommit` etc.) because a zone is not an itinerary child.
 */
export type EditFamily = "segment" | "waypoint" | "zone";

/**
 * EditKeyIntent is what a press MEANS, named by the verb rather than by the key.
 *
 * Four intents against five bindings, because redo has two (Cmd-Shift-Z and Cmd-Y) and a
 * platform that spells it a third way adds a branch here rather than at every call site.
 */
export type EditKeyIntent = "cancel" | "commit" | "redo" | "undo";

/**
 * EditKeyStroke is a key press reduced to the things the keymap reads.
 *
 * `meta` is already the OR of Cmd and Ctrl: the studio treats them as one modifier, so a
 * caller resolves the platform difference once at the edge instead of every branch asking
 * twice. `key` is the printable name (`"Escape"`, `"Enter"`, `"z"`), compared
 * case-insensitively, since a Shift-held letter arrives capitalised.
 */
export interface EditKeyStroke {
  /**
   * The physical key, as the UI Events `code` names it (`"KeyZ"`, `"KeyS"`): where the key sits
   * on the board, whatever the layout prints on it. A DOM listener passes `event.code`, and a
   * port names its own physical key the same way.
   *
   * The keymap reads it for the three letter chords, and only when `key` is one character
   * outside ASCII: a layout of another script puts no Latin letter on the key, so Ctrl+Z
   * arrives as `"я"` and the physical key is what says it is an undo. A Latin character is
   * the layout's own answer and is never overruled, so Z stays where AZERTY and Dvorak put it.
   * Left out, the chords are matched on `key` alone.
   */
  readonly code?: string | undefined;
  readonly key: string;
  readonly meta: boolean;
  readonly shift: boolean;
}

/** One of the twenty-six Latin letters, in either case. */
const latinLetter = /^[a-z]$/i;

/** The last code point of ASCII, past which a character belongs to no Latin keyboard's letters. */
const LAST_ASCII_CODE_POINT = 0x7f;

/**
 * isCharacterOutsideAscii reports one character outside ASCII: a letter of a script the three
 * chords are not spelled in. A named key (`"Enter"`, `"Process"`) is several characters and is
 * none.
 */
const isCharacterOutsideAscii = (key: string): boolean => {
  const [first, ...rest] = key;

  return (
    first !== undefined && rest.length === 0 && (first.codePointAt(0) ?? 0) > LAST_ASCII_CODE_POINT
  );
};

/** The physical key of a letter, as the UI Events `code` names it, capturing the letter. */
const physicalLetter = /^Key([A-Z])$/;

/**
 * chordLetter is the Latin letter a stroke stands for, in lower case, or null when it stands for
 * none.
 *
 * The character decides when it is a Latin letter. A character of another script is read off the
 * physical key ({@link EditKeyStroke.code}). Anything else (a digit, punctuation, a named key such
 * as `"Enter"` or a composition in progress) is no letter, whatever physical key it reports.
 */
const chordLetter = (stroke: EditKeyStroke): string | null => {
  if (latinLetter.test(stroke.key)) {
    return stroke.key.toLowerCase();
  }

  if (stroke.code === undefined || !isCharacterOutsideAscii(stroke.key)) {
    return null;
  }

  return physicalLetter.exec(stroke.code)?.[1]?.toLowerCase() ?? null;
};

/**
 * editToolPrefixes states the surface each family's editing keys dispatch against. The
 * itinerary's children (segment, waypoint) nest under `studio.itinerary.<family>.`, and the zone
 * family is the top-level `studio.zone.` surface, since a zone is no child of an itinerary.
 */
const editToolPrefixes = {
  segment: "studio.itinerary.segment.",
  waypoint: "studio.itinerary.waypoint.",
  zone: "studio.zone.",
} as const satisfies { readonly [TFamily in EditFamily]: string };

/** editToolVerbs states the verb each intent dispatches, which is the last part of a tool's name. */
const editToolVerbs = {
  cancel: "editCancel",
  commit: "editCommit",
  redo: "editRedo",
  undo: "editUndo",
} as const satisfies { readonly [TIntent in EditKeyIntent]: string };

/**
 * editToolName resolves the tool a family dispatches for an intent.
 *
 * The answer is typed as the name itself: `editToolName("segment", "commit")` is
 * `"studio.itinerary.segment.editCommit"`, and a family or an intent known only as its union
 * answers the union of the names it can be. So a typed dispatch by this name takes that verb's
 * input and is answered its own `data`, a commit's `closed` among them, with no name built at
 * the call site. Every name it can answer is a verb the studio registers, which
 * `editKeyboard.test.ts` holds against the studio's own tool map at compile time.
 *
 * @example
 * ```ts
 * import { editToolName } from "@mountaya/studio";
 *
 * declare const dispatch: (name: "studio.itinerary.segment.editCommit", input: object) => void;
 *
 * dispatch(editToolName("segment", "commit"), {});
 * ```
 */
export const editToolName = <TFamily extends EditFamily, TIntent extends EditKeyIntent>(
  family: TFamily,
  intent: TIntent,
): `${(typeof editToolPrefixes)[TFamily]}${(typeof editToolVerbs)[TIntent]}` =>
  `${editToolPrefixes[family]}${editToolVerbs[intent]}`;

/**
 * editHijacksNativeShortcut reports whether a stroke would take a shortcut a focused text
 * input legitimately owns: undo, redo, save, and submit.
 *
 * Escape is deliberately NOT one of them, and the asymmetry is the point: even while the user
 * is typing in the waypoint name field, Escape cancels the session, so the abort verb stays
 * reachable from anywhere and a session never becomes sticky behind a focused input.
 *
 * Whether an input actually HAS focus is the caller's question: it is a DOM one, and the
 * answer differs on every platform a port targets. This half is the set of strokes that would
 * conflict if one did.
 */
export const editHijacksNativeShortcut = (stroke: EditKeyStroke): boolean => {
  if (stroke.key === "Enter") {
    return true;
  }

  const letter = chordLetter(stroke);

  return stroke.meta && (letter === "z" || letter === "y" || letter === "s");
};

/**
 * EditKeyIntentOptions gate the one binding a surface is allowed to take back.
 *
 * `escapeCancels` (default true) turns the Escape branch off entirely so a surface that owns a
 * higher-level Escape response handles it instead: the zone panel, while editing an EXISTING
 * zone, routes Escape to the shared unsaved-changes confirm and must not also let the keymap
 * tear the reshape down before that confirm resolves. Commit, undo and redo are unaffected;
 * there is no surface that wants one of those and not the others.
 */
export interface EditKeyIntentOptions {
  readonly escapeCancels?: boolean | undefined;
}

/**
 * editKeyIntent maps a stroke onto the verb it dispatches, or null when the keymap does not
 * bind it.
 *
 * Order matters in one place and it is written as a branch rather than a table for that
 * reason: Cmd-Shift-Z is redo and Cmd-Z is undo, so the shifted form has to be tested first or
 * every redo reads as an undo.
 *
 * @param options - What the surface takes back from the keymap. Defaults to none, which keeps
 *   every binding.
 */
export const editKeyIntent = (
  stroke: EditKeyStroke,
  options: EditKeyIntentOptions = {},
): EditKeyIntent | null => {
  const { escapeCancels = true } = options;
  const letter = chordLetter(stroke);

  if (stroke.key === "Enter" || (stroke.meta && letter === "s")) {
    return "commit";
  }

  if (escapeCancels && stroke.key === "Escape") {
    return "cancel";
  }

  if (stroke.meta && letter === "z") {
    return stroke.shift ? "redo" : "undo";
  }

  if (stroke.meta && letter === "y") {
    return "redo";
  }

  return null;
};
