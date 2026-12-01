// @vitest-environment happy-dom

import { act, cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test } from "vite-plus/test";

import type {
  StudioEntitlement,
  StudioViewer,
  ToolBusContext,
  ToolBusDispatch,
  UiStoreApi,
  ViewerPreferences,
  ViewerSeam,
} from "@mountaya/studio";
import { createUiStore, resolveViewerUnits } from "@mountaya/studio";

import { StudioProvider } from "../providers/studio.js";
import { useStudioApi } from "./useStudioApi.js";
import { useStudioEntitlement } from "./useStudioEntitlement.js";
import { useStudioPreferences } from "./useStudioPreferences.js";
import { useStudioSignedIn } from "./useStudioSignedIn.js";
import { useStudioUnits } from "./useStudioUnits.js";
import { useStudioUserId } from "./useStudioUserId.js";
import { useStudioViewer } from "./useStudioViewer.js";
import { useStudioViewerPreferences } from "./useStudioViewerPreferences.js";
import { useStudioViewerUnits } from "./useStudioViewerUnits.js";
import { useStudioViewerUserId } from "./useStudioViewerUserId.js";

afterEach(cleanup);

/** A viewer whose preferences a test can change, exactly as a session does. */
const mutableViewer = (initial: ViewerPreferences | null) => {
  const listeners = new Set<() => void>();
  let preferences = initial;
  let userId: string | null = null;

  const viewer: ViewerSeam = {
    getPreferences: () => preferences,
    getUserId: () => userId,
    hasEntitlement: () => false,
    // A real member rather than a stub: a host that lets a viewer change their own units binds
    // exactly this, and a fake that ignored it would let a hook pass while never seeing the
    // write path a consumer uses.
    setPreferences: (partial) => {
      preferences = { ...preferences, ...partial };
      for (const listener of listeners) listener();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
  };

  return {
    setPreferences: (next: ViewerPreferences | null) => {
      preferences = next;
      for (const listener of listeners) listener();
    },
    setUserId: (next: string | null) => {
      userId = next;
      for (const listener of listeners) listener();
    },
    viewer,
  };
};

/**
 * The failure this guards is a render LOOP, not a wrong value.
 *
 * `useSyncExternalStore` compares snapshots with `Object.is`. A getter that resolves a fresh
 * object literal on every call differs from itself on every check, so React re-renders, reads
 * again, differs again, and the component spins until the browser stops it. It is invisible to
 * `tsc` and to any assertion about the VALUE, because the value is correct every time.
 *
 * Counting renders is the only form this test has: a stable snapshot renders once per real
 * change, and an unstable one never settles.
 */
test("returns a stable snapshot, so an object-valued store does not loop", () => {
  const { viewer } = mutableViewer({ language: "fr", length: "imperial", slope: "percentage" });
  let renders = 0;

  const Units = () => {
    const units = useStudioViewerUnits(viewer);
    renders += 1;

    return <span data-testid="units">{`${units.language}/${units.length}/${units.slope}`}</span>;
  };

  // Under the testing library's root StrictMode, which doubles the render and replays the
  // subscription: a snapshot that differs from itself on either pass keeps rendering.
  render(<Units />, { reactStrictMode: true });

  expect(screen.getByTestId("units").textContent).toBe("fr/imperial/percentage");
  // React renders twice under StrictMode; anything unbounded is the loop.
  expect(renders).toBeLessThanOrEqual(2);
});

test("re-renders when the viewer's units change, which reading the seam directly does not", () => {
  const { setPreferences, viewer } = mutableViewer({ length: "metric" });

  const Units = () => {
    const units = useStudioViewerUnits(viewer);

    return <span data-testid="units">{units.length}</span>;
  };

  render(<Units />);
  expect(screen.getByTestId("units").textContent).toBe("metric");

  act(() => setPreferences({ length: "imperial" }));

  expect(screen.getByTestId("units").textContent).toBe("imperial");
});

/**
 * A sample value per preference, DIFFERENT from what resolveViewerUnits defaults to, so
 * setting one is always an observable change. Keyed by the preference name so the sweep
 * below can drive every member of the shape without naming them a second time.
 */
const otherThanDefault: Required<ViewerPreferences> = {
  language: "fr",
  length: "imperial",
  pace: "per-distance",
  slope: "percentage",
  temperature: "fahrenheit",
};

test("every preference re-renders the surfaces reading it, not just the ones named in a list", () => {
  // Both hooks cache their snapshot: they have to, because `useSyncExternalStore` compares
  // with `Object.is` and a fresh object literal per read loops forever. A cache that compares
  // a HAND-WRITTEN subset of the fields is the failure this pins: the changed preference
  // compares equal, React skips the render, and the control that set it appears to do
  // nothing until an unrelated preference changes and the held value surfaces one step
  // late, as `pace` or `temperature` would.
  //
  // Driven off the RESOLVED shape's own keys rather than a list, so a preference added to
  // `resolveViewerUnits` and forgotten in a cache reddens this instead of going quiet.
  const keys = Object.keys(resolveViewerUnits(null)) as (keyof ViewerPreferences)[];
  expect(keys.length).toBeGreaterThan(0);

  for (const key of keys) {
    const sample = otherThanDefault[key];
    expect(sample, `no sample value for the new preference "${key}"`).toBeDefined();

    const { setPreferences, viewer } = mutableViewer({});

    const Probe = () => {
      const units = useStudioViewerUnits(viewer);
      const preferences = useStudioViewerPreferences(viewer);

      return (
        <>
          <span data-testid="units">{String(units[key])}</span>
          <span data-testid="preferences">{String(preferences?.[key])}</span>
        </>
      );
    };

    render(<Probe />);
    act(() => setPreferences({ [key]: sample }));

    expect(
      screen.getByTestId("units").textContent,
      `useStudioViewerUnits did not see "${key}" change: add it to the snapshot comparison`,
    ).toBe(String(sample));
    expect(
      screen.getByTestId("preferences").textContent,
      `useStudioViewerPreferences did not see "${key}" change: add it to the snapshot comparison`,
    ).toBe(String(sample));

    cleanup();
  }
});

test("keeps the snapshot's IDENTITY across an unrelated notification", () => {
  // The property the call sites depend on: a memoized row formatting three metrics per
  // candidate must not be invalidated because something else on the viewer changed.
  const { setUserId, viewer } = mutableViewer({ length: "metric" });
  const seen: unknown[] = [];

  const Units = () => {
    const units = useStudioViewerUnits(viewer);
    seen.push(units);

    return <span>{units.length}</span>;
  };

  render(<Units />);
  act(() => setUserId("user-1"));

  expect(new Set(seen).size).toBe(1);
});

test("an empty language reads as unset rather than reaching Intl", () => {
  // The identity store defaults an unset preference to "", and "" is a RangeError in Intl
  // rather than a default, so the falsy test is the one spelling that matters.
  const { viewer } = mutableViewer({ language: "" });

  const Units = () => <span data-testid="lang">{useStudioViewerUnits(viewer).language}</span>;

  render(<Units />);

  expect(screen.getByTestId("lang").textContent).toBe("en");
});

test("preferences and user id re-render on their own changes", () => {
  const { setPreferences, setUserId, viewer } = mutableViewer(null);

  const Both = () => (
    <span data-testid="both">
      {`${useStudioViewerPreferences(viewer)?.length ?? "none"}/${useStudioViewerUserId(viewer) ?? "anon"}`}
    </span>
  );

  render(<Both />);
  expect(screen.getByTestId("both").textContent).toBe("none/anon");

  act(() => setUserId("user-1"));
  expect(screen.getByTestId("both").textContent).toBe("none/user-1");

  act(() => setPreferences({ length: "imperial" }));
  expect(screen.getByTestId("both").textContent).toBe("imperial/user-1");
});

/**
 * The zero-argument form must not crash a surface rendered outside a studio.
 *
 * A row mounted without a provider is what every consumer who renders a row in their own list
 * mounts. A throw would make the SDK brittle exactly where its one-component promise says it
 * should not be, and "in what units" has a safe default where "may this viewer do X" does not.
 */
test("useStudioUnits answers the defaults outside a provider rather than throwing", () => {
  const Units = () => {
    const units = useStudioUnits();

    return <span data-testid="units">{`${units.language}/${units.length}/${units.slope}`}</span>;
  };

  render(<Units />);

  expect(screen.getByTestId("units").textContent).toBe("en/metric/degrees");
});

/** The write path a host binds when a viewer changes their own units. */
test("a viewer setting their own units re-renders through the same subscription", () => {
  const { viewer } = mutableViewer({ length: "metric" });

  const Units = () => <span data-testid="units">{useStudioViewerUnits(viewer).length}</span>;

  render(<Units />);
  expect(screen.getByTestId("units").textContent).toBe("metric");

  act(() => viewer.setPreferences({ length: "imperial" }));

  expect(screen.getByTestId("units").textContent).toBe("imperial");
});

/**
 * A studio whose viewer a test can change, mounted the way a host mounts one.
 *
 * The zero-argument hooks read the viewer off the CONTEXT rather than off an argument, so the
 * only honest harness is a real provider: a stub returning the context would test the stub.
 * The bus and store are the minimum a provider needs; nothing below dispatches.
 */
interface ViewerContext extends ToolBusContext {
  readonly viewer: StudioViewer;
}

const studio = (viewer: StudioViewer) => {
  const store = createUiStore() as unknown as UiStoreApi;
  const bus = {
    dispatch: () => {},
    dispatchUnsafe: () => {},
  } as unknown as ToolBusDispatch<ViewerContext>;
  const context = { viewer } as unknown as ViewerContext;

  return ({ children }: { children: ReactNode }) => (
    <StudioProvider data={{ bus: bus, context: context, store: store }}>{children}</StudioProvider>
  );
};

/** A viewer holding a closed entitlement vocabulary, as a real host's does. */
const studioViewer = (overrides: Partial<StudioViewer> = {}) => {
  const listeners = new Set<() => void>();
  let held: StudioEntitlement | null = null;
  let userId: string | null = null;

  const viewer: StudioViewer = {
    getPreferences: () => null,
    getItineraryLimit: () => null,
    getUserId: () => userId,
    hasEntitlement: (entitlement) => entitlement === held,
    setPreferences: () => {},
    subscribe: (listener: () => void) => {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
    ...overrides,
  };

  const notify = () => {
    for (const listener of listeners) listener();
  };

  return {
    grant: (entitlement: StudioEntitlement | null) => {
      held = entitlement;
      notify();
    },
    signIn: (next: string | null) => {
      userId = next;
      notify();
    },
    viewer,
  };
};

test("the zero-argument reads answer the mounted studio's viewer", () => {
  // The getter composes a FRESH literal per call, deliberately: that is how a host binds a
  // sparse profile, and an un-cached object snapshot loops rather than returning a wrong value.
  // Written back to a stored constant this test would still assert the right strings and would
  // stop covering the failure it was written for.
  const { signIn, viewer } = studioViewer({
    getPreferences: () => ({ language: "fr", length: "imperial" }),
  });

  const Reads = () => (
    <span data-testid="reads">{`${useStudioUserId()}/${useStudioSignedIn()}/${useStudioPreferences()?.length}`}</span>
  );

  render(<Reads />, { wrapper: studio(viewer) });
  expect(screen.getByTestId("reads").textContent).toBe("null/false/imperial");

  // A session resolving after the mount is the case these hooks exist for: a surface that read
  // the getter during render would still say nobody is here.
  act(() => signIn("user-1"));

  expect(screen.getByTestId("reads").textContent).toBe("user-1/true/imperial");
});

test("useStudioViewer hands back the seam itself, for a question the named hooks do not ask", () => {
  const { viewer } = studioViewer({ getItineraryLimit: () => 12 });

  const Limit = () => (
    <span data-testid="limit">{String(useStudioViewer().getItineraryLimit(null))}</span>
  );

  render(<Limit />, { wrapper: studio(viewer) });

  expect(screen.getByTestId("limit").textContent).toBe("12");
});

test("useStudioViewer answers the inert viewer outside a provider", () => {
  const Reads = () => (
    <span data-testid="reads">{`${useStudioUserId()}/${useStudioSignedIn()}/${useStudioPreferences()}`}</span>
  );

  render(<Reads />);

  expect(screen.getByTestId("reads").textContent).toBe("null/false/null");
});

test("an entitlement arriving mid-session re-renders the surface gated on it", () => {
  const { grant, viewer } = studioViewer();

  const Gate = () => <span data-testid="gate">{String(useStudioEntitlement("copilot"))}</span>;

  render(<Gate />, { wrapper: studio(viewer) });
  expect(screen.getByTestId("gate").textContent).toBe("false");

  // Accepting an invitation, a change to an agreement and resolving a membership all happen
  // without the studio remounting.
  act(() => grant("copilot"));

  expect(screen.getByTestId("gate").textContent).toBe("true");
});

test("useStudioEntitlement refuses to guess outside a provider", () => {
  // The opposite answer from its unit sibling, deliberately: defaulting `false` would gate a
  // surface on a guess and defaulting `true` would open one, so neither is safe.
  const Gate = () => <span>{String(useStudioEntitlement("copilot"))}</span>;

  expect(() => render(<Gate />)).toThrow(
    "useStudioEntitlement was called outside a studio. Mount <MountayaStudioHost> above it, or " +
      "<StudioProvider> carrying `data.context`.",
  );
});

test("useStudioApi hands back the data seam, and nothing outside a provider", () => {
  const { viewer } = studioViewer();

  const Api = () => <span data-testid="api">{String(useStudioApi() === undefined)}</span>;

  // The context this harness builds carries a viewer and no api, which is the same absence a
  // consumer's own list has. A surface reading it must decide what that means rather than
  // crash their page.
  render(<Api />, { wrapper: studio(viewer) });
  expect(screen.getByTestId("api").textContent).toBe("true");

  render(<Api />);
  expect(screen.getAllByTestId("api")[1]?.textContent).toBe("true");
});
