/**
 * The session a studio runs on, read off the client's credential and the token it carries.
 *
 * Every studio host rendering the Embedded Studio, the editor and its read-only viewer alike, runs
 * on a session token minted for `studio-embedded`: it is the only token a `studio-embedded`
 * operation accepts, and what the studio draws and asks under it, its map's tiles and its Data API
 * requests among them, is recorded apart and never counted toward the organization's limits,
 * allowances or invoice. A token minted for another surface is refused here, before the studio
 * sends anything, since the API would answer every `studio-embedded` operation under it with a
 * 401 that names no rule. So is a publishable key given no session token: what it asks would be
 * counted as the organization's own clients' requests are, and the studio has no map of its own
 * to draw under a key alone.
 *
 * A host Mountaya runs itself is not asked, by the credential or the declaration it runs on. A
 * share token, which Mountaya's share page carries, reaches what its link shares and is recorded
 * under the link. The browser's own session, which Mountaya's web application carries with no key,
 * is recorded as that application's. A host rendering Map Publishing's hosted embed
 * (`data.surface` set to `"embedding"`) is read-only and recorded by the origin it is served from,
 * so it runs on whichever session its client carries, or on none.
 *
 * The key alone is judged by the credential's shape, as the client's `reachesSessionOperations`
 * answers it: a key given a session token in any form passes, a function or a source whose token
 * has not landed included, and the request itself waits for the token or is refused for want of
 * one.
 */

import { useCallback, useSyncExternalStore } from "react";

import { type Mountaya, MountayaConfigurationError } from "@mountaya/client";
import { isStudioSessionToken, sessionTokenSurface } from "@mountaya/studio";

import { useStudioHostSurface } from "../providers/hostSurface.js";

/**
 * refuseKeyAlone refuses a publishable key its client was given no session token beside: a studio
 * host rendering the Embedded Studio sends nothing under a key alone.
 *
 * @throws {MountayaConfigurationError} Naming the holder and the session to mint.
 */
const refuseKeyAlone = (transport: Mountaya["transport"], holder: string): void => {
  if (transport.mapCredential.publishableKey === undefined || transport.reachesSessionOperations) {
    return;
  }

  throw new MountayaConfigurationError(
    `${holder} runs on a session token minted for \`studio-embedded\`, and its client carries a ` +
      "publishable key given no session token. Mint the studio's token with postSession's " +
      'surface set to "studio-embedded", beside publishable_key, and give the client ' +
      "{ publishableKey, sessionToken } (useSessionToken keeps one fresh): a read-only viewer's " +
      "token is minted without user_id, and an editor's names the member it acts as.",
  );
};

/**
 * refuseForeignSession refuses a session token a studio cannot run on: one whose payload names
 * another surface than `studio-embedded`, names none, or cannot be read.
 *
 * @throws {MountayaConfigurationError} Naming the surface the token was minted for and the fix.
 */
const refuseForeignSession = (token: string | undefined, holder: string): void => {
  if (token === undefined || isStudioSessionToken(token)) {
    return;
  }

  const surface = sessionTokenSurface(token);
  const minted =
    surface === undefined
      ? "a session token whose surface cannot be read off it"
      : `a session token minted for \`${surface}\``;

  throw new MountayaConfigurationError(
    `${holder} runs on a session token minted for \`studio-embedded\`, and its client carries ` +
      `${minted}. Mint the studio's token with postSession's surface set to "studio-embedded", ` +
      "beside publishable_key, and hand the client the token as postSession answered it.",
  );
};

/**
 * useStudioSessionHeld answers whether a studio holds back what it would ask through `client`,
 * because the session the client carries has its first token on its way, and, beneath a host
 * rendering the Embedded Studio, refuses a publishable key given no session token and a token
 * minted for another surface than `studio-embedded`.
 *
 * The token is read at every render, and the client's session is followed, so the answer moves
 * with it: the first token landing, a sign-out, a token minted for another person. A refresh for
 * the same person is read at the next render.
 *
 * @param client - The client the studio asks through.
 * @param holder - What holds the client, as a refusal names it.
 * @returns True while the session's first token is on its way.
 * @throws {MountayaConfigurationError} Beneath a host rendering the Embedded Studio, where the
 *   client carries a publishable key given no session token, or a session token minted for
 *   another surface than `studio-embedded` or whose surface cannot be read off it.
 */
export const useStudioSessionHeld = (client: Mountaya, holder: string): boolean => {
  const { transport } = client;
  const subscribe = useCallback(
    (onChange: () => void) => transport.subscribeCredentialScope(onChange),
    [transport],
  );
  const readPending = useCallback(() => transport.credentialScopePending, [transport]);
  const held = useSyncExternalStore(subscribe, readPending, readPending);
  const surface = useStudioHostSurface();

  if (surface === "studio-embedded") {
    refuseKeyAlone(transport, holder);
    refuseForeignSession(transport.mapCredential.sessionToken, holder);
  }

  return held;
};
