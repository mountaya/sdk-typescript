// The conformance runners for the studio's capabilities, entitlements, seams, plugins, viewer,
// share links, tool bus, engines, agent replay and embed framing.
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

import { wordOf } from "./conformanceWords.mjs";

/**
 * The itineraries of one embed framing case: one per id, each on an extent of its own.
 *
 * `itineraryOf` answers the same object every time an id is named, because the engine reads a new
 * object as the itinerary's detail arriving again, and null for a null id. `idFramedBy` answers
 * the id whose extent a settle framed, or null for an extent no itinerary of the case has.
 */
const embedItineraries = () => {
  const known = new Map();

  return {
    idFramedBy: (bounds) =>
      [...known].find(
        ([, { bounds: own }]) => JSON.stringify(own) === JSON.stringify(bounds),
      )?.[0] ?? null,
    itineraryOf: (id) => {
      if (id === null) return null;

      if (!known.has(id)) {
        const west = 6 + known.size;

        known.set(id, {
          bounds: [west, 45, west + 1, 46],
          itinerary: {
            id,
            segments: [
              {
                geojson: {
                  geometries: [
                    {
                      coordinates: [
                        [west, 45],
                        [west + 1, 46],
                      ],
                      type: "LineString",
                    },
                  ],
                  type: "GeometryCollection",
                },
                id: `${id}-segment`,
              },
            ],
            waypoints: [],
          },
        });
      }

      return known.get(id).itinerary;
    },
  };
};

/**
 * The canvas the pan lock standing at the end of an embed framing case was sized for, as
 * `[width, height]`, or null where no lock stands.
 *
 * The standing lock is the last write that decided one, unless that write released it. It is read
 * back by sizing a lock for every width and every height among `sizes` through `sizedFor`, and
 * keeping the candidate whose lock is the one `written` holds. A lock no candidate accounts for
 * fails the case.
 */
const embedLockCover = ({ sizedFor, sizes, written }) => {
  const standing = written.findLast((constraints) => constraints.maxBounds !== undefined);

  if (standing === undefined || standing.maxBounds === null) {
    return null;
  }

  const lockCovers = sizes
    .flatMap(([width]) => sizes.map(([, height]) => [width, height]))
    .find(
      (candidate) => JSON.stringify(sizedFor(candidate)) === JSON.stringify(standing.maxBounds),
    );

  expect(lockCovers, "a lock sized for a canvas this case states").toBeDefined();

  return lockCovers;
};

/** One runner per capability id, keyed as `sdk/registry.yaml` in `mountaya/schemas` spells it. */
export const studioEngineRunners = {
  "studio.capabilities": async ({ input, name }) => {
    const capabilities = await import("../../../packages/studio/src/viewer/rules/capabilities.ts");
    const busTypes = await import("../../../packages/studio/src/bus/rules/types.ts");

    if (name === "bus-capabilities") return busTypes.toolCapabilitySchema.options;
    if (name === "studio-capabilities") return capabilities.studioCapabilitySchema.options;

    if (input.granted !== undefined) {
      // Through the bus's own gate: one tool requiring the case's capability, dispatched with the
      // case's grants. The answer and the refusal's code are the bus's: a runner that computed
      // both itself would test this file rather than the gate.
      const { ToolBus } = await import("../../../packages/studio/src/bus/rules/bus.ts");
      const { z } = await import("zod");
      const bus = new ToolBus();

      bus.register({
        capability: input.required,
        description: "A tool whose only property is the capability it requires.",
        handler: () => ({ ok: true, summary: "ran" }),
        input: z.object({}),
        name: "conformance.gate",
      });

      const result = await bus.dispatchUnsafe(
        { capabilities: new Set(input.granted) },
        "conformance.gate",
        {},
      );

      return { allowed: result.ok, errorCode: result.ok ? null : (result.code ?? null) };
    }

    return {
      bus: busTypes.toolCapabilitySchema.safeParse(input.capability).success,
      studio: capabilities.studioCapabilitySchema.safeParse(input.capability).success,
    };
  },

  "studio.entitlements": async () => {
    const viewer = await import("../../../packages/studio/src/viewer/rules/viewer.ts");

    return viewer.studioEntitlementSchema.options;
  },

  "studio.tool-errors": async ({ name }) => {
    const busTypes = await import("../../../packages/studio/src/bus/rules/types.ts");

    return name === "codes"
      ? busTypes.toolErrorCodeSchema.options
      : busTypes.confirmationToneSchema.options;
  },

  "studio.plugins.ids": async ({ fixtureBody, input }) => {
    // Through the validation an install runs, read off the defects it reports. A runner that
    // answered the reserved question by splitting the id itself would prove a copy of the rule
    // rather than the rule.
    const { validateStudioPlugin } =
      await import("../../../packages/studio/src/plugins/rules/validation.ts");
    const ids = await import("../../../packages/studio/src/plugins/contracts/ids.ts");

    // The fixture states the two grammars and the reserved first segments, so a language that
    // reads them off the contract and one that hard-codes them are held to the same values.
    expect(
      {
        contributionIdPattern: ids.studioContributionIdPattern.source,
        pluginIdPattern: ids.studioPluginIdPattern.source,
        reservedNamespaces: [...ids.RESERVED_PLUGIN_NAMESPACES],
      },
      "the id grammars and the reserved namespaces",
    ).toStrictEqual(fixtureBody.constants);

    // The plugin the case describes: its id, the one tool it registers where the case names
    // one, and the one contribution it makes where the case names one, each otherwise sound.
    const codes = validateStudioPlugin(
      {
        id: input.id,
        ...(input.tool === undefined ? {} : { tools: { [input.tool]: { name: input.tool } } }),
        ...(input.contribution === undefined
          ? {}
          : {
              contributions: [
                {
                  id: input.contribution,
                  label: "Conformance",
                  run: () => undefined,
                  slot: "itinerary.menu",
                },
              ],
            }),
      },
      { installed: new Set(), tools: new Set() },
    ).map(({ code }) => code);
    const asked = [
      "contribution_id_invalid",
      "plugin_id_invalid",
      "plugin_id_reserved",
      "tool_name_empty",
      "tool_name_not_namespaced",
    ];

    // Each answer below is the absence of one defect, which only says something while the
    // validation reported no other the case did not ask about.
    expect(
      codes.filter((code) => !asked.includes(code)),
      "a defect the case does not describe",
    ).toStrictEqual([]);

    // The one question a case names: whether the tool has a name of its own past the prefix,
    // stated beside the prefix rule's answer because the first is only asked where the second
    // is yes.
    expect([undefined, "tool-name"], "an ask this runner answers").toContain(input.ask);

    if (input.ask === "tool-name") {
      return {
        toolCarriesPluginId: !codes.includes("tool_name_not_namespaced"),
        toolHasOwnName: !codes.includes("tool_name_empty"),
      };
    }

    return {
      matchesPattern: !codes.includes("plugin_id_invalid"),
      reservedNamespace: codes.includes("plugin_id_reserved"),
      ...(input.tool === undefined
        ? {}
        : { toolCarriesPluginId: !codes.includes("tool_name_not_namespaced") }),
      ...(input.contribution === undefined
        ? {}
        : { contributionMatchesPattern: !codes.includes("contribution_id_invalid") }),
    };
  },

  "studio.seams": async ({ input, name }) => {
    const seams = await import("@mountaya/studio/seams");

    if (name === "seam-members") return Object.keys(seams.createInertStudioSeams()).sort();

    if (input.prefix !== undefined) {
      const ids = seams.sequentialStudioIds(input.prefix);

      return Array.from({ length: input.count }, () => ids.next());
    }

    const storage = seams.memoryStudioStorage();
    const before = storage.read(input.key);
    storage.write(input.key, "1");
    const after = storage.read(input.key);
    storage.remove(input.key);

    return { after, afterRemove: storage.read(input.key), before };
  },

  "studio.viewer.observable": async ({ input }) => {
    const { createStaticViewer } = await import("@mountaya/studio");

    // The last ask is the branch every other word would run as, so each is held to the list.
    expect(
      ["inert-answers", "member-kinds", "members", "observe"],
      "an ask this runner answers",
    ).toContain(input.ask);

    if (input.ask === "members") return Object.keys(createStaticViewer()).sort();

    if (input.ask === "member-kinds") {
      const viewer = createStaticViewer();

      return Object.fromEntries(
        Object.keys(viewer)
          .sort()
          .map((member) => [member, typeof viewer[member]]),
      );
    }

    if (input.ask === "inert-answers") {
      const viewer = createStaticViewer();

      return {
        getItineraryLimit: viewer.getItineraryLimit(),
        getPreferences: viewer.getPreferences(),
        getUserId: viewer.getUserId(),
        hasEntitlement: viewer.hasEntitlement("any"),
      };
    }

    // A host that holds its viewer state somewhere the seam only reads through. This is the
    // whole point of every member being a function: the write below lands AFTER the seam was
    // built, and a reader that captured a value at construction would still report `before`.
    const listeners = new Set();
    let held = { length: "metric" };
    const viewer = createStaticViewer({
      getPreferences: () => held,
      setPreferences: (partial) => {
        held = { ...held, ...partial };
        for (const listener of listeners) listener();
      },
      subscribe: (onChange) => {
        listeners.add(onChange);

        return () => listeners.delete(onChange);
      },
    });

    let notified = 0;
    const unsubscribe = viewer.subscribe(() => {
      notified += 1;
    });

    const before = viewer.getPreferences();
    viewer.setPreferences({ temperature: "celsius" });
    const after = viewer.getPreferences();
    const notifiedWhileSubscribed = notified;

    // The unsubscribe the seam handed back is the whole teardown: the second write changes the
    // held value and reports nothing, so the two counts differing would mean a listener a host
    // cannot detach.
    unsubscribe();
    viewer.setPreferences({ temperature: "fahrenheit" });

    return {
      after,
      before,
      notified: notifiedWhileSubscribed,
      notifiedAfterUnsubscribe: notified,
    };
  },

  "studio.share.link": async ({ fixtureBody, input }) => {
    const link = await import("../../../packages/studio/src/share/rules/link.ts");

    expect([undefined, "kinds", "read", "tools", "write"], "an ask this runner answers").toContain(
      input.ask,
    );

    if (input.ask === "write") {
      // Through the functions the studio's verbs write with, over a client whose fetch records
      // the one request each makes: the method and the path it takes are the answer, so a verb
      // that wrote another route than the shared resource's `share-link` fails here.
      const { Mountaya } = await import("@mountaya/client");
      const { restStudioPersistence } =
        await import("../../../packages/studio/src/data/rules/persistence.ts");
      const collections =
        await import("../../../packages/studio/src/collections/handlers/restCollections.ts");
      const requests = [];
      const client = new Mountaya({
        baseUrls: { rest: "https://api.test" },
        credential: { publishableKey: "pk_conformance", sessionToken: "sess_conformance" },
        fetch: async (url, init) => {
          requests.push({ method: init.method, path: new URL(url).pathname });

          return new Response(
            JSON.stringify({
              data:
                init.method === "DELETE"
                  ? null
                  : { created_at: "2026-05-12T09:14:07Z", share_token: "share_conformance" },
            }),
            { headers: { "Content-Type": "application/json" }, status: 200 },
          );
        },
        retry: { maxRetries: 0 },
      });
      const persistence = restStudioPersistence(client);
      const writes = {
        collection: {
          disable: () => collections.disableCollectionShareLink(client, input.id),
          mint: () => collections.mintCollectionShareLink(client, input.id),
          rotate: () => collections.rotateCollectionShareLink(client, input.id),
        },
        itinerary: {
          disable: () => persistence.disableItineraryShareLink(input.id),
          mint: () => persistence.mintItineraryShareLink(input.id),
          rotate: () => persistence.rotateItineraryShareLink(input.id),
        },
      };

      await wordOf(wordOf(writes, input.kind, "the kind"), input.verb, "the verb")();
      expect(requests, "one request per verb").toHaveLength(1);

      return requests[0];
    }

    if (input.ask === "tools") {
      const { shareLinkToolContracts } =
        await import("../../../packages/studio/src/share/contracts/shareLink.ts");

      return Object.keys(shareLinkToolContracts).sort();
    }

    if (input.ask === "kinds") return link.shareLinkTargetSchema.shape.kind.options;

    const target =
      input.collectionId === undefined
        ? { itineraryId: input.itineraryId, shareToken: input.shareToken }
        : { collectionId: input.collectionId, shareToken: input.shareToken };

    if (input.ask === "read") {
      // Through the transport, as a visitor's surface reads: the token is taken back off the
      // link the builder wrote, under the parameter the fixture names, and a read of an
      // operation a share link reaches is made with it as the whole credential. What that read
      // carried is the answer, so a token sent in the request line fails here.
      const { MountayaTransport } =
        await import("../../../packages/client/src/core/rules/transport.ts");
      const { header, path, tokenParameter } = fixtureBody.constants;
      const followed = new URL(link.buildShareSrc(input.origin, target));
      let requested;
      let sent;

      expect(followed.pathname, "the link's path").toBe(path);

      const transport = new MountayaTransport({
        baseUrls: { rest: "https://api.test" },
        credential: { shareToken: followed.searchParams.get(tokenParameter) },
        fetch: async (url, init) => {
          requested = new URL(url);
          sent = init;

          return new Response("{}", { status: 200 });
        },
        retry: { maxRetries: 0 },
      });

      await transport.requestRaw({
        acceptsShareToken: true,
        idempotent: true,
        method: "GET",
        operationId: "conformance",
        path: "/v1/conformance",
        surface: "rest",
      });

      // The headers the read carried, less those every request carries whatever its credential,
      // which the fixture's credential headers leave out: the media type it accepts, the language
      // it asks for (`*` from a client given none), and the SDK it names.
      const perRequest = new Set(["Accept", "Accept-Language", "X-Mountaya-Client"]);
      const headers = Object.fromEntries(
        Object.entries(sent.headers).filter(([name]) => !perRequest.has(name)),
      );

      expect(Object.keys(headers), "the header the fixture names").toStrictEqual([header]);

      return { headers, query: [...requested.searchParams.keys()] };
    }

    return input.origin === undefined
      ? link.buildShareSearch(target)
      : link.buildShareSrc(input.origin, target);
  },

  "studio.tools.dispatch": async ({ input }) => {
    // One tool built from the case's words and one dispatch of it, through the bus a studio
    // registers its own tools on. The schema accepts one input and the case sends that one or
    // another, so "an input the schema rejects" is the schema's answer and not this runner's.
    const { ToolBus } = await import("../../../packages/studio/src/bus/rules/bus.ts");
    const { z } = await import("zod");
    const bus = new ToolBus();
    let handlerRan = false;

    // What each word of a case stands for: the value the dispatch sends, what the context
    // answers a confirmation with, and what the tool's function does. `none` and `absent` are
    // both a context that offers no confirmation: the first beside a tool that asks for none,
    // the second beside one that does.
    const inputs = { invalid: "an input the schema rejects", valid: true };
    const confirmations = {
      absent: undefined,
      approve: async () => true,
      decline: async () => false,
      none: undefined,
      throws: async () => {
        throw new Error("the confirmation of this case throws");
      },
    };
    const preconditions = {
      none: undefined,
      passes: () => null,
      refuses: () => ({
        code: "edit-in-progress",
        error: "the precondition of this case refuses",
        ok: false,
      }),
      throws: () => {
        throw new Error("the precondition of this case throws");
      },
    };
    const handlers = {
      answers: () => ({ ok: true, summary: "ran" }),
      throws: () => {
        throw new Error("the handler of this case throws");
      },
    };

    // A word this runner does not know fails its case. Read as the nearest word it knows, a
    // misspelt one would pass here and fail in a harness that reads the fixture as written.
    expect([true, false], `registered ${JSON.stringify(input.registered)}`).toContain(
      input.registered,
    );
    expect(Object.keys(inputs), `the input ${JSON.stringify(input.input)}`).toContain(input.input);
    expect(
      Object.keys(confirmations),
      `the confirmation ${JSON.stringify(input.confirmation)}`,
    ).toContain(input.confirmation);
    expect(Object.keys(handlers), `the handler ${JSON.stringify(input.handler)}`).toContain(
      input.handler,
    );
    const precondition = wordOf(preconditions, input.precondition, "the precondition");

    if (input.registered) {
      bus.register({
        capability: input.capability,
        description: "A tool built from one case of the dispatch fixture.",
        handler: () => {
          handlerRan = true;

          return handlers[input.handler]();
        },
        input: z.object({ accepted: z.literal(true) }),
        name: "conformance.dispatch",
        precondition,
        requiresConfirmation: input.confirmation !== "none",
      });
    }

    const confirm = confirmations[input.confirmation];

    // Awaited with no `catch`: the rule's last clause is that every outcome is a result, so a
    // dispatch that rejects fails its case here, as the error it raised.
    const result = await bus.dispatchUnsafe(
      { capabilities: new Set(input.held), ...(confirm === undefined ? {} : { confirm }) },
      "conformance.dispatch",
      { accepted: inputs[input.input] },
    );

    return { code: result.ok ? null : (result.code ?? null), handlerRan, ok: result.ok };
  },

  "studio.tools.output": async ({ input }) => {
    // One tool built from the case's words and one dispatch of it, through the bus a studio runs
    // or the checking bus `@mountaya/studio/testing` builds its buses on, read from its module so
    // a case loads none of the studio's own handlers.
    const { ToolBus } = await import("../../../packages/studio/src/bus/rules/bus.ts");
    const { toolNoDataSchema } =
      await import("../../../packages/studio/src/bus/contracts/noData.ts");
    const { createCheckedToolBus } =
      await import("../../../packages/studio/src/testing/checkedBus.ts");
    const { z } = await import("zod");

    const buses = { checking: () => createCheckedToolBus(), shipped: () => new ToolBus() };
    const outputs = {
      "no-data": toolNoDataSchema,
      none: undefined,
      summary: z.strictObject({ summary: z.string() }),
    };
    const answers = {
      inside: { data: { summary: "ran" }, ok: true, summary: "ran" },
      "no-data": { ok: true, summary: "ran" },
      outside: { data: { summary: 3 }, ok: true, summary: "ran" },
      "past-strict": { data: { extra: 1, summary: "ran" }, ok: true, summary: "ran" },
      refusal: { code: "conflict", error: "the tool of this case refuses", ok: false },
    };
    const bus = wordOf(buses, input.bus, "the bus")();
    const output = wordOf(outputs, input.output, "the output");
    const answer = wordOf(answers, input.answer, "the answer");
    const name = "conformance.output";

    bus.register({
      capability: "authenticated",
      description: "A tool built from one case of the output fixture.",
      handler: () => answer,
      input: z.object({}),
      name,
      ...(output === undefined ? {} : { output }),
    });

    try {
      const result = await bus.dispatchUnsafe(
        { capabilities: new Set(["authenticated"]) },
        name,
        {},
      );

      return {
        data: result.ok ? (result.data ?? null) : null,
        namesTool: false,
        ok: result.ok,
        settles: "result",
      };
    } catch (error) {
      return {
        data: null,
        namesTool: String(error?.message).includes(name),
        ok: null,
        settles: "rejection",
      };
    }
  },

  "studio.engines.lifecycle": async ({ input }) => {
    // The pace engine, the shape every studio engine follows, with one question per itinerary: a
    // step from one itinerary to another is a question the engine moves on from, where a step in
    // rate alone would keep the previous answer on screen, which is that engine's own rule and
    // none of the lifecycle's.
    const { ItineraryPaceEngine } =
      await import("../../../packages/studio/src/itinerary/engines/itineraryPace.ts");

    const requests = [];
    const open = [];
    // An answer names its question by a total no other question shares.
    const totals = new Map();
    const totalOf = (question) => {
      if (!totals.has(question)) totals.set(question, totals.size + 1);

      return totals.get(question);
    };

    // The one read the engine makes, recorded and held open until a `settle` step answers it. The
    // abort signal the engine hands over is left unread on purpose: an answer delivered for a
    // request the engine abandoned is the harder half of "never shows an answer to a question it
    // has moved on from".
    const client = {
      studio: {
        itineraries: {
          getItineraryPace: ({ itinerary_id: question }) => {
            requests.push(question);

            return new Promise((resolve) => {
              open.push({ question, resolve });
            });
          },
        },
      },
    };
    const configurationFor = (question) => ({ client, itineraryId: question, speedKmh: 5 });

    vi.useFakeTimers();

    try {
      const engine = new ItineraryPaceEngine(configurationFor(null));
      const held = [];

      const play = {
        configure: ({ question }) => engine.configure(configurationFor(question)),
        dispose: () => engine.dispose(),
        release: () => held.pop()(),
        settle: ({ question }) => {
          for (const request of open.splice(0)) {
            if (request.question !== question) {
              open.push(request);
              continue;
            }

            request.resolve({ data: { duration: totalOf(question), segments: [] } });
          }
        },
        subscribe: () => held.push(engine.subscribe(() => undefined)),
        // Past the engine's own debounce, whatever a later version sets it to within a second.
        wait: () => vi.advanceTimersByTimeAsync(1_000),
      };

      for (const step of input.steps) {
        expect(Object.keys(play), `the step ${JSON.stringify(step.step)}`).toContain(step.step);
        await play[step.step](step);
        // Every continuation the step queued runs before the next one is played, an answer's
        // included.
        await vi.advanceTimersByTimeAsync(0);
      }

      const shown = engine.getSnapshot();
      const answered = [...totals].find(([, total]) => total === shown?.durationSeconds);

      expect(shown === null || answered !== undefined, "a snapshot this case can name").toBe(true);
      // Read first, then put down: a case that ends on a live engine leaves no timer behind.
      engine.dispose();

      return { answer: answered?.[0] ?? null, requests };
    } finally {
      vi.useRealTimers();
    }
  },

  "studio.agent.replay": async ({ input }) => {
    // The case's frames as one scripted run, read by an engine built for the case, so it holds
    // no memory of the run: the marker is all that tells it a call was answered. Neither seam is
    // handed a call id, so each scripted tool is named for its id and the name is what is
    // recorded.
    const { AgentEngine, createAgentScriptedTransport } = await import("@mountaya/elements/agent");

    // The members each event requires past the ones the fixture states.
    const completed = {
      "confirm-required": (frame) => ({ name: frame.tool_call_id, ...frame }),
      "tool-abandoned": (frame) => frame,
      "tool-call": (frame) => ({ input: {}, name: frame.tool_call_id, target: "client", ...frame }),
      "tool-result": (frame) => frame,
    };

    const dispatched = [];
    const prompted = [];
    const engine = new AgentEngine({
      bus: {
        dispatchFromModel: async (_context, name) => {
          dispatched.push(name);

          return { ok: true, summary: `ran ${name}` };
        },
        manifest: () => [],
      },
      confirmServerTool: async ({ name }) => {
        prompted.push(name);

        return true;
      },
      ctx: { capabilities: new Set() },
      observer: {},
      transport: createAgentScriptedTransport(() => [
        ...input.frames.map((frame) => {
          expect(Object.keys(completed), `the frame type ${frame.type}`).toContain(frame.type);

          return completed[frame.type](frame);
        }),
        { reason: "completed", type: "done" },
      ]),
    });

    try {
      await engine.start("replay", "0d9c2b7a-1e4f-4c3b-8a6d-5f7e9b1c2d3e");
    } finally {
      engine.dispose();
    }

    return { dispatched, prompted };
  },

  "studio.embed.framing": async ({ input }) => {
    // The framing engine over a map double whose fits and paints wait for the case's steps. The
    // double's fit lands on one camera whatever it frames, so a pan lock is a function of the
    // canvas it is sized for and of nothing else, which is what lets `lockCovers` be read back.
    const { EmbedFramingEngine } =
      await import("../../../packages/studio/src/embed/engines/embedFraming.ts");
    const { embedConstraintsFor } =
      await import("../../../packages/studio/src/embed/rules/embedConstraints.ts");
    const { embedFitPadding } = await import("@mountaya/elements/profile");
    const { createMapClientStub } = await import("@mountaya/elements/testing");

    const camera = { center: [6.5, 45.5], zoom: 8 };
    const sections = { showAnalysis: false, showCharacteristics: false, showElevation: false };
    const sizeOf = (size) => (size === null ? null : { height: size[1], width: size[0] });
    const zoomRangeOf = ({ max, min }) => ({ zoomMax: max, zoomMin: min });

    const itineraries = embedItineraries();

    const written = [];
    const paints = [];
    const fitsOnTheirWay = [];
    const settles = [];
    let fits = 0;

    const client = createMapClientStub({
      cameraForBounds: () => camera,
      setConstraints: (constraints) => {
        written.push(constraints);
      },
      waitForRender: () =>
        new Promise((resolve) => {
          paints.push(resolve);
        }),
    });

    const configurationOf = (step) => ({
      canvasSize: sizeOf(step.canvas),
      client,
      configuredItineraryId: step.configuredId,
      expectsItinerary: step.expects,
      fit: () => {
        fits += 1;

        return new Promise((resolve) => {
          fitsOnTheirWay.push(resolve);
        });
      },
      itinerary: itineraries.itineraryOf(step.itinerary),
      lockCanvasSize: sizeOf(step.layout),
      measuredPanelHeight: null,
      // A settle reports the extent it framed, which names its itinerary: each has its own.
      onFramed: (bounds) => {
        const framed = itineraries.idFramedBy(bounds);

        expect(bounds === null || framed !== null, "a settle this case can name").toBe(true);
        settles.push(framed);
      },
      sections,
      zoomRange: zoomRangeOf(step.zoom),
    });

    const [opening, ...later] = input.steps;

    expect(opening.step, "the first step, which opens the embed").toBe("configure");

    const engine = new EmbedFramingEngine(configurationOf(opening));
    const release = engine.subscribe(() => undefined);

    const play = {
      configure: (step) => engine.configure(configurationOf(step)),
      "fit-done": () => {
        for (const land of fitsOnTheirWay.splice(0)) land();
      },
      paint: () => {
        for (const seen of paints.splice(0)) seen();
      },
    };
    // Every continuation already queued runs before the next step is played.
    const afterPendingWork = () =>
      new Promise((resolve) => {
        setImmediate(resolve);
      });

    try {
      await afterPendingWork();

      for (const step of later) {
        expect(Object.keys(play), `the step ${JSON.stringify(step.step)}`).toContain(step.step);
        play[step.step](step);
        await afterPendingWork();
      }
    } finally {
      release();
      engine.dispose();
    }

    const lockCovers = embedLockCover({
      // Every width and height the case states, in the steps that state a canvas.
      sizes: input.steps
        .filter((step) => step.step === "configure")
        .flatMap((step) => [step.canvas, step.layout])
        .filter(Boolean),
      // The lock a canvas takes, through the rule the engine sizes its own with.
      sizedFor: (size) =>
        embedConstraintsFor({
          bounds: [6, 45, 7, 46],
          canvasSize: sizeOf(size),
          framing: camera,
          padding: embedFitPadding(sections, null),
          zoomRange: zoomRangeOf(opening.zoom),
        }).maxBounds,
      written,
    });

    return { fits, lockCovers, settles };
  },
};
