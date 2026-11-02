/**
 * Whether the studio beneath this host is an Embedded Studio: one an integrator mounts on their
 * own page, whose client carries a publishable key (beside the session token minted for
 * `studio-embedded`).
 *
 * A host Mountaya runs itself is told apart by the same shape. Mountaya's web application rides
 * the browser's own session and carries no key, and its share page carries a share token. The
 * hosted embed carries a visitor's key, and is read-only, so nothing this answer gates is offered
 * there either way.
 */

import { useMountaya } from "@mountaya/client-react";

/**
 * useEmbeddedStudio reads whether the host's client carries a publishable key, which is what makes
 * the studio an Embedded Studio.
 *
 * Read off the map's projection of the credential, the one public answer that names the key
 * without reading the session it carries.
 *
 * @returns True beneath a client that carries a publishable key.
 */
export const useEmbeddedStudio = (): boolean =>
  useMountaya().transport.mapCredential.publishableKey !== undefined;
