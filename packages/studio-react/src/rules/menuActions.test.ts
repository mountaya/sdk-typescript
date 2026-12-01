import { expect, test } from "vite-plus/test";

import { UI_GLYPHS } from "@mountaya/elements/icons";

import { type MenuAction, menuActionGlyphs, menuActionIcons } from "./menuActions.js";

/**
 * The bands every contextual menu reads top to bottom, plus the destructive verb that always
 * closes it, transcribed from the registry's own contract. A menu renders a SUBSET of these and
 * never reorders it, so the bands are what the registry means: the alphabetical order its keys
 * happen to sit in says nothing.
 *
 * Transcribing them here is what gives the registry a structure a test can hold it to: an
 * action added with no place in a band fails the first spec below, which is exactly the moment
 * to decide where menus should show it.
 */
const RENAME_BAND: readonly MenuAction[] = ["rename"];

/** The verbs that open an editor, re-shape the chain, or relocate the resource. */
const EDITOR_BAND: readonly MenuAction[] = [
  "edit",
  "engine",
  "insert",
  "insertAfter",
  "insertBefore",
  "merge",
  "mergeNext",
  "mergePrevious",
  "move",
  "reachability",
  "split",
  "splitMerge",
];

/** Everything else: the verbs that neither rename, re-shape, nor destroy. */
const OTHER_BAND: readonly MenuAction[] = [
  "copy",
  "directions",
  "duplicate",
  "embed",
  "export",
  "exportVideo",
  "group",
  "manageCollections",
  "publish",
  "setSpeed",
  "shareLink",
  "unpublish",
];

/** The destructive verb, alone below its own divider as the final item. */
const DESTRUCTIVE_BAND: readonly MenuAction[] = ["delete"];

const BANDS = [RENAME_BAND, EDITOR_BAND, OTHER_BAND, DESTRUCTIVE_BAND];

const actions = Object.keys(menuActionIcons) as MenuAction[];

test("every action sits in exactly one band, and the bands are the whole registry", () => {
  const placed = BANDS.flat();

  // Disjoint: an action in two bands would be an action two menus disagree about where to show.
  expect(new Set(placed).size).toBe(placed.length);

  // Exhaustive in both directions. A registry entry missing from every band is a glyph no menu
  // knows where to put; a band naming an action the registry does not define is a stale entry
  // left behind by a rename.
  expect([...placed].sort()).toEqual([...actions].sort());
});

test("rename leads the order and delete closes it, alone", () => {
  // The two fixed points of the order: a menu that shows either shows it in that position, and
  // delete is the only member of its band because the divider above it exists to set ONE
  // destructive verb apart.
  expect(RENAME_BAND).toEqual(["rename"]);
  expect(DESTRUCTIVE_BAND).toEqual(["delete"]);
});

test("every action names a role the published vocabulary declares", () => {
  // The registry names a ROLE, so a licensee swapping their table keeps every menu drawing the
  // right verb. Whether a PARTICULAR table answers all of them is that host's question, asked of
  // its own licensed set.
  for (const action of actions) {
    expect(UI_GLYPHS, action).toContain(menuActionGlyphs[action]);
  }
});

test("each glyph keeps exactly one meaning", () => {
  // No two actions share a component. The registry exists so one verb reads the same in every
  // menu; the converse (one glyph standing for two verbs) is the failure that makes a menu
  // ambiguous, and it can only be introduced here.
  expect(new Set(Object.values(menuActionIcons)).size).toBe(actions.length);
  expect(new Set(Object.values(menuActionGlyphs)).size).toBe(actions.length);
});

test("the pairs a reader would conflate are held apart", () => {
  // Each of these is a distinction the registry is deliberately making, and each is one an
  // edit could quietly collapse by reaching for the "obvious" glyph.

  // Copying a VALUE to the clipboard is not duplicating a whole resource.
  expect(menuActionGlyphs.duplicate).not.toBe(menuActionGlyphs.copy);

  // The gutter pill says WHICH two segments it fuses by sitting between them; a menu item has
  // to name a direction instead, so it draws a directional glyph.
  expect(menuActionGlyphs.mergePrevious).not.toBe(menuActionGlyphs.merge);
  expect(menuActionGlyphs.mergeNext).not.toBe(menuActionGlyphs.merge);
  expect(menuActionGlyphs.mergePrevious).not.toBe(menuActionGlyphs.mergeNext);

  // The submenu heading names the section without borrowing either verb's own glyph.
  expect(menuActionGlyphs.splitMerge).not.toBe(menuActionGlyphs.split);
  expect(menuActionGlyphs.splitMerge).not.toBe(menuActionGlyphs.merge);

  // A bare plus cannot say which of the two gaps around a row is meant, so the menu's two items
  // carry the side they open, and neither is the gutter's own plus.
  expect(menuActionGlyphs.insertBefore).not.toBe(menuActionGlyphs.insertAfter);
  expect(menuActionGlyphs.insertBefore).not.toBe(menuActionGlyphs.insert);
  expect(menuActionGlyphs.insertAfter).not.toBe(menuActionGlyphs.insert);
});
