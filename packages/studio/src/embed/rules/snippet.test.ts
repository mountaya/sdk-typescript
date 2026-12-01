import { expect, test, vi } from "vite-plus/test";

import {
  allowlistUnrestricted,
  buildEmbedIframe,
  buildEmbedSearch,
  buildEmbedSessionScript,
  buildEmbedSrc,
  buildEmbedViewHash,
  EMBED_CONFIG_FIELDS,
  EMBED_SESSION_ENDPOINT,
  embedSearchSchema,
  REQUEST_CAMERA_MESSAGE,
  REQUEST_SESSION_TOKEN_MESSAGE,
  resolveEmbedConfig,
  resolveEmbedDefaults,
  SET_SESSION_TOKEN_MESSAGE,
  setSessionTokenMessageSchema,
} from "../../index.js";
import type { EmbeddedStudioDefaultProps } from "../../rules/types.js";
import type { EmbedConfig } from "../../search/rules/params.js";

/**
 * defaultProps is a realistic default_props fixture of an organization: a mix of on/off
 * control flags, a non-default terrain, and non-empty overlay/terrain allowlists, so the
 * minimal-diff tests can both match a default (no param) and diverge from one
 * (a param). The values are deliberately not all the hardcoded fallbacks, so a
 * config equal to these resolved defaults proves the diff reads the ORGANIZATION's default,
 * not the fallback.
 */
const defaultProps: EmbeddedStudioDefaultProps = {
  preferred_language: "fr",
  preferred_theme: "dark",
  preferred_unit_length: "imperial",
  preferred_unit_pace: "per-time",
  preferred_unit_slope: "percentage",
  preferred_unit_temperature: "fahrenheit",
  segments_color: "#336699",
  terrain: "satellite",
  terrain_variant: "dark",
  with_access_restrictions: true,
  with_collection_itineraries: false,
  with_collection_zones: false,
  with_directions_control: false,
  with_download_control: true,
  with_navigation_control: false,
  with_overlays: ["weather", "slope"],
  with_overlays_control: true,
  with_preferences_control: false,
  with_profile_analysis: false,
  with_profile_characteristics: false,
  with_profile_elevation: false,
  with_profile_pace_control: true,
  with_streetview_control: true,
  with_terrains: ["topo", "satellite"],
};

/**
 * defaults is the resolved baseline buildEmbedSearch diffs against: the same
 * value the wizard initializes its form to. Resolved once and reused.
 */
const defaults: EmbedConfig = resolveEmbedDefaults(defaultProps);

/**
 * baseSearchInput is the search input every test starts from: a publishable key,
 * an itinerary id, the resolved defaults, and a config equal to those defaults. A
 * test overrides one config field to exercise a single param's emission.
 */
const baseSearchInput = {
  config: defaults,
  defaults,
  itineraryId: "itin-1",
  publishableKey: "pk_test_123",
};

/**
 * paramsOf reduces the ordered pairs to the list of param keys, so an ordering
 * assertion reads the keys without their values.
 */
const paramsOf = (pairs: Array<[string, string]>): string[] => pairs.map(([key]) => key);

/**
 * paramValue returns the first value emitted for a param, or undefined when the param
 * is absent: the readout the single-field-override tests assert on.
 */
const paramValue = (pairs: Array<[string, string]>, param: string): string | undefined =>
  pairs.find(([key]) => key === param)?.[1];

test("resolveEmbedDefaults returns the org default_props values", () => {
  // Every configurable field resolves to its organization default (not the hardcoded
  // fallback), since default_props specifies all of them.
  expect(defaults.preferredLanguage).toBe("fr");
  expect(defaults.preferredTheme).toBe("dark");
  expect(defaults.terrain).toBe("satellite");
  expect(defaults.terrainVariant).toBe("dark");
  expect(defaults.withDirectionsControl).toBe(false);
  expect(defaults.withDownloadControl).toBe(true);
  expect(defaults.withOverlays).toEqual(["weather", "slope"]);
  expect(defaults.withTerrains).toEqual(["topo", "satellite"]);
});

test("a config equal to the defaults emits only the publishable key and itinerary id", () => {
  const search = buildEmbedSearch(baseSearchInput);

  // No field diverges from the default, so only the two always-on params are
  // emitted: the snippet carries no overrides.
  expect(search).toEqual([
    ["publishable_key", "pk_test_123"],
    ["itinerary_id", "itin-1"],
  ]);
});

test("publishable_key and itinerary_id are always present and ordered first", () => {
  // Even with several overrides, the credential + content params lead.
  const search = buildEmbedSearch({
    ...baseSearchInput,
    config: { ...defaults, preferredTheme: "light", withPreferencesControl: true },
  });

  expect(paramsOf(search).slice(0, 2)).toEqual(["publishable_key", "itinerary_id"]);
});

test("the session token is emitted only when passed, after the itinerary id", () => {
  const without = buildEmbedSearch(baseSearchInput);
  expect(paramsOf(without)).not.toContain("session_token");

  const withToken = buildEmbedSearch({ ...baseSearchInput, sessionToken: "st_abc" });
  expect(paramsOf(withToken).slice(0, 3)).toEqual([
    "publishable_key",
    "itinerary_id",
    "session_token",
  ]);
  expect(paramValue(withToken, "session_token")).toBe("st_abc");
});

test("the collection id is emitted only when passed, between the itinerary id and the token", () => {
  const without = buildEmbedSearch(baseSearchInput);
  expect(paramsOf(without)).not.toContain("collection_id");

  // Both selectors together frame the collection on one itinerary, so the collection
  // rides right after the itinerary and before the session token.
  const withCollection = buildEmbedSearch({
    ...baseSearchInput,
    collectionId: "col-1",
    sessionToken: "st_abc",
  });
  expect(paramsOf(withCollection).slice(0, 4)).toEqual([
    "publishable_key",
    "itinerary_id",
    "collection_id",
    "session_token",
  ]);
  expect(paramValue(withCollection, "collection_id")).toBe("col-1");
});

test("a collection with no itinerary emits collection_id alone as the content selector", () => {
  // Embedding a whole collection names no itinerary at all: the folder IS the
  // content, so the snippet must not invent one.
  const search = buildEmbedSearch({
    ...baseSearchInput,
    collectionId: "col-1",
    itineraryId: undefined,
  });

  expect(paramsOf(search).slice(0, 2)).toEqual(["publishable_key", "collection_id"]);
  expect(paramsOf(search)).not.toContain("itinerary_id");
  expect(paramValue(search, "collection_id")).toBe("col-1");
});

test("a changed enum field emits its snake_case param with the new value", () => {
  const search = buildEmbedSearch({
    ...baseSearchInput,
    config: { ...defaults, preferredLanguage: "en" },
  });

  expect(paramValue(search, "preferred_language")).toBe("en");
});

test("a changed string terrain emits the terrain param", () => {
  const search = buildEmbedSearch({
    ...baseSearchInput,
    config: { ...defaults, terrain: "topo" },
  });

  expect(paramValue(search, "terrain")).toBe("topo");
});

test("a changed segment color emits the segments_color param", () => {
  const search = buildEmbedSearch({
    ...baseSearchInput,
    config: { ...defaults, segmentsColor: "#ff6b00" },
  });

  expect(paramValue(search, "segments_color")).toBe("#ff6b00");
});

test("clearing an org segment color emits an EMPTY segments_color param", () => {
  // Clearing has to travel as a present-but-empty param, not an omitted one: an omitted
  // param falls through to the organization default, which is exactly the color being cleared.
  const search = buildEmbedSearch({
    ...baseSearchInput,
    config: { ...defaults, segmentsColor: "" },
  });

  expect(paramValue(search, "segments_color")).toBe("");
});

test("a boolean field serializes to true/false only when it diverges from the default", () => {
  // The default has with_preferences_control false; flipping it true emits "true".
  const flippedOn = buildEmbedSearch({
    ...baseSearchInput,
    config: { ...defaults, withPreferencesControl: true },
  });
  expect(paramValue(flippedOn, "with_preferences_control")).toBe("true");

  // The default has with_download_control true; flipping it false emits "false".
  const flippedOff = buildEmbedSearch({
    ...baseSearchInput,
    config: { ...defaults, withDownloadControl: false },
  });
  expect(paramValue(flippedOff, "with_download_control")).toBe("false");

  // The default has with_directions_control false; flipping it true emits "true".
  const directionsOn = buildEmbedSearch({
    ...baseSearchInput,
    config: { ...defaults, withDirectionsControl: true },
  });
  expect(paramValue(directionsOn, "with_directions_control")).toBe("true");

  // A boolean equal to the default emits nothing.
  const unchanged = buildEmbedSearch(baseSearchInput);
  expect(paramValue(unchanged, "with_preferences_control")).toBeUndefined();
  expect(paramValue(unchanged, "with_download_control")).toBeUndefined();
  expect(paramValue(unchanged, "with_directions_control")).toBeUndefined();
});

test("an array field emits one repeated param per element when its contents differ", () => {
  const search = buildEmbedSearch({
    ...baseSearchInput,
    config: { ...defaults, withOverlays: ["weather", "slope", "snow"] },
  });

  const overlayValues = search.filter(([key]) => key === "with_overlays").map(([, value]) => value);
  expect(overlayValues).toEqual(["weather", "slope", "snow"]);
});

test("an array field equal to the default by contents (order-insensitive) emits nothing", () => {
  // The default overlays are ["weather", "slope"]; the same contents reordered is
  // not an override.
  const search = buildEmbedSearch({
    ...baseSearchInput,
    config: { ...defaults, withOverlays: ["slope", "weather"] },
  });

  expect(paramsOf(search)).not.toContain("with_overlays");
});

test("EMBED_CONFIG_FIELDS excludes the content selectors and the non-configurable flags", () => {
  const params = new Set<string>(EMBED_CONFIG_FIELDS.map((field) => field.param));
  const keys = new Set(EMBED_CONFIG_FIELDS.map((field) => field.key));

  // Content selectors are never snippet config. A param is typed as a default-props key, which
  // no content selector is, so this reads the same fact at run time.
  for (const param of ["itinerary_id", "collection_id", "activity", "overlay", "time_offset"]) {
    expect(params.has(param)).toBe(false);
  }

  // The always-on `embedded` flag is not configurable.
  expect(keys.has("embedded" as never)).toBe(false);
});

test("buildEmbedSrc targets the /studio/embed itinerary and round-trips through URLSearchParams", () => {
  const search: Array<[string, string]> = [
    ["publishable_key", "pk_test_123"],
    ["itinerary_id", "itin-1"],
    ["with_overlays", "weather"],
    ["with_overlays", "slope"],
  ];
  const src = buildEmbedSrc("https://app.example.com", search);

  expect(src.startsWith("https://app.example.com/studio/embed?")).toBe(true);

  // The query parses back to the same pairs, repeated keys included.
  const parsed = new URL(src);
  expect([...parsed.searchParams.entries()]).toEqual(search);
});

test("buildEmbedSrc appends the optional hash fragment after the query", () => {
  const src = buildEmbedSrc(
    "https://app.example.com",
    [["publishable_key", "pk_test_123"]],
    "#view=13.50/45.600000/6.120000/45/30",
  );

  expect(src).toBe(
    "https://app.example.com/studio/embed?publishable_key=pk_test_123#view=13.50/45.600000/6.120000/45/30",
  );

  // The hash is a real URL fragment (after the query), so a parser splits it off cleanly.
  const parsed = new URL(src);
  expect(parsed.hash).toBe("#view=13.50/45.600000/6.120000/45/30");
  expect(parsed.searchParams.get("publishable_key")).toBe("pk_test_123");
});

test("buildEmbedViewHash encodes the captured view as MapLibre's #view=zoom/lat/lng/bearing/pitch", () => {
  // center is [lng, lat], but MapLibre's hash orders lat before lng.
  const hash = buildEmbedViewHash({ bearing: 45, center: [6.12, 45.6], pitch: 30, zoom: 13.5 });

  expect(hash).toBe("#view=13.50/45.600000/6.120000/45/30");
});

test("buildEmbedViewHash encodes a null bearing/pitch as 0 (north-up / flat)", () => {
  const hash = buildEmbedViewHash({ bearing: null, center: [6.12, 45.6], pitch: null, zoom: 13.5 });

  expect(hash).toBe("#view=13.50/45.600000/6.120000/0/0");
});

test("buildEmbedViewHash is empty without the essential anchor (center or zoom unset)", () => {
  // No center, no zoom, or all-null: there is nothing to frame, so the embed opens at its
  // plain fit-to-itinerary (no #view).
  expect(buildEmbedViewHash({ bearing: 45, center: null, pitch: 30, zoom: 13.5 })).toBe("");
  expect(buildEmbedViewHash({ bearing: 45, center: [6.12, 45.6], pitch: 30, zoom: null })).toBe("");
  expect(buildEmbedViewHash({ bearing: null, center: null, pitch: null, zoom: null })).toBe("");
});

test("buildEmbedIframe renders the expected iframe attributes", () => {
  const html = buildEmbedIframe({
    height: "480",
    src: "https://app.example.com/studio/embed?publishable_key=pk_test_123",
    title: "Mountaya map",
    width: "100%",
  });

  expect(html).toContain("<iframe");
  expect(html).toContain('src="https://app.example.com/studio/embed?publishable_key=pk_test_123"');
  expect(html).toContain('width="100%"');
  expect(html).toContain('height="480"');
  expect(html).toContain('title="Mountaya map"');
  // A zero border with the studio's 8px (md) radius, so the embed reads as a card.
  expect(html).toContain('style="border:0;border-radius:8px"');
  expect(html).toContain('loading="lazy"');
  // The hosted embed serves a frame only when its request names the page, so the iframe sends
  // the page's origin even where the page's own policy sends no referrer.
  expect(html).toContain('referrerpolicy="strict-origin-when-cross-origin"');
  // The embedded studio has no fullscreen affordance, so the snippet carries no
  // fullscreen permission.
  expect(html).not.toContain("allow=");
  expect(html.trimEnd().endsWith("></iframe>")).toBe(true);
});

test("buildEmbedIframe escapes HTML-significant characters in the title", () => {
  // The title is the itinerary name: publisher-controlled free text. A name carrying a
  // double quote, ampersand, or angle bracket must not break out of the title attribute.
  const html = buildEmbedIframe({
    height: "480",
    src: "https://app.example.com/studio/embed?publishable_key=pk_test_123",
    title: 'Lake "Tahoe" Loop & <Ridge>',
    width: "100%",
  });

  expect(html).toContain('title="Lake &quot;Tahoe&quot; Loop &amp; &lt;Ridge&gt;"');
  // The raw, attribute-breaking sequence never reaches the output.
  expect(html).not.toContain('title="Lake "Tahoe"');
  // The escaped title stays in one well-formed attribute and the iframe still closes
  // cleanly.
  expect(html.trimEnd().endsWith("></iframe>")).toBe(true);
});

test("buildEmbedIframe leaves an apostrophe in the title unescaped", () => {
  // A double-quoted attribute does not require escaping the apostrophe, so a common name
  // like this stays readable in the copy-paste snippet rather than emitting `&#39;`.
  const html = buildEmbedIframe({
    height: "480",
    src: "https://app.example.com/studio/embed",
    title: "Tour de l'Île",
    width: "100%",
  });

  expect(html).toContain(`title="Tour de l'Île"`);
});

test("with_profile_pace_control survives the wizard and comes back the same value", () => {
  // The producer -> consumer round trip of `with_profile_pace_control`.
  //
  // It is worth a test of its own because the two halves are written in different
  // packages and neither fails alone. The wizard emits "false"; `urlBoolean` accepts
  // exactly "true" and "false" and drops anything else to `undefined`; and an
  // `undefined` here does not read as false, it falls through to the ORGANIZATION DEFAULT,
  // which for this field is `true`. So a serializer that emitted "0", or a parser that
  // did not name the param, would turn a publisher's explicit "off" into "on" with
  // nothing anywhere reporting an error. A `.toContain("with_profile_pace_control")`
  // assertion on the snippet would pass through every one of those.
  const pairs = buildEmbedSearch({
    ...baseSearchInput,
    config: { ...defaults, withProfilePaceControl: false },
  });

  expect(paramValue(pairs, "with_profile_pace_control")).toBe("false");

  // Back through the consumer, as the embed route parses it off the URL.
  const search = embedSearchSchema.parse(
    Object.fromEntries(new URL(buildEmbedSrc("https://app.example.com", pairs)).searchParams),
  );

  expect(resolveEmbedConfig(search, defaultProps).withProfilePaceControl).toBe(false);

  // The control, and the half that catches a parser silently dropping the param: with
  // NOTHING in the query the same resolution answers the organization default, which is the
  // opposite value. A round trip that lost the param would land here instead.
  expect(resolveEmbedConfig(embedSearchSchema.parse({}), defaultProps).withProfilePaceControl).toBe(
    true,
  );
});

test("a pace control matching the org default emits no param at all", () => {
  // The other half of the minimal-diff rule: a publisher who changed nothing carries
  // nothing in their URL, so the snippet stays short and the organization default keeps
  // deciding.
  const pairs = buildEmbedSearch(baseSearchInput);

  expect(paramValue(pairs, "with_profile_pace_control")).toBeUndefined();
});

test("access restrictions turned off reach the embed as off, and left on emit nothing", () => {
  // On by default: an "off" lost on the way would draw the stretches the publisher left out.
  const off = buildEmbedSearch({
    ...baseSearchInput,
    config: { ...defaults, withAccessRestrictions: false },
  });

  expect(paramValue(off, "with_access_restrictions")).toBe("false");

  const search = embedSearchSchema.parse(
    Object.fromEntries(new URL(buildEmbedSrc("https://app.example.com", off)).searchParams),
  );
  expect(resolveEmbedConfig(search, defaultProps).withAccessRestrictions).toBe(false);

  // The organization default decides where the publisher changed nothing.
  expect(paramValue(buildEmbedSearch(baseSearchInput), "with_access_restrictions")).toBeUndefined();
  expect(resolveEmbedConfig(embedSearchSchema.parse({}), defaultProps).withAccessRestrictions).toBe(
    true,
  );
});

/**
 * embedReading resolves the config an embed reads off a snippet's own URL, over the organization's
 * defaults: the consumer's half of the round trip.
 */
const embedReading = (pairs: Array<[string, string]>): EmbedConfig => {
  const params = new URL(buildEmbedSrc("https://app.example.com", pairs)).searchParams;
  const search: Record<string, string | string[]> = {};

  // A repeated key is one list, as a router hands a multi-value param over.
  for (const key of new Set(params.keys())) {
    const values = params.getAll(key);
    search[key] = values.length === 1 && values[0] !== undefined ? values[0] : values;
  }

  return resolveEmbedConfig(embedSearchSchema.parse(search), defaultProps);
};

test.each([
  ["withTerrains", "with_terrains"],
  ["withOverlays", "with_overlays"],
] as const)(
  "an allowlist switched to All (%s) reaches the embed as the whole catalog, though the default names slugs",
  (key, param) => {
    // The wizard's All is an empty list, and a repeated param has no pair to state one with:
    // left out, the embed would resolve the organization's own list and restrict to it.
    const pairs = buildEmbedSearch({ ...baseSearchInput, config: { ...defaults, [key]: [] } });

    expect(pairs.filter(([name]) => name === param)).toEqual([[param, "*"]]);
    expect(allowlistUnrestricted(embedReading(pairs)[key])).toBe(true);

    // The control: with nothing stated the same reading is the organization's list.
    expect(allowlistUnrestricted(embedReading(buildEmbedSearch(baseSearchInput))[key])).toBe(false);
  },
);

test("an allowlist that offers the whole catalog emits nothing against a default that does too", () => {
  const open = resolveEmbedDefaults({ ...defaultProps, with_overlays: [], with_terrains: ["*"] });
  const pairs = buildEmbedSearch({
    ...baseSearchInput,
    config: { ...open, withOverlays: ["*"], withTerrains: [] },
    defaults: open,
  });

  expect(paramsOf(pairs)).not.toContain("with_overlays");
  expect(paramsOf(pairs)).not.toContain("with_terrains");
});

test("an allowlist that names slugs still reaches the embed as those slugs", () => {
  const pairs = buildEmbedSearch({
    ...baseSearchInput,
    config: { ...defaults, withTerrains: ["winter"] },
  });

  expect(embedReading(pairs).withTerrains).toEqual(["winter"]);
});

test("every descriptor's kind is the type of the value it configures", () => {
  // The serializer reads the value, and the wizard reads the kind: the two never disagree.
  for (const field of EMBED_CONFIG_FIELDS) {
    const value = defaults[field.key];
    const kind = Array.isArray(value)
      ? "stringArray"
      : typeof value === "boolean"
        ? "boolean"
        : ["enum", "string"];

    expect(kind, field.key).toEqual(
      Array.isArray(kind) ? expect.arrayContaining([field.kind]) : field.kind,
    );
  }
});

test("buildEmbedIframe escapes the width, the height and the src as it escapes the title", () => {
  const html = buildEmbedIframe({
    height: '480" onload="alert(1)',
    src: "https://app.example.com/studio/embed?a=1&b=2",
    title: "Tour",
    width: '100%"><script>',
  });

  expect(html).toContain('width="100%&quot;&gt;&lt;script&gt;"');
  expect(html).toContain('height="480&quot; onload=&quot;alert(1)"');
  expect(html).toContain('src="https://app.example.com/studio/embed?a=1&amp;b=2"');
  expect(html).not.toContain("<script>");
});

test("buildEmbedSrc reads an origin with a trailing slash as the same origin", () => {
  const pairs: Array<[string, string]> = [["publishable_key", "pk_test_123"]];

  expect(buildEmbedSrc("https://app.example.com/", pairs)).toBe(
    buildEmbedSrc("https://app.example.com", pairs),
  );
  expect(buildEmbedSrc("https://app.example.com/", pairs)).toBe(
    "https://app.example.com/studio/embed?publishable_key=pk_test_123",
  );
});

const TOKEN = "sess_eyJzdXJmYWNlIjoiYXBpIn0.c2lnbmF0dXJl";

/** The body of a rendered `<script>`, between its tags. */
const scriptBody = (html: string): string => {
  const match = /^<script>\n([\s\S]*)\n<\/script>$/.exec(html);
  if (match?.[1] === undefined) {
    throw new Error(`not one script: ${html}`);
  }

  return match[1];
};

interface PageMessage {
  data: unknown;
  origin: string;
  source: { postMessage: (message: unknown, targetOrigin: string) => void };
}

/**
 * runOnPage runs the session script as a page would, against a stand-in window, `fetch` and
 * console, and answers how to hand it a message and what it asked of `fetch`.
 */
const runOnPage = (
  html: string,
  respond: () => Promise<{ json: () => Promise<unknown>; ok: boolean; status: number }>,
  page: Record<string, unknown> = {},
) => {
  const listeners: Array<(event: PageMessage) => void> = [];
  Object.assign(page, {
    addEventListener: (type: string, listener: (event: PageMessage) => void) => {
      if (type === "message") {
        listeners.push(listener);
      }
    },
  });
  const fetchSpy = vi.fn(respond);
  const consoleSpy = { error: vi.fn() };
  new Function("window", "fetch", "console", scriptBody(html))(page, fetchSpy, consoleSpy);

  return {
    consoleSpy,
    fetchSpy,
    listeners,
    post: async (event: PageMessage) => {
      for (const listener of listeners) {
        listener(event);
      }

      // The script's fetch chain settles over a few microtasks.
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
  };
};

const sessionAnswer = () =>
  Promise.resolve({
    json: () =>
      Promise.resolve({ expires_at: "2026-10-27T12:05:00Z", token: TOKEN, user_id: null }),
    ok: true,
    status: 200,
  });

test("buildEmbedSessionScript states the embed's origin and the default endpoint", () => {
  const html = buildEmbedSessionScript({ appOrigin: "https://app.example.com/" });

  expect(html.startsWith("<script>\n")).toBe(true);
  expect(html.endsWith("\n</script>")).toBe(true);
  // A trailing slash is read as none, as buildEmbedSrc reads it.
  expect(html).toContain('var origin = "https://app.example.com";');
  expect(html).toContain(`var endpoint = "${EMBED_SESSION_ENDPOINT}";`);
  expect(html).toContain(`"${REQUEST_SESSION_TOKEN_MESSAGE}"`);
  expect(html).toContain(`"${SET_SESSION_TOKEN_MESSAGE}"`);
});

test("the session script answers an embed's request from the endpoint, to that embed alone", async () => {
  const html = buildEmbedSessionScript({
    appOrigin: "https://app.example.com",
    endpoint: "/session",
  });
  const page = runOnPage(html, sessionAnswer);
  const frame = { postMessage: vi.fn() };

  await page.post({
    data: { type: REQUEST_SESSION_TOKEN_MESSAGE },
    origin: "https://app.example.com",
    source: frame,
  });

  expect(page.fetchSpy).toHaveBeenCalledWith("/session", { credentials: "same-origin" });
  expect(frame.postMessage).toHaveBeenCalledTimes(1);
  const [message, targetOrigin] = frame.postMessage.mock.calls[0] ?? [];
  // Posted to the embed's origin and no other, and in the shape the embed reads.
  expect(targetOrigin).toBe("https://app.example.com");
  expect(setSessionTokenMessageSchema.parse(message)).toEqual({
    expiresAt: "2026-10-27T12:05:00Z",
    token: TOKEN,
    type: SET_SESSION_TOKEN_MESSAGE,
  });
});

test.each<[string, unknown]>([
  [
    "the API's answer passed through",
    { data: { expires_at: "2026-10-27T12:05:00Z", token: TOKEN, user_id: null } },
  ],
  ["the session unwrapped", { expires_at: "2026-10-27T12:05:00Z", token: TOKEN, user_id: null }],
])("the session script reads an endpoint answering %s", async (_shape, body) => {
  // An integrator's endpoint that hands on what `POST /v1/sessions` answered is read as surely
  // as one that unwraps it: either way the embed is posted a message it accepts.
  const page = runOnPage(buildEmbedSessionScript({ appOrigin: "https://app.example.com" }), () =>
    Promise.resolve({ json: () => Promise.resolve(body), ok: true, status: 200 }),
  );
  const frame = { postMessage: vi.fn() };

  await page.post({
    data: { type: REQUEST_SESSION_TOKEN_MESSAGE },
    origin: "https://app.example.com",
    source: frame,
  });

  expect(frame.postMessage).toHaveBeenCalledTimes(1);
  const [message, targetOrigin] = frame.postMessage.mock.calls[0] ?? [];
  expect(targetOrigin).toBe("https://app.example.com");
  expect(setSessionTokenMessageSchema.parse(message)).toEqual({
    expiresAt: "2026-10-27T12:05:00Z",
    token: TOKEN,
    type: SET_SESSION_TOKEN_MESSAGE,
  });
  expect(page.consoleSpy.error).not.toHaveBeenCalled();
});

test.each<[string, unknown]>([
  ["null", null],
  ["an object with no token", { expires_at: "2026-10-27T12:05:00Z" }],
  ["an envelope with no token", { data: { expires_at: "2026-10-27T12:05:00Z" } }],
  ["a token that is not a string", { data: { expires_at: "2026-10-27T12:05:00Z", token: 7 } }],
])(
  "the session script posts nothing for an endpoint answering %s, and says so",
  async (_label, body) => {
    // A message carrying no token would be refused by the embed and leave it waiting out its ask:
    // the integrator is told on the console instead, and the embed asks again a minute later.
    const page = runOnPage(buildEmbedSessionScript({ appOrigin: "https://app.example.com" }), () =>
      Promise.resolve({ json: () => Promise.resolve(body), ok: true, status: 200 }),
    );
    const frame = { postMessage: vi.fn() };

    await page.post({
      data: { type: REQUEST_SESSION_TOKEN_MESSAGE },
      origin: "https://app.example.com",
      source: frame,
    });

    expect(frame.postMessage).not.toHaveBeenCalled();
    expect(page.consoleSpy.error).toHaveBeenCalledTimes(1);
    expect(String(page.consoleSpy.error.mock.calls[0]?.[0])).toContain(
      "Session endpoint answered no token",
    );
  },
);

test("the session script asks the embed's own endpoint by default, never the Embedded Studio's", () => {
  // `/api/mountaya-session` is the path the SDK's examples mint an Embedded Studio's member
  // token at: an embed whose script asked it would read a member's drafts, under another key.
  expect(EMBED_SESSION_ENDPOINT).toBe("/api/mountaya-embed-session");
  expect(buildEmbedSessionScript({ appOrigin: "https://app.example.com" })).not.toContain(
    '"/api/mountaya-session"',
  );
});

test("the session script asks the default endpoint when the snippet names none", async () => {
  const page = runOnPage(
    buildEmbedSessionScript({ appOrigin: "https://app.example.com" }),
    sessionAnswer,
  );

  await page.post({
    data: { type: REQUEST_SESSION_TOKEN_MESSAGE },
    origin: "https://app.example.com",
    source: { postMessage: vi.fn() },
  });

  expect(page.fetchSpy).toHaveBeenCalledWith("/api/mountaya-embed-session", {
    credentials: "same-origin",
  });
});

test.each<[string, unknown]>([
  [
    "the API's answer passed through",
    { data: { expires_at: "2026-10-27T12:05:00Z", token: TOKEN, user_id: "user-1" } },
  ],
  ["the session unwrapped", { expires_at: "2026-10-27T12:05:00Z", token: TOKEN, user_id: "u-1" }],
])(
  "the session script posts nothing for a session naming a user in %s, and says so",
  async (_shape, body) => {
    // A token naming a member is an Embedded Studio's: handed to an embed any visitor loads, it
    // would read that member's drafts. The integrator is told on the console instead.
    const page = runOnPage(buildEmbedSessionScript({ appOrigin: "https://app.example.com" }), () =>
      Promise.resolve({ json: () => Promise.resolve(body), ok: true, status: 200 }),
    );
    const frame = { postMessage: vi.fn() };

    await page.post({
      data: { type: REQUEST_SESSION_TOKEN_MESSAGE },
      origin: "https://app.example.com",
      source: frame,
    });

    expect(frame.postMessage).not.toHaveBeenCalled();
    expect(page.consoleSpy.error).toHaveBeenCalledTimes(1);
    expect(String(page.consoleSpy.error.mock.calls[0]?.[0])).toContain("naming a user");
  },
);

test("the session script posts a session that states no user at all", async () => {
  // An endpoint that answers only the token and its expiry answers a token minted without
  // `user_id`: the embed is handed it.
  const page = runOnPage(buildEmbedSessionScript({ appOrigin: "https://app.example.com" }), () =>
    Promise.resolve({
      json: () => Promise.resolve({ expires_at: "2026-10-27T12:05:00Z", token: TOKEN }),
      ok: true,
      status: 200,
    }),
  );
  const frame = { postMessage: vi.fn() };

  await page.post({
    data: { type: REQUEST_SESSION_TOKEN_MESSAGE },
    origin: "https://app.example.com",
    source: frame,
  });

  expect(frame.postMessage).toHaveBeenCalledTimes(1);
  expect(page.consoleSpy.error).not.toHaveBeenCalled();
});

test("the session script hears no other origin and no other message", async () => {
  const page = runOnPage(
    buildEmbedSessionScript({ appOrigin: "https://app.example.com" }),
    sessionAnswer,
  );
  const frame = { postMessage: vi.fn() };

  await page.post({
    data: { type: REQUEST_SESSION_TOKEN_MESSAGE },
    origin: "https://attacker.example",
    source: frame,
  });
  await page.post({
    data: { type: REQUEST_CAMERA_MESSAGE },
    origin: "https://app.example.com",
    source: frame,
  });
  await page.post({ data: null, origin: "https://app.example.com", source: frame });

  expect(page.fetchSpy).not.toHaveBeenCalled();
  expect(frame.postMessage).not.toHaveBeenCalled();
});

test("the session script posts nothing when the endpoint fails, and says so on the console", async () => {
  const page = runOnPage(buildEmbedSessionScript({ appOrigin: "https://app.example.com" }), () =>
    Promise.resolve({ json: () => Promise.resolve({}), ok: false, status: 500 }),
  );
  const frame = { postMessage: vi.fn() };

  await page.post({
    data: { type: REQUEST_SESSION_TOKEN_MESSAGE },
    origin: "https://app.example.com",
    source: frame,
  });

  expect(frame.postMessage).not.toHaveBeenCalled();
  expect(page.consoleSpy.error).toHaveBeenCalledTimes(1);
});

test("a second copy of the session script on a page attaches nothing", () => {
  const html = buildEmbedSessionScript({ appOrigin: "https://app.example.com" });
  const window: Record<string, unknown> = {};

  const first = runOnPage(html, sessionAnswer, window);
  const second = runOnPage(html, sessionAnswer, window);

  expect(first.listeners).toHaveLength(1);
  expect(second.listeners).toHaveLength(0);
});

test("buildEmbedSessionScript writes its values as strings that cannot close the script", () => {
  const html = buildEmbedSessionScript({
    appOrigin: "https://app.example.com",
    endpoint: '/session"</script><script>alert(1)//',
  });

  expect(html.match(/<\/script>/g)).toHaveLength(1);
  expect(html).toContain('var endpoint = "/session\\"\\u003c/script>\\u003cscript>alert(1)//";');
});
