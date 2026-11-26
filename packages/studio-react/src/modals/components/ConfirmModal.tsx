import { Checkbox, Text } from "@mantine/core";
import { type ReactNode, useState } from "react";

import type { GlyphProps } from "@mountaya/elements-react";
import type { ConfirmationTone } from "@mountaya/studio";

import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";
import { type StudioTone, toneColor } from "../../theme/rules/tone.js";
import { AppModal } from "./AppModal.js";
import { ModalFooter } from "./ModalFooter.js";

/**
 * ConfirmModalProps drive {@link ConfirmModal}: its open state, its words, its tone and the
 * cancel/confirm callbacks it settles through.
 *
 * Every word is the caller's: the dialog carries none of its own, so `title`, `body` and each
 * label are text already resolved rather than keys into a bundle. The studio's confirm gate
 * resolves them from its copy for a prompt a tool raises; a host raising its own confirm passes
 * its own.
 */
export interface ConfirmModalProps {
  /**
   * The label of an "I understand…" checkbox below the body that gates the confirm button, for
   * the highest-stakes deletes, where a stray click would destroy a whole resource. Confirm stays
   * disabled until it is ticked, and the tick resets each time the dialog opens.
   *
   * @default No checkbox: Confirm is enabled.
   */
  acknowledgeLabel?: string | undefined;
  /**
   * The consequence the reader confirms: the act asked as a question, then what it does
   * ("Delete this itinerary? Its segments and waypoints are deleted with it."). A string renders
   * as a paragraph, a node as it is.
   */
  body: ReactNode;
  /** The footer's dismissal, which keeps things as they are ("Cancel", "Keep editing"). */
  cancelLabel: string;
  /**
   * The header close button's accessible name: the localized "Close". It is distinct
   * from `cancelLabel` even though both dismiss: two buttons in one dialog that
   * announce themselves identically are indistinguishable to anyone navigating by name.
   */
  closeLabel: string;
  /**
   * The footer's confirm: the verb of `title`, and no more of the title than the verb needs
   * ("Delete" under "Delete itinerary", "Make private" under "Make itinerary private").
   */
  confirmLabel: string;
  /**
   * Overrides the leading header glyph.
   *
   * @default The glyph `tone` carries.
   */
  icon?: ReactNode;
  /**
   * Whether the confirmed action is out: Confirm shows its spinner, and every way out (Cancel,
   * the close button, Escape and the overlay) is held until it settles.
   *
   * @default false
   */
  loading?: boolean | undefined;
  /** Called by every dismissal: Cancel, the close button, Escape and the overlay. */
  onCancel: () => void;
  /** Called by Confirm. */
  onConfirm: () => void;
  /** Whether the dialog shows. The caller owns it. */
  opened: boolean;
  /** The dialog's heading and accessible name, in sentence case ("Delete itinerary"). */
  title: string;
  /**
   * How loud the prompt is. `destructive` is the default because it is the safe direction to be
   * wrong in: this dialog exists for consequential verbs, so the loudest treatment is the default
   * and a softer one is an explicit opt-in.
   *
   * The BUS's own vocabulary, and that is the point of taking it rather than two colour props.
   * A tool declares a tone on its confirm policy, `useConfirmGate` hands it straight through, and
   * nothing between the two has to know what red is.
   *
   * @default "destructive"
   */
  tone?: ConfirmationTone | undefined;
  /**
   * The dialog's stacking order, for a confirm raised over a surface that sets its own, such as
   * the full-screen scrim of an agent-driving overlay, so the confirm stays clickable on top.
   *
   * @default Mantine's modal layer.
   */
  zIndex?: number | undefined;
}

/**
 * toneTreatments is the one place a confirmation tone becomes paint.
 *
 * - `destructive`: the danger tone behind a warning triangle, for deletes and revokes.
 * - `cautionary`: the confirm softens to the primary tone and the triangle stays, tinted
 *   caution: the live-side-effect look, where nothing is lost but something changes.
 * - `affirmative`: primary with a contextual glyph and no caution at all.
 *
 * It lives here rather than beside the confirm GATE, where a host raising this dialog directly
 * would get none of it and restate two colours by hand, the one path on which the three
 * sanctioned treatments drift apart.
 */
const toneTreatments = {
  affirmative: { confirm: "primary", glyph: "success", tint: "primary" },
  cautionary: { confirm: "primary", glyph: "warning", tint: "caution" },
  destructive: { confirm: "danger", glyph: "warning", tint: "danger" },
} as const satisfies Record<
  ConfirmationTone,
  { readonly confirm: StudioTone; readonly glyph: GlyphProps["name"]; readonly tint: StudioTone }
>;

/**
 * holdOpen is what the dialog's own ways out do while its confirmed action is out: nothing. The
 * footer holds Cancel for the same span.
 */
const holdOpen = (): void => {};

/**
 * ConfirmModal is the one confirm dialog the studio raises: the {@link AppModal} shell (centered +
 * dimmed + the shared header band) whose footer is a `[Cancel] [Confirm]` pair. It standardizes the
 * destructive look (a warning glyph in the header's icon accent, red by default, so the
 * consequence reads at a glance) and the acknowledge gate, so a host's own mutation dialogs and
 * the tool bus's confirm gate settle the same way. The header always carries an icon: a string body
 * renders as plain text and a node body renders as-is, but both sit beside the leading glyph. The
 * caller owns the open state, drives `loading` from its mutation's pending state, and settles by
 * calling onConfirm/onCancel; the footer's Cancel button, the header close button, the escape key,
 * and the overlay all route to onCancel, so dismissing is always the safe choice. While `loading`,
 * every one of them is held with the footer's Cancel, so the confirmed action is never dismissed
 * from under itself. It sizes to AppModal's "sm", the simple-dialog width.
 *
 * Three confirm treatments are sanctioned, and a caller picks one by NAME: `tone` is the bus's
 * own `ConfirmationTone`, so a tool's declared tone reaches this dialog unchanged and a host
 * raising it directly reads from the same three. Two Mantine colour props would instead put a
 * design system in the published surface and let a host invent a fourth treatment by passing a
 * colour nobody sanctioned.
 *
 * Titles are sentence case ("Delete itinerary", not "Delete Itinerary"), matching the rest of
 * the dialog chrome. The acknowledge tick resets whenever the dialog reopens, so one
 * acknowledgement never carries into the next prompt; a queued caller that reuses one instance
 * should also remount it through a `key`, so the dialog's own mount-time state starts fresh.
 */
export const ConfirmModal = ({
  acknowledgeLabel,
  body,
  cancelLabel,
  closeLabel,
  confirmLabel,
  icon,
  loading = false,
  onCancel,
  onConfirm,
  opened,
  title,
  tone = "destructive",
  zIndex,
}: ConfirmModalProps) => {
  const treatment = toneTreatments[tone];
  const [acknowledged, setAcknowledged] = useState(false);

  // Reset the acknowledge tick whenever the modal transitions closed → open, so a
  // reused instance starts each prompt unacknowledged. Tracking the last-seen
  // opened flag and adjusting state during render on a false → true edge is the
  // sanctioned alternative to a reset effect: it re-renders immediately with no
  // extra commit.
  const [wasOpened, setWasOpened] = useState(opened);
  if (wasOpened !== opened) {
    setWasOpened(opened);
    if (opened) {
      setAcknowledged(false);
    }
  }

  // The confirm gates on the acknowledge tick only when an acknowledge prompt is
  // present; a plain confirm is always enabled.
  const confirmDisabled = acknowledgeLabel !== undefined && !acknowledged;

  return (
    <AppModal
      // The header close, the footer Cancel, escape, and the overlay all route to
      // onCancel, so dismissing is always the safe choice, but the corner button keeps
      // its own "Close" name rather than echoing the footer's, because two buttons that
      // announce themselves identically cannot be told apart by name.
      closeLabel={closeLabel}
      // A confirm states its consequence ONCE, in the body. A header line above it
      // would either repeat that sentence or split it in two.
      description={null}
      // The acknowledgement stands with the action row it gates, outside the body. The shell
      // describes a dialog with no second line by its body, and a description is the
      // consequence alone: with the tick inside it, a reader was told "This cannot be undone.
      // I understand this permanently deletes…" in one breath, before reaching the box.
      footer={
        <>
          {acknowledgeLabel !== undefined ? (
            <Checkbox
              checked={acknowledged}
              label={acknowledgeLabel}
              onChange={(event) => setAcknowledged(event.currentTarget.checked)}
            />
          ) : null}
          <ModalFooter
            cancelLabel={cancelLabel}
            confirmColor={treatment.confirm}
            confirmDisabled={confirmDisabled}
            confirmLabel={confirmLabel}
            onCancel={onCancel}
            onConfirm={onConfirm}
            pending={loading}
          />
        </>
      }
      icon={icon ?? <Glyph name={treatment.glyph} size={iconSizes.md} />}
      iconColor={toneColor(treatment.tint)}
      onClose={loading ? holdOpen : onCancel}
      opened={opened}
      size="sm"
      title={title}
      zIndex={zIndex}
    >
      {typeof body === "string" ? <Text>{body}</Text> : body}
    </AppModal>
  );
};
