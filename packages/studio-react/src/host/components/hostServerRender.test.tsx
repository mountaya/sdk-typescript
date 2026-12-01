// @vitest-environment node

import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToString } from "react-dom/server";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";

import type { StudioReactPlugin } from "../../headless/providers/plugins.js";

/**
 * The host rendered the way a server renders it: `renderToString` in a runtime with no document,
 * where no effect runs and nothing commits.
 *
 * Node rather than a document environment because it is the runtime a server renders in, and
 * there a task that throws from a microtask is an uncaught exception, which ends the process by
 * default. So what a render of the host queues is held here, where a suite that renders into a
 * document could not tell a render from a commit.
 *
 * The data family is stubbed at its package, as the host's own suite stubs it: the host reads a
 * client and a catalogue through it, and neither is this suite's subject.
 */

// It carries a session beside its key, which a writing host asks its client at mount.
const serverClient = vi.hoisted(() => ({
  current: {
    id: "the-server's-client",
    transport: {
      actsAsMember: undefined,
      credentialScopePending: false,
      mapCredential: {},
      reachesSessionOperations: true,
      subscribeCredentialScope: () => () => {},
    },
  } as object,
}));
const serverCache = vi.hoisted(() => ({
  current: { get: () => undefined, invalidate: () => {}, set: () => {} },
}));

vi.mock("@mountaya/client-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/client-react")>()),
  useActivities: () => ({ data: undefined }),
  useItinerary: () => ({ data: undefined }),
  useMountaya: () => serverClient.current,
  useMountayaOrNull: () => serverClient.current,
}));
vi.mock("../../cache/hooks/useStudioCache.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../cache/hooks/useStudioCache.js")>()),
  useStudioCache: () => serverCache.current,
}));

const { MountayaStudioHost } = await import("./MountayaStudioHost.js");

afterEach(() => {
  vi.unstubAllGlobals();
});

test("a server render of a host whose list holds a member that is no object queues no throw", () => {
  // A caller with no type checker: `flag && plugin` leaves a `false` in the list it declares, a
  // conditional leaves a `null`, and a wire hands over a name where a declaration belongs.
  const declared: readonly unknown[] = [false, null, "acme.typo"];

  const queued: (() => void)[] = [];
  vi.stubGlobal("queueMicrotask", (task: () => void) => {
    queued.push(task);
  });

  const markup = renderToString(
    <QueryClientProvider client={new QueryClient()}>
      <MountayaElementsProvider>
        <MantineProvider>
          <MountayaStudioHost plugins={{ install: declared as readonly StudioReactPlugin[] }}>
            <output>rendered</output>
          </MountayaStudioHost>
        </MantineProvider>
      </MountayaElementsProvider>
    </QueryClientProvider>,
  );

  expect(markup).toContain("<output>rendered</output>");

  // A refusal is raised once the host has committed, and a server render commits nothing: a
  // task queued here would throw in a process that has no page to report it to.
  const thrown: unknown[] = [];
  for (const task of queued) {
    try {
      task();
    } catch (fault) {
      thrown.push(fault);
    }
  }
  expect(thrown).toEqual([]);
});
