import type { UiGlyph } from "@mountaya/elements/icons";
import { type GlyphComponent, uiGlyphIcon } from "@mountaya/elements-react";
import { REACHABILITY_GLYPH } from "@mountaya/studio";

/**
 * menuActionGlyphs is the one place that pairs each contextual-menu action with
 * its canonical glyph ROLE, so every action menu (itinerary, segment, waypoint,
 * collection, organization) draws the same action with the same icon. A menu
 * imports the glyph it needs from here and renders it at iconSizes.sm in the
 * item's leftSection, rather than each menu reaching for an icon set and risking
 * a different glyph for the same verb.
 *
 * The values are ROLES resolved through the published `uiIcons` seam, not components from a
 * licensed package. Both halves matter: a role survives a set being swapped, where a component
 * pins this registry to one vendor; and the path data stays with whoever licensed it, which is
 * what lets the surfaces that read this registry be published at all.
 *
 * Canonical action order, shared by every contextual menu so they read the same
 * top to bottom: rename first, then the actions that open an editor, re-shape the
 * chain, or relocate the resource (edit, reachability, insert, split, merge, engine,
 * move), then any other
 * actions (group, export, manage collections, set speed, duplicate, publish), then a
 * `Menu.Divider`, then `unpublish` alone, then a second divider, then delete last and
 * `color="red"`. A menu only
 * renders the subset of actions it owns, but it never reorders them: whatever it
 * shows keeps this relative order, and the destructive delete is always set off
 * below the divider as the final item. A menu without a delete renders no divider.
 *
 * `unpublish` is the one action with a band to itself, directly above delete. The two are the
 * menu's endings, the ways a resource stops being available to somebody, so a reader looks for
 * both in the same place. They are parted rather than paired because only one of them is
 * permanent: withdrawal is a copy Publish puts straight back, so it stays uncoloured while
 * delete keeps the red.
 *
 * The rename, editor and other bands are separated by a `Menu.Divider` of their own wherever a
 * menu carries more than one of them, so a long menu is read as a few short groups rather
 * than one list: the delete divider is the last of a set, not the only one.
 *
 * - `edit` is the glyph used to open an editor for the resource.
 * - `reachability` is the glyph for opening the zone editor on a reachability area measured from
 *   where the resource stands (a waypoint): `REACHABILITY_GLYPH` of `@mountaya/studio`, the
 *   studio's one mark for a reachability area, so the item reads as the map's right-click does.
 * - `rename` is the glyph the inline-rename rows show, from the same UI table as every other
 *   entry: a menu item's glyph has to exist in the 18-unit table the published components
 *   resolve through, and a 24-unit glyph cannot join a table that declares one viewBox, so a
 *   row and the menus that offer the verb draw one glyph for it.
 * - `delete` is the destructive glyph (paired with `color="red"` on the item).
 * - `copy` is the glyph for copying a value (a publishable key) to the clipboard.
 * - `embed` is the glyph for the embed-in-website wizard.
 * - `export` is the glyph for a GPX / GeoJSON export.
 * - `exportVideo` is the glyph for the export-as-video wizard.
 * - `directions` is the glyph for the turn-by-turn directions PDF dialog.
 * - `manageCollections` is the glyph for the manage-collections dialog.
 * - `shareLink` is the glyph for the share-link modals (the read-only
 *   "anyone with the link" surface an itinerary and a collection both offer).
 * - `setSpeed` is the glyph for the segment speed control.
 * - `move` is the glyph for relocating a waypoint on the map.
 * - `merge` is the glyph for folding two neighbouring segments into one where the
 *   surface already says WHICH two: the gutter pill sitting between them. The menu, whose items
 *   have to name a direction, uses the directional pair below instead.
 * - `mergePrevious` / `mergeNext` are the `action-merge-previous` / `action-merge-next` roles
 *   for folding a segment into the row above it / the row below it. Directional because a menu
 *   item is read without the two operands in view: the arrow says which neighbour is meant before
 *   the label is read, exactly as `insertBefore` / `insertAfter` do.
 * - `split` is the glyph for cutting one segment into two at a point along it, the
 *   mirror of `merge`.
 * - `splitMerge` is the glyph heading the submenu that gathers the verbs which
 *   change where a segment STARTS and STOPS relative to its neighbours (split, merge either way).
 *   One block parted in two names the section without borrowing either verb's own glyph.
 * - `group` is the glyph for gathering a contiguous run of segments under one name,
 *   colour, and speed.
 * - `duplicate` is the glyph for copying a whole resource into a new one,
 *   deliberately NOT `action-copy`, which is the copy-a-value-to-clipboard verb, so each
 *   glyph keeps exactly one meaning.
 * - `publish` is the glyph for pushing the current draft out as what the public sees.
 *   Its settled twin (the check the sub-header shows once there is nothing left to push) is NOT
 *   here: this registry pairs ACTIONS with glyphs, and every entry has to sit in one of the bands
 *   above. A state is not an action and has no band, so it stays with the one surface that
 *   renders it (see ItinerarySubHeader).
 * - `unpublish` is the glyph for withdrawing that publication again: a broken link rather than
 *   a mirrored publish arrow, because a mirrored arrow does not exist in the role vocabulary and
 *   what withdrawal actually does is stop the share link and the embed resolving. The share-link
 *   surface draws the same role beside its own Disable button, and that is the point rather than
 *   a collision: one mark, one sentence (this URL stops working).
 * - `engine` is the glyph for switching a segment between the routed and the
 *   freehand authoring engine.
 * - `insert` is the glyph for placing a new segment into a gap in the chain rather
 *   than at its end: the same glyph the add-at-the-end control leads with, because
 *   it is the same verb aimed at a different gap. It is the gutter pill's glyph, where the gap
 *   being filled is the one the pill sits in.
 * - `insertBefore` / `insertAfter` are the `action-insert-before` / `action-insert-after` roles
 *   the MENU uses for the same verb: a bare plus cannot say which of the two gaps around a row is
 *   meant, and the two items sit next to each other, so each carries the side it opens.
 *
 * The waypoint "set icon" action is the icon-circle popover, not a menu item, so
 * it carries no entry here.
 */
export const menuActionGlyphs = {
  copy: "action-copy",
  delete: "action-delete",
  directions: "directions",
  duplicate: "action-duplicate",
  edit: "action-edit",
  embed: "action-embed",
  engine: "action-engine",
  export: "action-export",
  exportVideo: "video",
  group: "action-group",
  insert: "action-insert",
  insertAfter: "action-insert-after",
  insertBefore: "action-insert-before",
  manageCollections: "folder",
  merge: "action-merge",
  mergeNext: "action-merge-next",
  mergePrevious: "action-merge-previous",
  move: "action-move",
  publish: "action-publish",
  reachability: REACHABILITY_GLYPH,
  rename: "action-rename",
  setSpeed: "action-set-speed",
  shareLink: "share",
  split: "action-split",
  splitMerge: "action-split-merge",
  unpublish: "action-disable-link",
} as const satisfies Record<string, UiGlyph>;

/**
 * menuActionIcons is the same table drawn, for the surfaces that need a COMPONENT.
 *
 * Derived rather than written twice. A dialog header takes `icon={<X size={…} />}` and a menu
 * item takes a `leftSection`, so both spellings are needed, but a second literal would be a
 * second place for an action to disagree with itself, and the pair is exactly what a host's own
 * gate reads when it says a header and its menu item draw the same verb.
 *
 * The components resolve their artwork from the `uiIcons` seam at RENDER time, not here, so a
 * consumer with their own outline table gets their own marks and a consumer with none gets the
 * bundled default. Nothing licensed enters this module.
 */
export const menuActionIcons = Object.fromEntries(
  Object.entries(menuActionGlyphs).map(([action, glyph]) => [action, uiGlyphIcon(glyph)]),
  // `Object.fromEntries` answers a record keyed by string; its keys are the table's own, every
  // one a `MenuAction`, which the assertion restates.
) as Record<MenuAction, GlyphComponent>;

/**
 * MenuAction is the union of the canonical action keys, so a caller that drives a
 * menu item from a key cannot reference an action the registry does not define.
 */
export type MenuAction = keyof typeof menuActionGlyphs;
