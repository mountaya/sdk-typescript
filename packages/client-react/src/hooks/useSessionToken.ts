import {
  useCallback,
  useEffect,
  useInsertionEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import {
  type Session,
  SessionTokenEngine,
  type SessionTokenSnapshot,
  type SessionTokenSource,
} from "@mountaya/client";

/**
 * The React binding over {@link SessionTokenEngine}.
 *
 * The lifecycle itself (minting, the pre-expiry schedule, the hopped timer that survives a
 * suspended tab, the doubling backoff for a token that arrives already spent) is in
 * `@mountaya/client`, because none of it is framework work and a second binding would otherwise
 * have to rediscover all of it by reading this file. What is left here is what React actually
 * decides: when to read the snapshot, and when to tell the engine a prop changed.
 */

/** UseSessionTokenOptions is what {@link useSessionToken} takes. */
export interface UseSessionTokenOptions {
  /**
   * Set false to stop minting, while signed out for example.
   *
   * Disabling clears the token, its expiry and the last error, so a signed-out consumer cannot
   * keep reading the signed-in user's credential out of this hook. `refresh` is a no-op while
   * disabled.
   *
   * @default true
   */
  readonly enabled?: boolean | undefined;
  /**
   * Mints a token by calling your server, which holds the secret key.
   *
   * Your endpoint should call `POST /v1/sessions` with `{ publishable_key }` and return the
   * `{ token, expires_at, user_id }` it receives. Reject where the endpoint fails, as a mint that checks
   * `response.ok` does: the hook reports the rejection as `error` and mints again on its
   * schedule.
   *
   * A client that acts as a member, as every `studio-embedded` operation does, needs a token
   * minted for that member: the endpoint adds `user_id`, the user your own sign-in vouches for,
   * and returns the `user_id` the session answers beside the token. It reads that user from its
   * own session and never from the request. The token is then the whole statement of who acts:
   * a call that acts as a member under a token minted without `user_id` is refused before it is
   * sent. A change of person is a new session: mount the hook under a `key` naming the user, so the
   * token minted for the last person is never sent on the next one's behalf.
   *
   * A client an Embedded Studio runs on, the editor and its read-only viewer alike, needs a token
   * minted for the studio's own surface: the endpoint adds `surface: "studio-embedded"`, which
   * every `studio-embedded` operation requires and which keeps what the studio asks of the Data
   * API and the Tile API out of the organization's limits, allowances and invoice.
   *
   * Each mint is handed `call`, the controller it runs under: hand its `signal` to the request,
   * and abort it to cancel the mint, which ends that run of minting whatever reason you give, but
   * for one named `TimeoutError`, a timeout you set, which is a failed mint.
   */
  readonly mint: (call: AbortController) => Promise<Session>;
}

/**
 * What the engine answers once disabled: no token, no expiry, no error and nothing on its way.
 */
const disabledSnapshot: SessionTokenSnapshot = {
  error: undefined,
  expiresAt: undefined,
  isLoading: false,
  token: undefined,
  userId: undefined,
};

/** What the engine answers once enabled, until its first mint lands: a token on its way. */
const enablingSnapshot: SessionTokenSnapshot = { ...disabledSnapshot, isLoading: true };

/** UseSessionTokenResult is what {@link useSessionToken} answers. */
export interface UseSessionTokenResult {
  /**
   * The last mint failure: whatever your `mint` rejected with, which is why it is `unknown`.
   * Minting is retried on schedule regardless.
   */
  readonly error: unknown;
  /**
   * When the current token expires, which can be an instant already PAST when the server hands
   * one back that way: the hook answers that by backing off between mints rather than re-minting
   * on a fixed floor.
   */
  readonly expiresAt: Date | undefined;
  /**
   * Reads the current token at the moment it is called, for a caller that wants the string
   * itself: a header of your own, a request outside the client.
   *
   * It answers what {@link UseSessionTokenResult.session} holds when it is called: `undefined`
   * before the first mint and once the render that carries `enabled: false` commits. Handed to
   * the client as `sessionToken` it works, but a request made before the first mint goes out
   * under the key alone rather than waiting for it: hand the client `session` instead.
   */
  readonly getToken: () => string | undefined;
  /**
   * Whether a token is on its way: true from the first render while enabled, until the first
   * mint lands, and again while a later mint is out with no token held.
   */
  readonly isLoading: boolean;
  /**
   * Mint now, replacing any pending refresh, or join the mint already out, so repeated calls
   * during one mint cost one call to your endpoint.
   *
   * The current token stays readable until the new one arrives, so a consumer that holds a
   * client built from it keeps working across the call rather than losing its credential for the
   * duration of a round trip. A no-op while disabled.
   */
  readonly refresh: () => void;
  /**
   * The session, for the client's credential:
   * `new Mountaya({ credential: { publishableKey, sessionToken: session } })`.
   *
   * One object for the component's life, so the client built over it is built once and every
   * memo, query key and effect keyed on that client holds still across refreshes. A request made
   * while a token is on its way waits for it, bounded by the call's signal and timeout, so the
   * first reads of a page carry the session rather than going out under the key alone, and the
   * client's credential scope marks the session from the first render.
   *
   * It answers for the render React last committed: a token on its way from the first render
   * while enabled, and no token once the render that carries `enabled: false` commits, so a
   * request made in the commit that signs out, a child's effect included, carries none. The
   * hook holds the engine behind it subscribed for its own life, which is what keeps the token
   * fresh.
   */
  readonly session: SessionTokenSource;
  /** The current token, or undefined before the first mint completes. */
  readonly token: string | undefined;
}

/**
 * useSessionToken keeps a session token fresh, and hands the client a session that waits for
 * the first one.
 *
 * **Nothing is disposed on unmount, by design.** Unsubscribing IS the teardown: the engine
 * retires its in-flight mint and drops its timer when the last listener leaves, which is the
 * only teardown that survives StrictMode tearing an effect down and setting it up again with
 * the same object.
 *
 * The render that carries a changed `enabled` answers for it, because the engine hears of
 * it in an effect, a commit later: a disable reads as signed out and an enable as loading, never
 * as the state the other value left behind. A sign-out therefore hands no render the signed-in
 * user's token through `token`. `session` and `getToken` answer for the last commit instead:
 * read in the body of the render that signs out they still hold the signed-in user's token, and
 * they hold none once that render commits, before any layout or passive effect of the commit
 * runs.
 *
 * A server render reads the engine's snapshot as the server snapshot. Nothing subscribes there,
 * so it is the snapshot before a first mint, a token on its way, and nothing is minted.
 *
 * While mounted in a browser it re-reads the clock when the page becomes visible, comes back
 * online or is restored from the back-forward cache, so a token that expired while the machine
 * slept is replaced at once rather than at the next scheduled check.
 *
 * @param options The mint, and whether to mint at all.
 * @returns The session for the client, and the token's state for a surface that shows it.
 *
 * @example
 * ```tsx
 * import { type ReactNode, useState } from "react";
 * import { Mountaya } from "@mountaya/client/browser";
 * import { MountayaProvider, useSessionToken } from "@mountaya/client-react";
 *
 * declare const publishableKey: string;
 *
 * const mintSession = async () => {
 *   const response = await fetch("/api/mountaya-session");
 *   // A failure read as JSON holds no token, so anything but a success rejects.
 *   if (!response.ok) {
 *     throw new Error(`The session endpoint answered ${response.status}.`);
 *   }
 *
 *   return response.json();
 * };
 *
 * export const Session = ({ children }: { children: ReactNode }) => {
 *   const { session } = useSessionToken({ mint: mintSession });
 *   // One client for the component's life: a request waits for the first token.
 *   const [mountaya] = useState(
 *     () => new Mountaya({ credential: { publishableKey, sessionToken: session } }),
 *   );
 *
 *   return <MountayaProvider client={mountaya}>{children}</MountayaProvider>;
 * };
 * ```
 */
export const useSessionToken = ({
  mint,
  enabled = true,
}: UseSessionTokenOptions): UseSessionTokenResult => {
  const [engine] = useState(() => new SessionTokenEngine({ enabled, mint }));
  // The `enabled` the engine was last told, written by the effect that tells it.
  const configured = useRef(enabled);
  // The `enabled` of the render React last committed, for `session` and `getToken`, which are
  // read outside a render.
  const rendered = useRef(enabled);
  // The engine as the render React last committed sees it. Until the effect below tells the
  // engine of a changed `enabled`, it answers the state that change leads to: no token in the
  // commit that signs out, and a token on its way in the commit that signs in, so a request made
  // there waits for the mint the effect starts rather than going out under the key alone.
  const [session] = useState(
    (): SessionTokenSource => ({
      getSnapshot: () => {
        if (rendered.current === configured.current) {
          return engine.getSnapshot();
        }

        return rendered.current ? enablingSnapshot : disabledSnapshot;
      },
      subscribe: (listener) => engine.subscribe(listener),
    }),
  );

  // Both move when a render COMMITS, and never in the render. React runs a render it may not
  // commit (a transition that suspends, one that a newer update interrupts), and a write made
  // there would leave `session` answering for an `enabled`, and the engine holding a mint, that
  // the tree on screen never carried. An insertion effect runs in the commit before any layout
  // or passive effect, a child's included, and the engine hears of `enabled` only in this hook's
  // passive effect, after its children's: so a child's request in the commit that signs out
  // reads what that commit renders.
  //
  // The mint callback is usually an inline arrow, so it is a new function every render. It is
  // handed over on every commit and held in no dependency list, since a fresh closure there would
  // retire the pending refresh and mint again: a loop that reads like a server problem.
  useInsertionEffect(() => {
    rendered.current = enabled;
    engine.setMint(mint);
  });

  // Both arguments are stable for the engine's life. `useSyncExternalStore` subscribes to the
  // function it is HANDED, so a fresh closure per render would unsubscribe and re-subscribe on
  // every one, and the subscription is the engine's lifecycle. The same reader is the server
  // snapshot: the engine's own, stable between changes.
  const read = useCallback(() => engine.getSnapshot(), [engine]);
  const snapshot = useSyncExternalStore(
    useCallback((listener: () => void) => engine.subscribe(listener), [engine]),
    read,
    read,
  );

  useEffect(() => {
    engine.setEnabled(enabled);
    configured.current = enabled;
  }, [engine, enabled]);

  // Until the effect above tells the engine, its snapshot answers the other value of
  // `enabled`, so the render that carries the change reads the state that change leads to.
  let current = snapshot;
  if (configured.current !== enabled) {
    current = enabled ? enablingSnapshot : disabledSnapshot;
  }

  // A suspended machine runs no timer, so the page coming back is when the engine re-reads the
  // clock: visible again, online again, or restored from the back-forward cache. Without it a
  // token that expired during the sleep is sent until the next hop, minutes later. React Native
  // has no document to come back to, which the guard reads.
  useEffect(() => {
    if (typeof document === "undefined") {
      return;
    }

    const wake = (): void => {
      engine.checkNow();
    };
    const visible = (): void => {
      if (document.visibilityState === "visible") {
        engine.checkNow();
      }
    };

    document.addEventListener("visibilitychange", visible);
    window.addEventListener("online", wake);
    window.addEventListener("pageshow", wake);

    return () => {
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("online", wake);
      window.removeEventListener("pageshow", wake);
    };
  }, [engine]);

  return {
    error: current.error,
    expiresAt: current.expiresAt,
    // Read at the call, through the session: a disabled commit answers no token, as `current`
    // does above, and an enabled one answers the engine's token as it stands, a refresh that
    // landed after the last render included.
    getToken: useCallback(() => session.getSnapshot().token, [session]),
    isLoading: current.isLoading,
    refresh: useCallback(() => {
      engine.refresh();
    }, [engine]),
    session,
    token: current.token,
  };
};
