import { Select, Stack } from "@mantine/core";
import { useMemo, useState } from "react";

import { useCollections } from "@mountaya/client-react";
import { type EmbedElement, type Itinerary, isEmbedTableElement } from "@mountaya/studio";
import { failureAlertFor } from "@mountaya/studio/strings";

import { useEveryPage } from "../../collections/hooks/useEveryPage.js";
import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioNotify } from "../../headless/providers/notify.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { useItineraryEditable } from "../../itinerary/hooks/useItineraryEditable.js";
import { ConfirmModal } from "../../modals/components/ConfirmModal.js";
import { PrivacyControl } from "../../primitives/components/PrivacyControl.js";
import { SectionHead } from "../../sections/components/SectionHead.js";
import { CONFIRM_MODAL_Z_INDEX } from "../../theme/rules/zIndex.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["actions", "embed", "privacy"] as const;

/** The section a refusal's reason is read from. */
const FAILURE_SECTIONS = ["failure"] as const;

/**
 * CollectionSelectProps drive the embed collection picker: the itinerary the embed
 * renders (whose memberships the picker offers), the currently scoped collection id
 * (null when the embed is a standalone itinerary), and the change callback the wizard
 * stores the choice through.
 */
interface CollectionSelectProps {
  itineraryId: string;
  onChange: (collectionId: string | null) => void;
  value: string | null;
}

/**
 * CollectionSelect lets the publisher scope the embed to a collection the itinerary
 * belongs to, so the embed can layer that collection's other itineraries and zones. It lists
 * the collections holding the itinerary (`useCollections` filtered by `itinerary_id`), every
 * page of them, since those are the only ones whose collection_id the embed can meaningfully
 * render. Clearable: clearing it returns the embed to the standalone itinerary.
 */
const CollectionSelect = ({ itineraryId, onChange, value }: CollectionSelectProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  const holding = useCollections({ itinerary_id: itineraryId }, { enabled: itineraryId !== "" });
  useEveryPage(holding);
  const { data, isLoading } = holding;

  const options = useMemo(
    () => (data ?? []).map((collection) => ({ label: collection.name, value: collection.id })),
    [data],
  );

  return (
    <Select
      clearable
      data={options}
      description={words.embed.collection.pickerDescription}
      disabled={isLoading}
      label={words.embed.collection.pickerLabel}
      nothingFoundMessage={words.embed.collection.pickerEmpty}
      onChange={onChange}
      placeholder={words.embed.collection.pickerPlaceholder}
      searchable
      value={value}
    />
  );
};

/**
 * EmbedVisibilityProps are the itinerary whose visibility the section flips, what it is now,
 * and the organization that owns it.
 */
interface EmbedVisibilityProps {
  isPrivate: boolean;
  itineraryId: string;
  organizationId: string;
}

/**
 * EmbedVisibility is the wizard's one mutating affordance: the itinerary's visibility, flipped
 * behind an acknowledgement.
 *
 * The control is read off the persisted `isPrivate`, and a change is staged, not sent: flipping
 * public↔private changes who can embed the itinerary across organizations, so the reader
 * acknowledges the consequence first and the control stays where it is until the write lands.
 *
 * A refused flip leaves the control where it was, behind a dialog that has closed, and the
 * reader who ticked an acknowledgement would take the itinerary for flipped. So the reason is
 * said, through the host's toasts: the wizard fills the screen, and an alert on the map would
 * sit behind it. It is the reason alone, by the rule every refused dispatch is worded by, which
 * also says what is no failure at all.
 *
 * The flip writes the itinerary, so it is offered only to a reader who may edit it: for anyone
 * else, a member whose role reads only among them, the control states the visibility and is
 * disabled.
 */
const EmbedVisibility = ({ isPrivate, itineraryId, organizationId }: EmbedVisibilityProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  // An embed is an organization's, so the organization's arm of the grant answers.
  const editable = useItineraryEditable({ createdById: undefined, organizationId });
  const { failure } = useStudioScopedStrings(FAILURE_SECTIONS);
  const notify = useStudioNotify();
  const { dispatch } = useStudioDispatch();

  // The flip the reader asked for, held until they acknowledge it. Null while none is pending,
  // which is the dialog closed.
  const [pendingPrivate, setPendingPrivate] = useState<boolean | null>(null);

  // The direction of the pending flip selects the acknowledge dialog's wording. Reading the
  // "to public" side while nothing is pending is harmless: the dialog is closed, so nothing is
  // shown, and the alternative is four conditionals down in the markup.
  const visibilityCopy =
    pendingPrivate === true ? words.privacy.confirm.toPrivate : words.privacy.confirm.toPublic;

  // Acknowledged: flip the visibility through the bus like every other mutation (an
  // edit in flight is not tracked here: the bus serializes), then close the dialog.
  // The persisted isPrivate updates on the write-through refetch, which is what moves
  // the privacy control to its new state.
  const onConfirmVisibility = () => {
    if (pendingPrivate !== null) {
      void dispatch("studio.itinerary.update", {
        isPrivate: pendingPrivate,
        itineraryId,
      }).then((result) => {
        const refusal = failureAlertFor(result, "", failure);
        if (refusal !== null) {
          notify.error(refusal.message.trim());
        }
      });
    }

    setPendingPrivate(null);
  };

  return (
    <>
      <PrivacyControl
        caption={words.privacy.embedScope}
        disabled={!editable}
        onChange={setPendingPrivate}
        resource="itinerary"
        value={isPrivate}
      />

      {/* The privacy acknowledge gate: flipping public↔private changes which
          organizations can embed the itinerary, so the confirm spells out the
          consequence and demands an explicit acknowledgement before the bus write. The
          direction (going private vs public) selects the words. */}
      <ConfirmModal
        acknowledgeLabel={visibilityCopy.acknowledge}
        body={visibilityCopy.body}
        cancelLabel={words.actions.cancel}
        closeLabel={words.actions.close}
        confirmLabel={visibilityCopy.confirm}
        onCancel={() => setPendingPrivate(null)}
        onConfirm={onConfirmVisibility}
        opened={pendingPrivate !== null}
        title={visibilityCopy.title}
        tone="cautionary"
        zIndex={CONFIRM_MODAL_Z_INDEX}
      />
    </>
  );
};

/**
 * EmbedGeneralSectionProps carry what the wizard was opened on and what the publisher chose of
 * it: the itinerary and its visibility where the target is one, the collection a map's
 * itinerary is framed in, and the itinerary of a collection a table lists.
 */
interface EmbedGeneralSectionProps {
  /** The collection the hosted map's itinerary is framed in, or null for the itinerary alone. */
  readonly collectionId: string | null;
  readonly element: EmbedElement;
  readonly isPrivate: boolean;
  /** The itineraries of the collection the wizard was opened on, for a table to list one of. */
  readonly itineraries: readonly Itinerary[];
  /** True while the collection's itineraries are on their way. */
  readonly itinerariesPending: boolean;
  /** The itinerary the wizard was opened on, or undefined where it was opened on a collection. */
  readonly itineraryId: string | undefined;
  readonly onCollectionIdChange: (collectionId: string | null) => void;
  readonly onTableItineraryIdChange: (itineraryId: string) => void;
  readonly organizationId: string;
  /** The itinerary a table lists, or null where the collection holds none. */
  readonly tableItineraryId: string | null;
}

/**
 * EmbedGeneralSection is what an embed shows and who may embed it: the wizard's first section,
 * where the target has something to state.
 *
 * **Over an itinerary** it holds the itinerary's visibility, which decides whether another
 * organization's key may embed it and is flipped behind an acknowledgement
 * ({@link EmbedVisibility}). The hosted map adds the collection to frame the itinerary in: a
 * CONTENT choice rather than a display setting, since it decides what renders around the route.
 * A table lists one itinerary and nothing around it, so it offers none.
 *
 * **Over a collection** a table has to be told which itinerary it lists, since a table is of
 * one itinerary: the picker offers the collection's own, in the collection's order, and the
 * wizard opens on the first. The hosted map embeds the whole collection and has nothing to
 * choose, so the wizard lists no such section for it.
 *
 * A collection's own privacy is neither flipped nor remarked on here. Its update is a full
 * metadata replace (name, description and privacy), so a wizard holding a stale name would
 * clobber a colleague's concurrent rename to move one boolean, and the collection's edit dialog
 * owns that choice. Nor does it stand in the way of the embed: an organization's own key reads
 * its collections whether public or private.
 */
export const EmbedGeneralSection = ({
  collectionId,
  element,
  isPrivate,
  itineraries,
  itinerariesPending,
  itineraryId,
  onCollectionIdChange,
  onTableItineraryIdChange,
  organizationId,
  tableItineraryId,
}: EmbedGeneralSectionProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  const itineraryOptions = useMemo(
    () => itineraries.map((itinerary) => ({ label: itinerary.name, value: itinerary.id })),
    [itineraries],
  );

  return (
    <Stack gap="lg">
      <SectionHead
        description={
          itineraryId === undefined
            ? words.embed.sectionHelp.generalCollection
            : words.embed.sectionHelp.general
        }
        title={words.embed.sections.general}
      />

      {itineraryId === undefined ? (
        // A collection target: the one thing to state is which of its itineraries a table lists.
        // The choice is never emptied, since a table of no itinerary is no table.
        <Select
          allowDeselect={false}
          data={itineraryOptions}
          description={words.embed.itinerary.pickerDescription}
          disabled={itinerariesPending}
          label={words.embed.itinerary.pickerLabel}
          nothingFoundMessage={words.embed.itinerary.pickerEmpty}
          onChange={(next) => {
            if (next !== null) {
              onTableItineraryIdChange(next);
            }
          }}
          placeholder={words.embed.itinerary.pickerPlaceholder}
          searchable
          value={tableItineraryId}
        />
      ) : (
        <>
          <EmbedVisibility
            isPrivate={isPrivate}
            itineraryId={itineraryId}
            organizationId={organizationId}
          />
          {isEmbedTableElement(element) ? null : (
            <CollectionSelect
              itineraryId={itineraryId}
              onChange={onCollectionIdChange}
              value={collectionId}
            />
          )}
        </>
      )}
    </Stack>
  );
};
