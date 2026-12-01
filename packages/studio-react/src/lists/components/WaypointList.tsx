import { Stack } from "@mantine/core";
import { memo, type ReactNode } from "react";

import type { ItineraryViewSource } from "@mountaya/studio";
import { defaultWaypointName, waypointIconOccurrence } from "@mountaya/studio";

import {
  type UseWaypointListOptions,
  useWaypointList,
} from "../../headless/hooks/useWaypointList.js";
import type { WaypointRowFailure } from "../../headless/hooks/useWaypointRowActions.js";
import { WaypointRow } from "../../rows/components/WaypointRow.js";
import { EditorListSection } from "./EditorListSection.js";

/** One rendered waypoint, with everything the list resolved about it. */
export interface WaypointListRow {
  /** True while this row stands for the in-flight create session rather than a saved waypoint. */
  readonly isDraft: boolean;
  readonly lockHolderId: string | null;
  /** The user's name, or the occurrence-aware fallback when they have not given one. */
  readonly name: string;
  readonly waypoint: ItineraryViewSource["waypoints"][number];
}

/**
 * WaypointListProps drive the waypoint editor: the saved waypoints, and everything about them a
 * package cannot answer for itself.
 *
 * `iconLabel` is the one piece of copy the list cannot hold: the fallback name a waypoint with no
 * name reads is its ICON's word plus an occurrence ("Water #2"), and what an icon is called is
 * the host's vocabulary in the host's language. The counting is the package's, because getting it
 * wrong makes two markers read the same.
 *
 * `renderIconCircle` is a slot per row rather than one node, for the reason the row's is: the
 * disk draws a glyph from a set whose licence the host holds, and it also has to know which
 * waypoint it is drawing.
 */
export interface WaypointListProps extends UseWaypointListOptions {
  readonly agentLockHint?: string | null | undefined;
  /** The add control, rendered below the list. Omitted on a surface that cannot add. */
  readonly addControl?: ReactNode;
  readonly emptyState?: ReactNode;
  /** Names one icon in the reader's language, for the fallback a nameless waypoint shows. */
  readonly iconLabel: (icon: ItineraryViewSource["waypoints"][number]["icon"]) => string;
  readonly label: string;
  /**
   * What a single click on a row's body opens, replacing the move session it otherwise starts.
   *
   * Per row for the reason `renderMenuItems` is: whatever it opens has to know which place. A
   * surface that leaves it out keeps the move, which is what a list with no dialog behind it
   * should do.
   */
  readonly onOpen?: ((row: WaypointListRow) => void) | undefined;
  /** A refused verb of a row, handed to the host to report where it belongs on their surface. */
  readonly onFailure?: ((failure: WaypointRowFailure) => void) | undefined;
  /** Resolves a peer's id to the sentence a held row speaks with. */
  readonly peerLockHint?: ((holderId: string) => string | null) | undefined;
  readonly readOnly?: boolean | undefined;
  /**
   * Draws the disk of one row.
   *
   * Called for a row when that row renders, and a row renders when its own facts change or when
   * the reference of a prop the list hands every row does, this slot's among them. It is not
   * called at each render of the list. So a slot that reads a value outside its arguments
   * changes identity with that value, as a `useCallback` that lists it does: a slot whose
   * reference stands keeps what it drew.
   */
  readonly renderIconCircle: (row: WaypointListRow) => ReactNode;
  /**
   * Host badges for one row, such as who is looking at the place.
   *
   * Called when `renderIconCircle` is, under the same rule: a slot that reads a value outside
   * its argument changes identity with that value.
   */
  readonly renderIndicators?: ((waypointId: string) => ReactNode) | undefined;
  /**
   * Host menu items for one row, above its own verbs.
   *
   * Per row rather than one node, for the reason `renderIconCircle` is: an item acting on a place
   * has to know which place. A draft row is passed too: a host offering an action a waypoint
   * cannot answer until it is saved decides that itself, from `row.isDraft`.
   *
   * Called when `renderIconCircle` is, under the same rule: a slot that reads a value outside
   * its argument changes identity with that value.
   */
  readonly renderMenuItems?: ((row: WaypointListRow) => ReactNode) | undefined;
}

/**
 * WaypointListItemProps are one row of the list as what compares equal across the list's
 * renders: the row's own facts as primitives, its waypoint by reference, and the host's slots.
 */
interface WaypointListItemProps
  extends
    WaypointListRow,
    Pick<
      WaypointListProps,
      | "agentLockHint"
      | "itineraryId"
      | "onOpen"
      | "onFailure"
      | "readOnly"
      | "renderIconCircle"
      | "renderIndicators"
      | "renderMenuItems"
    > {
  /** The sentence a held row speaks with, resolved by the list, or null for a free row. */
  readonly peerLockHint: string | null;
}

/**
 * WaypointListItem is one row of the list, with the host's slots drawn for it.
 *
 * Memoized, and handed nothing the list builds per render, so a list that renders for a write
 * beside it renders none of its rows and a waypoint that changes renders its own. The disk, the
 * indicators, the menu items and the body's click are built here, inside the boundary: built in
 * the list they are new at each of its renders, and the row's own memo then never holds. It
 * holds for as long as the host hands the list the same slots.
 */
const WaypointListItem = memo(function WaypointListItem({
  agentLockHint,
  isDraft,
  itineraryId,
  lockHolderId,
  name,
  onOpen,
  onFailure,
  peerLockHint,
  readOnly,
  renderIconCircle,
  renderIndicators,
  renderMenuItems,
  waypoint,
}: WaypointListItemProps) {
  const row: WaypointListRow = { isDraft, lockHolderId, name, waypoint };

  return (
    <WaypointRow
      agentLockHint={agentLockHint}
      iconCircle={renderIconCircle(row)}
      indicators={renderIndicators?.(waypoint.id)}
      // A draft row has no server identity to scope a mutation by, so its verbs aim at the
      // session's own draft instead, and it has no saved geometry to move.
      itineraryId={isDraft ? undefined : itineraryId}
      menuItems={renderMenuItems?.(row)}
      mode={waypoint.mode}
      name={name}
      onBodyClick={onOpen === undefined ? undefined : () => onOpen(row)}
      onFailure={onFailure}
      peerLockHint={peerLockHint}
      readOnly={readOnly}
      session={isDraft}
      waypoint={isDraft ? null : waypoint}
      waypointId={waypoint.id}
    />
  );
});

/**
 * WaypointList is the studio's waypoint editor: the saved waypoints in position order, the
 * in-flight create draft appended while one is open, and the host's add control below.
 *
 * **The fallback names are counted over what is RENDERED, not over what is saved.** A waypoint
 * carries no name until someone gives it one, and the fallback numbers it among its same-icon
 * siblings, so the draft row a user is about to name has to be in that count, or it reads
 * "Water #2" until it commits and then jumps to "Water #3".
 */
export const WaypointList = ({
  agentLockHint = null,
  addControl,
  emptyState,
  iconLabel,
  itineraryId,
  label,
  onOpen,
  onFailure,
  peerLockHint,
  readOnly = false,
  renderIconCircle,
  renderIndicators,
  renderMenuItems,
  waypoints,
}: WaypointListProps) => {
  const { draftWaypointId, lockHolderIds, rows } = useWaypointList({ itineraryId, waypoints });

  return (
    <Stack>
      <EditorListSection
        // The counter states the SAVED list: an in-flight draft is a waypoint the itinerary does
        // not have yet, and counting it would read one too many for as long as the session is open.
        count={waypoints.length}
        label={label}
      >
        {rows.length === 0 && emptyState !== undefined ? (
          // The empty-state explainer is static copy, not a selectable row, so it opts out of the
          // section's row hover and pointer affordance.
          <div className="mtya-editor-list-empty">{emptyState}</div>
        ) : null}
        {rows.map((waypoint, index) => {
          const holderId = lockHolderIds.get(waypoint.id) ?? null;

          return (
            <WaypointListItem
              agentLockHint={agentLockHint}
              isDraft={waypoint.id === draftWaypointId}
              itineraryId={itineraryId}
              key={waypoint.id}
              lockHolderId={holderId}
              name={
                waypoint.name !== null && waypoint.name !== ""
                  ? waypoint.name
                  : defaultWaypointName(
                      iconLabel(waypoint.icon),
                      waypointIconOccurrence(rows, index),
                    )
              }
              onFailure={onFailure}
              onOpen={onOpen}
              peerLockHint={holderId === null ? null : (peerLockHint?.(holderId) ?? null)}
              readOnly={readOnly}
              renderIconCircle={renderIconCircle}
              renderIndicators={renderIndicators}
              renderMenuItems={renderMenuItems}
              waypoint={waypoint}
            />
          );
        })}
      </EditorListSection>

      {addControl}
    </Stack>
  );
};
