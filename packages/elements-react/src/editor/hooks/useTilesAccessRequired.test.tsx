// @vitest-environment happy-dom

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import type { MapClient } from "@mountaya/elements/editor";
import { createMapClientStub } from "@mountaya/elements/testing";

import { useTilesAccessRequired } from "./useTilesAccessRequired.js";

// globals:false in the web vitest config: register cleanup explicitly.
afterEach(cleanup);

/**
 * makeMap builds a MapClient stub that keeps the standing answer a real client keeps: `fire`
 * reports a refused tile and `restore` the end of the refusals, each to whoever is subscribed,
 * and `isTilesAccessRequired` answers what stands whether or not anybody is. Every other
 * command stays the shared stub's no-op.
 */
const makeMap = (): { client: MapClient; fire: () => void; restore: () => void } => {
  let standing = false;
  let required: (() => void) | null = null;
  let restored: (() => void) | null = null;

  const client = createMapClientStub({
    isTilesAccessRequired: () => standing,
    onTilesAccessRequired: (cb) => {
      required = cb;

      return () => {
        required = null;
      };
    },
    onTilesAccessRestored: (cb) => {
      restored = cb;

      return () => {
        restored = null;
      };
    },
  });

  return {
    client,
    fire: () => {
      standing = true;
      required?.();
    },
    restore: () => {
      standing = false;
      restored?.();
    },
  };
};

test("returns false while no client is mounted", () => {
  // The embed has no map until one exists, so the overlay must stay dormant
  // rather than flagging tiles-required against a missing client.
  const { result } = renderHook(() => useTilesAccessRequired(null));

  expect(result.current).toBe(false);
});

test("stays false until the tiles-required signal fires", () => {
  // A mounted client that has met no refusal reads as no overlay: a flag raised early would
  // cover the map before any tile error occurred.
  const { client } = makeMap();

  const { result } = renderHook(() => useTilesAccessRequired(client));

  expect(result.current).toBe(false);
});

test("flips to true when the client fires the tiles-required signal", () => {
  // The map fires the signal only for a refusal of access (a 401, a 402 or a 403), so a
  // single fire raises the flag the embed reads to cover the surface with its overlay.
  const { client, fire } = makeMap();
  const { result } = renderHook(() => useTilesAccessRequired(client));

  act(() => fire());

  expect(result.current).toBe(true);
});

test("stays raised while refusals arrive with no later success", () => {
  // A standing refusal: every tile is refused and none loads, so the client never reports the
  // refusals over and the overlay persists between refused tile fetches.
  const { client, fire } = makeMap();
  const { result } = renderHook(() => useTilesAccessRequired(client));

  act(() => fire());
  act(() => fire());

  expect(result.current).toBe(true);
});

test("lowers the flag when a tile loads after one refused tile", () => {
  // One tile sent with a session token that had just expired, then a tile of the same source
  // sent with the fresh one: the client reports the refusals over and the overlay comes down.
  const { client, fire, restore } = makeMap();
  const { result } = renderHook(() => useTilesAccessRequired(client));

  act(() => fire());

  expect(result.current).toBe(true);

  act(() => restore());

  expect(result.current).toBe(false);
});

test("raises the flag again for a refusal that follows a restore", () => {
  const { client, fire, restore } = makeMap();
  const { result } = renderHook(() => useTilesAccessRequired(client));

  act(() => fire());
  act(() => restore());
  act(() => fire());

  expect(result.current).toBe(true);
});

test("starts a new client with the flag down", () => {
  // The flag describes one client's refusals, so a client swapped in directly, with no render
  // in between that holds none, does not inherit the flag the previous one raised.
  const first = makeMap();
  const second = makeMap();
  const { rerender, result } = renderHook(
    ({ map }: { map: MapClient | null }) => useTilesAccessRequired(map),
    { initialProps: { map: first.client as MapClient | null } },
  );

  act(() => first.fire());

  expect(result.current).toBe(true);

  rerender({ map: second.client });

  expect(result.current).toBe(false);
});

test("reads a refusal that landed before it subscribed", () => {
  // A host is handed the client after the map's first requests went out, so a refusal among
  // them is reported to nobody. The client keeps the answer and the hook reads it at mount.
  const { client, fire } = makeMap();
  fire();

  const { result } = renderHook(() => useTilesAccessRequired(client));

  expect(result.current).toBe(true);
});

test("reads what stands for a client it subscribes to again", () => {
  // The answer is the client's and not the subscription's: a refusal that still stands reads
  // true when the client is passed again, and one that ended unheard reads false.
  const { client, fire, restore } = makeMap();
  const { rerender, result } = renderHook(
    ({ map }: { map: MapClient | null }) => useTilesAccessRequired(map),
    { initialProps: { map: client as MapClient | null } },
  );

  act(() => fire());
  rerender({ map: null });

  expect(result.current).toBe(false);

  rerender({ map: client });

  expect(result.current).toBe(true);

  rerender({ map: null });
  restore();
  rerender({ map: client });

  expect(result.current).toBe(false);
});

test("lowers the flag for a refusal that ended before it subscribed", () => {
  const { client, fire, restore } = makeMap();
  fire();
  restore();

  const { result } = renderHook(() => useTilesAccessRequired(client));

  expect(result.current).toBe(false);
});

test("follows the two signals of a double whose standing answer never moves", () => {
  // The contract's own recipe: read the standing answer when subscribing, then follow the two
  // signals. A double that reports a refusal through the signal alone still raises the flag.
  let required: (() => void) | null = null;
  let restored: (() => void) | null = null;
  const client = createMapClientStub({
    onTilesAccessRequired: (cb) => {
      required = cb;

      return () => undefined;
    },
    onTilesAccessRestored: (cb) => {
      restored = cb;

      return () => undefined;
    },
  });
  const { result } = renderHook(() => useTilesAccessRequired(client));

  act(() => required?.());

  expect(result.current).toBe(true);

  act(() => restored?.());

  expect(result.current).toBe(false);
});

test("reads a refusal that lands between the render and the subscription", () => {
  let standing = false;
  const client = createMapClientStub({
    isTilesAccessRequired: () => standing,
    onTilesAccessRequired: () => {
      // The refusal lands as the hook subscribes, before any signal could be heard.
      standing = true;

      return () => undefined;
    },
  });

  const { result } = renderHook(() => useTilesAccessRequired(client));

  expect(result.current).toBe(true);
});

test("unsubscribes both signals from the prior client when it swaps", () => {
  // Both subscriptions are torn down when the client swaps, so a stale stream neither raises
  // nor lowers the flag after the client is gone.
  const offRequired = vi.fn();
  const offRestored = vi.fn();
  const client = createMapClientStub({
    onTilesAccessRequired: () => offRequired,
    onTilesAccessRestored: () => offRestored,
  });

  const { rerender } = renderHook(
    ({ map }: { map: MapClient | null }) => useTilesAccessRequired(map),
    { initialProps: { map: client as MapClient | null } },
  );

  rerender({ map: null });

  expect(offRequired).toHaveBeenCalledTimes(1);
  expect(offRestored).toHaveBeenCalledTimes(1);
});
