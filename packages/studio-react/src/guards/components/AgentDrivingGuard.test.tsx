// @vitest-environment happy-dom

import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import type { AgentThreadsState, ThreadState } from "@mountaya/studio/agent";
import type { StudioNavigationBlocker } from "@mountaya/studio/seams";

import { StudioNavigationBlockerProvider } from "../../headless/providers/navigationBlocker.js";

// The vitest config leaves `globals` off, so cleanup is registered explicitly.
afterEach(cleanup);

// A hoisted holder backs the threads-store mock so each test flips the run state the guard
// reads.
const driving = vi.hoisted(() => ({ value: false }));

/**
 * The fake stands in for the HOST's router binding, which is the layer the guard reads.
 *
 * The tab-close half is deliberately not faked: `useStudioNavigationBlock` wires that listener
 * itself, so the beforeunload cases below dispatch a real event against the real listener.
 */
const blocker = { state: { blocked: false, proceed: vi.fn(), reset: vi.fn() } };

/** The predicate the guard handed the host's router, which a case asks as the router would. */
const asked: { shouldBlock: Parameters<StudioNavigationBlocker>[0] | null } = { shouldBlock: null };

const fakeBlocker: StudioNavigationBlocker = (shouldBlock) => {
  asked.shouldBlock = shouldBlock;

  return blocker.state;
};

const notify = vi.hoisted(() => ({ show: vi.fn() }));

/**
 * The rule a case plants in place of the studio's `isStudioOwnNavigation`, or `null` for the
 * studio's own. Asked through the module the guard imports, so a copy of the rule kept in this
 * package would not hear it.
 */
const ownNavigation = vi.hoisted(() => ({
  planted: null as
    | ((attempt: { next: { search: Readonly<Record<string, unknown>> } }) => boolean)
    | null,
}));

vi.mock("@mountaya/studio/seams", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mountaya/studio/seams")>();
  const isStudioOwnNavigation: typeof actual.isStudioOwnNavigation = (attempt) =>
    ownNavigation.planted === null
      ? actual.isStudioOwnNavigation(attempt)
      : ownNavigation.planted(attempt);

  return { ...actual, isStudioOwnNavigation };
});

// Read notify.show through a wrapper so a per-test reassignment in beforeEach is
// honoured: binding notify.show directly would freeze the hoist-time reference. The guard
// reports through the studio's own notify seam, so the stub answers that rather than
// Mantine's module: on the module it would intercept nothing and the seam's silent default
// would swallow the warning this suite exists to assert.
// The guard reads run state through useAgentThreadsStore(selectAgentDriving).
// The mock applies the real selector to a minimal state built from the hoisted
// flag, so the test exercises the real selectAgentDriving rather than a stub.
vi.mock("../../agent/providers/AgentThreadsProvider.js", () => ({
  useAgentThreadsStore: <T,>(selector: (state: AgentThreadsState) => T): T => {
    const thread: ThreadState = {
      pendingConfirmation: null,
      runId: null,
      state: driving.value ? "running" : "awaiting_input",
      transcript: [],
    };

    return selector({
      activeId: "a",
      activeTabId: "a",
      order: ["a"],
      threads: { a: thread },
    });
  },
}));

vi.mock("../../headless/providers/notify.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/providers/notify.js")>()),
  useStudioNotify: () => ({
    error: (message: string) => notify.show({ color: "red", message }),
    success: (message: string) => notify.show({ color: "green", message }),
    warning: (message: string) => notify.show({ color: "orange", message }),
  }),
}));

beforeEach(() => {
  asked.shouldBlock = null;
  driving.value = false;
  ownNavigation.planted = null;
  notify.show = vi.fn();
  blocker.state = { blocked: false, proceed: vi.fn(), reset: vi.fn() };
});

afterEach(() => {
  vi.restoreAllMocks();
});

const { AgentDrivingGuard } = await import("./AgentDrivingGuard.js");

/** mount renders the guard inside the i18n provider it needs. */
const mount = () =>
  render(
    <MountayaElementsProvider>
      <StudioNavigationBlockerProvider blocker={fakeBlocker}>
        <AgentDrivingGuard />
      </StudioNavigationBlockerProvider>
    </MountayaElementsProvider>,
  );

test("no run active means nothing is refused", () => {
  driving.value = false;
  mount();

  expect(notify.show).not.toHaveBeenCalled();
});

test("a blocked navigation while driving is refused with a toast and a reset", () => {
  driving.value = true;
  blocker.state = { blocked: true, proceed: vi.fn(), reset: vi.fn() };

  mount();

  expect(notify.show).toHaveBeenCalledTimes(1);
  expect(blocker.state.reset).toHaveBeenCalledTimes(1);
  expect(blocker.state.proceed).not.toHaveBeenCalled();
});

test("an idle blocker while driving neither toasts nor resets", () => {
  driving.value = true;
  blocker.state = { blocked: false, proceed: vi.fn(), reset: vi.fn() };

  mount();

  expect(notify.show).not.toHaveBeenCalled();
  expect(blocker.state.reset).not.toHaveBeenCalled();
});

/** at is a location on the open itinerary's route with `search` as its search record. */
const at = (search: Readonly<Record<string, unknown>>) => ({ pathname: "/studio/itin-1", search });

test("while driving, the studio's own writes to the URL on the same route are no departure", () => {
  driving.value = true;
  mount();
  const shouldBlock = asked.shouldBlock;
  expect(shouldBlock).not.toBeNull();

  // A conversation reads `running` from its submit, and its run id is mirrored into `threads`
  // once the run exists: a write the studio makes for itself while the guard holds.
  expect(shouldBlock?.({ current: at({ threads: "a" }), next: at({ threads: "a:run-1" }) })).toBe(
    false,
  );
  expect(
    shouldBlock?.({ current: at({ activeThread: "a" }), next: at({ activeThread: "b" }) }),
  ).toBe(false);
  // The map's live-written state is mirrored the same way.
  expect(shouldBlock?.({ current: at({}), next: at({ overlay: "steepness" }) })).toBe(false);
});

test("while driving, a navigation that changes a content key or the route is refused", () => {
  driving.value = true;
  mount();
  const shouldBlock = asked.shouldBlock;

  expect(
    shouldBlock?.({
      current: at({ threads: "a" }),
      next: at({ itinerary_id: "itin-2", threads: "a:run-1" }),
    }),
  ).toBe(true);
  expect(shouldBlock?.({ current: at({}), next: { pathname: "/studio", search: {} } })).toBe(true);
});

test("what leaving is, is the studio's rule: a navigation it calls the studio's own is let through", () => {
  // A rule planted in the studio moves the guard with it, which a copy of the rule kept beside
  // the guard would not: the planted one reads a marker and nothing else, so it lets a changed
  // route through and holds a same-route write of the map's state.
  ownNavigation.planted = (attempt) => attempt.next.search.marker === "own";
  driving.value = true;
  mount();
  const shouldBlock = asked.shouldBlock;

  expect(
    shouldBlock?.({ current: at({}), next: { pathname: "/elsewhere", search: { marker: "own" } } }),
  ).toBe(false);
  expect(shouldBlock?.({ current: at({}), next: at({ overlay: "steepness" }) })).toBe(true);
});

test("with no run driving, no navigation is refused", () => {
  driving.value = false;
  mount();

  expect(asked.shouldBlock?.({ current: at({}), next: { pathname: "/studio", search: {} } })).toBe(
    false,
  );
});

test("beforeunload is prevented while a run drives the workspace", () => {
  driving.value = true;
  mount();

  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);

  expect(event.defaultPrevented).toBe(true);
});

test("beforeunload is a no-op when no run is driving", () => {
  driving.value = false;
  mount();

  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);

  expect(event.defaultPrevented).toBe(false);
});

test("the tab-close gate is re-read per event, so it clears the moment the run ends", () => {
  driving.value = true;
  const { rerender } = mount();

  const armed = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(armed);
  expect(armed.defaultPrevented).toBe(true);

  // The run ends and the guard re-renders with a fresh predicate. A listener holding the
  // closure it was attached with would go on refusing a close nothing is waiting on.
  driving.value = false;
  rerender(
    <MountayaElementsProvider>
      <StudioNavigationBlockerProvider blocker={fakeBlocker}>
        <AgentDrivingGuard />
      </StudioNavigationBlockerProvider>
    </MountayaElementsProvider>,
  );

  const cleared = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(cleared);
  expect(cleared.defaultPrevented).toBe(false);
});
