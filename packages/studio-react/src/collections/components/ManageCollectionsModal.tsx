import {
  Button,
  Checkbox,
  Group,
  Skeleton,
  Stack,
  Text,
  Textarea,
  TextInput,
  Tooltip,
} from "@mantine/core";
import { type FormEvent, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  type CollectionFormValues,
  type CollectionsTarget,
  canEditCollection,
  collectionCreateScope,
  collectionFormSchema,
  DESCRIPTION_MAX_LENGTH,
  type EntityCollection,
} from "@mountaya/studio";
import { mapToolError } from "@mountaya/studio/strings";

import { useUnsavedEditsGuard } from "../../guards/hooks/useUnsavedEditsGuard.js";
import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioNotify } from "../../headless/providers/notify.js";
import { useStudioOrganizations } from "../../headless/providers/organizations.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { useItinerarySubjectById } from "../../itinerary/hooks/useItinerarySubject.js";
import { AppModal } from "../../modals/components/AppModal.js";
import { ModalFooter } from "../../modals/components/ModalFooter.js";
import { DialogSubject } from "../../primitives/components/DialogSubject.js";
import { DisabledReason } from "../../primitives/components/DisabledReason.js";
import { FormErrorAlert } from "../../primitives/components/FormErrorAlert.js";
import { PrivacyControl } from "../../primitives/components/PrivacyControl.js";
import { menuActionIcons } from "../../rules/menuActions.js";
import { iconSizes } from "../../rules/sizing.js";
import { useEntityCollections } from "../hooks/useEntityCollections.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["actions", "editor", "formError", "manageCollections", "privacy"] as const;

/**
 * ManageCollectionsIcon is the collection glyph, read from the registry the menu item
 * that opens this dialog reads, so the trigger and the header cannot drift apart.
 */
const ManageCollectionsIcon = menuActionIcons.manageCollections;

/**
 * CollectionCheckboxBase is one editable collection in the picker. Toggling it
 * dispatches the family's add or remove tool for the target entity. The checked
 * state comes from the server membership flag and refreshes through cache
 * invalidation, so the box is controlled by the query, not local state.
 *
 * That last property is exactly why a refusal has to be SAID. The box is the query's value, so
 * a rejected write leaves it snapping back to where it was: a 403, a conflict and a limit of the
 * agreement are one indistinguishable flicker. The row is not a form and has no field to pin a
 * message to, so the reason goes to a notification, the same affordance the in-form picker uses
 * for its own out-of-band failures.
 *
 * The in-flight write does NOT disable the box. A disabled input leaves the tab order,
 * so toggling with Space would drop focus to the document body, and the round trip awaits
 * three cache evictions including their active refetches, so that would be every file, on
 * every row. The re-entry guard lives in the handler instead, where it refuses a second
 * dispatch without moving the control, and `aria-busy` says the row is working so the wait
 * is announced rather than silent.
 */
const CollectionCheckboxBase = ({
  collection,
  target,
}: {
  collection: EntityCollection;
  target: CollectionsTarget;
}) => {
  const notify = useStudioNotify();
  const { dispatch } = useStudioDispatch();

  const words = useStudioScopedStrings(SECTIONS);
  const [pending, setPending] = useState(false);
  // The guard the handler reads, held in a ref rather than in `pending`: the state
  // drives a render and the ref answers the very next event, before React has had a
  // chance to re-render, which is exactly the window a double press falls in.
  const dispatching = useRef(false);

  const toggle = useCallback(async () => {
    if (dispatching.current) {
      return;
    }

    dispatching.current = true;
    setPending(true);
    try {
      // Branch the tool by entity family: a zone toggles studio.collection.addZone /
      // removeZone, an itinerary the addItinerary / removeItinerary pair. Both take
      // the same { collectionId, <entity>Id } shape, keyed by the target's id.
      const result =
        target.entity === "zone"
          ? await dispatch(
              collection.has ? "studio.collection.removeZone" : "studio.collection.addZone",
              { collectionId: collection.id, zoneId: target.entityId },
            )
          : await dispatch(
              collection.has
                ? "studio.collection.removeItinerary"
                : "studio.collection.addItinerary",
              { collectionId: collection.id, itineraryId: target.entityId },
            );

      if (!result.ok) {
        notify.error(mapToolError(result, { copy: words.formError, resource: "collection" }));
      }
    } finally {
      dispatching.current = false;
      setPending(false);
    }
  }, [dispatch, collection.has, collection.id, words, notify, target]);

  return (
    <Checkbox
      aria-busy={pending}
      checked={collection.has}
      label={collection.name}
      onChange={() => void toggle()}
    />
  );
};

// One row per collection, and the list re-renders on every checkbox
// press: without the boundary, ticking one collection rebuilds every other row in the modal.
const CollectionCheckbox = memo(CollectionCheckboxBase);

/** NewCollectionFiling is what the inline create is made for. */
interface NewCollectionFiling {
  /** The target's own organization, or null for a personal resource. */
  readonly organizationId: string | null;
  /** The resource the new collection is created to hold. */
  readonly target: CollectionsTarget;
}

/**
 * useFileNewCollection answers the writes behind the inline create: the collection is created in
 * the target's scope and the target is filed in it.
 *
 * @returns A function that takes the form's parsed values and answers null once the target is
 * filed, or the sentence the form's alert shows where a write was refused.
 */
const useFileNewCollection = ({ organizationId, target }: NewCollectionFiling) => {
  const { isPersonalScope } = useStudioOrganizations();
  const words = useStudioScopedStrings(SECTIONS);
  const { dispatch } = useStudioDispatch();

  return useCallback(
    async (values: CollectionFormValues): Promise<string | null> => {
      // An itinerary target creates + adds atomically (the create tool's
      // itineraryId path); a zone target creates the bare collection (no
      // itineraryId) and is added in the follow-up dispatch below. Either way the
      // new collection is created in the target's own organization, so the add
      // that follows is never a cross-organization one.
      //
      // The personal scope has ONE spelling on the wire (the absent key), and this
      // scope comes off the resource record, which carries the root organization's
      // real id for personal content. Naming it would send the same scope under a
      // second name, which is the spelling the listing endpoints refuse and the one
      // every other create in the studio already drops.
      const result = await dispatch("studio.collection.create", {
        description: values.description,
        isPrivate: values.isPrivate,
        itineraryId: target.entity === "itinerary" ? target.entityId : undefined,
        name: values.name,
        organizationId: collectionCreateScope(organizationId, isPersonalScope),
      });

      if (!result.ok) {
        // Every failure (a duplicate name, the structured `conflict` code, and any
        // other code) resolves through the shared mapper into the inline alert.
        return mapToolError(result, { copy: words.formError, resource: "collection" });
      }

      // The create tool returns the new collection id in data; a zone target
      // adds itself into it now (the create's atomic add is itinerary-only).
      //
      // The add is checked, not fired and forgotten. It is a second call that can
      // fail on its own, and the collection already exists by then, so reporting
      // success would leave the user looking at a collection their zone is not in,
      // with nothing said. The form stays open on the failure so the alert has
      // somewhere to render; the collection is kept rather than rolled back,
      // because it is a legitimate empty collection the user asked for.
      if (target.entity === "zone") {
        // The id is the typed answer's own member, read with no parsing reader.
        const { collectionId } = result.data;
        // An answer naming no collection is the same outcome as a failed add: the collection
        // exists, the zone is not in it, and no id is left to retry with. It takes the
        // same alert, so the form never reports a filing that did not happen.
        if (collectionId === "") {
          return words.manageCollections.create.incomplete;
        }

        const added = await dispatch("studio.collection.addZone", {
          collectionId,
          zoneId: target.entityId,
        });

        if (!added.ok) {
          return mapToolError(added, { copy: words.formError, resource: "collection" });
        }
      }

      return null;
    },
    [dispatch, isPersonalScope, organizationId, target, words],
  );
};

/**
 * useCreateCollectionDraft holds the inline create's fields.
 *
 * The dialog holds them rather than the form, because the dialog is what a dismissal reaches:
 * its close button, Escape and the overlay ask before dropping a name the reader typed, and
 * can only ask about a draft they can read.
 */
const useCreateCollectionDraft = () => {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [isPrivate, setIsPrivate] = useState(true);

  const reset = useCallback(() => {
    setName("");
    setDescription("");
    setIsPrivate(true);
  }, []);

  return {
    /** Whether the draft differs from the empty, private form it opens on. */
    changed: name !== "" || description !== "" || !isPrivate,
    description,
    isPrivate,
    name,
    reset,
    setDescription,
    setIsPrivate,
    setName,
  };
};

/** CreateCollectionDraft is the inline create's fields, their setters and whether they moved. */
type CreateCollectionDraft = ReturnType<typeof useCreateCollectionDraft>;

/**
 * CreateCollectionForm is the inline "create a collection in the process" form. It
 * dispatches studio.collection.create in the TARGET's organization, passing the
 * itinerary id for an itinerary target so the new collection is created and the
 * itinerary added in one action; for a zone target it creates the collection, then
 * dispatches studio.collection.addZone (the create tool's atomic add is
 * itinerary-only). The organization is what makes either add possible: a collection
 * only ever holds resources from its own organization, so filing an organization's
 * itinerary into a collection created in the caller's personal scope is refused. On
 * success the picker's cache is invalidated by the tool(s), so the new collection
 * appears already checked, and it notifies the host through onCreated; the shared
 * ModalFooter pairs that submit with a Cancel that calls onCancel, and both collapse
 * the form back to the list. The form validates against the shared
 * collectionFormSchema (each breach on its field), and routes every submit-time
 * failure (a duplicate-name conflict and any other code) through the shared
 * mapToolError into the inline alert above the footer, the same field/alert split the
 * studio form panels use.
 */
const CreateCollectionForm = ({
  draft,
  onCancel,
  onCreated,
  organizationId,
  target,
}: {
  draft: CreateCollectionDraft;
  onCancel: () => void;
  onCreated: () => void;
  organizationId: string | null;
  target: CollectionsTarget;
}) => {
  const words = useStudioScopedStrings(SECTIONS);
  const fileNewCollection = useFileNewCollection({ organizationId, target });

  const { description, isPrivate, name, setDescription, setIsPrivate, setName } = draft;

  // The form takes the place of the button that opened it, which held the focus and is gone:
  // the name takes it, as a dialog's first field does on opening. The dialog's own focus trap
  // only places the focus once, when the dialog opens on its list.
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    nameRef.current?.focus();
  }, []);

  const [nameError, setNameError] = useState<string | null>(null);
  const [descriptionError, setDescriptionError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const submit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      setNameError(null);
      setDescriptionError(null);
      setErrorMessage(null);

      // Validate against the shared schema (the same bounds the API enforces)
      // and surface each breach on its field so the bus is only reached with a
      // valid payload. The schema trims, so the dispatched values are the parsed
      // (trimmed) ones.
      const parsed = collectionFormSchema.safeParse({ description, isPrivate, name });
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          if (issue.path[0] === "name") {
            setNameError(words.manageCollections.create.nameLength);
          } else if (issue.path[0] === "description") {
            setDescriptionError(words.manageCollections.create.descriptionMax);
          }
        }

        return;
      }

      // `submitting` is held across BOTH writes, not just the create. Clearing it at
      // the create's boundary would re-arm the button while the chained add was still in
      // flight, so a second press would create a duplicate collection with the same name,
      // which the second create would then reject as a conflict, on top of the collection
      // that did land.
      setSubmitting(true);
      try {
        const refusal = await fileNewCollection(parsed.data);
        if (refusal !== null) {
          setErrorMessage(refusal);

          return;
        }

        onCreated();
      } finally {
        setSubmitting(false);
      }
    },
    [words, description, fileNewCollection, isPrivate, name, onCreated],
  );

  return (
    <form onSubmit={(event) => void submit(event)}>
      <Stack gap="md">
        <TextInput
          error={nameError}
          label={words.manageCollections.create.nameLabel}
          mb={0}
          mt={0}
          onChange={(event) => setName(event.currentTarget.value)}
          ref={nameRef}
          required
          value={name}
        />
        <Textarea
          autosize
          error={descriptionError}
          label={words.manageCollections.create.descriptionLabel}
          maxLength={DESCRIPTION_MAX_LENGTH}
          maxRows={4}
          mb={0}
          minRows={2}
          mt={0}
          onChange={(event) => setDescription(event.currentTarget.value)}
          value={description}
        />
        <PrivacyControl onChange={setIsPrivate} resource="collection" value={isPrivate} />
        <FormErrorAlert message={errorMessage} />
        <ModalFooter
          cancelLabel={words.actions.cancel}
          confirmLabel={words.manageCollections.create.submit(
            words.manageCollections.resource[target.entity],
          )}
          onCancel={onCancel}
          pending={submitting}
        />
      </Stack>
    </form>
  );
};

/** CreateCollectionActionProps carry the inline create's entry, and why it is withheld. */
interface CreateCollectionActionProps {
  /** Why the create is withheld, or null where it is offered. */
  readonly disabledReason: string | null;
  /** Opens the inline create form. */
  readonly onOpen: () => void;
}

/**
 * CreateCollectionAction is the footer's "Create a new collection" button: live once the
 * target's scope resolved, and disabled with its reason said until then.
 */
const CreateCollectionAction = ({ disabledReason, onOpen }: CreateCollectionActionProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  // Disabled until the target's own scope resolves, and never silently:
  // the Tooltip carries the reason to a pointer and DisabledReason carries
  // the same sentence into the button's accessible name, because a disabled
  // button is out of the tab order but still in the accessibility tree. The
  // span shim is what lets the Tooltip fire at all: a disabled Button
  // swallows the pointer events its parent would otherwise receive.
  return disabledReason === null ? (
    <Button
      leftSection={<Glyph name="action-add" size={iconSizes.sm} />}
      onClick={onOpen}
      variant="default"
    >
      {words.manageCollections.create.action}
    </Button>
  ) : (
    <Tooltip label={disabledReason} position="bottom">
      <span>
        <Button
          disabled
          leftSection={<Glyph name="action-add" size={iconSizes.sm} />}
          variant="default"
        >
          {words.manageCollections.create.action}
          <DisabledReason>{disabledReason}</DisabledReason>
        </Button>
      </span>
    </Tooltip>
  );
};

/** CollectionMembershipListProps carry the listing the dialog opens on. */
interface CollectionMembershipListProps {
  /** Every collection the reader can access, or undefined until the listing answers. */
  readonly collections: EntityCollection[] | undefined;
  /** Whether the inline create is offered, which decides whether the empty state points at it. */
  readonly createOffered: boolean;
  /** Whether the listing failed. */
  readonly isError: boolean;
  /** Whether the listing is still loading. */
  readonly isPending: boolean;
  /** Reads the listing again. */
  readonly onRetry: () => void;
  /** The resource whose membership each row toggles. */
  readonly target: CollectionsTarget;
}

/**
 * CollectionMembershipList is the dialog's default body: one checkbox per collection the reader
 * may file into, and in their place a skeleton while the listing loads, the alert with its retry
 * where it failed, or the sentence for whichever emptiness this is.
 */
const CollectionMembershipList = ({
  collections,
  createOffered,
  isError,
  isPending,
  onRetry,
  target,
}: CollectionMembershipListProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  const editable = useMemo(
    () => (collections ?? []).filter((collection) => canEditCollection(collection.role)),
    [collections],
  );

  // The empty state answers whichever emptiness this is. A listing with rows in it that
  // are all read-only is not "no collections yet" (it is a viewer looking at an
  // organization's collections), and telling that reader to create the first one names an
  // action their role does not have. The hint pointing at the create button is likewise
  // withheld whenever that button is not usable.
  let emptyMessage: string;
  if ((collections ?? []).length > 0) {
    emptyMessage = words.manageCollections.emptyNoWritable;
  } else if (createOffered) {
    emptyMessage = `${words.manageCollections.empty} ${words.manageCollections.emptyHint}`;
  } else {
    emptyMessage = words.manageCollections.empty;
  }

  return (
    <>
      {isPending ? <Skeleton height={80} /> : null}
      {isError ? (
        // A failed listing gets a way out of itself. The refetch is a read, so it
        // goes straight to the query cache rather than through the bus, and the
        // dialog stays open on the same target rather than asking the user to close
        // and reopen it to try again.
        //
        // The same alert the create form below uses. One dialog says "this failed"
        // with one glyph: the create form's is fixed by the convention every form in
        // the studio follows, so this is the one that reads it. The sentence names what
        // failed, which is all a generic title above it would add.
        <Stack gap="sm">
          <FormErrorAlert message={words.manageCollections.error} />
          <Group justify="flex-end">
            <Button onClick={onRetry} variant="default">
              {words.manageCollections.retry}
            </Button>
          </Group>
        </Stack>
      ) : null}
      {!isPending && !isError && editable.length === 0 ? (
        <Text c="dimmed">{emptyMessage}</Text>
      ) : null}
      {editable.length > 0 ? (
        <Stack gap="xs">
          {editable.map((collection) => (
            <CollectionCheckbox collection={collection} key={collection.id} target={target} />
          ))}
        </Stack>
      ) : null}
    </>
  );
};

/**
 * ManageCollectionsModalBody is the open manage-collections dialog for a known
 * entity (an itinerary or a zone). It loads every collection the user can access
 * (with a membership flag) and renders the editable ones (those the user may add
 * to or remove from) as checkboxes pre-checked by current membership. Read-only
 * collections are filtered out because membership cannot be changed there. The
 * footer carries one "Create a new collection" action; activating it swaps the body
 * for the inline create form and drops the footer, so the form's own Cancel + Create
 * are the only actions while creating. Cancelling or a successful create returns to
 * the membership list, where a newly created collection appears already checked.
 * Opening on the list (the common task) keeps creation one click away in the footer
 * rather than crowding the body. Split from the mount guard so a fresh target
 * remounts it cleanly.
 */
const ManageCollectionsModalBody = ({ target }: { target: CollectionsTarget }) => {
  const words = useStudioScopedStrings(SECTIONS);
  const { dispatch } = useStudioDispatch();
  // organizationId is the target's OWN organization: the scope the inline create files
  // a new collection into, so the collection lands where the entity being filed actually
  // lives. Its own pending/error state is separate from the listing's: the two reads
  // resolve independently, and the create is gated on the scope while the list is not.
  const {
    data,
    isPending,
    isError,
    organizationError,
    organizationId,
    organizationPending,
    refetch,
  } = useEntityCollections(target);

  // The create form is tucked behind a toggle so the dialog opens on the
  // membership list (the common task); expanding it reveals the new-collection
  // form, and a successful create collapses it again.
  const [createOpen, setCreateOpen] = useState(false);

  // Why the inline create is withheld, said rather than left to a dimmed button.
  // organizationId decides which scope the new collection is created in; dispatching
  // with it still unresolved omits the field, the API falls back to the caller's auth
  // organization (the personal scope for a viewer signed in as themselves), and an
  // organization-owned entity ends up with a personal collection it can never be added to, a
  // cross-organization add the API then refuses. "Not yet" and "not at all" are different
  // sentences because they ask for different things from the reader: one is a wait, the
  // other a reload.
  const createDisabledReason = organizationError
    ? words.manageCollections.create.scopeError
    : organizationPending
      ? words.manageCollections.create.scopePending
      : null;

  const close = useCallback(() => {
    void dispatch("studio.collection.manage.close", {});
  }, [dispatch]);

  // The inline create's fields, and the way back from it: the list, with the draft cleared so
  // the next opening of the form starts empty.
  const draft = useCreateCollectionDraft();
  const { reset: resetDraft } = draft;
  const collapse = useCallback(() => {
    resetDraft();
    setCreateOpen(false);
  }, [resetDraft]);

  // Two ways lead out of a draft, and both drop it: the dialog's own dismissal (the close
  // button, Escape, the overlay) and the form's Cancel, which goes back to the list. They share
  // one question, and the answer that discards takes the exit that was asked for. The exit is
  // recorded only while no question stands: the dialog hears the Escape that answers one too.
  const exitRef = useRef(close);
  const guard = useUnsavedEditsGuard({
    changed: createOpen && draft.changed,
    onClose: () => exitRef.current(),
  });
  const { dismiss, question } = guard;
  const leaveBy = (exit: () => void) => (): void => {
    if (question === null) {
      exitRef.current = exit;
    }

    dismiss();
  };

  // The one dialog that holds no record of its own: its target is a bare
  // { entity, entityId } tool input. The read rides the shared per-itinerary cache entry
  // every other surface writes to, so it is a hit whenever the itinerary has been touched
  // this session. A zone target reads nothing at all.
  const subject = useItinerarySubjectById(
    target.entity === "itinerary" ? target.entityId : undefined,
  );

  return (
    // The membership list is the default surface: each checkbox dispatches its own
    // add/remove on click, so the footer carries only the "Create a new collection"
    // action. Activating create swaps the body for the inline form and drops the footer,
    // so that form's own Cancel + Create are the only actions; the header close button and
    // escape dismiss the dialog either way.
    <>
      <AppModal
        closeLabel={words.actions.close}
        // WHAT is being filed. A zone has no name of its own (the schema carries only a
        // description), so it is not a "named resource" and keeps its sentence; an
        // itinerary is named, so the header names it.
        description={
          target.entity === "zone" || subject === null ? (
            target.entity === "zone" ? (
              words.manageCollections.descriptionZone
            ) : (
              words.manageCollections.description
            )
          ) : (
            <DialogSubject {...subject} />
          )
        }
        footer={
          createOpen ? undefined : (
            // The row carries the one action this dialog offers, and no "Done" confirm beside
            // it: that is the corner X spelled a second time, and the X is the single way out.
            // `mt` opens a clear gap between the collection list and the
            // action bar so the list and the button row read as distinct.
            <ModalFooter
              mt="sm"
              secondary={
                <CreateCollectionAction
                  disabledReason={createDisabledReason}
                  onOpen={() => setCreateOpen(true)}
                />
              }
            />
          )
        }
        icon={<ManageCollectionsIcon size={iconSizes.md} />}
        onClose={leaveBy(close)}
        opened
        title={words.manageCollections.title}
      >
        {createOpen ? (
          <CreateCollectionForm
            draft={draft}
            onCancel={leaveBy(collapse)}
            onCreated={collapse}
            // The form opens once the record has answered, so no answer is left to wait for
            // here: a personal resource and an unresolved one both name no organization.
            organizationId={organizationId ?? null}
            target={target}
          />
        ) : (
          <CollectionMembershipList
            collections={data}
            createOffered={createDisabledReason === null}
            isError={isError}
            isPending={isPending}
            onRetry={refetch}
            target={target}
          />
        )}
      </AppModal>
      {question}
    </>
  );
};

/**
 * ManageCollectionsModal mounts the manage-collections dialog at the studio level
 * whenever the UI store holds a collections target: an entity-typed
 * { entity, entityId } pair, so the one modal serves both itinerary and zone
 * membership. Reading the target with a narrow selector keeps the rest of the studio
 * from re-rendering as it opens and closes; keying the body on the entity id loads the
 * right membership for each fresh target.
 */
export const ManageCollectionsModal = () => {
  const target = useUiStore((state) => state.collectionsTarget);
  if (!target) {
    return null;
  }

  return <ManageCollectionsModalBody key={target.entityId} target={target} />;
};
