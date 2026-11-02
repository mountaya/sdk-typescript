import { Button, Group, Tooltip } from "@mantine/core";

import { collabResourceKey, selectActiveEditEngine } from "@mountaya/studio";

import { useCollabOrganizationId } from "../../collab/hooks/useCollabOrganizationId.js";
import { useStudioEntitlement } from "../../headless/hooks/useStudioEntitlement.js";
import { useUiStoreShallow } from "../../headless/hooks/useUiStoreShallow.js";
import { useStudioPeerName } from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { PublicationSettledPill } from "../../publication/components/PublicationSettledPill.js";
import { PublicationStatus } from "../../publication/components/PublicationStatus.js";
import { usePublicationHint } from "../../publication/hooks/usePublicationHint.js";
import { usePublishableScope } from "../../publication/hooks/usePublishableScope.js";
import { usePublishItinerary } from "../../publication/hooks/usePublishItinerary.js";
import { menuActionIcons } from "../../rules/menuActions.js";
import { iconSizes } from "../../rules/sizing.js";
import { useItineraryEditable } from "../hooks/useItineraryEditable.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["collab", "publish"] as const;

const PublishIcon = menuActionIcons.publish;

/**
 * ItinerarySubHeader is the band under the editor's header that answers "what does
 * the public see?" and offers the one act that changes that answer.
 *
 * It is its own band because publication is a different KIND of statement from
 * everything else in the header. The header names the itinerary (what it is called,
 * what it is routed for, how far it goes), all of which the user is editing.
 * Publication is about a second copy of the itinerary that other people see, and a
 * mark for it beside the activity would make the header a list of unlike facts. Given
 * a rule of its own, the header stays identity and this band stays one decision.
 *
 * It is ONE row: the state on the left, the act on the right. Three rows (a filled
 * badge, a button, and a sentence beneath) would say the same thing three times
 * ("MODIFIÉ", "Publier les modifications", "Modifié depuis votre dernière publication")
 * in the loudest ink on the panel. The state is a coloured dot and a word, the age of
 * what is live follows it in the dimmed metadata idiom the rows use, and the sentence
 * sits in the line's tooltip, where an explanation belongs once the state itself is
 * legible. The button keeps only the verb: the line beside it already says what changed.
 *
 * With nothing left to publish the button stops being a verb: a lime, checked "Up to date"
 * pill, the studio's locked-status treatment for a state that is settled. A DISABLED
 * button is the wrong shape for it: gray and dimmed reads as a primary action the panel
 * has broken, when the truth is that the work is done. That state outranks every blocker
 * below it, because a peer holding a segment cannot make a settled itinerary un-settled.
 *
 * The pill answers nothing. Withdrawal is not offered on this band at all: the itinerary
 * action menu sits in the header one row above and carries the Unpublish item, and a
 * dropdown here holding that single act would put the same verb on screen twice, one row
 * apart.
 *
 * It is ALWAYS mounted for an open itinerary, and the action is always rendered, standing
 * down with its reason on hover rather than unmounting. A band that disappeared whenever
 * there was nothing to publish would make the segment list jump up the panel the moment a
 * publish lands and jump back down on the next edit. A row that moves under the user is
 * worse than a row that spends its height saying "everything is live", which is a thing
 * worth knowing anyway.
 *
 * Two readers are offered no act. One who may not edit the itinerary, a member whose role reads
 * only among them: publishing writes it. And one who does not hold the `publish` entitlement,
 * whose organization's agreement does not include Map Publishing: what they would publish is
 * served to nobody. The band says what the public sees and offers no act, at the same height.
 *
 * The row cannot clip at any panel width or in any language: the action is fixed-width
 * and never shrinks, and the status text gives up its width first and ellipsises. The
 * dot and the state word are what must survive, and both are before the truncation
 * point.
 *
 * The action stands down, with the reason on hover, whenever something is in flight
 * that publishing would freeze half-finished: a collaborator holding any of the
 * itinerary's entities, the co-pilot driving, or the local user's own open edit.
 * Those are the same preconditions the tool re-checks and the server enforces;
 * showing them here just saves a doomed round-trip.
 */
export const ItinerarySubHeader = () => {
  const words = useStudioScopedStrings(SECTIONS);

  // One narrow read serves the whole band: the publication state it renders and the
  // three blockers it gates on. The lock map is read by reference (the store replaces
  // it only when a lock actually moves), so a peer's cursor frame does not re-render
  // this band.
  const { agentDriving, editing, itinerary, lockHolderId } = useUiStoreShallow((state) => {
    const active = state.activeItinerary;
    const locks = active
      ? state.collabByResource[collabResourceKey({ id: active.id, kind: "itineraries" })]?.locks
      : undefined;

    return {
      agentDriving: state.agentDriving,
      editing: selectActiveEditEngine(state) !== null,
      itinerary: active,
      // The mirrored map only ever holds PEERS' locks (the session drops the local
      // user's own echoes), so any entry here is a collaborator's hold. The local
      // user's uncommitted edit is the `editing` blocker instead.
      lockHolderId: Object.values(locks ?? {})[0] ?? null,
    };
  });

  // The member read is deferred to the rare contested case: with no lock held there
  // is no name to resolve, so the list is never fetched.
  const resolveName = useStudioPeerName(useCollabOrganizationId());
  const { pending, publish } = usePublishItinerary(itinerary?.id ?? "");
  const { detail, hint, label, state } = usePublicationHint(itinerary ?? undefined);

  // Called BEFORE the early return below, so the hook order is unconditional. The wire
  // schema makes `organization_id` a required non-null field, so the only absent case
  // here is "no itinerary open", which the return handles.
  const publishable = usePublishableScope(itinerary?.organization_id);

  // Publishing is a Map Publishing act, which the `publish` entitlement answers, read live so an
  // agreement that changes mid-session shows or hides the act at once.
  const publishHeld = useStudioEntitlement("publish");

  // Publishing writes the itinerary, so a reader who may not edit it is offered no act.
  const editable = useItineraryEditable(
    itinerary
      ? { createdById: itinerary.created_by.id, organizationId: itinerary.organization_id }
      : null,
  );

  if (!itinerary) {
    return null;
  }

  // Only three states can reach here: publicationStateOf answers "loading" and
  // "error" for a MISSING itinerary, and this band already returned above in that
  // case. So a settled itinerary is exactly a published one with nothing behind it.
  const settled = state === "published";

  // The blockers in the order they can be explained: a peer can be named, the co-pilot
  // is a static reason, and the local edit is the user's own to finish. Having nothing
  // left to publish is NOT among them: it is not a refusal, and it takes the settled
  // treatment below instead.
  let blockedReason: string | null = null;
  if (lockHolderId !== null) {
    const name = resolveName(lockHolderId);
    blockedReason = name === null ? words.collab.locked : words.publish.blockedByPeer(name);
  } else if (agentDriving) {
    blockedReason = words.publish.blockedByAgent;
  } else if (editing) {
    blockedReason = words.publish.blockedByEdit;
  }

  // The two states that take no act are answered before the publish button: a PERSONAL
  // itinerary first, then a settled one.
  //
  // A PERSONAL itinerary can never be published, so the band shows a state rather than an
  // act. It is checked first, above settled, because it outranks everything below it: a
  // personal itinerary cannot become settled, blocked, or dirty in any way that would make
  // publishing possible, so every reason below would be explaining the absence of an act
  // that was never available. A gray disabled Button is the wrong shape for it, for the
  // same reason the settled state rejects one: dimmed reads as a primary action the panel
  // has broken. It mirrors the settled pill instead: `component="div"` keeps a control that
  // answers nothing out of the tab order, and the tooltip + span shim carry the reason to the
  // pointer. PublicationStatus beside it still reads "Draft", which is true and stays true.
  //
  // With nothing left to publish the control stops being a publish action: it becomes the
  // lime, checked pill the studio draws for a settled, locked state. A DISABLED button is the
  // wrong shape for it: gray and dimmed reads as a primary action the panel has broken, when
  // the truth is that the work is done. It outranks every blocker above: a peer holding a
  // segment cannot make a settled itinerary un-settled, so naming them here would explain the
  // absence of an act that had nothing to do anyway. It is pure status and carries no act of
  // its own. `component="div"` keeps it out of the tab order (a Button that answers nothing
  // is a dead stop for a keyboard user) and the stylesheet's `.mtya-subheader-settled`
  // finishes the job for the pointer. Withdrawal is the itinerary action menu's, one row
  // above in the header, so a dropdown here offering it as well would put the same verb on
  // screen twice.
  if (!publishable) {
    return (
      <Group className="mtya-subheader-band" gap="xs" justify="space-between" wrap="nowrap">
        <PublicationStatus detail={detail} hint={hint} label={label} state={state} />
        <Tooltip label={words.publish.personal.hint}>
          {/* A Button rendered as a div bubbles its own pointer events, but the shim keeps
              this identical to the blocked-action shape one branch below. */}
          <span>
            <Button color="gray" component="div" size="compact-xs" variant="light">
              {words.publish.personal.label}
            </Button>
          </span>
        </Tooltip>
      </Group>
    );
  }

  if (settled) {
    return (
      <Group className="mtya-subheader-band" gap="xs" justify="space-between" wrap="nowrap">
        <PublicationStatus detail={detail} hint={hint} label={label} state={state} />
        <PublicationSettledPill label={words.publish.upToDate} />
      </Group>
    );
  }

  // A reader who may not edit the itinerary, a member whose role reads only among them, or who
  // does not hold `publish`, is told what the public sees and offered nothing to change it: the
  // band keeps its height, so the list below it does not move, and the state is what it says.
  if (!editable || !publishHeld) {
    return (
      <Group className="mtya-subheader-band" gap="xs" justify="space-between" wrap="nowrap">
        <PublicationStatus detail={detail} hint={hint} label={label} state={state} />
      </Group>
    );
  }

  const action = (
    <Button
      disabled={blockedReason !== null}
      leftSection={<PublishIcon size={iconSizes.sm} />}
      loading={pending}
      onClick={publish}
      size="compact-xs"
      variant="filled"
    >
      {words.publish.action}
    </Button>
  );

  return (
    <Group className="mtya-subheader-band" gap="xs" justify="space-between" wrap="nowrap">
      <PublicationStatus detail={detail} hint={hint} label={label} state={state} />

      {blockedReason === null ? (
        action
      ) : (
        <Tooltip label={blockedReason}>
          {/* A disabled Button does not bubble pointer events to its Tooltip parent,
              so the reason would stay unreachable; the span shim restores the hover
              surface without changing the disabled affordance. */}
          <span>{action}</span>
        </Tooltip>
      )}
    </Group>
  );
};
