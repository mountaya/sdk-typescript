import { Tooltip } from "@mantine/core";
import type { CSSProperties, ReactElement } from "react";

import { selectAgentEntityLocked } from "@mountaya/studio";

import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { flattenLockLabel, lockTooltipStyles } from "../../rows/components/lockChrome.js";
import { iconSizes } from "../../rules/sizing.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["agentLock"] as const;

/**
 * agentTint tints the glyph beside it.
 *
 * A style rather than a prop: the glyph paints from `currentColor` and takes no colour of
 * its own, which is what lets an installed set be swapped without losing the palette.
 * Hoisted so it is one object rather than a fresh literal on every render.
 */
const agentTint = { color: "var(--mantine-color-blue-6)" } satisfies CSSProperties;

/**
 * AgentEntityIndicatorProps name the itinerary entity a row renders: a segment or a
 * waypoint, keyed by its id. It mirrors the peer indicator's selection set; a zone is
 * not an itinerary row, so it is outside the kind union.
 */
export interface AgentEntityIndicatorProps {
  /** The id of the segment or the waypoint the row renders. */
  readonly id: string;
  /** Which kind of itinerary entity `id` names. */
  readonly kind: "segment" | "waypoint";
}

/**
 * AgentEntityIndicator renders the co-pilot's editing badge on the segment/waypoint
 * row the active agent run is touching: an `agent` glyph in the primary blue, the
 * co-pilot's counterpart of the peer indicator's pencil badge. It reads a SINGLE narrow
 * slot (this entity's agent lock) so a lock landing on a different entity never re-renders
 * the row, and it mounts NOTHING when the entity is unlocked, so an untouched row shows no
 * chrome. The glyph sits inside a role="img" span carrying the "the co-pilot is editing
 * this…" label: a bare <svg> the tooltip only describes is not reliably announced, so the
 * wrapping element owns the accessible name and the tooltip is the pointer echo, the same
 * accessible markup the pencil badge uses.
 */
export const AgentEntityIndicator = ({
  id,
  kind,
}: AgentEntityIndicatorProps): ReactElement | null => {
  const words = useStudioScopedStrings(SECTIONS);
  const locked = useUiStore((state) => selectAgentEntityLocked(kind, id)(state));

  if (!locked) {
    return null;
  }

  const label = words.agentLock.editingThis;

  return (
    <Tooltip label={label} position="right" styles={lockTooltipStyles} withArrow>
      <span aria-label={flattenLockLabel(label)} role="img">
        <Glyph name="agent" size={iconSizes.sm} style={agentTint} />
      </span>
    </Tooltip>
  );
};
