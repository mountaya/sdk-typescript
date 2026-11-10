import type { ReactElement } from "react";

import { DisabledActionsButton, LockTooltip } from "../../rows/components/lockChrome.js";
import { usePeerLockLabel } from "../hooks/usePeerLockLabel.js";

/**
 * PeerLockTooltipProps carry the id of the peer holding the entity's lock (whose name
 * the tooltip resolves) and the single inert control the tooltip attaches to. The
 * child must accept a ref and spread props (a Mantine control or a plain element), the
 * Tooltip target contract.
 */
export interface PeerLockTooltipProps {
  /** The one inert control the tooltip attaches to: it takes a ref and spreads props. */
  readonly children: ReactElement;
  /** The user id of the peer holding the entity's lock, whose name the tooltip states. */
  readonly lockHolderId: string;
}

/**
 * PeerLockTooltip wraps an inert control in the "{holder} is editing this…" tooltip a
 * peer-locked row surfaces, resolving the holder's display name through the host's
 * `resolvePeerName` (falling back to the name-less "A collaborator is editing this…" until it
 * resolves). It mounts ONLY when a row is locked, so the name read it drives is deferred to
 * the rare locked row rather than issued once per row, the same defer-to-contested pattern
 * the peer-awareness badge uses. The tooltip doubles as the control's accessible
 * description, so an assistive-tech user learns why the row is inert, and it reveals on
 * focus as well as hover so a keyboard user reaches that explanation too.
 */
export const PeerLockTooltip = ({ children, lockHolderId }: PeerLockTooltipProps): ReactElement => (
  <LockTooltip label={usePeerLockLabel(lockHolderId)}>{children}</LockTooltip>
);

/**
 * LockedActionsButtonProps name the disabled trigger for assistive tech and carry the
 * lock holder id the tooltip names.
 */
export interface LockedActionsButtonProps {
  /** The disabled trigger's accessible name. */
  readonly ariaLabel: string;
  /** The user id of the peer holding the entity's lock, whose name the tooltip states. */
  readonly lockHolderId: string;
}

/**
 * LockedActionsButton is the peer-lock specialization of {@link DisabledActionsButton}:
 * it resolves the "{holder} is editing this…" label through the host's `resolvePeerName` and
 * renders the shared disabled kebab with it, so a peer-locked row's actions trigger
 * names WHO holds the lock. The presentation (the greyed kebab, the focusable span
 * shim, the focus-revealing tooltip) lives in the shared component; this only supplies
 * the holder-named label, the same one the row body's tooltip resolves.
 */
export const LockedActionsButton = ({
  ariaLabel,
  lockHolderId,
}: LockedActionsButtonProps): ReactElement => {
  const lockLabel = usePeerLockLabel(lockHolderId);

  return <DisabledActionsButton ariaLabel={ariaLabel} tooltipLabel={lockLabel} />;
};
