import { useState } from "react";

import { failureAlertFor } from "@mountaya/studio/strings";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { ConfirmModal } from "../../modals/components/ConfirmModal.js";
import { PrivacyControl } from "../../primitives/components/PrivacyControl.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["actions", "failure", "privacy"] as const;

/** ZoneVisibilityProps are the saved zone whose visibility the control flips, and its state. */
interface ZoneVisibilityProps {
  /** Whether the reader may change nothing: no permission, a peer's lock or the co-pilot's turn. */
  readonly disabled: boolean;
  /** Whether the zone is private now, as the bound record says. */
  readonly isPrivate: boolean;
  /** The saved zone the control acts on. */
  readonly zoneId: string;
}

/**
 * ZoneVisibility is a saved zone's private/public control, flipped behind an acknowledgement:
 * the twin of the itinerary's, which the embed wizard holds.
 *
 * The control is read off the bound zone's `is_private`, and a change is staged, not sent:
 * flipping public and private changes what every publishable key reading the organization's
 * collections draws, so the reader acknowledges the consequence first and the control stays where
 * it is until the write lands, through `studio.zone.update` like every other change to the zone.
 * It takes effect at once, published or not, apart from the form's Save, which its caption says.
 *
 * A refused flip leaves the control where it was, behind a dialog that has closed, so the reason
 * is said on the map's alert, as the zone menu says its refusals: the reason alone, by the rule
 * every refused dispatch is worded by, which also says what is no failure at all.
 */
export const ZoneVisibility = ({ disabled, isPrivate, zoneId }: ZoneVisibilityProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const { dispatch } = useStudioDispatch();

  // The flip the reader asked for, held until they acknowledge it. Null while none is pending,
  // which is the dialog closed.
  const [pendingPrivate, setPendingPrivate] = useState<boolean | null>(null);

  // The direction of the pending flip selects the dialog's wording. Reading the "to public" side
  // while nothing is pending is harmless: the dialog is closed, so nothing is shown.
  const copy =
    pendingPrivate === true
      ? words.privacy.zone.confirm.toPrivate
      : words.privacy.zone.confirm.toPublic;

  const onConfirm = () => {
    if (pendingPrivate !== null) {
      void dispatch("studio.zone.update", { isPrivate: pendingPrivate, zoneId }).then((result) => {
        const alert = failureAlertFor(result, "", words.failure);
        if (alert !== null) {
          void dispatch("studio.alert.show", {
            level: alert.level,
            message: alert.message.trim(),
          });
        }
      });
    }

    setPendingPrivate(null);
  };

  return (
    <>
      <PrivacyControl
        caption={words.privacy.zone.scope}
        disabled={disabled}
        onChange={setPendingPrivate}
        resource="zone"
        value={isPrivate}
      />

      {/* Flipping public and private changes what every collection embed draws, so the confirm
          spells out the consequence and asks for an acknowledgement before the bus write. */}
      <ConfirmModal
        acknowledgeLabel={copy.acknowledge}
        body={copy.body}
        cancelLabel={words.actions.cancel}
        closeLabel={words.actions.close}
        confirmLabel={copy.confirm}
        onCancel={() => setPendingPrivate(null)}
        onConfirm={onConfirm}
        opened={pendingPrivate !== null}
        title={copy.title}
        tone="cautionary"
      />
    </>
  );
};
