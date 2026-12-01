/**
 * The React applications under `examples/`, mounted.
 *
 * Each is quoted by a package README byte for byte, so each is the wiring a reader copies, and
 * the gates that read them (a build, a type-check, the comparison with the README) hold their
 * text and not what they do. What a copy inherits is held here, by mounting the component each
 * example exports with the network stubbed:
 *
 * - the client it builds names the member its writes act as, so a write the studio beneath it
 *   makes is sent and not refused before it leaves;
 * - the tool context it builds hands a handler the bus's dispatch surface and nothing else;
 * - nothing it asks goes out under the key alone before the first session token lands: a studio
 *   host holds its studio until the token is there, and every other example mounts at once and
 *   its requests wait for the token.
 *
 * An example is imported by its path, the one kind of specifier here that names a file, since
 * an application has no entry point to resolve.
 */

import { join } from "node:path";

import { cleanup, render, screen } from "@testing-library/react";
import { type ReactNode, useEffect, useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { Mountaya } from "@mountaya/client";
import type { StudioToolContext } from "@mountaya/studio";
import { useStudioContext } from "@mountaya/studio-react";

/** What the stand-ins below hold between a mount and its assertions. */
const captured = vi.hoisted(() => {
  /** The `client` each `MapView` of the map example was mounted with. */
  const mapClients: Mountaya[] = [];
  /** The `data` each `MountayaStudioProvider` of the headless example was mounted with. */
  const providerData: unknown[] = [];

  return { mapClients, providerData };
});

/** What an example writes where a reader writes a value they were issued: `pk_…`, `user_…`. */
const PLACEHOLDER = vi.hoisted(() => "…");

/**
 * The client module an example imports, with its `Mountaya` building over an issued credential.
 *
 * An example states its key and its member as placeholders, and the client refuses one by name
 * before it sends anything, which is the README's own first-run experience. A reader's first
 * edit replaces them, so the client these cases mount is the example's with that edit made:
 * every string of the credential that ends in the placeholder reads as an issued value.
 */
const issuedClientModule = vi.hoisted(() => {
  /** One member of a credential, with a placeholder replaced by a value a header carries. */
  const issuedMember = (value: unknown): unknown =>
    typeof value === "string" ? value.replace(PLACEHOLDER, "issued") : value;

  /** A credential as the example states it, its placeholders replaced, its type as it was. */
  const issued = <TCredential extends object>(credential: TCredential): TCredential => {
    const copy = { ...credential };

    for (const key of Object.keys(copy)) {
      Reflect.set(copy, key, issuedMember(Reflect.get(copy, key)));
    }

    return copy;
  };

  return <TModule extends typeof import("@mountaya/client/browser")>(actual: TModule): TModule => ({
    ...actual,
    Mountaya: class extends actual.Mountaya {
      constructor(options: ConstructorParameters<typeof actual.Mountaya>[0]) {
        super({ ...options, credential: issued(options.credential) });
      }
    },
  });
});

// The root and the browser entry publish one class, and an example in a browser takes the second.
vi.mock("@mountaya/client", async (importOriginal) =>
  issuedClientModule(await importOriginal<typeof import("@mountaya/client")>()),
);
vi.mock("@mountaya/client/browser", async (importOriginal) =>
  issuedClientModule(await importOriginal<typeof import("@mountaya/client/browser")>()),
);

/**
 * WriteProbe stands where `<MountayaStudio>` does and makes one write the way a surface of the
 * editor makes it: through the persistence of the tool context its host built.
 *
 * It renders how the write ended. A client that names no acting user refuses the write before
 * anything is sent, and the probe then renders the refusal, by its name and its message.
 */
const WriteProbe = (): ReactNode => {
  const persistence = useStudioContext<StudioToolContext>().context?.api?.persistence;
  const [outcome, setOutcome] = useState("pending");

  useEffect(() => {
    if (persistence === undefined) {
      return;
    }

    let mounted = true;

    persistence.deleteSegment("itin_probe", "seg_probe").then(
      () => {
        if (mounted) {
          setOutcome("sent");
        }
      },
      (error: unknown) => {
        if (mounted) {
          setOutcome(error instanceof Error ? `${error.name}: ${error.message}` : "rejected");
        }
      },
    );

    return () => {
      mounted = false;
    };
  }, [persistence]);

  return <div data-testid="write">{outcome}</div>;
};

// The whole editor mounts a map, which no document without WebGL can draw. The example's host
// is the real one, and what it wires is what is under test, so only the editor steps aside.
vi.mock("@mountaya/studio-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/studio-react")>()),
  MountayaStudio: () => <WriteProbe />,
}));

// The headless example hands its provider the context it built, and nothing else in the tree
// reads that object back. The real provider still mounts, under a wrapper that keeps the props.
vi.mock("@mountaya/studio-react/headless", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mountaya/studio-react/headless")>();
  const { MountayaStudioProvider } = actual;

  return {
    ...actual,
    MountayaStudioProvider: (props: Parameters<typeof MountayaStudioProvider>[0]) => {
      captured.providerData.push(props.data);

      return <MountayaStudioProvider {...props} />;
    },
  };
});

// A map draws on a WebGL canvas, which no document here has. The map example's wiring around the
// map is what is under test, so the map stands aside for a stand-in that keeps the client it was
// handed and renders its children outside any map, where a reader of the map reads none.
vi.mock("@mountaya/elements-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/elements-react")>()),
  MapControls: () => null,
  MapView: ({ children, client }: { readonly children?: ReactNode; readonly client: Mountaya }) => {
    captured.mapClients.push(client);

    return <div data-testid="map">{children}</div>;
  },
}));

/** The directory the example applications live in. */
const EXAMPLES = join(import.meta.dirname, "..", "..", "..", "examples");

/** One request the stubbed API received: what was asked, and under which session. */
interface SeenRequest {
  readonly method: string;
  readonly sessionToken: string | null;
  readonly url: string;
  /** The user header a request may no longer carry: the session names whom a call acts as. */
  readonly userHeader: string | null;
}

const requests: SeenRequest[] = [];

/**
 * The token the stubbed session endpoint mints, laid out as the API mints one and minted for
 * `studio-embedded`, as an endpoint a studio runs on mints it: its payload is
 * `{"surface":"studio-embedded","user_id":"user_composition"}`.
 */
const MINTED_TOKEN =
  "sess_eyJzdXJmYWNlIjoic3R1ZGlvLWVtYmVkZGVkIiwidXNlcl9pZCI6InVzZXJfY29tcG9zaXRpb24ifQ.composition";

/** The member the stubbed session endpoint mints its token for. */
const MINTED_USER = "user_composition";

/** The session endpoint's answer: a token minted for a member, that outlives every case. */
const mintedSession = (): Response =>
  Response.json({ expires_at: "2999-01-01T00:00:00Z", token: MINTED_TOKEN, user_id: MINTED_USER });

/**
 * Stubs the network of one case: the session endpoint each example calls on its own origin
 * answers through `mint` (a token, by default), and every other request is recorded and handed
 * to `api`.
 */
const stubNetwork = (
  api: (request: SeenRequest) => Promise<Response>,
  mint: () => Promise<Response> = () => Promise.resolve(mintedSession()),
): void => {
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (typeof input === "string" && input.startsWith("/")) {
      return mint();
    }

    const request = new Request(input, init);
    const seen = {
      method: request.method,
      sessionToken: request.headers.get("X-Session-Token"),
      url: request.url,
      userHeader: request.headers.get("X-User-Id"),
    };

    requests.push(seen);

    return api(seen);
  });
};

beforeEach(() => {
  requests.length = 0;
  captured.mapClients.length = 0;
  captured.providerData.length = 0;
});

afterEach(cleanup);

/**
 * The component an example module exports under `name`, rendered with `props`, or a refusal that
 * names both.
 */
const exampleComponent = async (
  path: string,
  name: string,
  props: object = {},
): Promise<() => ReactNode> => {
  const module: unknown = await import(join(EXAMPLES, path));

  if (typeof module !== "object" || module === null || !(name in module)) {
    throw new Error(`examples/${path} exports no ${name}.`);
  }

  const component: unknown = Reflect.get(module, name);

  if (typeof component !== "function") {
    throw new Error(`examples/${path} exports a ${name} that is no component.`);
  }

  return () => Reflect.apply(component, undefined, [props]);
};

/** The `bus` of the tool context inside a provider's `data`, read without trusting its type. */
const contextBusOf = (data: unknown): object => {
  if (typeof data !== "object" || data === null || !("context" in data)) {
    throw new Error("The provider was handed no tool context.");
  }

  const { context } = data;

  if (typeof context !== "object" || context === null || !("bus" in context)) {
    throw new Error("The tool context holds no bus.");
  }

  const { bus } = context;

  if (typeof bus !== "object" || bus === null) {
    throw new Error("The tool context's bus is no object.");
  }

  return bus;
};

test("examples/studio-vite acts as the member its session names, so a write is sent", async () => {
  // Every read the host starts on mount answers an empty list, and the write answers no content.
  stubNetwork(({ method }) =>
    Promise.resolve(
      method === "DELETE" ? new Response(null, { status: 204 }) : Response.json({ data: [] }),
    ),
  );

  const Studio = await exampleComponent("studio-vite/src/Studio.tsx", "Studio");

  render(<Studio />);

  await vi.waitFor(() => {
    expect(screen.getByTestId("write").textContent).toBe("sent");
  });

  // The write left the page under the session minted for a member, and named no member beside
  // it: a publishable key belongs to an organization, and the token is who a write acts as.
  const writes = requests.filter(({ method }) => method === "DELETE");

  expect(writes).toHaveLength(1);
  expect(writes[0]?.url).toContain("/itineraries/itin_probe/segments/seg_probe");
  expect(writes[0]?.sessionToken).toBe(MINTED_TOKEN);
  expect(writes[0]?.userHeader).toBeNull();
});

test("examples/studio-headless hands its handlers the bus's dispatch surface and nothing else", async () => {
  // The itinerary never answers, so the list stays on its loading line and nothing dispatches:
  // what is read is the context the example built, which stands before any dispatch.
  stubNetwork(() => new Promise<Response>(() => {}));

  const App = await exampleComponent("studio-headless/src/App.tsx", "App");

  render(<App />);

  await vi.waitFor(() => {
    expect(captured.providerData.length).toBeGreaterThan(0);
  });

  for (const data of captured.providerData) {
    const bus = contextBusOf(data);

    // What a handler and a plugin reach through `ctx.bus`: the two dispatch verbs, and neither
    // `register`, `unregister` nor `observe`, in plain JavaScript as well as under the compiler.
    expect(Object.keys(bus).sort()).toEqual(["dispatch", "dispatchUnsafe"]);
    expect("unregister" in bus).toBe(false);
  }
});

/**
 * A session endpoint that answers once the case says so: the window between a page's first render
 * and its first token, held open.
 */
const heldMint = () => {
  const waiting: ((response: Response) => void)[] = [];

  return {
    /** Answers every request the endpoint holds with a token. */
    land: (): void => {
      for (const resolve of waiting.splice(0)) {
        resolve(mintedSession());
      }
    },
    /** The endpoint itself, for {@link stubNetwork}. */
    mint: (): Promise<Response> => new Promise<Response>((resolve) => waiting.push(resolve)),
    /** How many requests the endpoint holds. */
    pending: (): number => waiting.length,
  };
};

test("examples/studio-vite holds its studio until the first token lands, and its write goes out under it", async () => {
  const held = heldMint();

  stubNetwork(
    ({ method }) =>
      Promise.resolve(
        method === "DELETE" ? new Response(null, { status: 204 }) : Response.json({ data: [] }),
      ),
    held.mint,
  );

  const Studio = await exampleComponent("studio-vite/src/Studio.tsx", "Studio");

  render(<Studio />);

  // The mint is out, and the host renders nothing beneath it until the token is read: the studio,
  // its map and its write wait, so none of it can leave under the key alone.
  await vi.waitFor(() => {
    expect(held.pending()).toBeGreaterThan(0);
  });
  expect(screen.queryByTestId("write")).toBeNull();
  expect(requests).toEqual([]);

  held.land();

  await vi.waitFor(() => {
    expect(screen.getByTestId("write").textContent).toBe("sent");
  });

  // The write waited for the token and went out under it, not under the key alone.
  expect(
    requests.filter(({ method }) => method === "DELETE").map(({ sessionToken }) => sessionToken),
  ).toEqual([MINTED_TOKEN]);
});

test("examples/studio-headless mounts its provider before the first token", async () => {
  const held = heldMint();

  stubNetwork(() => new Promise<Response>(() => {}), held.mint);

  const App = await exampleComponent("studio-headless/src/App.tsx", "App");

  render(<App />);

  // The provider stands, and the list waits on the itinerary's read rather than on a token.
  await vi.waitFor(() => {
    expect(captured.providerData.length).toBeGreaterThan(0);
  });
  expect(screen.getByText("Loading…")).toBeDefined();
});

test("examples/elements-react-map mounts its map before the first token, and the map's reads wait for it", async () => {
  const held = heldMint();

  stubNetwork(() => Promise.resolve(Response.json({ data: [] })), held.mint);

  const ItineraryMap = await exampleComponent(
    "elements-react-map/src/ItineraryMap.tsx",
    "ItineraryMap",
    { itineraryId: "itin_probe", publishableKey: `pk_${PLACEHOLDER}` },
  );

  render(<ItineraryMap />);

  // The map is mounted while the mint is out: nothing of the page waits on the token.
  expect(screen.getByTestId("map")).toBeDefined();
  // One client for the page's life, whatever renders the token's arrival causes.
  expect(new Set(captured.mapClients).size).toBe(1);

  const [client] = captured.mapClients;

  if (client === undefined) {
    throw new Error("The map was handed no client.");
  }

  const read = client.studio.itineraries.getItineraries({ query: { limit: 1 } });

  await vi.waitFor(() => {
    expect(held.pending()).toBeGreaterThan(0);
  });
  expect(requests).toEqual([]);

  held.land();
  await read;

  // The read the map's client made in that window went out once the token landed, under it.
  expect(requests.map(({ sessionToken }) => sessionToken)).toEqual([MINTED_TOKEN]);
});
