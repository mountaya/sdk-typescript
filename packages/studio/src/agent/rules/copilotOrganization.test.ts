import { describe, expect, test } from "vite-plus/test";

import { createUiStore, type UiState } from "../../chrome/stores/uiStore.js";
import { copilotOrganizationId } from "./copilotOrganization.js";

const itinerary = (organizationId: string | null): UiState["activeItinerary"] =>
  ({ organization_id: organizationId }) as UiState["activeItinerary"];

const zone = (organizationId: string | null): UiState["activeZone"] =>
  ({ organization_id: organizationId }) as UiState["activeZone"];

/**
 * stateWith builds a real ui state around the given resources, arming a zone session through the
 * store's own action when one is asked for, so the rule reads the shape the studio produces.
 */
const stateWith = (
  seed: Partial<UiState>,
  zoneSession?: { intent: "create" | "edit"; organizationId: string | null },
): UiState => {
  const store = createUiStore(seed);
  if (zoneSession) {
    store.getState().beginZoneEdit({
      intent: zoneSession.intent,
      level: "warning",
      mode: "polygon",
      organizationId: zoneSession.organizationId,
      zoneId: "zone-1",
    });
  }

  return store.getState();
};

describe("copilotOrganizationId", () => {
  test("nothing open is undefined, which asks for a resource to be opened", () => {
    expect(copilotOrganizationId(stateWith({}))).toBeUndefined();
  });

  test("an organization's itinerary or zone scopes the run to that organization", () => {
    expect(copilotOrganizationId(stateWith({ activeItinerary: itinerary("org-a") }))).toBe("org-a");
    expect(copilotOrganizationId(stateWith({ activeZone: zone("org-b") }))).toBe("org-b");
  });

  test("a personal itinerary or zone is null, told apart from nothing open", () => {
    expect(copilotOrganizationId(stateWith({ activeItinerary: itinerary(null) }))).toBeNull();
    expect(copilotOrganizationId(stateWith({ activeZone: zone(null) }))).toBeNull();
  });

  test("an open itinerary decides, and a personal one is never filled in from a zone", () => {
    expect(
      copilotOrganizationId(
        stateWith({ activeItinerary: itinerary("org-a"), activeZone: zone("org-b") }),
      ),
    ).toBe("org-a");
    expect(
      copilotOrganizationId(
        stateWith({ activeItinerary: itinerary(null), activeZone: zone("org-b") }),
      ),
    ).toBeNull();
  });

  test("an armed zone create reads the organization off its session", () => {
    expect(
      copilotOrganizationId(stateWith({}, { intent: "create", organizationId: "org-c" })),
    ).toBe("org-c");
    expect(
      copilotOrganizationId(stateWith({}, { intent: "create", organizationId: null })),
    ).toBeNull();
  });

  test("an edit session carries no organization of its own, so the saved zone answers", () => {
    // An edit's organization is fixed on the record it edits, and the session holds none.
    expect(
      copilotOrganizationId(stateWith({}, { intent: "edit", organizationId: null })),
    ).toBeUndefined();
    expect(
      copilotOrganizationId(
        stateWith({ activeZone: zone("org-d") }, { intent: "edit", organizationId: null }),
      ),
    ).toBe("org-d");
  });
});
