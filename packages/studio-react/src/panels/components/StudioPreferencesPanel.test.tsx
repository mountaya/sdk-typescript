// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import type { StudioViewer, ViewerPreferences } from "@mountaya/studio";
import { createStaticViewer, resolveViewerUnits } from "@mountaya/studio";

import { studioTranslations } from "../../../test/studioLanguages.js";
import { useStudioPreferences } from "../../headless/hooks/useStudioPreferences.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";

// globals:false in the vitest config: register cleanup explicitly.
afterEach(cleanup);

/**
 * The host resolves its client, its cache and its activity catalogue through the data family,
 * and none of them is what this suite is about: the panel reads and writes PREFERENCES, which
 * live on the viewer seam. Stubbing the package is what keeps a failed assertion here about the
 * panel rather than about a transport.
 */
// The studio's rule for the units in force, under a spy that calls through: a case reads what
// the panel asked it, and may answer in its place to see that the panel shows the rule's answer.
vi.mock("@mountaya/studio", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mountaya/studio")>();

  return { ...actual, resolveViewerUnits: vi.fn(actual.resolveViewerUnits) };
});

vi.mock("@mountaya/client-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/client-react")>()),
  useActivities: () => ({ data: [] }),
  useItinerary: () => ({ data: undefined }),
  // A writing host asks its client at mount whether a session rides beside the key.
  useMountaya: () => ({
    transport: {
      actsAsMember: undefined,
      credentialScopePending: false,
      mapCredential: {},
      reachesSessionOperations: true,
      subscribeCredentialScope: () => () => {},
    },
  }),
  // The host PROBES for an inherited client through the nullable twin before it decides
  // whether to mount a provider, so a stub of one without the other is a tree with a
  // client for its reads and none for its host.
  useMountayaOrNull: () => ({}),
}));
vi.mock("../../cache/hooks/useStudioCache.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../cache/hooks/useStudioCache.js")>()),
  useStudioCache: () => ({ get: () => undefined, invalidate: () => {}, set: () => {} }),
}));

const { MountayaStudioHost } = await import("../../host/components/MountayaStudioHost.js");
const { StudioPreferencesPanel } = await import("./StudioPreferencesPanel.js");
beforeEach(() => {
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
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** PrefsProbe surfaces the viewer preferences the panel's controls mutate. */
const PrefsProbe = () => {
  const preferences = useStudioPreferences();

  return (
    <div>
      <span data-testid="length">{preferences?.length ?? "none"}</span>
      <span data-testid="slope">{preferences?.slope ?? "none"}</span>
      <span data-testid="temperature">{preferences?.temperature ?? "none"}</span>
      <span data-testid="language">{preferences?.language ?? "none"}</span>
    </div>
  );
};

/**
 * drivingSetter holds the shared run-lock setter {@link DrivingPrimer} hands the harness, so a
 * test can flip it AFTER the mount pass, which is where a real run's flip lands.
 *
 * Written after mount rather than in an effect of its own, and the reason is a real invariant:
 * `AgentThreadsProvider` (mounted by the host, above everything) MIRRORS the threads store's
 * run state into this flag, and a child effect runs before the provider's, so a write made
 * during mount is overwritten a moment later by the mirror. One source of truth, and this is
 * the harness agreeing with it.
 */
const drivingSetter: { current: ((driving: boolean) => void) | null } = { current: null };

const DrivingPrimer = () => {
  drivingSetter.current = useUiStore((state) => state.setAgentDriving);

  return null;
};

/**
 * statefulViewer is a viewer that REMEMBERS what was written to it.
 *
 * The panel's whole subject is a round trip (a card commits through the bus, the handler
 * writes the viewer, and the panel re-reads what it wrote), so a viewer whose `setPreferences`
 * discarded its argument would let every case below pass by asserting the fixture's initial
 * value back at itself. `subscribe` is what makes the write visible: the seam is an external
 * store, so a mutation nobody announced is a mutation React never re-reads.
 */
const statefulViewer = (): StudioViewer => {
  let preferences: ViewerPreferences | null = null;
  const listeners = new Set<() => void>();

  return createStaticViewer({
    getPreferences: () => preferences,
    getUserId: () => "user-1",
    setPreferences: (next) => {
      preferences = { ...preferences, ...next };
      for (const listener of listeners) {
        listener();
      }
    },
    subscribe: (listener) => {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
  });
};

/**
 * languageMark stands in for the host's own flag set: the seam's ABSENCE is a complete picker
 * with no mark, so a suite asserting the mark is drawn has to install one.
 */
const languageMark = () => <svg aria-hidden="true" data-testid="language-mark" />;

const renderPanel = (driving = false) => {
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <MantineProvider>
        <MountayaElementsProvider>
          <MountayaStudioHost
            data={{ viewer: statefulViewer() }}
            i18n={{ languageMark: languageMark, studioTranslations }}
          >
            <DrivingPrimer />
            <StudioPreferencesPanel />
            <PrefsProbe />
          </MountayaStudioHost>
        </MountayaElementsProvider>
      </MantineProvider>
    </QueryClientProvider>,
  );

  if (driving) {
    act(() => drivingSetter.current?.(true));
  }

  return view;
};

test("every input is disabled while an agent run drives the workspace", async () => {
  renderPanel(true);

  // The panel restates the lock on no input of its own: the shared shell disables the
  // whole body, so the unit cards and the language picker go inert together and any
  // control the panel holds inherits the same lock.
  await waitFor(() => {
    expect((screen.getByTestId("picker-card-length-imperial") as HTMLButtonElement).disabled).toBe(
      true,
    );
  });
  for (const testId of ["picker-card-slope-percentage", "picker-card-temperature-fahrenheit"]) {
    expect((screen.getByTestId(testId) as HTMLButtonElement).disabled).toBe(true);
  }
  expect((screen.getByRole("combobox") as HTMLInputElement).disabled).toBe(true);

  // The lock reads out beside the panel title, so the viewer learns why. Asserted by its
  // ACCESSIBLE NAME rather than a testid: the published shell gives the glyph `role="img"`
  // and the sentence as its name, which is the same thing a screen reader gets.
  expect(screen.getByRole("img", { name: /co-pilot/i })).toBeTruthy();
});

test("choosing the imperial length card dispatches studio.preferences.set", async () => {
  renderPanel();

  fireEvent.click(screen.getByTestId("picker-card-length-imperial"));

  await waitFor(() => expect(screen.getByTestId("length").textContent).toBe("imperial"));
});

test("choosing the percentage slope card dispatches studio.preferences.set", async () => {
  renderPanel();

  fireEvent.click(screen.getByTestId("picker-card-slope-percentage"));

  await waitFor(() => expect(screen.getByTestId("slope").textContent).toBe("percentage"));
});

test("choosing the fahrenheit temperature card dispatches studio.preferences.set", async () => {
  renderPanel();

  fireEvent.click(screen.getByTestId("picker-card-temperature-fahrenheit"));

  await waitFor(() => expect(screen.getByTestId("temperature").textContent).toBe("fahrenheit"));
});

test("each unit card renders its symbol and name", () => {
  renderPanel();

  // The metric card shows the compound symbol on top and the Metric name below.
  const metric = screen.getByTestId("picker-card-length-metric");
  expect(metric.textContent).toContain("km · m");
  expect(metric.textContent).toContain("Metric");
});

test("changing the language dispatches studio.preferences.set with the new language", async () => {
  renderPanel();

  // The Mantine Select input is a combobox; opening it and clicking the French
  // option commits the change through the bus to the identity store.
  fireEvent.click(screen.getByRole("combobox"));
  fireEvent.click(await screen.findByText("Français"));

  await waitFor(() => expect(screen.getByTestId("language").textContent).toBe("fr"));
});

test("the language picker renders the host's mark for the current language", () => {
  renderPanel();

  // The mark the host's seam answered rides the Select's own left section, so it shows on the
  // CLOSED field rather than only inside the dropdown, which is the whole point of the seam.
  // Scoped to the input's wrapper for exactly that reason: `getAllByTestId` across the document
  // would also count the option rows and pass with the field's own section empty.
  const field = screen.getByRole("combobox").closest(".mantine-InputWrapper-root");

  expect(field?.querySelector('[data-testid="language-mark"]')).not.toBeNull();
});

/** checkedCard tells whether the unit card under `testId` is the one its grid shows chosen. */
const checkedCard = (testId: string): boolean =>
  screen.getByTestId(testId).getAttribute("aria-checked") === "true";

test("a viewer who has stated nothing is shown the units the studio's rule falls back to", () => {
  // The defaults are one declaration, read through the rule every formatter reads them by: a
  // panel with a copy of its own would show a unit the surfaces beside it do not render in.
  vi.mocked(resolveViewerUnits).mockReturnValue({
    language: "fr",
    length: "imperial",
    pace: "per-distance",
    slope: "percentage",
    temperature: "fahrenheit",
  });
  try {
    renderPanel();

    expect(checkedCard("picker-card-length-imperial")).toBe(true);
    expect(checkedCard("picker-card-pace-per-distance")).toBe(true);
    expect(checkedCard("picker-card-slope-percentage")).toBe(true);
    expect(checkedCard("picker-card-temperature-fahrenheit")).toBe(true);
    expect((screen.getByRole("combobox") as HTMLInputElement).value).toBe("Français");
  } finally {
    vi.mocked(resolveViewerUnits).mockReset();
  }
});

test("with the rule as it stands a silent viewer reads metric, per hour, degrees, Celsius and English", () => {
  renderPanel();

  expect(checkedCard("picker-card-length-metric")).toBe(true);
  expect(checkedCard("picker-card-pace-per-time")).toBe(true);
  expect(checkedCard("picker-card-slope-degrees")).toBe(true);
  expect(checkedCard("picker-card-temperature-celsius")).toBe(true);
  expect((screen.getByRole("combobox") as HTMLInputElement).value).toBe("English");
});

test("a language the studio does not speak falls back to the rule's own", () => {
  const viewer = createStaticViewer({
    getPreferences: () => ({ language: "tlh" }),
    getUserId: () => "user-1",
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MantineProvider>
        <MountayaElementsProvider>
          <MountayaStudioHost data={{ viewer }}>
            <StudioPreferencesPanel />
          </MountayaStudioHost>
        </MountayaElementsProvider>
      </MantineProvider>
    </QueryClientProvider>,
  );

  expect((screen.getByRole("combobox") as HTMLInputElement).value).toBe("English");
});

test("each unit grid is a radio group named by its section's heading", () => {
  renderPanel();

  // A screen reader announces the group with the choice, as "Distance, Kilometers, radio".
  for (const name of ["Distance", "Travel rate"]) {
    expect(screen.getByRole("radiogroup", { name })).toBeTruthy();
  }
});
