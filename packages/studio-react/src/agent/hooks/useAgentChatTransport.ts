import { useMemo } from "react";

import { useMountaya, useMountayaOrNull } from "@mountaya/client-react";
import { type AgentTransport, createAgentTransport } from "@mountaya/client/events";

import { missingSeam } from "../../internal/rules/missingSeam.js";

/**
 * useAgentChatTransport builds the live SSE transport an AI conversation streams over, on the
 * credential the nearest client provider carries, so the run authenticates exactly as every
 * other API call beneath that provider does.
 *
 * The transport takes the CLIENT rather than a base URL and an `applyAuth` closure. That is one
 * seam instead of three, and it is what makes the credential ladder the transport's own: a share
 * token, a session token beside a publishable key, a cookie credential asking for the cookie,
 * all decided in one place, by the same client that decides them for every other read. It is
 * memoized for the surface's lifetime, since it carries no per-conversation state and one
 * instance serves every session a surface opens over it.
 *
 * Reading the client rather than the studio's own data seam is deliberate, and the reason is the
 * difference between a handler and a conversation. `StudioToolContext.api` is OPTIONAL (a
 * handler without one returns a structured failure), where a conversation has no such state: a
 * run is opened by POSTing to the gateway, so a provider with no client has nothing to open at
 * all. `useMountaya` says exactly that, and says it at the mount rather than at the first
 * message: it throws outside a `<MountayaProvider>`, naming the provider to add.
 *
 * @returns The transport, the same instance for as long as the provider's client is.
 * @throws {MountayaConfigurationError} Outside a `<MountayaProvider>`.
 */
export const useAgentChatTransport = (): AgentTransport => {
  const client = useMountaya();

  return useMemo(() => createAgentTransport(client.transport), [client]);
};

/**
 * useAgentChatTransportWhile is {@link useAgentChatTransport} for a surface that runs a
 * conversation only while `enabled` holds, such as the co-pilot a host may leave out.
 *
 * While `enabled` is false it answers null, builds nothing and asks for no provider. While it
 * holds, it answers the transport `useAgentChatTransport` answers, memoized over the client.
 *
 * @param enabled - Whether the surface runs a conversation.
 * @returns The transport, or null while `enabled` is false.
 * @throws {MountayaElementsError} While `enabled` holds with no client above it: the error names
 *   `MountayaStudioHost` and its `client`.
 */
export const useAgentChatTransportWhile = (enabled: boolean): AgentTransport | null => {
  const client = useMountayaOrNull();

  return useMemo(() => {
    if (!enabled) {
      return null;
    }
    if (client === null) {
      throw missingSeam("The co-pilot", { component: "MountayaStudioHost", prop: "client" });
    }

    return createAgentTransport(client.transport);
  }, [client, enabled]);
};
