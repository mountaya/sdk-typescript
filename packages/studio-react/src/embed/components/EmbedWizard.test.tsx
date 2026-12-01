// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import type {
  EmbedSafetyRules,
  StoredEmbedDefaults,
  StudioPublishableKey,
  ToolResult,
} from "@mountaya/studio";
import {
  buildEmbedTableCode,
  EMBED_TABLE_INSTALL_COMMAND,
  embedSearchSchema,
  type ShareLinkTarget,
} from "@mountaya/studio";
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

/** What the wizard wrote to the clipboard, in order. */
const clipboard: { written: string[] } = { written: [] };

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
  useItinerary: (id: string | undefined, options?: { readonly surface?: string }) => {
    if (id !== undefined) {
      itineraryReads.asked.push([id, options?.surface]);
    }

    return {
      data: id === undefined || itineraryPending || targetReadFails ? undefined : itinerary,
      isError: id !== undefined && targetReadFails,
      isLoading: id !== undefined && itineraryPending,
    };
  },
}));

/** Every itinerary read the tree made: the id, and the surface where one was named. */
const itineraryReads = vi.hoisted(() => ({ asked: [] as [string, string | undefined][] }));

/**
 * The itineraries of the collection the wizard is open on, as its own listing answers them, and
 * the collection each listing was asked about. The listing's read has a suite of its own.
 */
const listing = vi.hoisted(() => ({
  asked: [] as (string | undefined)[],
  itineraries: [] as { readonly id: string; readonly name: string }[],
  pending: false,
}));

vi.mock("../hooks/useEmbedCollectionItineraries.js", () => ({
  useEmbedCollectionItineraries: (collectionId: string | undefined) => {
    listing.asked.push(collectionId);

    return collectionId === undefined
      ? { itineraries: [], pending: false }
      : { itineraries: listing.itineraries, pending: listing.pending };
  },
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
  itineraryReads.asked = [];
  listing.asked = [];
  listing.itineraries = [
    { id: "itin-day-1", name: "Day one" },
    { id: "itin-day-2", name: "Day two" },
  ];
  listing.pending = false;
  clipboard.written = [];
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
  // The tables measure their own width to choose between a grid and stacked cards.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      disconnect() {}
      observe() {}
      unobserve() {}
    },
  );
  // The footer's one action copies the code: what it wrote is what a case reads.
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: async (text: string) => {
        clipboard.written.push(text);
      },
    },
  });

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

  return {
    allowedDomainsHref: "https://app.test/security?tab=access",
    createKeyHref: "https://app.test/keys",
    keys: publishableKeys,
  };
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

/** The words the wizard says, in the language most cases render in. */
const words = studioCopy.en.embed;

/** The row of a section in the wizard's list, by the name a reader finds it under. */
const sectionRow = (name: string): HTMLButtonElement => screen.getByRole("tab", { name });

/** The wizard has loaded once its list of sections is drawn: the row every element ends on. */
const loaded = () => screen.findByRole("tab", { name: words.sections.code });

/** The names of the sections the rail lists, in order. */
const sectionNames = (): string[] =>
  within(screen.getByRole("tablist", { name: words.sectionsLabel }))
    .getAllByRole("tab")
    .map((tab) => tab.querySelector(".mtya-section-nav-label")?.textContent ?? "");

/** What a row is described by: the figure or the warning at its end, as a reader hears it. */
const rowDescription = (name: string): string | null => {
  const id = sectionRow(name).getAttribute("aria-describedby");

  return id === null ? null : (document.getElementById(id)?.textContent ?? null);
};

/** Opens a section by its row. */
const openSection = (name: string): void => {
  fireEvent.click(sectionRow(name));
};

/** Every block of code the open section draws, in order. */
const codeBlocks = (): string[] =>
  [...document.querySelectorAll("pre")].map((block) => block.textContent ?? "");

/**
 * Opens the Code section and answers the element's own code once it has settled: the hosted
 * map's iframe, or a table's module, which stands after its install command.
 */
const openCode = async (): Promise<string> => {
  openSection(words.sections.code);
  await settleSnippet();
  await waitFor(() => expect(codeBlocks().length).toBeGreaterThan(0));

  return codeBlocks().at(-1) ?? "";
};

/**
 * A row of a list the wizard opens: an element of the switcher's menu, or an option of a picker.
 *
 * happy-dom lays nothing out, so once a list's position has been computed its anchor reads as
 * clipped, and Mantine hides a list whose anchor is. Which read comes first is a matter of
 * timing: a list opened a second time is always hidden. The row is in the document and takes a
 * press either way, so it is found whether or not it is drawn.
 */
const listRow = (role: "menuitem" | "option", name: RegExp | string): Promise<HTMLElement> =>
  screen.findByRole(role, { hidden: true, name });

/** Every row of the list that is open, found on the same terms as {@link listRow}. */
const listRows = (role: "menuitem" | "option"): Promise<HTMLElement[]> =>
  screen.findAllByRole(role, { hidden: true });

/** Opens the wizard on another element, through the switcher that heads its rail. */
const openElement = async (element: "map" | "segment-table" | "waypoint-table"): Promise<void> => {
  fireEvent.click(screen.getByRole("button", { name: words.elements.switcherLabel }));
  fireEvent.click(await listRow("menuitem", new RegExp(words.elements[element].name)));
  await waitFor(() =>
    expect(
      within(screen.getByRole("button", { name: words.elements.switcherLabel })).getByText(
        words.elements[element].name,
      ),
    ).toBeTruthy(),
  );
};

/**
 * The open section, to read what it says apart from the rail: a warning's title is also the
 * description of the row that leads to it.
 */
const openPanel = () => within(screen.getByRole("tabpanel"));

/** The footer's one action, whatever it currently says. */
const copyAction = (): HTMLButtonElement =>
  within(document.querySelector<HTMLElement>(".mtya-fullscreen-footer") as HTMLElement).getByRole(
    "button",
  );

/** The line beside the footer's action: what the code is, or what withholds it. */
const footerStatus = (): string =>
  document.querySelector(".mtya-fullscreen-footer [aria-live]")?.textContent ?? "";

test("the wizard lists the map's sections down its rail, and opens on the first", async () => {
  renderWizard();
  await loaded();

  // The layout of the account and organization pages: the sections of the open element down
  // one side, as the tabs of one list.
  expect(sectionNames()).toEqual([
    words.sections.general,
    words.sections.defaultView,
    words.sections.appearance,
    words.sections.controls,
    words.sections.profile,
    words.sections.layers,
    words.sections.code,
  ]);
  expect(sectionRow(words.sections.general).getAttribute("aria-selected")).toBe("true");
  expect(screen.getByRole("heading", { level: 3, name: words.sections.general })).toBeTruthy();

  // The live preview is an iframe to the real public route, on a stage a reader moves to.
  const stage = screen.getByRole("region", { name: words.stageLabel });
  expect(stage.contains(previewIframe())).toBe(true);
});

test("the wizard is titled as the menu entry that opens it, in every language", async () => {
  // One wording for the act, on the menu's row and on the dialog it opens.
  expect(studioCopy.en.embed.title).toBe("Embed in my website");
  expect(studioCopy.fr.embed.title).toBe("Intégrer sur mon site");
  expect(studioCopy.en.itineraryActions.embedInWebsite).toBe(studioCopy.en.embed.title);
  expect(studioCopy.fr.itineraryActions.embedInWebsite).toBe(studioCopy.fr.embed.title);

  renderWizard();
  await loaded();

  expect(screen.getByRole("heading", { level: 2, name: "Embed in my website" })).toBeTruthy();
});

test("a row opens its section, and only the open section is drawn", async () => {
  renderWizard();
  await loaded();

  openSection(words.sections.controls);

  expect(screen.getByRole("heading", { level: 3, name: words.sections.controls })).toBeTruthy();
  expect(screen.getByRole("switch", { name: /Street View/i })).toBeTruthy();
  // The section it left is gone: one section's fields at a time.
  expect(screen.queryByRole("radio", { name: "Private" })).toBeNull();
  expect(screen.getAllByRole("tabpanel")).toHaveLength(1);
});

test("the code is a page of its own: the preview is not drawn beside it, and is not built again", async () => {
  renderWizard();
  await loaded();
  const frame = previewIframe();
  const layout = document.querySelector(".mtya-wizard-layout");

  expect(layout?.hasAttribute("data-page")).toBe(false);

  await openCode();

  // A line of code is longer than a field, so the section takes the stage's room. The frame
  // stays mounted under it, as the publisher left it.
  expect(layout?.hasAttribute("data-page")).toBe(true);
  expect(previewIframe()).toBe(frame);

  openSection(words.sections.appearance);

  expect(layout?.hasAttribute("data-page")).toBe(false);
  expect(previewIframe()).toBe(frame);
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
    expect(screen.queryByRole("tab")).toBeNull();
    // Nothing is asked of the host about an organization this studio cannot embed for.
    expect(asked).toEqual({ keys: [], organization: [] });
  },
);

test("the preview iframe points at the public embed route with the key, itinerary, preview flag, and org id", async () => {
  renderWizard();
  await loaded();

  // The preview src is the absolute public origin + /studio/embed, carrying the key the wizard
  // derives (for the org/CSP resolution), the itinerary, the preview flag that makes the
  // same-origin iframe owner-truthful (it authenticates the owner's session for the surface
  // reads), and the organization id the route resolves the organization from over that session,
  // so the preview renders without depending on the key.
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
  await loaded();

  // The snippet starts at the organization defaults, so the streetview override is absent.
  expect(await openCode()).toContain("/studio/embed");
  expect(codeBlocks().at(-1)).not.toContain("with_streetview_control");

  // Flip the Street View switch on, in its own section; the snippet picks up the override.
  openSection(words.sections.controls);
  fireEvent.click(screen.getByRole("switch", { name: /Street View/i }));

  expect(await openCode()).toContain("with_streetview_control=true");
});

test("turning the access restrictions off in Layers writes them off into the snippet", async () => {
  renderWizard();
  await loaded();

  // On by default, so the snippet carries nothing until the publisher turns them off.
  expect(await openCode()).not.toContain("with_access_restrictions");

  openSection(words.sections.layers);
  const toggle = await screen.findByRole("switch", { name: /Access restrictions/i });
  expect((toggle as HTMLInputElement).checked).toBe(true);
  fireEvent.click(toggle);

  expect(await openCode()).toContain("with_access_restrictions=false");
});

test("a section that stands apart from the defaults says by how much on its row", async () => {
  renderWizard();
  await loaded();

  // Nothing set yet: no row ends on a figure.
  expect(rowDescription(words.sections.controls)).toBeNull();

  openSection(words.sections.controls);
  fireEvent.click(screen.getByRole("switch", { name: /Street View/i }));

  // The figure is the row's description, and the row is still found by its name alone.
  expect(rowDescription(words.sections.controls)).toBe(words.sectionChanges(1));
  expect(sectionRow(words.sections.controls).textContent).toContain("1");
  expect(rowDescription(words.sections.appearance)).toBeNull();

  fireEvent.click(screen.getByRole("switch", { name: /Download/i }));

  expect(rowDescription(words.sections.controls)).toBe(words.sectionChanges(2));
});

test("a section reset returns only that section's fields to the org defaults", async () => {
  renderWizard();
  await loaded();

  // Set one field in each of two sections.
  openSection(words.sections.controls);
  fireEvent.click(screen.getByRole("switch", { name: /Street View/i }));
  openSection(words.sections.layers);
  fireEvent.click(await screen.findByRole("switch", { name: /Access restrictions/i }));

  const before = await openCode();
  expect(before).toContain("with_streetview_control=true");
  expect(before).toContain("with_access_restrictions=false");

  // The Map controls section's reset returns its fields to the organization defaults, so the
  // streetview param leaves the snippet, and the Layers section keeps what it was set to.
  openSection(words.sections.controls);
  fireEvent.click(screen.getByRole("button", { name: words.reset.section.title }));

  const after = await openCode();
  expect(after).not.toContain("with_streetview_control");
  expect(after).toContain("with_access_restrictions=false");
  expect(rowDescription(words.sections.controls)).toBeNull();
  expect(rowDescription(words.sections.layers)).toBe(words.sectionChanges(1));
});

test("a private itinerary previews the iframe and still shows the copyable snippet", async () => {
  itinerary = { ...makePublishedItinerary(), is_private: true };

  renderWizard();
  await loaded();

  // The wizard renders for a private itinerary, and the owner-truthful preview loads
  // the publisher's own private itinerary regardless of privacy.
  expect(previewIframe()).not.toBeNull();

  // Visibility does not gate the snippet: an organization's own key is served its published
  // itineraries whether public or private, and no private alert is rendered.
  expect(await openCode()).toContain("/studio/embed");
  expect(screen.queryByText(/Embeds only work for public itineraries/)).toBeNull();
  expect(screen.queryByText("This itinerary is private")).toBeNull();
});

test("no key carrying publishing still previews the iframe but withholds the code, and says so", async () => {
  publishableKeys = [];

  renderWizard();
  await loaded();

  // The preview iframe still renders without a selected key: it reads over the publisher's
  // own session.
  expect(previewIframe()).not.toBeNull();

  // What withholds the code is said three times where a reader looks: beside the one action,
  // on the row of the section that answers it, and in the place the code would stand.
  expect(footerStatus()).toBe(words.gated.noKey.description);
  expect(copyAction().disabled).toBe(true);
  expect(rowDescription(words.sections.code)).toBe(words.gated.noKey.description);
  expect(
    sectionRow(words.sections.code).querySelector(".mtya-section-nav-attention"),
  ).not.toBeNull();

  openSection(words.sections.code);

  // With no embeddable key the picker is replaced by the access-neutral empty-state alert,
  // which asks an admin to create a key and links to the host's destination for it, and the
  // code step shows the gated reason in place of a snippet.
  expect(await screen.findByText(/No publishable key available/)).not.toBeNull();
  expect(screen.getByText("Create a publishable key")).not.toBeNull();
  expect(screen.getByText(words.gated.noKey.title)).not.toBeNull();
  expect(document.querySelector("pre")).toBeNull();
});

test("the snippet uses the public app origin and the preview is an iframe", async () => {
  renderWizard();
  await loaded();

  // The snippet a publisher pastes carries the absolute public origin and the key the wizard
  // derives.
  const snippet = await openCode();
  expect(snippet).toContain("https://app.test/studio/embed");
  expect(snippet).toContain("pk_live_embed_abcd");
  expect(snippet).toContain(itinerary.id);

  // The copyable snippet is visitor-truthful and key-based: it carries NEITHER the
  // preview flag NOR the organization id (both are preview-only transports), so a pasted embed
  // never leaks the publisher's same-origin preview convenience.
  expect(snippet).not.toContain("preview");
  expect(snippet).not.toContain("organization_id");

  // The preview is an iframe to the real route (not an inline member-auth map).
  expect(previewIframe()).not.toBeNull();
});

test("the footer copies the code from whichever section is open, with no visit to Code", async () => {
  renderWizard();
  await loaded();
  await settleSnippet();

  // The wizard's one outcome is one press away from every section: the key is derived, so the
  // code exists before a publisher has opened the section that shows it.
  expect(sectionRow(words.sections.general).getAttribute("aria-selected")).toBe("true");
  expect(copyAction().disabled).toBe(false);
  expect(copyAction().textContent).toBe(words.code.copy);

  fireEvent.click(copyAction());

  await waitFor(() => expect(clipboard.written).toHaveLength(1));
  expect(clipboard.written[0]).toContain("<iframe");
  expect(clipboard.written[0]).toContain("publishable_key=pk_live_embed_abcd");
  // The button says so, and what it copied is what the Code section shows.
  await waitFor(() => expect(copyAction().textContent).toBe(words.code.copied));
  expect(await openCode()).toBe(clipboard.written[0]);
});

test("the footer says what the code is, or what would stop it from showing", async () => {
  // The fixture's organization lists no allowed domain: a hosted map no site may frame.
  renderWizard();
  await loaded();

  expect(footerStatus()).toBe(words.status.noSite);
  expect(document.querySelector(".mtya-embed-status-mark")).not.toBeNull();
  expect(rowDescription(words.sections.code)).toBe(words.domains.embedNone.title);
  // The code is still there to copy: the warning is about where it will show.
  expect(copyAction().disabled).toBe(false);
  cleanup();

  organization = makeOrganization();
  organization.safetyRules = { ...organization.safetyRules, domains: ["example.com"] };
  renderWizard();
  await loaded();

  expect(footerStatus()).toBe(words.status.map);
  expect(document.querySelector(".mtya-embed-status-mark")).toBeNull();
  expect(rowDescription(words.sections.code)).toBeNull();
});

test("the allowed domains are stated beside the code, with the host's page to change them", async () => {
  renderWizard();
  await loaded();
  openSection(words.sections.code);

  expect(await openPanel().findByText(words.domains.embedNone.title)).toBeTruthy();
  expect(screen.getByText(words.domains.embedNone.body)).toBeTruthy();
  const link = screen.getByRole("link", { name: words.domains.manage });
  expect(link.getAttribute("href")).toBe("https://app.test/security?tab=access");
  expect(link.getAttribute("target")).toBe("_blank");
});

test("the code carries the first key offered until the publisher chooses another", async () => {
  publishableKeys = [makeEmbeddableKey(), { key: "pk_live_embed_wxyz", name: "Docs key" }];

  renderWizard();
  await loaded();

  // Derived, not seeded by the section that holds the picker: the code is right from the
  // first section.
  expect(await openCode()).toContain("publishable_key=pk_live_embed_abcd");

  fireEvent.click(screen.getByPlaceholderText(words.key.placeholder));
  fireEvent.click(await listRow("option", /Docs key/));

  expect(await openCode()).toContain("publishable_key=pk_live_embed_wxyz");
  await waitFor(() =>
    expect(previewIframe()?.getAttribute("src")).toContain("publishable_key=pk_live_embed_wxyz"),
  );
});

test("a key revoked under an open wizard is not what the code goes on carrying", async () => {
  publishableKeys = [makeEmbeddableKey(), { key: "pk_live_embed_wxyz", name: "Docs key" }];
  const client = new QueryClient();
  const target: ShareLinkTarget = { id: itinerary.id, kind: "itinerary" };
  const view = render(wizardTree(target, client));
  await loaded();
  await openCode();
  fireEvent.click(screen.getByPlaceholderText(words.key.placeholder));
  fireEvent.click(await listRow("option", /Docs key/));
  expect(await openCode()).toContain("publishable_key=pk_live_embed_wxyz");

  // The host stops offering the chosen key: the code falls back to one it still offers, in
  // the render that brings the host's answer.
  publishableKeys = [makeEmbeddableKey()];
  view.rerender(wizardTree(target, client));

  await waitFor(() => expect(codeBlocks().at(-1)).toContain("publishable_key=pk_live_embed_abcd"));
  expect(codeBlocks().at(-1)).not.toContain("pk_live_embed_wxyz");

  // And with none left, there is no code at all.
  publishableKeys = [];
  view.rerender(wizardTree(target, client));

  await waitFor(() => expect(copyAction().disabled).toBe(true));
  expect(document.querySelector("pre")).toBeNull();
  expect(footerStatus()).toBe(words.gated.noKey.description);
});

test("flipping the visibility opens an acknowledge confirm gated by the checkbox", async () => {
  renderWizard();
  await loaded();

  // The General section is the one the wizard opens on. Click the Private segment: this must
  // NOT mutate immediately. It opens the acknowledge confirm so the publisher sees the
  // cross-organization consequence first.
  fireEvent.click(screen.getByText("Private"));

  // The to-private confirm appears, and its confirm button is disabled until the
  // acknowledge checkbox is ticked (the highest-stakes gate against a stray flip).
  expect(await screen.findByText("Make itinerary private")).not.toBeNull();
  const confirmButton = screen.getByRole("button", { name: "Make private" });
  expect((confirmButton as HTMLButtonElement).disabled).toBe(true);

  // Nothing was written while the confirm is pending: no optimistic mutation fired.
  expect(updates.sent).toEqual([]);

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
  await loaded();

  const snippet = await openCode();
  expect(await screen.findByText(/requires a session token/)).not.toBeNull();
  expect(screen.queryByLabelText(/session token/i)).toBeNull();
  expect(document.querySelector('input[type="password"]')).toBeNull();

  expect(snippet).toContain("<script>");
  const src = previewIframe()?.getAttribute("src") ?? "";
  expect(src).toContain("preview=true");
  expect(new URL(src).searchParams.has("session_token")).toBe(false);
  expect(snippet).not.toContain("session_token");
});

test("a never-published itinerary shows the publish panel instead of the preview, and withholds the code", async () => {
  itinerary = makeItineraryFixture();

  renderWizard();
  await loaded();

  // The rail still configures the embed. Only the stage changes, because only the
  // stage depends on there being something published to show.
  expect(screen.getByText("Nothing published yet")).not.toBeNull();
  expect(previewIframe()).toBeNull();

  // The code is withheld with the preview: there would be nothing to show, and no usable
  // snippet. The reason is the publication, and never a key the publisher already has.
  expect(footerStatus()).toBe(words.status.unpublished);
  expect(copyAction().disabled).toBe(true);
  expect(rowDescription(words.sections.code)).toBe(words.status.unpublished);

  openSection(words.sections.code);

  expect(await screen.findAllByText(words.status.unpublished)).not.toHaveLength(0);
  expect(screen.queryByText(words.gated.noKey.title)).toBeNull();
  expect(screen.queryByText(words.itinerary.pickerEmpty)).toBeNull();
  expect(document.querySelector("pre")).toBeNull();

  // The dirty notice is NOT the message here: there is no publication to be behind,
  // so the two states never both speak.
  expect(screen.queryByText(DIRTY_NOTICE)).toBeNull();
});

test("a draft ahead of the publication previews the publication and says so on the stage", async () => {
  itinerary = { ...makePublishedItinerary(), has_unpublished_changes: true };

  renderWizard();
  await loaded();

  // The preview renders: there IS a publication, and it is what the stage shows. The notice is
  // the only thing that says the editor moved on, and it sits on the stage rather than the
  // rail: the preview is the stale thing, and the rail is where the sections belong.
  expect(previewIframe()).not.toBeNull();
  const stage = screen.getByRole("region", { name: words.stageLabel });
  expect(within(stage).getByText(DIRTY_NOTICE)).not.toBeNull();
  expect(screen.queryByText("Nothing published yet")).toBeNull();
  // And the code is there to copy: it is the publication's.
  expect(copyAction().disabled).toBe(false);
});

test("a published, current itinerary raises no publication notice at all", async () => {
  renderWizard();
  await loaded();

  expect(previewIframe()).not.toBeNull();
  expect(screen.queryByText(DIRTY_NOTICE)).toBeNull();
  expect(screen.queryByText("Nothing published yet")).toBeNull();
});

test("a wizard opened on an itinerary asks for no collection's itineraries", async () => {
  renderWizard();
  await loaded();
  await openElement("segment-table");

  expect(listing.asked.length).toBeGreaterThan(0);
  expect(listing.asked.every((id) => id === undefined)).toBe(true);
});

test.each(["segment-table", "waypoint-table"] as const)(
  "opened on the %s, the rail lists a table's sections and the stage draws the table",
  async (element) => {
    // A site is listed, so the footer says what the table is rather than where it cannot work.
    organization = makeOrganization();
    organization.safetyRules = { ...organization.safetyRules, domains: ["example.com"] };
    renderWizard();
    await loaded();

    await openElement(element);

    // A table shows only what it supports: its columns, and of the appearance a language and
    // distance units. The default view, the controls, the profile panel and the layers are the
    // map's, and are not listed.
    expect(sectionNames()).toEqual([
      words.sections.general,
      words.sections.columns,
      words.sections.appearance,
      words.sections.code,
    ]);

    // The stage draws the published element itself, over the itinerary's published version.
    const stage = screen.getByRole("region", { name: words.stageLabel });
    expect(await within(stage).findByRole("table")).toBeTruthy();
    expect(itineraryReads.asked).toContainEqual([itinerary.id, "published"]);

    // The map's preview stays mounted under it, and is not drawn.
    expect(previewIframe()).not.toBeNull();
    expect(previewIframe()?.closest('[style*="display: none"]')).not.toBeNull();

    // And the footer says how a table reaches a site.
    expect(footerStatus()).toBe(words.status.table);
    expect(screen.getByText(words.elements[element].caption)).toBeTruthy();
  },
);

test.each([
  ["segment-table", "ItinerarySegmentTable"],
  ["waypoint-table", "ItineraryWaypointTable"],
] as const)(
  "the %s's code is its install command, then its React module",
  async (element, name) => {
    renderWizard();
    await loaded();
    await openElement(element);

    const module = await openCode();

    // The module the headless builder writes for a table left as it ships: the published
    // element, the itinerary, and the organization's publishable key.
    expect(codeBlocks()).toEqual([EMBED_TABLE_INSTALL_COMMAND, module]);
    expect(module).toBe(
      buildEmbedTableCode({
        columns:
          element === "segment-table"
            ? ["segment", "profile", "distance", "elevation"]
            : ["waypoint", "profile", "distance", "elevation", "amenities"],
        element,
        itineraryId: itinerary.id,
        language: "en",
        length: "metric",
        publishableKey: "pk_live_embed_abcd",
      }),
    );
    expect(module).toContain(`<${name}`);
    // No iframe, no embed URL, no parameter of one: a table is a component.
    expect(module).not.toContain("<iframe");
    expect(module).not.toContain("studio/embed");

    // The steps a developer follows, in order.
    expect(screen.getAllByRole("heading", { level: 4 }).map((step) => step.textContent)).toEqual([
      `${words.code.step(1)} ${words.code.keyTitle}`,
      `${words.code.step(2)} ${words.code.install.title}`,
      `${words.code.step(3)} ${words.code.component.title}`,
      `${words.code.step(4)} ${words.code.domainsTitle}`,
    ]);
  },
);

test("the footer copies a table's module, and never its install command", async () => {
  renderWizard();
  await loaded();
  await openElement("segment-table");
  await settleSnippet();

  fireEvent.click(copyAction());

  await waitFor(() => expect(clipboard.written).toHaveLength(1));
  expect(clipboard.written[0]).toContain("export const SegmentTable");
  expect(clipboard.written[0]).not.toContain("npm install");
});

test("a column switched on is stated in the table's code, drawn in its preview and counted on its row", async () => {
  renderWizard();
  await loaded();
  await openElement("segment-table");

  openSection(words.sections.columns);
  fireEvent.click(screen.getByRole("switch", { name: /^Duration/ }));

  // Live: the preview beside the section draws the column at once.
  const stage = screen.getByRole("region", { name: words.stageLabel });
  await waitFor(() =>
    expect(
      within(stage)
        .getAllByRole("columnheader")
        .map((heading) => heading.getAttribute("data-column")),
    ).toEqual(["segment", "profile", "distance", "elevation", "duration"]),
  );
  expect(rowDescription(words.sections.columns)).toBe(words.sectionChanges(1));

  expect(await openCode()).toContain(
    'columns={["segment", "profile", "distance", "elevation", "duration"]}',
  );
});

test("what was set for one table is kept while another element is open", async () => {
  renderWizard();
  await loaded();
  await openElement("segment-table");
  openSection(words.sections.columns);
  fireEvent.click(screen.getByRole("switch", { name: /^Duration/ }));

  // The waypoint table has its own columns, untouched by the segment table's.
  await openElement("waypoint-table");
  openSection(words.sections.columns);
  expect(rowDescription(words.sections.columns)).toBeNull();
  expect((screen.getByRole("switch", { name: /^Cut-off/ }) as HTMLInputElement).checked).toBe(
    false,
  );

  // Back on the segment table, its column is as it was left.
  await openElement("segment-table");
  openSection(words.sections.columns);
  expect((screen.getByRole("switch", { name: /^Duration/ }) as HTMLInputElement).checked).toBe(
    true,
  );
});

test("the waypoint table's service filter makes its code hold the filter in state", async () => {
  renderWizard();
  await loaded();
  await openElement("waypoint-table");

  openSection(words.sections.columns);
  fireEvent.click(
    screen.getByRole("switch", { name: new RegExp(`^${words.columns.filter.label}`) }),
  );

  const module = await openCode();
  expect(module).toContain('import { useState } from "react";');
  expect(module).toContain("onFilterChange={setFilter}");
});

test("the units are held once for every element: what a table is set to, the map carries", async () => {
  renderWizard();
  await loaded();
  await openElement("segment-table");

  // A table's appearance is a language and distance units, and nothing of the map's.
  openSection(words.sections.appearance);
  expect(screen.getByText(words.sectionHelp.appearanceTable)).toBeTruthy();
  expect(screen.queryByText(words.fields.preferred_theme)).toBeNull();
  expect(screen.queryByText(words.fields.terrain)).toBeNull();

  fireEvent.click(screen.getByRole("radio", { name: /Imperial/ }));

  expect(await openCode()).toContain('length: "imperial"');

  // What is common to both is held once: the hosted map states the same units.
  await openElement("map");
  expect(await openCode()).toContain("preferred_unit_length=imperial");
});

test("a section the open element does not hold falls back to that element's first", async () => {
  renderWizard();
  await loaded();
  openSection(words.sections.layers);

  // A table has no layers: the switch lands on the table's first section, never on nothing.
  await openElement("segment-table");
  expect(sectionRow(words.sections.general).getAttribute("aria-selected")).toBe("true");
  expect(screen.getAllByRole("tabpanel")).toHaveLength(1);

  // A section both elements hold stays open across the switch.
  openSection(words.sections.appearance);
  await openElement("map");
  expect(sectionRow(words.sections.appearance).getAttribute("aria-selected")).toBe("true");
});

test("a table under an organization that requires a session token keeps the token itself", async () => {
  organization = makeOrganization({ requireSessionToken: true });

  renderWizard();
  await loaded();
  await openElement("waypoint-table");

  const module = await openCode();

  expect(module).toContain("SessionTokenEngine");
  expect(module).toContain("sessionToken: session");
  expect(module).not.toMatch(/sess_/);
  // The note is worded for a table: its code keeps the token, where the map's has a script.
  expect(screen.getByText(words.key.sessionTokenTable)).toBeTruthy();
  expect(screen.queryByText(words.key.sessionToken)).toBeNull();
});

test("an empty domain list tells the map no site can show it, and a table that no site can use the key", async () => {
  // One organization, one empty list, and one answer worded for each element: the hosted embed
  // is framed by a listed site alone, and the API takes the publishable key from a listed site
  // alone.
  renderWizard();
  await loaded();

  // Over the map, the empty list stops the element from showing: the row and the footer say so.
  expect(rowDescription(words.sections.code)).toBe(words.domains.embedNone.title);
  expect(footerStatus()).toBe(words.status.noSite);
  openSection(words.sections.code);
  expect(await openPanel().findByText(words.domains.embedNone.title)).toBeTruthy();
  expect(screen.queryByText(words.domains.tableNone.title)).toBeNull();

  await openElement("segment-table");

  // Over a table the empty list stops the element too, since its calls are refused: the row and
  // the footer warn of it, in the table's words, and the code is still there to copy.
  expect(rowDescription(words.sections.code)).toBe(words.domains.tableNone.title);
  expect(document.querySelector(".mtya-embed-status-mark")).not.toBeNull();
  expect(footerStatus()).toBe(words.status.tableNoSite);
  expect(copyAction().disabled).toBe(false);

  // The table is told no site can use the key. It is a warning, in the step that is about the
  // allowed domains, and it is not the map's sentence.
  openSection(words.sections.code);
  const warning = await openPanel().findByText(words.domains.tableNone.title);
  expect(warning.closest('[role="alert"]')).not.toBeNull();
  expect(screen.getByText(words.domains.tableNone.body)).toBeTruthy();
  expect(openPanel().queryByText(words.domains.embedNone.title)).toBeNull();
  // Over a table, the row is described by none of the map's warnings either.
  expect(
    screen.queryByText(words.domains.embedNone.title, { ignore: ":not([hidden])" }),
  ).toBeNull();
});

test("a list of local addresses alone tells each element that no live site works yet", async () => {
  // Local addresses work on the developer's machine and on no live site, so the wizard warns of
  // the list as it does of an empty one, in the words of its own state.
  organization = makeOrganization();
  organization.safetyRules = { ...organization.safetyRules, domains: ["localhost:5173"] };
  renderWizard();
  await loaded();

  expect(rowDescription(words.sections.code)).toBe(words.domains.embedLocalOnly.title);
  expect(footerStatus()).toBe(words.status.noLiveSite);
  expect(document.querySelector(".mtya-embed-status-mark")).not.toBeNull();
  // The code is still there to copy: it works on the listed local address.
  expect(copyAction().disabled).toBe(false);
  openSection(words.sections.code);
  expect(await openPanel().findByText(words.domains.embedLocalOnly.title)).toBeTruthy();
  expect(screen.queryByText(words.domains.embedListed("localhost:5173"))).toBeNull();

  await openElement("waypoint-table");

  expect(rowDescription(words.sections.code)).toBe(words.domains.tableLocalOnly.title);
  expect(footerStatus()).toBe(words.status.tableNoLiveSite);
  openSection(words.sections.code);
  expect(await openPanel().findByText(words.domains.tableLocalOnly.title)).toBeTruthy();
});

test("a list holding a site beside local addresses warns of nothing", async () => {
  organization = makeOrganization();
  organization.safetyRules = {
    ...organization.safetyRules,
    domains: ["localhost:5173", "example.com"],
  };
  renderWizard();
  await loaded();

  expect(rowDescription(words.sections.code)).toBeNull();
  expect(footerStatus()).toBe(words.status.map);
});

test("a list that names sites restricts both elements to them, and warns of nothing", async () => {
  organization = makeOrganization();
  organization.safetyRules = {
    ...organization.safetyRules,
    domains: ["example.com", "docs.example.com"],
  };

  renderWizard();
  await loaded();

  expect(rowDescription(words.sections.code)).toBeNull();
  openSection(words.sections.code);
  expect(
    await screen.findByText(words.domains.embedListed("example.com, docs.example.com")),
  ).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();

  await openElement("waypoint-table");
  openSection(words.sections.code);

  expect(
    await screen.findByText(words.domains.tableListed("example.com, docs.example.com")),
  ).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});

test.each(["segment-table", "waypoint-table"] as const)(
  "a never-published itinerary offers to publish in the %s's place, and withholds its code",
  async (element) => {
    itinerary = makeItineraryFixture();

    renderWizard();
    await loaded();
    await openElement(element);

    const stage = screen.getByRole("region", { name: words.stageLabel });
    expect(
      within(stage)
        .getAllByText("Nothing published yet", { ignore: '[style*="display: none"] *' })
        .filter((node) => node.closest('[style*="display: none"]') === null),
    ).toHaveLength(1);
    expect(within(stage).queryByRole("table")).toBeNull();
    expect(footerStatus()).toBe(words.status.unpublished);
    expect(copyAction().disabled).toBe(true);
  },
);

test("a table whose draft moved past its publication says so above the table", async () => {
  itinerary = { ...makePublishedItinerary(), has_unpublished_changes: true };

  renderWizard();
  await loaded();
  await openElement("segment-table");

  const stage = screen.getByRole("region", { name: words.stageLabel });
  expect(await within(stage).findByRole("table")).toBeTruthy();
  expect(
    within(stage)
      .getAllByText(DIRTY_NOTICE)
      .filter((node) => node.closest('[style*="display: none"]') === null),
  ).toHaveLength(1);
});

test("a collection target names the COLLECTION in the header, never a loading placeholder", async () => {
  renderCollectionWizard();
  await loaded();

  // The header's second line names the collection, which is what an empty-string itinerary id
  // costs: handed one, the itinerary query treats "" as PRESENT (it disables on undefined, not on
  // falsy), and a pending subject reports the localized loading line, so the header reads "Loading
  // the itinerary…" while a doomed request for `/v1/itineraries/` retried underneath.
  expect(screen.getByText("Weekend rides")).not.toBeNull();
  expect(screen.queryByText("Loading the itinerary…")).toBeNull();
});

test("the hosted map of a collection embeds the whole collection, with nothing general to state", async () => {
  renderCollectionWizard();
  await loaded();

  // No General section: the map embeds the whole collection, so there is no itinerary to
  // choose, and a collection's privacy is not the wizard's to flip.
  expect(sectionNames()).toEqual([
    words.sections.defaultView,
    words.sections.appearance,
    words.sections.controls,
    words.sections.profile,
    words.sections.layers,
    words.sections.code,
  ]);
  expect(sectionRow(words.sections.defaultView).getAttribute("aria-selected")).toBe("true");

  // A collection is never published, so neither publication branch may fire: the
  // wizard reports it as published so the stage asks for nothing special.
  expect(previewIframe()).not.toBeNull();
  expect(screen.queryByText("Nothing published yet")).toBeNull();
  expect(screen.queryByText(DIRTY_NOTICE)).toBeNull();

  // Its code names the collection, and no itinerary.
  const snippet = await openCode();
  expect(snippet).toContain(`collection_id=${collection.id}`);
  expect(snippet).not.toContain("itinerary_id");
});

test("a private collection is embedded as a public one is: no notice, and no privacy flip", async () => {
  // An organization's own key reads its collections whether public or private, so there is
  // nothing to warn of. Updating a collection is a full metadata replace, so a privacy control
  // here would clobber a rename made in another tab: the flip stays with the surface that owns
  // the collection.
  collection = { ...collection, is_private: true };

  renderCollectionWizard();
  await loaded();

  expect(screen.queryByText(/private/i)).toBeNull();
  expect(screen.queryByRole("radio", { name: "Private" })).toBeNull();
  expect(previewIframe()).not.toBeNull();
  expect(await openCode()).toContain(`collection_id=${collection.id}`);
  expect(screen.queryByText(/render blank/)).toBeNull();
});

test.each(["segment-table", "waypoint-table"] as const)(
  "over a collection, the %s lists the collection's first itinerary until another is chosen",
  async (element) => {
    renderCollectionWizard();
    await loaded();

    await openElement(element);

    // A table is of one itinerary, so a General section appears with the one thing to state.
    expect(sectionNames()).toEqual([
      words.sections.general,
      words.sections.columns,
      words.sections.appearance,
      words.sections.code,
    ]);
    expect(listing.asked).toContain(collection.id);
    expect(screen.getByText(words.sectionHelp.generalCollection)).toBeTruthy();
    const picker = screen.getByPlaceholderText(
      words.itinerary.pickerPlaceholder,
    ) as HTMLInputElement;
    expect(picker.value).toBe("Day one");

    // The preview and the code both read the first: the published version of THAT itinerary.
    const stage = screen.getByRole("region", { name: words.stageLabel });
    expect(await within(stage).findByRole("table")).toBeTruthy();
    expect(itineraryReads.asked).toContainEqual(["itin-day-1", "published"]);
    expect(await openCode()).toContain('itineraryId="itin-day-1"');
    // A table has no URL: the collection is no part of its code.
    expect(codeBlocks().at(-1)).not.toContain(collection.id);

    // Choosing another moves both.
    openSection(words.sections.general);
    fireEvent.click(screen.getByPlaceholderText(words.itinerary.pickerPlaceholder));
    fireEvent.click(await listRow("option", "Day two"));

    expect(await openCode()).toContain('itineraryId="itin-day-2"');
    expect(itineraryReads.asked).toContainEqual(["itin-day-2", "published"]);
  },
);

test("over a collection, the map goes on embedding the whole collection whatever a table lists", async () => {
  renderCollectionWizard();
  await loaded();
  await openElement("segment-table");
  openSection(words.sections.general);
  fireEvent.click(screen.getByPlaceholderText(words.itinerary.pickerPlaceholder));
  fireEvent.click(await listRow("option", "Day two"));

  await openElement("map");

  const snippet = await openCode();
  expect(snippet).toContain(`collection_id=${collection.id}`);
  expect(snippet).not.toContain("itinerary_id");
  expect(previewIframe()?.getAttribute("src")).not.toContain("itinerary_id");
});

test("over a collection, a table of an unpublished itinerary offers to publish THAT itinerary", async () => {
  // The collection's listing holds drafts beside the published ones, since the reader's
  // session reads it. The chosen itinerary's own draft says where its publication stands.
  itinerary = makeItineraryFixture();

  renderCollectionWizard();
  await loaded();
  await openElement("segment-table");

  const stage = screen.getByRole("region", { name: words.stageLabel });
  expect(await within(stage).findByText("Nothing published yet")).toBeTruthy();
  expect(within(stage).queryByRole("table")).toBeNull();
  expect(footerStatus()).toBe(words.status.unpublished);
  expect(copyAction().disabled).toBe(true);

  // The hosted map of the collection is untouched by it: a collection has no publication.
  await openElement("map");
  expect(copyAction().disabled).toBe(false);
  expect(footerStatus()).not.toBe(words.status.unpublished);
});

test("a collection that holds no itinerary has no table to embed, and says so everywhere a reader looks", async () => {
  listing.itineraries = [];

  renderCollectionWizard();
  await loaded();
  await openElement("waypoint-table");

  const stage = screen.getByRole("region", { name: words.stageLabel });
  expect(within(stage).getByText(words.itinerary.pickerEmpty)).toBeTruthy();
  expect(within(stage).queryByRole("table")).toBeNull();
  expect(footerStatus()).toBe(words.itinerary.pickerEmpty);
  expect(copyAction().disabled).toBe(true);
  expect(rowDescription(words.sections.code)).toBe(words.itinerary.pickerEmpty);

  // The hosted map of the same collection still has its code.
  await openElement("map");
  expect(copyAction().disabled).toBe(false);
});

test("while a collection's listing is on its way, a table waits: the collection is not called empty", async () => {
  // A site is listed, so once the listing lands the footer says what the table is.
  organization = makeOrganization();
  organization.safetyRules = { ...organization.safetyRules, domains: ["example.com"] };
  listing.pending = true;
  listing.itineraries = [];
  const client = new QueryClient();
  const target: ShareLinkTarget = { id: collection.id, kind: "collection" };
  const view = render(wizardTree(target, client));
  await loaded();
  await openElement("segment-table");

  // No itinerary is known yet, which is a wait: the stage draws its loader, the footer says
  // so, and nothing says the collection holds none.
  const stage = screen.getByRole("region", { name: words.stageLabel });
  expect(stage.querySelector(".mantine-Loader-root")).not.toBeNull();
  expect(within(stage).queryByText(words.itinerary.pickerEmpty)).toBeNull();
  expect(footerStatus()).toBe(studioCopy.en.publish.loading);
  // A wait is nothing to attend to, so the Code row wears no warning for it.
  expect(rowDescription(words.sections.code)).toBeNull();
  expect(copyAction().disabled).toBe(true);
  expect(
    (screen.getByPlaceholderText(words.itinerary.pickerPlaceholder) as HTMLInputElement).disabled,
  ).toBe(true);

  // The listing lands: the table lists the collection's first itinerary, and its code is there.
  listing.pending = false;
  listing.itineraries = [{ id: "itin-day-1", name: "Day one" }];
  view.rerender(wizardTree(target, client));

  expect(await within(stage).findByRole("table")).toBeTruthy();
  await waitFor(() => expect(copyAction().disabled).toBe(false));
  expect(footerStatus()).toBe(words.status.table);
});

test("a personal itinerary, owned by no organization, is refused", async () => {
  // A personal itinerary reads `organization_id` null. There is no organization to mint a
  // key for, so there is nothing an embed could carry.
  itinerary = { ...itinerary, organization_id: null };

  renderWizard();

  expect(await screen.findByText(/^This itinerary cannot be embedded\./)).not.toBeNull();
  expect(screen.queryByRole("tab")).toBeNull();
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
  expect(screen.queryByRole("tab")).toBeNull();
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
    expect(screen.queryByRole("tab")).toBeNull();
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

  expect(await loaded()).not.toBeNull();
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
  expect(screen.queryByRole("tab")).toBeNull();
  expect(asked).toEqual({ keys: [], organization: [] });
});

test("an itinerary naming an empty organization is refused, as the scope rule reads an empty id", async () => {
  // The host's predicate knows `undefined` and its root organization, so it reads "" as a real
  // one. The scope rule does not: an empty id names no organization a key could be minted for.
  itinerary = { ...itinerary, organization_id: "" };

  renderWizard();

  expect(await screen.findByText(/^This itinerary cannot be embedded\./)).not.toBeNull();
  expect(screen.queryByRole("tab")).toBeNull();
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
  expect(screen.queryByRole("tab")).toBeNull();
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
  expect(screen.getByText(words.title)).toBeTruthy();
});

test("the loaded wizard closes through the bus, from its header", async () => {
  renderWizard();
  await loaded();

  fireEvent.click(screen.getByRole("button", { name: "Close" }));

  await waitFor(() => expect(closes.count).toBe(1));
});

/** acknowledgePrivate flips the visibility to private and confirms the acknowledgement. */
const acknowledgePrivate = async () => {
  renderWizard();
  await loaded();
  fireEvent.click(screen.getByText("Private"));
  await screen.findByText("Make itinerary private");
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
  await waitFor(() => expect(screen.queryByText("Make itinerary private")).toBeNull());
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
  await loaded();

  openSection(words.sections.controls);
  fireEvent.click(screen.getByRole("switch", { name: /Street View/i }));
  await openElement("segment-table");
  expect(await openCode()).toContain("ItinerarySegmentTable");

  view.rerender(wizardTree({ id: collection.id, kind: "collection" }, client));
  await loaded();

  // The other target opens on the map again, with nothing set, and on its own first section.
  expect(
    within(screen.getByRole("button", { name: words.elements.switcherLabel })).getByText(
      words.elements.map.name,
    ),
  ).toBeTruthy();
  expect(rowDescription(words.sections.controls)).toBeNull();
  const snippet = await openCode();
  expect(snippet).toContain(`collection_id=${collection.id}`);
  expect(snippet).not.toContain("with_streetview_control");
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

  await loaded();
  const privateOption = screen.getByRole("radio", { name: "Private" });

  expect((privateOption as HTMLInputElement).disabled).toBe(true);
  fireEvent.click(screen.getByText("Private"));
  expect(screen.queryByText("Make itinerary private")).toBeNull();
});

test("in French, the rail, the sections and the footer speak French", async () => {
  render(
    wizardTree(
      { id: itinerary.id, kind: "itinerary" },
      new QueryClient(),
      useOrganizationSeam,
      "fr",
    ),
  );
  const french = studioCopy.fr.embed;
  await screen.findByRole("tab", { name: french.sections.code });

  expect(screen.getByRole("heading", { level: 2, name: french.title })).toBeTruthy();
  expect(
    within(screen.getByRole("tablist", { name: french.sectionsLabel }))
      .getAllByRole("tab")
      .map((tab) => tab.querySelector(".mtya-section-nav-label")?.textContent),
  ).toEqual([
    french.sections.general,
    french.sections.defaultView,
    french.sections.appearance,
    french.sections.controls,
    french.sections.profile,
    french.sections.layers,
    french.sections.code,
  ]);
  expect(screen.getByText(french.elements.label)).toBeTruthy();
  expect(screen.getByText(french.elements.map.caption)).toBeTruthy();
  expect(screen.getByRole("region", { name: french.stageLabel })).toBeTruthy();
  expect(footerStatus()).toBe(french.status.noSite);
  expect(copyAction().textContent).toBe(french.code.copy);

  // The element's list offers the tables under their French names.
  fireEvent.click(screen.getByRole("button", { name: french.elements.switcherLabel }));
  expect((await listRows("menuitem")).map((row) => row.querySelector("p")?.textContent)).toEqual([
    french.elements.map.name,
    french.elements["segment-table"].name,
    french.elements["waypoint-table"].name,
  ]);
});
