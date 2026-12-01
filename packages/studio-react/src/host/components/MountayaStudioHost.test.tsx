import { readdirSync } from "node:fs";
import { join } from "node:path";

import { MantineProvider, useMantineTheme } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import ts from "@typescript/typescript6";
import { type ReactNode, useEffect } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import type { TileRequestTransform } from "@mountaya/elements/map-client";
import {
  createMemoryViewer,
  createUiStore,
  inertStudioUrlSeam,
  type StudioToolContext,
  type ToolDispatchEvent,
  type ToolResult,
} from "@mountaya/studio";
import { isStudioPluginError, StudioPluginEngine } from "@mountaya/studio/plugins";
import { createInertStudioSeams, type StudioSeams } from "@mountaya/studio/seams";

import { moduleAt } from "../../../test/moduleReader.js";
import { usePluginSlot } from "../../headless/hooks/usePluginSlot.js";
import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioObserve } from "../../headless/hooks/useStudioObserve.js";
import {
  type StudioPluginFailure,
  type StudioReactPlugin,
  useStudioPlugins,
} from "../../headless/providers/plugins.js";
import {
  StudioProvider,
  useCapability,
  useStudioContext,
  useStudioHeader,
} from "../../headless/providers/studio.js";
import { useImportRoutingGuide } from "../../import/providers/ImportRoutingGuideProvider.js";
import type { StudioHeaderOverride } from "../../panels/rules/studioHeader.js";
import { useStudioHostVideo } from "../providers/hostVideo.js";

/**
 * MountayaStudioHost is the one component a consumer mounts to get a working studio, so what
 * these tests hold is the promise rather than the plumbing: with nothing but children it
 * dispatches, gates, confirms and activates; every prop that exists is a way to REPLACE one of
 * those with your own; and each has a defined absence that is a behaviour rather than a gap.
 *
 * The data family is stubbed at its package, deliberately. This host is the only surface in this
 * package that names `@mountaya/client-react`, and the point of every assertion below is what
 * the host does with what it reads: a real client would put a transport between the two and
 * make a failed assertion ambiguous.
 */

// It carries a session beside its key, which a writing host asks its client at mount.
const readClient = vi.hoisted(() => ({
  current: {
    id: "the-provider's-client",
    transport: {
      actsAsMember: undefined,
      credentialScopePending: false,
      mapCredential: {},
      reachesSessionOperations: true,
      subscribeCredentialScope: () => () => {},
    },
  } as object,
}));
/**
 * The cache the host binds and the handlers read through. It answers ONE entry, which is what
 * the activation handler resolves an itinerary out of: a stub returning nothing would let the
 * activation assertion below pass while proving only that nothing happened.
 */
const cached = vi.hoisted(() => ({ current: null as unknown }));
const cacheBinding = vi.hoisted(() => ({
  current: {
    get: (key: { kind: string }) => (key.kind === "itinerary" ? cached.current : undefined),
    invalidate: () => {},
    set: () => {},
  },
}));
const activitiesQuery = vi.hoisted(() => ({ calls: [] as unknown[], data: undefined as unknown }));
const itineraryQuery = vi.hoisted(() => ({ current: { data: undefined as unknown } }));

vi.mock("@mountaya/client-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/client-react")>()),
  useActivities: (...args: unknown[]) => {
    activitiesQuery.calls.push(args[0]);

    return { data: activitiesQuery.data };
  },
  useItinerary: () => itineraryQuery.current,
  useMountaya: () => readClient.current,
  // The host PROBES for an inherited client through the nullable twin before it decides
  // whether to mount a provider, so a stub of one without the other is a tree with a
  // client for its reads and none for its host.
  useMountayaOrNull: () => readClient.current,
}));
/** Every agent transport the tree builds, counted, so a case can tell "no co-pilot" from one. */
const agentTransports = vi.hoisted(() => ({ built: 0 }));

vi.mock("@mountaya/client/events", async (importOriginal) => {
  const original = await importOriginal<typeof import("@mountaya/client/events")>();

  return {
    ...original,
    createAgentTransport: (...args: Parameters<typeof original.createAgentTransport>) => {
      agentTransports.built += 1;

      return original.createAgentTransport(...args);
    },
  };
});
/** The props the co-pilot's provider was last rendered with, so a case reads what reached it. */
const agentThreadsProps = vi.hoisted(() => ({ last: null as Record<string, unknown> | null }));

vi.mock("../../agent/providers/AgentThreadsProvider.js", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("../../agent/providers/AgentThreadsProvider.js")>();

  return {
    ...original,
    AgentThreadsProvider: (props: Parameters<typeof original.AgentThreadsProvider>[0]) => {
      agentThreadsProps.last = { ...props };

      return original.AgentThreadsProvider(props);
    },
  };
});

vi.mock("../../cache/hooks/useStudioCache.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../cache/hooks/useStudioCache.js")>()),
  useStudioCache: () => cacheBinding.current,
}));

const { MountayaStudioHost } = await import("./MountayaStudioHost.js");
type MountayaStudioHostProps = import("./MountayaStudioHost.js").MountayaStudioHostProps;
const { useStudioHostRegistry } = await import("../providers/hostRegistry.js");

import type { StudioHostRegistry } from "../providers/hostRegistry.js";

/** One client per test, so a cache written by one is never read by the next. */
let queryClient = new QueryClient();

afterEach(() => {
  queryClient = new QueryClient();
  agentTransports.built = 0;
  agentThreadsProps.last = null;
  activitiesQuery.calls = [];
  cached.current = null;
  activitiesQuery.data = undefined;
  itineraryQuery.current = { data: undefined };
  cleanup();
});

/**
 * mount renders the host under the two providers it requires and nothing else. A fresh
 * QueryClient per mount, because a cache shared across tests is a test reading another's write.
 *
 * Typed as the host's OWN props rather than `Record<string, unknown>`: an untyped bag would make
 * every call here invisible to the compiler, so a prop renamed or regrouped on the host would
 * type-check at every one of them and then reach nothing.
 */
const mount = (children: ReactNode, props: Omit<MountayaStudioHostProps, "children"> = {}) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MountayaElementsProvider>
        <MantineProvider env="test">
          <MountayaStudioHost {...props}>{children}</MountayaStudioHost>
        </MantineProvider>
      </MountayaElementsProvider>
    </QueryClientProvider>,
  );

/**
 * ActivateBelow is a surface that activates the itinerary IT was configured with, which is what
 * the viewer does on the embed and the share link.
 *
 * In an effect, because the ordering is the whole point: React runs a child's effects before its
 * parent's, so this lands first and the host's own arm gets the last word.
 */
const ActivateBelow = ({ itineraryId }: { itineraryId: string }) => {
  const { dispatch } = useStudioDispatch();

  useEffect(() => {
    void dispatch("studio.itinerary.activate", { itineraryId });
  }, [dispatch, itineraryId]);

  return null;
};

/** Probe publishes the studio seams a test needs to reach from outside the tree. */
const Probe = ({ onReady }: { onReady: (value: unknown) => void }) => {
  const studio = useStudioContext<StudioToolContext>();
  onReady(studio);

  return null;
};

test("a host with no co-pilot seam builds no agent transport, and one with a seam builds one", () => {
  mount(<span />);
  expect(agentTransports.built).toBe(0);
  cleanup();

  mount(<span />, {
    behavior: {
      copilot: () => ({
        availability: {
          canConfigure: false,
          configured: true,
          loading: false,
          notConfigured: false,
          writable: false,
        },
        modelLine: null,
        setupAction: null,
        withheldNotice: null,
      }),
    },
  });
  expect(agentTransports.built).toBe(1);
});

test("the host's recovery addendum reaches the co-pilot, and none is stated where it states none", () => {
  const recoveryAddendum = () => "Offer an organization.";

  mount(<span />, { behavior: { recoveryAddendum } });
  expect(agentThreadsProps.last?.recoveryAddendum).toBe(recoveryAddendum);
  cleanup();

  mount(<span />);
  expect(agentThreadsProps.last?.recoveryAddendum).toBeUndefined();
});

test("the host's video bindings reach the wizard's mount, one object while their members stand", () => {
  const seen: ReturnType<typeof useStudioHostVideo>[] = [];
  const VideoProbe = () => {
    seen.push(useStudioHostVideo());

    return null;
  };
  const invalidateAiConfig = (_organizationId: string) => {};
  const recoveryAddendum = () => "Ask an owner of the organization to publish it.";
  const transformRequest: TileRequestTransform = (url) => ({ url });
  const queryClient = new QueryClient();

  // Written inline, as a host writes a group: each render states a new `video` object over the
  // same members.
  const host = () => (
    <QueryClientProvider client={queryClient}>
      <MountayaElementsProvider>
        <MantineProvider env="test">
          <MountayaStudioHost
            behavior={{ invalidateAiConfig, video: { recoveryAddendum, transformRequest } }}
          >
            <VideoProbe />
          </MountayaStudioHost>
        </MantineProvider>
      </MountayaElementsProvider>
    </QueryClientProvider>
  );
  const { rerender } = render(host());

  expect(seen.at(-1)).toEqual({ invalidateAiConfig, recoveryAddendum, transformRequest });

  rerender(host());
  expect(new Set(seen).size).toBe(1);
  cleanup();

  // A host stating none binds none: the wizard derives its own transform and its director reads
  // the playbook alone.
  seen.length = 0;
  mount(<VideoProbe />);
  expect(seen.at(-1)).toEqual({
    invalidateAiConfig: undefined,
    recoveryAddendum: undefined,
    transformRequest: undefined,
  });
});

test("the host's server-tool routing reaches the co-pilot as stated, and none is stated where it states none", () => {
  // Omitted, the provider is handed no answer of the host's and keeps its own default: a run
  // that names no server tool, as one under a publishable key must. Each test starts with no
  // capture, so a provider that did not render cannot pass here.
  mount(<span />);
  expect(agentThreadsProps.last).not.toBeNull();
  expect(agentThreadsProps.last?.routesServerTools).toBeUndefined();
  cleanup();

  mount(<span />, { behavior: { routesServerTools: true } });
  expect(agentThreadsProps.last?.routesServerTools).toBe(true);
  cleanup();

  mount(<span />, { behavior: { routesServerTools: false } });
  expect(agentThreadsProps.last?.routesServerTools).toBe(false);
});

test("the host's sign-in seam reaches the co-pilot as stated, and none is stated where it states none", () => {
  const onSignInRefused = () => {};

  mount(<span />, { behavior: { onSignInRefused } });
  expect(agentThreadsProps.last?.onSignInRefused).toBe(onSignInRefused);
  cleanup();

  mount(<span />);
  expect(agentThreadsProps.last).not.toBeNull();
  expect(agentThreadsProps.last?.onSignInRefused).toBeUndefined();
});

test("a host given nothing but children yields a bus that dispatches", async () => {
  let studio: {
    bus?: { dispatch: (...args: never[]) => Promise<ToolResult> };
    context?: StudioToolContext;
  } = {};
  mount(
    <Probe
      onReady={(value) => {
        studio = value as typeof studio;
      }}
    />,
  );

  // The one-component promise: no bus to build, no handlers to register, no context to assemble.
  expect(studio.bus).not.toBeNull();
  expect(studio.context).not.toBeNull();

  const result = await act(async () =>
    studio.bus?.dispatch(
      studio.context as never,
      "studio.alert.show" as never,
      { level: "info", message: "ready" } as never,
    ),
  );
  expect(result?.ok).toBe(true);
});

test("a host that wires no viewer still gets preferences that stick", async () => {
  // The regression this closes: `withPreferencesControl` defaults to ON, so an unwired host
  // rendered the whole units panel over a viewer that dropped every write. The dispatch
  // answered ok, the radio did not move, and nothing anywhere reported a problem.
  let studio: {
    bus?: { dispatch: (...args: never[]) => Promise<ToolResult> };
    context?: StudioToolContext;
  } = {};
  mount(
    <Probe
      onReady={(value) => {
        studio = value as typeof studio;
      }}
    />,
  );

  let notified = 0;
  const unsubscribe = studio.context?.viewer.subscribe(() => {
    notified += 1;
  });

  const result = await act(async () =>
    studio.bus?.dispatch(
      studio.context as never,
      "studio.preferences.set" as never,
      { length: "imperial" } as never,
    ),
  );

  expect(result?.ok).toBe(true);
  // Asserted on the SEAM rather than on the result, because `ok: true` is exactly what the
  // broken version answered too.
  expect(studio.context?.viewer.getPreferences()).toMatchObject({ length: "imperial" });
  expect(notified).toBe(1);

  unsubscribe?.();
});

test("the tool seam's client is the provider's, because the studio has no second one", () => {
  let studio: { context?: StudioToolContext } = {};
  mount(
    <Probe
      onReady={(value) => {
        studio = value as typeof studio;
      }}
    />,
  );

  // The tool seam holds no client of its own. The studio's READS resolve through the provider
  // and its WRITES through this seam, so a second client here would make one itinerary answer
  // two credentials, and each half would work perfectly on its own, which is what makes it
  // worth an assertion rather than a comment.
  expect(studio.context?.api?.client).toBe(readClient.current);
  expect(studio.context?.api?.cache).toBe(cacheBinding.current);
});

/** Requires `true`, so a probe that stopped holding fails to compile. */
const held = <T extends true>(_probe: T): void => {};

/**
 * The seams a handler reads off its tool context: every member of the host's seam bundle that
 * `StudioToolContext` declares too. The probe below holds the list to the two types, so a seam
 * the context gains is a compile error here until it is listed, and threaded.
 */
const CONTEXT_SEAMS = ["cameraPlanner", "clock", "geolocation", "ids", "saveFile"] as const;

type ContextSeam = Extract<keyof StudioSeams, keyof StudioToolContext>;
type ListedSeam = (typeof CONTEXT_SEAMS)[number];

test("every seam a handler reads reaches the tool context the host builds", () => {
  held<
    [ContextSeam] extends [ListedSeam] ? ([ListedSeam] extends [ContextSeam] ? true : false) : false
  >(true);

  // A seam a consumer can set and a handler cannot read is one the studio quietly ignores: a
  // host asking for deterministic ids gets a UUID per waypoint anyway, and one that switched
  // location off still has the map verb reach for the browser's. Every seam is its inert or
  // sequential twin here, so each is a value no default could be mistaken for.
  const seams = createInertStudioSeams();
  let studio: { context?: StudioToolContext } = {};
  mount(
    <Probe
      onReady={(value) => {
        studio = value as typeof studio;
      }}
    />,
    { behavior: { seams } },
  );

  for (const key of CONTEXT_SEAMS) {
    expect(studio.context?.[key], key).toBe(seams[key]);
  }
});

test("the default grant is the whole editor, and a stated one replaces it", () => {
  const Grants = () => <output>{`${useCapability("editor")}|${useCapability("share")}`}</output>;

  mount(<Grants />);
  expect(screen.getByRole("status").textContent).toBe("true|true");
  cleanup();

  // A viewer states its pair, and `editor` is not in it, which is what withholds an edit
  // control's affordance as well as refusing the verb behind it.
  mount(<Grants />, { data: { capabilities: ["embedding", "share"] } });
  expect(screen.getByRole("status").textContent).toBe("false|true");
});

test("capabilities handed as one iterator are held across every render of the host", () => {
  // What `useMemo(() => grants.values(), [grants])` hands a host: an iterator, which yields its
  // members once. Read again on the second render it is empty, and a host that reads it there
  // grants nothing from then on.
  const Grants = () => <output>{`${useCapability("editor")}|${useCapability("share")}`}</output>;
  const once = new Set(["embedding", "share"] as const).values();
  const tree = () => hostTree({ data: { capabilities: once } }, <Grants />);

  const view = render(tree());
  expect(screen.getByRole("status").textContent).toBe("false|true");

  view.rerender(tree());
  expect(screen.getByRole("status").textContent).toBe("false|true");
});

test("the same capability set reaches the bus and the components", () => {
  let studio: { capabilities?: ReadonlySet<string>; context?: StudioToolContext } = {};
  mount(
    <Probe
      onReady={(value) => {
        studio = value as typeof studio;
      }}
    />,
    { data: { capabilities: ["embedding", "share"] } },
  );

  // BOTH sides, from one prop. A host that built the tool context's set and forgot the
  // provider's would leave every published component reading an EMPTY set, so an editor sees
  // the read-only variant of every list while the bus happily accepts the verbs behind them.
  // Nothing throws, and the two halves each look right alone.
  //
  // Compared by content rather than identity, because the provider re-derives its own set from
  // the iterable it is handed, so agreement is the signal available here, and disagreement is
  // exactly the defect.
  expect([...(studio.context?.capabilities ?? [])].sort()).toEqual(["embedding", "share"]);
  expect([...(studio.capabilities ?? [])].sort()).toEqual(["embedding", "share"]);
});

test("the built-in confirm gate is what a destructive verb awaits", async () => {
  let studio: {
    bus?: { dispatch: (...args: never[]) => Promise<ToolResult> };
    context?: StudioToolContext;
  } = {};
  mount(
    <Probe
      onReady={(value) => {
        studio = value as typeof studio;
      }}
    />,
  );

  const pending = studio.bus?.dispatch(
    studio.context as never,
    "studio.itinerary.delete" as never,
    { itineraryId: "itin-1" } as never,
  );

  // Being asked before something is deleted is part of the one-component promise, so the host
  // mounts the dialog itself rather than leaving the gate unwired, which the bus would read as
  // "no gate" and refuse every destructive verb outright.
  await waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());
  fireEvent.click(screen.getByRole("button", { name: /cancel/i }));
  await pending;
});

test("a host-supplied confirm is the one the bus awaits, and its answer is the verb's", async () => {
  const confirm = vi.fn(() => Promise.resolve(false));
  let studio: {
    bus?: { dispatch: (...args: never[]) => Promise<ToolResult> };
    context?: StudioToolContext;
  } = {};
  mount(
    <Probe
      onReady={(value) => {
        studio = value as typeof studio;
      }}
    />,
    { behavior: { confirm } },
  );

  const result = await act(async () =>
    studio.bus?.dispatch(
      studio.context as never,
      "studio.itinerary.delete" as never,
      { itineraryId: "itin-1" } as never,
    ),
  );

  // The outcome is the assertion, not the absence of a dialog: a host whose confirm was merely
  // ADDED beside the built-in gate would leave this dispatch waiting for a click that never
  // comes, and this test would hang rather than fail. Settling with the supplied answer is what
  // proves the gate was replaced.
  expect(confirm).toHaveBeenCalled();
  expect(result?.ok).toBe(false);
  expect(result?.ok === false ? result.code : null).toBe("confirmation-denied");
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("a handler override replaces the published one for that verb alone", async () => {
  // `studio.alert.show` answers no data, and a handler is typed by its verb's answer.
  const handler = vi.fn((): ToolResult<undefined> => ({
    ok: true,
    summary: "handled by the host",
  }));
  let studio: {
    bus?: { dispatch: (...args: never[]) => Promise<ToolResult> };
    context?: StudioToolContext;
  } = {};
  mount(
    <Probe
      onReady={(value) => {
        studio = value as typeof studio;
      }}
    />,
    { behavior: { handlers: { "studio.alert.show": handler } } },
  );

  const overridden = await act(async () =>
    studio.bus?.dispatch(
      studio.context as never,
      "studio.alert.show" as never,
      { level: "info", message: "ready" } as never,
    ),
  );
  const untouched = await act(async () =>
    studio.bus?.dispatch(
      studio.context as never,
      "studio.panel.toggle" as never,
      { panel: "layers" } as never,
    ),
  );

  expect(handler).toHaveBeenCalledOnce();
  expect(overridden?.ok === true ? overridden.summary : null).toBe("handled by the host");
  // The rest of the studio is untouched: an override is a spread over the defaults, not a
  // replacement of them.
  expect(untouched?.ok).toBe(true);
});

test("onDispatch observes every verb, wherever it came from", async () => {
  const onDispatch = vi.fn();
  let studio: {
    bus?: { dispatch: (...args: never[]) => Promise<ToolResult> };
    context?: StudioToolContext;
  } = {};
  mount(
    <Probe
      onReady={(value) => {
        studio = value as typeof studio;
      }}
    />,
    { behavior: { onDispatch } },
  );

  await act(async () =>
    studio.bus?.dispatch(
      studio.context as never,
      "studio.alert.show" as never,
      { level: "info", message: "ready" } as never,
    ),
  );

  // On the bus rather than on a handler, which is what makes ONE observer report the whole
  // product surface: a human's click and an agent's run alike.
  expect(onDispatch).toHaveBeenCalled();
});

test("a host recognizer classifies a throw the published ones cannot", async () => {
  class HostFailure extends Error {}
  const handler = () => {
    throw new HostFailure("nope");
  };
  let studio: {
    bus?: { dispatch: (...args: never[]) => Promise<ToolResult> };
    context?: StudioToolContext;
  } = {};
  mount(
    <Probe
      onReady={(value) => {
        studio = value as typeof studio;
      }}
    />,
    {
      behavior: {
        handlers: { "studio.alert.show": handler },
        recognizers: [
          (error: unknown) => (error instanceof HostFailure ? "limit-reached" : undefined),
        ],
      },
    },
  );

  const result = await act(async () =>
    studio.bus?.dispatch(
      studio.context as never,
      "studio.alert.show" as never,
      { level: "info", message: "ready" } as never,
    ),
  );

  // Only the host knows what its own errors mean. Without this the throw falls through to the
  // status table and reads as a generic failure.
  expect(result?.ok).toBe(false);
  expect(result?.ok === false ? result.code : null).toBe("limit-reached");
});

test("the catalog is read once and handed down, and a supplied one is used instead", () => {
  mount(<div />);
  // Read on the host's behalf, once, for the whole tree beneath it.
  expect(activitiesQuery.calls).toEqual([{ enabled: true }]);
  cleanup();

  activitiesQuery.calls = [];
  mount(<div />, { data: { activities: [] } });
  // A catalog the host already holds is not fetched a second time behind the same cache.
  expect(activitiesQuery.calls).toEqual([{ enabled: false }]);
});

test("the itinerary activates on the id, and AGAIN when its record lands", async () => {
  let studio: { context?: StudioToolContext } = {};
  const Tree = ({ itineraryId }: { itineraryId?: string }) => (
    <QueryClientProvider client={queryClient}>
      <MountayaElementsProvider>
        <MantineProvider env="test">
          <MountayaStudioHost itineraryId={itineraryId}>
            <Probe
              onReady={(value) => {
                studio = value as typeof studio;
              }}
            />
          </MountayaStudioHost>
        </MantineProvider>
      </MountayaElementsProvider>
    </QueryClientProvider>
  );

  // Mounted with an id whose record has NOT arrived, which is every first render: the read is
  // in flight, so the cache the handler resolves from is empty.
  const { rerender } = render(<Tree itineraryId="itin-1" />);
  await waitFor(() => expect(studio.context).not.toBeNull());
  expect(studio.context?.ui.getState().activeItinerary).toBeNull();

  // Now the read resolves. The id has not changed, so what dispatches again is the record
  // landing, and the slot filling is the proof it did.
  const record = { id: "itin-1", name: "Tour du Mont Blanc", segments: [] };
  itineraryQuery.current = { data: record };
  cached.current = record;
  rerender(<Tree itineraryId="itin-1" />);

  await waitFor(() => expect(studio.context?.ui.getState().activeItinerary?.id).toBe("itin-1"));
});

test("a host that states NO itinerary leaves the one a surface below it activated", async () => {
  // The embed and the share link mount this host with no `itineraryId` deliberately: they load
  // no server state here, and the surface below reads its own configured itinerary and activates
  // it through the bus. Reading that absence as "clear it" makes the host dispatch after the
  // surface did (the effect order above), and the handler answers ok while setting the slot to
  // null, so nothing anywhere fails. What a reader gets is a titleless sidebar, no segment list
  // and a zero-height elevation panel over a map that framed nothing.
  let studio: { context?: StudioToolContext } = {};
  cached.current = { id: "itin-below", name: "CD2 63000", segments: [] };

  mount(
    <>
      <ActivateBelow itineraryId="itin-below" />
      <Probe
        onReady={(value) => {
          studio = value as typeof studio;
        }}
      />
    </>,
  );

  await waitFor(() => expect(studio.context?.ui.getState().activeItinerary?.id).toBe("itin-below"));
  // And it is still there once every effect in the commit has run, which is the assertion: the
  // host's arm fires last or not at all, and only "not at all" leaves this standing.
  await act(async () => {});
  expect(studio.context?.ui.getState().activeItinerary?.id).toBe("itin-below");
});

test("an itineraryId stated as null clears, which is how a host says nothing is open", async () => {
  // The other half of the distinction the guard draws. A host that IS driving activation (the
  // in-app studio, reading the id off its own URL) has to be able to say "nothing open" when
  // the search carries no id, and `null` is that word. Omitting the prop says something else
  // entirely, and the test above holds that half.
  let studio: { context?: StudioToolContext } = {};
  cached.current = { id: "itin-below", name: "CD2 63000", segments: [] };

  mount(
    <>
      <ActivateBelow itineraryId="itin-below" />
      <Probe
        onReady={(value) => {
          studio = value as typeof studio;
        }}
      />
    </>,
    { itineraryId: null },
  );

  await waitFor(() => expect(studio.context?.ui.getState().activeItinerary).toBeNull());
});

test("a read that resolves to NOTHING does not activate, and does not throw", async () => {
  let studio: { context?: StudioToolContext } = {};
  // Null rather than undefined: the read finished and found no record (an id that no longer
  // exists, or a projection that narrowed it away). A guard testing only for `undefined` reads
  // this as "the record arrived" and dereferences it.
  itineraryQuery.current = { data: null };
  cached.current = null;

  expect(() =>
    mount(
      <Probe
        onReady={(value) => {
          studio = value as typeof studio;
        }}
      />,
      { itineraryId: "itin-gone" },
    ),
  ).not.toThrow();

  await waitFor(() => expect(studio.context?.ui.getState().activeItinerary).toBeNull());
});

test("switching itineraries clears the outgoing one before the incoming one loads", async () => {
  let studio: { context?: StudioToolContext } = {};
  const record = { id: "itin-1", name: "Tour du Mont Blanc", segments: [] };
  itineraryQuery.current = { data: record };
  cached.current = record;

  const Tree = ({ itineraryId }: { itineraryId: string }) => (
    <QueryClientProvider client={queryClient}>
      <MountayaElementsProvider>
        <MantineProvider env="test">
          <MountayaStudioHost itineraryId={itineraryId}>
            <Probe
              onReady={(value) => {
                studio = value as typeof studio;
              }}
            />
          </MountayaStudioHost>
        </MantineProvider>
      </MountayaElementsProvider>
    </QueryClientProvider>
  );

  const { rerender } = render(<Tree itineraryId="itin-1" />);
  await waitFor(() => expect(studio.context?.ui.getState().activeItinerary?.id).toBe("itin-1"));

  // The second itinerary's read has not resolved yet, so the cache answers nothing for it.
  itineraryQuery.current = { data: undefined };
  cached.current = null;
  rerender(<Tree itineraryId="itin-2" />);

  // The dispatch on the id is what makes this null rather than the previous itinerary: without
  // it the outgoing record would stay on screen for the length of the incoming request, which
  // reads as a switch that did not take.
  await waitFor(() => expect(studio.context?.ui.getState().activeItinerary).toBeNull());
});

test("a supplied store is the one the tree reads and writes, and the host builds none", () => {
  const seeded = createUiStore({ mapAlert: { level: "info", message: "from the host" } });
  let studio: { context?: StudioToolContext; store?: unknown } = {};
  mount(
    <Probe
      onReady={(value) => {
        studio = value as typeof studio;
      }}
    />,
    { data: { store: seeded } },
  );

  // One store, not two. The failure a second one produces is silent: the bus writes to the
  // host's and every surface reads the one the provider carries, so the studio accepts every
  // action and shows none of them.
  expect(studio.context?.ui).toBe(seeded);
  expect(studio.store).toBe(seeded);
  expect(seeded.getState().mapAlert?.message).toBe("from the host");
});

test("the host's own store survives a re-render", () => {
  let studio: { context?: StudioToolContext } = {};
  const { rerender } = mount(
    <Probe
      onReady={(value) => {
        studio = value as typeof studio;
      }}
    />,
  );
  const first = studio.context?.ui;

  rerender(
    <QueryClientProvider client={queryClient}>
      <MountayaElementsProvider>
        <MantineProvider env="test">
          <MountayaStudioHost>
            <Probe
              onReady={(value) => {
                studio = value as typeof studio;
              }}
            />
          </MountayaStudioHost>
        </MantineProvider>
      </MountayaElementsProvider>
    </QueryClientProvider>,
  );

  // Built once per MOUNT. A `createUiStore()` in the body would hand the tree a different store
  // on every render, which reads as a studio that forgets what it was doing.
  expect(studio.context?.ui).toBe(first);
});

test("the app origin the host states is the one links are built from", () => {
  let studio: { appOrigin?: string | null } = {};
  mount(
    <Probe
      onReady={(value) => {
        studio = value as typeof studio;
      }}
    />,
    { behavior: { appOrigin: "https://app.test" } },
  );

  expect(studio.appOrigin).toBe("https://app.test");
});

test("the header a host states on `appearance` reaches the seam that draws it", () => {
  let seen: StudioHeaderOverride | undefined;
  const HeaderProbe = () => {
    seen = useStudioHeader();

    return null;
  };

  const header = { baseline: "Trail Planner", title: "Acme" };
  mount(<HeaderProbe />, { appearance: { header } });

  // `flatten()`'s claim, end to end and on the one member that would be invisible without it: a
  // grouped prop with no line there type-checks, documents itself in the generated props table,
  // and reaches nothing at all at runtime.
  expect(seen).toBe(header);
});

test("an observer sees the studio's dispatches through the host's own bus", async () => {
  const seen: string[] = [];
  const Watcher = () => {
    useStudioObserve((event) => seen.push(event.name));

    return null;
  };
  let studio: {
    bus?: { dispatch: (...args: never[]) => Promise<ToolResult> };
    context?: StudioToolContext;
  } = {};
  mount(
    <>
      <Watcher />
      <Probe
        onReady={(value) => {
          studio = value as typeof studio;
        }}
      />
    </>,
    // Stated, because the host's mount activation is what the second half of this assertion is
    // about and the host only issues one when it was given an itinerary to open.
    { itineraryId: "itin-observed" },
  );

  await act(async () =>
    studio.bus?.dispatch(
      studio.context as never,
      "studio.alert.show" as never,
      { level: "info", message: "ready" } as never,
    ),
  );

  // Nothing is wired for this: the host hands the provider a REAL bus, so its observation half
  // travels with it. A host passing a hand-written dispatch slice would observe nothing, which
  // is the seam's defined absence rather than a gap.
  //
  // The host's OWN activation is in the list, and that is the seam being honest rather than
  // noise: an observer sees every verb this studio runs, including the ones the host issues on
  // a mount. A sink that wants only the reader's actions filters on the name it knows.
  expect(seen).toEqual(["studio.itinerary.activate", "studio.alert.show"]);
});

test("the registry publishes the map every map verb acts on", () => {
  let registry: StudioHostRegistry | null = null;
  let studio: { context?: StudioToolContext } = {};
  const Wiring = () => {
    registry = useStudioHostRegistry();

    return null;
  };
  mount(
    <>
      <Wiring />
      <Probe
        onReady={(value) => {
          studio = value as typeof studio;
        }}
      />
    </>,
  );

  // Before a map mounts, ctx.map is null and a map verb is a no-op rather than a stale read.
  expect(studio.context?.map).toBeNull();

  const mapClient = { id: "the-map" };
  act(() => registry?.onClientReady(mapClient as never));

  // The getter reads the ref at DISPATCH time, which is what lets the bus be built before any
  // map exists, and what makes registering one cost no re-render of the studio.
  expect(studio.context?.map).toBe(mapClient);

  act(() => registry?.onClientDestroy());
  expect(studio.context?.map).toBeNull();
});

test("the video map, the collaboration session and the tab surface register independently", () => {
  let registry: StudioHostRegistry | null = null;
  let studio: { context?: StudioToolContext } = {};
  const Wiring = () => {
    registry = useStudioHostRegistry();

    return null;
  };
  mount(
    <>
      <Wiring />
      <Probe
        onReady={(value) => {
          studio = value as typeof studio;
        }}
      />
    </>,
  );

  const videoMap = { id: "the-wizard's-map" };
  const collab = { id: "the-session" };
  const tabs = { id: "the-strip" };
  act(() => {
    registry?.registerVideoMap(videoMap as never);
    registry?.registerCollab(collab as never);
    registry?.registerTabs(tabs as never);
  });

  // One slot per seam. The wizard's second map must never receive a verb aimed at the
  // studio's own, which is the whole reason they are not one register call.
  expect(studio.context?.videoMap).toBe(videoMap);
  expect(studio.context?.map).toBeNull();
  expect(studio.context?.collab).toBe(collab);
  expect(studio.context?.tabs).toBe(tabs);

  act(() => {
    registry?.unregisterVideoMap();
    registry?.unregisterCollab();
    registry?.unregisterTabs();
  });

  expect(studio.context?.videoMap).toBeNull();
  expect(studio.context?.collab).toBeUndefined();
  expect(studio.context?.tabs).toBeUndefined();
});

test("the registry hands back the studio's own bus, whole", async () => {
  const held: { registry: StudioHostRegistry | null } = { registry: null };
  let studio: { bus?: unknown; context?: StudioToolContext } = {};
  const Wiring = () => {
    held.registry = useStudioHostRegistry();

    return null;
  };
  mount(
    <>
      <Wiring />
      <Probe
        onReady={(value) => {
          studio = value as typeof studio;
        }}
      />
    </>,
  );

  // The same bus the provider carries, not a second one: a model-driven runner reading a
  // manifest off one bus while a person's clicks went through another would advertise a
  // catalogue that does not match what actually runs.
  expect(held.registry?.bus).toBe(studio.bus);

  // And it is the WHOLE bus, which is the only reason it is exposed: the two members no
  // per-call seam can express are the manifest a run advertises and a dispatch whose ORIGIN is
  // the model, which gates differently from a person doing the same thing.
  expect(typeof held.registry?.bus.manifest).toBe("function");
  expect(typeof held.registry?.bus.dispatchFromModel).toBe("function");
});

test("useStudioHostRegistry throws outside a host rather than answering an inert one", () => {
  // The one hook in this package that throws. A register call that goes nowhere produces no
  // symptom at all (the map publishes itself into the void and every map verb from then on is
  // a no-op), so the failure is moved to the mount, where the developer who asked for a host is.
  expect(() => renderHook(() => useStudioHostRegistry())).toThrow(/MountayaStudioHost/);
});

test("a studio provider without a host leaves the registry unreachable", () => {
  // StudioProvider publishes the bus and the store; it does not own the map lifecycle. Mounting
  // one without a host is a legitimate arrangement (a headless consumer driving their own map),
  // and the registry stating its absence is what keeps the two seams distinguishable.
  expect(() =>
    renderHook(() => useStudioHostRegistry(), {
      wrapper: ({ children }) => <StudioProvider>{children}</StudioProvider>,
    }),
  ).toThrow();
});

/**
 * A plugin the host installs, declared once at module scope, which is also the way a consumer
 * should write one, and the reason `sync` reconciling on reference is safe.
 */
const strava: StudioReactPlugin = {
  contributions: [{ id: "send", label: "Send to Strava", run: () => {}, slot: "segment.menu" }],
  id: "acme.strava",
};

test("a plugin is visible on the FIRST paint, not after the first effect", () => {
  // What construction-time seeding buys, and the assertion is on the FIRST RENDER rather than on
  // the final state: an install that landed in an effect would also end up correct here, and
  // would still flash an empty dropdown on a surface that was already open when the studio
  // mounted. The renders array is what tells the two apart.
  const renders: number[] = [];
  const Probe = () => {
    renders.push(usePluginSlot("segment.menu", { itineraryId: null, segmentId: "seg-1" }).length);

    return null;
  };

  mount(<Probe />, { plugins: { install: [strava] } });

  expect(renders[0]).toBe(1);
});

test("a supplied registry is used rather than a new one", () => {
  // The seam for a host installing from OUTSIDE the studio: a settings screen, a marketplace.
  // `install` still reconciles into theirs, so the two compose rather than competing.
  const registry = new StudioPluginEngine<ReactNode>();
  let held: unknown;
  const Probe = () => {
    held = useStudioPlugins();

    return null;
  };

  mount(<Probe />, { plugins: { engine: registry, install: [strava] } });

  expect(held).toBe(registry);
  expect(registry.installed().map((plugin) => plugin.id)).toEqual(["acme.strava"]);
});

test("reconciles the declared list when it changes, installing and uninstalling", () => {
  // The prop is a DECLARED list and the host syncs against it in a layout effect, so a plugin a
  // consumer swaps in has to be on screen in the same commit, not after a repaint with the old
  // labels.
  const registry = new StudioPluginEngine<ReactNode>();
  const other: StudioReactPlugin = {
    contributions: [{ id: "send", label: "Send to Garmin", run: () => {}, slot: "segment.menu" }],
    id: "acme.garmin",
  };

  const { rerender } = mount(null, { plugins: { engine: registry, install: [strava] } });

  expect(registry.installed().map((plugin) => plugin.id)).toEqual(["acme.strava"]);

  rerender(
    <QueryClientProvider client={new QueryClient()}>
      <MountayaElementsProvider>
        <MantineProvider env="test">
          <MountayaStudioHost plugins={{ engine: registry, install: [other] }}>
            {null}
          </MountayaStudioHost>
        </MantineProvider>
      </MountayaElementsProvider>
    </QueryClientProvider>,
  );

  expect(registry.installed().map((plugin) => plugin.id)).toEqual(["acme.garmin"]);
});

test("a reconciliation leaves an IMPERATIVELY installed plugin alone", () => {
  // The documented marketplace case: a settings screen installing through the registry and a prop
  // declaring an array are two authorities, and they compose rather than competing. A `sync` that
  // dropped every id absent from its own list would silently uninstall the other's on the next
  // host render with a new array identity.
  const registry = new StudioPluginEngine<ReactNode>();
  const fromSettings: StudioReactPlugin = {
    contributions: [{ id: "send", label: "From settings", run: () => {}, slot: "segment.menu" }],
    id: "acme.settings",
  };
  registry.install(fromSettings);

  mount(null, { plugins: { engine: registry, install: [strava] } });

  expect(
    registry
      .installed()
      .map((plugin) => plugin.id)
      .sort(),
  ).toEqual(["acme.settings", "acme.strava"]);
});

test("attaches its BUS to a host-supplied registry, so a plugin's tools are dispatchable", async () => {
  // `tools` reaches the bus on both branches: a registry a consumer built and handed over has its
  // plugins' verbs registered as well as validated. Validated alone, the co-pilot could not
  // reach them, which is the whole reason `tools` exists on a plugin.
  const ran = vi.fn();
  const registry = new StudioPluginEngine<ReactNode>();
  let ctx: StudioToolContext | undefined;
  const Reader = () => {
    ctx = useStudioContext<StudioToolContext>().context ?? undefined;

    return null;
  };

  mount(<Reader />, {
    plugins: {
      engine: registry,
      install: [
        {
          contributions: [{ id: "send", label: "Send", run: () => {}, slot: "segment.menu" }],
          id: "acme.strava",
          tools: {
            "acme.strava.send": {
              capability: "editor",
              description: "the plugin's own verb",
              handler: () => {
                ran();

                return { ok: true as const, summary: "sent" };
              },
              input: z.object({}),
              name: "acme.strava.send",
            },
          },
        },
      ],
    },
  });

  await act(async () => {
    await ctx?.bus?.dispatchUnsafe(ctx, "acme.strava.send", {});
  });

  expect(ran).toHaveBeenCalledTimes(1);
});

test("hands a plugin's context the DISPATCH SURFACE, not the bus", () => {
  // `StudioToolContext.bus` is typed `ToolBusDispatch`, and a host handing over the whole bus
  // behind it narrows for anyone reading the types and not
  // for a plugin shipped as plain JavaScript. A plugin's `run` receives this context, so what is
  // on this object is exactly what a third party can reach.
  let ctx: StudioToolContext | undefined;
  const Reader = () => {
    ctx = useStudioContext<StudioToolContext>().context ?? undefined;

    return null;
  };

  mount(<Reader />);

  expect(Object.keys(ctx?.bus ?? {}).sort()).toEqual(["dispatch", "dispatchUnsafe"]);
});

test("still dispatches every studio verb through that surface", () => {
  // The control: a narrowing that also broke chaining would be a worse bug than the one it
  // closed, and every handler in the package reaches another verb through `ctx.bus`.
  let ctx: StudioToolContext | undefined;
  const Reader = () => {
    ctx = useStudioContext<StudioToolContext>().context ?? undefined;

    return null;
  };

  mount(<Reader />);

  return expect(
    ctx?.bus?.dispatch(ctx, "studio.itinerary.activate", { itineraryId: null }),
  ).resolves.toMatchObject({ ok: true });
});

test("will not give a studio verb back off the bus it builds", () => {
  // The host passes `RESERVED_PLUGIN_NAMESPACES` as the bus's `reserved`, so a name under one
  // cannot be unregistered. It is ACCIDENT prevention rather than a sandbox, and narrower than
  // it first looks: `ctx.bus` is a `ToolBusDispatch`, so a TYPED plugin cannot reach `unregister`
  // at all. What this closes is the runtime path: a plugin loaded as plain JavaScript, or one
  // that cast its way to the real bus.
  let bus: StudioHostRegistry["bus"] | undefined;
  const Reader = () => {
    bus = useStudioHostRegistry().bus;

    return null;
  };

  mount(<Reader />);

  expect(bus?.unregister("studio.itinerary.activate")).toBe(false);
  expect(
    bus?.registered().some((entry: { name: string }) => entry.name === "studio.itinerary.activate"),
  ).toBe(true);
});

test("still gives back a name no reserved segment covers", () => {
  // The control, and the property the plugin lifecycle rests on: a plugin id may not claim a
  // reserved vendor segment and a plugin's tools carry its own id, so an uninstall is untouched.
  let bus: StudioHostRegistry["bus"] | undefined;
  const Reader = () => {
    bus = useStudioHostRegistry().bus;

    return null;
  };

  mount(<Reader />);
  bus?.register({
    capability: "editor",
    description: "a plugin's own verb",
    handler: () => ({ ok: true as const, summary: "sent" }),
    input: z.object({}),
    name: "acme.strava.send",
  });

  expect(bus?.unregister("acme.strava.send")).toBe(true);
});

test("a refused declaration reports and leaves the studio standing", () => {
  // `sync` runs in a layout effect, where a throw unmounts the whole subtree. One plugin a host
  // got wrong is a missing item, not a missing editor, so the refusal is reported and skipped,
  // and every other declaration in the same array still lands.
  const onError = vi.fn();
  const registry = new StudioPluginEngine<ReactNode>();

  expect(() =>
    mount(<div data-testid="still-here" />, {
      plugins: {
        engine: registry,
        install: [{ contributions: [], id: "nope" }, strava],
        onError,
      },
    }),
  ).not.toThrow();

  expect(screen.getByTestId("still-here")).toBeTruthy();
  expect(registry.installed().map((plugin) => plugin.id)).toEqual(["acme.strava"]);
  const failure = onError.mock.calls[0]?.[0];

  expect(failure?.kind).toBe("install");
  expect(failure?.plugin.id).toBe("nope");
  expect(isStudioPluginError(failure?.error)).toBe(true);
  expect(failure?.error.defects.map((defect: { code: string }) => defect.code)).toEqual([
    "plugin_id_invalid",
  ]);
});

test("a nested host does not inherit the enclosing host's plugins", () => {
  // The reason `StudioPluginsProvider` mounts UNCONDITIONALLY where the seam providers beside it
  // mount only when given a value. A seam is an ANSWER and inheriting one is right; a registry is
  // a register TARGET, and inheriting one would make `plugins={{ install: [] }}` indistinguishable
  // from omitting it and let an install under a nested host escape into the enclosing one.
  let inner = -1;
  const Probe = () => {
    inner = usePluginSlot("segment.menu", { itineraryId: null, segmentId: "seg-1" }).length;

    return null;
  };

  mount(
    <MountayaStudioHost>
      <Probe />
    </MountayaStudioHost>,
    { plugins: { install: [strava] } },
  );

  expect(inner).toBe(0);
});

test("a host that names no geolocation seam hands the browser's to the tool context", async () => {
  let studio: { context?: StudioToolContext } = {};
  mount(
    <Probe
      onReady={(value) => {
        studio = value as typeof studio;
      }}
    />,
  );

  // The page grants a fix. The inert form answers `denied` whatever the page says, so
  // `granted` here is the browser's seam and no other.
  Object.defineProperty(navigator, "permissions", {
    configurable: true,
    value: { query: async () => ({ state: "granted" }) },
  });
  try {
    expect(studio.context?.geolocation).toBeDefined();
    await expect(studio.context?.geolocation?.permission()).resolves.toBe("granted");
  } finally {
    Object.defineProperty(navigator, "permissions", { configurable: true, value: undefined });
  }
});

/**
 * hostTree is the host under the providers it needs, as an element a test renders and renders
 * again: one query client for the test, so the host's own inputs are all that moves.
 */
const hostTree = (props: Omit<MountayaStudioHostProps, "children">, children: ReactNode) => (
  <QueryClientProvider client={queryClient}>
    <MountayaElementsProvider>
      <MantineProvider env="test">
        <MountayaStudioHost {...props}>{children}</MountayaStudioHost>
      </MantineProvider>
    </MountayaElementsProvider>
  </QueryClientProvider>
);

/** What a test of the host's identities holds between two renders. */
interface HeldStudio {
  bus: StudioHostRegistry["bus"] | null;
  context: StudioToolContext | null;
  seams: StudioSeams | null;
}

const nothingHeld = (): HeldStudio => ({ bus: null, context: null, seams: null });

/** Holder publishes the bus, the tool context and the seams the host hands its tree. */
const Holder = ({ held }: { held: HeldStudio }) => {
  const studio = useStudioContext<StudioToolContext>();
  held.bus = useStudioHostRegistry().bus;
  held.context = studio.context;
  held.seams = studio.seams;

  return null;
};

/** An answer for `studio.alert.show`, which states no data, told apart by its summary. */
const answering = (summary: string) => (): ToolResult<undefined> => ({ ok: true, summary });

const showAlert = (held: HeldStudio) =>
  held.bus?.dispatch(held.context as StudioToolContext, "studio.alert.show", {
    level: "info",
    message: "ready",
  });

/** activationsOf collects the activations a host dispatches, as its observer hears them. */
const activationsOf = (): {
  heard: ToolDispatchEvent[];
  onDispatch: (event: ToolDispatchEvent) => void;
} => {
  const heard: ToolDispatchEvent[] = [];

  return {
    heard,
    onDispatch: (event) => {
      if (event.name === "studio.itinerary.activate") {
        heard.push(event);
      }
    },
  };
};

test("an itinerary whose record is already loaded at mount is activated by one dispatch", async () => {
  // The id and its record stand in the same commit: a route opened from a list that had read
  // the itinerary, a remount over a warm cache. One activation mirrors the record, and a second
  // would write the store again for every reader of the open itinerary.
  const record = { id: "itin-1", name: "Tour du Mont Blanc", segments: [] };
  itineraryQuery.current = { data: record };
  cached.current = record;
  const { heard, onDispatch } = activationsOf();
  const held = nothingHeld();

  render(hostTree({ behavior: { onDispatch }, itineraryId: "itin-1" }, <Holder held={held} />));
  await waitFor(() => expect(held.context?.ui.getState().activeItinerary?.id).toBe("itin-1"));
  await act(async () => {});

  expect(heard.map((event) => event.ok)).toEqual([true]);
});

test("a record that lands after the mount is activated by a second dispatch, and a refetch by one more", async () => {
  const { heard, onDispatch } = activationsOf();
  const held = nothingHeld();
  const tree = () =>
    hostTree({ behavior: { onDispatch }, itineraryId: "itin-1" }, <Holder held={held} />);

  // The read is in flight: the id is dispatched, finds nothing and clears.
  const { rerender } = render(tree());
  await waitFor(() => expect(heard).toHaveLength(1));
  expect(held.context?.ui.getState().activeItinerary).toBeNull();

  const record = { id: "itin-1", name: "Tour du Mont Blanc", segments: [] };
  itineraryQuery.current = { data: record };
  cached.current = record;
  rerender(tree());
  await waitFor(() => expect(held.context?.ui.getState().activeItinerary?.id).toBe("itin-1"));
  expect(heard).toHaveLength(2);

  // A render that hands the same record dispatches nothing, and a refetch that hands another
  // object for the same itinerary mirrors it.
  rerender(tree());
  await act(async () => {});
  expect(heard).toHaveLength(2);

  const refetched = { ...record, name: "Tour du Mont Blanc, renamed" };
  itineraryQuery.current = { data: refetched };
  cached.current = refetched;
  rerender(tree());
  await waitFor(() =>
    expect(held.context?.ui.getState().activeItinerary?.name).toBe("Tour du Mont Blanc, renamed"),
  );
  expect(heard).toHaveLength(3);
});

test("a read that settles on nothing after the mount dispatches no second clear", async () => {
  const { heard, onDispatch } = activationsOf();
  const tree = () => hostTree({ behavior: { onDispatch }, itineraryId: "itin-gone" }, <div />);

  const { rerender } = render(tree());
  await waitFor(() => expect(heard).toHaveLength(1));

  // In flight answers undefined and found nothing answers null: neither is a record.
  itineraryQuery.current = { data: null };
  rerender(tree());
  await act(async () => {});

  expect(heard).toHaveLength(1);
});

test("a record that leaves the host's read under the id that stands dispatches nothing, and the open itinerary stands", async () => {
  const record = { id: "itin-1", name: "Tour du Mont Blanc", segments: [] };
  itineraryQuery.current = { data: record };
  cached.current = record;
  const { heard, onDispatch } = activationsOf();
  const held = nothingHeld();
  const tree = () =>
    hostTree({ behavior: { onDispatch }, itineraryId: "itin-1" }, <Holder held={held} />);

  const { rerender } = render(tree());
  await waitFor(() => expect(held.context?.ui.getState().activeItinerary?.id).toBe("itin-1"));
  await act(async () => {});
  const before = heard.length;

  // The host's read is reset under the same id (a reset of the query client, an eviction): it
  // answers undefined while it reads again, and the cache holds nothing for the id meanwhile.
  // An activation here would find nothing, clear the slot and end an edit armed on the itinerary.
  itineraryQuery.current = { data: undefined };
  cached.current = null;
  rerender(tree());
  await act(async () => {});

  expect({
    active: held.context?.ui.getState().activeItinerary?.id ?? null,
    added: heard.length - before,
  }).toEqual({ active: "itin-1", added: 0 });

  // The read lands again: its record is mirrored by one dispatch.
  const reread = { ...record, name: "Tour du Mont Blanc, read again" };
  itineraryQuery.current = { data: reread };
  cached.current = reread;
  rerender(tree());
  await waitFor(() =>
    expect(held.context?.ui.getState().activeItinerary?.name).toBe(
      "Tour du Mont Blanc, read again",
    ),
  );
  expect(heard.length - before).toBe(1);
});

test("a host that states its itinerary again, after a render that states none, activates it", async () => {
  // A host that states no itinerary is not driving activation, so a surface below it may have
  // opened another meanwhile: the id stated again is a statement of its own, record or none.
  const { heard, onDispatch } = activationsOf();
  const tree = (itineraryId?: string) =>
    hostTree({ behavior: { onDispatch }, itineraryId }, <div />);

  const { rerender } = render(tree("itin-1"));
  await waitFor(() => expect(heard).toHaveLength(1));

  rerender(tree());
  await act(async () => {});
  expect(heard).toHaveLength(1);

  rerender(tree("itin-1"));
  await waitFor(() => expect(heard).toHaveLength(2));
});

/**
 * The activations a render of the host may add when it restates equal handlers: none.
 *
 * A host writes `behavior` and `handlers` inline, so every render of it hands the host new
 * objects. A bus and a context rebuilt on their identity dispatch the activation again, which
 * refits the camera to the whole itinerary and re-renders every reader of the studio context.
 */
const HOST_REBUILD_BUDGET = 0;

test("hot-path budget host-rebuild: a render that restates equal handlers keeps the bus and the context, and adds at most HOST_REBUILD_BUDGET activations", async () => {
  const record = { id: "itin-1", name: "Tour du Mont Blanc", segments: [] };
  itineraryQuery.current = { data: record };
  cached.current = record;

  const activations: ToolDispatchEvent[] = [];
  const onDispatch = (event: ToolDispatchEvent) => {
    if (event.name === "studio.itinerary.activate") {
      activations.push(event);
    }
  };
  const handler = answering("handled by the host");
  const held = nothingHeld();
  // A new `behavior` and a new `handlers` on each call, which is how a host writes them inline.
  const tree = () =>
    hostTree(
      {
        behavior: { handlers: { "studio.alert.show": handler }, onDispatch },
        itineraryId: "itin-1",
      },
      <Holder held={held} />,
    );

  const { rerender } = render(tree());
  // The id and its record stand in the mount's commit: one activation.
  await waitFor(() => expect(activations).toHaveLength(1));
  await act(async () => {});
  expect(activations).toHaveLength(1);
  const { bus, context } = held;

  rerender(tree());
  await act(async () => {});

  expect(held.bus).toBe(bus);
  expect(held.context).toBe(context);
  expect(activations.length - 1).toBeLessThanOrEqual(HOST_REBUILD_BUDGET);
});

test("a handler a host restates is the one the next dispatch runs, on the bus it built first", async () => {
  const held = nothingHeld();
  const tree = (summary: string) =>
    hostTree(
      { behavior: { handlers: { "studio.alert.show": answering(summary) } } },
      <Holder held={held} />,
    );

  const { rerender } = render(tree("the first"));
  const { bus, context } = held;
  const first = await act(async () => showAlert(held));

  rerender(tree("the second"));
  const second = await act(async () => showAlert(held));

  expect(held.bus).toBe(bus);
  expect(held.context).toBe(context);
  expect(first?.ok === true ? first.summary : null).toBe("the first");
  expect(second?.ok === true ? second.summary : null).toBe("the second");
});

test("a handler a host stops stating hands the verb back to the published one", async () => {
  const held = nothingHeld();
  const { rerender } = render(
    hostTree(
      { behavior: { handlers: { "studio.alert.show": answering("the host's") } } },
      <Holder held={held} />,
    ),
  );
  const { bus } = held;

  rerender(hostTree({ behavior: { handlers: {} } }, <Holder held={held} />));
  const result = await act(async () => showAlert(held));

  expect(held.bus).toBe(bus);
  expect(result?.ok).toBe(true);
  expect(held.context?.ui.getState().mapAlert?.message).toBe("ready");
});

test("a definition a host restates is read whole: a confirmation it gains is asked", async () => {
  const confirm = vi.fn(() => Promise.resolve(false));
  const handler = answering("shown");
  const held = nothingHeld();
  const tree = (requiresConfirmation: boolean) =>
    hostTree(
      {
        behavior: {
          confirm,
          handlers: { "studio.alert.show": { handler, requiresConfirmation } },
        },
      },
      <Holder held={held} />,
    );

  const { rerender } = render(tree(false));
  const unasked = await act(async () => showAlert(held));

  rerender(tree(true));
  const asked = await act(async () => showAlert(held));

  expect(unasked?.ok).toBe(true);
  expect(confirm).toHaveBeenCalledOnce();
  expect(asked?.ok === false ? asked.code : null).toBe("confirmation-denied");
});

test("a verb a host states as undefined is off the bus, as it is at mount", async () => {
  const held = nothingHeld();
  const { rerender } = render(hostTree({}, <Holder held={held} />));

  rerender(
    hostTree(
      { behavior: { handlers: { "studio.alert.show": undefined } } },
      <Holder held={held} />,
    ),
  );
  const result = await act(async () => showAlert(held));

  expect(result?.ok === false ? result.code : null).toBe("unknown-tool");
});

test("a seam a host restates is the one a handler reads next, in the context it built first", () => {
  const first = createInertStudioSeams();
  const second = createInertStudioSeams();
  const held = nothingHeld();
  const { rerender } = render(
    hostTree(
      { behavior: { seams: { clock: first.clock, ids: first.ids } } },
      <Holder held={held} />,
    ),
  );
  const { context } = held;

  expect(held.context?.clock).toBe(first.clock);

  rerender(
    hostTree(
      { behavior: { seams: { clock: second.clock, ids: first.ids } } },
      <Holder held={held} />,
    ),
  );

  expect(held.context).toBe(context);
  expect(held.context?.clock).toBe(second.clock);
  expect(held.context?.ids).toBe(first.ids);
});

test("seams restated with the members they held are the seams every surface read before", () => {
  const { clock, links } = createInertStudioSeams();
  const held = nothingHeld();
  const tree = () => hostTree({ behavior: { seams: { clock, links } } }, <Holder held={held} />);

  const { rerender } = render(tree());
  const { seams } = held;

  rerender(tree());

  // The provider folds the host's seams over its defaults, a clock, a storage and formatters of
  // its own, so a new object here is a new set of all of them for every surface that reads one.
  expect(held.seams).toBe(seams);
  expect(held.seams?.clock).toBe(clock);
});

test("a url seam and a viewer restated with the members they held keep the context", () => {
  const viewer = createMemoryViewer();
  const held = nothingHeld();
  const tree = () =>
    hostTree(
      { behavior: { url: { ...inertStudioUrlSeam } }, data: { viewer: { ...viewer } } },
      <Holder held={held} />,
    );

  const { rerender } = render(tree());
  const { context } = held;

  rerender(tree());

  expect(held.context).toBe(context);
});

/** A router's two functions, declared once, as an application's router hands them over. */
const routerLocation = () => "/studio";
const routerNavigate = () => {};

test("a theme, a header and a navigation written inline keep the studio and its design system", () => {
  const studios = new Set<unknown>();
  const themes = new Set<unknown>();
  const Reader = () => {
    studios.add(useStudioContext());
    themes.add(useMantineTheme());

    return null;
  };
  // Every member is a value the host already held; only the objects around them are new.
  const tree = () =>
    hostTree(
      {
        appearance: {
          header: { title: "Acme" },
          theme: { other: { brand: { accent: "grape" } }, primaryColor: "grape" },
        },
        behavior: { navigation: { location: routerLocation, navigate: routerNavigate } },
      },
      <Reader />,
    );

  const { rerender } = render(tree());
  rerender(tree());
  rerender(tree());

  // A new studio value renders every surface again, and a new theme every Mantine component and
  // the variables block it writes.
  expect(studios.size).toBe(1);
  expect(themes.size).toBe(1);
});

test("a theme whose content changes reaches the design system", () => {
  let primary: string | undefined;
  const Reader = () => {
    primary = useMantineTheme().primaryColor;

    return null;
  };
  const tree = (primaryColor: string) =>
    hostTree({ appearance: { theme: { primaryColor } } }, <Reader />);

  const { rerender } = render(tree("grape"));
  rerender(tree("teal"));

  expect(primary).toBe("teal");
});

test("a viewer a host replaces reaches the surfaces that render from it", () => {
  const held = nothingHeld();
  const first = createMemoryViewer({ length: "metric" });
  const second = createMemoryViewer({ length: "imperial" });
  const { rerender } = render(hostTree({ data: { viewer: first } }, <Holder held={held} />));
  const { bus, context } = held;

  rerender(hostTree({ data: { viewer: second } }, <Holder held={held} />));

  // A surface reads the viewer off the context while it renders, so the context is a new one.
  // The bus is not: nothing it holds names the viewer.
  expect(held.context).not.toBe(context);
  expect(held.context?.viewer).toBe(second);
  expect(held.bus).toBe(bus);
});

test("a store a host replaces is handed the open itinerary, as the one before it was", async () => {
  // An activation is about the itinerary and about the store it is written to. A context that
  // changes around the same store opens nothing again; a new store holds no itinerary until one
  // is activated into it, and the studio would show nothing for the id the host states.
  const record = { id: "itin-1", name: "Tour du Mont Blanc", segments: [] };
  itineraryQuery.current = { data: record };
  cached.current = record;
  const first = createUiStore();
  const second = createUiStore();
  const held = nothingHeld();
  const tree = (store: ReturnType<typeof createUiStore>) =>
    hostTree({ data: { store }, itineraryId: "itin-1" }, <Holder held={held} />);

  const { rerender } = render(tree(first));
  await waitFor(() => expect(first.getState().activeItinerary?.id).toBe("itin-1"));

  rerender(tree(second));

  expect(held.context?.ui).toBe(second);
  await waitFor(() => expect(second.getState().activeItinerary?.id).toBe("itin-1"));
});

test("a recognizer a host restates classifies the next throw", async () => {
  class HostFailure extends Error {}
  const handler = () => {
    throw new HostFailure("nope");
  };
  const held = nothingHeld();
  const tree = (code: "limit-reached" | "conflict") =>
    hostTree(
      {
        behavior: {
          handlers: { "studio.alert.show": handler },
          recognizers: [(error: unknown) => (error instanceof HostFailure ? code : undefined)],
        },
      },
      <Holder held={held} />,
    );

  const { rerender } = render(tree("limit-reached"));
  const { bus } = held;
  const first = await act(async () => showAlert(held));

  rerender(tree("conflict"));
  const second = await act(async () => showAlert(held));

  expect(held.bus).toBe(bus);
  expect(first?.ok === false ? first.code : null).toBe("limit-reached");
  expect(second?.ok === false ? second.code : null).toBe("conflict");
});

test("a confirm a host restates is the one the next destructive verb awaits", async () => {
  const first = vi.fn(() => Promise.resolve(false));
  const second = vi.fn(() => Promise.resolve(false));
  const held = nothingHeld();
  const tree = (confirm: () => Promise<boolean>) =>
    hostTree({ behavior: { confirm: () => confirm() } }, <Holder held={held} />);

  const { rerender } = render(tree(first));
  const { context } = held;

  rerender(tree(second));
  await act(async () =>
    held.bus?.dispatch(held.context as StudioToolContext, "studio.itinerary.delete", {
      itineraryId: "itin-1",
    }),
  );

  expect(held.context).toBe(context);
  expect(first).not.toHaveBeenCalled();
  expect(second).toHaveBeenCalledOnce();
});

test("an observer a host writes inline is told once a dispatch, as it reads on that render", async () => {
  const told: string[] = [];
  const held = nothingHeld();
  const tree = (label: string) =>
    hostTree(
      { behavior: { onDispatch: (event) => told.push(`${label}: ${event.name}`) } },
      <Holder held={held} />,
    );

  const { rerender } = render(tree("first"));
  rerender(tree("second"));
  await act(async () => showAlert(held));

  expect(told).toEqual(["second: studio.alert.show"]);
});

test("the registry's bus answers a verb's own data, typed by the verb", async () => {
  const held = nothingHeld();
  render(hostTree({}, <Holder held={held} />));

  const result = await act(async () =>
    held.bus?.dispatch(held.context as StudioToolContext, "studio.itinerary.activate", {
      itineraryId: "itin-unloaded",
    }),
  );

  // `data.activated` is read with no cast and no narrowing of `data`: the registry types its
  // bus by the studio's outputs, so the answer of a dispatch by name is the verb's own.
  const activated: boolean | null = result?.ok === true ? result.data.activated : null;
  expect(activated).toBe(false);
});

test("a list member that is no object is handed to no reporter, and its refusal is raised", () => {
  // The complete handler the README shows: it reads the declaration an `install` failure names.
  const named: unknown[] = [];
  const onError = vi.fn((failure: StudioPluginFailure) => {
    if (failure.kind === "install") {
      named.push(failure.plugin.id);
    }
  });
  const registry = new StudioPluginEngine<ReactNode>();
  // A caller with no type checker: `enabled && plugin` leaves a null in the list it declares.
  const declared: readonly unknown[] = [null, { contributions: [], id: "nope" }, strava];

  const surfaced: (() => void)[] = [];
  vi.stubGlobal("queueMicrotask", (task: () => void) => {
    surfaced.push(task);
  });
  try {
    mount(<div data-testid="still-here" />, {
      plugins: { engine: registry, install: declared as readonly StudioReactPlugin[], onError },
    });
  } finally {
    vi.unstubAllGlobals();
  }

  expect(screen.getByTestId("still-here")).toBeTruthy();
  expect(registry.installed().map((plugin) => plugin.id)).toEqual(["acme.strava"]);
  // The declaration that is an object reaches the reporter, as it does beside any other.
  expect(named).toEqual(["nope"]);
  expect(onError).toHaveBeenCalledOnce();

  // The member that is none has no declaration to hand over. Its refusal is raised where the
  // page's own error handling sees it, as the refusal and not as the reporter's own fault.
  let raised: unknown;
  for (const task of surfaced) {
    try {
      task();
    } catch (fault) {
      raised = fault;
    }
  }
  expect(isStudioPluginError(raised)).toBe(true);
});

test("a list member that is no object is raised once while its list states it, however often the list is restated", () => {
  // An engine the host builds for itself is told of the list at its seed and again at every
  // reconciliation, and a list written inline is reconciled on every render of the host. A
  // refusal raised each time would be an uncaught error per render in the page's error tracker.
  const surfaced: (() => void)[] = [];
  vi.stubGlobal("queueMicrotask", (task: () => void) => {
    surfaced.push(task);
  });
  const tree = (stated: boolean) => {
    // A factory nobody called is a function, and written inline it is another on each render.
    const declared: readonly unknown[] = stated
      ? [null, strava, "acme.typo", () => strava]
      : [strava];

    return hostTree(
      { plugins: { install: declared as readonly StudioReactPlugin[] } },
      <div data-testid="still-here" />,
    );
  };
  const raisedSoFar = (): unknown[] => {
    const raised: unknown[] = [];
    for (const task of surfaced) {
      try {
        task();
      } catch (fault) {
        raised.push(fault);
      }
    }

    return raised;
  };
  try {
    const { rerender } = render(tree(true));
    rerender(tree(true));
    rerender(tree(true));

    expect(screen.getByTestId("still-here")).toBeTruthy();
    // One refusal for the null, one for the string and one for the function, over a seed and
    // three reconciliations.
    expect(raisedSoFar()).toHaveLength(3);
    expect(raisedSoFar().every(isStudioPluginError)).toBe(true);

    // The rule is the engine's and the host keeps none beside it: a list that stops stating
    // the three members and states them again is told of each anew.
    rerender(tree(false));
    rerender(tree(true));

    expect(raisedSoFar()).toHaveLength(6);
  } finally {
    vi.unstubAllGlobals();
  }
});

/** hostModules lists the modules of `src/host` that ship, each by its path under it. */
const hostModules = (): string[] =>
  readdirSync(join(import.meta.dirname, ".."), { encoding: "utf8", recursive: true })
    .filter((name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name))
    .sort();

/** hostModuleAt reads one module of `src/host` through the parser. */
const hostModuleAt = (name: string) => moduleAt(join(import.meta.dirname, "..", name));

test("no module of the host raises a fault or remembers a refusal: the engine's rule is the one", () => {
  // The engine hands its reporter a declaration and nothing else, tells a declared list of one
  // refusal once, and surfaces a member that is no object itself. A raise queued here would
  // surface such a member a second time, and a memory kept here would answer for the same list
  // by a rule of its own. Read through the parser, so a sentence that names either is no hit.
  const modules = hostModules();

  // The walk's control: it reads the host and the hooks beside it.
  expect(modules).toContain(join("components", "MountayaStudioHost.tsx"));
  expect(modules).toContain(join("hooks", "useStudioToolBus.ts"));

  const raising = modules.filter((name) => hostModuleAt(name).code.includes("queueMicrotask"));
  const remembering = modules.filter((name) =>
    /\bSet<unknown>|\bWeakSet</.test(hostModuleAt(name).code),
  );

  expect(raising).toEqual([]);
  expect(remembering).toEqual([]);
});

test("no module of the host asserts a type but the one the bus hook states", () => {
  // The tool context types its grants as the host states them, an open `ToolCapability`, so
  // the set a host hands over reaches the context as it is. An assertion here would state a
  // type the studio does not, and would go on compiling over a grant the context refuses.
  const modules = hostModules();
  const asserted: string[] = [];

  for (const name of modules) {
    const { source } = hostModuleAt(name);
    const visit = (node: ts.Node): void => {
      const constant = ts.isAsExpression(node) && node.type.getText(source) === "const";
      if ((ts.isAsExpression(node) && !constant) || ts.isNonNullExpression(node)) {
        asserted.push(`${name}: ${node.getText(source)}`);
      }

      ts.forEachChild(node, visit);
    };

    visit(source);
  }

  expect(modules).toContain(join("components", "MountayaStudioHost.tsx"));
  expect(asserted).toEqual([
    // `registerStudioTools` types each handler by its own verb's input, and a bus holds them
    // as one kind: the assertion is the one that function makes at the same boundary.
    `${join("hooks", "useStudioToolBus.ts")}: registry as StudioTools`,
  ]);
});

test("a declaration refused once is reported once under a list written inline", () => {
  // The natural spelling of a host: the list and each declaration are other objects on every
  // render, and the refused one is told apart by the id it states.
  const onError = vi.fn<(failure: StudioPluginFailure) => void>();
  const tree = () =>
    hostTree(
      { plugins: { install: [{ contributions: [], id: "nope" }, { ...strava }], onError } },
      <div data-testid="still-here" />,
    );

  const { rerender } = render(tree());
  rerender(tree());
  rerender(tree());

  expect(screen.getByTestId("still-here")).toBeTruthy();
  expect(onError).toHaveBeenCalledOnce();
  expect(onError.mock.calls[0]?.[0]).toMatchObject({ kind: "install", plugin: { id: "nope" } });
});

/** RoutingGuideOpener is the smallest surface that asks for the import routing guide. */
const RoutingGuideOpener = () => {
  const { open } = useImportRoutingGuide();

  return (
    <button onClick={open} type="button">
      Open the guide
    </button>
  );
};

test("a host that states the routing guide's four pictures shows the four, and one that states none requests none", async () => {
  const pictures = {
    fewPoints: "https://cdn.host.test/guide/few-points.webp",
    manyPoints: "https://cdn.host.test/guide/many-points.webp",
    matched: "https://cdn.host.test/guide/matched.webp",
    recorded: "https://cdn.host.test/guide/recorded.webp",
  };

  const view = mount(<RoutingGuideOpener />, { assets: { importRoutingGuidePictures: pictures } });
  fireEvent.click(screen.getByRole("button", { name: "Open the guide" }));

  // Each comparison is a before and an after, in the order the guide argues them. The host
  // mounts its own design system, so the dialog's body arrives with its transition.
  const images = await screen.findAllByRole("img");
  expect(images.map((image) => image.getAttribute("src"))).toEqual([
    pictures.recorded,
    pictures.matched,
    pictures.manyPoints,
    pictures.fewPoints,
  ]);

  // A host that states none gets the guide in words: the package serves no picture of its own,
  // so an image here would be a request to the host's origin for a file nobody put there.
  view.unmount();
  mount(<RoutingGuideOpener />);
  fireEvent.click(screen.getByRole("button", { name: "Open the guide" }));

  expect(await screen.findByText("A more precise line")).toBeTruthy();
  expect(screen.queryAllByRole("img")).toEqual([]);
});
