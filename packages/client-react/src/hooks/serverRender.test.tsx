// @vitest-environment node

import { renderToString } from "react-dom/server";
import { expect, test, vi } from "vitest";

import type { Session } from "@mountaya/client";

import { useSessionToken } from "./useSessionToken.js";

/**
 * The hooks here, rendered the way a server renders them: `renderToString` in a runtime with no
 * document, where nothing subscribes and no effect runs.
 *
 * A module marked `"use client"` still renders on the server first, and React's server renderer
 * reads an external store through the server snapshot alone. A hook that hands it none throws
 * "Missing getServerSnapshot" there and nowhere else, so no case that renders into a document can
 * see it. Node rather than happy-dom because it is the runtime a server renders in: a module that
 * reached for `document` or `window` while importing or rendering fails here as it would there.
 */

test("useSessionToken renders on the server with no token and one on its way, and mints nothing there", () => {
  // An enabled engine that holds no token reports one on its way, whoever subscribes: the
  // browser's first render reads the same snapshot, so hydration agrees, and its subscribe mints.
  const mint = vi.fn(
    async (): Promise<Session> => ({
      expires_at: new Date(Date.now() + 300_000),
      token: "sess_1",
      user_id: null,
    }),
  );
  const Readout = () => {
    const { isLoading, token } = useSessionToken({ mint });

    return <output>{`${token ?? "none"}/${isLoading ? "loading" : "idle"}`}</output>;
  };

  expect(renderToString(<Readout />)).toContain("<output>none/loading</output>");
  expect(mint).not.toHaveBeenCalled();
});

test("getToken answers undefined in a server render, enabled or not, and asking mints nothing", () => {
  // `sessionToken: getToken` is the credential a client is built over, and a module marked
  // `"use client"` builds that client in its first render, on the server. A request made there
  // reads the credential through `getToken`, which has no token to hand over: nothing subscribes
  // in a server render, so nothing was minted, and asking starts no mint either.
  const mint = vi.fn(
    async (): Promise<Session> => ({
      expires_at: new Date(Date.now() + 300_000),
      token: "sess_1",
      user_id: null,
    }),
  );
  const Readout = ({ enabled }: { readonly enabled: boolean }) => {
    const { getToken } = useSessionToken({ enabled, mint });
    const answer = getToken();

    return <output>{answer === undefined ? "undefined" : `token:${answer}`}</output>;
  };

  expect(renderToString(<Readout enabled />)).toContain("<output>undefined</output>");
  expect(renderToString(<Readout enabled={false} />)).toContain("<output>undefined</output>");
  expect(mint).not.toHaveBeenCalled();
});
