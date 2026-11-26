import { Textarea, TextInput } from "@mantine/core";
import { type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";

import { useLatestRef } from "@mountaya/elements-react/headless";
import {
  type CollectionFormValues,
  collectionFormSchema,
  DESCRIPTION_MAX_LENGTH,
  type ToolResult,
} from "@mountaya/studio";
import { type FormErrorCopy, mapToolError } from "@mountaya/studio/strings";

import { useUnsavedEditsGuard } from "../../guards/hooks/useUnsavedEditsGuard.js";
import { AppModal } from "../../modals/components/AppModal.js";
import { ModalFooter } from "../../modals/components/ModalFooter.js";
import { FormErrorAlert } from "../../primitives/components/FormErrorAlert.js";
import { PrivacyControl } from "../../primitives/components/PrivacyControl.js";

/**
 * emptyValues is the create-mode seed: an empty name and description, private by
 * default (the safe default for a new collection). An edit seeds from the bound
 * collection instead.
 */
const emptyValues: CollectionFormValues = { description: "", isPrivate: true, name: "" };

/**
 * CollectionFormCopy is every localized string the collection form modal renders.
 * Passing the copy in keeps the modal free of locale keys, so the same component
 * serves the create and edit dialogs: each supplies its own title, submit label,
 * and field error while the layout and behavior stay identical. The create/edit
 * difference is entirely data (copy + seed + submit handler), never a mode flag.
 * A submit-time failure is resolved through the shared mapper from the supplied
 * `formError`, so the dialog carries no per-code error copy of its own.
 */
export interface CollectionFormCopy {
  /** The footer's dismiss control. */
  readonly cancel: string;
  /** The header close button's accessible name. */
  readonly close: string;
  /** The description field's label. */
  readonly descriptionLabel: string;
  /** The name field's error, for a name outside the bounds a collection's name keeps. */
  readonly nameError: string;
  /** The name field's label. */
  readonly nameLabel: string;
  /** The name field's example, shown while it is empty. */
  readonly namePlaceholder: string;
  /** The footer's submit control. */
  readonly submit: string;
  /** A one-line dimmed subtitle under the title: what a collection is and how sharing works. */
  readonly subtitle: string;
  /** The dialog's title. */
  readonly title: string;
}

/**
 * CollectionFormModalProps drive the shared collection form dialog: the localized
 * `copy`, the `formError` the submit-time error is resolved through, an optional `initial`
 * seed (present for an edit, absent for a create), the leading header `icon` the
 * create/edit wrapper supplies, the close handler, the `onSubmit` that persists the
 * values and resolves a ToolResult, and the open state. The owner (a thin create/edit
 * wrapper) holds the store slot the modal opens from and supplies the matching tool
 * dispatch as `onSubmit`.
 */
interface CollectionFormModalProps {
  /** The dialog's own words: its title, its labels and its controls. */
  readonly copy: CollectionFormCopy;
  /** The glyph that leads the header. */
  readonly icon?: ReactNode;
  /** The values the form opens on: an edit's collection, or undefined for a create. */
  readonly initial?: CollectionFormValues | undefined;
  /** Closes the dialog: the footer's Cancel, the header's close and Escape. */
  readonly onClose: () => void;
  /** Persists the values, and answers whether the write landed. */
  readonly onSubmit: (values: CollectionFormValues) => Promise<ToolResult>;
  /** Whether the dialog is open. */
  readonly opened: boolean;
  /**
   * The header line for a dialog acting on ONE named collection: the edit variant
   * states which one instead of defining what a collection is. A create has no subject
   * yet, so it falls back to `copy.subtitle`.
   */
  readonly subject?: ReactNode;
  /**
   * The `formError` section the submit-time failure is resolved through. Named apart from
   * `copy` because that prop is this dialog's own vocabulary (its title, its labels), where
   * this is the shared per-code error copy every form resolves against.
   */
  readonly formError: FormErrorCopy;
}

/**
 * CollectionFormModal is the shared create/edit collection dialog: a name field, a
 * description field, and the shared private/public control. It owns the form state,
 * validates it against collectionFormSchema (a name breach shows on the name
 * field), holds the in-flight `pending` state around `onSubmit`, and interprets the
 * result. Cancel, the close button, Escape and the overlay are one dismissal: over a form
 * that differs from the one it opened on it asks first, in the words the studio asks in
 * wherever leaving would drop unsaved work, and while the submit is in flight it is not
 * taken. A landing closes the dialog only where it is still the one open: a host that closed
 * or replaced it meanwhile hears no `onClose` from it, and one that closed it and opened it
 * again on the same mount keeps what that opening holds. The hold ends with the flight however
 * it ends: an `onSubmit` that rejects is read as a refusal coded `internal`, so the ways out
 * are given back and no rejection is left unhandled. A success resets and closes, and any
 * failure resolves through the shared mapToolError (the resource-specific conflict copy and
 * every other code) into the one inline alert above the footer, matching the studio form
 * panels; a failure that lands on a dialog its host closed meanwhile is shown nowhere. The
 * footer's confirm submits the form, so Enter and the button take the same path; the name
 * input carries data-autofocus so the dialog focuses it on open. The create and edit dialogs
 * differ only in their copy, seed, and submit handler (never a boolean mode), so both render
 * through this one component.
 */
export const CollectionFormModal = ({
  copy,
  formError,
  icon,
  initial,
  onClose,
  onSubmit,
  opened,
  subject,
}: CollectionFormModalProps) => {
  const seed = initial ?? emptyValues;

  const [name, setName] = useState(seed.name);
  const [description, setDescription] = useState(seed.description);
  const [isPrivate, setIsPrivate] = useState(seed.isPrivate);
  const [nameError, setNameError] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const openedRef = useLatestRef(opened);

  // Whether this dialog is still mounted. A closed wrapper mounts no dialog, and the edit wrapper
  // keys it by its collection, so a host that closes it or opens it on another collection
  // unmounts this one.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;

    return () => {
      mounted.current = false;
    };
  }, []);

  // Which opening of the dialog this is. A host that mounts the dialog itself with no key closes
  // it and opens it again on the one instance, and a landing is for the opening it was sent from.
  const opening = useRef(0);
  useEffect(() => {
    if (opened) {
      opening.current += 1;
    }
  }, [opened]);

  const submit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      // Clear the previous errors so a corrected retry of a once-rejected form
      // does not leave a stale message under the field or in the alert.
      setNameError(null);
      setErrorMessage(null);

      const parsed = collectionFormSchema.safeParse({ description, isPrivate, name });
      if (!parsed.success) {
        // The only user-correctable breach is the name length (the description is
        // clamped at input), so a parse failure maps onto the name field.
        setNameError(copy.nameError);

        return;
      }

      setPending(true);
      const sentFrom = opening.current;
      let result: ToolResult;
      try {
        result = await onSubmit(parsed.data);
      } catch (error) {
        // A bus that rejects, or an `onSubmit` its host wrote that throws, is read as a refusal.
        // The form does not await its submit, so nothing else would hold the rejection.
        result = {
          code: "internal",
          error: error instanceof Error ? error.message : String(error),
          ok: false,
        };
      } finally {
        // The hold on the dialog's ways out is the flight's, and ends however the flight ends.
        setPending(false);
      }

      // Another opening stands by now: the landing closes nothing, resets nothing and writes no
      // refusal into a form the reader opened since.
      if (opening.current !== sentFrom) {
        return;
      }

      if (result.ok) {
        // A host that mounts the dialog unkeyed opens this instance again, so a success
        // hands the next opening a fresh seed rather than the just-submitted values.
        setName(seed.name);
        setDescription(seed.description);
        setIsPrivate(seed.isPrivate);
        // The landing is for the dialog it was sent from. One its host closed or replaced
        // while the write was out is gone, and a close asked for it would reach whatever the
        // host opened since.
        if (mounted.current && openedRef.current) {
          onClose();
        }

        return;
      }

      // A refusal is the reader's only while the form it answers stands open. One that lands on
      // a dialog its host closed meanwhile would greet the reader at the next opening.
      if (!mounted.current || !openedRef.current) {
        return;
      }

      // Every failure (a duplicate name, the structured `conflict` code, and any
      // other code) resolves through the shared mapper into the inline alert, the
      // same place and chrome the studio form panels surface a failure.
      setErrorMessage(mapToolError(result, { copy: formError, resource: "collection" }));
    },
    [copy.nameError, description, formError, isPrivate, name, onClose, onSubmit, openedRef, seed],
  );

  // What a dismissal would drop: the form as it stands against the one it opened on.
  const changed =
    name !== seed.name || description !== seed.description || isPrivate !== seed.isPrivate;
  const guard = useUnsavedEditsGuard({ changed, onClose, pending });

  return (
    <>
      <AppModal
        closeLabel={copy.close}
        description={subject ?? copy.subtitle}
        footer={
          <ModalFooter
            cancelLabel={copy.cancel}
            confirmLabel={copy.submit}
            onCancel={guard.dismiss}
            pending={pending}
          />
        }
        icon={icon}
        onClose={guard.dismiss}
        onSubmit={(event) => void submit(event)}
        opened={opened}
        title={copy.title}
      >
        {/* The shell wraps the body and the footer in the form, so the footer's confirm
          submits it from the action row where every other dialog puts its primary. */}
        <TextInput
          data-autofocus
          error={nameError}
          label={copy.nameLabel}
          mb={0}
          mt={0}
          onChange={(event) => {
            setName(event.currentTarget.value);
            setNameError(null);
          }}
          placeholder={copy.namePlaceholder}
          required
          value={name}
        />
        <Textarea
          autosize
          label={copy.descriptionLabel}
          maxLength={DESCRIPTION_MAX_LENGTH}
          maxRows={4}
          minRows={2}
          onChange={(event) => setDescription(event.currentTarget.value)}
          value={description}
        />
        <PrivacyControl onChange={setIsPrivate} resource="collection" value={isPrivate} />
        <FormErrorAlert message={errorMessage} />
      </AppModal>
      {guard.question}
    </>
  );
};
