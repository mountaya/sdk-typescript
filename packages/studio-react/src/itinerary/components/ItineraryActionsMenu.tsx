import { ActionIcon, type FloatingPosition, Menu } from "@mantine/core";
import type { CSSProperties, ReactNode } from "react";
import { useCallback, useEffect, useState } from "react";

import { canEditOwnedResource } from "@mountaya/studio";

import { useAgentDriving } from "../../headless/hooks/useAgentDriving.js";
import { usePluginSlot } from "../../headless/hooks/usePluginSlot.js";
import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioEntitlement } from "../../headless/hooks/useStudioEntitlement.js";
import { useStudioUserId } from "../../headless/hooks/useStudioUserId.js";
import { useStudioVerbHeld } from "../../headless/hooks/useStudioVerbHeld.js";
import { useStudioOrganizations } from "../../headless/providers/organizations.js";
import {
  type ScopedStudioStrings,
  StudioStringsScope,
  useStudioScopedStrings,
} from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { PluginMenuItems } from "../../plugins/components/PluginMenuItems.js";
import { DisabledMenuItem } from "../../primitives/components/DisabledMenuItem.js";
import { usePublishableScope } from "../../publication/hooks/usePublishableScope.js";
import { DisabledActionsButton } from "../../rows/components/lockChrome.js";
import { menuActionIcons } from "../../rules/menuActions.js";
import { iconSizes } from "../../rules/sizing.js";
import { useItineraryEditable, useItineraryRemovable } from "../hooks/useItineraryEditable.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["agentLock", "itineraryActions", "publish"] as const;

/** An override of the words {@link ItineraryActionsMenu} renders. */
export type ItineraryActionsMenuStrings = ScopedStudioStrings<(typeof SECTIONS)[number]>;

// The action menu pairs each item with its canonical glyph from the shared registry, so the
// itinerary, segment, waypoint and collection menus all draw the same verb with the same icon.
// The EDIT glyph is deliberately absent: that item is the host's, because it is a link to their
// own route, and its mark travels with it.
const EmbedIcon = menuActionIcons.embed;
const ExportIcon = menuActionIcons.export;
const ExportVideoIcon = menuActionIcons.exportVideo;
const ManageCollectionsIcon = menuActionIcons.manageCollections;
const RenameIcon = menuActionIcons.rename;
const ShareIcon = menuActionIcons.shareLink;
const UnpublishIcon = menuActionIcons.unpublish;
const DirectionsIcon = menuActionIcons.directions;
const DuplicateIcon = menuActionIcons.duplicate;
const DeleteIcon = menuActionIcons.delete;

/**
 * triggerHiddenStyle / triggerVisibleStyle fade the three-dots menu trigger on
 * the host's hover/focus without removing it from the tab order, so a keyboard user
 * can always open it; Mantine has no opacity prop. Hoisted so a reveal swaps
 * references rather than rebuilding either object.
 */
const triggerHiddenStyle = { opacity: 0 } satisfies CSSProperties;
const triggerVisibleStyle = { opacity: 1 } satisfies CSSProperties;

/**
 * ItineraryActionsMenuProps drive the itinerary action menu: the itinerary it acts on, its
 * segment count, and the seams a host uses to mirror the open state, reveal the trigger and add
 * the items it owns.
 *
 * Every output of the menu (the file download, the share link, the printed directions, the
 * embed and the video) is an organization's, read through the shared `usePublishableScope`
 * predicate of `organizationId`. The posture differs by item, following this menu's own
 * convention: HIDDEN when the capability could never apply to the resource, DISABLED WITH A
 * REASON when the state blocks it. Embed and Export as video are hidden, since no state the
 * reader can change would make them apply. Download, Share and Print directions are disabled
 * and say why: they are offered to every reader, so vanishing would read as a broken menu
 * rather than as a rule. Download and Embed are Map Publishing's, which the `publish`
 * entitlement answers, and both are hidden from a viewer who does not hold it, as Export as
 * video is from one without `video-export`: no state the reader can change would make them
 * apply. Embed is hidden from a viewer without `embed` as well, the verb's other gate.
 *
 * Share is the output that writes: minting a link takes the edit grant, a write role in the
 * organization that owns the itinerary, as resetting and disabling one do. So on an
 * organization's itinerary it is offered to a reader who holds that grant and hidden from one
 * whose role there reads only, as Rename is left out for a reader with no rename to offer: the
 * API would answer their mint 403.
 *
 * The items that change the itinerary are offered only to a reader who may make the change, and
 * left out for anyone else, read from `organizationId` and `createdById` against the host's
 * roster. Rename and the host's `editItem` take what `canEditItinerary` of `@mountaya/studio`
 * answers: a write role in the organization that owns the itinerary, or its authorship for a
 * personal one, in a scope that takes an itinerary write. Delete and Unpublish take the write
 * grant alone (`canEditOwnedResource`), since an organization whose agreement does not include
 * Map Studio still deletes its itineraries and withdraws their publications. A host that states
 * no roster states no roles, and every item is offered, as the API decides.
 */
export interface ItineraryActionsMenuProps {
  /**
   * The id of the user who created the itinerary, its own `created_by.id`. With
   * `organizationId` it decides whether the reader may change the itinerary: a personal
   * itinerary is its author's alone. Omitted, no author is known, and under a roster the host
   * states a personal itinerary offers no item that changes it.
   */
  createdById?: string | undefined;
  /**
   * The item that opens the editor, which only a host can build: it is a LINK to their own
   * route, and it has to behave like one (a modifier-click opens a tab, a right-click offers
   * the address). A `<Menu.Item component={Link}>` from their router goes here.
   *
   * Omitted, the item is not rendered, which is also what a host already INSIDE the editor
   * wants: there is nowhere left to navigate. It is left out for a reader who may not edit the
   * itinerary, as Rename is.
   */
  editItem?: ReactNode;
  /** The itinerary every item acts on. */
  itineraryId: string;
  /**
   * Told the menu's open state at each change of it: `true` as the reader opens the menu and
   * `false` as it closes, whichever way it closes. A parent holds its own surface visible
   * while the menu is open through it (the sidenav row pins its `data-menu-open` highlight
   * this way).
   *
   * A co-pilot run that starts while the menu is open closes it, and that close is reported as
   * `false` like any other, so a host that mirrors the state holds nothing open through the run
   * and the menu does not open by itself as the run ends.
   */
  onToggle?: ((opened: boolean) => void) | undefined;
  /**
   * The host's rename entry point. Present, the menu shows a Rename item that calls it, to a
   * reader who may edit the itinerary; omitted (a host with no inline rename of its own), the
   * item is not rendered.
   */
  onRename?: (() => void) | undefined;
  /**
   * The id of the organization that owns the itinerary, its own `organization_id`, which gates
   * every output of the menu. Every host passes the itinerary's own, so the gate runs against
   * the real owner rather than a workspace fallback, a foreign itinerary opened by a direct
   * link included. Omitted, with no owner known, every output is withheld.
   */
  organizationId?: string | undefined;
  /**
   * Where the dropdown opens. A host anchored to the bottom of the viewport passes a `"top-*"`
   * position, and the menu then opens upward and stays up rather than flipping back down. The item order is the same either way: Delete stays last.
   *
   * @default "bottom-end"
   */
  position?: FloatingPosition | undefined;
  /**
   * Whether the itinerary has a publication, which puts the Unpublish item in the menu for a
   * reader who holds the write grant. The host answers it because the host holds the record
   * (the sidenav row has the listing's `status`, the detail panel the open itinerary's).
   * Omitted, by a surface that cannot answer, the item is not rendered rather than offered
   * against an unknown state. It sits in its own band above Delete: the two are the ways an
   * itinerary stops being available, and the divider between them says only one of the two is
   * permanent.
   */
  published?: boolean | undefined;
  /**
   * How many segments the itinerary holds. With none, every output that reads the geometry is
   * disabled with its reason.
   */
  segmentCount: number;
  /**
   * Overrides the words this surface says, for this surface only.
   *
   * Folded onto whatever the provider resolved, so an override naming one key leaves the rest of
   * the section alone, and carried down to the items this surface mounts. Scoped to the sections
   * it renders: a key it never says is a type error rather than a silent no-op.
   */
  readonly strings?: ItineraryActionsMenuStrings | undefined;
  /**
   * Whether the trigger shows. The host turns it on while its row is hovered or focused, and an
   * open menu always shows its trigger.
   *
   * @default true
   */
  triggerVisible?: boolean | undefined;
}

/**
 * useItineraryMenuVerbs answers the handler of each verb the menu dispatches for one itinerary.
 * Every one goes through the bus, the mutation surface every menu action uses, and each holds
 * its identity while the itinerary and the dispatch stand.
 */
const useItineraryMenuVerbs = (itineraryId: string) => {
  const { dispatch } = useStudioDispatch();

  // Open the export dialog for the whole itinerary (segmentId null); the dialog
  // dispatches the actual download.
  const onExport = useCallback(() => {
    void dispatch("studio.itinerary.export.open", {
      itineraryId,
      segmentId: null,
    });
  }, [dispatch, itineraryId]);

  // Open the export-as-video wizard for the whole itinerary (segmentId null).
  // Dispatched through the bus, the same mutation surface every menu action uses.
  const onExportAsVideo = useCallback(() => {
    void dispatch("studio.video.open", { itineraryId, segmentId: null });
  }, [dispatch, itineraryId]);

  // Open the embed-in-website wizard for the itinerary, dispatched through the bus,
  // the same mutation surface every menu action uses.
  const onEmbed = useCallback(() => {
    void dispatch("studio.embed.open", { id: itineraryId, kind: "itinerary" });
  }, [dispatch, itineraryId]);

  // Open the share-link modal for the itinerary, dispatched through the bus. Unlike
  // embed it needs no entitlement, so no capability check precedes it: the handler
  // refuses an itinerary that is personal, since only an organization's can hold a link.
  const onShare = useCallback(() => {
    void dispatch("studio.share.open", { id: itineraryId, kind: "itinerary" });
  }, [dispatch, itineraryId]);

  // Withdraw the publication the share link and the embed serve, dispatched through the
  // bus. The prompt is the bus's: the tool declares `requiresConfirmation`, so the host's
  // confirm gate runs between this click and the handler and no dialog is built here.
  const onUnpublish = useCallback(() => {
    void dispatch("studio.itinerary.unpublish", { itineraryId });
  }, [dispatch, itineraryId]);

  // Open the turn-by-turn directions modal for the itinerary, dispatched through
  // the bus. Like Share the entry is gated only on having a segment (below); given
  // one, the modal handles segments that carry no directions-mode geometry (nothing
  // to generate) rather than gating on that too.
  const onDirections = useCallback(() => {
    void dispatch("studio.itinerary.directions.open", { itineraryId });
  }, [dispatch, itineraryId]);

  const onManageCollections = useCallback(() => {
    void dispatch("studio.collection.manage.open", {
      entity: "itinerary",
      entityId: itineraryId,
    });
  }, [dispatch, itineraryId]);

  // Duplicating opens the form rather than copying outright: the copy's name, owning
  // organization, and which segments and waypoints come along are all choices, and
  // the form is the deliberate step the copy verb itself therefore does not confirm.
  const onDuplicate = useCallback(() => {
    void dispatch("studio.itinerary.duplicate.open", { itineraryId });
  }, [dispatch, itineraryId]);

  const onDelete = useCallback(() => {
    void dispatch("studio.itinerary.delete", { itineraryId });
  }, [dispatch, itineraryId]);

  return {
    onDelete,
    onDirections,
    onDuplicate,
    onEmbed,
    onExport,
    onExportAsVideo,
    onManageCollections,
    onShare,
    onUnpublish,
  };
};

/** GatedOutputItemProps carry one output of the itinerary and what holds it shut. */
interface GatedOutputItemProps {
  /** The glyph the item draws, at the size every item of the menu takes. */
  readonly icon: ReactNode;
  readonly label: string;
  /** Called on a press of the item while nothing holds it shut. */
  readonly onClick: () => void;
  /** Why the output is withheld, or null while it is offered. */
  readonly reason: string | null;
}

/**
 * GatedOutputItem is one output of the itinerary (a file, a link, a printout, a video) that is
 * shown whether or not it is offered. Withheld, it is present, disabled and says why on hover,
 * through the one component every refusal in the studio draws (see `DisabledMenuItem` for why
 * the wrapper is there). Disabled and not hidden: a download is offered to everyone, so an item
 * that vanished would read as the menu being broken, and one that opened an empty dialog would
 * leave the reader to back out of it.
 */
const GatedOutputItem = ({ icon, label, onClick, reason }: GatedOutputItemProps) =>
  reason === null ? (
    <Menu.Item fz="xs" leftSection={icon} onClick={onClick}>
      {label}
    </Menu.Item>
  ) : (
    <DisabledMenuItem icon={icon} label={label} reason={reason} />
  );

/** ItineraryMenuEndingsProps carry the itinerary the menu's endings act on, and its publication. */
interface ItineraryMenuEndingsProps {
  readonly itineraryId: string;
  /** Whether the itinerary has a publication, which is what a withdrawal withdraws. */
  readonly published: boolean;
}

/**
 * ItineraryMenuEndings is how the menu ends: the withdrawal of the publication, then the
 * delete, each below a divider of its own.
 *
 * Withdrawal stands alone between the last non-destructive band and Delete, in a band of its
 * own. Under Share is the obvious other place, on the argument that the two act on the same
 * published copy. True, and the wrong axis: Share hands the itinerary to somebody, while this
 * takes it back from everybody, which is the axis Delete is on. Under Share, a reader
 * scanning for the way out would find it well above where they are looking, among the verbs
 * that produce something.
 *
 * Its own band and not Delete's, because it is not destructive: it withdraws a copy Publish
 * puts straight back, so it carries no red. Red is reserved for the verb that destroys the
 * resource. The divider on each side is what says the two are different kinds of ending.
 *
 * It is shown only for an itinerary that has a publication: a draft has nothing to withdraw,
 * and an item that answered 404 would be worse than no item. No segment gate either, since a
 * publication with no geometry is still a publication. The consequence is stated by the bus's
 * confirm prompt, which the tool declares.
 */
const ItineraryMenuEndings = ({ itineraryId, published }: ItineraryMenuEndingsProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const { onDelete, onUnpublish } = useItineraryMenuVerbs(itineraryId);
  const unpublishHeld = useStudioVerbHeld("studio.itinerary.unpublish");
  const deleteHeld = useStudioVerbHeld("studio.itinerary.delete");

  return (
    <>
      {published && unpublishHeld ? (
        <>
          <Menu.Divider />
          <Menu.Item
            fz="xs"
            leftSection={<UnpublishIcon size={iconSizes.sm} />}
            onClick={onUnpublish}
          >
            {words.publish.unpublish}
          </Menu.Item>
        </>
      ) : null}
      {deleteHeld ? (
        <>
          <Menu.Divider />
          <Menu.Item
            color="red"
            fz="xs"
            leftSection={<DeleteIcon size={iconSizes.sm} />}
            onClick={onDelete}
          >
            {words.itineraryActions.delete}
          </Menu.Item>
        </>
      ) : null}
    </>
  );
};

/**
 * ItineraryActionsMenu is the three-dots action menu for a single itinerary,
 * shared by the sidenav row and the itinerary's detail header. Its trigger reveals on the
 * host's hover/focus (via `triggerVisible`) but stays mounted and focusable so
 * Tab always reaches it, and an open menu pins it visible so it does not vanish
 * from under the popover. Every action the menu owns routes through the bus, the one
 * mutation surface: Export and Export-as-video open their dialogs for the whole
 * itinerary, Manage collections opens the collections dialog, and Delete dispatches the
 * delete. Unpublish stands in a band of its own directly above Delete, the menu's two
 * endings, and it is the reversible one of the pair. It appears only when the host says
 * the itinerary has a publication, since a draft has nothing to withdraw. With no
 * segment there is no geometry to export, so both export actions are disabled and
 * explain why on hover rather than opening an empty dialog. Export-as-video is gated on
 * the `video-export` entitlement: a viewer without it never sees the item, the same
 * hidden-entry gate the tool enforces, read reactively so a mid-session entitlement
 * change reveals or hides it live. Rename is the host's: it shows only when the host
 * passes `onRename`. Edit is the host's as well, and for a stronger reason: it is a LINK
 * to their own route (so modifier-click and right-click behave like a normal link), so
 * the host hands the whole item in through `editItem`, and a host already inside the
 * editor simply omits it. Every item that changes the itinerary (Rename, Edit, Unpublish and
 * Delete) is left out for a reader who may not make the change, so a member whose role reads
 * only is offered the outputs and nothing that writes. An item whose verb the host took out of
 * its studio (stated as `undefined` in `behavior.handlers`) is left out as well, since the studio
 * does not have it.
 */
export const ItineraryActionsMenu = ({
  createdById,
  editItem,
  itineraryId,
  onToggle,
  onRename,
  organizationId,
  position = "bottom-end",
  published = false,
  segmentCount,
  strings,
  triggerVisible = true,
}: ItineraryActionsMenuProps) => {
  const words = useStudioScopedStrings(SECTIONS, strings);

  // The menu's open state lives here so the trigger can pin itself visible while
  // the popover is open; the host mirrors it through onToggle.
  const [menuOpened, setMenuOpened] = useState(false);

  // While the co-pilot drives, the whole action menu locks: its trigger becomes the
  // shared disabled kebab (below), tooltip-tagged with the static "working on this"
  // reason, so no itinerary-level mutation opens mid-run. Narrow read: it re-renders
  // only on the drive flip.
  const agentDriving = useAgentDriving();

  // A viewer without `video-export` never sees the menu item, the same hidden-entry gate the
  // tool enforces. Read reactively so a mid-session entitlement change reveals or hides it
  // live.
  const canExportVideo = useStudioEntitlement("video-export");

  // A verb the host took out of its studio (stated as `undefined` in its handlers) is one the
  // studio does not have, so its item is left out too rather than drawn as an item that refuses.
  const exportHeld = useStudioVerbHeld("studio.itinerary.export.open");
  const shareHeld = useStudioVerbHeld("studio.share.open");
  const directionsHeld = useStudioVerbHeld("studio.itinerary.directions.open");
  const embedVerbHeld = useStudioVerbHeld("studio.embed.open");
  const videoHeld = useStudioVerbHeld("studio.video.open");
  const collectionsHeld = useStudioVerbHeld("studio.collection.manage.open");
  const duplicateHeld = useStudioVerbHeld("studio.itinerary.duplicate.open");

  // The download and the ways into an embed are Map Publishing's: a viewer without `publish`
  // never sees either, the gate `studio.embed.open` enforces too. Read reactively, as above.
  const publishHeld = useStudioEntitlement("publish");
  const embedHeld = useStudioEntitlement("embed");

  // A host's own itinerary verbs. The organization rides along because the gate a plugin most
  // often wants here is the one Embed already uses (is this itinerary an organization's),
  // and reading it off the store would be reaching past the seam for a fact the menu has.
  const pluginItems = usePluginSlot("itinerary.menu", {
    itineraryId,
    organizationId: organizationId ?? null,
  });

  // Whether an organization owns this itinerary, which is the one question behind every
  // output of the menu: the file download, the share link, the printed directions, the
  // embed and the video. A personal itinerary produces none of them (the backend refuses
  // each on this same fact), so the menu asks once and every output reads the answer. One
  // constant rather than one predicate per item is the point: several would be correct only
  // until one of them was updated alone.
  //
  // The host always passes the itinerary's own org id, so the gate runs against its
  // real owner across the sidenav row and the detail panel. A
  // foreign itinerary opened by direct link is answered the same way. The backend is
  // the security boundary; this is what keeps the product from offering what it will
  // refuse.
  const ownedByOrganization = usePublishableScope(organizationId);

  // Share writes: minting a link takes the edit grant, as resetting and disabling it do, which
  // on an organization's itinerary is a write role there, whoever created it. The menu is handed
  // no creator: a personal itinerary holds no link and its Share is withheld below for that
  // reason first, so only the organization's arm of the grant can answer here.
  const userId = useStudioUserId();
  const { writableOrgIds } = useStudioOrganizations().writable;
  const mayShare = canEditOwnedResource(
    { createdById: undefined, organizationId },
    userId,
    writableOrgIds,
  );

  // The items that change the itinerary. Rename and Edit change what it holds, which takes a
  // write role (its authorship, for a personal one) in a scope that takes an itinerary write.
  // Delete and Unpublish take the write grant alone: an organization whose agreement lapsed
  // still deletes its itineraries and withdraws their publications.
  const owner = { createdById, organizationId };
  const mayEdit = useItineraryEditable(owner);
  const mayRemove = useItineraryRemovable(owner);
  const renameShown = mayEdit && onRename !== undefined;
  const editShown = mayEdit && Boolean(editItem);

  // Every action that consumes the itinerary geometry (Download, Share, Print
  // directions, and Export as video) leads nowhere with no segment, so each is
  // present but disabled and explains why on hover rather than opening an empty
  // dialog the user must then back out of. They share this one gate.
  //
  // Where both gates apply, OWNERSHIP is asked first. "Add a segment before exporting"
  // is a lie told to a personal itinerary: adding one changes nothing, and it sends
  // the reader off to do work that was never the obstacle.
  const cannotExport = segmentCount === 0;
  const outputWithheld = !ownedByOrganization
    ? words.itineraryActions.personalScopeHint
    : cannotExport
      ? words.itineraryActions.exportDisabledHint
      : null;

  // A bottom-anchored host opens the menu upward; disable flip there so it stays up
  // (there is always room above) rather than flipping back down over the host.
  const opensUpward = position.startsWith("top");

  const onOpenedChange = useCallback(
    (next: boolean) => {
      setMenuOpened(next);
      onToggle?.(next);
    },
    [onToggle],
  );

  // A run that starts while the menu is open replaces it with the disabled trigger. The open
  // state ends there and the host is told, so its mirror closes for the run and no menu opens by
  // itself as the run ends.
  useEffect(() => {
    if (agentDriving && menuOpened) {
      onOpenedChange(false);
    }
  }, [agentDriving, menuOpened, onOpenedChange]);

  const {
    onDirections,
    onDuplicate,
    onEmbed,
    onExport,
    onExportAsVideo,
    onManageCollections,
    onShare,
  } = useItineraryMenuVerbs(itineraryId);

  // Every hook above runs unconditionally; the co-pilot's drive short-circuits here to
  // the disabled kebab so the menu offers no mutating action mid-run. The trigger stays
  // legible and tooltip-explains why, matching the row-level lock treatment.
  if (agentDriving) {
    return (
      <DisabledActionsButton
        ariaLabel={words.itineraryActions.menu}
        tooltipLabel={words.agentLock.rowLocked}
      />
    );
  }

  return (
    <StudioStringsScope sections={SECTIONS} strings={strings}>
      <Menu
        middlewares={opensUpward ? { flip: false, shift: true } : undefined}
        onChange={onOpenedChange}
        opened={menuOpened}
        position={position}
        withinPortal
      >
        <Menu.Target>
          {/* mantine:exempt (see triggerHiddenStyle / triggerVisibleStyle): fade
          the menu trigger on hover/focus without removing it from the tab order. */}
          <ActionIcon
            aria-label={words.itineraryActions.menu}
            className="mtya-menu-trigger"
            // Reveal on the host's hover/focus or while the menu is open; stays
            // focusable when hidden so keyboard users can always open it.
            style={triggerVisible || menuOpened ? triggerVisibleStyle : triggerHiddenStyle}
            variant="subtle"
          >
            <Glyph name="more" size={iconSizes.sm} />
          </ActionIcon>
        </Menu.Target>
        <Menu.Dropdown>
          {/* What the itinerary IS: its name, and the editor that opens it, for a reader who
            may change it. */}
          {renameShown ? (
            <Menu.Item fz="xs" leftSection={<RenameIcon size={iconSizes.sm} />} onClick={onRename}>
              {words.itineraryActions.rename}
            </Menu.Item>
          ) : null}
          {editShown ? editItem : null}

          {/* Taking the itinerary OUT of the studio: a file, a link, a printout, an
            embed, a video. Several ways to do one thing, so they read as one band,
            and the divider collapses with the band above it on a surface that offers
            neither rename nor edit. */}
          {renameShown || editShown ? <Menu.Divider /> : null}
          {publishHeld && exportHeld ? (
            <GatedOutputItem
              icon={<ExportIcon size={iconSizes.sm} />}
              label={words.itineraryActions.export}
              onClick={onExport}
              reason={outputWithheld}
            />
          ) : null}
          {/* Share reads the output gate: an organization's itinerary with a segment.
            Otherwise the item is present but disabled and explains why on hover rather
            than minting an empty share URL. On an organization's itinerary it is
            left out for a reader without the edit grant, whose mint the API refuses. It
            sits between Export and Print directions. */}
          {!shareHeld || (ownedByOrganization && !mayShare) ? null : (
            <GatedOutputItem
              icon={<ShareIcon size={iconSizes.sm} />}
              label={words.itineraryActions.share}
              onClick={onShare}
              reason={outputWithheld}
            />
          )}
          {/* Print directions sits directly below Share and reads the same gate: with no
            segment, or on a personal itinerary, the item is present but disabled and
            explains why on hover. The modal itself handles an itinerary whose segments
            carry no turn-by-turn (directions-mode) geometry. */}
          {directionsHeld ? (
            <GatedOutputItem
              icon={<DirectionsIcon size={iconSizes.sm} />}
              label={words.itineraryActions.directions}
              onClick={onDirections}
              reason={outputWithheld}
            />
          ) : null}
          {/* Embed-in-website is shown only for an itinerary an organization owns, as
            `usePublishableScope` reads it, to a viewer who holds `embed` and `publish`.
            Unlike Export it needs no segment (an itinerary with no geometry still embeds a
            valid map), so it is never disabled, only hidden when a gate fails. */}
          {ownedByOrganization && embedHeld && publishHeld && embedVerbHeld ? (
            <Menu.Item fz="xs" leftSection={<EmbedIcon size={iconSizes.sm} />} onClick={onEmbed}>
              {words.itineraryActions.embedInWebsite}
            </Menu.Item>
          ) : null}
          {/* Export-as-video appears only for a viewer who holds the `video-export`
            entitlement (canExportVideo), the same gate the tool enforces. A personal
            itinerary is made into no video, which every video verb refuses, so there the
            entry stands disabled with its own sentence; with no segment there is no
            geometry to export, so it is disabled and explains why on hover rather than
            opening an empty wizard. */}
          {canExportVideo && videoHeld ? (
            <GatedOutputItem
              icon={<ExportVideoIcon size={iconSizes.sm} />}
              label={words.itineraryActions.exportAsVideo}
              onClick={onExportAsVideo}
              reason={
                ownedByOrganization
                  ? outputWithheld
                  : words.itineraryActions.exportAsVideoPersonalHint
              }
            />
          ) : null}
          {/* Where the itinerary SITS in the library, and making another one of it.
            Neither leaves the studio, which is what sets them apart from the band
            above. */}
          {collectionsHeld || duplicateHeld ? <Menu.Divider /> : null}
          {collectionsHeld ? (
            <Menu.Item
              fz="xs"
              leftSection={<ManageCollectionsIcon size={iconSizes.sm} />}
              onClick={onManageCollections}
            >
              {words.itineraryActions.collections}
            </Menu.Item>
          ) : null}
          {/* Duplicating is the last non-destructive action, sitting immediately above
            the divider so the destructive Delete stays alone at the end. It needs no
            segment: an empty itinerary is a legitimate thing to duplicate. */}
          {duplicateHeld ? (
            <Menu.Item
              fz="xs"
              leftSection={<DuplicateIcon size={iconSizes.sm} />}
              onClick={onDuplicate}
            >
              {words.itineraryActions.duplicate}
            </Menu.Item>
          ) : null}
          {/* A host's own verbs sit in the last non-destructive band, above the rule that leaves
            Delete alone at the end. The trigger above short-circuits to the disabled kebab under
            the agent lock, so a plugin item's dimmed posture is unreachable here, correctly:
            the whole menu is already refusing. */}
          <PluginMenuItems items={pluginItems} />
          {/* The endings write, so a reader without the write grant is offered neither. */}
          {mayRemove ? (
            <ItineraryMenuEndings itineraryId={itineraryId} published={published} />
          ) : null}
        </Menu.Dropdown>
      </Menu>
    </StudioStringsScope>
  );
};
