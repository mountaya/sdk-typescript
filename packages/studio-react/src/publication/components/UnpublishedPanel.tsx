import { Button, Center, Stack, Text } from "@mantine/core";

import { useStudioEntitlement } from "../../headless/hooks/useStudioEntitlement.js";
import { useStudioBillingGate } from "../../headless/providers/billingGate.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { useItineraryEditable } from "../../itinerary/hooks/useItineraryEditable.js";
import { menuActionIcons } from "../../rules/menuActions.js";
import { iconSizes } from "../../rules/sizing.js";
import { usePublishableScope } from "../hooks/usePublishableScope.js";
import { usePublishItinerary } from "../hooks/usePublishItinerary.js";
import { PublicationBadge } from "./PublicationBadge.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["publish"] as const;

const PublishIcon = menuActionIcons.publish;

/**
 * UnpublishedPanelProps carry the itinerary the panel offers to publish. The caller
 * decides WHEN to render it (the publication state is "unpublished"); the panel only
 * owns the message and the action.
 */
export interface UnpublishedPanelProps {
  itineraryId: string;
  /**
   * The itinerary's owning organization, which decides whether publishing is offered at all.
   *
   * The FACT, not the conclusion: the panel asks `usePublishableScope` itself rather than
   * taking a `canPublish` boolean, exactly as ItineraryActionsMenu takes `organizationId`
   * rather than `canEmbed`. A host passing the conclusion would be a second place the rule
   * lives, and a host that got it wrong would be silently trusted.
   *
   * Null is an answer: a personal itinerary names no organization, and the panel states the
   * rule in the act's place. Omitted (or the empty string a surface yields mid-read) is no
   * answer yet, and the panel offers publishing: an unanswered question is not a refusal, and
   * it is also the right default for a host that states no owner at all.
   */
  organizationId?: string | null | undefined;
}

/**
 * UnpublishedPanel is what a surface shows in place of its own body when the itinerary
 * has never been published and the thing it produces cannot exist without one.
 *
 * That is every surface that acts on the publication but the share link: the exported file, the
 * printed directions, the embed frame and the recorded video are all artifacts made NOW
 * out of a snapshot, and there is no snapshot to make them from. The honest answer is
 * this panel rather than a rendered draft: a draft preview would show a working map for
 * an embed that serves an empty one, which is how a publisher ends up shipping a broken
 * snippet. It states the cause and offers the single act that fixes it, so the dead end
 * is one click deep rather than a mystery. The share link stays usable, and
 * carries {@link PublicationNotice} instead.
 *
 * It leads with the same badge the editor's own surfaces show, so a publisher who has
 * just read "Draft" in the sidenav meets the same word here rather than having to work
 * out that the two are describing one state.
 *
 * For a PERSONAL itinerary the panel keeps its shape and drops its act: publishing is not
 * merely unavailable now, it is unavailable at all, so offering the button would make this a
 * dead end one click deeper rather than none. The two lines change to name that rule, and the
 * host's `publicationPrompt` takes the button's place: the host attaches its own action there,
 * through the `billingGate` seam, and the studio writes none of it.
 *
 * Publishing writes the itinerary, so the button is offered only to a reader who may edit it: a
 * write role in the organization that owns it, which holds Map Studio. A member whose role reads
 * only reads why the surface is empty and is offered no act, and so does a reader who does not
 * hold the `publish` entitlement, whose organization's agreement does not include Map
 * Publishing.
 */
export const UnpublishedPanel = ({ itineraryId, organizationId }: UnpublishedPanelProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const { pending, publish } = usePublishItinerary(itineraryId);
  const publishable = usePublishableScope(organizationId);
  const { publicationPrompt } = useStudioBillingGate(organizationId ?? null);
  // Only an organization's itinerary reaches the button, so the organization's arm of the grant
  // is the one that answers, and no author is needed.
  const editable = useItineraryEditable({ createdById: undefined, organizationId });
  const publishHeld = useStudioEntitlement("publish");

  // Refused only on a KNOWN owner. An id left out, or the empty string a surface yields
  // mid-read, means the question has not been answered yet: reading that as "personal" would
  // put this panel's refusal in front of every reader for the length of the draft's own fetch,
  // and would withhold publishing outright from a host that states no owner at all.
  //
  // Null is known. A personal resource names no organization on the wire, the scope rule
  // answers false for it, and the studio refuses `studio.itinerary.publish` for it, so a
  // button here would be a dead end one click deeper.
  const answered = organizationId !== undefined && organizationId !== "";
  if (answered && !publishable) {
    return (
      <Center flex={1} p="xl">
        <Stack align="center" gap="md" maw={420}>
          <PublicationBadge state="unpublished" />
          <Stack align="center" gap="xxs">
            <Text variant="section-label">{words.publish.personal.title}</Text>
            <Text c="dimmed" ta="center">
              {words.publish.personal.description}
            </Text>
          </Stack>
          {publicationPrompt}
        </Stack>
      </Center>
    );
  }

  return (
    <Center flex={1} p="xl">
      <Stack align="center" gap="md" maw={420}>
        <PublicationBadge state="unpublished" />
        <Stack align="center" gap="xxs">
          {/* A section heading, not a second dialog title: this panel is a dialog BODY
              (the blocked export and directions dialogs render it), and the shell above
              already owns the 600-weight md heading. */}
          <Text variant="section-label">{words.publish.preview.unpublishedTitle}</Text>
          <Text c="dimmed" ta="center">
            {words.publish.preview.unpublishedDescription}
          </Text>
        </Stack>
        {/* Offered while the owner is not known yet, as the scope rule above is: an unanswered
            question is not a refusal. A viewer without `publish` is offered none. */}
        {publishHeld && (editable || !answered) ? (
          <Button
            leftSection={<PublishIcon size={iconSizes.sm} />}
            loading={pending}
            onClick={publish}
          >
            {words.publish.action}
          </Button>
        ) : null}
      </Stack>
    </Center>
  );
};
