import { Button, Group, Tooltip, VisuallyHidden } from "@mantine/core";
import type { ReactNode } from "react";

import type { StudioSpace } from "../../rules/sizing.js";
import { type StudioTone, toneColor } from "../../theme/rules/tone.js";

/**
 * ModalFooterProps drive {@link ModalFooter}: the confirm, the Cancel beside it and an optional
 * side action. Every word is the caller's.
 */
export interface ModalFooterProps {
  /**
   * The abandon button's label; pairs with `onCancel` to render a Cancel.
   *
   * Required in practice ALONGSIDE `confirmLabel` and meaningless without it: a Cancel is
   * what the confirm is abandoned in favor of, so a row offering only a way out is a
   * dismissal wearing a button. The pairing is the call site's to keep rather than a type's,
   * which a `never` union could only make harder to read.
   */
  cancelLabel?: string | undefined;
  /**
   * The confirm's tone: `danger` for a destructive confirm, `primary` for an affirmative one.
   *
   * @default The theme's primary colour.
   */
  confirmColor?: StudioTone | undefined;
  /**
   * Disables the confirm, for a confirm gated on a precondition the dialog shows itself.
   *
   * @default false
   */
  confirmDisabled?: boolean | undefined;
  /**
   * Disables the confirm and says why: in a tooltip under it, and in a polite live region for
   * assistive technology. The host's own words.
   *
   * @default No reason: the confirm follows `confirmDisabled`.
   */
  confirmDisabledReason?: string | undefined;
  /**
   * The primary action's label, and the reason the row exists.
   *
   * OPTIONAL, for the one shape that has no primary: a dialog whose only offer is the
   * side action in `secondary` (copy a revealed key, disable a share link). A "Done" beside
   * it is the corner X spelled as a button: two dismissals, one of them dressed as the primary
   * action. Without it the real action stands alone in the row and the X is the single way
   * out.
   *
   * Never a dismissal's word. A footer reading "Close", "Done" or "OK" is a dialog with
   * nothing to do, and that dialog takes NO footer at all: the X already closes it.
   */
  confirmLabel?: string | undefined;
  /**
   * Extra top margin on the action row, opening space between it and the body.
   *
   * @default No margin beyond the dialog body's own gap.
   */
  mt?: StudioSpace | undefined;
  /** Abandon handler the Cancel button calls; pairs with `cancelLabel`. */
  onCancel?: (() => void) | undefined;
  /**
   * Called by the confirm.
   *
   * @default None: the confirm is a submit button of the enclosing `<form>`.
   */
  onConfirm?: (() => void) | undefined;
  /**
   * Whether the confirmed action is out: the confirm spins and Cancel is disabled, so the action
   * is neither fired twice nor dismissed from under itself.
   *
   * @default false
   */
  pending?: boolean | undefined;
  /**
   * A non-cancel secondary action pinned to the row's far left, opposite the confirm.
   *
   * @default None: the row holds the Cancel and the confirm alone, on the right.
   */
  secondary?: ReactNode;
}

/**
 * ModalFooter is the shared action row a dialog ends with WHEN IT HAS SOMETHING TO DO:
 * the abandon/confirm cluster on the right and, when an explicit `secondary` action is
 * supplied, that action pinned to the far left opposite it (`space-between`), so a
 * destructive or utility action (Reset/Disable a link, Copy a key, Dissolve a group) reads
 * as distinct from the primary. The footer standardizes both the geometry and the
 * confirm-spins-while-pending affordance, so every dialog settles the same way.
 *
 * **A dialog with no action renders no footer.** Not a footer holding a lone "Close": the
 * corner X is the dismissal, on every dialog, and spelling it a second time along the
 * bottom edge makes the reader choose between two controls that do the same thing. The
 * dialogs this applies to are the read-only ones (an activity's routing guide, a waypoint
 * seen from a published itinerary), and they end on their content.
 *
 * The `secondary` slot and the Cancel button are INDEPENDENT. A dialog with a
 * side action and unsaved edits needs both (the side action does something, the
 * Cancel abandons what was typed), and a footer that let one hide the other would leave
 * the segment-group editor with no labelled way out of a rename.
 *
 * Omitting `onConfirm` makes the confirm a submit button so a form-backed dialog
 * drives it through its `<form onSubmit>`; passing `onConfirm` makes it a plain
 * button for the mutation-owns-the-state dialogs. The confirm is `filled` (Mantine's
 * default variant) with its colour per intent: the theme's primary colour by default, the
 * `danger` tone for a destructive confirm. The Cancel is `transparent`: it carries no fill
 * and no border, so the row has exactly one button shape competing for the eye and the
 * primary is unmistakable. It disables while `pending` so an in-flight action cannot be
 * dismissed out from under itself. When `confirmDisabledReason` is set the confirm is
 * disabled and wrapped in a tooltip carrying the reason, pointed down (`position="bottom"`):
 * the footer sits at the dialog's bottom edge, so the reason reads below the button rather
 * than crowding the dialog body above it. The same sentence is said in a polite live region
 * that stands, empty, for as long as the row has a confirm, so a confirm refused while the
 * dialog is open is announced. All copy is supplied by the caller so the footer carries no
 * localized strings of its own.
 */
export const ModalFooter = ({
  cancelLabel,
  confirmColor,
  confirmDisabled,
  confirmDisabledReason,
  confirmLabel,
  mt,
  onCancel,
  onConfirm,
  pending,
  secondary,
}: ModalFooterProps) => {
  const disabled = confirmDisabled || confirmDisabledReason !== undefined;
  const tone = confirmColor && toneColor(confirmColor);

  const cancel =
    cancelLabel !== undefined && onCancel !== undefined ? (
      <Button disabled={pending} onClick={onCancel} type="button" variant="transparent">
        {cancelLabel}
      </Button>
    ) : null;

  // No label, no primary. The row is then carrying `secondary` alone, which keeps its
  // left berth: a lone action jumping to the right would land it under the pointer where
  // the confirm sits in every other dialog, and these are the removes and disables.
  const confirm =
    confirmLabel === undefined ? null : onConfirm ? (
      <Button color={tone} disabled={disabled} loading={pending} onClick={onConfirm}>
        {confirmLabel}
      </Button>
    ) : (
      <Button color={tone} disabled={disabled} loading={pending} type="submit">
        {confirmLabel}
      </Button>
    );

  return (
    // Two slots, always: the optional secondary on the left, and the abandon/confirm
    // cluster on the right. The cluster is its own Group so `space-between` splits the
    // ROW rather than spreading Cancel and the confirm apart from each other.
    <Group justify={secondary == null ? "flex-end" : "space-between"} mt={mt}>
      {secondary}
      <Group>
        {cancel}
        {/* The reason a confirm is refused, repeated for assistive technology: the Tooltip only
            exists under a pointer and a disabled button is out of the tab order, so without it
            a keyboard user meets a dead confirm and no explanation.

            The region stands for as long as the row has a confirm, empty while the confirm is
            live. A live region is announced when its content CHANGES, and the confirm goes from
            live to refused while the dialog is open, as a name is typed past its limit or a
            selection is emptied: mounted together with its first sentence, the region would be
            new to assistive technology at the one moment it has something to say. It is drawn
            out of the flow, so it takes no place in the row. */}
        {confirm ? (
          <VisuallyHidden aria-live="polite">{confirmDisabledReason ?? ""}</VisuallyHidden>
        ) : null}
        {confirmDisabledReason && confirm ? (
          <Tooltip label={confirmDisabledReason} position="bottom">
            {/* A disabled Button does not bubble pointer events to its Tooltip parent,
                so the reason stays unreachable. The span shim restores the hover surface
                without changing the disabled affordance. The footer sits at the dialog's
                bottom edge, so the tooltip points down rather than crowding the body above. */}
            <span>{confirm}</span>
          </Tooltip>
        ) : (
          confirm
        )}
      </Group>
    </Group>
  );
};
