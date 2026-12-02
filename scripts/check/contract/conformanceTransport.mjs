// The conformance runners for the transport: the client's credentials, dates, envelopes,
// errors, retries, session and event streams.
//
// `scripts/check/contract/conformance.test.mjs` spreads this object into its `RUNNERS`, so a
// capability whose runner lives here is covered exactly as one written there: an id the registry
// declares and no runner answers fails that suite, and a runner here for an id the registry dropped
// fails it too.
//
// A runner takes `{ fixtureBody, input, name }` (the whole fixture, one case's input, that case's
// name) and returns what the case expects, rebuilt from `input` alone: a runner that ignored its
// input would pass against any file. It imports what it drives inside its own body, so a case
// that fails names the rule and not a module that failed to load.
import { expect, vi } from "vite-plus/test";

import { contractName, declaredName, wordOf } from "./conformanceWords.mjs";

/**
 * The webhook event types this build knows: the keys of `WebhookEventsByType`, which the client
 * declares as a type alone, read off the module the contract's events are printed into.
 */
const webhookEventTypesKnown = async () => {
  const { readFile } = await import("node:fs/promises");
  const printed = await readFile(
    new URL("../../../packages/client/src/webhooks/rules/webhookEvents.gen.ts", import.meta.url),
    "utf8",
  );
  const types = new Set(
    [...printed.matchAll(/^ {2}"([^"]+)": Envelope & \{$/gm)].map(([, type]) => type),
  );

  expect(types.size, "the event types WebhookEventsByType names").toBeGreaterThan(0);

  return types;
};

/**
 * The credential an event stream's open asks for: a publishable key and the session token every
 * stream requires, whose user the client is not told, so the open goes out for the API to decide.
 */
const streamCredential = {
  publishableKey: "pk_conformance",
  sessionToken: "sess_conformance",
};

/**
 * A fixture's credential as the client takes it. A `sessionToken` written as an object is a
 * session source holding `token`, minted for the user its `userId` names, or for none where it
 * is null, which is what a source reports beside the token; a string is a token whose user the
 * client is not told.
 */
const credentialOf = (credential) => {
  const session = credential.sessionToken;
  if (typeof session !== "object" || session === null) {
    return credential;
  }

  return {
    ...credential,
    sessionToken: {
      getSnapshot: () => ({
        error: undefined,
        isLoading: false,
        token: session.token,
        userId: session.userId,
      }),
      subscribe: () => () => {},
    },
  };
};

/** What a fixture's operation declares, as the descriptor a generated operation builds. */
const declarationOf = (input) => ({
  acceptsShareToken: input.acceptsShareToken === true,
  // `x-acting-user`, `none` where the case leaves it out: only `required` acts as a member.
  actsAsMember: input.actingUser === "required",
  // An operation declared a read, as every Data API query is over its `POST`.
  read: input.read === true,
  requiresSecretKey: input.requiresSecretKey === true,
  requiresSession: input.requiresSession === true,
  takesNoCredential: input.takesNoCredential === true,
});

/** The rate-limit state a fixture states: a figure the answer does not state is null. */
const rateLimitOf = (info) =>
  info === undefined
    ? null
    : {
        policies: info.policies.map((policy) => ({
          name: policy.name,
          quota: policy.quota,
          remaining: policy.remaining ?? null,
          resetSeconds: policy.resetSeconds ?? null,
          windowSeconds: policy.windowSeconds ?? null,
        })),
      };

/** The code of the one entry an answer of `status` carries in a fixture that names none. */
const CODES_BY_STATUS = {
  401: "UNAUTHORIZED",
  403: "FORBIDDEN",
  404: "NOT_FOUND",
  409: "CONFLICT",
  412: "PRECONDITION_FAILED",
  429: "TOO_MANY_REQUESTS",
  500: "INTERNAL_ERROR",
  502: "BAD_GATEWAY",
  503: "SERVICE_UNAVAILABLE",
  504: "GATEWAY_TIMEOUT",
};

/** An answer of `status`: a success envelope, or a body with one entry coded `code`. */
const answerOf = (status, { code, headers = {} } = {}) =>
  new Response(
    JSON.stringify(
      status < 400 && code === undefined
        ? { data: null }
        : { errors: [{ extensions: { code: code ?? CODES_BY_STATUS[status] }, message: "m" }] },
    ),
    { headers: { "Content-Type": "application/json", ...headers }, status },
  );

/**
 * One `text/event-stream` answer: `frames` written as records, after which the body closes. A
 * record carries the fields its frame states and no other: an `id:`, an `event:` name and the
 * JSON of its `data:`, so a frame that states an `id` alone is a record with no data.
 */
const eventStreamAnswer = (frames) =>
  new Response(
    frames
      .map(({ data, event, id }) =>
        [
          id === undefined ? "" : `id: ${id}\n`,
          event === undefined ? "" : `event: ${event}\n`,
          data === undefined ? "" : `data: ${JSON.stringify(data)}\n`,
          "\n",
        ].join(""),
      )
      .join(""),
    { headers: { "Content-Type": "text/event-stream" }, status: 200 },
  );

/**
 * A request that is never answered and rejects with its signal's reason once that signal aborts,
 * which is what a `fetch` still waiting on its response does.
 */
const pendingUntilAborted = (signal) =>
  new Promise((_resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });

/**
 * The agent engine reading through `transport`, with the seams a run that calls no tool never
 * reaches.
 */
const agentEngineOver = async (transport, observer) => {
  const { AgentEngine } = await import("@mountaya/elements/agent");

  return new AgentEngine({
    bus: {
      dispatchFromModel: async () => ({ error: "conformance offers no tool", ok: false }),
      manifest: () => [],
    },
    confirmServerTool: async () => false,
    ctx: { capabilities: new Set() },
    observer,
    transport,
  });
};

/**
 * The collaboration engine following one itinerary's editor stream through `transport`, applying
 * every frame through a dispatch that does nothing. `onError` hears the failure that stops it, and
 * `userId` is the user its viewer names as its own, none where it is null.
 */
const collabEngineOver = async (transport, onError, userId = null) => {
  const { CollabEngine } = await import("@mountaya/elements/collab");

  return new CollabEngine({
    bus: { dispatchUnsafe: () => undefined },
    ctx: { viewer: { getUserId: () => userId } },
    onError,
    resource: { id: "8f14e45f-ceea-467a-9575-3f1b1a2d9c47", kind: "itineraries" },
    tools: {
      changeApply: "conformance.change.apply",
      listApply: "conformance.list.apply",
      lockClear: "conformance.lock.clear",
      lockSet: "conformance.lock.set",
      lockSnapshot: "conformance.lock.snapshot",
      peerDraftClear: "conformance.peer.draft.clear",
      peerDraftSet: "conformance.peer.draft.set",
      peerSelectionSet: "conformance.peer.selection.set",
      presenceClear: "conformance.presence.clear",
      presenceSet: "conformance.presence.set",
      presenceSnapshot: "conformance.presence.snapshot",
    },
    transport,
  });
};

/**
 * The frame an event stream delivers under each `event:` name the reconnect fixture scripts, with
 * the least payload its contract requires. A `presence.join` names the member the fixture's frame
 * names, in place of the one here.
 */
const scriptedFrames = {
  "lock.snapshot": { locks: [], type: "lock.snapshot" },
  message: { content: "a", message_index: 0, type: "message" },
  "message-delta": { text: "a", type: "message-delta" },
  "presence.join": {
    connected_at: new Date("2026-05-12T09:14:07Z"),
    type: "presence.join",
    user_id: "2b8d4f19-6a05-4e73-8c1f-9d3b7e05a24c",
  },
  "presence.snapshot": { members: [], type: "presence.snapshot" },
  reconnect: { reason: "credential-expired", type: "reconnect" },
  "segment.changed": {
    action: "updated",
    actor_id: "2b8d4f19-6a05-4e73-8c1f-9d3b7e05a24c",
    id: "c1f0a3d2-5b7e-4a86-9f21-3e4d5c6b7a80",
    itinerary_id: "8f14e45f-ceea-467a-9575-3f1b1a2d9c47",
    kind: "segment",
    occurred_at: new Date("2026-05-12T09:14:07Z"),
    organization_id: "0d9c2b7a-1e4f-4c3b-8a6d-5f7e9b1c2d3e",
    revision: 4,
    type: "segment.changed",
  },
};

/**
 * The headers a credential case reads, by the name a runtime's `Headers` gives each (lower case),
 * spelled as the contract spells them.
 */
const contractHeaderNames = new Map(
  ["Accept-Language", "X-API-Key", "X-Session-Token", "X-Share-Token"].map((name) => [
    name.toLowerCase(),
    name,
  ]),
);

/** One runner per capability id, keyed as `sdk/registry.yaml` in `mountaya/schemas` spells it. */
export const transportRunners = {
  "transport.base-urls": async ({ input }) => {
    // Through a request on the case's surface, from a client built with the origins the case
    // overrides and with none where it overrides none: the answer is where that request went.
    // The published table of defaults alone would prove a table, and leave "a client overrides
    // them independently" to a reader.
    const { MountayaTransport } =
      await import("../../../packages/client/src/core/rules/transport.ts");
    let requested;
    let transport;

    // Built with no page, as a runner builds its client: an override that names no place there
    // is refused as the client is built, before any request.
    try {
      transport = new MountayaTransport({
        ...(input.overrides === undefined ? {} : { baseUrls: input.overrides }),
        credential: { publishableKey: "pk_conformance", sessionToken: "sess_conformance" },
        fetch: async (url) => {
          requested = url;

          return new Response("{}", { status: 200 });
        },
        retry: { maxRetries: 0 },
      });
    } catch (error) {
      return { refused: contractName(error) };
    }

    const originOf = async (surface) => {
      await transport.requestRaw({
        idempotent: true,
        method: "GET",
        operationId: "conformance",
        path: "/v1/conformance",
        surface,
      });

      return new URL(requested).origin;
    };

    // The one origin the case asks about. A client that sent an override to another surface's
    // origin is refused by the cases that ask about an overridden surface, one surface at a
    // time, so every SDK is held to it by the fixture and none by its runner alone.
    return originOf(input.surface);
  },

  "transport.credentials": async ({ input }) => {
    // Through the transport a caller's request takes, never around it. Run one function at a
    // time, the credential rules would be composed here one way and in the transport another,
    // and the two can disagree where it matters: a share-token write refused as the configuration
    // error the fixture names here, and inside the transport's retry loop, as a connection error,
    // after a backoff. A runner that calls the parts proves the parts. A case that names a stream
    // opens it through its own opener instead, which is the path an open takes.
    const { MountayaTransport } =
      await import("../../../packages/client/src/core/rules/transport.ts");
    const events = await import("@mountaya/client/events");
    let sent;
    let opened;

    const streams = {
      agent: (transport, handlers) =>
        events.createAgentTransport(transport).subscribe("run-conformance", handlers),
      collaboration: (transport, handlers) =>
        events
          .createCollabTransport(transport)
          .subscribeEditor(
            { id: "8f14e45f-ceea-467a-9575-3f1b1a2d9c47", kind: "itineraries" },
            handlers,
          ),
    };

    try {
      const transport = new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential: credentialOf(input.credential),
        fetch: async (_url, init) => {
          sent = init;
          opened?.();

          return input.stream === undefined
            ? new Response("{}", { status: 200 })
            : pendingUntilAborted(init.signal);
        },
        // The client's language, where the case states one: it rides every request as a header.
        ...(input.language === undefined ? {} : { language: input.language }),
        retry: { maxRetries: 0 },
      });

      if (input.stream === undefined) {
        // What the fixture's operation declares, each read as declared. An absent input is an
        // operation that does not declare the thing it names, which the transport takes as
        // final for every flag: the method is never asked. None of them declares a key or a
        // tag.
        await transport.requestRaw({
          ...declarationOf(input),
          idempotent: true,
          method: input.method,
          operationId: "conformance",
          path: "/v1/conformance",
          surface: "rest",
        });
      } else {
        // The open reaches fetch once its opener has applied the credential, and a refusal
        // reaches the stream's error handler instead; either settles the wait.
        const subscribe = wordOf(streams, input.stream, "the stream");
        let close;
        const refusal = await new Promise((resolve) => {
          opened = () => resolve(undefined);
          close = subscribe(transport, {
            onClose: () => resolve(undefined),
            onError: (error) => resolve(error),
            onFrame: () => undefined,
          });
        });
        close();
        if (refusal !== undefined) {
          throw refusal;
        }
      }
    } catch (error) {
      // A refusal is local or it is not a refusal: one that let the request out first is the
      // server's answer wearing a configuration error's name.
      expect(sent, "a refused credential reached fetch").toBeUndefined();

      return { headers: null, refused: contractName(error) };
    }

    // The headers the request or the open actually carried, less those every request carries
    // whatever its credential: the media type it accepts, and the SDK it names, which rides
    // beside the credential and is no part of it. A header's name is read without regard to
    // case, as HTTP reads it, and spelled as the contract spells it.
    return {
      headers: Object.fromEntries(
        [...new Headers(sent.headers)]
          .filter(([name]) => name !== "accept" && name !== "x-mountaya-client")
          .map(([name, value]) => [contractHeaderNames.get(name) ?? name, value]),
      ),
      refused: null,
    };
  },

  "transport.client-header": async ({ fixtureBody, input }) => {
    // Through the request each kind makes, read off what the runtime's fetch is handed, and for a
    // map's request off what the renderer's transform attaches. Read whole: every value a request
    // carried under the header, so a second one is seen beside the first.
    const { readFile } = await import("node:fs/promises");
    const { MountayaTransport } =
      await import("../../../packages/client/src/core/rules/transport.ts");
    const { runOperation } = await import("../../../packages/client/src/core/rules/graphql.ts");
    const events = await import("@mountaya/client/events");
    const { constants } = fixtureBody;

    // The package's own version is the one its manifest states, which a release moves, read here
    // rather than off the module that writes the header, so a header that names another fails.
    // Every `@mountaya/*` package is published at that one version, the elements' among them.
    const manifest = JSON.parse(
      await readFile(new URL("../../../packages/client/package.json", import.meta.url), "utf8"),
    );
    const language = "typescript";
    const identity = `mountaya-${language}/${manifest.version}`;
    expect(constants.languages, "the SDKs the contract names").toContain(language);
    expect(manifest.version, "the package's version, in the form the API reads").toMatch(
      new RegExp(constants.versionPattern),
    );
    expect(new TextEncoder().encode(identity).length, identity).toBeLessThanOrEqual(
      constants.maxValueBytes,
    );

    // The values one request carried under the header, its name read without regard to case,
    // this SDK's own written as the fixture writes it and any other as it was sent.
    const header = constants.header.toLowerCase();
    const valuesOf = (headers) =>
      (headers instanceof Headers ? [...headers] : Object.entries(headers ?? {}))
        .filter(([name]) => name.toLowerCase() === header)
        .map(([, value]) => (value === identity ? "mountaya-{language}/{version}" : value));

    // A call by its declaration names no header here: `RequestArgs` declares the three a call
    // names, `accept`, `idempotencyKey` and `ifMatch`, and nothing else, so no caller writes this
    // one and the types refuse it before anything is built (SPEC.md §10). Held to the declaration
    // itself, so a member that let a caller name headers fails here. JavaScript compiles no types,
    // so a caller there can still hand the call a `headers` member, in any letter case: the
    // transport reads no such member and writes its own header last, so such a call is held at
    // run time too, by sending exactly the one value the client writes, which is asserted here
    // before the types' refusal is answered.
    if (input.headers !== undefined) {
      const { MountayaTransport } =
        await import("../../../packages/client/src/core/rules/transport.ts");
      let carried;
      const untyped = new MountayaTransport({
        credential: streamCredential,
        fetch: async (_url, init) => {
          carried = valuesOf(init.headers);

          return new Response(JSON.stringify({ data: null }), {
            headers: { "Content-Type": "application/json" },
            status: 200,
          });
        },
        retry: { maxRetries: 0 },
      });
      await untyped.requestRaw({
        headers: input.headers,
        idempotent: true,
        method: "GET",
        operationId: "conformance",
        path: "/v1/conformance",
        surface: "rest",
      });
      expect(carried, "an untyped caller's header beside the client's own").toEqual([
        "mountaya-{language}/{version}",
      ]);

      const ts = (await import("@typescript/typescript6")).default;
      const path = new URL("../../../packages/client/src/core/rules/transport.ts", import.meta.url);
      const source = ts.createSourceFile(
        "transport.ts",
        await readFile(path, "utf8"),
        ts.ScriptTarget.ESNext,
        true,
      );
      const declared = source.statements.find(
        (statement) =>
          ts.isInterfaceDeclaration(statement) && statement.name.text === "RequestArgs",
      );
      expect(declared, "the transport declares RequestArgs").toBeDefined();
      expect(declared.heritageClauses ?? [], "RequestArgs extends nothing").toEqual([]);
      expect(
        declared.members.map((member) => (member.name ? member.name.getText(source) : "[index]")),
        "the members a call by its declaration names",
      ).not.toContain("headers");
      expect(declared.members.some(ts.isIndexSignatureDeclaration), "no index signature").toBe(
        false,
      );
      expect(input.request, "a call by its declaration").toBe("rest");

      return { refused: "ConfigurationError", requests: [] };
    }

    const answers = [...(input.answers ?? [])];
    const requests = [];
    const kinds = {
      // The open of an agent run's stream, which its answer's failure ends.
      agent: {
        send: (transport) =>
          new Promise((resolve) => {
            const close = events.createAgentTransport(transport).subscribe("run-conformance", {
              onClose: () => resolve(close),
              onError: () => resolve(close),
              onFrame: () => undefined,
            });
          }).then((close) => close()),
      },
      // A collaboration feed, followed by the engine that opens it again after a failed open, its
      // wait a draw from zero up pinned to zero, until an answer ends it.
      collaboration: {
        send: async (transport) => {
          vi.spyOn(Math, "random").mockReturnValue(0);
          let stop;
          const stopped = new Promise((resolve) => {
            stop = resolve;
          });
          const engine = await collabEngineOver(events.createCollabTransport(transport), stop);
          engine.start();
          await stopped;
          engine.dispose();
        },
      },
      data: {
        send: (transport) =>
          runOperation(transport, "conformance", "query Conformance { conformance }", {}),
        success: { data: { conformance: true } },
      },
      // A request the map makes for itself, given its headers by the transform a renderer is
      // built with, under the client's credential and the Tile API's default origin.
      map: {
        send: async () => {
          const { createTransformRequest } =
            await import("../../../packages/elements/src/auth/rules/transformRequest.ts");
          requests.push(
            valuesOf(createTransformRequest(streamCredential)(input.url, "Tile").headers),
          );
        },
      },
      rest: {
        send: (transport) =>
          transport.requestRaw({
            ...declarationOf(input),
            // A read sent with `GET` is declared idempotent, so its 503 is repeated.
            idempotent: wordOf({ GET: true, POST: false }, input.method, "the method"),
            method: input.method,
            operationId: "conformance",
            path: "/v1/conformance",
            surface: "rest",
          }),
      },
      tiles: {
        send: (transport) =>
          transport.requestRaw({
            idempotent: true,
            method: "GET",
            operationId: "getTileLayers",
            path: "/v1/tile-layers",
            surface: "tiles",
          }),
      },
    };
    const kind = wordOf(kinds, input.request, "the request");
    const credentials = { publishable: streamCredential, secret: { secretKey: "sk_conformance" } };

    try {
      const transport = new MountayaTransport({
        credential: wordOf(credentials, input.credential ?? "publishable", "the credential"),
        fetch: async (_url, init) => {
          requests.push(valuesOf(init.headers));
          // An attempt the case did not foresee is answered with a 404, which nothing repeats and
          // which ends either stream, so it is listed with the rest rather than waited on.
          const status = answers.shift() ?? 404;

          return status === 200
            ? new Response(JSON.stringify(kind.success ?? { data: null }), {
                headers: { "Content-Type": "application/json" },
                status,
              })
            : answerOf(status);
        },
        retry: { baseDelayMs: 0, maxRetries: 2 },
      });
      await kind.send(transport);
    } catch (error) {
      // What a call raised once a request left is the server's answer, which no case asks about.
      // One raised before any request is a refusal.
      if (requests.length === 0) {
        return { refused: contractName(error), requests };
      }
    }

    return { refused: null, requests };
  },

  "transport.browser.cookie-mode": async ({ input }) => {
    // Through the request a caller makes, read off what the runtime's fetch is handed.
    const { MountayaTransport } =
      await import("../../../packages/client/src/core/rules/transport.ts");
    let sent;
    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: credentialOf(input.credential),
      fetch: async (_url, init) => {
        sent = init;

        return new Response("{}", { status: 200 });
      },
      retry: { maxRetries: 0 },
    });

    await transport.requestRaw({
      ...declarationOf(input),
      idempotent: true,
      method: input.method,
      operationId: "conformance",
      path: "/v1/conformance",
      surface: "rest",
    });

    return sent.credentials;
  },

  "transport.session.first-token": async ({ input }) => {
    // Through the transport a caller's request takes, with a scripted session token and the
    // clock under the runner's hand: a source moves to each of its steps at the time the case
    // states and tells its subscribers, and the request settles by sending or by a refusal.
    const { MountayaTransport } =
      await import("../../../packages/client/src/core/rules/transport.ts");
    const mintError = new Error("the mint of this case failed");
    const snapshotOf = ({ failed, loading, token }) => ({
      error: failed === true ? mintError : undefined,
      isLoading: loading === true,
      token: token ?? undefined,
    });
    const scripted = () => {
      let snapshot = snapshotOf(input.initial);
      const listeners = new Set();

      return {
        getSnapshot: () => snapshot,
        moveTo: (step) => {
          snapshot = snapshotOf(step);
          for (const listener of [...listeners]) listener();
        },
        subscribe: (listener) => {
          listeners.add(listener);

          return () => listeners.delete(listener);
        },
      };
    };
    const sessions = {
      function: () => ({ moveTo: undefined, token: () => input.answers ?? undefined }),
      source: () => {
        const source = scripted();

        return { moveTo: source.moveTo, token: source };
      },
    };
    const { moveTo, token } = wordOf(sessions, input.session, "the session")();

    vi.useFakeTimers({ now: 0 });
    try {
      let carried;
      let settled;
      const transport = new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential: { publishableKey: "pk_conformance", sessionToken: token },
        fetch: async (_url, init) => {
          carried = init.headers["X-Session-Token"] ?? null;

          return new Response("{}", { status: 200 });
        },
        retry: { maxRetries: 0 },
        timeoutMs: input.timeoutMs,
      });
      transport
        .requestRaw({
          idempotent: true,
          method: "GET",
          operationId: "conformance",
          path: "/v1/conformance",
          requiresSession: input.requiresSession === true,
          surface: "rest",
        })
        .then(
          () => {
            settled = { at: Date.now(), refusal: null };
          },
          (error) => {
            settled = { at: Date.now(), refusal: error };
          },
        );

      for (const step of input.steps ?? []) {
        await vi.advanceTimersByTimeAsync(step.atMs - Date.now());
        moveTo(step);
      }
      // Past the last step the clock runs on until the request settles, to the timeout at most.
      for (let waited = 0; settled === undefined && waited <= input.timeoutMs; waited += 10) {
        await vi.advanceTimersByTimeAsync(10);
      }
      expect(settled, "the request settled").toBeDefined();

      return {
        causedByMint: settled.refusal?.cause === mintError,
        elapsedMs: settled.at,
        refused: settled.refusal === null ? null : contractName(settled.refusal),
        sent: carried !== undefined,
        sessionToken: carried ?? null,
      };
    } finally {
      vi.useRealTimers();
    }
  },

  "transport.dates.reviver": async ({ input }) => {
    // Through both decoding paths a response takes, a REST body and a Data API answer, each given
    // the mask a generated operation would state. Both are held to the one rule: a Data API answer
    // that decoded nothing would hand back a `DateTime` as a string behind a type that says `Date`.
    const { MountayaTransport } =
      await import("../../../packages/client/src/core/rules/transport.ts");
    const { runOperation } = await import("../../../packages/client/src/core/rules/graphql.ts");
    const answering = (body) =>
      new MountayaTransport({
        baseUrls: { data: "https://data.test", rest: "https://api.test" },
        credential: { publishableKey: "pk_conformance", sessionToken: "sess_conformance" },
        fetch: async () => new Response(JSON.stringify(body), { status: 200 }),
        retry: { maxRetries: 0 },
      });
    const decoded = (value) => ({
      instant: value instanceof Date,
      iso: value instanceof Date ? value.toISOString() : null,
    });
    // An answer either decodes, or its call fails: each settles to the one it did.
    const settled = (call) =>
      call.then(
        (answer) => ({ answer }),
        (failure) => ({ failure }),
      );

    // The mask a generated operation would state: the case's key where the case says the
    // contract declares it a date-time, and never otherwise. A second field is declared in
    // every case and always holds a timestamp, so each answer below shows the decoder at work:
    // one that decoded nothing would pass every case that expects a string, and one that
    // decoded by value alone would pass every case that expects an instant.
    const control = "conformance_declared_at";
    const controlValue = "2026-01-01T00:00:00Z";
    const declared = { [control]: true, ...(input.declared === true ? { [input.key]: true } : {}) };
    // A case that names an open object puts the same key, with the same value, inside it as
    // well. The contract declares nothing in there, so the mask names the key on the answer and
    // not below: a decoder that went by a field's name wherever it found one decodes both.
    const body = {
      [control]: controlValue,
      [input.key]: input.value,
      ...(input.within === undefined ? {} : { [input.within]: { [input.key]: input.value } }),
    };
    const asked = (answer) =>
      input.within === undefined ? answer[input.key] : answer[input.within][input.key];
    const rest = await settled(
      answering(body).request({
        dates: declared,
        idempotent: true,
        method: "GET",
        operationId: "conformance",
        path: "/v1/conformance",
        surface: "rest",
      }),
    );
    const data = await settled(
      runOperation(
        answering({ data: { conformance: body } }),
        "conformance",
        "query Conformance { conformance }",
        {},
        undefined,
        declared,
      ),
    );

    // A value that names no instant in a field the contract declares one fails the decode of the
    // answer it arrived in, the same way on both surfaces: the base API error, carrying the
    // answer's status and the decoder's failure, which names the field.
    expect(rest.failure === undefined, "the Data API decodes where a REST body does").toBe(
      data.failure === undefined,
    );
    if (rest.failure !== undefined) {
      for (const [surface, { failure }] of Object.entries({ data, rest })) {
        expect(contractName(failure), `${surface} fails as the base API error`).toBe("ApiError");
        expect(failure.status, `${surface} names the answer's status`).toBe(200);
        expect(failure.cause?.message, `${surface} carries the decoder's failure`).toMatch(
          new RegExp(`^${input.key}, which the contract declares an instant`),
        );
      }

      return { decodes: false, instant: false, iso: null };
    }

    for (const [surface, { answer }] of Object.entries({ data, rest })) {
      expect(decoded(answer[control]), `${surface} decodes a declared instant`).toStrictEqual({
        instant: true,
        iso: new Date(controlValue).toISOString(),
      });
    }

    expect(decoded(asked(data.answer)), "the Data API decodes as a REST body does").toStrictEqual(
      decoded(asked(rest.answer)),
    );

    // The trap is only one while the field of that name on the answer itself decodes, so a case
    // about an open object is held to a declared key carrying a full timestamp.
    if (input.within !== undefined) {
      expect(
        decoded(rest.answer[input.key]).instant,
        "the declared field beside the open object",
      ).toBe(true);
    }

    const answer = decoded(asked(rest.answer));

    // `decodes` is stated for every declared value that is no instant.
    return input.declared === true && !answer.instant ? { ...answer, decodes: true } : answer;
  },

  "transport.request.form-parts": async ({ input }) => {
    // Through the call a form is sent with, the generated `postItineraryPreview`, which hands the
    // caller's `FormData` to fetch untouched: the parts are written by the runtime's own
    // multipart encoder, as fetch writes them for that call, and read back off the body it sends.
    const { MountayaTransport } =
      await import("../../../packages/client/src/core/rules/transport.ts");
    const { postItineraryPreview } =
      await import("../../../packages/client/src/rest/operations.gen.ts");
    let sent;
    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: credentialOf({
        publishableKey: "pk_conformance",
        sessionToken: { token: "sess_conformance", userId: "usr_conformance" },
      }),
      fetch: async (url, init) => {
        sent = new Request(url, init);

        return new Response("{}", { status: 200 });
      },
      retry: { maxRetries: 0 },
    });

    // A part that holds a file is a file, its content under the name and the media type the
    // caller gives it, and none where it gives none; every other part is text.
    const form = new FormData();
    for (const part of input.parts) {
      if (part.file === undefined) {
        form.append(part.name, part.text);
      } else {
        form.append(
          part.name,
          new Blob([part.file], part.contentType === undefined ? {} : { type: part.contentType }),
          part.filename,
        );
      }
    }

    await postItineraryPreview(transport, { body: form });

    // The body as it leaves, split on the boundary its media type names, each part's headers
    // read up to the blank line that ends them, by name in any letter case as HTTP reads them.
    const boundary = /;\s*boundary=([^;]+)$/.exec(sent.headers.get("Content-Type") ?? "")?.[1];

    expect(boundary, "a multipart body names its boundary").toBeDefined();

    const written = (await sent.text())
      .split(`--${boundary}`)
      .slice(1, -1)
      .map((part) => {
        const headers = new Map(
          part
            .slice(2, part.indexOf("\r\n\r\n"))
            .split("\r\n")
            .map((line) => {
              const colon = line.indexOf(":");

              return [line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim()];
            }),
        );

        return {
          contentType: headers.get("content-type") ?? null,
          disposition: headers.get("content-disposition") ?? null,
        };
      });

    expect(written, "a part for each part the caller gives").toHaveLength(input.parts.length);

    // Keyed by the form field each part names, as its disposition writes it.
    return {
      parts: Object.fromEntries(
        written.map((part) => [/;\s*name="([^"]*)"/.exec(part.disposition ?? "")?.[1], part]),
      ),
    };
  },

  "transport.response.envelope": async ({ fixtureBody, input, name }) => {
    // Through the two calls a generated method makes, a REST request and a Data API operation,
    // each answered with the case's body: what comes back is what the method hands its caller.
    const { MountayaTransport } =
      await import("../../../packages/client/src/core/rules/transport.ts");
    const { runOperation } = await import("../../../packages/client/src/core/rules/graphql.ts");
    const sent = [];
    const transport = new MountayaTransport({
      baseUrls: { data: "https://data.test", rest: "https://api.test" },
      credential: { publishableKey: "pk_conformance", sessionToken: "sess_conformance" },
      fetch: async (_url, init) => {
        sent.push(init);

        return new Response(JSON.stringify(input.body), { status: 200 });
      },
      retry: { maxRetries: 0 },
    });

    if (input.operation !== undefined && input.surface === "rest") {
      // Through the operation's own generated method, as a caller's call is made: the body the
      // case builds is the one it sends, and every path parameter, each an id but one no case
      // names, is a fixed one. What the method answers is read at each JSON Pointer the case asks
      // about, written back as JSON; a call refused before any request reads nothing. The
      // pointers are the case's questions, which the fixture writes as the keys of `reads`, so
      // they are taken from there and nothing else is: each value is read off the answer. The
      // method is the free function of the unit that publishes it, the core's `rest` or the
      // admin unit's, as a caller imports it.
      const [{ rest: core }, { rest: adminUnit }] = await Promise.all([
        import("@mountaya/client"),
        import("@mountaya/client/admin"),
      ]);
      const operation = core[input.operation] ?? adminUnit[input.operation];
      const { reads: asked } = fixtureBody.cases.find((kase) => kase.name === name).expect;
      const args = new Proxy(input.request === undefined ? {} : { body: input.request }, {
        get: (target, key) =>
          Object.hasOwn(target, key)
            ? target[key]
            : typeof key === "string" && key.endsWith("_id")
              ? "8f14e45f-ceea-467a-9575-3f1b1a2d9c47"
              : undefined,
      });

      expect(operation, `the generated method ${input.operation}`).toBeTypeOf("function");

      // A member is read off the answer by its pointer's tokens, each unescaped as RFC 6901
      // writes them, and written back as JSON as the method's caller would write it.
      const readAt = (answer, pointer) => {
        const found = pointer
          .split("/")
          .slice(1)
          .map((token) => token.replaceAll("~1", "/").replaceAll("~0", "~"))
          .reduce(
            (held, token) =>
              held !== null && typeof held === "object" && Object.hasOwn(held, token)
                ? held[token]
                : undefined,
            answer,
          );

        return found === undefined ? undefined : JSON.parse(JSON.stringify(found));
      };

      return operation(transport, args).then(
        (answer) => {
          // A body the case builds is what the request carried.
          if (input.request !== undefined) {
            expect(JSON.parse(sent[0].body), "the body the request carried").toStrictEqual(
              input.request,
            );
          }

          return {
            reads: Object.fromEntries(
              Object.keys(asked ?? {}).map((pointer) => [pointer, readAt(answer, pointer)]),
            ),
            refused: null,
          };
        },
        (error) => {
          // A refusal is local or it is not a refusal.
          expect(sent, "a refused call reached fetch").toStrictEqual([]);

          return { reads: null, refused: contractName(error) };
        },
      );
    }

    const calls = {
      data: () => runOperation(transport, input.operation, "query Conformance { conformance }", {}),
      rest: () =>
        transport.request({
          idempotent: true,
          method: "GET",
          operationId: "conformance",
          path: "/v1/conformance",
          surface: "rest",
        }),
    };

    return wordOf(calls, input.surface, "the surface")().then(
      (returned) => ({ refused: null, returned }),
      (error) => ({ refused: contractName(error), returned: null }),
    );
  },

  "transport.pagination.walk": async ({ fixtureBody, input }) => {
    // Through the published walk, over a listing that answers the pages the case scripts, each
    // under the cursor it is asked at. What comes back is what the walk sent and what it
    // answered.
    const { paginate } = await import("@mountaya/client");
    const pages = new Map(input.pages.map((page) => [page.cursor, page]));
    const caller = new AbortController();
    const cancelled = new Error("the caller cancelled");
    const requests = [];
    const unscripted = [];
    const operation = async ({ query }) => {
      const { cursor, limit, ...others } = query;
      const page = pages.get(cursor ?? null);

      requests.push({ cursor: cursor ?? null, limit, others });
      if (page === undefined) {
        unscripted.push(cursor);

        return { data: [], extensions: { metadata: { pagination: { limit, next_cursor: null } } } };
      }

      return {
        data: Array.from({ length: page.count }, (_, index) => page.from + index),
        extensions: { metadata: { pagination: { limit, next_cursor: page.next } } },
      };
    };
    const read = [];
    let outcome = "ended";

    try {
      for await (const row of paginate(
        operation,
        input.query === undefined ? {} : { query: input.query },
        { ...input.options, signal: caller.signal },
      )) {
        read.push(row);
        if (read.length === input.abortAfterRows) {
          caller.abort(cancelled);
        }
      }
    } catch (error) {
      outcome = error === cancelled ? "aborted" : contractName(error);
    }

    // A cursor no page names fails the case rather than being answered with an empty page.
    expect(unscripted, "a request at a cursor the case scripts no page for").toStrictEqual([]);
    // The fixture states the defaults it expects, so a language that reads them off the contract
    // and one that hard-codes them are held to the same numbers.
    if (input.options?.pageSize === undefined) {
      for (const { limit } of requests) {
        expect(limit, "the default page size").toBe(fixtureBody.defaults.pageSize);
      }
    }
    // A default ceiling of null is none: the walk reads the listing to its last page.
    if (input.options?.maxPages === undefined && fixtureBody.defaults.maxPages !== null) {
      expect(requests.length, "the default ceiling on requests").toBeLessThanOrEqual(
        fixtureBody.defaults.maxPages,
      );
    }
    // The ceiling is the contract's.
    if (input.options?.pageSize !== undefined && input.options.pageSize > 0) {
      expect(input.options.pageSize <= fixtureBody.constants.maxPageSize).toBe(
        outcome !== "ConfigurationError",
      );
    }

    // One value where every request agreed, which is the rule, and each request's own where
    // they did not, so a walk that changed its page size or dropped a filter midway reads as the
    // difference it is.
    const limits = [...new Set(requests.map(({ limit }) => limit))];
    const others = [...new Set(requests.map((request) => JSON.stringify(request.others)))];

    return {
      cursors: requests.map(({ cursor }) => cursor),
      limit: limits.length > 1 ? limits : (limits[0] ?? null),
      outcome,
      query:
        others.length > 1 ? others.map((text) => JSON.parse(text)) : JSON.parse(others[0] ?? "{}"),
      // The count where the rows are the listing's first, in order, and the rows themselves
      // where they are not.
      rows: read.every((row, index) => row === index) ? read.length : read,
    };
  },

  "transport.errors.ladder": async ({ input }) => {
    // Through a real failed request on both surfaces, never by naming a class here. A null
    // status is a request that never arrived, so the fetch fails rather than answering; every
    // other case answers the status with the envelope the fixture describes, or with the text
    // its `body` states in place of one, under a request id. The Data API is held to the same
    // answer, because it climbs the same ladder: a class of its own for every non-2xx would make
    // a 401 there something other than an authentication error.
    const { MountayaTransport } =
      await import("../../../packages/client/src/core/rules/transport.ts");
    const { runOperation } = await import("../../../packages/client/src/core/rules/graphql.ts");
    const { isMountayaApiError, isMountayaError, MountayaApiError } =
      await import("@mountaya/client");
    const requestId = "2c5ed6d8b8f7c706e9a0d5c5144ed90c";
    const transport = new MountayaTransport({
      baseUrls: { data: "https://data.test", rest: "https://api.test" },
      credential: { publishableKey: "pk_conformance", sessionToken: "sess_conformance" },
      fetch: async () => {
        if (input.status === null) {
          throw new TypeError("fetch failed");
        }

        if (input.body !== undefined) {
          return new Response(input.body, {
            headers: { "Content-Type": "text/html", "X-Request-Id": requestId },
            status: input.status,
          });
        }

        const errors =
          input.code === null ? [] : [{ extensions: { code: input.code }, message: "m" }];

        return new Response(JSON.stringify({ errors }), { status: input.status });
      },
      retry: { maxRetries: 0 },
    });

    // The class a failure raises is the answer, and what the ladder says of every class is held
    // beside it: an error is one of the family, a row that carries a status extends the base
    // and is an error the API answered, and it carries that status and the code that classified
    // it. A row with no status is neither, since no answer came. A name alone would pass an
    // implementation that raised the right word over the wrong error.
    const raised = (error) => {
      const answered = input.status !== null;

      expect(isMountayaError(error), "an error of the family").toBe(true);
      expect(isMountayaApiError(error), "an error the API answered").toBe(answered);
      expect(error instanceof MountayaApiError, "the base every status row extends").toBe(answered);
      if (answered) {
        expect(error.status, "the answer's own status").toBe(input.status);
        expect(error.code ?? null, "the classifying code").toBe(input.code);
      }
      // A body that does not decode is an answer all the same: the error names its request, and
      // carries the decoder's failure.
      if (input.body !== undefined) {
        expect(error.requestId, "the answer's request id").toBe(requestId);
        expect(error.cause, "the decoder's failure").toBeInstanceOf(Error);
      }

      return contractName(error);
    };
    const calls = {
      data: () => runOperation(transport, "conformance", "query Conformance { conformance }", {}),
      rest: () =>
        transport.request({
          idempotent: true,
          method: "GET",
          operationId: "conformance",
          path: "/v1/conformance",
          surface: "rest",
        }),
    };

    // A case that names a surface is a row one surface alone raises, the Data API's errors
    // under a success status: the other surface reads the same answer as a success.
    if (input.surface !== undefined) {
      return calls[input.surface]().then(() => "resolved", raised);
    }

    const rest = await calls.rest().then(() => "resolved", raised);
    const data = await calls.data().then(() => "resolved", raised);

    expect(data, "the Data API climbs the same ladder").toBe(rest);

    return rest;
  },

  "transport.errors.retry-after": async ({ input }) => {
    const { parseRetryAfter } = await import("../../../packages/client/src/core/rules/errors.ts");

    return parseRetryAfter(input.header, () => input.nowMs) ?? null;
  },

  "transport.errors.envelope": async ({ input }) => {
    // Through a failed request on both surfaces, as the ladder is run. The answer carries the
    // case's status, the `Retry-After` header it states and the members of its body, and a case
    // that states neither member is an answer with no body at all. It arrives at the instant
    // `answeredAtMs` names, where the case names one, on a clock that moves nothing else.
    const { MountayaTransport } =
      await import("../../../packages/client/src/core/rules/transport.ts");
    const { runOperation } = await import("../../../packages/client/src/core/rules/graphql.ts");
    const {
      answeredAtMs,
      declares = {},
      hasCode: asked,
      headers = {},
      status,
      surface,
      ...members
    } = input;
    const text = Object.keys(members).length === 0 ? "" : JSON.stringify(members);
    // What the case's operation declares of its credentials, each read as `transport.credentials`
    // reads it: `required` acts as the user its session token names, and an operation a secret
    // key authenticates is called with one.
    const actingUsers = { none: false, optional: false, required: true };
    const actsAsMember =
      declares.actingUser === undefined
        ? false
        : wordOf(actingUsers, declares.actingUser, "the acting user");
    const requiresSecretKey = declares.requiresSecretKey === true;

    expect(
      Object.keys(declares).filter((fact) => fact !== "actingUser" && fact !== "requiresSecretKey"),
      "a declaration this runner reads",
    ).toStrictEqual([]);

    const transport = new MountayaTransport({
      baseUrls: { data: "https://data.test", rest: "https://api.test" },
      credential: requiresSecretKey
        ? { secretKey: "sk_conformance" }
        : { publishableKey: "pk_conformance", sessionToken: "sess_conformance" },
      fetch: async () => new Response(text, { headers, status }),
      retry: { maxRetries: 0 },
    });
    // The sentence the message carries after the API's own words, and null where it names none.
    // The message opens on `conformance: <status> <code> <message>`, each part where the answer
    // carried it, with no status for a Data API failure under a success status, whose summary is
    // the client's own where no entry is there to read; the next step follows as a sentence of
    // its own, and the request id closes the message where the answer named one.
    const nextStepOf = (error) => {
      const [first] = error.errors;
      const underSuccess = contractName(error) === "DataError";
      const words = [
        underSuccess ? undefined : String(error.status),
        first?.extensions?.code,
        first?.message,
      ]
        .filter((part) => typeof part === "string" && part.trim() !== "")
        .map((part) => part.trim())
        .join(" ");
      const opening =
        words !== ""
          ? `conformance: ${words}`
          : underSuccess
            ? "conformance: the Data API returned an error"
            : "conformance";
      const closing = error.requestId === undefined ? "" : ` (request ${error.requestId})`;

      expect(error.message.startsWith(opening), `${error.message} opens on the API's words`).toBe(
        true,
      );
      expect(error.message.endsWith(closing), `${error.message} closes on its request`).toBe(true);

      const between = error.message.slice(opening.length, error.message.length - closing.length);
      if (between === "") {
        return null;
      }

      expect(between, "the next step is a sentence of its own").toMatch(/^\.? \S/);

      return between.replace(/^\.? /, "");
    };
    // What the error carries, an absence spelled as the fixture spells one. A case that lists codes
    // under `hasCode` asks the error for each, and the answer is the error's own `hasCode`, which
    // reads every entry rather than the first alone.
    const carried = (error) => ({
      class: contractName(error),
      code: error.code ?? null,
      errors: error.errors,
      ...(asked === undefined
        ? {}
        : { hasCode: Object.fromEntries(asked.map((code) => [code, error.hasCode(code)])) }),
      metadata: error.metadata ?? null,
      nextStep: nextStepOf(error),
      rateLimit: rateLimitOf(error.rateLimit),
      requestId: error.requestId ?? null,
      retryAfter: error.retryAfter ?? null,
      status: error.status,
    });

    const calls = {
      data: () =>
        runOperation(transport, "conformance", "query Conformance { conformance }", {}).then(
          () => "resolved",
          carried,
        ),
      rest: () =>
        transport
          .request({
            actsAsMember,
            idempotent: true,
            method: "GET",
            operationId: "conformance",
            path: "/v1/conformance",
            requiresSecretKey,
            surface: "rest",
          })
          .then(() => "resolved", carried),
    };

    if (answeredAtMs !== undefined) {
      vi.useFakeTimers({ now: answeredAtMs, toFake: ["Date"] });
    }

    try {
      // A case that names a surface is an answer one surface alone reads as a failure, the Data
      // API's errors under a success status: the other reads the same answer as a success. One
      // whose operation declares a credential fact is a Map Studio API operation's, since no Data
      // API operation acts as a member or takes a secret key.
      const alone = surface ?? (Object.keys(declares).length === 0 ? undefined : "rest");
      if (alone !== undefined) {
        return await wordOf(calls, alone, "the surface")();
      }

      const rest = await calls.rest();
      const data = await calls.data();

      expect(data, "the Data API reads the same envelope").toStrictEqual(rest);

      return rest;
    } finally {
      if (answeredAtMs !== undefined) {
        vi.useRealTimers();
      }
    }
  },

  "transport.errors.structural": async ({ input }) => {
    // The family as the package publishes it: the core's classes at the root, and the one a
    // refused webhook delivery throws in the admin unit, which publishes webhook receiving.
    const published = async () => ({
      ...(await import("@mountaya/client/admin")),
      ...(await import("@mountaya/client")),
    });
    const first = await published();

    // A second copy of the package: the same modules loaded again, so each class is another
    // constructor with the same shape, which is what a package resolved once as ESM and once as
    // CJS, or installed twice, hands over. A value of the family is built by that copy's class
    // and never by one of the copy whose predicates are asked, so the name it declares is what
    // they have to read. A case that names no type of the family is a plain record carrying
    // its `name` as written, or none.
    vi.resetModules();
    const second = await published();

    const { declares, ...members } = input;
    let value = members;
    if (declares !== undefined) {
      const Other = second[declaredName(declares)];
      expect(Other, `the second copy's ${declares}`).not.toBe(first[declaredName(declares)]);

      value =
        members.status === undefined
          ? new Other("from another copy")
          : new Other("from another copy", members.status, members.errors);
      expect(value).not.toBeInstanceOf(first[declaredName(declares)]);
    }

    const family = first.isMountayaError(value);

    return {
      api: first.isMountayaApiError(value),
      class: family ? contractName(value) : null,
      family,
    };
  },

  "transport.data.selection": async ({ input }) => {
    const { documentFor } = await import("../../../packages/client/src/core/rules/selection.ts");
    // The case writes the field tree as the contract's model writes an operation's `selection`,
    // an array of fields in the tree's order. The client's generated tree is an object keyed by
    // field, a leaf `true`, whose key order is the tree's: a field name never reads as an array
    // index, so the order the array gives is the order the object keeps.
    const treeOf = (fields) =>
      Object.fromEntries(
        fields.map(({ fields: beneath, name }) => [
          name,
          beneath === undefined ? true : treeOf(beneath),
        ]),
      );

    try {
      return documentFor(
        input.operation,
        input.inputType,
        treeOf(input.fields),
        "FULL",
        input.select ?? undefined,
      );
    } catch (error) {
      return { refused: contractName(error) };
    }
  },

  "transport.data.apq-digest": async ({ input }) => {
    const { hashDocument } = await import("../../../packages/client/src/core/rules/graphql.ts");

    // `undefined` where the runtime has no Web Crypto, which is a decline rather than a failure,
    // reported as itself so a platform without a digest fails the case by name.
    return (await hashDocument(input.document)) ?? null;
  },

  "transport.data.apq-refusal": async ({ fixtureBody, input, name }) => {
    // Through two operations on one transport, the first answered as the case says. An
    // operation probes with the digest and no document, and what the client sends after the
    // answer is how it read it: the document beside the digest is a registration, the document
    // alone is the protocol given up, and no second request is an answer it took as final. The
    // operation after it shows how long that reading lasts.
    const { MountayaTransport } =
      await import("../../../packages/client/src/core/rules/transport.ts");
    const { runOperation } = await import("../../../packages/client/src/core/rules/graphql.ts");
    const success = { data: { conformance: true } };
    const probed = { digest: true, document: false };
    const documentAlone = { digest: false, document: true };

    // What the next operation sends first under a scope the fixture states. A scope this runner
    // does not know fails the case.
    const firstRequestUnder = (scope) => {
      const known = {
        "dropped-not-remembered": probed,
        "transport-lifetime": documentAlone,
      };

      expect(Object.keys(known), "a scope this runner reads").toContain(scope);

      return known[scope];
    };

    // The status the first answer carries, 200 where the case states none: the Data API answers
    // a declined protocol with a 422, whose refusal is read before the status makes it a failure.
    const status = input.status ?? 200;

    // A transport whose first request is answered with `first` under `firstStatus`, the one
    // after it with `second` where there is one, and every later one with a success, recording
    // what each request carried. Every operation on it sends `document`.
    const answering = (
      first,
      document = "query Conformance { conformance }",
      firstStatus = status,
      second = undefined,
    ) => {
      const sent = [];
      const transport = new MountayaTransport({
        baseUrls: { data: "https://data.test" },
        credential: { publishableKey: "pk_conformance", sessionToken: "sess_conformance" },
        fetch: async (_url, init) => {
          const body = JSON.parse(init.body);

          sent.push({
            digest: body.extensions?.persistedQuery !== undefined,
            document: body.query !== undefined,
          });

          const answer =
            sent.length === 1
              ? first
              : sent.length === 2 && second !== undefined
                ? second
                : success;

          return new Response(JSON.stringify(answer), {
            status: sent.length === 1 ? firstStatus : 200,
          });
        },
        retry: { maxRetries: 0 },
      });
      const operate = () =>
        runOperation(transport, "conformance", document, {}).then(() => "answered", contractName);

      return { operate, sent };
    };

    const first = input.errors.length === 0 ? { ...success, errors: [] } : { errors: input.errors };
    // What an answer the client reads no refusal in settles as, by its status: under a 200 an
    // error where it carried one, and under a 422, which no class of the ladder names, the base.
    const unreadUnder = {
      200: input.errors.length === 0 ? "answered" : "DataError",
      422: "ApiError",
    };
    const unread = wordOf(unreadUnder, String(status), "the status");
    let refusal = null;
    let next;

    expect([undefined, "rejected"], "a digest this runner reads").toContain(input.digest);

    if (input.digest === "rejected") {
      // A rejected digest is one whose computation failed, so the computation is what fails
      // here, once. A digest is kept by its document for the whole process, which is why this
      // document carries the case's name: no other case hashes it, so the first digest asked
      // for under the spy is its own.
      const { operate, sent } = answering(first, `query Conformance { conformance } # ${name}`);
      const digest = vi.spyOn(globalThis.crypto.subtle, "digest");

      digest.mockRejectedValueOnce(new Error("the digest could not be computed"));

      try {
        // The operation goes out with its document and no digest, and is read as any answer
        // to a document is.
        expect(await operate(), "an operation whose digest failed").toBe(unread);
        expect(digest, "the digest the operation asked for").toHaveBeenCalledTimes(1);
        expect(sent, "an operation whose digest failed sends its document alone").toStrictEqual([
          documentAlone,
        ]);

        sent.length = 0;
        await operate();
        [next] = sent;
      } finally {
        digest.mockRestore();
      }

      // How long the failure lasts, as the fixture states it: an SDK that remembers it sends
      // the document alone for as long as it holds that document.
      expect(next, "the next operation, after a rejected digest").toStrictEqual(
        firstRequestUnder(fixtureBody.constants.rejectedDigestScope),
      );
    } else {
      // Where the case names a registration, the first answer asks for the document, and the
      // registration, the document sent beside its digest, is answered with those errors under a
      // 200: its meaning is then read, as the first answer's is, off what the client sends after
      // it, and an answer it reads nothing in settles the call as its failure.
      const registration =
        input.registration === undefined ? undefined : { errors: input.registration };
      const { operate, sent } = answering(first, undefined, status, registration);
      const outcome = await operate();
      const [probe, ...afterProbe] = sent;

      expect(probe, "an operation probes with the digest and no document").toStrictEqual(probed);

      if (registration !== undefined) {
        const [registered] = afterProbe;

        expect(registered, "the request the first answer asks for is a registration").toStrictEqual(
          { digest: true, document: true },
        );
      }

      const [followUp, ...surplus] = registration === undefined ? afterProbe : afterProbe.slice(1);

      expect(surplus, "one request follows a refusal, and no more").toStrictEqual([]);

      refusal = followUp === undefined ? null : followUp.digest ? "register" : "unsupported";

      if (refusal === null) {
        // Anything else reaches the caller untouched: a registration's answer as a failure the
        // Data API reported under its 200.
        expect(outcome).toBe(registration === undefined ? unread : "DataError");
      } else {
        expect(followUp.document, "the request after a refusal carries the document").toBe(true);
        expect(outcome).toBe("answered");
      }

      sent.length = 0;
      await operate();
      [next] = sent;

      // How long the reading lasts, by what the next operation on the same transport sends
      // first: a declined protocol for as long as the fixture says, and any other answer not at
      // all, a digest the server asked to have registered included.
      expect(next, `the next operation, after ${refusal ?? "no refusal"}`).toStrictEqual(
        refusal === "unsupported"
          ? firstRequestUnder(fixtureBody.constants.unsupportedScope)
          : probed,
      );
    }

    // A lifetime is one transport's: another client, pointed at another server, still probes.
    const other = answering(success, undefined, 200);

    await other.operate();
    expect(other.sent, "a second transport is unaffected").toStrictEqual([probed]);
    expect([undefined, "next-call"], "an ask this runner answers").toContain(input.ask);

    return input.ask === "next-call"
      ? { sendsDigest: next.digest, sendsDocument: next.document }
      : refusal;
  },

  "transport.browser.secret-key": async ({ input }) => {
    const { MountayaTransport } =
      await import("../../../packages/client/src/core/rules/transport.ts");

    // The guard reads `globalThis`, deliberately, so that it stays a runtime question in every
    // bundler, which is also what lets this case state the runtime instead of mocking a module.
    const had = "window" in globalThis;
    if (input.browserGlobals) {
      globalThis.window = {};
      globalThis.document = {};
    }

    try {
      // Construction is the rule's own moment, so it is what is driven: a client built with a
      // secret key where a browser is present is refused before it exists.
      new MountayaTransport({ credential: input.credential });

      return { refused: null };
    } catch (error) {
      return { refused: contractName(error) };
    } finally {
      if (input.browserGlobals && !had) {
        delete globalThis.window;
        delete globalThis.document;
      }
    }
  },

  "transport.retry.eligibility": async ({ input }) => {
    // Through the transport's own loop: the request fails `attempt + 1` times the way the case
    // says (the status, or no response at all) and then succeeds, so the answer is whether the
    // loop sent it again after the failure at `attempt`. The policy the loop reads is the case's
    // own ceiling with no delay of its own between attempts, and the operation declares its
    // idempotence as the case does. A failed answer carries the `Retry-After` the case names, on
    // a clock the case controls, so a wait the loop does sit out costs the suite nothing.
    const { MountayaTransport } =
      await import("../../../packages/client/src/core/rules/transport.ts");

    vi.useFakeTimers();

    try {
      let calls = 0;
      const headers =
        input.retryAfterHeader === undefined ? {} : { "Retry-After": input.retryAfterHeader };
      const transport = new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential: { publishableKey: "pk_conformance" },
        fetch: async () => {
          calls += 1;

          if (calls > input.attempt + 1) {
            return new Response("{}", { status: 200 });
          }

          if (input.status === undefined) {
            throw new TypeError("fetch failed");
          }

          return answerOf(input.status, { code: input.code, headers });
        },
        retry: { baseDelayMs: 0, maxRetries: input.maxRetries },
      });

      // The method is never what decides, so it is the one that asks nothing else of the
      // credential; the idempotence is declared, as a generated operation declares it, and a
      // keyed request declares the header and carries the key a write that declares it carries.
      const settled = transport
        .requestRaw({
          idempotencyKey: input.keyed ? "conformance-key" : undefined,
          idempotent: input.idempotent,
          method: "GET",
          operationId: "conformance",
          path: "/v1/conformance",
          surface: "rest",
          takesIdempotencyKey: input.keyed,
        })
        .catch(() => undefined);

      await vi.runAllTimersAsync();
      await settled;

      return calls > input.attempt + 1;
    } finally {
      vi.useRealTimers();
    }
  },

  "transport.retry.backoff": async ({ fixtureBody, input }) => {
    const { MountayaTransport } =
      await import("../../../packages/client/src/core/rules/transport.ts");
    const { defaultRetry } = await import("../../../packages/client/src/core/rules/retry.ts");

    // The fixture states the defaults a client takes when it names no policy, so a language that
    // reads them off the contract and one that hard-codes them are held to the same numbers.
    expect(defaultRetry, "the default retry policy").toStrictEqual(fixtureBody.defaults);

    // Through the transport's own loop, on a clock and a draw the case controls. Every attempt
    // up to the case's is answered 429, which is always repeated, and the case's own carries
    // the `Retry-After` it names, the seconds or the date, the clock reading `answeredAtMs` as
    // that answer arrives where the case states it. The wait is the one the loop asks its timer
    // for between that attempt and the one after it, which a fake clock fires on the whole
    // millisecond and so cannot measure to the fraction a draw keeps; the clock is held to it
    // within that millisecond. A loop that sends no next attempt did not wait at all, which a
    // fixture spells as null: the rule called apart from the loop would say how long a wait is
    // and never that the loop takes it.
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(input.random);

    const sentAt = [];
    // Each timer that fires, with how long it was asked for and how many attempts had gone out.
    const fired = [];
    // Wrapped by hand rather than spied on: a spy is restored again after the case, by which
    // time the real timers are back, and it would put the fake one in their place.
    const faked = globalThis.setTimeout;
    globalThis.setTimeout = (callback, delay, ...rest) =>
      faked(
        (...given) => {
          fired.push({ delay, sent: sentAt.length });
          callback(...given);
        },
        delay,
        ...rest,
      );

    try {
      const retryAfter =
        input.retryAfter !== undefined
          ? input.retryAfter
          : input.retryAfterSeconds === undefined
            ? undefined
            : String(input.retryAfterSeconds);
      const transport = new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential: { publishableKey: "pk_conformance" },
        fetch: async () => {
          const attempt = sentAt.length;

          if (attempt === input.attempt && input.answeredAtMs !== undefined) {
            vi.setSystemTime(input.answeredAtMs);
          }

          sentAt.push(Date.now());

          if (attempt > input.attempt) {
            return new Response("{}", { status: 200 });
          }

          const headers =
            attempt === input.attempt && retryAfter !== undefined
              ? { "Retry-After": retryAfter }
              : {};

          return new Response("{}", { headers, status: 429 });
        },
        retry: {
          baseDelayMs: input.baseDelayMs,
          maxDelayMs: input.maxDelayMs,
          maxRetries: input.attempt + 1,
          ...(input.maxWaitMs === undefined ? {} : { maxWaitMs: input.maxWaitMs }),
        },
      });
      const settled = transport
        .requestRaw({
          idempotent: true,
          method: "GET",
          operationId: "conformance",
          path: "/v1/conformance",
          surface: "rest",
        })
        .catch(() => undefined);

      await vi.runAllTimersAsync();
      await settled;

      const [answeredAt, repeatedAt] = sentAt.slice(input.attempt);

      if (repeatedAt === undefined) {
        return null;
      }

      // The one timer that fires after the case's attempt is answered and before the next goes
      // out is the wait the loop took.
      const waits = fired.filter(({ sent }) => sent === input.attempt + 1);

      expect(waits, "the loop waits once between the two attempts").toHaveLength(1);

      const [{ delay }] = waits;

      expect(
        Math.abs(repeatedAt - answeredAt - delay),
        "the clock moves by the wait the loop asked for",
      ).toBeLessThan(1);

      return delay;
    } finally {
      // The fake goes back first, which the real timers then replace.
      globalThis.setTimeout = faked;
      vi.useRealTimers();
    }
  },

  "transport.retry.interruptible": async ({ input }) => {
    const { sleep } = await import("../../../packages/client/src/core/rules/retry.ts");

    // A real timer rather than a fake one, because what is under test is precisely that the
    // wait is abandoned rather than served. The abort cases ask for ten seconds and are expected
    // to settle immediately, so the assertion has the whole delay as its margin.
    //
    // The runtime schedules a timer on a millisecond clock it truncates, so a timer can fire up
    // to one millisecond before its delay has elapsed on a finer clock: measured, one five-
    // millisecond wait in four hundred settles after 4.1 ms. A settle within that millisecond is
    // the delay served, and anything earlier is not.
    const clockMs = 1;
    const controller = new AbortController();
    const cancel = () => controller.abort(new Error("the caller cancelled"));
    // What each word of `abort` does to the wait: whether the wait is handed the signal, when
    // the signal aborts, and whether the wait is abandoned for it. `never` is a signal nobody
    // aborts, `none` is no signal at all.
    const aborts = {
      before: { abandons: true, arm: cancel, signalled: true },
      during: { abandons: true, arm: () => setTimeout(cancel, 0), signalled: true },
      never: { abandons: false, arm: () => {}, signalled: true },
      none: { abandons: false, arm: () => {}, signalled: false },
    };
    const abort = wordOf(aborts, input.abort, "the abort");
    abort.arm();

    const started = performance.now();
    const signal = abort.signalled ? controller.signal : undefined;
    const settledEarly = () => performance.now() - started < input.delayMs - clockMs;

    // An abandoned wait settles at once. One still standing after this long is a wait being
    // served, and the case answers that and fails on its own comparison: waited out, it would
    // end on the suite's timeout with nothing said of the rule.
    const standingAfterMs = 250;
    const standing = Symbol("the wait is still standing");
    let watch;
    const waits = [sleep(input.delayMs, signal)];
    if (abort.abandons) {
      waits.push(
        new Promise((resolve) => {
          watch = setTimeout(() => resolve(standing), standingAfterMs);
        }),
      );
    }

    try {
      const settled = await Promise.race(waits);

      return {
        outcome: settled === standing ? "standing" : "resolved",
        reasonIsAbortReason: false,
        settledBeforeDelayElapsed: settledEarly(),
      };
    } catch (reason) {
      return {
        outcome: "rejected",
        reasonIsAbortReason: reason === controller.signal.reason,
        settledBeforeDelayElapsed: settledEarly(),
      };
    } finally {
      clearTimeout(watch);
    }
  },

  "transport.retry.timeout": async ({ fixtureBody, input }) => {
    // Through the transport's own loop, on a clock the case controls: the request is never
    // answered, or answered when the case says, and the time the call settles at is the budgets
    // it spent, since the policy puts no delay between attempts. A case that names no budget
    // builds the client with none, so the default is what is measured.
    const { MountayaTransport } =
      await import("../../../packages/client/src/core/rules/transport.ts");

    vi.useFakeTimers();

    try {
      const started = Date.now();
      const caller = new AbortController();
      const cancelled = new Error("the caller cancelled");
      let attempts = 0;
      const transport = new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential: { publishableKey: "pk_conformance" },
        fetch: (_url, init) => {
          attempts += 1;

          return input.answersAfterMs === undefined
            ? pendingUntilAborted(init.signal)
            : new Promise((resolve) => {
                setTimeout(
                  () => resolve(new Response("{}", { status: 200 })),
                  input.answersAfterMs,
                );
              });
        },
        retry: { baseDelayMs: 0, maxRetries: input.maxRetries },
        ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }),
      });

      if (input.abortAfterMs !== undefined) {
        setTimeout(() => caller.abort(cancelled), input.abortAfterMs);
      }

      const settled = transport
        .requestRaw({
          idempotencyKey: input.keyed ? "conformance-key" : undefined,
          idempotent: input.idempotent,
          method: "GET",
          operationId: "conformance",
          path: "/v1/conformance",
          signal: caller.signal,
          surface: "rest",
          takesIdempotencyKey: input.keyed,
        })
        .then(
          () => "answered",
          (error) => (error === cancelled ? "aborted" : contractName(error)),
        )
        .then((outcome) => ({ attempts, elapsedMs: Date.now() - started, outcome }));

      await vi.runAllTimersAsync();

      const result = await settled;

      // The fixture states the default it expects, so a language that reads it off the contract
      // and one that hard-codes it are held to the same number.
      if (input.timeoutMs === undefined && result.outcome !== "answered") {
        expect(result.elapsedMs / result.attempts, "the default budget").toBe(
          fixtureBody.defaults.timeoutMs,
        );
      }

      return result;
    } finally {
      vi.useRealTimers();
    }
  },

  "transport.timeout.budget": async ({ fixtureBody, input }) => {
    // Through the transport's own loop, on a clock the case controls: one attempt that is never
    // answered, under the budgets the case states, and the time it settles at is the attempt's
    // budget. A client the case names no budget for takes the default the fixture states.
    const { MountayaTransport } =
      await import("../../../packages/client/src/core/rules/transport.ts");

    vi.useFakeTimers({ now: 0 });

    try {
      // A budget no attempt fits is refused where it is given, before any request: the client's
      // when it is built, and the call's when it is made.
      let sent = 0;
      let transport;
      try {
        transport = new MountayaTransport({
          baseUrls: { rest: "https://api.test" },
          credential: { publishableKey: "pk_conformance" },
          fetch: (_url, init) => {
            sent += 1;

            return pendingUntilAborted(init.signal);
          },
          retry: { maxRetries: 0 },
          ...(input.clientTimeoutMs === undefined ? {} : { timeoutMs: input.clientTimeoutMs }),
        });
      } catch (error) {
        return { refused: contractName(error) };
      }

      let refusal;
      const settled = transport
        .requestRaw({
          idempotent: true,
          method: "GET",
          operationId: "conformance",
          path: "/v1/conformance",
          serverBudgetMs: input.serverBudgetMs,
          surface: "rest",
          timeoutMs: input.callTimeoutMs,
        })
        .then(
          () => "answered",
          (error) => {
            if (contractName(error) === "ConfigurationError") {
              refusal = error;
            }

            return contractName(error);
          },
        )
        .then((outcome) => ({ elapsedMs: Date.now(), outcome }));

      await vi.runAllTimersAsync();
      const { elapsedMs, outcome } = await settled;

      if (refusal !== undefined) {
        expect(sent, "a refused budget sends no request").toBe(0);

        return { refused: outcome };
      }

      expect(outcome, "an attempt that exhausts its budget").toBe("ConnectionError");
      // The default the fixture states is the one a client takes, and the margin is the one the
      // fixture names, read back off a case that states a declared budget alone.
      if (input.clientTimeoutMs === undefined && input.serverBudgetMs === undefined) {
        expect(elapsedMs, "the default budget").toBe(fixtureBody.defaults.clientTimeoutMs);
      }
      if (
        input.callTimeoutMs === undefined &&
        input.serverBudgetMs !== undefined &&
        (input.clientTimeoutMs ?? fixtureBody.defaults.clientTimeoutMs) <
          input.serverBudgetMs + fixtureBody.constants.marginMs
      ) {
        expect(elapsedMs - input.serverBudgetMs, "the margin").toBe(fixtureBody.constants.marginMs);
      }

      return elapsedMs;
    } finally {
      vi.useRealTimers();
    }
  },

  "transport.idempotency.answer-unavailable": async ({ input }) => {
    // Through the transport's own loop, on a clock and a draw the case controls: a write that
    // declares the key and sends one, every attempt of which is answered with the case's 409, so
    // `attempts` is whether the loop asked again and the error is the one the call raises. The
    // policy allows two attempts after the first and waits no time of its own, within the budget
    // the case names, or the default where it names none.
    const { MountayaTransport } =
      await import("../../../packages/client/src/core/rules/transport.ts");
    const { MountayaConflictError, MountayaIdempotentAnswerUnavailableError } =
      await import("../../../packages/client/src/core/rules/errors.ts");

    vi.useFakeTimers({ now: 0 });
    if (input.random !== undefined) {
      vi.spyOn(Math, "random").mockReturnValue(input.random);
    }

    try {
      let attempts = 0;
      const headers =
        input.retryAfterHeader === undefined ? {} : { "Retry-After": input.retryAfterHeader };
      const transport = new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential: { publishableKey: "pk_conformance", sessionToken: "sess_conformance" },
        fetch: async () => {
          attempts += 1;

          return new Response(
            JSON.stringify({
              errors: [{ extensions: { code: input.code }, message: "m" }],
              ...(input.metadata === null ? {} : { extensions: { metadata: input.metadata } }),
            }),
            { headers: { "Content-Type": "application/json", ...headers }, status: 409 },
          );
        },
        retry: {
          baseDelayMs: 0,
          maxRetries: 2,
          ...(input.maxWaitMs === undefined ? {} : { maxWaitMs: input.maxWaitMs }),
        },
      });

      const settled = transport
        .request({
          idempotencyKey: "conformance-key",
          idempotent: false,
          method: "POST",
          operationId: "conformance",
          path: "/v1/conformance",
          surface: "rest",
          takesIdempotencyKey: true,
        })
        .then(
          () => undefined,
          (error) => error,
        );
      await vi.runAllTimersAsync();
      const error = await settled;

      expect(error, "the call settles with an error").toBeDefined();

      // What the error carries of the first answer, an absence spelled as the fixture spells one.
      return {
        answer:
          error instanceof MountayaIdempotentAnswerUnavailableError
            ? {
                etag: error.answer.etag ?? null,
                location: error.answer.location ?? null,
                status: error.answer.status ?? null,
              }
            : null,
        attempts,
        class: contractName(error),
        conflict: error instanceof MountayaConflictError,
      };
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  },

  "transport.idempotency.key-in-use": async ({ fixtureBody, input }) => {
    // Through the transport's own loop, on a clock and a draw the case controls: a write that
    // sends the fixture's key, answered with a key in use as many times as the case says, and
    // then answered. The time each attempt leaves at is what the waits are read from.
    const { MountayaTransport } =
      await import("../../../packages/client/src/core/rules/transport.ts");
    const { MountayaConflictError } =
      await import("../../../packages/client/src/core/rules/errors.ts");

    vi.useFakeTimers({ now: 0 });
    vi.spyOn(Math, "random").mockReturnValue(input.random);

    try {
      const sentAt = [];
      const keys = [];
      const inUse = input.inUse ?? Number.POSITIVE_INFINITY;
      const headers =
        input.retryAfterHeader === undefined ? {} : { "Retry-After": input.retryAfterHeader };
      const transport = new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential: { publishableKey: "pk_conformance", sessionToken: "sess_conformance" },
        fetch: async (_url, init) => {
          sentAt.push(Date.now());
          keys.push(new Headers(init.headers).get("Idempotency-Key"));

          if (sentAt.length > inUse) {
            return new Response(JSON.stringify({ data: null }), { status: 201 });
          }

          return new Response(
            JSON.stringify({
              errors: [{ extensions: { code: "IDEMPOTENCY_KEY_IN_USE" }, message: "m" }],
            }),
            { headers: { "Content-Type": "application/json", ...headers }, status: 409 },
          );
        },
        retry: { baseDelayMs: 0, maxRetries: input.maxRetries, maxWaitMs: input.maxWaitMs },
      });

      const settled = transport
        .request({
          idempotencyKey: fixtureBody.constants.idempotencyKey,
          idempotent: false,
          method: "POST",
          operationId: "conformance",
          path: "/v1/conformance",
          surface: "rest",
          takesIdempotencyKey: true,
        })
        .then(
          () => null,
          (error) => error,
        );
      await vi.runAllTimersAsync();
      const error = await settled;

      // Every repeat asks about the same key, the one the first attempt carried.
      expect(new Set(keys), "the key every attempt sent").toStrictEqual(
        new Set([fixtureBody.constants.idempotencyKey]),
      );
      if (error !== null) {
        expect(error instanceof MountayaConflictError, "a 409 is a conflict").toBe(true);
      }

      return {
        attempts: sentAt.length,
        class: error === null ? null : contractName(error),
        idempotencyKey: error?.idempotencyKey ?? null,
        waitsMs: sentAt.slice(1).map((at, index) => at - sentAt[index]),
      };
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  },

  "transport.errors.idempotency-key": async ({ input }) => {
    // Through the transport's own loop: a call whose every attempt fails as the case says,
    // under a policy that waits no time of its own, and the key the error it raises carries. A
    // key the client drew is the one every attempt sent, which the case spells `drawn`, and where
    // no attempt left, the one the runtime's random source answered the call's draw with.
    const { MountayaTransport } =
      await import("../../../packages/client/src/core/rules/transport.ts");
    // The credential a call refused before its first attempt holds, by the word its failure
    // names: a session token read for that attempt with the wrong prefix, or a source that
    // reports a token on its way and never hands one over, so the attempt's budget ends the wait.
    const refusing = {
      credential: { publishableKey: "pk_conformance", sessionToken: () => "tok_conformance" },
      "first-token": {
        publishableKey: "pk_conformance",
        sessionToken: {
          getSnapshot: () => ({ error: undefined, isLoading: true, token: undefined }),
          subscribe: () => () => {},
        },
      },
    };
    const { before } = input.failure;
    const credential =
      before === undefined
        ? { publishableKey: "pk_conformance", sessionToken: "sess_conformance" }
        : wordOf(refusing, before, "the failure");

    vi.useFakeTimers({ now: 0 });
    if (input.randomSource === false) {
      vi.stubGlobal("crypto", undefined);
    }

    // Every key the runtime's random source answers, in order.
    const draws = [];
    const randomUUID = globalThis.crypto?.randomUUID.bind(globalThis.crypto);
    const source =
      randomUUID === undefined
        ? undefined
        : vi.spyOn(globalThis.crypto, "randomUUID").mockImplementation(() => {
            const key = randomUUID();
            draws.push(key);

            return key;
          });

    try {
      const keys = [];
      const transport = new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential,
        fetch: async (_url, init) => {
          keys.push(new Headers(init.headers).get("Idempotency-Key"));

          if (input.failure.status === null) {
            throw new TypeError("fetch failed");
          }

          return answerOf(input.failure.status, { code: input.failure.code });
        },
        retry: { baseDelayMs: 0, maxRetries: 2 },
      });

      const settled = transport
        .request({
          idempotencyKey: input.idempotencyKey,
          idempotent: input.idempotent,
          method: input.method,
          operationId: "conformance",
          path: "/v1/conformance",
          surface: "rest",
          takesIdempotencyKey: input.declaresKey,
        })
        .then(
          () => null,
          (error) => error,
        );
      await vi.runAllTimersAsync();
      const error = await settled;

      expect(error, "the call settles with an error").not.toBeNull();
      if (before === undefined) {
        // One key for the whole call, or none on every attempt.
        expect(new Set(keys).size, "the keys the attempts sent").toBe(1);
      } else {
        expect(keys, "a call refused before its first attempt sends nothing").toStrictEqual([]);
      }

      // A key the client drew came from the random source, once for the call, and is the one
      // every attempt sent where an attempt left.
      const carried = error.idempotencyKey ?? null;
      const drawn =
        carried !== null &&
        carried !== input.idempotencyKey &&
        draws.length === 1 &&
        draws[0] === carried &&
        (before !== undefined || carried === keys[0]);

      return { class: contractName(error), idempotencyKey: drawn ? "drawn" : carried };
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
      source?.mockRestore();
    }
  },

  "transport.idempotency.key": async ({ fixtureBody, input }) => {
    // Through the transport's own loop, on a clock the case controls: each call fails its first
    // attempts as the case says and is then answered, and what is compared is the key each
    // attempt sent. A key the client drew is labelled by the order it was first seen in.
    const { MountayaTransport } =
      await import("../../../packages/client/src/core/rules/transport.ts");
    const drawn = new RegExp(fixtureBody.constants.drawnKeyPattern);

    vi.useFakeTimers({ now: 0 });
    if (input.randomSource === false) {
      vi.stubGlobal("crypto", undefined);
    }

    try {
      const keys = [];
      let failures = [];
      const transport = new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential: { publishableKey: "pk_conformance", sessionToken: "sess_conformance" },
        fetch: async (_url, init) => {
          keys.push(new Headers(init.headers).get("Idempotency-Key"));

          const failure = failures.shift();
          if (failure === undefined) {
            return answerOf(200);
          }

          if (failure.status === null) {
            throw new TypeError("fetch failed");
          }

          return answerOf(failure.status, {
            code: failure.code,
            headers:
              failure.retryAfterHeader === undefined
                ? {}
                : { "Retry-After": failure.retryAfterHeader },
          });
        },
        retry: { baseDelayMs: 0, maxRetries: 2 },
      });

      let refused = null;
      for (let call = 0; call < input.calls && refused === null; call += 1) {
        failures = [...input.failures];
        const settled = transport
          .requestRaw({
            idempotencyKey: input.idempotencyKey,
            idempotent: input.idempotent,
            method: input.method,
            operationId: "conformance",
            path: "/v1/conformance",
            surface: "rest",
            takesIdempotencyKey: input.declaresKey,
          })
          .then(
            () => null,
            (error) => contractName(error),
          );
        await vi.runAllTimersAsync();
        refused = await settled;
      }

      // A key the caller passed is written as given; one the client drew is a version 4 UUID,
      // labelled in the order it first appeared.
      const labels = new Map();

      return {
        keys: keys.map((key) => {
          if (key === null || key === input.idempotencyKey) {
            return key;
          }

          expect(key, "a key the client drew").toMatch(drawn);
          if (!labels.has(key)) {
            labels.set(key, `k${labels.size + 1}`);
          }

          return labels.get(key);
        }),
        refused,
      };
    } finally {
      vi.useRealTimers();
    }
  },

  "transport.conditional.if-match": async ({ input }) => {
    // Through the request a generated conditional write makes, on a client that may have read
    // the resource's tag before, each attempt answered as the case says.
    const { MountayaTransport } =
      await import("../../../packages/client/src/core/rules/transport.ts");

    vi.useFakeTimers({ now: 0 });

    try {
      const answers = [...input.answers];
      const sent = [];
      let writing = false;
      const transport = new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential: { publishableKey: "pk_conformance", sessionToken: "sess_conformance" },
        fetch: async (_url, init) => {
          if (!writing) {
            // The read before the write: the resource as the API answers it, its tag beside it.
            return new Response(JSON.stringify({ data: { etag: input.seenEtag } }), {
              headers: { "Content-Type": "application/json", ETag: input.seenEtag },
              status: 200,
            });
          }

          sent.push(new Headers(init.headers).get("If-Match"));

          return answerOf(answers.shift() ?? 200);
        },
        retry: { baseDelayMs: 0, maxRetries: 2 },
      });

      if (input.seenEtag !== undefined) {
        await transport.request({
          idempotent: true,
          method: "GET",
          operationId: "conformance",
          path: "/v1/conformance",
          surface: "rest",
        });
      }

      writing = true;
      const settled = transport
        .request({
          idempotent: true,
          ...(input.declaresIfMatch ? { ifMatch: input.ifMatch } : {}),
          method: input.method,
          operationId: "conformance",
          path: "/v1/conformance",
          surface: "rest",
          takesIdempotencyKey: true,
        })
        .then(
          () => "answered",
          (error) => contractName(error),
        );
      await vi.runAllTimersAsync();

      return { attempts: sent.length, ifMatch: sent, outcome: await settled };
    } finally {
      vi.useRealTimers();
    }
  },

  "transport.ratelimit.parse": async ({ input }) => {
    // Where a caller meets the state: the client's `onResponse` hook for an answer that
    // succeeded, and the error an answer of the case's status raises. One parse feeds both.
    const { MountayaTransport } =
      await import("../../../packages/client/src/core/rules/transport.ts");
    const asks = {
      error: async () => {
        const transport = new MountayaTransport({
          baseUrls: { tiles: "https://tiles.test" },
          credential: { publishableKey: "pk_conformance" },
          fetch: async () => answerOf(input.status, { headers: input.headers }),
          retry: { maxRetries: 0 },
        });
        const error = await transport
          .request({
            idempotent: true,
            method: "GET",
            operationId: "conformance",
            path: "/v1/conformance",
            surface: "tiles",
          })
          .then(
            () => undefined,
            (failure) => failure,
          );

        expect(error?.status, "the error the answer raises").toBe(input.status);

        return error.rateLimit;
      },
      response: async () => {
        const reports = [];
        const transport = new MountayaTransport({
          baseUrls: { tiles: "https://tiles.test" },
          credential: { publishableKey: "pk_conformance" },
          fetch: async () => answerOf(200, { headers: input.headers }),
          onResponse: (report) => {
            reports.push(report);
          },
        });

        await transport.request({
          idempotent: true,
          method: "GET",
          operationId: "conformance",
          path: "/v1/conformance",
          surface: "tiles",
        });
        expect(reports, "one report for the one answer").toHaveLength(1);

        return reports[0].rateLimit;
      },
    };

    return rateLimitOf(await wordOf(asks, input.ask, "the ask")());
  },

  "transport.errors.request-id": async ({ input }) => {
    // Through the call each surface makes, answered as the case scripts, with the client's
    // `onResponse` hook recording every attempt an answer came back to.
    const { MountayaTransport } =
      await import("../../../packages/client/src/core/rules/transport.ts");
    const { runOperation } = await import("../../../packages/client/src/core/rules/graphql.ts");
    const events = await import("@mountaya/client/events");
    const answers = [...input.answers];
    const reported = [];
    const transport = new MountayaTransport({
      baseUrls: { data: "https://data.test", rest: "https://api.test" },
      credential: streamCredential,
      fetch: async () => {
        const answer = answers.shift();
        if (answer === undefined || answer.status === null) {
          throw new TypeError("fetch failed");
        }

        const headers = answer.requestId === undefined ? {} : { "X-Request-Id": answer.requestId };
        if (answer.code === undefined) {
          return new Response(JSON.stringify({ data: { conformance: true } }), {
            headers: { "Content-Type": "application/json", ...headers },
            status: answer.status,
          });
        }

        return answerOf(answer.status, { code: answer.code, headers });
      },
      onResponse: ({ attempt, requestId, status }) => {
        reported.push({ attempt, requestId: requestId ?? null, status });
      },
      retry: { baseDelayMs: 0, maxRetries: 2 },
    });
    const calls = {
      data: () => runOperation(transport, "conformance", "query Conformance { conformance }", {}),
      rest: () =>
        transport.request({
          idempotent: true,
          method: "GET",
          operationId: "conformance",
          path: "/v1/conformance",
          surface: "rest",
        }),
      stream: () =>
        new Promise((resolve, reject) => {
          events
            .createCollabTransport(transport)
            .subscribeEditor(
              { id: "8f14e45f-ceea-467a-9575-3f1b1a2d9c47", kind: "itineraries" },
              { onClose: resolve, onError: reject, onFrame: () => undefined },
            );
        }),
    };
    const error = await wordOf(calls, input.surface, "the surface")().then(
      () => null,
      (failure) => ({ class: contractName(failure), requestId: failure.requestId ?? null }),
    );

    return { error, reported };
  },

  "transport.session.refresh": async ({ fixtureBody, input, name }) => {
    const { MAX_TIMER_MS, MIN_TIMER_MS, REFRESH_MARGIN_MS, refreshSchedule } =
      await import("../../../packages/client/src/core/rules/sessionSchedule.ts");

    // The fixture declares the three constants, so a language that reads them off the contract
    // and one that hard-codes them are checked against the same numbers. They are asserted here
    // rather than in the cases because every case depends on all three.
    expect(
      { maxTimerMs: MAX_TIMER_MS, minTimerMs: MIN_TIMER_MS, refreshMarginMs: REFRESH_MARGIN_MS },
      "the schedule's constants",
    ).toEqual(fixtureBody.constants);

    // What a case asks of a run beside its main answer, whether the engine mints again and whether
    // the source keeps the token it held, is answered only where that case states the question, as
    // `decodes` is: a run is never held to a question its case does not ask.
    const stated = fixtureBody.cases.find((kase) => kase.name === name)?.expect ?? {};
    const whereStated = (answers) =>
      Object.fromEntries(Object.entries(answers).filter(([key]) => Object.hasOwn(stated, key)));

    // What follows a mint that ends with no token, played on the engine over a clock the case
    // controls. Each ending is the application's own call ending as `fetch` ends: its endpoint
    // fails and the call rejects; a deadline the application set aborts the call with the
    // `TimeoutError` `AbortSignal.timeout` aborts with; or the application aborts the call
    // itself, which rejects with the `AbortError` an abort carrying no reason of its own carries.
    // The deadline falls well inside the margin the engine abandons a mint at, so the timeout is
    // the application's and not the engine's.
    if (input.mintEndsWith !== undefined) {
      const { SessionTokenEngine } = await import("@mountaya/client");
      const MINT_DEADLINE_MS = 5_000;
      const endings = {
        cancellation: () => {
          const call = new AbortController();
          queueMicrotask(() => call.abort());

          return pendingUntilAborted(call.signal);
        },
        failure: () => Promise.reject(new TypeError("fetch failed")),
        timeout: () => {
          const call = new AbortController();
          setTimeout(() => {
            call.abort(new DOMException("The operation timed out.", "TimeoutError"));
          }, MINT_DEADLINE_MS);

          return pendingUntilAborted(call.signal);
        },
      };
      const end = wordOf(endings, input.mintEndsWith, "how the mint ends");

      vi.useFakeTimers();

      try {
        let mints = 0;
        let endedAt;
        const engine = new SessionTokenEngine({
          mint: () => {
            mints += 1;
            const answer = end();
            answer.catch(() => {
              endedAt ??= Date.now();
            });

            return answer;
          },
        });

        engine.subscribe(() => {});

        // A mint that fails or is cancelled ends at once, and one that times out at its deadline.
        await vi.advanceTimersByTimeAsync(0);
        if (endedAt === undefined) {
          await vi.advanceTimersByTimeAsync(MINT_DEADLINE_MS);
        }
        expect(endedAt, "the mint ended").toBeDefined();
        expect(
          engine.getSnapshot(),
          "the engine read the mint as ended with no token",
        ).toMatchObject({ isLoading: false, token: undefined });
        expect(engine.getSnapshot().error, "the engine's last error").toBeDefined();

        // The margin from the end of that mint: a mint that failed is minted again by then, on
        // the engine's own schedule, and one the application cancelled is not.
        await vi.advanceTimersByTimeAsync(fixtureBody.constants.refreshMarginMs);
        engine.dispose();

        return whereStated({ mintedAgain: mints > 1 });
      } finally {
        vi.useRealTimers();
      }
    }

    // A run of mints, each ending as the case lists, played on the engine over a clock the case
    // controls, with every mint's call and end stamped. A failure and a timeout end as they do
    // above; a cancellation is the application's own abort, through `AbortController`, with a
    // reason of its own; a spent token is one whose expiry is the instant it is answered; a
    // healthy one lives the case's lifetime, an hour where it states none. Each token is its own,
    // so the token held at the end names the mint that answered it.
    if (input.mints !== undefined) {
      const { SessionTokenEngine } = await import("@mountaya/client");
      const MINT_DEADLINE_MS = 5_000;
      const lifetimeMs = input.lifetimeMs ?? 3_600_000;
      // The application cancels a mint through its own idiom: it aborts the controller the engine
      // hands the mint, with a reason of its own, and the request rejects with that reason alone.
      const endings = {
        cancelled: (_token, call) => {
          queueMicrotask(() => call.abort(new Error("The application left the page.")));

          return pendingUntilAborted(call.signal);
        },
        failure: () => Promise.reject(new TypeError("fetch failed")),
        healthy: (token) =>
          Promise.resolve({ expires_at: new Date(Date.now() + lifetimeMs), token }),
        spent: (token) => Promise.resolve({ expires_at: new Date(Date.now()), token }),
        timeout: () => {
          const call = new AbortController();
          setTimeout(() => {
            call.abort(new DOMException("The operation timed out.", "TimeoutError"));
          }, MINT_DEADLINE_MS);

          return pendingUntilAborted(call.signal);
        },
      };
      const plays = input.mints.map((ending) => wordOf(endings, ending, "how a mint ends"));

      vi.useFakeTimers();

      try {
        const calledAt = [];
        const endedAt = [];
        let answeredToken;
        const engine = new SessionTokenEngine({
          mint: (call) => {
            const index = calledAt.length;
            const token = `sess_conformance_${index}`;
            calledAt.push(Date.now());
            // A mint past the case's run, which only `mintedAgain` asks after, answers a token.
            const answer = (plays[index] ?? endings.healthy)(token, call);
            answer.then(
              () => {
                answeredToken = token;
                endedAt[index] = Date.now();
              },
              () => {
                endedAt[index] = Date.now();
              },
            );

            return answer;
          },
        });

        engine.subscribe(() => {});
        await vi.advanceTimersByTimeAsync(0);

        // Each step runs the clock to the next timer the engine or a mint armed, until the last
        // mint the case lists has ended; the engine then holds what that run left it.
        for (let step = 0; endedAt[plays.length - 1] === undefined; step += 1) {
          expect(step, "the engine minted the case's run").toBeLessThan(1000);
          await vi.advanceTimersToNextTimerAsync();
        }

        const held = engine.getSnapshot().token;
        const waitsMs = calledAt.slice(1).map((at, index) => at - endedAt[index]);
        const keepsToken = answeredToken !== undefined && held === answeredToken;

        // The margin from the end of the last mint: a run the application did not end mints again
        // by then, on the engine's own schedule.
        await vi.advanceTimersByTimeAsync(fixtureBody.constants.refreshMarginMs);
        const mintedAgain = calledAt.length > plays.length;
        engine.dispose();

        // Whether the source keeps the token an earlier mint answered, and whether the engine
        // mints again, each where the case asks it.
        return { ...whereStated({ keepsToken, mintedAgain }), waitsMs };
      } finally {
        vi.useRealTimers();
      }
    }

    const decided = refreshSchedule(input);

    // The decision is the case's answer, and the engine is held to it: a mint endpoint that
    // hands back the token the case describes, on a clock the case controls, and the wait until
    // the engine calls it again. The rule alone says how long a wait is; only the engine walks
    // it down in hops that re-read the clock, which is the last clause of the capability.
    const { SessionTokenEngine } = await import("@mountaya/client");
    const { maxTimerMs, minTimerMs } = fixtureBody.constants;

    vi.useFakeTimers();

    try {
      const mintedAt = [];
      // A run of spent tokens where the case counts them, an expiry that does not parse where
      // it states no lifetime, and otherwise the case's lifetime from the moment of the mint.
      const expiresAt = () => {
        if (input.consecutiveSpent !== undefined) return new Date(Date.now());
        if (input.lifetimeMs === undefined) return "an expiry that does not parse";

        return new Date(Date.now() + input.lifetimeMs);
      };
      const engine = new SessionTokenEngine({
        mint: async () => {
          mintedAt.push(Date.now());

          return { expires_at: expiresAt(), token: "sess_conformance" };
        },
      });

      engine.subscribe(() => {});

      // A machine that sleeps: the wall clock moves on and no timer runs, each keeping the time
      // it had left, which is what a suspended process finds when it wakes.
      if (input.sleepsAtMs !== undefined) {
        await vi.advanceTimersByTimeAsync(input.sleepsAtMs);
        vi.setSystemTime(Date.now() + input.sleepsForMs);
      }

      // The mint whose following wait the case states: the first, or the last of the run.
      const from = input.consecutiveSpent ?? 1;

      // Each step runs the clock to the next timer the engine armed, so the longest step is the
      // longest single timer it waited on.
      let longestTimerMs = 0;

      for (let step = 0; mintedAt.length <= from; step += 1) {
        expect(step, "the engine never minted again").toBeLessThan(1000);

        const steppedAt = Date.now();

        await vi.advanceTimersToNextTimerAsync();
        longestTimerMs = Math.max(longestTimerMs, Date.now() - steppedAt);
      }

      engine.dispose();

      const awakeMs = mintedAt[from] - mintedAt[from - 1] - (input.sleepsForMs ?? 0);

      // No timer the engine arms outlasts the cap, however long the wait. A hop is not a mint:
      // one that minted would end the wait measured here at the first hop.
      expect(longestTimerMs, "no single timer outlasts the cap").toBeLessThanOrEqual(maxTimerMs);

      if (input.sleepsAtMs !== undefined) {
        return { ...decided, awakeMsBeforeRefresh: awakeMs };
      }

      // A delay under the floor is not armed: that token is the first of a run of spent ones,
      // and the engine waits the floor before it asks again.
      expect(awakeMs, "the engine waits what the schedule decides").toBe(
        decided.armed ? decided.delayMs : minTimerMs,
      );

      return decided;
    } finally {
      vi.useRealTimers();
    }
  },

  "transport.session.observable": async ({ input }) => {
    const { SessionTokenEngine } = await import("@mountaya/client");

    // The application's mint endpoint, handing back the case's tokens in order, each good for
    // an hour, so nothing here reaches a refresh on its own.
    const [firstToken, secondToken, thirdToken] = input.tokens;
    const minted = [...input.tokens];
    const engine = new SessionTokenEngine({
      mint: async () => ({ expires_at: new Date(Date.now() + 3_600_000), token: minted.shift() }),
    });
    const read = () => engine.getSnapshot().token ?? null;
    const landed = (token) => vi.waitFor(() => expect(read()).toBe(token));
    // One reader: what it holds is how often it was told, and the unsubscribe it was handed.
    const subscribe = () => {
      const reader = { told: 0 };
      reader.unsubscribe = engine.subscribe(() => {
        reader.told += 1;
      });

      return reader;
    };

    try {
      // The last ask is the branch every other word would run as, so each is held to the list.
      expect(
        ["behind", "late", "observe", "read", "stable", "unsubscribe"],
        "an ask this runner answers",
      ).toContain(input.ask);

      if (input.ask === "read") return { token: read() };

      // A reader reads through its subscription as this store is read: the snapshot as it
      // subscribes, and the snapshot again each time it is told of a change. What it holds is the
      // last of those reads, so a subscription that told it nothing, or a snapshot not yet in
      // place when it is told, leaves it holding an older one.
      const reader = (reading = () => true) => {
        const reads = [];
        engine.subscribe(() => {
          if (reading()) reads.push(read());
        });
        reads.push(read());

        return reads;
      };

      if (input.ask === "late") {
        // The first reader keeps the engine minting, and the second subscribes once the first
        // token has landed.
        subscribe();
        await landed(firstToken);
        const reads = reader();
        const [firstRead] = reads;

        engine.refresh();
        await landed(secondToken);

        return { firstRead, lastRead: reads.at(-1) };
      }

      if (input.ask === "behind") {
        // A reader that reads as it is told until the first token lands, then reads nothing while
        // the second and the third land, and reads once more after them.
        let falling = false;
        const reads = reader(() => !falling);
        await landed(firstToken);
        const readBeforeFallingBehind = reads.at(-1);

        falling = true;
        engine.refresh();
        await landed(secondToken);
        engine.refresh();
        await landed(thirdToken);

        return { readAfterFallingBehind: read(), readBeforeFallingBehind };
      }

      if (input.ask === "observe") {
        const before = read();
        const reader = subscribe();
        await landed(firstToken);

        return { after: read(), before, notified: reader.told > 0 };
      }

      if (input.ask === "stable") {
        const idle = engine.getSnapshot();
        const sameWhileIdle = idle === engine.getSnapshot();
        subscribe();
        await landed(firstToken);
        const holding = engine.getSnapshot();

        return {
          changedAfterAChange: holding !== idle,
          sameBetweenChanges: sameWhileIdle && holding === engine.getSnapshot(),
        };
      }

      const first = subscribe();
      const second = subscribe();
      await landed(firstToken);

      // The first reader leaves, and the second is what keeps the engine minting: a refresh asks
      // for the next token, which only the reader still subscribed is told of.
      const toldBeforeLeaving = first.told;
      const toldBeforeRefresh = second.told;
      first.unsubscribe();
      engine.refresh();
      await landed(secondToken);

      return {
        after: read(),
        notifiedAfterUnsubscribe: first.told > toldBeforeLeaving,
        notifiedWhileSubscribed: toldBeforeLeaving > 0,
        remainingSubscriberNotified: second.told > toldBeforeRefresh,
      };
    } finally {
      // Latched shut, so the refresh it armed for the token it holds never fires.
      engine.dispose();
    }
  },

  "transport.events.framing": async ({ input }) => {
    const { readEventStream } = await import("@mountaya/client/events");
    const encoder = new TextEncoder();

    // One read of the body per chunk, in order, and then the close. A chunk written as byte
    // values is read as those bytes, which is how a case splits a character between two reads.
    const body = new ReadableStream({
      start: (controller) => {
        for (const chunk of input.chunks) {
          controller.enqueue(
            typeof chunk === "string" ? encoder.encode(chunk) : Uint8Array.from(chunk),
          );
        }

        controller.close();
      },
    });
    const records = [];
    // The resume cursor as the reader asks its caller to keep one: a frame's own id where it
    // names one, and the position the reader reports where no frame carries it.
    let lastEventId = null;

    await readEventStream(
      body,
      (frame) => {
        records.push({ data: frame.data, event: frame.event, id: frame.id });
        if (frame.id !== "") {
          lastEventId = frame.id;
        }
      },
      (position) => {
        lastEventId = position;
      },
    );

    return { lastEventId, records };
  },

  "transport.events.terminal": async ({ input }) => {
    // Through the engine that reads the stream, over the client's own stream transport and a
    // fetch that answers the first open with the case's frames and then closes the body. Each
    // half holds part of the rule: the transport stops its read at `done` and at nothing else
    // and sends the position a reopen resumes from, and the engine surfaces what it reads past,
    // keeps that position and decides whether to open the stream again.
    const { MountayaTransport } =
      await import("../../../packages/client/src/core/rules/transport.ts");
    const events = await import("@mountaya/client/events");

    // The wait before a reopen is a draw from zero up, pinned to zero so no case waits.
    vi.spyOn(Math, "random").mockReturnValue(0);

    // The events the reader is handed, by name and in order, recorded as the transport hands each
    // to the reader's handler: a record handed to nobody (one with no data, one the reader passes
    // over, a `reconnect`) is left out because it never arrives. `at` is the place in the case's
    // list of the frame last handed: the frames handed are the case's own, in order, so each is
    // the next one after the last that carries data and names the event handed.
    const handed = [];
    let at = -1;
    const hand = (event) => {
      handed.push(event);
      at = input.frames.findIndex(
        (frame, index) => index > at && frame.data !== undefined && frame.event === event,
      );
      expect(at, `the frame of the ${event} handed is one of the case's`).toBeGreaterThanOrEqual(0);

      return at;
    };
    let opens = 0;
    let resumedFrom = null;
    let reopen;
    const reopened = new Promise((resolve) => {
      reopen = resolve;
    });
    const outcome = { endedAt: null, reason: null, surfaced: [] };
    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: streamCredential,
      fetch: (_url, init) => {
        opens += 1;
        if (opens === 1) {
          return Promise.resolve(eventStreamAnswer(input.frames));
        }

        // A second open is the reader resuming, and the header it sends is where from. It is
        // never answered, so the engine is let go rather than fed.
        resumedFrom = new Headers(init.headers).get("Last-Event-ID");
        reopen();

        return pendingUntilAborted(init.signal);
      },
    });

    // How each stream is read to its end. A word this runner does not know fails its case
    // rather than running as the other stream's branch.
    const readers = {
      agent: async () => {
        const live = events.createAgentTransport(transport);
        const engine = await agentEngineOver(
          {
            ...live,
            // The frames the transport hands the engine are recorded on the way through, so the
            // frame a run ended on is named by its place in the case's list.
            subscribe: (runId, handlers, options) =>
              live.subscribe(
                runId,
                {
                  ...handlers,
                  onFrame: async (frame) => {
                    hand(frame.event.type);
                    await handlers.onFrame(frame);
                  },
                },
                options,
              ),
          },
          {
            onError: (_message, code) => {
              outcome.surfaced.push(code);
            },
            onRunEnd: (reason) => {
              outcome.endedAt = at;
              outcome.reason = reason;
            },
          },
        );
        const read = engine.resume("b6f19d02-84ae-4c37-9153-70de2ac8b4f6");

        // The read settles where the run is over, and is still going where the stream was opened
        // again. One that rejects fails the case with what it rejected with.
        try {
          await Promise.race([read, reopened]);
        } finally {
          engine.dispose();
        }
        await read;
      },
      collaboration: async () => {
        // A feed has no end to wait for: its reader opens it again, or stops on a failure, and a
        // stop leaves the second open unmade.
        let stop;
        const stopped = new Promise((resolve) => {
          stop = resolve;
        });
        const live = events.createCollabTransport(transport);
        const engine = await collabEngineOver(
          {
            ...live,
            // The frames the transport hands the engine are recorded on the way through.
            subscribeEditor: (resource, handlers, options) =>
              live.subscribeEditor(
                resource,
                {
                  ...handlers,
                  onFrame: (frame) => {
                    hand(frame.event.type);
                    handlers.onFrame(frame);
                  },
                },
                options,
              ),
          },
          stop,
        );

        engine.start();
        await Promise.race([stopped, reopened]);
        engine.dispose();
      },
    };
    const readToTheEnd = wordOf(readers, input.stream, "the stream");

    if (input.handlerFailsAt !== undefined) {
      // A reader of the client's own stream, whose handler fails on the frame the case names.
      // The engine below keeps a handler's failure to itself and reads on, so this case is held
      // where the transport hands the failure back: the reader here opens the feed again after
      // every close and every failure the transport does not report as terminal, which is the
      // whole of what a collaboration reader decides.
      expect(input.stream, "the stream a handler's failure is stated for").toBe("collaboration");

      const feed = events.createCollabTransport(transport);
      let stop;
      const stopped = new Promise((resolve) => {
        stop = resolve;
      });
      let close = () => undefined;
      const open = () => {
        close = feed.subscribeEditor(
          { id: "8f14e45f-ceea-467a-9575-3f1b1a2d9c47", kind: "itineraries" },
          {
            onClose: open,
            onError: (_error, options) => (options?.terminal === true ? stop() : open()),
            // The frame the handler fails on was handed to it, so it is recorded first.
            onFrame: (frame) => {
              if (hand(frame.event.type) === input.handlerFailsAt) {
                throw new TypeError("the reader's own handler failed");
              }
            },
          },
        );
      };

      open();
      await Promise.race([stopped, reopened]);
      close();
    } else {
      await readToTheEnd();
    }

    return { ...outcome, handed, reopened: opens > 1, resumedFrom };
  },

  "transport.events.open-errors": async ({ input }) => {
    // Through the engine that reads the stream, over the client's own stream transport and a
    // fetch that fails the first open the way the case says. The transport builds the error and
    // the engine decides what follows, so the error is recorded where one hands it to the other,
    // and the stream is over unless a second open arrives.
    const { MountayaTransport } =
      await import("../../../packages/client/src/core/rules/transport.ts");
    const events = await import("@mountaya/client/events");

    // The wait before a reopen is a draw from zero up, pinned to zero so no case waits.
    vi.spyOn(Math, "random").mockReturnValue(0);

    let opens = 0;
    let reopen;
    const reopened = new Promise((resolve) => {
      reopen = resolve;
    });
    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      // A local refusal is a credential no stream can open with: a key that names no acting
      // user and carries no session token.
      credential:
        input.refusedLocally === true ? { publishableKey: "pk_conformance" } : streamCredential,
      fetch: (_url, init) => {
        opens += 1;
        if (opens > 1) {
          reopen();

          return pendingUntilAborted(init.signal);
        }

        // A null status is a connection that dropped before any answer, as in the ladder.
        if (input.status === null) {
          return Promise.reject(new TypeError("fetch failed"));
        }

        const errors =
          input.code === null ? [] : [{ extensions: { code: input.code }, message: "m" }];

        return Promise.resolve(new Response(JSON.stringify({ errors }), { status: input.status }));
      },
    });
    const failures = [];
    const recording = (handlers) => ({
      ...handlers,
      onError: (error, options) => {
        failures.push(error);
        handlers.onError(error, options);
      },
    });

    // How each stream meets the failed open, each answering whether the stream is over. A word
    // this runner does not know fails its case rather than running as the other's branch.
    const readers = {
      agent: async () => {
        const live = events.createAgentTransport(transport);
        let subscribes = 0;
        const engine = await agentEngineOver(
          {
            ...live,
            // The engine opening the stream again is its second subscribe, whether or not that
            // open reaches fetch: one the client refuses locally never does.
            subscribe: (runId, handlers, options) => {
              subscribes += 1;
              if (subscribes > 1) {
                reopen();
              }

              return live.subscribe(runId, recording(handlers), options);
            },
          },
          {},
        );
        // A read its open ended rejects with the failure, and one that opens the stream again
        // is still reading when the second open arrives. A read that resolves with neither has
        // given the stream up without saying why, which is neither answer a case states.
        const read = engine.resume("b6f19d02-84ae-4c37-9153-70de2ac8b4f6").then(
          () => "settled",
          () => "ended",
        );
        const outcome = await Promise.race([read, reopened.then(() => "reopened")]);

        expect(
          outcome,
          "the reader neither reported the failure nor opened the stream again",
        ).not.toBe("settled");
        const ended = outcome === "ended";
        engine.dispose();
        await read;

        return ended;
      },
      collaboration: async () => {
        const live = events.createCollabTransport(transport);
        let stop;
        const stopped = new Promise((resolve) => {
          stop = resolve;
        });
        const engine = await collabEngineOver(
          {
            ...live,
            subscribeEditor: (resource, handlers, options) =>
              live.subscribeEditor(resource, recording(handlers), options),
          },
          stop,
        );

        engine.start();
        const ended = await Promise.race([stopped.then(() => true), reopened.then(() => false)]);
        engine.dispose();

        return ended;
      },
    };
    const ends = await wordOf(readers, input.stream, "the stream")();

    const [failure] = failures;

    // A refusal is local or it is not a refusal: one that let the open out first is the
    // server's answer wearing a configuration error's name.
    if (input.refusedLocally === true) {
      expect(opens, "a refused credential reached fetch").toBe(0);
    }

    return { class: contractName(failure), code: failure.code ?? null, ends };
  },

  "transport.events.reconnect": async ({ fixtureBody, input }) => {
    // Through each engine's own loop over the client's own stream transport, on a clock the case
    // controls, and a fetch that plays the opens the case scripts as `text/event-stream` bodies:
    // the gap between one open's end and the next open is the wait the engine took, and the draw
    // behind it is the case's. Each half holds part of the rule: the transport reads a
    // `reconnect`, and a close at or after the expiry of the token the open carried, as a
    // reconnect rather than a drop, and the engine decides how long to wait and when to stop.
    const { MountayaTransport } =
      await import("../../../packages/client/src/core/rules/transport.ts");
    const events = await import("@mountaya/client/events");
    // How a scripted open ends once its frames are played: the body closes, the connection
    // drops, or the open is refused with the status its word names, carrying the `Retry-After`
    // the open names.
    const refusals = { "rate-limited": 429, unauthorized: 401, unavailable: 503 };
    const endings = ["closes", "drops", ...Object.keys(refusals)];
    // An open the fixture does not script for this stream fails its case, and so does an ending
    // this runner does not know: read as an open past the end of the script, the first would
    // play nothing and pass as the reader still going.
    const scripted = wordOf(fixtureBody.opens, input.stream, "the stream");
    const script = input.opens.map((kind) => wordOf(scripted, kind, "the open"));
    for (const open of script) {
      expect(endings, "an end of an open this runner plays").toContain(open.then);
      // A frame carries the data its event's own payload has here, or the `data` the fixture
      // writes for an event no reader knows: a frame with neither would be written as data no
      // reader can read, and pass as one the reader passes over.
      for (const frame of open.frames) {
        expect(
          frame.data !== undefined || Object.hasOwn(scriptedFrames, frame.event),
          `the data a ${frame.event} frame carries`,
        ).toBe(true);
      }
    }
    // What the API writes to an open stream that has no event to send, every 15 seconds.
    const HEARTBEAT_MS = 15_000;
    const encoder = new TextEncoder();
    // A frame that names a member, as a `presence.join` does, carries that member, and one that
    // states its `data` carries that.
    const recordOf = ({ data, event, id, userId }) =>
      encoder.encode(
        [
          id === undefined ? "" : `id: ${id}\n`,
          `event: ${event}\n`,
          `data: ${JSON.stringify(
            data ??
              (userId === undefined
                ? scriptedFrames[event]
                : { ...scriptedFrames[event], user_id: userId }),
          )}\n\n`,
        ].join(""),
      );
    const openedAt = [];
    const endedAt = [];
    const resumedFrom = [];
    let scriptOver = false;

    // Plays the next scripted open: its frames in order, a heartbeat every interval for as long
    // as it stays open, then its end. A body is pulled a chunk at a time, so a drop comes after
    // the frames before it are read. The open ends where the body does, or where its reader lets
    // it go first, which a `reconnect` makes it do.
    const play = (_url, init) => {
      const index = openedAt.length;
      const open = script[index];
      const opened = Date.now();
      const ended = () => {
        endedAt[index] ??= Date.now();
      };

      openedAt.push(opened);
      resumedFrom.push(new Headers(init.headers).get("Last-Event-ID"));
      if (open === undefined) {
        scriptOver = true;

        return pendingUntilAborted(init.signal);
      }

      init.signal.addEventListener("abort", ended, { once: true });
      if (Object.hasOwn(refusals, open.then)) {
        ended();

        return Promise.resolve(
          answerOf(refusals[open.then], {
            headers:
              open.retryAfterHeader === undefined ? {} : { "Retry-After": open.retryAfterHeader },
          }),
        );
      }

      const chunks = open.frames.map(recordOf);
      for (let at = HEARTBEAT_MS; at < (open.forMs ?? 0); at += HEARTBEAT_MS) {
        chunks.push({ at, heartbeat: encoder.encode(": heartbeat\n\n") });
      }

      return Promise.resolve(
        new Response(
          new ReadableStream(
            {
              pull: async (controller) => {
                const next = chunks.shift();
                const waitUntil = async (at) => {
                  const wait = opened + at - Date.now();
                  if (wait > 0) {
                    await new Promise((resolve) => setTimeout(resolve, wait));
                  }
                };

                if (next instanceof Uint8Array) {
                  controller.enqueue(next);

                  return;
                }

                if (next !== undefined) {
                  await waitUntil(next.at);
                  controller.enqueue(next.heartbeat);

                  return;
                }

                await waitUntil(open.forMs ?? 0);
                ended();
                if (open.then === "drops") {
                  controller.error(new TypeError("the connection dropped"));
                } else {
                  controller.close();
                }
              },
            },
            { highWaterMark: 0 },
          ),
          { headers: { "Content-Type": "text/event-stream" }, status: 200 },
        ),
      );
    };

    // The user the session token names and the one the reader is told as it opens the stream:
    // the case's `userId` for both, or its `tokenUserId` and `toldUserId` where it names them
    // apart.
    const tokenUserId = input.tokenUserId === undefined ? input.userId : input.tokenUserId;
    const toldUserId = input.toldUserId === undefined ? input.userId : input.toldUserId;

    // The session the client reads its streams under: a token whose expiry the client is told
    // where the case states one, at that instant on the case's clock, minted for the user the case
    // says the token names, and whose user the client is not told where the case can name none.
    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: {
        publishableKey: "pk_conformance",
        sessionToken: {
          getSnapshot: () => ({
            error: undefined,
            expiresAt:
              input.tokenExpiresAtMs === undefined ? undefined : new Date(input.tokenExpiresAtMs),
            isLoading: false,
            token: "sess_conformance",
            userId:
              tokenUserId === undefined
                ? "7a4e1c98-3b52-4f60-9d81-c05e2f7a83b1"
                : (tokenUserId ?? undefined),
          }),
          subscribe: () => () => {},
        },
      },
      fetch: play,
    });

    let stopped = false;
    let reports = null;
    // The reader gave the stream up, with the failure it reports or with none.
    const stop = (failure) => {
      stopped = true;
      reports = failure === undefined ? null : contractName(failure);
    };
    // Each stream's engine over the client's transport, and how its read is started. The agent's
    // read settles when the engine gives the stream up: it rejects with the failure the engine
    // reports, and resolves where it reports none.
    const readers = {
      agent: async () => {
        const engine = await agentEngineOver(events.createAgentTransport(transport), {});

        return {
          engine,
          start: () => {
            engine.resume("b6f19d02-84ae-4c37-9153-70de2ac8b4f6").then(() => stop(), stop);
          },
        };
      },
      // The editor stream's session is told a user through its viewer, which names the user the
      // case says the reader is told, and none where the case names none.
      collaboration: async () => {
        const engine = await collabEngineOver(
          events.createCollabTransport(transport),
          stop,
          toldUserId ?? null,
        );

        return { engine, start: () => engine.start() };
      },
    };
    const { engine, start } = await wordOf(readers, input.stream, "the stream")();

    vi.useFakeTimers({ now: 0 });
    vi.spyOn(Math, "random").mockReturnValue(input.random);

    try {
      start();

      for (let step = 0; !stopped && !scriptOver; step += 1) {
        expect(step, "the reader neither stopped nor opened the stream again").toBeLessThan(1000);
        await vi.advanceTimersToNextTimerAsync();
      }

      engine.dispose();

      // Each wait is measured from the end of the open before it, so an open that stays up for a
      // while counts none of its own life as a wait.
      const waitsMs = openedAt.slice(1).map((at, index) => at - (endedAt[index] ?? at));

      // The fixture states each stream's numbers beside its cases, and what the engine did is
      // held to them, so a case and the table it is read against cannot disagree: a wait after an
      // open that named its own is those seconds with no more than the stated draw above them,
      // and no other wait passes the ceiling's cap; a reader that stopped at the ceiling made
      // exactly the reopens the table allows, and one that stopped on a 503 did so past the
      // stated time from the first; and with the draw at its top the shortest wait drawn is the
      // first ceiling. An open that closes having delivered nothing stops a reader short of the
      // ceiling, a 401 stops it at once, and an agent run's opens answered 503 are not counted,
      // so a script that plays any of them is outside the second check, and one whose opens name
      // their waits is outside the last.
      const schedule = fixtureBody.schedules[input.stream];
      const namedMs = script.map((open) =>
        open.retryAfterHeader === undefined ? undefined : Number(open.retryAfterHeader) * 1_000,
      );
      const drawn = waitsMs.filter((wait, index) => namedMs[index] === undefined && wait > 0);
      const closesEmpty = script.some((open) => open.frames.length === 0 && open.then === "closes");
      const refused = script.some((open) => open.then === "unauthorized");
      const firstUnavailable = script.findIndex((open) => open.then === "unavailable");

      for (const [index, wait] of waitsMs.entries()) {
        if (namedMs[index] === undefined) {
          expect(wait, "no wait drawn passes the stated cap").toBeLessThanOrEqual(schedule.maxMs);
        } else {
          expect(wait, "a named wait is waited out").toBeGreaterThanOrEqual(namedMs[index]);
          expect(wait, "no more than the stated draw is added to a named wait").toBeLessThanOrEqual(
            namedMs[index] + fixtureBody.constants.retryAfterJitterMs,
          );
        }
      }
      if (stopped && !closesEmpty && !refused && firstUnavailable === -1) {
        expect(waitsMs.length, "the reader stopped after the stated reopens").toBe(
          schedule.maxReopens,
        );
      }
      if (stopped && script[openedAt.length - 1]?.then === "unavailable") {
        expect(
          openedAt.at(-1) - openedAt[firstUnavailable],
          "the reader stopped on a 503 past the stated time",
        ).toBeGreaterThanOrEqual(schedule.maxUnavailableMs);
      }
      if (input.random === 1 && drawn.length > 0 && namedMs.every((ms) => ms === undefined)) {
        expect(Math.min(...drawn), "the first ceiling is the stated base").toBe(schedule.baseMs);
      }

      // Each wait is followed by an open, and the position that open resumed from sits beside
      // the wait before it.
      return { reports, resumedFrom: resumedFrom.slice(1), stopped, waitsMs };
    } finally {
      vi.useRealTimers();
    }
  },

  "transport.events.method-refusal": async ({ input }) => {
    const { MountayaTransport } =
      await import("../../../packages/client/src/core/rules/transport.ts");
    let sent = false;
    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: { publishableKey: "pk_conformance" },
      fetch: async () => {
        sent = true;

        return new Response("{}", { status: 200 });
      },
      retry: { maxRetries: 0 },
    });

    const refused = await transport
      .requestRaw({
        accept: input.accept,
        idempotent: true,
        method: "GET",
        operationId: "conformance",
        path: "/v1/conformance",
        surface: "rest",
      })
      .then(
        () => null,
        (error) => contractName(error),
      );

    return { refused, sent };
  },

  "transport.events.stall": async ({ fixtureBody, input }) => {
    // One open through the stream's own transport, over a client built with the budget the case
    // states and with none where it states none, on a clock the case controls. The fetch never
    // answers, or answers when the case says with a stream that writes what the case delivers
    // and stays open, and the moment the reader hears of a failure is the wait it was held to.
    const { MountayaTransport } =
      await import("../../../packages/client/src/core/rules/transport.ts");
    const events = await import("@mountaya/client/events");

    // A word per table, checked before the case runs: one this runner does not know fails its
    // case rather than running as another word's branch.
    const subscriptions = {
      agent: (transport, handlers) =>
        events.createAgentTransport(transport).subscribe("run-conformance", handlers),
      collaboration: (transport, handlers) =>
        events
          .createCollabTransport(transport)
          .subscribeEditor(
            { id: "8f14e45f-ceea-467a-9575-3f1b1a2d9c47", kind: "itineraries" },
            handlers,
          ),
    };
    const records = {
      // What the API writes to an open stream that has no event to send.
      comment: () => ": heartbeat\n\n",
      // A record each stream's reader hands on, and which ends neither stream.
      event: (stream) =>
        stream === "agent"
          ? 'event: message-delta\ndata: {"text":"a"}\n\n'
          : 'event: presence.snapshot\ndata: {"members":[]}\n\n',
    };
    expect(Object.keys(subscriptions), `the stream "${input.stream}"`).toContain(input.stream);
    for (const { what } of input.deliveries ?? []) {
      expect(Object.keys(records), `the delivery "${what}"`).toContain(what);
    }

    vi.useFakeTimers();

    try {
      const opened = Date.now();
      const encoder = new TextEncoder();
      const answer = (signal) =>
        new Response(
          new ReadableStream({
            start(controller) {
              for (const { atMs, what } of input.deliveries) {
                setTimeout(
                  () => {
                    if (!signal.aborted) {
                      controller.enqueue(encoder.encode(records[what](input.stream)));
                    }
                  },
                  atMs - (Date.now() - opened),
                );
              }
              // A body ends with its request, as a fetch's does.
              signal.addEventListener("abort", () => controller.error(signal.reason), {
                once: true,
              });
            },
          }),
          { headers: { "Content-Type": "text/event-stream" }, status: 200 },
        );
      const transport = new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential: streamCredential,
        fetch: (_url, init) =>
          input.answersAfterMs === undefined
            ? pendingUntilAborted(init.signal)
            : new Promise((resolve) => {
                setTimeout(() => resolve(answer(init.signal)), input.answersAfterMs);
              }),
        ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }),
      });

      let result;
      const settle = (outcome) => {
        result ??= { elapsedMs: Date.now() - opened, outcome };
      };
      const close = subscriptions[input.stream](transport, {
        onClose: () => settle("closed"),
        onError: (error) => settle(contractName(error)),
        onFrame: () => undefined,
      });

      if (input.observedForMs === undefined) {
        // Every wait a case holds a reader to ends inside this: the longest budget a case
        // states, then the stall window after the last delivery.
        await vi.advanceTimersByTimeAsync(10 * fixtureBody.constants.stallWindowMs);
      } else {
        await vi.advanceTimersByTimeAsync(input.observedForMs);
      }
      close();

      // The fixture states the constants it expects, so a language that reads them off the
      // contract and one that hard-codes them are held to the same numbers.
      if (
        result !== undefined &&
        input.answersAfterMs === undefined &&
        input.timeoutMs === undefined
      ) {
        expect(result.elapsedMs, "the default budget").toBe(fixtureBody.defaults.timeoutMs);
      }
      if (result !== undefined && input.deliveries?.length === 0) {
        expect(result.elapsedMs - input.answersAfterMs, "the stall window").toBe(
          fixtureBody.constants.stallWindowMs,
        );
      }

      return result ?? { elapsedMs: null, outcome: "open" };
    } finally {
      vi.useRealTimers();
    }
  },

  "transport.webhooks.verify-signature": async ({ input }) => {
    // Through the published function, of the admin unit that publishes it, on the clock the case
    // states, handed over as the receiver's `now`, which is the only instant the rule reads. The
    // MAC is Web Crypto's, run as it runs in a receiver.
    const { constructWebhookEvent } = await import("@mountaya/client/admin");

    try {
      const event = await constructWebhookEvent(input.body, input.header, input.secret, {
        now: new Date(input.now * 1000),
        toleranceSeconds: input.toleranceSeconds,
      });

      // An event whose type the build knows is one `WebhookEventsByType` names: it is narrowed
      // by that type. Any other is read as the envelope it holds, which the case marks.
      const known = (await webhookEventTypesKnown()).has(event.type);

      return {
        event: known
          ? { id: event.id, type: event.type }
          : { id: event.id, known, type: event.type },
        valid: true,
      };
    } catch (error) {
      // A tolerance that is no number of seconds from 0 is refused before the header is read,
      // naming the option, with nothing beneath it. A delivery that verifies and holds no
      // envelope is refused carrying the decoder's failure, since no answer and no status stands
      // behind it to name.
      if (contractName(error) === "ConfigurationError") {
        if (input.toleranceSeconds !== undefined && !(input.toleranceSeconds >= 0)) {
          expect(error.message, "the refusal names the option").toContain("toleranceSeconds");
          expect(error.cause, "a refused option carries no cause").toBeUndefined();
        } else {
          expect(error.cause, "the decoder's failure").toBeInstanceOf(Error);
        }
      }

      return { error: contractName(error), reason: error.reason ?? null, valid: false };
    }
  },
};
