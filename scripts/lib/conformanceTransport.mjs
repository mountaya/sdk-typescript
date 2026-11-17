// The conformance runners for the transport: the client's credentials, dates, envelopes,
// errors, retries, session and event streams.
//
// `scripts/conformance.test.mjs` spreads this object into its `RUNNERS`, so a capability whose
// runner lives here is covered exactly as one written there: an id the registry declares and no
// runner answers fails that suite, and a runner here for an id the registry dropped fails it too.
//
// A runner takes `{ fixtureBody, input, name }` (the whole fixture, one case's input, that case's
// name) and returns what the case expects, rebuilt from `input` alone: a runner that ignored its
// input would pass against any file. It imports what it drives inside its own body, so a case
// that fails names the rule and not a module that failed to load.
import { expect, vi } from "vitest";

import { contractName, declaredName, wordOf } from "./conformanceWords.mjs";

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
 * every frame through a dispatch that does nothing. `onError` hears the failure that stops it.
 */
const collabEngineOver = async (transport, onError) => {
  const { CollabEngine } = await import("@mountaya/elements/collab");

  return new CollabEngine({
    bus: { dispatchUnsafe: () => undefined },
    ctx: { viewer: { getUserId: () => null } },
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
 * the least payload its contract requires.
 */
const scriptedFrames = {
  "lock.snapshot": { locks: [], type: "lock.snapshot" },
  message: { content: "a", message_index: 0, type: "message" },
  "message-delta": { text: "a", type: "message-delta" },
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

/** One runner per capability id, keyed as `sdk/registry.yaml` in `mountayaapp/schemas` spells it. */
export const transportRunners = {
  "transport.base-urls": async ({ input }) => {
    // Through a request on the case's surface, from a client built with the origins the case
    // overrides and with none where it overrides none: the answer is where that request went.
    // The published table of defaults alone would prove a table, and leave "a client overrides
    // them independently" to a reader.
    const { MountayaTransport } = await import("../../packages/client/src/core/rules/transport.ts");
    let requested;
    const transport = new MountayaTransport({
      ...(input.overrides === undefined ? {} : { baseUrls: input.overrides }),
      credential: { publishableKey: "pk_conformance", sessionToken: "sess_conformance" },
      fetch: async (url) => {
        requested = url;

        return new Response("{}", { status: 200 });
      },
      retry: { maxRetries: 0 },
    });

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
    const { MountayaTransport } = await import("../../packages/client/src/core/rules/transport.ts");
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

    // The headers the request or the open actually carried, less the one every request carries
    // whatever its credential: the media type it accepts. A header's name is read without
    // regard to case, as HTTP reads it, and spelled as the contract spells it.
    return {
      headers: Object.fromEntries(
        [...new Headers(sent.headers)]
          .filter(([name]) => name !== "accept")
          .map(([name, value]) => [contractHeaderNames.get(name) ?? name, value]),
      ),
      refused: null,
    };
  },

  "transport.browser.cookie-mode": async ({ input }) => {
    // Through the request a caller makes, read off what the runtime's fetch is handed.
    const { MountayaTransport } = await import("../../packages/client/src/core/rules/transport.ts");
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
    const { MountayaTransport } = await import("../../packages/client/src/core/rules/transport.ts");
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
    const { MountayaTransport } = await import("../../packages/client/src/core/rules/transport.ts");
    const { runOperation } = await import("../../packages/client/src/core/rules/graphql.ts");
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
    const rest = await answering(body).request({
      dates: declared,
      idempotent: true,
      method: "GET",
      operationId: "conformance",
      path: "/v1/conformance",
      surface: "rest",
    });
    const data = await runOperation(
      answering({ data: { conformance: body } }),
      "conformance",
      "query Conformance { conformance }",
      {},
      undefined,
      declared,
    );

    for (const [surface, answer] of Object.entries({ data, rest })) {
      expect(decoded(answer[control]), `${surface} decodes a declared instant`).toStrictEqual({
        instant: true,
        iso: new Date(controlValue).toISOString(),
      });
    }

    expect(decoded(asked(data)), "the Data API decodes as a REST body does").toStrictEqual(
      decoded(asked(rest)),
    );

    // The trap is only one while the field of that name on the answer itself decodes, so a case
    // about an open object is held to a declared key carrying a full timestamp.
    if (input.within !== undefined) {
      expect(decoded(rest[input.key]).instant, "the declared field beside the open object").toBe(
        true,
      );
    }

    return decoded(asked(rest));
  },

  "transport.response.envelope": async ({ input }) => {
    // Through the two calls a generated method makes, a REST request and a Data API operation,
    // each answered with the case's body: what comes back is what the method hands its caller.
    const { MountayaTransport } = await import("../../packages/client/src/core/rules/transport.ts");
    const { runOperation } = await import("../../packages/client/src/core/rules/graphql.ts");
    const transport = new MountayaTransport({
      baseUrls: { data: "https://data.test", rest: "https://api.test" },
      credential: { publishableKey: "pk_conformance", sessionToken: "sess_conformance" },
      fetch: async () => new Response(JSON.stringify(input.body), { status: 200 }),
      retry: { maxRetries: 0 },
    });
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
    // other case answers the status with the envelope the fixture describes. The Data API is
    // held to the same answer, because it climbs the same ladder: a class of its own for every
    // non-2xx would make a 401 there something other than an authentication error.
    const { MountayaTransport } = await import("../../packages/client/src/core/rules/transport.ts");
    const { runOperation } = await import("../../packages/client/src/core/rules/graphql.ts");
    const { isMountayaApiError, isMountayaError, MountayaApiError } = await import(
      "@mountaya/client"
    );
    const transport = new MountayaTransport({
      baseUrls: { data: "https://data.test", rest: "https://api.test" },
      credential: { publishableKey: "pk_conformance", sessionToken: "sess_conformance" },
      fetch: async () => {
        if (input.status === null) {
          throw new TypeError("fetch failed");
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
    const { parseRetryAfter } = await import("../../packages/client/src/core/rules/errors.ts");

    return parseRetryAfter(input.header, () => input.nowMs) ?? null;
  },

  "transport.errors.envelope": async ({ input }) => {
    // Through a failed request on both surfaces, as the ladder is run. The answer carries the
    // case's status, the `Retry-After` header it states and the members of its body, and a case
    // that states neither member is an answer with no body at all.
    const { MountayaTransport } = await import("../../packages/client/src/core/rules/transport.ts");
    const { runOperation } = await import("../../packages/client/src/core/rules/graphql.ts");
    const { headers = {}, status, surface, ...members } = input;
    const text = Object.keys(members).length === 0 ? "" : JSON.stringify(members);
    const transport = new MountayaTransport({
      baseUrls: { data: "https://data.test", rest: "https://api.test" },
      credential: { publishableKey: "pk_conformance", sessionToken: "sess_conformance" },
      fetch: async () => new Response(text, { headers, status }),
      retry: { maxRetries: 0 },
    });
    // What the error carries, an absence spelled as the fixture spells one.
    const carried = (error) => ({
      class: contractName(error),
      code: error.code ?? null,
      errors: error.errors,
      metadata: error.metadata ?? null,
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
            idempotent: true,
            method: "GET",
            operationId: "conformance",
            path: "/v1/conformance",
            surface: "rest",
          })
          .then(() => "resolved", carried),
    };

    // A case that names a surface is an answer one surface alone reads as a failure, the Data
    // API's errors under a success status: the other reads the same answer as a success.
    if (surface !== undefined) {
      return wordOf(calls, surface, "the surface")();
    }

    const rest = await calls.rest();
    const data = await calls.data();

    expect(data, "the Data API reads the same envelope").toStrictEqual(rest);

    return rest;
  },

  "transport.errors.structural": async ({ input }) => {
    const first = await import("@mountaya/client");

    // A second copy of the package: the same modules loaded again, so each class is another
    // constructor with the same shape, which is what a package resolved once as ESM and once as
    // CJS, or installed twice, hands over. A value of the family is built by that copy's class
    // and never by one of the copy whose predicates are asked, so the name it declares is what
    // they have to read. A case that names no type of the family is a plain record carrying
    // its `name` as written, or none.
    vi.resetModules();
    const second = await import("@mountaya/client");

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
    const { documentFor } = await import("../../packages/client/src/core/rules/selection.ts");

    try {
      return documentFor(
        "directions",
        "DirectionsInput!",
        input.fields,
        "FULL",
        input.select ?? undefined,
      );
    } catch (error) {
      return { refused: contractName(error) };
    }
  },

  "transport.data.apq-digest": async ({ input }) => {
    const { hashDocument } = await import("../../packages/client/src/core/rules/graphql.ts");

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
    const { MountayaTransport } = await import("../../packages/client/src/core/rules/transport.ts");
    const { runOperation } = await import("../../packages/client/src/core/rules/graphql.ts");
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

    // A transport whose first request is answered with `first`, and every later one with a
    // success, recording what each request carried. Every operation on it sends `document`.
    const answering = (first, document = "query Conformance { conformance }") => {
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

          return new Response(JSON.stringify(sent.length === 1 ? first : success), {
            status: 200,
          });
        },
        retry: { maxRetries: 0 },
      });
      const operate = () =>
        runOperation(transport, "conformance", document, {}).then(() => "answered", contractName);

      return { operate, sent };
    };

    const first = input.errors.length === 0 ? { ...success, errors: [] } : { errors: input.errors };
    // What an answer the client reads no refusal in settles as: an error where it carried one.
    const unread = input.errors.length === 0 ? "answered" : "DataError";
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
      const { operate, sent } = answering(first);
      const outcome = await operate();
      const [probe, followUp, ...surplus] = sent;

      expect(probe, "an operation probes with the digest and no document").toStrictEqual(probed);
      expect(surplus, "one request follows a refusal, and no more").toStrictEqual([]);

      refusal = followUp === undefined ? null : followUp.digest ? "register" : "unsupported";

      if (refusal === null) {
        // Anything else reaches the caller untouched.
        expect(outcome).toBe(unread);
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
    const other = answering(success);

    await other.operate();
    expect(other.sent, "a second transport is unaffected").toStrictEqual([probed]);
    expect([undefined, "next-call"], "an ask this runner answers").toContain(input.ask);

    return input.ask === "next-call"
      ? { sendsDigest: next.digest, sendsDocument: next.document }
      : refusal;
  },

  "transport.browser.secret-key": async ({ input }) => {
    const { MountayaTransport } = await import("../../packages/client/src/core/rules/transport.ts");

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

      return { error: null, throws: false };
    } catch (error) {
      return { error: contractName(error), throws: true };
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
    const { MountayaTransport } = await import("../../packages/client/src/core/rules/transport.ts");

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
    const { MountayaTransport } = await import("../../packages/client/src/core/rules/transport.ts");
    const { defaultRetry } = await import("../../packages/client/src/core/rules/retry.ts");

    // The fixture states the defaults a client takes when it names no policy, so a language that
    // reads them off the contract and one that hard-codes them are held to the same numbers.
    expect(defaultRetry, "the default retry policy").toStrictEqual(fixtureBody.defaults);

    // Through the transport's own loop, on a clock and a draw the case controls. Every attempt
    // up to the case's is answered 429, which is always repeated, and the case's own carries
    // the `Retry-After` it names. The wait is the time from that attempt to the one after it,
    // and a loop that sends none did not wait at all, which a fixture spells as null: the rule
    // called apart from the loop would say how long a wait is and never that the loop takes it.
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(input.random);

    try {
      const sentAt = [];
      const transport = new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential: { publishableKey: "pk_conformance" },
        fetch: async () => {
          const attempt = sentAt.length;

          sentAt.push(Date.now());

          if (attempt > input.attempt) {
            return new Response("{}", { status: 200 });
          }

          const headers =
            attempt === input.attempt && input.retryAfterSeconds !== undefined
              ? { "Retry-After": String(input.retryAfterSeconds) }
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

      return repeatedAt === undefined ? null : repeatedAt - answeredAt;
    } finally {
      vi.useRealTimers();
    }
  },

  "transport.retry.interruptible": async ({ input }) => {
    const { sleep } = await import("../../packages/client/src/core/rules/retry.ts");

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
    const { MountayaTransport } = await import("../../packages/client/src/core/rules/transport.ts");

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
    const { MountayaTransport } = await import("../../packages/client/src/core/rules/transport.ts");

    vi.useFakeTimers({ now: 0 });

    try {
      const transport = new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential: { publishableKey: "pk_conformance" },
        fetch: (_url, init) => pendingUntilAborted(init.signal),
        retry: { maxRetries: 0 },
        ...(input.clientTimeoutMs === undefined ? {} : { timeoutMs: input.clientTimeoutMs }),
      });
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
          (error) => contractName(error),
        )
        .then((outcome) => ({ elapsedMs: Date.now(), outcome }));

      await vi.runAllTimersAsync();
      const { elapsedMs, outcome } = await settled;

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
    const { MountayaTransport } = await import("../../packages/client/src/core/rules/transport.ts");
    const { MountayaConflictError, MountayaIdempotentAnswerUnavailableError } = await import(
      "../../packages/client/src/core/rules/errors.ts"
    );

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
    const { MountayaTransport } = await import("../../packages/client/src/core/rules/transport.ts");
    const { MountayaConflictError } = await import(
      "../../packages/client/src/core/rules/errors.ts"
    );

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
    // key the client drew is the one every attempt sent, which the case spells `drawn`.
    const { MountayaTransport } = await import("../../packages/client/src/core/rules/transport.ts");

    vi.useFakeTimers({ now: 0 });
    if (input.randomSource === false) {
      vi.stubGlobal("crypto", undefined);
    }

    try {
      const keys = [];
      const transport = new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential: { publishableKey: "pk_conformance", sessionToken: "sess_conformance" },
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
      // One key for the whole call, or none on every attempt.
      expect(new Set(keys).size, "the keys the attempts sent").toBe(1);

      const carried = error.idempotencyKey ?? null;
      const drawn = carried !== null && carried === keys[0] && carried !== input.idempotencyKey;

      return { class: contractName(error), idempotencyKey: drawn ? "drawn" : carried };
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  },

  "transport.idempotency.key": async ({ fixtureBody, input }) => {
    // Through the transport's own loop, on a clock the case controls: each call fails its first
    // attempts as the case says and is then answered, and what is compared is the key each
    // attempt sent. A key the client drew is labelled by the order it was first seen in.
    const { MountayaTransport } = await import("../../packages/client/src/core/rules/transport.ts");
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
    const { MountayaTransport } = await import("../../packages/client/src/core/rules/transport.ts");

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
    const { MountayaTransport } = await import("../../packages/client/src/core/rules/transport.ts");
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
    const { MountayaTransport } = await import("../../packages/client/src/core/rules/transport.ts");
    const { runOperation } = await import("../../packages/client/src/core/rules/graphql.ts");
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

  "transport.session.refresh": async ({ fixtureBody, input }) => {
    const { MAX_TIMER_MS, MIN_TIMER_MS, REFRESH_MARGIN_MS, refreshSchedule } = await import(
      "../../packages/client/src/core/rules/sessionSchedule.ts"
    );

    // The fixture declares the three constants, so a language that reads them off the contract
    // and one that hard-codes them are checked against the same numbers. They are asserted here
    // rather than in the cases because every case depends on all three.
    expect(
      { maxTimerMs: MAX_TIMER_MS, minTimerMs: MIN_TIMER_MS, refreshMarginMs: REFRESH_MARGIN_MS },
      "the schedule's constants",
    ).toEqual(fixtureBody.constants);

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
    const [firstToken, secondToken] = input.tokens;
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
      expect(["observe", "read", "stable", "unsubscribe"], "an ask this runner answers").toContain(
        input.ask,
      );

      if (input.ask === "read") return { token: read() };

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
    const { MountayaTransport } = await import("../../packages/client/src/core/rules/transport.ts");
    const events = await import("@mountaya/client/events");

    // The wait before a reopen is a draw from zero up, pinned to zero so no case waits.
    vi.spyOn(Math, "random").mockReturnValue(0);

    // A record with no data is handed to nobody, so the frames a reader is handed are the ones
    // that carry some, each known by its place in the case's list.
    const handed = input.frames.flatMap((frame, index) =>
      frame.data === undefined ? [] : [index],
    );
    let opens = 0;
    let delivered = 0;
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
            // The frames the transport hands the engine are counted on the way through, so the
            // frame a run ended on is named by its place in the case's list.
            subscribe: (runId, handlers, options) =>
              live.subscribe(
                runId,
                {
                  ...handlers,
                  onFrame: async (frame) => {
                    delivered += 1;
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
              outcome.endedAt = handed[delivered - 1];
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
        const engine = await collabEngineOver(events.createCollabTransport(transport), stop);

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
            onFrame: () => {
              delivered += 1;
              if (handed[delivered - 1] === input.handlerFailsAt) {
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

    return { ...outcome, reopened: opens > 1, resumedFrom };
  },

  "transport.events.open-errors": async ({ input }) => {
    // Through the engine that reads the stream, over the client's own stream transport and a
    // fetch that fails the first open the way the case says. The transport builds the error and
    // the engine decides what follows, so the error is recorded where one hands it to the other,
    // and the stream is over unless a second open arrives.
    const { MountayaTransport } = await import("../../packages/client/src/core/rules/transport.ts");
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
    const { MountayaTransport } = await import("../../packages/client/src/core/rules/transport.ts");
    const events = await import("@mountaya/client/events");
    // How a scripted open ends once its frames are played: the body closes, the connection
    // drops, or the open is refused with a 401.
    const endings = ["closes", "drops", "unauthorized"];
    // An open the fixture does not script for this stream fails its case, and so does an ending
    // this runner does not know: read as an open past the end of the script, the first would
    // play nothing and pass as the reader still going.
    const scripted = wordOf(fixtureBody.opens, input.stream, "the stream");
    const script = input.opens.map((kind) => wordOf(scripted, kind, "the open"));
    for (const open of script) {
      expect(endings, "an end of an open this runner plays").toContain(open.then);
    }
    // What the API writes to an open stream that has no event to send, every 15 seconds.
    const HEARTBEAT_MS = 15_000;
    const encoder = new TextEncoder();
    const recordOf = ({ event, id }) =>
      encoder.encode(
        [
          id === undefined ? "" : `id: ${id}\n`,
          `event: ${event}\n`,
          `data: ${JSON.stringify(scriptedFrames[event])}\n\n`,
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
      if (open.then === "unauthorized") {
        ended();

        return Promise.resolve(answerOf(401));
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

    // The session the client reads its streams under: a token whose expiry the client is told
    // where the case states one, at that instant on the case's clock.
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
            userId: "7a4e1c98-3b52-4f60-9d81-c05e2f7a83b1",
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
      collaboration: async () => {
        const engine = await collabEngineOver(events.createCollabTransport(transport), stop);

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
      // held to them, so a case and the table it is read against cannot disagree: no wait passes
      // the ceiling's cap, a reader that stopped at the ceiling made exactly the reopens the
      // table allows, and with the draw at its top the shortest wait taken is the first ceiling.
      // An open that closes having delivered nothing stops a reader short of the ceiling, and a
      // 401 stops it at once, so a script that plays either is outside the second check.
      const schedule = fixtureBody.schedules[input.stream];
      const taken = waitsMs.filter((wait) => wait > 0);
      const closesEmpty = script.some((open) => open.frames.length === 0 && open.then === "closes");
      const refused = script.some((open) => open.then === "unauthorized");

      expect(Math.max(0, ...waitsMs), "no wait passes the stated cap").toBeLessThanOrEqual(
        schedule.maxMs,
      );
      if (stopped && !closesEmpty && !refused) {
        expect(waitsMs.length, "the reader stopped after the stated reopens").toBe(
          schedule.maxReopens,
        );
      }
      if (input.random === 1 && taken.length > 0) {
        expect(Math.min(...taken), "the first ceiling is the stated base").toBe(schedule.baseMs);
      }

      // Each wait is followed by an open, and the position that open resumed from sits beside
      // the wait before it.
      return { reports, resumedFrom: resumedFrom.slice(1), stopped, waitsMs };
    } finally {
      vi.useRealTimers();
    }
  },

  "transport.events.method-refusal": async ({ input }) => {
    const { MountayaTransport } = await import("../../packages/client/src/core/rules/transport.ts");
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
    const { MountayaTransport } = await import("../../packages/client/src/core/rules/transport.ts");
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
    // Through the published function, on a clock the case states: the receiver's `now` is the
    // only instant the rule reads, and it reads it off `Date`, which is all that is faked. The MAC
    // is Web Crypto's, run as it runs in a receiver.
    const { constructWebhookEvent } = await import(
      "../../packages/client/src/webhooks/rules/constructWebhookEvent.ts"
    );

    vi.useFakeTimers({ now: input.now * 1000, toFake: ["Date"] });

    try {
      const event = await constructWebhookEvent(
        input.body,
        input.header,
        input.secret,
        input.toleranceSeconds === undefined
          ? undefined
          : { toleranceSeconds: input.toleranceSeconds },
      );

      return { event: { id: event.id, type: event.type }, valid: true };
    } catch (error) {
      return { error: contractName(error), reason: error.reason ?? null, valid: false };
    } finally {
      vi.useRealTimers();
    }
  },
};
