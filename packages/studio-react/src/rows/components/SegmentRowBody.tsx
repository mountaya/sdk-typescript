import { Stack, Text, UnstyledButton } from "@mantine/core";
import { type CSSProperties, type KeyboardEventHandler, memo } from "react";

import { RenameInput } from "../../primitives/components/RenameInput.js";
import { LockTooltip } from "./lockChrome.js";
import { RowMetadata } from "./RowMetadata.js";

/**
 * nameColumnStyle lets the name column shrink so a long name truncates inside the
 * row's `wrap="nowrap"` Group rather than pushing the menu out. Hoisted so the
 * object is a stable reference shared across every row render. Mantine has no
 * flex-grow or min-width prop.
 */
const nameColumnStyle = { flex: 1, minWidth: 0 } satisfies CSSProperties;

/**
 * SegmentRowPosture is what the row's body is currently allowed to be, as one
 * closed choice rather than a set of booleans the caller has to keep consistent:
 *
 * - "renaming": the inline name field is open and owns the pointer.
 * - "peerLocked": a collaborator holds this segment's edit lock, so the body is
 *   inert and explains who is holding it.
 * - "agentDriving": the co-pilot is working, so the body is inert with no holder
 *   to name.
 * - "unsaved": the row stands for a segment still being drawn, which the server has
 *   no id for yet, so the body is inert until the draw commits.
 * - "readonly": the surface grants no editor capability, so the name is plain
 *   content rather than a control.
 * - "interactive": the ordinary editable row: a click begins the geometry edit, a
 *   double-click renames.
 *
 * The order matters and is resolved by the row: unsaved wins outright (a row with no
 * server identity has nothing to rename, lock, or drive), renaming wins over a lock
 * that lands mid-rename (the row discards the rename in that case), and a peer's hold
 * outranks the co-pilot's because it names a person.
 *
 * All three inert postures carry a resolved SENTENCE rather than a key or an identity.
 * This module renders a row and knows no translation runtime, and it cannot ask WHO holds
 * a lock either: that is a member list, a presence channel, a fetch. The caller resolves
 * the words and hands them down, which is the same seam every other piece of copy crosses.
 *
 * The caller keeping that resolution lazy is a caller's concern and a real one: naming a
 * holder costs a member read, and issuing it per row rather than per LOCKED row is the
 * difference between a rare cost and a list-wide one. A wrapper component that mounts only
 * on the locked branch is how the studio's own list does it.
 */
export type SegmentRowPosture =
  | { kind: "agentDriving"; reason: string }
  | { kind: "interactive" }
  | { kind: "peerLocked"; reason: string }
  | { kind: "readonly" }
  | { kind: "renaming" }
  | { kind: "unsaved"; reason: string };

/**
 * SegmentRowRename bundles everything the inline rename field needs while it is open: the draft
 * value and its change handler, the key handler that commits on Enter and cancels on Escape, the
 * blur handler that cancels, and the field's label and error. The field claims its own focus and
 * selection.
 */
export interface SegmentRowRename {
  ariaLabel: string;
  errorMessage: string;
  onBlur: () => void;
  onChange: (value: string) => void;
  onKeyDown: KeyboardEventHandler<HTMLInputElement>;
  value: string;
}

/**
 * SegmentRowBodyProps drive the row's name column: the display name over its
 * distance/ascent line, the posture that decides what the name is (a field, an inert
 * label, plain content, or a click target), the rename bundle used only while
 * renaming, the two gestures the interactive posture wires, and the optional dimmed
 * helper explaining why an import-draft segment kept its freehand track.
 */
export interface SegmentRowBodyProps {
  ascent: string;
  distance: string;
  name: string;
  onEditGeometry: () => void;
  onStartRename: () => void;
  posture: SegmentRowPosture;
  reasonMessage: string | null;
  rename: SegmentRowRename;
}

/**
 * SegmentRowBody is the segment row's name column: the segment name on the first
 * line over its distance and ascent on a dimmed second line, plus the per-segment
 * reason an import-draft row surfaces beneath them.
 *
 * What the name IS varies with the row's posture, and that is the whole reason this
 * is its own component: the same two lines are rendered as an open rename field, as
 * an inert button inside a tooltip that says why, as plain uneditable content, or as
 * the click target that begins a geometry edit. Reading those cases side by side
 * is what keeps them consistent: every inert posture stays a focusable,
 * `aria-disabled` button INSIDE a tooltip, so a keyboard or assistive-technology user
 * still reaches the row and hears why it cannot be used, rather than the row silently
 * vanishing from the accessibility tree or sitting there dimmed and mute.
 *
 * It is memoized on its props. None of them move with the row's own chrome (the `…`
 * trigger revealing on hover, the map lighting this row's geometry, the actions menu
 * opening), so on a long chain the pointer travelling down the list re-renders each
 * row's frame and stops at this boundary.
 */
export const SegmentRowBody = memo(function SegmentRowBody({
  ascent,
  distance,
  name,
  onEditGeometry,
  onStartRename,
  posture,
  reasonMessage,
  rename,
}: SegmentRowBodyProps) {
  // The dimmed metadata line, rendered beneath the name both at rest and (as
  // RenameInput's `details`) while renaming. RowMetadata renders nothing when no
  // metric is present, so the row collapses to the name alone.
  const metadataLine = <RowMetadata ascent={ascent} distance={distance} />;

  // The name over its metadata line, shared by every posture so they read identically.
  const content = (
    <>
      <Text size="xs">{name}</Text>
      {metadataLine}
    </>
  );

  let body: React.ReactNode;
  if (posture.kind === "renaming") {
    // The shared inline rename field (the same Finder-style edit as the
    // itinerary/collection rows) shows the metadata beneath while the name is
    // valid and the error in its place while it is not.
    body = (
      <RenameInput
        ariaLabel={rename.ariaLabel}
        details={metadataLine}
        errorMessage={rename.errorMessage}
        onBlur={rename.onBlur}
        onChange={(event) => rename.onChange(event.currentTarget.value)}
        onKeyDown={rename.onKeyDown}
        value={rename.value}
      />
    );
  } else if (posture.kind === "peerLocked") {
    // A peer holds the edit lock: the body is inert (no begin-edit, no rename) and
    // aria-disabled, wrapped in the lock tooltip so hovering the name explains who
    // is editing.
    body = (
      <LockTooltip label={posture.reason}>
        <UnstyledButton aria-disabled>{content}</UnstyledButton>
      </LockTooltip>
    );
  } else if (posture.kind === "readonly") {
    // A read-only row is pure display: neither a geometry edit nor a rename is
    // reachable, so the name is plain content rather than a focusable button.
    body = content;
  } else if (posture.kind === "agentDriving" || posture.kind === "unsaved") {
    // The two inert postures with no holder to name (the co-pilot driving, and a row
    // whose segment is still being drawn) render as the peer path does, and get the
    // peer path's TOOLTIP too. An inert body that says nothing is a row that looks
    // broken; the reason is resolved by the row and simply hung here, so both
    // audiences (a hovering pointer and a tabbing reader) meet the same sentence.
    body = (
      <LockTooltip label={posture.reason}>
        <UnstyledButton aria-disabled>{content}</UnstyledButton>
      </LockTooltip>
    );
  } else {
    // Double-click enters rename; a single click on the body begins the geometry edit.
    body = (
      <UnstyledButton onClick={onEditGeometry} onDoubleClick={onStartRename}>
        {content}
      </UnstyledButton>
    );
  }

  return (
    /* mantine:exempt (see nameColumnStyle): `flex: 1 + minWidth: 0` lets the name
       column shrink so a long name truncates inside the row's `wrap="nowrap"` Group
       rather than pushing the menu out. */
    <Stack gap="xxs" style={nameColumnStyle}>
      {body}

      {/* The server's per-segment reason reads as a dimmed helper in the name column,
          beneath the metadata line, surfacing WHY the segment kept its freehand track
          (so the nudge to snap reads with the segment, not off to the right with the
          snap/exact control). */}
      {reasonMessage !== null ? (
        <Text c="dimmed" size="xs">
          {reasonMessage}
        </Text>
      ) : null}
    </Stack>
  );
});
