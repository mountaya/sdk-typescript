import { Group } from "@mantine/core";
import { memo } from "react";

import type { UnitFormatOptions } from "@mountaya/elements/profile";

import { usePluginSlot } from "../../headless/hooks/usePluginSlot.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { PluginProfileHeader } from "../../plugins/components/PluginProfileHeader.js";
import { type SegmentOption, SegmentSelect } from "../../segments/components/SegmentSelect.js";
import { ItineraryActionsMenu } from "./ItineraryActionsMenu.js";
import { ProfilePaceControl } from "./ProfilePaceControl.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = [
  "agentLock",
  "itineraryActions",
  "profile",
  "publish",
  "segment",
  "segments",
] as const;

/**
 * The chooser and the menu behind memo boundaries: the row renders whenever the profile does,
 * and neither moves with a scrub.
 */
const ActionsMenu = memo(ItineraryActionsMenu);
const SegmentChooser = memo(SegmentSelect);

/**
 * ProfileHeaderControlsProps carry what the control group of the characteristics row reads:
 * the profile's own props it hands on, the pace the chain was committed at, and whether the
 * pace control is shown.
 */
interface ProfileHeaderControlsProps {
  /** The rate the chain's figures were committed at, or null where the segments state none. */
  readonly committedPaceKmh: number | null;
  /** The id of the user who created the itinerary, or undefined in a preview. */
  readonly createdById?: string | undefined;
  /** Whether the profile is drawn in an embed, which shows no menu and no host chrome. */
  readonly embedded: boolean;
  /** The itinerary the actions menu acts on, or null in a preview, which mounts no menu. */
  readonly itineraryId: string | null;
  /** Whether the co-pilot drives, which holds the segment chooser. */
  readonly locked: boolean;
  /** Reports the reader's own pace, or null as they go back to the author's. */
  readonly onPaceKmhChange?: ((paceKmh: number | null) => void) | undefined;
  /** Told the segment the reader picks, or null for the whole chain. */
  readonly onSegmentSelect: (segmentId: string | null) => void;
  /** The id of the organization that owns the itinerary, or null in a preview. */
  readonly organizationId: string | null;
  /** The reader's own rate, in kilometers per hour, or null for the committed one. */
  readonly paceKmh: number | null;
  /** Whether the pace control is shown: offered, with a chart and a row to sit in. */
  readonly paceShown: boolean;
  /** Whether the itinerary has a publication. */
  readonly published: boolean;
  /** How many segments the itinerary holds. */
  readonly segmentCount: number;
  /** The segments the chooser offers. */
  readonly segmentOptions: SegmentOption[];
  /** The segment the chooser shows picked, or null for the whole chain. */
  readonly selectedSegmentId: string | null;
  /** The units the pace is written in. */
  readonly unitFormat: UnitFormatOptions;
}

/**
 * ProfileHeaderControls is the control group of the characteristics row, where the profile
 * keeps what a reader operates: the pace, the segment chooser, the itinerary's menu and a
 * host's own header chrome.
 */
export const ProfileHeaderControls = ({
  committedPaceKmh,
  createdById,
  embedded,
  itineraryId,
  locked,
  onPaceKmhChange,
  onSegmentSelect,
  organizationId,
  paceKmh,
  paceShown,
  published,
  segmentCount,
  segmentOptions,
  selectedSegmentId,
  unitFormat,
}: ProfileHeaderControlsProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const pluginHeader = usePluginSlot("profile.header", { itineraryId: itineraryId ?? null });

  return (
    <Group align="center" gap="xs" wrap="nowrap">
      {/* The reader's own travel rate, offered only where the publisher asked for
          it. It sits in the CONTROL group of the characteristics row, beside the
          segment chooser, because that is where this profile keeps the things a
          reader operates, and because the figures it moves are the ones in the
          same row, a few centimeters to the left.

          It is SpeedInput compact: the same control the suggestion panel and the
          segment popover mount, so a rate is asked for the same way wherever it is
          asked for and the reader's two unit preferences (km/h, mph, min/km,
          min/mi) apply here as well. Compact is what lets it share the row's
          single baseline with the chooser, which captions itself no more than this
          does. */}
      {paceShown && onPaceKmhChange !== undefined ? (
        <ProfilePaceControl
          committedPaceKmh={committedPaceKmh}
          onPaceKmhChange={onPaceKmhChange}
          paceKmh={paceKmh}
          unitFormat={unitFormat}
        />
      ) : null}
      {/* The segment chooser appears only for a multi-segment itinerary: a
          single-segment route has nothing to choose between, so the picker is
          suppressed, as the export dialog's chooser is. Applies to
          both the in-app studio and the embed. */}
      {segmentOptions.length > 1 ? (
        <SegmentChooser
          allSegmentsLabel={words.segment.allSegments}
          ariaLabel={words.segment.label}
          className="mtya-profile-segment-select"
          disabled={locked}
          onChange={onSegmentSelect}
          options={segmentOptions}
          size="xs"
          value={selectedSegmentId}
        />
      ) : null}
      {/* The public embed shows no three-dot menu (editing/sharing actions are
          owner-only, and its download lives in a top-right map control); the
          in-app studio renders the actions menu beside the chooser. */}
      {embedded ? null : itineraryId ? (
        <ActionsMenu
          createdById={createdById}
          itineraryId={itineraryId}
          organizationId={organizationId ?? undefined}
          position="top-end"
          published={published}
          segmentCount={segmentCount}
        />
      ) : null}
      {/* A host's own header chrome, beside the chooser and the menu. Gated on the same
          `embedded` flag they are: an embed's header is the publisher's surface, and a
          visitor of theirs has no session a contribution could act on. */}
      {embedded ? null : <PluginProfileHeader items={pluginHeader} />}
    </Group>
  );
};
