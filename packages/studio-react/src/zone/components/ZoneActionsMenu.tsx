import { ActionIcon, Menu } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { useCallback } from "react";

import {
  canEditOwnedResource,
  type ToolResult,
  type ZoneEditLevel,
  type ZoneEditMode,
} from "@mountaya/studio";
import { failureAlertFor } from "@mountaya/studio/strings";

import { usePluginSlot } from "../../headless/hooks/usePluginSlot.js";
import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioUserId } from "../../headless/hooks/useStudioUserId.js";
import { useStudioVerbHeld } from "../../headless/hooks/useStudioVerbHeld.js";
import {
  useStudioOrganizations,
  useStudioOrganizationsStated,
} from "../../headless/providers/organizations.js";
import {
  type ScopedStudioStrings,
  StudioStringsScope,
  useStudioScopedStrings,
} from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { ConfirmModal } from "../../modals/components/ConfirmModal.js";
import { PluginMenuItems } from "../../plugins/components/PluginMenuItems.js";
import { DisabledMenuItem } from "../../primitives/components/DisabledMenuItem.js";
import { menuActionIcons } from "../../rules/menuActions.js";
import { iconSizes } from "../../rules/sizing.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["actions", "agentLock", "publish", "zoneForm"] as const;

/** The section a refusal's reason is read from, apart from the words a host overrides here. */
const FAILURE_SECTIONS = ["failure"] as const;

/** An override of the words ZoneActionsMenu says. */
export type ZoneActionsMenuStrings = ScopedStudioStrings<(typeof SECTIONS)[number]>;

// The delete glyph is drawn from the shared registry so the zone menu reads the
// same verb with the same icon as the itinerary, segment, and waypoint menus.
const DeleteIcon = menuActionIcons.delete;
const UnpublishIcon = menuActionIcons.unpublish;

/**
 * ZoneActionsMenuProps drive the zone panel's three-dots menu: the saved zone it
 * acts on and whether it is a COMPUTED zone (has a reachability source). The menu
 * only mounts in the zone panel header once a zone is bound (an edit), so the id
 * is always a persisted zone; `sourced` gates Reshape by hand, which is meaningful
 * only for a zone the API generates from a stored query, and offered only to a reader
 * who holds the write grant.
 */
export interface ZoneActionsMenuProps {
  /**
   * The id of the user who created the zone, its own `created_by.id`. With `organizationId` it
   * decides whether the reader may reshape, withdraw or delete the zone: a personal zone is its
   * author's alone. Omitted, no author is known, and under a roster the host states a personal
   * zone offers none of the three.
   */
  createdById?: string | undefined;
  /** The zone's severity, which a reshape by hand opens its edit in. */
  level: ZoneEditLevel;
  /** The zone's shape, which a reshape by hand opens its edit in. */
  mode: ZoneEditMode;
  /**
   * The organization the zone belongs to, or null for one kept in the personal space: the scope
   * the host's `writeRefusal` is asked about, so a zone whose scope takes no edit offers Reshape
   * by hand disabled, with the reason, and with `createdById` the owner the reader's write grant
   * is read against. Omitted, no scope refuses Reshape by hand and the verb answers for itself.
   */
  organizationId?: string | null | undefined;
  /**
   * Whether the zone has a publication, which puts the Unpublish item in the menu for a reader
   * who holds the write grant. The host answers it because the host holds the record (the panel
   * has the bound zone's `status`).
   * Omitted, by a surface that cannot answer, the item is not rendered rather than offered
   * against an unknown state. It sits in its own band above Delete: the two are the ways a zone
   * stops being available, and the divider between them says only one of the two is permanent.
   */
  published?: boolean | undefined;
  /**
   * Whether the zone is computed from a stored query, the one kind Reshape by hand is offered
   * for, to a reader who holds the write grant.
   */
  sourced: boolean;
  /** The saved zone the menu acts on. */
  zoneId: string;
  /**
   * Overrides the words this surface says, for this surface only.
   *
   * Folded onto whatever the provider resolved, so an override naming one key leaves the rest of
   * the section alone, and carried down to the rows and pickers this surface mounts. Scoped to
   * the sections it renders: a key it never says is a type error rather than a silent no-op.
   */
  readonly strings?: ZoneActionsMenuStrings | undefined;
}

/**
 * ZoneActionsMenu is the three-dots action menu in the zone panel's sticky header, the
 * zone-family counterpart to {@link ItineraryActionsMenu}.
 *
 * A hand-drawn zone has one action, Delete, which stays open whatever the zone's scope takes. A
 * computed zone offers one more:
 *
 * - Reshape by hand arms the draw engine over the computed shape. It is here, and
 *   behind a confirm, precisely BECAUSE it is destructive in a way a drag does not
 *   look: the drawn shape replaces the query one-way, and the zone can never be
 *   refreshed again. A computed zone therefore opens unarmed, and this is the only
 *   way to start reshaping one. In a scope that takes no zone write (the personal space, or an
 *   organization whose agreement does not include Map Studio) it is disabled with the reason
 *   the zone form gives.
 *
 * A published zone offers Unpublish in a band of its own directly above Delete, as the
 * itinerary menu does: it withdraws the copy the collection embeds and share links serve, which
 * Publish puts straight back, so it carries no red. The prompt that states the consequence is the
 * bus's, which the verb declares.
 *
 * Every verb of the menu writes the zone, so each is offered only to a reader who holds the write
 * grant, as the itinerary menu offers its own: a write role in the organization that owns the
 * zone, or its authorship for a personal one (`canEditOwnedResource`), read from `organizationId`
 * and `createdById` against the host's roster. A reader whose role only reads is offered no
 * Reshape by hand either, enabled or disabled: the API answers their attempt 403, and a reason
 * about the scope would explain a refusal that is not the one they meet. The scope's
 * `writeRefusal` is asked of Reshape by hand alone, since an organization whose agreement does not
 * include Map Studio still withdraws and deletes its zones. A host that states no roster states
 * no roles, and every verb is offered, as the API decides. A menu that would offer nothing at all
 * renders nothing.
 *
 * Re-running the stored query is NOT offered here. The panel's own reachability
 * fields are the live query: editing one and saving regenerates the polygon, which
 * leaves a menu entry that recomputes the same parameters with nothing to say for
 * itself. The verb still exists on the bus (studio.zone.recompute) for the co-pilot,
 * which has no form to edit.
 *
 * The horizontal three-dot trigger, the red destructive item, and the xs item type
 * match the itinerary menu so every contextual menu in the studio reads
 * identically. Every action routes through the bus, the one mutation surface.
 */
export const ZoneActionsMenu = ({
  createdById,
  level,
  mode,
  organizationId,
  published = false,
  sourced,
  strings,
  zoneId,
}: ZoneActionsMenuProps) => {
  const words = useStudioScopedStrings(SECTIONS, strings);
  const { failure } = useStudioScopedStrings(FAILURE_SECTIONS);
  const { dispatch } = useStudioDispatch();
  const pluginItems = usePluginSlot("zone.menu", { zoneId });
  const { isPersonalScope, writable, writeRefusal } = useStudioOrganizations();
  // Asked only of a scope the caller named: an absent owner is no personal one.
  const scopeRefusal =
    organizationId === undefined ? null : (writeRefusal?.("zone", organizationId) ?? null);
  const [reshapeOpened, { close: closeReshape, open: openReshape }] = useDisclosure(false);

  // Every verb here writes the zone, so each takes the write grant. The endings take it alone,
  // deliberately not the scope's `writeRefusal`: an organization whose agreement lapsed still
  // withdraws and deletes its zones. The host's personal-scope predicate reads the owner, so a
  // personal zone is its author's whatever id the host spells the personal space with.
  const userId = useStudioUserId();
  const stated = useStudioOrganizationsStated();
  const mayWrite =
    !stated ||
    canEditOwnedResource(
      { createdById, organizationId: isPersonalScope(organizationId) ? null : organizationId },
      userId,
      writable.writableOrgIds,
    );
  // A reshape is an edit, so a reader without the grant is not offered it at all: the scope's
  // reason below explains a refusal of the scope, not of the reader's role.
  // A verb the host took out of its studio (stated as `undefined` in its handlers) is one the
  // studio does not have, so its item is left out too.
  const reshapeHeld = useStudioVerbHeld("studio.zone.editBegin");
  const offersReshape = sourced && mayWrite && reshapeHeld;
  const unpublishHeld = useStudioVerbHeld("studio.zone.unpublish");
  const deleteHeld = useStudioVerbHeld("studio.zone.delete");

  // A menu closes on the click and holds no message, so a refusal lands on the map alert. The
  // alert is the reason alone: the reader has just chosen the action, and the rule decides what
  // is no failure at all (a confirmation the reader withheld) and what reads as a note (another
  // edit armed).
  const reportRefusal = useCallback(
    (result: ToolResult) => {
      const alert = failureAlertFor(result, "", failure);
      if (alert !== null) {
        void dispatch("studio.alert.show", { level: alert.level, message: alert.message.trim() });
      }
    },
    [dispatch, failure],
  );

  const onReshape = useCallback(() => {
    closeReshape();
    void dispatch("studio.zone.editBegin", { intent: "edit", level, mode, zoneId }).then(
      reportRefusal,
    );
  }, [dispatch, closeReshape, level, mode, reportRefusal, zoneId]);

  const onDelete = useCallback(() => {
    void dispatch("studio.zone.delete", { zoneId }).then(reportRefusal);
  }, [dispatch, reportRefusal, zoneId]);

  // Withdraw the publication the collection embeds and share links serve. The prompt is the
  // bus's: the verb declares `requiresConfirmation`, so the host's confirm gate runs between this
  // click and the handler and no dialog is built here.
  const onUnpublish = useCallback(() => {
    void dispatch("studio.zone.unpublish", { zoneId }).then(reportRefusal);
  }, [dispatch, reportRefusal, zoneId]);

  // A reader without the write grant is offered no verb of the menu's own, so with no plugin
  // item either there is nothing to open.
  const endings = mayWrite && ((published && unpublishHeld) || deleteHeld);
  if (!offersReshape && !endings && pluginItems.length === 0) {
    return null;
  }

  return (
    <StudioStringsScope sections={SECTIONS} strings={strings}>
      <Menu position="bottom-end" withinPortal>
        <Menu.Target>
          <ActionIcon
            aria-label={words.zoneForm.menuLabel}
            className="mtya-menu-trigger"
            variant="subtle"
          >
            <Glyph name="more" size={iconSizes.sm} />
          </ActionIcon>
        </Menu.Target>
        <Menu.Dropdown>
          {offersReshape && scopeRefusal !== null ? (
            <DisabledMenuItem
              icon={<Glyph name="zone-mode-freehand" size={iconSizes.sm} />}
              label={words.zoneForm.reshapeByHand}
              reason={words.zoneForm.scopeRefused[scopeRefusal]}
            />
          ) : offersReshape ? (
            <Menu.Item
              fz="xs"
              leftSection={<Glyph name="zone-mode-freehand" size={iconSizes.sm} />}
              onClick={openReshape}
            >
              {words.zoneForm.reshapeByHand}
            </Menu.Item>
          ) : null}
          <PluginMenuItems items={pluginItems} />
          {/* The endings write, so a reader without the write grant is offered neither, and
              the divider above them goes with them. */}
          {endings ? (
            <>
              {/* The destructive verb is set off below a divider as the last item, the same
                  posture every other contextual menu takes. A hand-drawn zone with no plugin
                  items has nothing above it, so the divider collapses with the band it would
                  have separated. */}
              {offersReshape || pluginItems.length > 0 ? <Menu.Divider /> : null}
              {/* Withdrawal stands in a band of its own above Delete, and below a divider only
                  when a band precedes it. */}
              {published && unpublishHeld ? (
                <>
                  <Menu.Item
                    fz="xs"
                    leftSection={<UnpublishIcon size={iconSizes.sm} />}
                    onClick={onUnpublish}
                  >
                    {words.publish.zone.unpublish}
                  </Menu.Item>
                  {deleteHeld ? <Menu.Divider /> : null}
                </>
              ) : null}
              {deleteHeld ? (
                <Menu.Item
                  color="red"
                  fz="xs"
                  leftSection={<DeleteIcon size={iconSizes.sm} />}
                  onClick={onDelete}
                >
                  {words.zoneForm.menuDelete}
                </Menu.Item>
              ) : null}
            </>
          ) : null}
        </Menu.Dropdown>

        {/* Cautionary-affirmative: the action is wanted, but it has a live side effect
            the user cannot undo: the reachability query is replaced by whatever they
            draw. The `cautionary` tone paints that: a blue confirm behind the warning glyph. */}
        <ConfirmModal
          body={words.zoneForm.reshapeConfirmBody}
          cancelLabel={words.actions.cancel}
          closeLabel={words.actions.close}
          confirmLabel={words.zoneForm.reshapeConfirmAction}
          onCancel={closeReshape}
          onConfirm={onReshape}
          opened={reshapeOpened}
          title={words.zoneForm.reshapeConfirmTitle}
          tone="cautionary"
        />
      </Menu>
    </StudioStringsScope>
  );
};
