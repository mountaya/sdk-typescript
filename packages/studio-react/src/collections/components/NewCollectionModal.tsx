import { useCallback, useMemo } from "react";

import type { CollectionFormValues } from "@mountaya/studio";

import { useCollectionScope } from "../../headless/hooks/useCollectionScope.js";
import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";
import { type CollectionFormCopy, CollectionFormModal } from "./CollectionFormModal.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["actions", "formError", "newCollection", "privacy"] as const;

/**
 * NewCollectionModal is the dedicated dialog for creating a collection: a name, a
 * description, and the shared private/public control. It is distinct from the
 * manage-collections dialog (which is keyed to an itinerary's membership and
 * exposes the create-in-the-process flow as an inline form); this one is reached
 * from the "My itineraries" subtitle action and only creates the collection. The
 * reused tool is studio.collection.create with no itineraryId, which only creates
 * and never adds. It creates into the sidenav's ACTIVE scope (the organization the
 * tree beside it is showing, personal when there is none), so the new collection appears
 * in the tree the reader is looking at, and holds the itineraries of that same
 * organization. Visibility is driven by the openModal slot; closing dispatches
 * studio.collection.createClose so the modal exits through the single mutation
 * surface. The form, validation, pending, and failure surface are owned by the
 * shared CollectionFormModal; this wrapper supplies the copy, the create-tool
 * dispatch, and the slot wiring.
 */
export const NewCollectionModal = () => {
  const words = useStudioScopedStrings(SECTIONS);
  const { dispatch } = useStudioDispatch();
  const opened = useUiStore((state) => state.openModal === "newCollection");
  const organizationId = useCollectionScope();

  const formCopy = useMemo<CollectionFormCopy>(
    () => ({
      cancel: words.actions.cancel,
      close: words.actions.close,
      descriptionLabel: words.newCollection.descriptionLabel,
      nameError: words.newCollection.nameError,
      nameLabel: words.newCollection.nameLabel,
      namePlaceholder: words.newCollection.namePlaceholder,
      submit: words.newCollection.create,
      subtitle: words.newCollection.subtitle,
      title: words.newCollection.title,
    }),
    [words],
  );

  const close = useCallback(() => {
    void dispatch("studio.collection.createClose", {});
  }, [dispatch]);

  const onSubmit = useCallback(
    (values: CollectionFormValues) =>
      dispatch("studio.collection.create", {
        // An empty description is "none", which a create says by leaving it out.
        description: values.description === "" ? undefined : values.description,
        isPrivate: values.isPrivate,
        name: values.name,
        // The active sidenav scope: an organization id when the tree is showing one,
        // undefined for the personal scope (which the URL spells as the absent key).
        organizationId,
      }),
    [dispatch, organizationId],
  );

  // A closed dialog is not mounted: a closed Mantine modal still holds its portal node, and
  // each opening mounts a fresh form, so a cancelled one leaves nothing for the next.
  if (!opened) {
    return null;
  }

  return (
    <CollectionFormModal
      copy={formCopy}
      formError={words.formError}
      icon={<Glyph name="collection-new" size={iconSizes.md} />}
      onClose={close}
      onSubmit={onSubmit}
      opened
    />
  );
};
