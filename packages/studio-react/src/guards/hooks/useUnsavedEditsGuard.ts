import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { type DiscardGuard, useDiscardGuard } from "../../modals/hooks/useDiscardGuard.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["actions", "editor"] as const;

/** UnsavedEditsGuardOptions drive {@link useUnsavedEditsGuard}. */
interface UnsavedEditsGuardOptions {
  /** Whether the form holds something a dismissal would drop. */
  readonly changed: boolean;
  /** Closes the dialog, at once or on the reader's answer. */
  readonly onClose: () => void;
  /** Whether a save is out, which holds every dismissal. */
  readonly pending?: boolean | undefined;
}

/**
 * useUnsavedEditsGuard is {@link useDiscardGuard} in the studio's own words: the question the
 * studio asks wherever leaving would drop unsaved work (`editor.unsavedEdits`), so abandoning a
 * dialog's form reads as abandoning a segment's edit does.
 *
 * Every form-backed dialog of this package takes its dismissal from here, which is what keeps
 * the close button, Escape, the overlay and Cancel one answer in all of them.
 */
export const useUnsavedEditsGuard = ({
  changed,
  onClose,
  pending,
}: UnsavedEditsGuardOptions): DiscardGuard => {
  const words = useStudioScopedStrings(SECTIONS);

  return useDiscardGuard({
    changed,
    copy: {
      body: words.editor.unsavedEdits.body,
      closeLabel: words.actions.close,
      discardLabel: words.editor.unsavedEdits.discard,
      keepLabel: words.editor.unsavedEdits.continue,
      title: words.editor.unsavedEdits.title,
    },
    onClose,
    pending,
  });
};
