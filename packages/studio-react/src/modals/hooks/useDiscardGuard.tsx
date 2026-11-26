import { type ReactElement, useState } from "react";

import { CONFIRM_MODAL_Z_INDEX } from "../../theme/rules/zIndex.js";
import { ConfirmModal } from "../components/ConfirmModal.js";

/**
 * DiscardGuardCopy is the question a dialog asks before a dismissal drops a changed form. Every
 * word is the caller's: this package carries no host's localized strings.
 */
export interface DiscardGuardCopy {
  /** The sentence saying what leaving drops, and what staying keeps. */
  body: string;
  /** The accessible name of the question's close button: the localized "Close". */
  closeLabel: string;
  /** The answer that drops the changes and closes the dialog ("Discard & leave"). */
  discardLabel: string;
  /** The answer that keeps the dialog open as it stands ("Continue editing"). */
  keepLabel: string;
  /** The question's heading ("Unsaved changes"). */
  title: string;
}

/** DiscardGuardOptions drive {@link useDiscardGuard}. */
export interface DiscardGuardOptions {
  /** Whether the form holds something a dismissal would drop. */
  changed: boolean;
  /** The question's words. */
  copy: DiscardGuardCopy;
  /**
   * Closes the dialog: called at once by a dismissal over an untouched form, and by the
   * reader's answer over a changed one.
   */
  onClose: () => void;
  /**
   * Whether a save is out. No dismissal is taken while one is: the save closes the dialog
   * itself when it lands.
   *
   * @default false
   */
  pending?: boolean | undefined;
}

/** DiscardGuard is what {@link useDiscardGuard} hands a form-backed dialog. */
export interface DiscardGuard {
  /**
   * The dialog's one dismissal. Hand it to the shell's `onClose`, which the close button,
   * Escape and the overlay share, and to the footer's `onCancel`, so the four cannot answer
   * differently.
   */
  dismiss: () => void;
  /** The question, to render beside the dialog. Null while it is not asked. */
  question: ReactElement | null;
}

/**
 * useDiscardGuard makes every way out of a form-backed dialog ask before it drops what the
 * reader has typed or drawn.
 *
 * Cancel, the close button, Escape and the overlay are one dismissal, and a dialog that guards
 * one of them and not the others teaches its reader which way out is safe. Over an untouched
 * form `dismiss` closes at once. Over a changed one it raises {@link ConfirmModal} in its
 * destructive treatment, and closes only on the answer that discards. Keeping the form puts the
 * focus back where the reader left it, so a control that held it is still the one under their
 * hands.
 *
 * The question is mounted only while it is asked. A dialog listens for Escape for as long as it
 * is mounted, so one mounted ahead of the question would take the Escape that raised it as its
 * own dismissal, and the question would never be seen. For the same reason a dismissal that
 * arrives while the question stands is not taken: the dialog under it hears the Escape that
 * answers it too.
 *
 * It is for a form whose loss is work: a name, a description, a drawn shape, a list the reader
 * composed. A dialog that holds only choices (a format, an acknowledgement) closes at once,
 * since opening it again restores all of it.
 *
 * @example
 * ```tsx
 * import { useState } from "react";
 *
 * import { AppModal, ModalFooter, useDiscardGuard } from "@mountaya/studio-react";
 *
 * export const RenameDialog = ({ name, onClose }: { name: string; onClose: () => void }) => {
 *   const [draft, setDraft] = useState(name);
 *   const guard = useDiscardGuard({
 *     changed: draft !== name,
 *     copy: {
 *       body: "Discarding clears the changes you were making.",
 *       closeLabel: "Close",
 *       discardLabel: "Discard & leave",
 *       keepLabel: "Continue editing",
 *       title: "Unsaved changes",
 *     },
 *     onClose,
 *   });
 *
 *   return (
 *     <>
 *       <AppModal
 *         closeLabel="Close"
 *         description="The name a reader sees."
 *         footer={<ModalFooter cancelLabel="Cancel" confirmLabel="Rename" onCancel={guard.dismiss} />}
 *         onClose={guard.dismiss}
 *         onSubmit={(event) => event.preventDefault()}
 *         opened
 *         title="Rename"
 *       >
 *         <input onChange={(event) => setDraft(event.currentTarget.value)} value={draft} />
 *       </AppModal>
 *       {guard.question}
 *     </>
 *   );
 * };
 * ```
 */
export const useDiscardGuard = ({
  changed,
  copy,
  onClose,
  pending = false,
}: DiscardGuardOptions): DiscardGuard => {
  // Whether the reader asked to leave over a changed form, and is being asked about it.
  const [asking, setAsking] = useState(false);

  const dismiss = (): void => {
    // Nothing leaves while a save is out, and a question already asked is not asked again.
    if (pending || asking) {
      return;
    }

    if (changed) {
      setAsking(true);

      return;
    }

    onClose();
  };

  // Staying unmounts the question, and its shell hands the focus back to the control that held
  // it when the reader asked to leave (useOpenerFocus).
  const keep = (): void => {
    setAsking(false);
  };

  const discard = (): void => {
    setAsking(false);
    onClose();
  };

  return {
    dismiss,
    question: asking ? (
      <ConfirmModal
        body={copy.body}
        cancelLabel={copy.keepLabel}
        closeLabel={copy.closeLabel}
        confirmLabel={copy.discardLabel}
        onCancel={keep}
        onConfirm={discard}
        opened
        title={copy.title}
        // By value rather than by mount order: the question stands over a centred dialog, a
        // side panel and a full-screen surface alike.
        zIndex={CONFIRM_MODAL_Z_INDEX}
      />
    ) : null,
  };
};
