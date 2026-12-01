// @vitest-environment happy-dom

import { cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { Mountaya, MountayaConfigurationError } from "@mountaya/client";
import { MountayaProvider } from "@mountaya/client-react";
import { MountayaElementsError } from "@mountaya/elements/errors";

/**
 * The agent's transport as a chat surface reads it: built from the provider's client, once per
 * client.
 */

// The builder is the client family's. Each call is recorded and answers a transport of its own,
// so a case tells one build from two.
const built = vi.hoisted(() => ({ from: [] as unknown[] }));

vi.mock("@mountaya/client/events", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/client/events")>()),
  createAgentTransport: (transport: unknown) => {
    built.from.push(transport);

    return { builtFrom: transport, serial: built.from.length };
  },
}));

const { useAgentChatTransport, useAgentChatTransportWhile } =
  await import("./useAgentChatTransport.js");

afterEach(() => {
  cleanup();
  built.from.length = 0;
});

const clientFor = (rest: string): Mountaya =>
  new Mountaya({ baseUrls: { rest }, credential: { cookie: true } });

const under =
  (client: Mountaya) =>
  ({ children }: { children: ReactNode }) => (
    <MountayaProvider client={client}>{children}</MountayaProvider>
  );

test("builds the transport from the provider's client's own transport", () => {
  const client = clientFor("https://api.test");

  const hook = renderHook(() => useAgentChatTransport(), { wrapper: under(client) });

  expect(built.from).toEqual([client.transport]);
  expect(hook.result.current).toEqual({ builtFrom: client.transport, serial: 1 });
});

test("answers the same transport across renders under one client", () => {
  const hook = renderHook(() => useAgentChatTransport(), {
    wrapper: under(clientFor("https://api.test")),
  });
  const first = hook.result.current;

  hook.rerender();
  hook.rerender();

  expect(hook.result.current).toBe(first);
  expect(built.from).toHaveLength(1);
});

test("builds another transport for another client", () => {
  const first = clientFor("https://one.test");
  const second = clientFor("https://two.test");
  const held: { client: Mountaya } = { client: first };
  const hook = renderHook(() => useAgentChatTransport(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <MountayaProvider client={held.client}>{children}</MountayaProvider>
    ),
  });
  const before = hook.result.current;

  held.client = second;
  hook.rerender();

  expect(built.from).toEqual([first.transport, second.transport]);
  expect(hook.result.current).not.toBe(before);
});

test("throws the client family's configuration error outside a MountayaProvider", () => {
  expect(() => renderHook(() => useAgentChatTransport())).toThrow(MountayaConfigurationError);
  expect(() => renderHook(() => useAgentChatTransport())).toThrow(/outside a <MountayaProvider>/);
  expect(built.from).toEqual([]);
});

test("a surface that runs no conversation builds no transport and needs no provider", () => {
  const bare = renderHook(() => useAgentChatTransportWhile(false));
  const wrapped = renderHook(() => useAgentChatTransportWhile(false), {
    wrapper: under(clientFor("https://api.test")),
  });

  expect(bare.result.current).toBeNull();
  expect(wrapped.result.current).toBeNull();
  expect(built.from).toEqual([]);
});

test("a surface that starts running a conversation builds the transport once", () => {
  const client = clientFor("https://api.test");
  const held = { enabled: false };
  const hook = renderHook(() => useAgentChatTransportWhile(held.enabled), {
    wrapper: under(client),
  });

  held.enabled = true;
  hook.rerender();
  const first = hook.result.current;
  hook.rerender();

  expect(first).toEqual({ builtFrom: client.transport, serial: 1 });
  expect(hook.result.current).toBe(first);
  expect(built.from).toEqual([client.transport]);
});

test("a surface that runs a conversation with no client throws the elements error naming the host's client", () => {
  expect(() => renderHook(() => useAgentChatTransportWhile(true))).toThrow(MountayaElementsError);
  expect(() => renderHook(() => useAgentChatTransportWhile(true))).toThrow(
    "The co-pilot needs <MountayaStudioHost> above it, carrying `client`.",
  );
  expect(built.from).toEqual([]);
});
