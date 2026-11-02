import { createContext, type ReactNode, use } from "react";

import { inertStudioNotify, type StudioNotify } from "@mountaya/studio/seams";

/**
 * The React delivery of the studio's notification seam.
 *
 * {@link StudioNotify} and its silent default are `@mountaya/studio`'s, beside the rest of the
 * host checklist: a port that reads the seams entry has to find this one or ship a studio where
 * a rotated share link, a refused membership and a blocked navigation all happen silently. What
 * is here is only the context: a toast is raised by a row inside a panel the host never named,
 * so the answer cannot arrive as a prop and has to be read through the tree.
 */

const StudioNotifyContext = createContext<StudioNotify>(inertStudioNotify);

/** The props of {@link StudioNotifyProvider}. */
export interface StudioNotifyProviderProps {
  /** The surfaces that raise a notification. */
  readonly children: ReactNode;
  /** The host's notification surface, handed on as it is given. */
  readonly notify: StudioNotify;
}

/**
 * StudioNotifyProvider supplies the host's notification surface to everything beneath it.
 *
 * `notify` is handed on as it is given, and held by nothing here: a surface that reads it
 * renders again whenever the object is a new one, so a host declares it once.
 */
export const StudioNotifyProvider = ({ children, notify }: StudioNotifyProviderProps) => (
  <StudioNotifyContext value={notify}>{children}</StudioNotifyContext>
);

/** useStudioNotify reads the host's notification surface. */
export const useStudioNotify = (): StudioNotify => use(StudioNotifyContext);
