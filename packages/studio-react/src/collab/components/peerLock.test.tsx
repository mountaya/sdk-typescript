// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, render, renderHook, screen } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { PeerNameResolver } from "@mountaya/elements/collab";
import { type CollabResource, createUiStore, type UiStoreApi } from "@mountaya/studio";

import { usePeerLockHolderId } from "../../headless/hooks/useCollabResources.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { LockedActionsButton, PeerLockTooltip } from "./peerLock.js";

/**
 * The peer-name seam, as a host supplies one: a directory of names the studio did not fetch.
 *
 * A factory over the organization rather than a resolver, because that is the published shape:
 * a host resolves a roster per organization and the studio calls this in a surface's body like
 * a hook. The cases vary `members`; the whole point of the seam is that a studio with no
 * directory still draws a lock, with a name-less sentence.
 */
const members = { value: new Map<string, string>() };
const resolvePeerName = (): PeerNameResolver => (userId) => members.value.get(userId) ?? null;

// happy-dom runs no floating-ui; render each tooltip's label inline so the lock copy is
// queryable without a hover.
vi.mock("@mantine/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mantine/core")>();

  return {
    ...actual,
    Tooltip: ({ children, label }: { children: ReactNode; label: ReactNode }) => (
      <>
        {children}
        <span>{label}</span>
      </>
    ),
  };
});

// The itinerary rows read locks under the itinerary resource, the zone panel under its
// zone resource; usePeerLockHolderId takes the resource, so each read is scoped to one.
const itineraryResource: CollabResource = { id: "it-1", kind: "itineraries" };
const zoneResource: CollabResource = { id: "zone-1", kind: "zones" };
let activeStore: UiStoreApi;

/** Providers wraps a subject in the studio store and the Mantine a locked row needs. */
const Providers = ({ children }: { children: ReactNode }): ReactElement => (
  <MantineProvider>
    <StudioProvider behavior={{ resolvePeerName: resolvePeerName }} data={{ store: activeStore }}>
      {children}
    </StudioProvider>
  </MantineProvider>
);

afterEach(cleanup);

beforeEach(() => {
  activeStore = createUiStore();
  members.value = new Map([["u2", "Ben Carter"]]);
});

test("usePeerLockHolderId returns the peer holding the entity, null when free or the id is null", () => {
  activeStore.getState().collabSetLock(itineraryResource, "segment", "seg-1", "u2");

  const held = renderHook(() => usePeerLockHolderId(itineraryResource, "segment", "seg-1"), {
    wrapper: Providers,
  });
  expect(held.result.current).toBe("u2");

  const free = renderHook(() => usePeerLockHolderId(itineraryResource, "segment", "seg-free"), {
    wrapper: Providers,
  });
  expect(free.result.current).toBeNull();

  // A null id (a draft / create row with no server identity) is never locked.
  const draft = renderHook(() => usePeerLockHolderId(itineraryResource, "segment", null), {
    wrapper: Providers,
  });
  expect(draft.result.current).toBeNull();
});

test("PeerLockTooltip names the holder from the member list", () => {
  render(
    <PeerLockTooltip lockHolderId="u2">
      <button type="button">body</button>
    </PeerLockTooltip>,
    { wrapper: Providers },
  );

  expect(screen.getByText("Ben Carter is editing this. Try again when they're done.")).toBeTruthy();
});

test("PeerLockTooltip falls back to the name-less copy when the holder is unresolved", () => {
  members.value = new Map();

  render(
    <PeerLockTooltip lockHolderId="ghost">
      <button type="button">body</button>
    </PeerLockTooltip>,
    { wrapper: Providers },
  );

  expect(
    screen.getByText("A collaborator is editing this. Try again when they're done."),
  ).toBeTruthy();
});

test("LockedActionsButton renders a disabled, named kebab tagged with the holder", () => {
  render(<LockedActionsButton ariaLabel="Segment actions" lockHolderId="u2" />, {
    wrapper: Providers,
  });

  const trigger = screen.getByRole("button", { name: /Segment actions/ });
  expect(trigger.hasAttribute("disabled")).toBe(true);
  expect(screen.getByText("Ben Carter is editing this. Try again when they're done.")).toBeTruthy();
  // The kebab's own accessible name combines the action with the holder, so assistive tech
  // announces WHO holds the lock, not merely that the control is disabled.
  expect(
    screen.getByRole("button", {
      name: "Segment actions (Ben Carter is editing this. Try again when they're done.)",
    }),
  ).toBe(trigger);
});

test("a zone lock resolves its holder so the zone panel badge names them", () => {
  activeStore.getState().collabSetLock(zoneResource, "zone", "zone-1", "u2");

  // The zone panel reads the holder off its zone resource's slice, keyed on the zone
  // entity: the whole-zone lock, the zone having no sub-rows to lock.
  const holder = renderHook(() => usePeerLockHolderId(zoneResource, "zone", "zone-1"), {
    wrapper: Providers,
  });
  expect(holder.result.current).toBe("u2");

  // The LockedActionsButton the zone panel header swaps in for its actions menu names the
  // holder, exactly as a peer-locked itinerary row's does.
  render(<LockedActionsButton ariaLabel="Zone actions" lockHolderId="u2" />, {
    wrapper: Providers,
  });

  const trigger = screen.getByRole("button", { name: /Zone actions/ });
  expect(trigger.hasAttribute("disabled")).toBe(true);
  expect(
    screen.getByRole("button", {
      name: "Zone actions (Ben Carter is editing this. Try again when they're done.)",
    }),
  ).toBe(trigger);
});
