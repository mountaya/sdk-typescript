import { Button } from "@mantine/core";
import type { ReactNode } from "react";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";
import { EmptyState } from "./EmptyState.js";
import { ErrorBoundary } from "./ErrorBoundary.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["panelError"] as const;

/** StudioSectionBoundaryProps carry the one surface the boundary isolates. */
export interface StudioSectionBoundaryProps {
  /** The surface a render error is contained to. */
  readonly children: ReactNode;
}

/**
 * StudioSectionBoundary isolates one studio surface (a floating panel, the agent
 * chat, the docked elevation profile) behind an error boundary, so a render error
 * in that surface degrades to a compact retry card in its place rather than
 * unmounting the whole studio: the map, the controls, and the sibling panels stay
 * live. The fallback's retry clears the boundary so a transient failure recovers
 * without a route reload.
 *
 * A caught error is held until the retry is pressed, whatever the boundary wraps by then. A
 * mount whose content changes (one panel for another, one itinerary for the next) gives the
 * boundary a `key` that names what it shows, so the error leaves with the surface that threw.
 */
export const StudioSectionBoundary = ({ children }: StudioSectionBoundaryProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <ErrorBoundary
      fallback={(reset) => (
        <EmptyState
          action={
            <Button
              leftSection={<Glyph name="action-retry" size={iconSizes.sm} />}
              onClick={reset}
              variant="default"
            >
              {words.panelError.retry}
            </Button>
          }
          icon={<Glyph name="warning" size={iconSizes.lg} />}
          size="compact"
          title={words.panelError.title}
        />
      )}
    >
      {children}
    </ErrorBoundary>
  );
};
