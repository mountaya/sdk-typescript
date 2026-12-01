import { expect, test } from "vite-plus/test";

import { holds, type Same } from "../../../test/typeProbes.js";
import type { StudioToolInputs, StudioToolOutputs } from "../../bus/contracts/studioTools.js";
import {
  type EditFamily,
  type EditKeyIntent,
  type EditKeyStroke,
  editHijacksNativeShortcut,
  editKeyIntent,
  editToolName,
} from "./editKeyboard.js";

/**
 * The editing keymap, with no DOM and no bus.
 *
 * Reaching these cases only by constructing a `KeyboardEvent`, registering a listener on
 * `window` and asserting on which tool a bus spy was dispatched is a fine test of the LISTENER,
 * and that one exists, in `@mountaya/studio-react`. It is not a test of the
 * keymap: a port reading it to find out what Cmd-Shift-Z does has to follow a spy through a
 * hook to get an answer, and the one binding it is most likely to get wrong is exactly the one
 * that is hardest to read there.
 */

/** stroke builds a key press with the two modifiers defaulted off. */
const stroke = (key: string, modifiers: Partial<EditKeyStroke> = {}): EditKeyStroke => ({
  key,
  meta: false,
  shift: false,
  ...modifiers,
});

test("Enter and the save shortcut both commit", () => {
  expect(editKeyIntent(stroke("Enter"))).toBe("commit");
  expect(editKeyIntent(stroke("s", { meta: true }))).toBe("commit");
  // A bare `s` is a letter someone is typing, not a save.
  expect(editKeyIntent(stroke("s"))).toBeNull();
});

test("Escape cancels, and stops doing so when the surface takes it back", () => {
  expect(editKeyIntent(stroke("Escape"))).toBe("cancel");

  // The zone panel's case: it routes Escape to the shared unsaved-changes confirm, and must
  // not also have the keymap tear the reshape down before that confirm resolves.
  expect(editKeyIntent(stroke("Escape"), { escapeCancels: false })).toBeNull();

  // Only Escape. A surface that takes Escape back still wants Enter to save.
  expect(editKeyIntent(stroke("Enter"), { escapeCancels: false })).toBe("commit");
});

test("the shifted undo is a redo, and is tested before the unshifted one", () => {
  // The ordering bug this pins: a table keyed on `meta + z` answers "undo" for both, so every
  // redo in the editor silently undoes instead. It reads as the redo key not being bound.
  expect(editKeyIntent(stroke("z", { meta: true }))).toBe("undo");
  expect(editKeyIntent(stroke("z", { meta: true, shift: true }))).toBe("redo");
  expect(editKeyIntent(stroke("y", { meta: true }))).toBe("redo");
});

test("a capitalised key still resolves, since Shift capitalises the letter", () => {
  expect(editKeyIntent(stroke("Z", { meta: true, shift: true }))).toBe("redo");
  expect(editKeyIntent(stroke("S", { meta: true, shift: true }))).toBe("commit");
});

test("an unbound press is null rather than a default verb", () => {
  expect(editKeyIntent(stroke("a"))).toBeNull();
  expect(editKeyIntent(stroke("Tab"))).toBeNull();
  expect(editKeyIntent(stroke("Backspace", { meta: true }))).toBeNull();
});

test("the itinerary children nest under the itinerary surface and a zone does not", () => {
  // A zone is not an itinerary child, so its verbs are top-level. Getting this wrong dispatches
  // a tool name the bus has no contract for, which refuses at runtime rather than at compile
  // time: the name is built from the family at key time.
  expect(editToolName("segment", "commit")).toBe("studio.itinerary.segment.editCommit");
  expect(editToolName("waypoint", "cancel")).toBe("studio.itinerary.waypoint.editCancel");
  expect(editToolName("zone", "undo")).toBe("studio.zone.editUndo");
  expect(editToolName("zone", "redo")).toBe("studio.zone.editRedo");
});

test("a family's tool for an intent is typed as the name the bus dispatches", () => {
  // The three commit verbs as literals: a caller that dispatches one by this name is answered
  // that verb's own data, where a name typed `string` is answered a bare result.
  type Commit = ReturnType<typeof editToolName<EditFamily, "commit">>;
  expect(
    holds<
      Same<
        Commit,
        | "studio.itinerary.segment.editCommit"
        | "studio.itinerary.waypoint.editCommit"
        | "studio.zone.editCommit"
      >
    >(true),
  ).toBe(true);
  type SegmentCommit = ReturnType<typeof editToolName<"segment", "commit">>;
  expect(holds<Same<SegmentCommit, "studio.itinerary.segment.editCommit">>(true)).toBe(true);
  expect(holds<Same<StudioToolOutputs[SegmentCommit], { closed: boolean }>>(true)).toBe(true);
  // Every name the keymap can build is a verb the studio registers.
  type Named = ReturnType<typeof editToolName<EditFamily, EditKeyIntent>>;
  expect(holds<Named extends keyof StudioToolInputs ? true : false>(true)).toBe(true);
  expect(holds<string extends Named ? true : false>(false)).toBe(false);
});

test("every family names a tool for every intent", () => {
  // The exhaustiveness a runtime string cannot get from the compiler: a fifth intent, or a
  // fourth family, has to resolve to a name that reads like a tool rather than to `undefined`.
  const families: EditFamily[] = ["segment", "waypoint", "zone"];
  for (const family of families) {
    for (const intent of ["cancel", "commit", "redo", "undo"] as const) {
      expect(editToolName(family, intent)).toMatch(/^studio\.(itinerary\.\w+|zone)\.edit\w+$/);
    }
  }
});

test("the strokes a focused text input owns are exactly the bound ones, minus Escape", () => {
  for (const bound of [
    stroke("Enter"),
    stroke("s", { meta: true }),
    stroke("z", { meta: true }),
    stroke("z", { meta: true, shift: true }),
    stroke("y", { meta: true }),
  ]) {
    expect(editHijacksNativeShortcut(bound), bound.key).toBe(true);
  }

  // Escape is the asymmetry, and it is deliberate: a session must stay abandonable while the
  // user is typing in the waypoint name field, or a focused input makes it sticky.
  expect(editHijacksNativeShortcut(stroke("Escape"))).toBe(false);

  // And an unbound stroke is no conflict.
  expect(editHijacksNativeShortcut(stroke("a"))).toBe(false);
  expect(editHijacksNativeShortcut(stroke("z"))).toBe(false);
});

test("a character of another script is matched on the physical key it was typed with", () => {
  // Ctrl+Z on a Russian layout under Windows or Linux reports the layout's own character.
  expect(editKeyIntent(stroke("я", { code: "KeyZ", meta: true }))).toBe("undo");
  expect(editKeyIntent(stroke("Я", { code: "KeyZ", meta: true, shift: true }))).toBe("redo");
  expect(editKeyIntent(stroke("н", { code: "KeyY", meta: true }))).toBe("redo");
  expect(editKeyIntent(stroke("ы", { code: "KeyS", meta: true }))).toBe("commit");
  // Greek and Korean, for a script with no case and one with it.
  expect(editKeyIntent(stroke("ζ", { code: "KeyZ", meta: true }))).toBe("undo");
  expect(editKeyIntent(stroke("ㅋ", { code: "KeyZ", meta: true }))).toBe("undo");

  // The modifier still decides: the same key with nothing held is a letter someone types.
  expect(editKeyIntent(stroke("я", { code: "KeyZ" }))).toBeNull();
  // And a physical key the keymap does not bind stays unbound.
  expect(editKeyIntent(stroke("ф", { code: "KeyA", meta: true }))).toBeNull();
});

test("a Latin character is the layout's answer, whatever physical key produced it", () => {
  // AZERTY puts Z where QWERTY has W, and the reader pressing Ctrl+Z means the letter.
  expect(editKeyIntent(stroke("z", { code: "KeyW", meta: true }))).toBe("undo");
  expect(editKeyIntent(stroke("w", { code: "KeyZ", meta: true }))).toBeNull();
  // Dvorak puts a semicolon where QWERTY has Z: punctuation on a Latin layout is no undo.
  expect(editKeyIntent(stroke(";", { code: "KeyZ", meta: true }))).toBeNull();
});

test("a stroke with no physical key is matched on its character alone", () => {
  expect(editKeyIntent(stroke("я", { meta: true }))).toBeNull();
  expect(editKeyIntent(stroke("z", { meta: true }))).toBe("undo");
});

test("a named key says nothing of a letter, whatever physical key it reports", () => {
  // A composition in progress reports a name in place of a character.
  expect(editKeyIntent(stroke("Process", { code: "KeyZ", meta: true }))).toBeNull();
  expect(editKeyIntent(stroke("Dead", { code: "KeyS", meta: true }))).toBeNull();
});

test("the strokes a focused text input owns are found on the physical key too", () => {
  expect(editHijacksNativeShortcut(stroke("я", { code: "KeyZ", meta: true }))).toBe(true);
  expect(editHijacksNativeShortcut(stroke("ы", { code: "KeyS", meta: true }))).toBe(true);
  expect(editHijacksNativeShortcut(stroke("я", { code: "KeyZ" }))).toBe(false);
  expect(editHijacksNativeShortcut(stroke("ф", { code: "KeyA", meta: true }))).toBe(false);
});
