// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import type {
  EmbedSafetyRules,
  StoredEmbedDefaults,
  StudioPublishableKey,
  ToolResult,
} from "@mountaya/studio";
import { embedSearchSchema, type ShareLinkTarget } from "@mountaya/studio";
import { createStudioHandlers, overrideStudioHandler } from "@mountaya/studio/handlers";

import {
  elementTranslations,
  studioCopy,
  studioTranslations,
} from "../../../test/studioLanguages.js";
import {
  type StudioOrganizations,
  StudioOrganizationsProvider,
} from "../../headless/providers/organizations.js";
import { itineraryFixture, makeItineraryFixture } from "../../testing/itinerary.js";
import type { StudioEmbedOrganizationSeam } from "./EmbedWizard.js";

/**
 * makePublishedItinerary is the wizard's baseline: the shared fixture with a live
 * publication. The preview renders the PUBLISHED itinerary, so a draft-only fixture
 * would put every test on the unpublished branch (the panel, no iframe) rather than
 * the surface these assertions are about; the two publication branches get their own
 * tests at the bottom of the file.
 */
const makePublishedItinerary = () => ({
  ...makeItineraryFixture(),
  published_at: new Date("2026-02-01T00:00:00.000Z"),
  status: "published" as const,
});

// globals:false in the package's Vitest config, so cleanup is registered explicitly.
afterEach(cleanup);

const ORG_ID = itineraryFixture.organization_id;

// The public origin the preview iframe and the snippet are built from, which the studio
// host takes as a prop, so this suite states it as one string.
const APP_ORIGIN = "https://app.test";

// Mutable per-test fixtures the api hook stubs read, so each test seeds the
// itinerary/org/keys it needs without re-mocking the module.
let itinerary = makeItineraryFixture();

/** The host's toasts, which is where a refusal reaches a reader behind a fullscreen dialog. */
const notify = { error: vi.fn(), success: vi.fn(), warning: vi.fn() };

/** What `studio.itinerary.update` was sent, and what a case has it answer. */
const updates: { answer: ToolResult<undefined>; sent: unknown[] } = {
  answer: { ok: true, summary: "" },
  sent: [],
};

/** How many times the wizard asked to close, through `studio.embed.close`. */
const closes = { count: 0 };

/**
 * The host's behaviour for every case: the app origin the preview and the snippet are built
 * from, the toasts above, and the studio's handlers with the itinerary update and the close stood
 * in, since the write is the host's to make and a case decides what it answers, and a case counts
 * the closes. One object, so the host registers its handlers once.
 */
const hostBehavior = {
  appOrigin: APP_ORIGIN,
  handlers: overrideStudioHandler(
    overrideStudioHandler(createStudioHandlers(), "studio.itinerary.update", () => ({
      handler: async (_ctx, input) => {
        updates.sent.push(input);

        return updates.answer;
      },
    })),
    "studio.embed.close",
    () => ({
      handler: async () => {
        closes.count += 1;

        return { ok: true, summary: "" };
      },
    }),
  ),
  notify,
};

/** True while the itinerary read is in flight: the read answers no record and reports loading. */
let itineraryPending = false;

/** Whether the read of the target, itinerary or collection, fails where it would have answered. */
let targetReadFails = false;

/** The organization ids each host seam was asked about, in the order it was asked. */
const asked: { keys: string[]; organization: string[] } = { keys: [], organization: [] };
let organization: { defaults: StoredEmbedDefaults; safetyRules: EmbedSafetyRules };
let publishableKeys: StudioPublishableKey[];

/**
 * collection is the record the wizard reads when it is opened for a COLLECTION
 * target. It carries the same organization as the itinerary fixture so the
 * embeddability gate admits it, and it is public; the private branch has its own
 * test.
 */
let collection = {
  created_by: { id: "user-1" },
  id: "col-1",
  is_private: false,
  name: "Weekend rides",
  organization_id: ORG_ID,
  role: "owner",
};

// The two resource reads the wizard makes, stubbed at the package that owns them. The
// organization and the keys are NOT here: both are host seams the wizard is handed, so the
// harness supplies them as props and this suite varies them like any other fixture.

/** What the host's client projects for its map: the case decides whether it carries a key. */
const hostCredential = vi.hoisted(() => ({
  map: {} as { publishableKey?: string | undefined; sessionToken?: string | undefined },
}));

vi.mock("@mountaya/client-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/client-react")>()),
  // The catalogue and the client the HOST reads, which the wizard only inherits. Answered
  // here so the tree mounts with no transport at all.
  useActivities: () => ({ data: [] }),
  // The layer catalogue resolves EMPTY, which is the wizard's no-catalog path: every control
  // falls back to the slugs the config already carries. The assertions read the preview and
  // the snippet rather than catalogue labels, so an empty one is the honest fixture.
  useLayers: () => ({ data: undefined, isLoading: false }),
  // A writing host asks its client at mount whether a session rides beside the key. The map's
  // projection of the credential is the case's own: none by default, as Mountaya's web
  // application's session projects, and a key with a studio-embedded session for an Embedded
  // Studio.
  useMountaya: () => ({
    transport: {
      actsAsMember: undefined,
      credentialScopePending: false,
      mapCredential: hostCredential.map,
      reachesSessionOperations: true,
      subscribeCredentialScope: () => () => {},
    },
  }),
  // The host PROBES for an inherited client through the nullable twin before it decides
  // whether to mount a provider, so a stub of one without the other is a tree with a
  // client for its reads and none for its host.
  useMountayaOrNull: () => ({}),
  // The collection picker's own read, the collections holding the itinerary. Empty, so the
  // picker offers nothing, which is what the collection cases below already assume.
  useCollections: () => ({
    data: [],
    fetchNextPage: async () => undefined,
    hasNextPage: false,
    isError: false,
    isFetchingNextPage: false,
    isLoading: false,
  }),
  // Reached RELATIVELY by the cache binding inside the package, so a stub on `useMountaya`
  // alone is bypassed and the real one throws for want of a provider.
  // The two resource stubs HONOUR the id, and that is load-bearing rather than incidental:
  // the real query is disabled on an undefined id, so a wizard opened for a collection must
  // pass undefined here. A stub that answered every call would hide a caller coercing the id
  // to "", which the real hook treats as present: an enabled read of `/v1/itineraries/`
  // with no id.
  useCollection: (id: string | undefined) => ({
    data: id === undefined || targetReadFails ? undefined : collection,
    isError: id !== undefined && targetReadFails,
    isLoading: false,
  }),
  useItinerary: (id: string | undefined) => ({
    data: id === undefined || itineraryPending || targetReadFails ? undefined : itinerary,
    isError: id !== undefined && targetReadFails,
    isLoading: id !== undefined && itineraryPending,
  }),
}));

// The publishable-scope rule, with one switch over it: a test that sets `refuse` makes the rule
// answer false for every owner, which is how a case proves the wizard reads this rule and holds
// no second one beside it.
const publishableScope = vi.hoisted(() => ({ refuse: false }));

vi.mock("../../publication/hooks/usePublishableScope.js", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("../../publication/hooks/usePublishableScope.js")>();

  return {
    ...original,
    usePublishableScope: (organizationId: string | null | undefined) => {
      const answer = original.usePublishableScope(organizationId);

      return publishableScope.refuse ? false : answer;
    },
  };
});
vi.mock("../../cache/hooks/useStudioCache.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../cache/hooks/useStudioCache.js")>()),
  useStudioCache: () => ({ get: () => undefined, invalidate: () => {}, set: () => {} }),
}));

// happy-dom omits document.fonts, which the studio's autosize prompt textarea
// subscribes to on mount; provide an EventTarget so the provider tree mounts.
Object.defineProperty(document, "fonts", { configurable: true, value: new EventTarget() });

const { EmbedWizard } = await import("./EmbedWizard.js");
const { MountayaStudioHost } = await import("../../host/components/MountayaStudioHost.js");

// The snippet block is `React.lazy`, and its module pulls `@mantine/code-highlight`. Importing
// it here, while the file is collected, keeps that cold import out of the first test that waits
// for a snippet: the stage's own import then resolves from the module cache.
await import("./EmbedSnippetCode.js");

// matchMedia is read by Mantine's responsive Flex; stub a non-matching query so the
// rail + stage render their row layout under happy-dom.
beforeEach(() => {
  hostCredential.map = {};
  itinerary = makePublishedItinerary();
  itineraryPending = false;
  targetReadFails = false;
  closes.count = 0;
  organizationPending = false;
  updates.answer = { ok: true, summary: "" };
  updates.sent = [];
  notify.error.mockClear();
  asked.keys = [];
  asked.organization = [];
  publishableScope.refuse = false;
  organization = makeOrganization();
  publishableKeys = [makeEmbeddableKey()];
  collection = {
    created_by: { id: "user-1" },
    id: "col-1",
    is_private: false,
    name: "Weekend rides",
    organization_id: ORG_ID,
    role: "owner",
  };

  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matches: false,
      media: query,
      onchange: null,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    })),
  );

  // The snippet rebuilds a debounce after the config it reads changes. The clock that times it
  // is fake, so `settleSnippet` runs that wait out at once, and it still advances with the wall
  // clock, so every other timer in the tree keeps its own pace.
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setTimeout", "clearTimeout"] });
});

// `unstubGlobals` puts `matchMedia` back before each test; the clock is this file's to hand back.
afterEach(() => {
  vi.useRealTimers();
});

/**
 * Lands the snippet rebuild a config change scheduled, rather than waiting its debounce out on
 * the wall clock: every timer pending on the fake clock runs, inside `act`, and the rebuilt
 * snippet is on screen when this resolves.
 */
const settleSnippet = () =>
  act(async () => {
    await vi.runOnlyPendingTimersAsync();
  });

/**
 * makeOrganization builds what the HOST answers for the fixture's owning organization: its
 * saved starting point for a new embed, and the rules every embed of it is clamped to.
 *
 * A pair rather than an organization record, because that is the whole of what the seam
 * carries: the wizard never sees an account model, only these two answers.
 */
const makeOrganization = (overrides?: { requireSessionToken?: boolean }) => ({
  defaults: {
    preferred_language: "en",
    preferred_theme: "light",
    preferred_unit_length: "metric",
    preferred_unit_slope: "degrees",
    preferred_unit_temperature: "celsius",
    terrain: "topo",
    terrain_variant: "light",
    with_access_restrictions: true,
    with_collection_itineraries: true,
    with_collection_zones: true,
    with_directions_control: false,
    with_download_control: false,
    with_navigation_control: true,
    with_overlays: [],
    with_overlays_control: false,
    with_preferences_control: true,
    with_profile_analysis: true,
    with_profile_characteristics: true,
    with_profile_elevation: true,
    with_profile_pace_control: true,
    with_streetview_control: false,
    with_terrains: [],
  } satisfies StoredEmbedDefaults,
  safetyRules: {
    domains: [],
    require_session_token: overrides?.requireSessionToken ?? false,
    with_collection_itineraries: true,
    with_collection_zones: true,
    with_overlays: [],
    with_overlays_control: false,
    with_profile_analysis: true,
    with_profile_elevation: true,
  } satisfies EmbedSafetyRules,
});

/**
 * makeEmbeddableKey builds one key the host has already judged embeddable.
 *
 * Which keys qualify is the HOST's rule (it reads scope and revocation fields key management
 * owns), so the seam carries only what a snippet needs: the value and a name to pick it by.
 */
const makeEmbeddableKey = (): StudioPublishableKey => ({
  key: "pk_live_embed_abcd",
  name: "Website key",
});

/**
 * The two host seams, bound to the mutable fixtures above so a test seeds an organization or a
 * key list and re-renders.
 *
 * Each is a factory over the organization the wizard discovers from its own read, and both are
 * module bindings rather than inline closures: the wizard calls them unconditionally in a
 * component body, so a fresh identity per render would reorder the hooks a real host calls
 * underneath.
 *
 * Each calls a hook of its own, as a host's does (a query over the id), so a wizard that asked
 * one on some renders of a component and not on others would fail here as it would in a host.
 * Each records the id it was asked about.
 */
/** True while the host is still resolving the owning organization. */
let organizationPending = false;

const useOrganizationSeam = (organizationId: string) => {
  useRef(organizationId);
  asked.organization.push(organizationId);

  return {
    defaults: organization.defaults,
    found: !organizationPending,
    pending: organizationPending,
    safetyRules: organization.safetyRules,
  };
};

const useKeysSeam = (organizationId: string) => {
  useRef(organizationId);
  asked.keys.push(organizationId);

  return { createKeyHref: "https://app.test/keys", keys: publishableKeys };
};

/**
 * The roster's one predicate the wizard reads: embedding mints a publishable key against a real
 * organization, so personal content is never embeddable. The fixture's organization is a real one.
 */
const ROOT_ORG_ID = "root-org";

const organizations = {
  // A resource with no organization is personal, and so is one owned by the shared ROOT
  // organization: the scope this host files a signed-in reader's own content under,
  // which can mint no publishable key for an embed to carry. Deliberately NOT told that null
  // is personal: the read reports a personal resource's organization as null, and the wizard
  // has to refuse it whatever the host's predicate says about that value.
  isPersonalScope: (id: string | null | undefined) => id === undefined || id === ROOT_ORG_ID,
  readable: { organizations: [], pending: false },
  // The reader holds a write role in the fixture's organization, so the visibility is theirs to
  // flip.
  writable: {
    defaultOrganizationId: null,
    organizations: [],
    pending: false,
    writableOrgIds: new Set([ORG_ID]),
  },
} as unknown as StudioOrganizations;

/**
 * wizardTree is the wizard under the providers it reads, over one query client. The organization
 * seam is the fixture's unless a case hands it another answer.
 */
const wizardTree = (
  target: ShareLinkTarget,
  client: QueryClient,
  organizationSeam: StudioEmbedOrganizationSeam = useOrganizationSeam,
  language: "en" | "fr" = "en",
  roster: StudioOrganizations = organizations,
) => (
  <QueryClientProvider client={client}>
    <MountayaElementsProvider>
      <MantineProvider env="test">
        <StudioOrganizationsProvider organizations={roster}>
          <MountayaStudioHost
            behavior={hostBehavior}
            i18n={{ language, studioTranslations, translations: elementTranslations }}
            itineraryId={itinerary.id}
          >
            <EmbedWizard target={target} useKeys={useKeysSeam} useOrganization={organizationSeam} />
          </MountayaStudioHost>
        </StudioOrganizationsProvider>
      </MantineProvider>
    </MountayaElementsProvider>
  </QueryClientProvider>
);

const mountWizard = (target: ShareLinkTarget) => render(wizardTree(target, new QueryClient()));

const renderWizard = () => mountWizard({ id: itinerary.id, kind: "itinerary" });

/** renderCollectionWizard mounts the wizard for a COLLECTION target rather than an itinerary. */
const renderCollectionWizard = () => mountWizard({ id: collection.id, kind: "collection" });

/** previewIframe reads the single preview iframe the stage renders (the truthful preview). */
const previewIframe = (): HTMLIFrameElement | null => document.querySelector("iframe");

/**
 * DIRTY_NOTICE is the one line the publication notice shows when the draft has moved past what is
 * live.
 */
const DIRTY_NOTICE = "This is the published itinerary. Your changes since then are not live yet.";

test("renders the configuration sections for an embeddable public itinerary", async () => {
  renderWizard();

  // The grouped sections all render their accordion controls (buttons), so scoping
  // to the button role disambiguates a section title from a same-named control label.
  expect(await screen.findByRole("button", { name: "Appearance" })).not.toBeNull();
  expect(screen.getByRole("button", { name: "Map Controls" })).not.toBeNull();
  expect(screen.getByRole("button", { name: "Profile Panel" })).not.toBeNull();
  expect(screen.getByRole("button", { name: "Layers" })).not.toBeNull();
  // The Default view section is woven in right after Appearance.
  expect(screen.getByRole("button", { name: "Default View" })).not.toBeNull();

  // The live preview is an iframe to the real public route, mounted alongside the
  // snippet for a public itinerary.
  expect(previewIframe()).not.toBeNull();
});

test.each([
  ["an itinerary", () => renderWizard()],
  ["a collection", () => renderCollectionWizard()],
])(
  "in an Embedded Studio, opened on %s, it says where embeds are built and reads nothing",
  async (_, open) => {
    // The live preview and the camera capture read over Mountaya's web application's own session,
    // which an integrator's page does not hold: beneath a key the preview would never load.
    const token = `sess_${Buffer.from(JSON.stringify({ surface: "studio-embedded", user_id: "user-1" })).toString("base64url")}.sig`;
    hostCredential.map = { publishableKey: "pk_test_0123456789abcdef", sessionToken: token };

    open();

    expect(
      await screen.findByText(
        "Embeds are configured in the Mountaya web app. This studio cannot preview or build one.",
      ),
    ).toBeTruthy();
    expect(previewIframe()).toBeNull();
    expect(screen.queryByRole("button", { name: "Appearance" })).toBeNull();
    // Nothing is asked of the host about an organization this studio cannot embed for.
    expect(asked).toEqual({ keys: [], organization: [] });
  },
);

test("the preview iframe points at the public embed route with the key, itinerary, preview flag, and org id", async () => {
  renderWizard();

  await screen.findByRole("button", { name: "Appearance" });

  // The preview src is the absolute public origin + /studio/embed, carrying the auto-selected key
  // (for the org/CSP resolution), the itinerary, the preview flag that makes the same-origin iframe
  // owner-truthful (it authenticates the owner's session for the surface reads), and the
  // organization id the route resolves the organization from over that session, so the preview
  // renders without depending on the key.
  await waitFor(() => {
    const src = previewIframe()?.getAttribute("src") ?? "";
    expect(src).toContain("https://app.test/studio/embed");
    expect(src).toContain("publishable_key=pk_live_embed_abcd");
    expect(src).toContain(`itinerary_id=${itinerary.id}`);
    expect(src).toContain("preview=true");
    expect(src).toContain(`organization_id=${ORG_ID}`);
  });

  // Round-trip the emitted query through the route's own schema: the preview flag must
  // parse to boolean true (the urlBoolean vocabulary "true"/"false"), or the route
  // takes the visitor branch and authenticates the surface with the publishable key
  // instead of the owner session, which 403s a private itinerary. This guards the
  // producer (EmbedStage) against drifting from the consumer (the embed route schema):
  // a value like "1" satisfies the substring checks above but parses to undefined here.
  const src = previewIframe()?.getAttribute("src") ?? "";
  const parsed = embedSearchSchema.parse(Object.fromEntries(new URL(src).searchParams));
  expect(parsed.preview).toBe(true);
  expect(parsed.itinerary_id).toBe(itinerary.id);
  expect(parsed.organization_id).toBe(ORG_ID);
});

test("toggling a control updates the generated snippet", async () => {
  renderWizard();

  // The sections start collapsed, so expand Map controls to reach the Street View
  // toggle before flipping it.
  fireEvent.click(await screen.findByRole("button", { name: "Map Controls" }));

  // The snippet starts at the organization defaults, so the streetview override is absent.
  const codeBlock = () => document.querySelector("pre");
  await waitFor(() => expect(codeBlock()?.textContent).toContain("/studio/embed"));
  expect(codeBlock()?.textContent).not.toContain("with_streetview_control");

  // Flip the Street View switch on; the snippet picks up the override once the
  // snippet debounce settles.
  fireEvent.click(screen.getByRole("switch", { name: /Street View/i }));
  await settleSnippet();

  expect(codeBlock()?.textContent).toContain("with_streetview_control=true");
});

test("turning the access restrictions off in Layers writes them off into the snippet", async () => {
  renderWizard();

  fireEvent.click(await screen.findByRole("button", { name: "Layers" }));
  const codeBlock = () => document.querySelector("pre");
  await waitFor(() => expect(codeBlock()?.textContent).toContain("/studio/embed"));
  // On by default, so the snippet carries nothing until the publisher turns them off.
  expect(codeBlock()?.textContent).not.toContain("with_access_restrictions");

  const toggle = await screen.findByRole("switch", { name: /Access restrictions/i });
  expect((toggle as HTMLInputElement).checked).toBe(true);
  fireEvent.click(toggle);
  await settleSnippet();

  expect(codeBlock()?.textContent).toContain("with_access_restrictions=false");
});

test("a section reset returns only that section's fields to the org defaults", async () => {
  renderWizard();

  // Expand Map controls and flip the Street View override on. findByRole waits for the
  // accordion panel to reveal its toggles (the Collapse hides them until expanded).
  fireEvent.click(await screen.findByRole("button", { name: "Map Controls" }));
  const codeBlock = () => document.querySelector("pre");

  fireEvent.click(await screen.findByRole("switch", { name: /Street View/i }));
  await settleSnippet();
  await waitFor(() => expect(codeBlock()?.textContent).toContain("with_streetview_control=true"));

  // The Map controls section's reset returns its fields to the organization defaults, so the
  // streetview param disappears from the snippet. The Default view reset carries its own
  // "Reset default view" label, so the section resets (sharing "Reset section") read
  // Appearance, Map controls, Profile panel, Layers: Map controls is the second, at
  // index 1.
  const resets = screen.getAllByRole("button", { name: "Reset section" });
  const mapControlsReset = resets[1];
  if (!mapControlsReset) {
    throw new Error("expected a Map controls reset button");
  }

  fireEvent.click(mapControlsReset);
  await settleSnippet();

  expect(codeBlock()?.textContent).not.toContain("with_streetview_control");
});

test("a private itinerary previews the iframe and still shows the copyable snippet", async () => {
  itinerary = { ...makePublishedItinerary(), is_private: true };

  renderWizard();

  // The wizard renders for a private itinerary, and the owner-truthful preview loads
  // the publisher's own private itinerary regardless of privacy.
  expect(await screen.findByRole("button", { name: "Appearance" })).not.toBeNull();
  expect(previewIframe()).not.toBeNull();

  // Visibility does not gate the snippet: the copyable code shows regardless of
  // privacy (it simply renders blank for an anonymous visitor until the itinerary is
  // made public), and no private alert is rendered.
  await waitFor(() =>
    expect(document.querySelector("pre")?.textContent).toContain("/studio/embed"),
  );
  expect(screen.queryByText(/Embeds only work for public itineraries/)).toBeNull();
  expect(screen.queryByText("This itinerary is private")).toBeNull();
});

test("no key carrying publishing still previews the iframe but shows the create-key CTA", async () => {
  publishableKeys = [];

  renderWizard();

  // The preview iframe still renders without a selected key: it points at the route
  // with an empty key, which cannot resolve an embed session and so previews blank.
  expect(await screen.findByRole("button", { name: "Appearance" })).not.toBeNull();
  expect(previewIframe()).not.toBeNull();
  // With no embeddable key the picker is replaced by the access-neutral empty-state
  // alert, which asks an admin to create a key and links to the host's destination for
  // it, and the snippet area shows the gated reason in place of a snippet. The preview
  // itself is unaffected: it needs no key.
  expect(screen.getByText(/No publishable key available/)).not.toBeNull();
  expect(screen.getByText("Create a publishable key")).not.toBeNull();
  expect(screen.getByText("Select a publishable key")).not.toBeNull();
  expect(document.querySelector("pre")).toBeNull();
});

test("the snippet uses the public app origin and the preview is an iframe", async () => {
  renderWizard();

  await screen.findByRole("button", { name: "Appearance" });

  // The snippet a publisher pastes carries the absolute public origin and the
  // auto-selected key, which reaches it through the snippet debounce.
  await settleSnippet();
  await waitFor(() => {
    const snippet = document.querySelector("pre")?.textContent ?? "";
    expect(snippet).toContain("https://app.test/studio/embed");
    expect(snippet).toContain("pk_live_embed_abcd");
    expect(snippet).toContain(itinerary.id);
  });

  // The copyable snippet is visitor-truthful and key-based: it carries NEITHER the
  // preview flag NOR the organization id (both are preview-only transports), so a pasted embed
  // never leaks the publisher's same-origin preview convenience.
  const snippet = document.querySelector("pre")?.textContent ?? "";
  expect(snippet).not.toContain("preview");
  expect(snippet).not.toContain("organization_id");

  // The preview is an iframe to the real route (not an inline member-auth map).
  expect(previewIframe()).not.toBeNull();
});

test("flipping the visibility opens an acknowledge confirm gated by the checkbox", async () => {
  renderWizard();

  await screen.findByRole("button", { name: "Appearance" });

  // The fixture itinerary is public, so the snippet is ungated to start.
  const codeBlock = () => document.querySelector("pre");
  await waitFor(() => expect(codeBlock()?.textContent).toContain("/studio/embed"));

  // Click the Private segment: this must NOT mutate immediately. It opens the
  // acknowledge confirm so the publisher sees the cross-organization consequence
  // first.
  fireEvent.click(screen.getByText("Private"));

  // The to-private confirm appears, and its confirm button is disabled until the
  // acknowledge checkbox is ticked (the highest-stakes gate against a stray flip).
  expect(await screen.findByText("Make this itinerary private")).not.toBeNull();
  const confirmButton = screen.getByRole("button", { name: "Make private" });
  expect((confirmButton as HTMLButtonElement).disabled).toBe(true);

  // The snippet is unchanged while the confirm is pending: no optimistic mutation
  // fired, so the public itinerary's snippet is still present.
  expect(codeBlock()).not.toBeNull();

  // Ticking the acknowledgement enables the confirm.
  fireEvent.click(
    screen.getByLabelText("I understand other organizations will lose Map Publishing access."),
  );
  expect((screen.getByRole("button", { name: "Make private" }) as HTMLButtonElement).disabled).toBe(
    false,
  );
});

test("a require-session-token organization's wizard asks for no token, and neither half carries one", async () => {
  // The preview reads over the publisher's own session, so a token would change nothing it
  // shows; the snippet's script asks the page for one. No credential is typed into the wizard.
  organization = makeOrganization({ requireSessionToken: true });

  renderWizard();

  await screen.findByRole("button", { name: "Appearance" });
  expect(await screen.findByText(/requires a session token/)).not.toBeNull();
  expect(screen.queryByLabelText(/session token/i)).toBeNull();
  expect(document.querySelector('input[type="password"]')).toBeNull();

  await waitFor(() => expect(document.querySelector("pre")?.textContent).toContain("<script>"));
  const src = previewIframe()?.getAttribute("src") ?? "";
  expect(src).toContain("preview=true");
  expect(new URL(src).searchParams.has("session_token")).toBe(false);
  expect(document.querySelector("pre")?.textContent ?? "").not.toContain("session_token");
});

test("a never-published itinerary shows the publish panel instead of the preview and the snippet", async () => {
  itinerary = makeItineraryFixture();

  renderWizard();

  // The rail still configures the embed. Only the stage changes, because only the
  // stage depends on there being something published to show.
  expect(await screen.findByRole("button", { name: "Appearance" })).not.toBeNull();

  expect(screen.getByText("Nothing published yet")).not.toBeNull();
  expect(previewIframe()).toBeNull();
  expect(document.querySelector("pre")).toBeNull();

  // The dirty notice is NOT the message here: there is no publication to be behind,
  // so the two states never both speak.
  expect(screen.queryByText(DIRTY_NOTICE)).toBeNull();
});

test("a draft ahead of the publication previews the publication and says so on the stage", async () => {
  itinerary = { ...makePublishedItinerary(), has_unpublished_changes: true };

  renderWizard();

  await screen.findByRole("button", { name: "Appearance" });

  // The preview and the snippet both render: there IS a publication, and it is what
  // the stage shows. The notice is the only thing that says the editor moved on, and
  // it sits on the stage rather than the rail: the preview is the stale thing, and
  // the rail's top is where the controls belong.
  expect(previewIframe()).not.toBeNull();
  expect(screen.getByText(DIRTY_NOTICE)).not.toBeNull();
  expect(screen.queryByText("Nothing published yet")).toBeNull();
});

test("a published, current itinerary raises no publication notice at all", async () => {
  renderWizard();

  await screen.findByRole("button", { name: "Appearance" });

  expect(previewIframe()).not.toBeNull();
  expect(screen.queryByText(DIRTY_NOTICE)).toBeNull();
  expect(screen.queryByText("Nothing published yet")).toBeNull();
});

test("a collection target names the COLLECTION in the header, never a loading placeholder", async () => {
  renderCollectionWizard();

  await screen.findByRole("button", { name: "Appearance" });

  // The header's second line names the collection, which is what an empty-string itinerary id
  // costs: handed one, the itinerary query treats "" as PRESENT (it disables on undefined, not on
  // falsy), and a pending subject reports the localized loading line, so the header reads "Loading
  // the itinerary…" while a doomed request for `/v1/itineraries/` retried underneath.
  expect(screen.getByText("Weekend rides")).not.toBeNull();
  expect(screen.queryByText("Loading the itinerary…")).toBeNull();
});

test("a collection target has no publication story and no itinerary-only controls", async () => {
  renderCollectionWizard();

  await screen.findByRole("button", { name: "Appearance" });

  // A collection is never published, so neither publication branch may fire: the
  // wizard reports it as published so the stage asks for nothing special.
  expect(previewIframe()).not.toBeNull();
  expect(screen.queryByText("Nothing published yet")).toBeNull();
  expect(screen.queryByText(DIRTY_NOTICE)).toBeNull();

  // The wizard renders no Collection accordion: the content toggles it would hold are
  // organization-level clamps, not per-embed switches.
  expect(screen.queryByRole("button", { name: "Collection" })).toBeNull();
});

test("a private collection states the consequence rather than offering a privacy flip", async () => {
  // Updating a collection is a full metadata replace, so a privacy control here would
  // clobber a rename made in another tab. The wizard says what private means for the
  // embed and leaves the flip to the surface that owns the collection.
  collection = { ...collection, is_private: true };

  renderCollectionWizard();

  await screen.findByRole("button", { name: "Appearance" });

  expect(screen.queryByRole("switch", { name: /public/i })).toBeNull();
  expect(
    screen.getByText(/This collection is private, so the embed will render blank/),
  ).not.toBeNull();
});

test("a personal itinerary, owned by no organization, is refused", async () => {
  // A personal itinerary reads `organization_id` null. There is no organization to mint a
  // key for, so there is nothing an embed could carry.
  itinerary = { ...itinerary, organization_id: null };

  renderWizard();

  expect(await screen.findByText(/^This itinerary cannot be embedded\./)).not.toBeNull();
  expect(screen.queryByRole("button", { name: "Appearance" })).toBeNull();
  // And the host is asked nothing: there is no organization to ask about, and an empty id in
  // its place would be a read of an organization named "".
  expect(asked).toEqual({ keys: [], organization: [] });
});

test("a personal collection is refused, and the refusal calls it a collection", async () => {
  // A personal collection is owned by the host's ROOT organization, which can mint
  // no publishable key, so there is no credential an embed could carry. The wizard
  // gates on the same predicate the action menu does, so the two agree.
  collection = { ...collection, organization_id: ROOT_ORG_ID };

  renderCollectionWizard();

  // The refusal names the right noun. Both kinds are refused for the same reason, so
  // it is tempting to share one sentence, but a reader told their collection is an
  // itinerary stops trusting the explanation.
  expect(await screen.findByText(/^This collection cannot be embedded\./)).not.toBeNull();
  expect(screen.queryByRole("button", { name: "Appearance" })).toBeNull();
  // The root organization is a real id and still nothing the host is asked about: the scope
  // rule refuses it before either seam runs.
  expect(asked).toEqual({ keys: [], organization: [] });
});

test.each([
  ["en", { id: "itin-1", kind: "itinerary" }],
  ["fr", { id: "itin-1", kind: "itinerary" }],
  ["en", { id: "col-1", kind: "collection" }],
  ["fr", { id: "col-1", kind: "collection" }],
] as const)(
  "a target whose read failed is said to have failed to load, and is not refused as one that cannot be embedded, in %s: %j",
  async (language, target) => {
    // The request for the record failed: nothing says who owns the target, so nothing says it
    // cannot be embedded. The refusal would send its reader to an organization they may already
    // be in.
    targetReadFails = true;

    render(wizardTree(target, new QueryClient(), useOrganizationSeam, language));

    expect(await screen.findByText(studioCopy[language].embed.targetLoadFailed)).not.toBeNull();
    expect(screen.queryByText(studioCopy[language].embed.notEmbeddable)).toBeNull();
    expect(screen.queryByText(studioCopy[language].embed.notEmbeddableCollection)).toBeNull();
    expect(
      screen.queryByRole("button", { name: studioCopy[language].embed.sections.appearance }),
    ).toBeNull();
    // No record names an organization, so the host is asked about none.
    expect(asked).toEqual({ keys: [], organization: [] });
  },
);

test("the host is asked about no organization until the resource names one", async () => {
  // The record carrying `organization_id` is in flight, so there is no organization to ask
  // about yet. An empty id standing in for it is a question about an organization named "",
  // which a host answers with a request.
  itineraryPending = true;
  const client = new QueryClient();
  const view = render(wizardTree({ id: itinerary.id, kind: "itinerary" }, client));

  expect(document.querySelector(".mantine-Loader-root")).not.toBeNull();
  expect(screen.queryByText(/cannot be embedded/)).toBeNull();
  expect(asked).toEqual({ keys: [], organization: [] });

  // The read lands. Each seam is a hook of the host's, first called on this render: a wizard
  // that called one conditionally inside a component already mounted would throw here.
  itineraryPending = false;
  view.rerender(wizardTree({ id: itinerary.id, kind: "itinerary" }, client));

  expect(await screen.findByRole("button", { name: "Appearance" })).not.toBeNull();
  expect(new Set(asked.organization)).toEqual(new Set([ORG_ID]));
  expect(new Set(asked.keys)).toEqual(new Set([ORG_ID]));
});

test("an owner the publishable-scope rule refuses is refused here, whatever else is true of it", async () => {
  // One rule decides every output of an organization, and the wizard reads it. The fixture's
  // owner is a real organization the host can resolve, with a key to carry the embed: the rule's
  // answer is the only thing standing between this target and a form.
  publishableScope.refuse = true;

  renderWizard();

  expect(await screen.findByText(/^This itinerary cannot be embedded\./)).not.toBeNull();
  expect(screen.queryByRole("button", { name: "Appearance" })).toBeNull();
  expect(asked).toEqual({ keys: [], organization: [] });
});

test("an itinerary naming an empty organization is refused, as the scope rule reads an empty id", async () => {
  // The host's predicate knows `undefined` and its root organization, so it reads "" as a real
  // one. The scope rule does not: an empty id names no organization a key could be minted for.
  itinerary = { ...itinerary, organization_id: "" };

  renderWizard();

  expect(await screen.findByText(/^This itinerary cannot be embedded\./)).not.toBeNull();
  expect(screen.queryByRole("button", { name: "Appearance" })).toBeNull();
  expect(asked).toEqual({ keys: [], organization: [] });
});

test("an organization the host is still resolving holds the loader, and one it cannot resolve is refused", async () => {
  // The two answers a host gives about a publishable owner before the form can render.
  const resolving = vi.fn<StudioEmbedOrganizationSeam>(() => ({ found: false, pending: true }));
  const client = new QueryClient();
  const target: ShareLinkTarget = { id: itinerary.id, kind: "itinerary" };

  const view = render(wizardTree(target, client, resolving));

  expect(document.querySelector(".mantine-Loader-root")).not.toBeNull();
  expect(screen.queryByText(/cannot be embedded/)).toBeNull();
  expect(resolving).toHaveBeenCalledWith(ORG_ID);

  // An owner this host cannot see is one it can mint no key for.
  view.rerender(wizardTree(target, client, () => ({ found: false, pending: false })));

  expect(await screen.findByText(/^This itinerary cannot be embedded\./)).not.toBeNull();
  expect(screen.queryByRole("button", { name: "Appearance" })).toBeNull();
});

test.each([
  [
    "while the target loads",
    () => {
      itineraryPending = true;
    },
  ],
  [
    "over a target that cannot be embedded",
    () => {
      itinerary = { ...itinerary, organization_id: null };
    },
  ],
  [
    "over a target whose read failed",
    () => {
      targetReadFails = true;
    },
  ],
  [
    "while the host resolves the owner",
    () => {
      organizationPending = true;
    },
  ],
] as const)("the wizard offers its close %s", async (_state, arrange) => {
  // The wizard is a fullscreen dialog: on touch there is no overlay to tap and no key to press,
  // so a state that shows no form still draws the header's close.
  arrange();

  renderWizard();

  fireEvent.click(await screen.findByRole("button", { name: "Close" }));
  await waitFor(() => expect(closes.count).toBe(1));
  expect(screen.getByText("Embed in your website")).toBeTruthy();
});

/** acknowledgePrivate flips the visibility to private and confirms the acknowledgement. */
const acknowledgePrivate = async () => {
  renderWizard();
  await screen.findByRole("button", { name: "Appearance" });
  fireEvent.click(screen.getByText("Private"));
  await screen.findByText("Make this itinerary private");
  fireEvent.click(
    screen.getByLabelText("I understand other organizations will lose Map Publishing access."),
  );
  fireEvent.click(screen.getByRole("button", { name: "Make private" }));
};

test("confirming the acknowledgement flips the itinerary's visibility through the bus", async () => {
  await acknowledgePrivate();

  await waitFor(() =>
    expect(updates.sent).toEqual([{ isPrivate: true, itineraryId: itinerary.id }]),
  );
  // The acknowledgement closes, and a write that took is reported by nothing but the control.
  await waitFor(() => expect(screen.queryByText("Make this itinerary private")).toBeNull());
  expect(notify.error).not.toHaveBeenCalled();
});

test("a refused flip says so: the reader ticked an acknowledgement and the itinerary is still public", async () => {
  // The dialog closes on the confirmation either way, so a refusal that reported nothing would
  // leave a public itinerary its reader believes private. The wizard fills the screen, so the
  // reason goes to the host's toasts and not to an alert on the map behind it.
  updates.answer = {
    code: "forbidden",
    detail: "Only an admin can change who sees this itinerary.",
    error: "update itinerary: 403",
    ok: false,
  };

  await acknowledgePrivate();

  await waitFor(() =>
    expect(notify.error).toHaveBeenCalledWith("Only an admin can change who sees this itinerary."),
  );
  expect(notify.error).toHaveBeenCalledTimes(1);
});

test("a refusal with no sentence of the server's takes the code's own line", async () => {
  updates.answer = { code: "forbidden", error: "update itinerary: 403", ok: false };

  await acknowledgePrivate();

  await waitFor(() =>
    expect(notify.error).toHaveBeenCalledWith("You don't have permission to do that."),
  );
});

test("a wizard handed another target starts that target's configuration from its own defaults", async () => {
  // A host that renders the wizard with no key of its own and moves it from one resource to
  // another, both already read: what the publisher set for the first is not the second's.
  const client = new QueryClient();
  const view = render(wizardTree({ id: itinerary.id, kind: "itinerary" }, client));

  fireEvent.click(await screen.findByRole("button", { name: "Map Controls" }));
  const codeBlock = () => document.querySelector("pre");
  await waitFor(() => expect(codeBlock()?.textContent).toContain("/studio/embed"));
  fireEvent.click(screen.getByRole("switch", { name: /Street View/i }));
  await settleSnippet();
  expect(codeBlock()?.textContent).toContain("with_streetview_control=true");

  view.rerender(wizardTree({ id: collection.id, kind: "collection" }, client));
  await settleSnippet();

  await waitFor(() => expect(codeBlock()?.textContent).toContain(`collection_id=${collection.id}`));
  expect(codeBlock()?.textContent).not.toContain("with_streetview_control");
});

test("a member whose role reads only reads the visibility and cannot flip it", async () => {
  // The flip writes the itinerary, which a viewer of its organization may not do: the control
  // states the visibility and takes no press.
  const reader: StudioOrganizations = {
    ...organizations,
    writable: { ...organizations.writable, writableOrgIds: new Set<string>() },
  };
  render(
    wizardTree(
      { id: itinerary.id, kind: "itinerary" },
      new QueryClient(),
      useOrganizationSeam,
      "en",
      reader,
    ),
  );

  await screen.findByRole("button", { name: "Appearance" });
  const privateOption = screen.getByRole("radio", { name: "Private" });

  expect((privateOption as HTMLInputElement).disabled).toBe(true);
  fireEvent.click(screen.getByText("Private"));
  expect(screen.queryByText("Make this itinerary private")).toBeNull();
});
