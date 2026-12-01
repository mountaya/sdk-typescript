import type { LineString } from "geojson";
import { afterEach, expect, onTestFinished, test, vi } from "vite-plus/test";

import {
  type ItineraryImportConfirmParams,
  type ItineraryImportPreview,
  MountayaApiError,
  MountayaConflictError,
  MountayaRateLimitError,
} from "@mountaya/client";

import { fakeStudioClient } from "../../../test/clientTestHelpers.js";
import { confirmItineraryImport, previewItineraryImport } from "./restItineraryImport.js";

const client = fakeStudioClient();

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
    status,
  });

/**
 * makeFetchSpy builds a fetch stub typed as (url, init) so reading its recorded
 * call yields a [string, RequestInit] tuple: the request fns always call fetch
 * with a url string + an init, so the narrowed signature is faithful. It returns
 * the spy already installed as the global fetch.
 */
const makeFetchSpy = (response: () => Response) => {
  const spy = vi.fn((_url: string, _init: RequestInit): Promise<Response> =>
    Promise.resolve(response()),
  );
  vi.stubGlobal("fetch", spy);

  return spy;
};

/**
 * firstCall returns the single recorded [url, init] tuple of a fetch spy,
 * throwing if the request fn never called fetch, so the assertions that follow
 * read a defined tuple rather than guarding undefined at every site.
 */
const firstCall = (spy: ReturnType<typeof makeFetchSpy>): [string, RequestInit] => {
  const call = spy.mock.calls[0];
  if (!call) {
    throw new Error("expected fetch to have been called");
  }

  return call;
};

const routedLine: LineString = {
  coordinates: [
    [0, 0],
    [1, 1],
  ],
  type: "LineString",
};

/** previewBody is a minimal well-formed preview envelope the server returns. */
const previewBody = (): { data: ItineraryImportPreview } => ({
  data: {
    activity_id: "act-1",
    name: "Imported loop",
    segments: [
      {
        color: "#1c7ed6",
        linestring: { geojson: routedLine, mode: "linestring" },
        name: "Approach",
        recommendation: "linestring",
        recommendation_reason: "route-failed",
        speed: 4.2,
      },
    ],
    warnings: ["track-empty"],
    waypoints: [{ geojson: { coordinates: [5, 5], type: "Point" }, mode: "point", name: "Hut" }],
  },
});

const sampleFile = (): File => new File(["<gpx/>"], "track.gpx", { type: "application/gpx+xml" });

afterEach(() => {
  vi.useRealTimers();
});

test("previewItineraryImport posts multipart WITHOUT a Content-Type header", async () => {
  // fetch sets multipart/form-data with the generated boundary itself when the body is a
  // FormData; a manual Content-Type would clobber the boundary. The upload is the one
  // public operation that is not JSON, so this is also the assertion that the client
  // carries a FormData through untouched rather than serializing it to "{}".
  const fetchSpy = makeFetchSpy(() => jsonResponse(previewBody()));

  await previewItineraryImport(client, {
    file: sampleFile(),
    provider: "gpx",
  });

  const [url, init] = firstCall(fetchSpy);
  expect(url).toBe("https://api.test/v1/itineraries/preview");
  expect(init.body).toBeInstanceOf(FormData);
  expect(new Headers(init.headers).has("Content-Type")).toBe(false);
  // The form carries the file + provider; absent overrides are omitted so the
  // server reads its own defaults.
  const body = init.body as FormData;
  expect(body.get("provider")).toBe("gpx");
  expect(body.get("file")).toBeInstanceOf(File);
  expect(body.has("granularity")).toBe(false);

  vi.unstubAllGlobals();
});

test("previewItineraryImport appends the activity, owner and granularity to the multipart body when present", async () => {
  const fetchSpy = makeFetchSpy(() => jsonResponse(previewBody()));

  await previewItineraryImport(client, {
    activityId: "act-9",
    file: sampleFile(),
    granularity: "single",
    organizationId: "org-2",
    provider: "fit",
  });

  const [, init] = firstCall(fetchSpy);
  const body = init.body as FormData;
  expect(body.get("activity_id")).toBe("act-9");
  expect(body.get("organization_id")).toBe("org-2");
  expect(body.get("granularity")).toBe("single");

  vi.unstubAllGlobals();
});

test("previewItineraryImport sends only the parts the form declares", async () => {
  // The form is closed: a part it does not declare is a 400 naming it. An itinerary is imported
  // from a file, so no language for a remote service to answer in rides along.
  const fetchSpy = makeFetchSpy(() => jsonResponse(previewBody()));

  await previewItineraryImport(client, {
    activityId: "act-9",
    file: sampleFile(),
    granularity: "auto",
    organizationId: "org-2",
    provider: "gpx",
  });

  const [, init] = firstCall(fetchSpy);
  const body = init.body as FormData;
  expect([...body.keys()].sort()).toEqual([
    "activity_id",
    "file",
    "granularity",
    "organization_id",
    "provider",
  ]);

  vi.unstubAllGlobals();
});

test("previewItineraryImport Zod-parses the response into the preview shape", async () => {
  vi.stubGlobal("fetch", async () => jsonResponse(previewBody()));

  const preview = await previewItineraryImport(client, {
    activityId: "act-1",
    file: sampleFile(),
    provider: "gpx",
  });

  expect(preview.name).toBe("Imported loop");
  expect(preview.warnings).toEqual(["track-empty"]);
  expect(preview.segments[0]?.recommendation).toBe("linestring");
  expect(preview.segments[0]?.recommendation_reason).toBe("route-failed");

  vi.unstubAllGlobals();
});

test("previewItineraryImport keeps a segment's moving speed through the parse", async () => {
  // The parse strips every key it does not name, and the speed a timed source yields is what
  // seeds the draft segment's pace. Stripped, every imported segment would fall back to the
  // activity default whatever the recording said.
  vi.stubGlobal("fetch", async () => jsonResponse(previewBody()));

  const preview = await previewItineraryImport(client, {
    activityId: "act-1",
    file: sampleFile(),
    provider: "gpx",
  });

  expect(preview.segments[0]?.speed).toBe(4.2);

  vi.unstubAllGlobals();
});

test("previewItineraryImport reads a segment the server recommends routing as carrying no reason", async () => {
  // The reason says why the recorded line was recommended, so a segment recommended for
  // routing carries null rather than an empty string.
  const body = previewBody();
  const [segment] = body.data.segments;
  if (!segment) {
    throw new Error("expected a fixture segment");
  }
  body.data.segments = [{ ...segment, recommendation: "directions", recommendation_reason: null }];
  vi.stubGlobal("fetch", async () => jsonResponse(body));

  const preview = await previewItineraryImport(client, {
    activityId: "act-1",
    file: sampleFile(),
    provider: "gpx",
  });

  expect(preview.segments[0]?.recommendation_reason).toBeNull();

  vi.unstubAllGlobals();
});

test("previewItineraryImport refuses a reason or a warning outside the contract's closed sets", async () => {
  // Both are closed enums a renderer maps to copy exhaustively, so a code outside them is a
  // malformed preview rather than a sentence to guess at. A locale key is refused like any
  // other stranger.
  const { data } = previewBody();
  const [segment] = data.segments;
  if (!segment) {
    throw new Error("expected a fixture segment");
  }
  const reasonBody = {
    data: {
      ...data,
      segments: [{ ...segment, recommendation_reason: "itineraries.import.route_failed" }],
    },
  };
  vi.stubGlobal("fetch", async () => jsonResponse(reasonBody));

  await expect(
    previewItineraryImport(client, {
      activityId: "act-1",
      file: sampleFile(),
      provider: "gpx",
    }),
  ).rejects.toThrow();

  const warningBody = { data: { ...data, warnings: ["import.warning.elevation_missing"] } };
  vi.stubGlobal("fetch", async () => jsonResponse(warningBody));

  await expect(
    previewItineraryImport(client, {
      activityId: "act-1",
      file: sampleFile(),
      provider: "gpx",
    }),
  ).rejects.toThrow();

  vi.unstubAllGlobals();
});

test("previewItineraryImport carries the analysis stretches through the parse", async () => {
  // Left out of the schema, these arrays would be stripped by Zod, and the import review's
  // elevation panel would draw a bare curve with no way-type, surface or difficulty bands:
  // the bulk of "what did I get" for a file someone just uploaded. Nothing recomputes them
  // for a staged draft, so this parse is the only thing standing between the server's
  // measurement and the panel.
  const body = previewBody();
  const [segment] = body.data.segments;
  if (!segment) {
    throw new Error("the fixture must carry a segment");
  }

  segment.linestring.slope_info = [{ from_index: 0, to_index: 4, value: 7.5 }];
  segment.linestring.surface_info = [{ from_index: 0, to_index: 4, value: "gravel" }];
  segment.linestring.way_type_info = [{ from_index: 0, to_index: 4, value: "track" }];
  segment.linestring.trail_difficulty_info = [
    { from_index: 0, to_index: 4, value: "mountain-hiking" },
  ];

  vi.stubGlobal("fetch", async () => jsonResponse(body));

  const preview = await previewItineraryImport(client, {
    activityId: "act-1",
    file: sampleFile(),
    provider: "gpx",
  });

  const parsed = preview.segments[0]?.linestring;
  expect(parsed?.slope_info).toEqual([{ from_index: 0, to_index: 4, value: 7.5 }]);
  expect(parsed?.surface_info).toEqual([{ from_index: 0, to_index: 4, value: "gravel" }]);
  expect(parsed?.way_type_info).toEqual([{ from_index: 0, to_index: 4, value: "track" }]);
  expect(parsed?.trail_difficulty_info).toEqual([
    { from_index: 0, to_index: 4, value: "mountain-hiking" },
  ]);

  vi.unstubAllGlobals();
});

test("previewItineraryImport reads every nullable member the server sends as null", async () => {
  // The contract types the four analysis arrays, the scalar metrics and the speed as nullable:
  // a 2D source has no elevation and an activity the graph cannot analyse has no bands, and the
  // server may state either as an explicit null rather than leave the member out. A parse that
  // refused null would fail the whole preview, and with it every such import.
  const body = previewBody();
  const [segment] = body.data.segments;
  if (!segment) {
    throw new Error("the fixture must carry a segment");
  }

  const measuredNothing = {
    altitude_max: null,
    altitude_min: null,
    ascent: null,
    descent: null,
    distance: null,
    duration: null,
    gradient_max: null,
    gradient_min: null,
    slope_info: null,
    surface_info: null,
    trail_difficulty_info: null,
    way_type_info: null,
  };
  body.data.segments = [
    {
      ...segment,
      directions: { geojson: routedLine, mode: "directions", ...measuredNothing },
      linestring: { geojson: routedLine, mode: "linestring", ...measuredNothing },
      recommendation_reason: null,
      speed: null,
    },
  ];
  body.data.description = null;
  vi.stubGlobal("fetch", async () => jsonResponse(body));

  const preview = await previewItineraryImport(client, {
    activityId: "act-1",
    file: sampleFile(),
    provider: "gpx",
  });

  expect(preview.description).toBeNull();
  expect(preview.segments[0]).toMatchObject({
    directions: measuredNothing,
    linestring: measuredNothing,
    recommendation_reason: null,
    speed: null,
  });

  vi.unstubAllGlobals();
});

test("previewItineraryImport reads a candidate whose analysis members are left out", async () => {
  // The same "measured nothing", stated by omission: the parse accepts both spellings.
  vi.stubGlobal("fetch", async () => jsonResponse(previewBody()));

  const preview = await previewItineraryImport(client, {
    activityId: "act-1",
    file: sampleFile(),
    provider: "gpx",
  });

  expect(preview.segments[0]?.linestring).toEqual({ geojson: routedLine, mode: "linestring" });

  vi.unstubAllGlobals();
});

test("previewItineraryImport rejects an analysis array that is neither a list nor null", async () => {
  const body = previewBody();
  const [segment] = body.data.segments;
  if (!segment) {
    throw new Error("the fixture must carry a segment");
  }

  vi.stubGlobal("fetch", async () =>
    jsonResponse({
      data: {
        ...body.data,
        segments: [{ ...segment, linestring: { ...segment.linestring, slope_info: "none" } }],
      },
    }),
  );

  await expect(
    previewItineraryImport(client, {
      activityId: "act-1",
      file: sampleFile(),
      provider: "gpx",
    }),
  ).rejects.toThrow();

  vi.unstubAllGlobals();
});

test("previewItineraryImport rejects an analysis value outside the wire vocabulary", async () => {
  // The enums are duplicated here because api is a leaf; validating them is what makes
  // the copy worth having, so a stretch classified with something the app cannot colour
  // fails at the boundary rather than rendering a blank band.
  const body = previewBody();
  const [segment] = body.data.segments;
  if (!segment) {
    throw new Error("the fixture must carry a segment");
  }

  segment.linestring.surface_info = [
    { from_index: 0, to_index: 4, value: "lunar-regolith" as never },
  ];

  vi.stubGlobal("fetch", async () => jsonResponse(body));

  await expect(
    previewItineraryImport(client, {
      activityId: "act-1",
      file: sampleFile(),
      provider: "gpx",
    }),
  ).rejects.toThrow();

  vi.unstubAllGlobals();
});

test("previewItineraryImport rejects a malformed preview body rather than blind-casting it", async () => {
  // A preview missing its required `segments` array is malformed; the request fn
  // parses (not blind-casts) the body because the user must trust the
  // warnings/fallbacks it carries, so a bad payload throws before seeding a draft.
  vi.stubGlobal("fetch", async () =>
    jsonResponse({ data: { activity_id: "act-1", name: "x", warnings: [] } }),
  );

  await expect(
    previewItineraryImport(client, {
      activityId: "act-1",
      file: sampleFile(),
      provider: "gpx",
    }),
  ).rejects.toThrow();

  vi.unstubAllGlobals();
});

test("previewItineraryImport throws a typed API error carrying the refusal's status", async () => {
  vi.stubGlobal("fetch", async () =>
    jsonResponse({ errors: [{ message: "That file is not a track we can read." }] }, 422),
  );

  const failed = previewItineraryImport(client, {
    activityId: "act-1",
    file: sampleFile(),
    provider: "gpx",
  });

  await expect(failed).rejects.toBeInstanceOf(MountayaApiError);
  await expect(failed).rejects.toMatchObject({
    errors: [{ message: "That file is not a track we can read." }],
    status: 422,
  });

  vi.unstubAllGlobals();
});

const confirmParams = (): ItineraryImportConfirmParams => ({
  activity_id: "act-1",
  is_private: false,
  name: "Imported loop",
  segments: [{ geojson: routedLine, mode: "linestring", name: "Approach" }],
  waypoints: [],
});

test("previewItineraryImport does not sit out the wait a 429 names: the refusal comes back, carrying it", async () => {
  // Left to the client's own policy, a preview refused for a spent rate is waited on for as
  // long as its Retry-After names, up to a minute, then sent again, twice: a minute of
  // "previewing" on the surface, and two more of the API's costliest request.
  vi.useFakeTimers();
  const spy = makeFetchSpy(
    () =>
      new Response(
        JSON.stringify({
          errors: [
            {
              extensions: { code: "RATE_LIMITED" },
              message: "Rate limit exceeded. Please try again later.",
            },
          ],
        }),
        { headers: { "content-type": "application/json", "retry-after": "30" }, status: 429 },
      ),
  );

  let outcome: unknown = "still waiting";
  void previewItineraryImport(client, { file: sampleFile(), provider: "gpx" }).then(
    () => {
      outcome = "answered";
    },
    (error: unknown) => {
      outcome = error;
    },
  );
  // A second: far less than the wait the answer named.
  await vi.advanceTimersByTimeAsync(1_000);

  expect(outcome).toBeInstanceOf(MountayaRateLimitError);
  expect(outcome).toMatchObject({ retryAfter: 30, status: 429 });
  expect(spy).toHaveBeenCalledTimes(1);
});

/**
 * rateLimited answers the refusal of a spent per-minute rate, naming the wait in `Retry-After`.
 */
const rateLimited = (retryAfter: number) => (): Response =>
  new Response(
    JSON.stringify({
      errors: [
        {
          extensions: { code: "RATE_LIMITED" },
          message: "Rate limit exceeded. Please try again later.",
        },
      ],
    }),
    {
      headers: { "content-type": "application/json", "retry-after": String(retryAfter) },
      status: 429,
    },
  );

/**
 * settledAfter sends a preview, lets the fake clock run long past any wait a repeat would take,
 * and answers how the call settled.
 */
const settledAfter = async (): Promise<unknown> => {
  const outcome = previewItineraryImport(client, { file: sampleFile(), provider: "gpx" }).then(
    () => "answered",
    (error: unknown) => error,
  );
  await vi.advanceTimersByTimeAsync(10_000);

  return outcome;
};

test.each([
  { draw: 0, retryAfter: 0 },
  { draw: 0.999, retryAfter: 0 },
  { draw: 0, retryAfter: 1 },
  { draw: 0.999, retryAfter: 1 },
  { draw: 0, retryAfter: 2 },
  { draw: 0.999, retryAfter: 2 },
])(
  "previewItineraryImport sends a preview once whatever wait its 429 names: $retryAfter s, jitter drawn at $draw",
  async ({ draw, retryAfter }) => {
    // A repeat after a short wait was decided by the jitter the client draws: a wait of none was
    // always sent again, one of a second about half the time. The refusal now comes back each
    // time, carrying the wait, for the import to say.
    vi.useFakeTimers();
    const random = vi.spyOn(Math, "random").mockReturnValue(draw);
    onTestFinished(() => random.mockRestore());
    const spy = makeFetchSpy(rateLimited(retryAfter));

    const outcome = await settledAfter();

    expect(outcome).toBeInstanceOf(MountayaRateLimitError);
    expect(outcome).toMatchObject({ status: 429 });
    expect(spy).toHaveBeenCalledTimes(1);
  },
);

test.each([
  ["a 502", () => jsonResponse({ errors: [{ message: "Bad gateway." }] }, 502)],
  ["a 503", () => jsonResponse({ errors: [{ message: "Service unavailable." }] }, 503)],
  ["a 504", () => jsonResponse({ errors: [{ message: "Gateway timeout." }] }, 504)],
])("previewItineraryImport sends a preview once after %s", async (_status, response) => {
  // A preview is counted, and the one that timed out at the gateway ran the whole of its budget:
  // sent again, it is another count and up to another minute of the same work.
  vi.useFakeTimers();
  const spy = makeFetchSpy(response);

  const outcome = await settledAfter();

  expect(outcome).toBeInstanceOf(MountayaApiError);
  expect(spy).toHaveBeenCalledTimes(1);
});

test("previewItineraryImport sends a preview once after a dropped connection", async () => {
  vi.useFakeTimers();
  const spy = vi.fn((_url: string, _init: RequestInit): Promise<Response> =>
    Promise.reject(new TypeError("fetch failed")),
  );
  vi.stubGlobal("fetch", spy);

  const outcome = await settledAfter();

  expect(outcome).not.toBe("answered");
  expect(spy).toHaveBeenCalledTimes(1);
});

test("previewItineraryImport sends under the caller's signal, and an abort is the caller's: its reason, and no repeat", async () => {
  const controller = new AbortController();
  const spy = vi.fn(
    (_url: string, init: RequestInit): Promise<Response> =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
      }),
  );
  vi.stubGlobal("fetch", spy);

  const settled = previewItineraryImport(client, {
    file: sampleFile(),
    provider: "gpx",
    signal: controller.signal,
  }).catch((error: unknown) => error);
  await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
  const reason = new DOMException("a later preview replaced this one", "AbortError");
  controller.abort(reason);

  const stillOut = new Promise((resolve) => {
    setTimeout(() => resolve("still out"), 50);
  });
  // The signal's own reason, never rewrapped as a failure of the connection.
  expect(await Promise.race([settled, stillOut])).toBe(reason);
  expect(spy).toHaveBeenCalledTimes(1);
});

test("confirmItineraryImport posts the confirm params as JSON to the confirm path", async () => {
  // `segments` rides on the stub because the confirm normalizes each segment's analysis
  // arrays on the way out; the wire always carries the list, so a stub without it would
  // describe a response the API cannot produce.
  const fetchSpy = makeFetchSpy(() =>
    jsonResponse({ data: { id: "itin-7", name: "Imported loop", segments: [] } }, 201),
  );

  const created = await confirmItineraryImport(client, confirmParams());

  const [url, init] = firstCall(fetchSpy);
  expect(url).toBe("https://api.test/v1/itineraries/import");
  expect(init.method).toBe("POST");
  expect(new Headers(init.headers).get("Content-Type")).toBe("application/json");
  expect(created?.id).toBe("itin-7");

  vi.unstubAllGlobals();
});

test("confirmItineraryImport sends the members the confirm declares, its segments' and waypoints' too", async () => {
  // The confirm is built from a draft that holds fields of its own making, and the body is
  // closed at every level: a member it does not declare, on the import or on one of its
  // entities, would be refused with a 400 naming it.
  const fetchSpy = makeFetchSpy(() =>
    jsonResponse({ data: { id: "itin-7", name: "Imported loop", segments: [] } }, 201),
  );
  // Held in variables of their own, as a draft holds them, so the compiler reads each as the
  // value it is rather than as a literal of the params.
  const segment = {
    geojson: routedLine,
    localId: "seg-draft",
    mode: "linestring" as const,
    name: "Approach",
  };
  const waypoint = {
    geojson: { coordinates: [6, 45], type: "Point" as const },
    mode: "point" as const,
    name: "Hut",
    selected: true,
  };
  const draft = {
    ...confirmParams(),
    draftId: "draft-1",
    segments: [segment],
    waypoints: [waypoint],
  };

  await confirmItineraryImport(client, draft);

  const [, init] = firstCall(fetchSpy);
  expect(JSON.parse(String(init.body))).toEqual({
    activity_id: "act-1",
    is_private: false,
    name: "Imported loop",
    segments: [{ geojson: routedLine, mode: "linestring", name: "Approach" }],
    waypoints: [{ geojson: { coordinates: [6, 45], type: "Point" }, mode: "point", name: "Hut" }],
  });

  vi.unstubAllGlobals();
});

test("confirmItineraryImport sends no source even where a draft carries one", async () => {
  // An itinerary is imported from a file, so the confirm declares no upstream source, and a
  // member it does not declare would be refused with a 400 naming it.
  const fetchSpy = makeFetchSpy(() =>
    jsonResponse({ data: { id: "itin-7", name: "Imported loop", segments: [] } }, 201),
  );
  const draft = { ...confirmParams(), external_source: { id: "123", provider: "gpx" } };

  await confirmItineraryImport(client, draft);

  const [, init] = firstCall(fetchSpy);
  expect(JSON.parse(String(init.body))).not.toHaveProperty("external_source");

  vi.unstubAllGlobals();
});

test("confirmItineraryImport throws a typed conflict on the 409 name clash", async () => {
  // The confirm surface answers a 409 by asking for a different name, so the class has to
  // survive the throw: a bare Error would classify as "internal" and the dialog would
  // report a fault instead of the one thing the user can fix.
  vi.stubGlobal("fetch", async () =>
    jsonResponse({ errors: [{ message: "An itinerary already carries that name." }] }, 409),
  );

  await expect(confirmItineraryImport(client, confirmParams())).rejects.toBeInstanceOf(
    MountayaConflictError,
  );

  vi.unstubAllGlobals();
});

/** The 409 a repeat of the confirm's key answers once the import was made, with `metadata`. */
const madeAnswer = (metadata?: Readonly<Record<string, unknown>>): Response =>
  jsonResponse(
    {
      errors: [{ extensions: { code: "IDEMPOTENCY_ANSWER_UNAVAILABLE" }, message: "Made." }],
      ...(metadata === undefined ? {} : { extensions: { metadata } }),
    },
    409,
  );

test("confirmItineraryImport reads the itinerary a made confirm's Location names, sent once", async () => {
  const answers = [
    () => madeAnswer({ location: "/v1/itineraries/itin-7", status: 201 }),
    () => jsonResponse({ data: { id: "itin-7", name: "Imported loop", segments: [] } }),
  ];
  const fetchSpy = vi.fn(async (_url: string, _init: RequestInit) => {
    const next = answers.shift();
    if (next === undefined) {
      throw new Error("no answer left for this call");
    }

    return next();
  });
  vi.stubGlobal("fetch", fetchSpy);

  const created = await confirmItineraryImport(client, confirmParams());

  expect(created?.id).toBe("itin-7");
  expect(fetchSpy.mock.calls.map(([url, init]) => `${init.method ?? "GET"} ${url}`)).toEqual([
    "POST https://api.test/v1/itineraries/import",
    "GET https://api.test/v1/itineraries/itin-7",
  ]);

  vi.unstubAllGlobals();
});

test("confirmItineraryImport answers null for a made confirm whose answer names nothing", async () => {
  const fetchSpy = makeFetchSpy(() => madeAnswer({ status: 504 }));

  await expect(confirmItineraryImport(client, confirmParams())).resolves.toBeNull();
  expect(fetchSpy).toHaveBeenCalledTimes(1);

  vi.unstubAllGlobals();
});
