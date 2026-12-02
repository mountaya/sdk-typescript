// The conformance runners for the studio's rules that are pure functions over segments, drafts,
// activities, the sun, a zone's ring, a store and a thrown API failure, and for what the video
// verbs refuse before they run.
//
// `scripts/check/contract/conformance.test.mjs` spreads this object into its `RUNNERS` and holds it
// to the registry with every other runner module: an id the registry declares and no runner answers
// fails that suite, and a runner here for an id the registry dropped fails it too.
//
// A runner takes `{ fixtureBody, input, name }` (the whole fixture, one case's input, that case's
// name) and returns what the case expects, rebuilt from `input` alone: a runner that ignored its
// input would pass against any file. It imports the rule it drives inside its own body, through
// the specifier a consumer writes (`@mountaya/studio`, `@mountaya/studio/time`), which the root
// vitest config resolves to the package's source: a rule that left the published surface fails
// its capability here, and a case that fails names the rule and not a module that failed to load.
//
// Where a fixture states a constant its cases count against (the router's waypoint ceiling, the
// fewest members a group holds), the runner holds the package's own constant equal to it, so a
// figure that moved on one side alone fails every case that reads it.
import { expect } from "vite-plus/test";

import { wordOf } from "./conformanceWords.mjs";

/**
 * A stored segment built from a merge case's words: the engine it is drawn by, the group it sits
 * in and the vias its line is drawn through.
 *
 * The geometry is the shape a segment is read back in, the line beside the points it was drawn
 * through, in one collection. The merge rule counts the points, so every count a case states is
 * the count the rule reads.
 */
const storedSegment = ({ engine, group, id, vias }) => ({
  geojson: {
    geometries: [
      { coordinates: vias, type: "LineString" },
      { coordinates: vias, type: "MultiPoint" },
    ],
    type: "GeometryCollection",
  },
  group_id: group,
  id,
  mode: engine,
});

/** The name of the plain setter that writes `field`, as the UI store spells its setters. */
const setterOf = (field) => `set${field.charAt(0).toUpperCase()}${field.slice(1)}`;

/**
 * One runner per capability id, keyed as `sdk/registry.yaml` in `mountaya/schemas` spells it.
 */
export const studioRuleRunners = {
  "studio.segments.naming": async ({ input }) => {
    const studio = await import("@mountaya/studio");
    const rules = {
      default: () => studio.defaultSegmentName(input.index),
      group: () => studio.defaultSegmentGroupName(input.first, input.last, input.maxLength),
      isDefault: () => studio.isDefaultSegmentName(input.name),
      renumber: () => studio.renumberDefaultSegments(input.segments),
      split: () => studio.splitSegmentNames(input.name, input.siblings, input.maxLength),
    };

    return wordOf(rules, input.rule, "the rule")();
  },

  "studio.waypoints.naming": async ({ fixtureBody, input }) => {
    const { DEFAULT_WAYPOINT_ICON } = await import("@mountaya/elements/icons");
    const { waypointDefaultName, waypointDefaultNames } = await import("@mountaya/studio");
    const { defaultIcon, names } = fixtureBody.constants;

    expect(DEFAULT_WAYPOINT_ICON, "the icon a waypoint with none reads").toBe(defaultIcon);

    const waypoints = input.icons.map((icon) => ({ icon }));
    const rules = {
      nameAt: () =>
        Object.hasOwn(input, "icon")
          ? waypointDefaultName(waypoints, input.index, names, input.icon)
          : waypointDefaultName(waypoints, input.index, names),
      names: () => waypointDefaultNames(waypoints, names),
    };

    return wordOf(rules, input.rule, "the rule")();
  },

  "studio.waypoints.property-format": async ({ input }) => {
    const { waypointPropertyValueMatchesFormat } = await import("@mountaya/studio");

    return waypointPropertyValueMatchesFormat(input.value, input.format);
  },

  "studio.session-surface": async ({ input }) => {
    expect(
      [input.credential, input.token].filter((asked) => asked !== undefined),
      "a case asks of a token or of a credential, never both",
    ).toHaveLength(1);

    if (input.token !== undefined) {
      const { isStudioSessionToken } = await import("@mountaya/studio");

      // The predicate a studio host refuses a token on, before it sends anything: `allowed` is
      // whether the host sends the token, and the signature is never read.
      return { allowed: isStudioSessionToken(input.token) };
    }

    // Through the host's own gate: the hook `MountayaStudioHost`, `MountayaStudio` and
    // `MountayaStudioViewer` each read the client they ask through with, rendered on the server
    // beneath the product the case's host declares, over a client built from the credential as a
    // consumer writes it. The gate is a binding's hook rather than a published rule, so it is
    // read from source; a runner that judged the credential itself would prove a copy of the gate.
    // A host declaring nothing mounts no declaration at all, so the default is the gate's own.
    const { createElement } = await import("react");
    const { renderToString } = await import("react-dom/server");
    const { Mountaya, MountayaConfigurationError } = await import("@mountaya/client");
    const { useStudioSessionHeld } =
      await import("../../../packages/studio-react/src/host/hooks/useStudioSessionHeld.ts");
    const { StudioHostSurfaceProvider } =
      await import("../../../packages/studio-react/src/host/providers/hostSurface.tsx");

    expect([undefined, "embedding", "studio-embedded"], "a product a host declares").toContain(
      input.host.surface,
    );

    const client = new Mountaya({ credential: input.credential });
    const Probe = () => {
      useStudioSessionHeld(client, "The conformance host");

      return null;
    };
    const probe = createElement(Probe);

    try {
      renderToString(
        input.host.surface === undefined
          ? probe
          : createElement(StudioHostSurfaceProvider, { surface: input.host.surface }, probe),
      );
    } catch (refusal) {
      // A refusal is a configuration error, and anything else the render throws is a fault of
      // the runner or of the gate, which fails the case by itself.
      if (refusal instanceof MountayaConfigurationError) {
        return { allowed: false };
      }

      throw refusal;
    }

    return { allowed: true };
  },

  "studio.activities.engines": async ({ input }) => {
    const { availableEnginesForActivity, defaultEngineForActivity } =
      await import("@mountaya/studio");

    // The rule takes the activity's capabilities and nothing else of it, which is the rule: the
    // slug a case states never reaches the answer.
    return {
      default: defaultEngineForActivity(input.capabilities),
      engines: availableEnginesForActivity(input.capabilities),
    };
  },

  "studio.segments.chain": async ({ fixtureBody, input }) => {
    const studio = await import("@mountaya/studio");

    expect(["dissolves", "run", "toggleable"], "an ask this runner answers").toContain(input.ask);

    if (input.ask === "dissolves") {
      // The floor a group is held to is the contract's constant, and the rule reads the same
      // figure from the package that owns it.
      const { SEGMENT_GROUP_MIN_MEMBERS } = await import("@mountaya/elements/data");

      expect(SEGMENT_GROUP_MIN_MEMBERS, "the fewest members a group holds").toBe(
        fixtureBody.constants.groupMinMembers,
      );

      return studio.segmentGroupDissolvesOnLeave(input.members);
    }

    const chain = input.chain.map((id) => ({ id }));

    if (input.ask === "run") {
      const bounds = studio.contiguousRunBounds(chain, input.ids);

      // The predicate a validator reads and the span a range control reads are one rule: a
      // selection is a run exactly where it has bounds.
      expect(studio.isContiguousRun(chain, input.ids), "the predicate beside the bounds").toBe(
        bounds !== null,
      );

      return bounds;
    }

    if (input.ask === "toggleable") {
      // The selection is handed over as the case writes it. One that names an id twice is read
      // by the rule the run is held to, so the runner collapses nothing on the rule's behalf.
      const toggleable = studio.toggleableSegmentIds(chain, input.ids);

      // Reported in chain order, which is how a case writes it. An id the chain does not hold
      // would be lost by that ordering, so it is refused first.
      expect(
        [...toggleable].filter((id) => !input.chain.includes(id)),
        "ids offered that the chain does not hold",
      ).toStrictEqual([]);

      return input.chain.filter((id) => toggleable.has(id));
    }

    throw new Error(
      `The segment chain fixture asks ${JSON.stringify(input.ask)}, and this runner answers "run", "toggleable" and "dissolves".`,
    );
  },

  "studio.segments.merge": async ({ fixtureBody, input }) => {
    const { buildSegmentChainMerges } = await import("@mountaya/studio");
    const { DIRECTIONS_VIA_MAX } = await import("@mountaya/elements/geo");

    // The ceiling a case counts against is the contract's constant. The rule reads its own, so
    // the two are held equal here: a ceiling that moved in one place alone fails every case.
    expect(DIRECTIONS_VIA_MAX, "the router's waypoint ceiling").toBe(
      fixtureBody.constants.waypointsMax,
    );

    const [first, second] = input.segments.map(storedSegment);
    const merges = buildSegmentChainMerges([first, second], new Set(input.locked));
    const merge = merges.byFolded.get(first.id);

    // One pair, one merge, read from either side: the segment that folds and the one that
    // absorbs it name the same answer.
    expect(merge, "the merge the pair offers").toBeDefined();
    expect(merges.byAbsorber.get(second.id), "the same merge, read from the absorber").toBe(merge);
    expect([merge.segmentId, merge.intoSegmentId]).toStrictEqual([first.id, second.id]);

    // A refusal is one of the words the fixture names, so a reason the contract does not list
    // fails here under its own name.
    expect([null, ...fixtureBody.constants.reasons], "a reason the fixture names").toContain(
      merge.disabledReason,
    );

    return merge.disabledReason;
  },

  "studio.segments.group-save": async ({ fixtureBody, input }) => {
    const {
      DISPLAY_NAME_MAX_LENGTH,
      DISPLAY_NAME_MIN_LENGTH,
      segmentGroupForm,
      segmentGroupSavePlan,
    } = await import("@mountaya/studio");
    const { SEGMENT_GROUP_MIN_MEMBERS } = await import("@mountaya/elements/data");
    const { groupMinMembers, nameMaxLength, nameMinLength } = fixtureBody.constants;

    expect(SEGMENT_GROUP_MIN_MEMBERS, "the fewest members a group holds").toBe(groupMinMembers);
    expect(DISPLAY_NAME_MIN_LENGTH, "the shortest name a group takes").toBe(nameMinLength);
    expect(DISPLAY_NAME_MAX_LENGTH, "the longest name a group takes").toBe(nameMaxLength);

    // The plan reads the chain, the form and nothing else, and its answer is the case's whole
    // expectation: the steps as they would be dispatched, in order. A case that names a saved
    // group in place of a form saves the form that group opens on.
    const form = input.form ?? segmentGroupForm(input.group, input.segments);

    return segmentGroupSavePlan(input.itineraryId, input.segments, form);
  },

  "studio.video.personal": async ({ input }) => {
    const { createUiStore, videoExportSchema } = await import("@mountaya/studio");
    const { fakeViewer, studioToolBus } = await import("@mountaya/studio/testing");

    // What the session knows of the owner, by the case's word: the open itinerary's
    // organization, null for a personal one, and no record at all where it knows nothing.
    const owners = { organization: "org-1", personal: null, unknown: undefined };
    expect(Object.keys(owners), `the owner ${JSON.stringify(input.owner)}`).toContain(input.owner);
    const organization = owners[input.owner];

    // The verb is looked up by its name, so a name the studio does not register fails the case
    // here rather than running as another verb.
    const tool = studioToolBus()
      .registered()
      .find((registered) => registered.name === input.verb);
    expect(tool, `the studio registers ${input.verb}`).toBeDefined();

    const viewer = fakeViewer();
    viewer.setEntitlements(...input.entitlements);
    const ui = createUiStore();

    // Every verb but the open finds the wizard open on the itinerary, as the open leaves it.
    if (tool.name !== "studio.video.open") {
      ui.getState().setVideoExport(
        videoExportSchema.parse({
          itineraryId: "itin-1",
          plan: { mode: "smart" },
          segmentId: null,
          status: { kind: "idle" },
          step: "format",
        }),
      );
    }

    if (organization !== undefined) {
      ui.getState().setActiveItinerary({
        groups: [],
        id: "itin-1",
        organization_id: organization,
        segments: [],
        waypoints: [],
      });
    }

    const ctx = { capabilities: new Set(["authenticated"]), map: null, ui, videoMap: null, viewer };

    // What the verb refuses before it runs is its precondition's answer: a verb with none
    // refuses nothing ahead of its handler.
    const refusal = tool.precondition?.(ctx, input.input) ?? null;

    return refusal === null ? null : refusal.code;
  },

  "studio.tool-errors.thrown": async ({ input }) => {
    const { MountayaTransport } = await import("@mountaya/client");
    const { codeForThrown, failureFromThrown } = await import("@mountaya/studio");

    // The throw is the one a handler meets: a failed request through the published transport,
    // answering the case's status with an envelope whose entry carries the case's code, and with
    // the `Retry-After` the case names. An error built here by hand would hold the classifier to
    // a shape the client may never raise.
    const transport = new MountayaTransport({
      baseUrls: { rest: "https://api.test" },
      credential: { publishableKey: "pk_conformance", sessionToken: "sess_conformance" },
      fetch: async () =>
        new Response(
          JSON.stringify({
            errors:
              input.code === null ? [] : [{ extensions: { code: input.code }, message: "refused" }],
          }),
          {
            headers: input.retryAfter === null ? {} : { "Retry-After": String(input.retryAfter) },
            status: input.status,
          },
        ),
      retry: { maxRetries: 0 },
    });
    const thrown = await transport
      .request({
        idempotent: true,
        method: "GET",
        operationId: "conformance",
        path: "/v1/conformance",
        surface: "rest",
      })
      .then(
        () => {
          throw new Error(`a ${input.status} answer resolved rather than throwing`);
        },
        (error) => error,
      );

    // The wait reaches the classifier where the client puts it: on the error a 429 raises, in
    // whole seconds.
    if (input.status === 429) {
      expect(thrown.retryAfter ?? null, "the wait the answer named").toBe(input.retryAfter);
    }

    const code = codeForThrown(thrown) ?? null;

    // The result a handler returns for the throw carries the code the classifier answered.
    expect(failureFromThrown(thrown), "the result a handler returns").toMatchObject({
      code: code ?? "internal",
      ok: false,
    });

    return code;
  },

  "studio.map.interaction-scope": async ({ input }) => {
    const { mapInteractionScope } = await import("@mountaya/studio");
    // The rule reads whether each slot holds anything, so a slot that does holds a stand-in.
    const held = (flag) => (flag ? {} : null);

    return mapInteractionScope({
      activeItinerary: held(input.itineraryOpen),
      activeZone: held(input.zoneOpen),
      segmentEditSession: held(input.segmentEditing),
      waypointEditSession: held(input.waypointEditing),
      zoneEditSession: held(input.zoneEditing),
    });
  },

  "studio.edit.shortcut-hints": async ({ input }) => {
    const { editShortcuts } = await import("@mountaya/studio");

    return editShortcuts(input).map(({ action, keys }) => ({ action, keys: [...keys] }));
  },

  "studio.edit.unsaved-work": async ({ input }) => {
    const { isZoneWorkUnsaved, selectUnsavedWork } = await import("@mountaya/studio");
    const line = (handles) => ({
      geometries: [{ coordinates: handles, type: "LineString" }],
      type: "GeometryCollection",
    });
    const ring = (points) => ({ coordinates: [points], type: "Polygon" });
    const waypointDraft = (draft) => (draft === null ? null : { ...draft, poiSeed: null });
    const { segment, waypoint, zone } = input;
    const state = {
      importSession: input.stagedDraft ? { draft: {} } : null,
      itineraryFormUnsaved: input.forms.includes("itineraryForm"),
      openContent: input.stagedDraft ? "import" : null,
      segmentEditSession:
        segment === null
          ? null
          : {
              draft: segment.draft === null ? null : line(segment.draft),
              savedVias: segment.savedVias,
              seedVias: segment.seedVias,
            },
      suggestSession: null,
      waypointDetailsUnsaved: input.forms.includes("waypointDetails"),
      waypointEditSession:
        waypoint === null
          ? null
          : { draft: waypointDraft(waypoint.draft), savedDraft: waypointDraft(waypoint.saved) },
      zoneEditSession:
        zone === null ? null : { draft: ring(zone.draft), savedGeometry: ring(zone.saved) },
      zoneFormUnsaved: zone?.formUnsaved ?? false,
    };

    return { unsaved: selectUnsavedWork(state), zoneUnsaved: isZoneWorkUnsaved(state) };
  },

  "studio.drafts.disposition": async ({ input }) => {
    const { draftChangeDisposition } = await import("@mountaya/studio");

    return draftChangeDisposition({
      agentDriving: input.agentDriving,
      programmatic: input.programmatic,
    });
  },

  "studio.time.solar-position": async ({ input }) => {
    const { solarPosition } = await import("@mountaya/studio/time");

    // The point goes in as the case writes it, longitude first. The transposed case holds the
    // order: swapped on the way in, both cases of the pair would answer for the other's place.
    return solarPosition(new Date(input.at), input.point);
  },

  "studio.zones.geometry": async ({ fixtureBody, input }) => {
    const {
      wrapZoneGeometryPastRange,
      zoneCircleGeometry,
      zoneCircleParamsSchema,
      zoneReachPole,
      zoneSectorGeometry,
      zoneSectorParamsSchema,
      zoneSensorGeometry,
      zoneSensorParamsSchema,
    } = await import("@mountaya/studio");
    const { EARTH_RADIUS_METERS } = await import("@mountaya/elements/geo");

    // The sphere a ring is offset on is the contract's constant, and the builders read the same
    // figure from the package that owns it.
    expect(EARTH_RADIUS_METERS, "the radius of the sphere a ring is offset on").toBe(
      fixtureBody.constants.earthRadiusMeters,
    );

    // A case names its shape and states that shape's parameters beside it, so the parameters go
    // to the builder as the case writes them: a count the case leaves out is the builder's own
    // default, which the cases that leave one out hold to the fixture's constants.
    const { kind, ...parameters } = input;

    // A drawn ring is the reader's own: it is answered on the copy of the world it reads on.
    if (kind === "drawn") {
      return wrapZoneGeometryPastRange(parameters.geometry);
    }

    const shapes = {
      circle: { build: zoneCircleGeometry, schema: zoneCircleParamsSchema },
      sector: { build: zoneSectorGeometry, schema: zoneSectorParamsSchema },
      sensor: { build: zoneSensorGeometry, schema: zoneSensorParamsSchema },
    };

    if (!Object.hasOwn(shapes, kind)) {
      throw new Error(
        `The zone geometry fixture states a kind ${JSON.stringify(kind)}, and this runner builds "circle", "sector" and "sensor" and wraps "drawn".`,
      );
    }

    const shape = shapes[kind];
    const pole = zoneReachPole(
      parameters.center,
      kind === "sensor" ? parameters.outerRadiusMeters : parameters.radiusMeters,
      kind === "circle"
        ? undefined
        : { bearingEnd: parameters.bearingEnd, bearingStart: parameters.bearingStart },
    );

    // The schema a tool validates the shape against refuses exactly what the rule names. It is
    // asked without the counts: a case may state one the schema bounds away from a tool's
    // caller, and the builder's own cases hold the counts.
    const { arcPoints: _arcPoints, segments: _segments, ...stated } = parameters;
    expect(shape.schema.safeParse(stated).success, "the schema refuses what the rule names").toBe(
      pole === null,
    );

    return pole === null ? shape.build(parameters) : { refused: pole };
  },

  "studio.stores.observable": async ({ fixtureBody, input }) => {
    const { createUiStore } = await import("@mountaya/studio");
    const { field } = fixtureBody.constants;
    const store = createUiStore();
    const notified = [];
    const reads = [];
    const releases = [];

    for (const step of input.steps) {
      if (step.step === "read") {
        reads.push(store.getState()[field]);
      } else if (step.step === "subscribe") {
        const subscriber = notified.push(0) - 1;

        releases.push(
          store.subscribe(() => {
            notified[subscriber] += 1;
          }),
        );
      } else if (step.step === "write") {
        store.getState()[setterOf(field)](step.value);
      } else if (step.step === "release") {
        releases[step.subscriber]();
      } else {
        throw new Error(
          `The store fixture states a step ${JSON.stringify(step.step)}, and this runner plays "read", "subscribe", "write" and "release".`,
        );
      }
    }

    return { notified, reads };
  },
};
