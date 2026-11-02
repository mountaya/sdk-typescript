import { useCallback, useMemo } from "react";

import type { CollectionFormValues } from "@mountaya/studio";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { DialogSubject } from "../../primitives/components/DialogSubject.js";
import { iconSizes } from "../../rules/sizing.js";
import { type CollectionFormCopy, CollectionFormModal } from "./CollectionFormModal.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["actions", "editCollection", "formError", "privacy"] as const;

/**
 * EditCollectionModal is the dialog for editing a collection's metadata: name,
 * description, and privacy. It is bound to the edit-collection store slot: a
 * non-null slot mounts it seeded with that collection's current values, and
 * submitting dispatches studio.collection.update through the bus. Closing
 * dispatches studio.collection.editClose so the modal exits through the single
 * mutation surface. It is reached from the collection row's contextual menu, which
 * only shows for an owner or admin (the same grant the API's update enforces).
 * The form, validation, pending, and failure surface are owned by the shared
 * CollectionFormModal; this wrapper supplies the copy, the seed, the update-tool
 * dispatch, and the slot wiring, keying the form on the collection id so a
 * different collection re-seeds cleanly.
 */
export const EditCollectionModal = () => {
  const words = useStudioScopedStrings(SECTIONS);
  const { dispatch } = useStudioDispatch();
  const collection = useUiStore((state) => state.collectionToEdit);

  const formCopy = useMemo<CollectionFormCopy>(
    () => ({
      cancel: words.actions.cancel,
      close: words.actions.close,
      descriptionLabel: words.editCollection.descriptionLabel,
      nameError: words.editCollection.nameError,
      nameLabel: words.editCollection.nameLabel,
      namePlaceholder: words.editCollection.namePlaceholder,
      submit: words.editCollection.save,
      subtitle: words.editCollection.subtitle,
      title: words.editCollection.title,
    }),
    [words],
  );

  const close = useCallback(() => {
    void dispatch("studio.collection.editClose", {});
  }, [dispatch]);

  const collectionId = collection?.id ?? null;

  const onSubmit = useCallback(
    (values: CollectionFormValues) => {
      // The slot is cleared on close, so a settled submit cannot fire without a
      // bound collection; guard for the type narrowing and the closed-modal edge.
      if (!collectionId) {
        return Promise.resolve({ error: "no collection to update", ok: false } as const);
      }

      // A description emptied in the form clears the one the collection had, which the
      // write spells as null; the form trims, so blank text arrives here as "".
      return dispatch("studio.collection.update", {
        collectionId,
        description: values.description === "" ? null : values.description,
        isPrivate: values.isPrivate,
        name: values.name,
      });
    },
    [dispatch, collectionId],
  );

  // Memoized because the form reads it as a SEED: a fresh object every render leaves
  // CollectionFormModal's own `submit` callback re-created on each one, since the seed
  // is one of its dependencies. The slot is a whole-value store field, so this
  // recomputes exactly when the bound collection changes.
  const initial = useMemo<CollectionFormValues | undefined>(
    () =>
      collection
        ? {
            // A collection with no description opens with an empty field.
            description: collection.description ?? "",
            isPrivate: collection.isPrivate,
            name: collection.name,
          }
        : undefined,
    [collection],
  );

  // A closed dialog is not mounted: a closed Mantine modal still holds its portal node.
  if (collection === null) {
    return null;
  }

  return (
    <CollectionFormModal
      copy={formCopy}
      formError={words.formError}
      icon={<Glyph name="collection-edit" size={iconSizes.md} />}
      initial={initial}
      // The slot keys the dialog so it re-mounts per collection, discarding any
      // in-flight edit state and re-seeding when a different collection opens.
      key={collectionId}
      onClose={close}
      onSubmit={onSubmit}
      opened
      // The edit dialog acts on ONE named collection, so it says which one instead of
      // defining what a collection is, a definition the reader passed long ago.
      subject={<DialogSubject name={collection.name} />}
    />
  );
};
