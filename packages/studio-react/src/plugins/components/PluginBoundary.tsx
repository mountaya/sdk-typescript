import type { ErrorInfo, ReactNode } from "react";
import { useCallback } from "react";

import type { StudioReactPluginSubject } from "../../headless/providers/plugins.js";
import { useStudioPluginsBinding } from "../../headless/providers/plugins.js";
import { ErrorBoundary } from "../../primitives/components/ErrorBoundary.js";

/**
 * PluginBoundary contains a render error to ONE contribution, drawing nothing in its place.
 *
 * **Deliberately not `StudioSectionBoundary`.** That one's `EmptyState` retry card is right for
 * a floating panel and wrong everywhere this is mounted: a card inside a `Menu.Dropdown` is a
 * dropdown row the height of a panel, a card in the control rail is a chip the size of the map,
 * and a card on a pointer-transparent plot layer is an opaque box over the elevation curve. In
 * every one of those the report is a worse failure than the thing it reports, so the fallback
 * here is NULL and the report goes to the host's `onError` instead.
 *
 * **It is per CONTRIBUTION, not per slot.** One broken plugin must not take its neighbours off
 * the menu: that is the difference between a studio with one missing item and a studio with an
 * empty dropdown, and only the second one reads as the package's fault.
 *
 * **It resets when the declaration does, and at no other time.** `ErrorBoundary` holds its caught
 * error until it unmounts, so a key is the only thing that can clear one, and a key on the
 * qualified id alone would survive an uninstall and a reinstall, leaving a contribution that
 * threw once permanently blank for the life of the boundary. On `map.controls` and `profile.plot`,
 * which are mounted for as long as the studio is, that is forever. `sequence` is re-assigned every
 * time the registry adopts a declaration, so keying on the pair remounts exactly when a host
 * swaps in a fixed plugin and never merely because a menu re-rendered.
 */
export const PluginBoundary = ({
  children,
  contribution,
}: {
  readonly children: ReactNode;
  readonly contribution: StudioReactPluginSubject;
}) => {
  const binding = useStudioPluginsBinding();
  const onError = binding?.onError;

  const report = useCallback(
    (error: Error, info: ErrorInfo) => {
      // The component stack rides ALONGSIDE the error rather than folded into it. Wrapping would
      // hand the host a value that is not the one their plugin threw (breaking whatever they
      // narrow on, and burying the message one `cause` deeper) to carry a string that has a
      // member of its own to sit in.
      onError?.({ contribution, error, info, kind: "view" });
    },
    [contribution, onError],
  );

  // `() => null` rather than a component: the boundary's fallback is a render prop taking the
  // reset, and there is nothing here to offer a retry on.
  return (
    <ErrorBoundary
      fallback={() => null}
      key={`${contribution.qualifiedId}#${contribution.sequence}`}
      onError={report}
    >
      {children}
    </ErrorBoundary>
  );
};
