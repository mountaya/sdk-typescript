import { Alert, Button, Group, Text } from "@mantine/core";

import type { PublicationState } from "@mountaya/studio/strings";

import { useStudioEntitlement } from "../../headless/hooks/useStudioEntitlement.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { useItineraryEditable } from "../../itinerary/hooks/useItineraryEditable.js";
import { iconSizes } from "../../rules/sizing.js";
import { usePublishItinerary } from "../hooks/usePublishItinerary.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["publish"] as const;

/**
 * PublicationNoticeProps carry the itinerary the notice offers to publish, its owning
 * organization and which of the two non-live states to name. The caller decides WHEN to render
 * it; the notice owns the line and the action.
 */
export interface PublicationNoticeProps {
  itineraryId: string;
  /**
   * The itinerary's owning organization, which decides whether the reader is offered the act.
   *
   * The FACT, not the conclusion, as {@link UnpublishedPanel} takes it: the notice asks whether
   * the reader may edit the itinerary itself. Omitted (or the empty string a surface yields
   * mid-read) is no answer yet, and the notice offers publishing: an unanswered question is not
   * a refusal.
   */
  organizationId?: string | null | undefined;
  state: Extract<PublicationState, "dirty" | "unpublished">;
}

/**
 * PublicationNotice tells a publisher that what sits beside it is the PUBLISHED
 * itinerary, not the one they have been editing.
 *
 * It is the one warning for every surface that hands the itinerary to somebody else:
 * the share link, the downloaded file, the printed directions, the embed snippet and
 * the recorded video. Each acts on the publication, so once the draft moves ahead
 * they all silently stop matching the editor. Without this the divergence is invisible
 * and reads as a bug ("I changed that, why is it not here?"); with it, the difference
 * is the point and the fix is one click away. Wording it for any one of them in
 * particular would defeat the purpose, which is that a publisher meets the SAME
 * sentence and the same button wherever they go.
 *
 * It belongs ON the thing that is stale (the preview column, the link field, the
 * sheet about to be generated), not at the top of a settings rail. That is where the
 * caveat means something; putting it above the controls instead would cost the rail its most
 * valuable space and, in the video wizard, would show it only on the final step, so the
 * steps before it would tune a camera against a stale preview with no signal at all. One
 * compact line keeps it a caveat rather than an alarm: nothing here is broken.
 *
 * The never-published state reads here too, for the surfaces that stay usable without
 * a publication. A share link is one: it is a promise about a URL that stays valid
 * across a later publish, so it is minted and copyable either way and the notice is
 * all the reader needs. The surfaces that produce an artifact NOW from nothing (a
 * file, a print, an embed frame, a recording) block on UnpublishedPanel instead.
 *
 * It takes no scope gate of its own, and the omission is deliberate rather than an oversight.
 * A PERSONAL itinerary can never be published, so it can never be `dirty` (the state that
 * needs the warning), and its one `unpublished` call site is the share modal, which never
 * renders it for one: the `studio.share.open` handler refuses a personal itinerary it can see,
 * and a modal that opens anyway reads the draft and shows the share-link rule in place of the
 * link and everything below it. A guard here would be a second home for the rule with no case
 * that reaches it.
 *
 * The button follows the rule every Publish in the studio follows. Publishing writes the
 * itinerary, so it is offered only to a reader who may edit it (a write role in the organization
 * that owns it), and only where that organization's agreement includes Map Publishing (the
 * `publish` entitlement). A member whose role only reads, and a viewer without the entitlement,
 * read the line and are offered no act.
 */
export const PublicationNotice = ({
  itineraryId,
  organizationId,
  state,
}: PublicationNoticeProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const { pending, publish } = usePublishItinerary(itineraryId);
  const publishHeld = useStudioEntitlement("publish");
  // Only an organization's itinerary is ever published, so the organization's arm of the grant
  // is the one that answers, and no author is needed.
  const editable = useItineraryEditable({ createdById: undefined, organizationId });
  const answered = organizationId !== undefined && organizationId !== "";

  return (
    <Alert
      color="orange"
      icon={<Glyph name="warning" size={iconSizes.md} />}
      p="xs"
      title={null}
      variant="light"
    >
      <Group gap="sm" justify="space-between" wrap="nowrap">
        <Text fz="xs">{words.publish.notice[state]}</Text>
        {/* The verb follows the state: an itinerary with edits behind it publishes
            those changes, one with no publication at all publishes for the first
            time. Same button, same place, same weight. */}
        {/* Offered while the owner is not known yet: an unanswered question is not a refusal. */}
        {publishHeld && (editable || !answered) ? (
          <Button
            color="orange"
            flex="0 0 auto"
            loading={pending}
            onClick={publish}
            size="compact-xs"
          >
            {state === "dirty" ? words.publish.actionDirty : words.publish.action}
          </Button>
        ) : null}
      </Group>
    </Alert>
  );
};
