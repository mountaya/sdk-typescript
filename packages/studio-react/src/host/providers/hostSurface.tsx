import { createContext, type ReactNode, use } from "react";

import type { StudioHostDataConfig } from "../../rules/studioConfig.js";

/** The product a studio host renders, as its `data.surface` states it. */
type StudioHostSurface = NonNullable<StudioHostDataConfig["surface"]>;

/**
 * StudioHostSurfaceContext carries the product the nearest host renders down to every surface
 * beneath it that reads the session a client carries: the host's own session gate, and the map
 * client of its own a `MountayaStudio` or a `MountayaStudioViewer` is handed.
 *
 * Its default is the Embedded Studio, the strict rule, so a surface beneath no host refuses a
 * publishable key given no session token, and a token minted for another surface than
 * `studio-embedded`.
 */
const StudioHostSurfaceContext = createContext<StudioHostSurface>("studio-embedded");

/** StudioHostSurfaceProviderProps are the product a host states and the tree that reads it. */
interface StudioHostSurfaceProviderProps {
  /** The surfaces beneath the host. */
  readonly children: ReactNode;
  /** The product the host renders. */
  readonly surface: StudioHostSurface;
}

/**
 * StudioHostSurfaceProvider publishes the product a host renders to everything beneath it.
 *
 * `MountayaStudioHost` mounts one whatever it states, with its own answer, so a host nested in
 * another and stating nothing is an Embedded Studio rather than one that inherits the hosted embed
 * the enclosing host renders.
 */
export const StudioHostSurfaceProvider = ({
  children,
  surface,
}: StudioHostSurfaceProviderProps) => (
  <StudioHostSurfaceContext value={surface}>{children}</StudioHostSurfaceContext>
);

/**
 * useStudioHostSurface answers the product the nearest studio host renders.
 *
 * @returns `"embedding"` beneath a host rendering the hosted embed, `"studio-embedded"` beneath any
 *   other host and beneath none.
 */
export const useStudioHostSurface = (): StudioHostSurface => use(StudioHostSurfaceContext);
