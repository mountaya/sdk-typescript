import { Button, Group, Tooltip } from "@mantine/core";

import {
  canEditOwnedResource,
  collabResourceKey,
  selectActiveEditEngine,
  selectZoneEditDirty,
} from "@mountaya/studio";

import { useCollabOrganizationId } from "../../collab/hooks/useCollabOrganizationId.js";
import { useStudioEntitlement } from "../../headless/hooks/useStudioEntitlement.js";
import { useStudioUserId } from "../../headless/hooks/useStudioUserId.js";
import { useUiStoreShallow } from "../../headless/hooks/useUiStoreShallow.js";
import {
  useStudioOrganizations,
  useStudioOrganizationsStated,
} from "../../headless/providers/organizations.js";
import { useStudioPeerName } from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { PublicationSettledPill } from "../../publication/components/PublicationSettledPill.js";
import { PublicationStatus } from "../../publication/components/PublicationStatus.js";
import { usePublicationHint } from "../../publication/hooks/usePublicationHint.js";
import { usePublishableScope } from "../../publication/hooks/usePublishableScope.js";
import { usePublishZone } from "../../publication/hooks/usePublishZone.js";
import { menuActionIcons } from "../../rules/menuActions.js";
import { iconSizes } from "../../rules/sizing.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["collab", "publish"] as const;

const PublishIcon = menuActionIcons.publish;

/**
 * ZoneSubHeader is the band under the zone panel's header that answers "what does the public see
 * of this zone?" and offers the one act that changes that answer. It is the zone's twin of
 * {@link ItinerarySubHeader}, and reads exactly as it does: one row, the state on the left (a
 * coloured mark, the state's word, the dimmed age of what is live, the sentence on hover) and the
 * act on the right, standing down with its reason rather than unmounting, so the form below it
 * never moves.
 *
 * - A PERSONAL zone shows the gray Personal pill: the personal space publishes nothing.
 * - A zone with nothing left to publish shows the lime, checked Up to date pill, which answers
 *   nothing. Withdrawal is the zone action menu's, one row above, as the itinerary's is.
 * - A reader who may not edit the zone, or who does not hold the `publish` entitlement (an
 *   organization whose agreement does not include Map Publishing), is told the state and offered
 *   no act.
 * - Otherwise the Publish button, standing down with the reason on hover while a collaborator
 *   holds the zone, while the co-pilot drives, or while an edit is open that publishing would
 *   freeze half-finished.
 *
 * One rule differs from the itinerary's band, and it is the verb's own: a reshape of this zone
 * that holds what was saved is no open edit. A hand-drawn zone opens with its reshape armed, so
 * that session is the panel at rest; what stands the act down is what the reader changed and has
 * not saved (a shape, or a field of the zone form, which the form states on the store) or an edit
 * of anything else. The verb gives the reader's own lock back for the length of the request, so
 * the server's lock rule is met.
 *
 * It renders nothing while no saved zone is bound: a create has no publication yet.
 */
export const ZoneSubHeader = () => {
  const words = useStudioScopedStrings(SECTIONS);

  // One narrow read serves the whole band: the zone it states and the blockers it gates on. The lock map is read by reference, so a peer's cursor frame does not re-render the band.
  const { agentDriving, editing, lockHolderId, zone } = useUiStoreShallow((state) => {
    const active = state.activeZone;
    const locks = active
      ? state.collabByResource[collabResourceKey({ id: active.id, kind: "zones" })]?.locks
      : undefined;
    const engine = selectActiveEditEngine(state);

    return {
      agentDriving: state.agentDriving,
      // The rule `studio.zone.publish` refuses by: an edit of anything else, an unsaved reshape
      // of this zone, or the zone form holding fields its reader has not saved.
      editing:
        state.zoneFormUnsaved ||
        (engine !== null &&
          (engine.kind !== "zone" || engine.zoneId !== active?.id || selectZoneEditDirty(state))),
      // The mirrored map holds only collaborators' locks: the session drops the reader's own.
      lockHolderId: Object.values(locks ?? {})[0] ?? null,
      zone: active,
    };
  });

  // The member read is deferred to the rare contested case: with no lock held there is no name
  // to resolve, so the list is never fetched.
  const resolveName = useStudioPeerName(useCollabOrganizationId());
  const { pending, publish } = usePublishZone(zone?.id ?? "");
  const { detail, hint, label, state } = usePublicationHint(zone ?? undefined, "zone");
  const publishable = usePublishableScope(zone?.organization_id);
  const publishHeld = useStudioEntitlement("publish");

  // Publishing writes the zone, so it takes the write grant in a scope that takes a zone write: a
  // write role in its organization, read from the host's roster. A host that states no roster
  // states no roles, and the act is offered, as the API decides.
  const userId = useStudioUserId();
  const stated = useStudioOrganizationsStated();
  const { writable, writeRefusal } = useStudioOrganizations();
  const editable =
    zone !== null &&
    (!stated ||
      ((writeRefusal?.("zone", zone.organization_id) ?? null) === null &&
        canEditOwnedResource(
          { createdById: zone.created_by.id, organizationId: zone.organization_id },
          userId,
          writable.writableOrgIds,
        )));

  if (!zone) {
    return null;
  }

  // A bound zone is always held, so neither the loading nor the error state reaches here, as in
  // the itinerary's band.
  const settled = state === "published";

  let blockedReason: string | null = null;
  if (lockHolderId !== null) {
    const name = resolveName(lockHolderId);
    blockedReason = name === null ? words.collab.locked : words.publish.zone.blockedByPeer(name);
  } else if (agentDriving) {
    blockedReason = words.publish.zone.blockedByAgent;
  } else if (editing) {
    blockedReason = words.publish.zone.blockedByEdit;
  }

  if (!publishable) {
    return (
      <Group className="mtya-subheader-band" gap="xs" justify="space-between" wrap="nowrap">
        <PublicationStatus detail={detail} hint={hint} label={label} state={state} />
        <Tooltip label={words.publish.zone.personalHint}>
          {/* The shim keeps this identical to the blocked-action shape below. */}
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
          {/* A disabled Button does not bubble pointer events to its Tooltip parent, so the
              span shim restores the hover surface without changing the disabled affordance. */}
          <span>{action}</span>
        </Tooltip>
      )}
    </Group>
  );
};
