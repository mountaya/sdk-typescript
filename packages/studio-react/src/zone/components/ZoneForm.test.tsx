// @vitest-environment happy-dom

import { MantineProvider, Menu } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Profiler, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import type { ItineraryWithDetails } from "@mountaya/elements/data";
import {
  createStaticViewer,
  createUiStore,
  type StudioToolContext,
  type ToolCapability,
  type ToolResult,
  type UiStoreApi,
  type Zone,
  type ZoneEditBegin,
} from "@mountaya/studio";
import { ZoneFormEngine } from "@mountaya/studio/engines";
import { type StudioIds, sequentialStudioIds } from "@mountaya/studio/seams";

import { recordCommits } from "../../../test/commitFrames.js";
import { asWritten, elementTranslations } from "../../../test/studioLanguages.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { type ConfirmGate, useConfirmGate } from "../../modals/hooks/useConfirmGate.js";
import { WithMountayaClient } from "../../testing/mountayaClient.js";
import { ZoneForm } from "./ZoneForm.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

// The autosize Textarea reads document.fonts.addEventListener at mount; happy-dom
// omits the FontFaceSet API. Installed at module scope (not in afterEach) because
// the unmount cleanup also reads it: a delete-in-afterEach runs before
// testing-library's cleanup and re-throws.
Object.defineProperty(document, "fonts", { configurable: true, value: new EventTarget() });

// Mantine's SegmentedControl FloatingIndicator reads matchMedia + ResizeObserver
// at mount; happy-dom provides neither, so stub both so the controls + inputs
// render without throwing.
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
  vi.stubGlobal(
    "ResizeObserver",
    class {
      disconnect() {}
      observe() {}
      unobserve() {}
    },
  );
});

afterEach(() => {
  itineraryCollections.current = [];
  vi.useRealTimers();
});

// The form reaches the bus through the studio's own dispatcher, and the writable orgs
// through the shared hook; the collections picker (which loads membership) is stubbed below.
// The dispatcher is a recording spy over the SAME store the provider renders, so a verb the
// form fires (e.g. editBegin) mutates the store the form re-reads, and the create-flow
// reveal runs end to end.
const dispatch = vi.hoisted(() =>
  vi.fn<(tool: string, input: unknown) => Promise<ToolResult>>(async () => ({
    ok: true,
    summary: "",
  })),
);
const holder = vi.hoisted(() => ({ ctx: undefined as StudioToolContext | undefined }));

// Who is reading. The creator gate compares the viewer's id against the zone's `created_by`,
// so a case about a non-creator flips this rather than mounting a different session.

const viewerState: { userId: string | null } = { userId: "user-1" };

const orgState = vi.hoisted(() => ({
  defaultOrganizationId: "org-root" as string | null,
  // The host's write refusal, where a case states one: none refuses nothing.
  writeRefusal: null as
    | null
    | ((
        resource: string,
        organizationId: string | null | undefined,
      ) => "agreement" | "personal" | null),
  writableOrgIds: new Set<string>(["org-root"]),
}));

// ONE override on this specifier. Two `vi.mock` calls on the same module keep only the LAST,
// so a suite that grows a second silently loses whatever the first was standing in for.
//
// PARTIAL: the surfaces here read the whole headless entry (copy, units, the dispatcher),
// and a full replacement would leave every one of them undefined.
vi.mock("../../headless/hooks/useStudioDispatch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useStudioDispatch.js")>()),
  // The studio's own dispatch, which is what every surface here reaches for: the published
  // hook over the provider's bus, so the spy records `(name, input)` (the verb and its
  // payload) rather than a context nothing asserts on.
  useStudioDispatch: () => ({ dispatch, pending: false }),
}));

vi.mock("../../headless/providers/organizations.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/providers/organizations.js")>()),
  // A PARTIAL override: the surfaces here read the whole headless entry (copy, units, the
  // dispatcher), and a full replacement would leave every one of them undefined. Only the
  // roster is stood in, and it is the WHOLE roster rather than its writable half, because
  // that is the shape the seam answers.
  useStudioOrganizations: () => ({
    isPersonalScope: (id: string | null | undefined) => id == null,
    readable: { isPending: false, options: [] },
    writable: {
      defaultOrganizationId: orgState.defaultOrganizationId,
      options: orgState.defaultOrganizationId
        ? [{ id: orgState.defaultOrganizationId, label: "Acme HQ", role: "owner" as const }]
        : [],
      writableOrgIds: orgState.writableOrgIds,
    },
    writeRefusal: orgState.writeRefusal ?? undefined,
  }),
  // The writable roster for one resource, as the real hook derives it from the roster above.
  useStudioWritableOrganizations: (resource: string) => {
    const takes = (organizationId: string | null) =>
      (orgState.writeRefusal?.(resource, organizationId) ?? null) === null;
    const options = orgState.defaultOrganizationId
      ? [{ id: orgState.defaultOrganizationId, label: "Acme HQ", role: "owner" as const }].filter(
          (option) => takes(option.id),
        )
      : [];

    return {
      available: options.length > 0 || takes(null),
      defaultOrganizationId: options[0]?.id ?? null,
      options,
    };
  },
}));

vi.mock("../../headless/providers/studio.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/providers/studio.js")>()),
  // The catalog is a context read rather than a query, so the override belongs to the package
  // that owns the context: on the data package it would name nothing.
  useStudioActivities: () => activityCatalog,
}));

// The three stand-ins this suite needs, each on the module the FORM imports rather than on the
// package barrel: every surface inside this package reaches its siblings by a RELATIVE path, so
// a stub hung on the barrel intercepts nothing, the real picker mounts, reaches for a query
// client this suite has none of, and the failure reads as the form being broken.
//
// The collections picker: this suite is about its mount position, its read-only gating and the
// create-mode onChange wiring, not its internals, which carry their own tests and pull in a
// TanStack Query. The stub records its entity, mode and disabled state and exposes a button
// that fires its onChange, so the controlled create-mode wiring can be asserted.
//
// The date field: a native datetime-local input, since this suite tests the form's window
// logic (the start/end wiring, the end-before-start guard, the Save-driven persistence), not
// the picker's calendar/time popover, which carries its own round-trip test. The stub keeps
// DateTimeInput's Date↔null contract (a `change` fires onChange with the parsed Date, an empty
// value fires null), so the form's handlers run exactly as they would behind the real
// DateTimePicker.
//
// The organization picker: a roster read, stood in below.
vi.mock("../../collections/components/CollectionMultiSelect.js", () => ({
  CollectionMultiSelect: ({
    disabled,
    mode,
    onChange,
  }: {
    disabled?: boolean;
    mode?: string;
    onChange?: (ids: string[]) => void;
  }) => (
    <button
      data-collections-disabled={disabled ? "true" : "false"}
      data-collections-mode={mode ?? "live"}
      onClick={() => onChange?.(["col-x"])}
      type="button"
    >
      collections
    </button>
  ),
}));

vi.mock("../../primitives/components/DateTimeInput.js", () => ({
  DateTimeInput: ({
    disabled,
    error,
    label,
    onChange,
    value,
  }: {
    disabled?: boolean;
    error?: string;
    label: string;
    onChange: (value: Date | null) => void;
    value: Date | null;
  }) => (
    <label>
      {label}
      <input
        disabled={disabled}
        onChange={(event) =>
          onChange(event.currentTarget.value === "" ? null : new Date(event.currentTarget.value))
        }
        type="datetime-local"
        value={value ? value.toISOString().slice(0, 16) : ""}
      />
      {error ? <span>{error}</span> : null}
    </label>
  ),
}));

// The organization picker reads the host's roster seam, and both the Step 1 shell and the armed
// create view render it. The stand-in is a marker echoing its bound value, so a test asserts it
// shows, and carries the seeded org, without mounting a roster this suite is not about.
vi.mock("../../primitives/components/OrganizationSelect.js", () => ({
  OrganizationSelect: ({ disabled, value }: { disabled?: boolean; value?: string | null }) => (
    <div
      data-disabled={disabled ? "true" : "false"}
      data-org-select="true"
      data-org-value={value ?? ""}
    />
  ),
}));

// The open itinerary's collection membership, which the transport stand-in below answers with.
const itineraryCollections: {
  current: Array<{ has_itinerary: boolean; id: string; name: string }>;
} = { current: [] };

// The activity catalog the studio stand-in above answers with, hoisted because its mock reads it:
// the form seeds the reachability activity from it and labels the derived description with it.
// One routable activity is enough: the draw flow never reads it, and the reachability flow only
// needs a slug and a default pace.
const activityCatalog = vi.hoisted(() => [
  {
    children: [
      {
        capabilities: { analysis: true, default_speed: 4.5, directions: true, linestring: true },
        id: "activity-hiking",
        locales: { en: { name: "Hiking" } },
        slug: "hiking-and-trail",
      },
    ],
    locales: { en: { name: "On foot" } },
    slug: "foot",
  },
]);

const polygon = {
  coordinates: [
    [
      [6, 45],
      [6.1, 45],
      [6.1, 45.1],
      [6, 45],
    ],
  ],
  type: "Polygon" as const,
};

// A second, distinct polygon (a reshape away from `polygon`) used to make an
// edit session dirty so the Save button enables (Save gates on unsaved changes).
const reshapedPolygon = {
  coordinates: [
    [
      [7, 45],
      [7.1, 45],
      [7.1, 45.1],
      [7, 45],
    ],
  ],
  type: "Polygon" as const,
};

const savedZone = (overrides: Partial<Zone> = {}): Zone => ({
  created_at: new Date("2026-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: "Saved closure",
  end_at: null,
  etag: '"d1"',
  geojson: { geometry: polygon, properties: {}, type: "Feature" } as Zone["geojson"],
  has_unpublished_changes: false,
  id: "zone-1",
  is_private: true,
  level: "warning",
  mode: "polygon",
  name: "Col closure",
  organization_id: "org-root",
  published_at: null,
  revision: 2,
  source: null,
  start_at: null,
  status: "draft",
  updated_at: new Date("2026-01-01T00:00:00Z"),
  ...overrides,
});

let store: UiStoreApi;

/**
 * withClient stands `tree` up over the published transport stand-in, which answers the listing
 * of the collections holding the open itinerary from the rows of {@link itineraryCollections}
 * that hold it, and refuses everything else: the form reads the transport, and the suite's reads
 * stay on the contract.
 */
const withClient = (tree: ReactNode) => (
  <WithMountayaClient
    answers={{
      "GET /v1/collections": {
        data: itineraryCollections.current
          .filter((row) => row.has_itinerary)
          .map(({ id, name }) => ({ id, name })),
        extensions: { metadata: { pagination: { limit: 50, next_cursor: null } } },
      },
    }}
  >
    {tree}
  </WithMountayaClient>
);

const setup = (
  options: {
    activeItinerary?: ItineraryWithDetails | null;
    activeZone?: Zone | null;
    /** What a host mounts beside the form, under the same providers. */
    beside?: ReactNode;
    inheritItinerary?: boolean;
    origin?: [number, number];
    reachability?: boolean;
  } = {},
) => {
  store = createUiStore();
  if (options.activeItinerary) {
    store.getState().setActiveItinerary(options.activeItinerary);
  }
  if (options.activeZone) {
    store.getState().setActiveZone(options.activeZone);
  }
  if (options.reachability === true) {
    // The seed the map context menu's "Reachability from here" writes before the
    // panel mounts.
    store.getState().resetZoneCreate({
      inheritItinerary: options.inheritItinerary ?? false,
      method: "reachability",
      origin: options.origin ?? [6, 45],
    });
  }

  holder.ctx = {
    capabilities: new Set(["authenticated", "editor"]),
    ui: store,
  } as unknown as StudioToolContext;

  // The creator gate reads the VIEWER's id (`useStudioUserId` over the studio context), so the
  // provider carries a viewer answering whoever the case is about.
  return render(
    withClient(
      <MountayaElementsProvider language="en" translations={elementTranslations}>
        <MantineProvider>
          <StudioProvider
            data={{
              context: {
                capabilities: new Set<ToolCapability>(["authenticated", "editor"]),
                viewer: createStaticViewer({ getUserId: () => viewerState.userId }),
              },
              store: store,
            }}
          >
            <ZoneForm />
            {options.beside}
          </StudioProvider>
        </MantineProvider>
      </MountayaElementsProvider>,
    ),
  );
};

/**
 * arm opens the store's zone edit session the way the editBegin / openForEdit
 * tools would, wrapped in act so the form's useUiStore subscription flushes and
 * the reveal re-renders before the assertions read the DOM.
 */
const arm = (session: ZoneEditBegin): void => {
  act(() => {
    store.getState().beginZoneEdit(session);
  });
};

/**
 * MODE_VALUES are the zone shape radio values, used to scope the
 * disabled-state assertion to the mode picker (the level picker renders its own
 * radios, which stay enabled while creating).
 */
const MODE_VALUES = ["circle", "polygon", "sector", "sensor", "freehand"];

/** modeRadiosDisabled reports whether every mode-picker radio is disabled. */
const modeRadiosDisabled = (): boolean => {
  const radios = screen.getAllByRole("radio") as HTMLInputElement[];
  const modeRadios = radios.filter((radio) => MODE_VALUES.includes(radio.value));

  return modeRadios.length === MODE_VALUES.length && modeRadios.every((radio) => radio.disabled);
};

/** descriptionField returns the zone description textarea by its accessible role. */
const descriptionField = (): HTMLTextAreaElement =>
  screen.getByRole("textbox", { name: /Description/ }) as HTMLTextAreaElement;

/** nameField returns the zone name input by its accessible role. */
const nameField = (): HTMLInputElement =>
  screen.getByRole("textbox", { name: /^Name/ }) as HTMLInputElement;

/**
 * openWindow turns the availability switch on, as a reader does to reach a zone's two bounds:
 * the date fields render from the first time the window opens.
 */
const openWindow = () => {
  fireEvent.click(screen.getByRole("switch", { name: /Availability/ }));
};

/**
 * setBudget types a travel budget into the field, in the unit the field is currently
 * showing (minutes for a time budget, the reader's own unit for a distance one).
 */
const setBudget = (value: string) => {
  fireEvent.change(screen.getByRole("textbox", { name: /Within/ }), { target: { value } });
};

/**
 * chooseMethod switches how the create is authored, making the store move that
 * studio.zone.setCreateMethod makes. The bus is mocked here, so the picker's click
 * reaches a tool that does nothing: the same seed-it-as-the-tool-would shape `arm`
 * uses for the edit session.
 */
const chooseMethod = (method: "draw" | "reachability") => {
  act(() => {
    store.getState().setZoneCreateMethod(method);
  });
};

beforeEach(() => {
  // Reset BOTH the recorded calls and the implementation: the in-flight and
  // failed-commit tests install a per-test mockImplementation, which mockClear
  // alone would leak into later tests, so restore the default ok result here.
  dispatch.mockReset();
  dispatch.mockImplementation(async () => ({ ok: true, summary: "" }));
  viewerState.userId = "user-1";
  orgState.defaultOrganizationId = "org-root";
  orgState.writeRefusal = null;
  orgState.writableOrgIds = new Set(["org-root"]);
});

test("the create flow opens on Step 1: the controlled collections picker, the shape picker, and the Create-and-draw action, and no draw fields yet", () => {
  const { container } = setup();

  // Step 1 mirrors the itinerary create step: the shape picker (the five shapes), the
  // controlled collections picker, and the "Create and draw on map" action.
  expect(screen.getByText("Circle")).toBeTruthy();
  expect(screen.getByText("Polygon")).toBeTruthy();
  expect(container.querySelector("[data-collections-mode='controlled']")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Create and draw on map" })).toBeTruthy();

  // The draw fields belong to Step 2 (the armed draft), so the description and the
  // create Save footer stay hidden until the engine arms.
  expect(screen.queryByText("Description")).toBeNull();
  expect(screen.queryByRole("button", { name: "Create zone" })).toBeNull();
});

test("picking a shape in Step 1 is a controlled selection and does NOT arm the engine", () => {
  setup();

  // Picking a shape only records the local selection: no editBegin fires (the
  // Create-and-draw action arms the engine), so the draw fields stay hidden.
  fireEvent.click(screen.getByText("Circle"));

  const armed = dispatch.mock.calls.some((call) => call[0] === "studio.zone.editBegin");
  expect(armed).toBe(false);
  expect(screen.queryByText("Description")).toBeNull();
});

test("Step 1 defaults the shape to circle so Create and draw is enabled immediately, then arms with that shape and a minted id", () => {
  setup();

  const action = () =>
    screen.getByRole("button", { name: "Create and draw on map" }) as HTMLButtonElement;

  // The shape picker seeds to circle (DEFAULT_ZONE_MODE), so a shape is pre-selected and the
  // action is enabled from the start: no picker click is needed before drawing.
  const radios = screen.getAllByRole("radio") as HTMLInputElement[];
  const circle = radios.find((radio) => radio.value === "circle");
  expect(circle?.checked).toBe(true);
  expect(action().disabled).toBe(false);

  // Clicking it arms the create session, carrying the pre-selected circle shape and a freshly
  // minted client zone id.
  fireEvent.click(action());
  expect(dispatch).toHaveBeenCalledWith(
    "studio.zone.editBegin",
    expect.objectContaining({ intent: "create", mode: "circle" }),
  );
  const call = dispatch.mock.calls.find((c) => c[0] === "studio.zone.editBegin");
  const input = call?.[1] as { zoneId?: string };
  expect(typeof input.zoneId).toBe("string");
  expect((input.zoneId ?? "").length).toBeGreaterThan(0);
});

test("clicking Create and draw carries the Step 1 owning-org selection into the editBegin", () => {
  // The Step 1 org seeds to the writable default; the create-and-draw action threads it onto
  // the editBegin as organizationId, so Step 2 (which shows no org control) and the commit
  // both read the org off the session.
  orgState.defaultOrganizationId = "org-team";
  setup();

  fireEvent.click(screen.getByRole("button", { name: "Create and draw on map" }));

  const call = dispatch.mock.calls.find((c) => c[0] === "studio.zone.editBegin");
  expect(call?.[1]).toMatchObject({ organizationId: "org-team" });
});

test("once a create session is armed the fields reveal and the mode picker locks", () => {
  setup();

  // Arm the session as the editBegin tool would (the form re-reads it from the
  // store), so the reveal + lock are exercised without the engine.
  arm({
    intent: "create",
    level: "warning",
    mode: "circle",
    zoneId: "draft-1",
  });

  // The metadata fields now show…
  expect(screen.getByText("Description")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Create zone" })).toBeTruthy();
  // …and every mode segment is disabled (the shape is immutable once chosen). The
  // mode radios carry the mode values; scope to them (the level picker's radios
  // stay enabled while creating).
  expect(modeRadiosDisabled()).toBe(true);
});

test("the start/end fields carry the time-bound description explaining the Layers time slider", () => {
  setup();

  arm({
    intent: "create",
    level: "warning",
    mode: "circle",
    zoneId: "draft-1",
  });

  openWindow();

  // A dimmed line below the End field explains that the window gates activity, that
  // the Layers panel time slider sets the moment shown on the map, and that an
  // out-of-window zone stays visible with diagonal stripes and a clock icon.
  expect(
    screen.getByText(
      "The zone is active only between these times. The time slider in the Layers panel sets the moment shown on the map. Outside its window the zone stays visible, marked with diagonal stripes and a clock icon.",
    ),
  ).toBeTruthy();
});

test("a reader whose only space holds no zone is told why, and offered no create", () => {
  // The personal space holds no zone: the picker offers no organization that takes one, so the
  // surface reads only and says where a zone is kept.
  orgState.writeRefusal = (resource, organizationId) =>
    resource === "zone" && (organizationId == null || organizationId === "org-root")
      ? "personal"
      : null;
  setup();

  expect(
    screen.getByText(
      "Zones are kept in an organization whose agreement includes Map Studio. Your personal space holds none: a zone kept there can be viewed and deleted, not created or edited.",
    ),
  ).toBeTruthy();
  const create = screen.getByRole("button", { name: "Create and draw on map" });
  expect((create as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(create);
  expect(dispatch.mock.calls.find((call) => call[0] === "studio.zone.editBegin")).toBeUndefined();
});

test("a create preselects an organization that takes a zone", () => {
  orgState.defaultOrganizationId = "org-team";
  orgState.writeRefusal = (resource, organizationId) =>
    resource === "zone" && organizationId == null ? "personal" : null;
  setup();

  fireEvent.click(screen.getByRole("button", { name: "Create and draw on map" }));

  const call = dispatch.mock.calls.find((entry) => entry[0] === "studio.zone.editBegin");
  expect(call?.[1]).toMatchObject({ organizationId: "org-team" });
});

test("a saved zone of an organization whose agreement does not include Map Studio reads only, and says why", () => {
  orgState.writeRefusal = (_resource, organizationId) =>
    organizationId === "org-lapsed" ? "agreement" : null;
  orgState.writableOrgIds = new Set(["org-lapsed"]);
  setup({ activeZone: savedZone({ organization_id: "org-lapsed" }) });

  expect(
    screen.getByText(
      "This organization's agreement doesn't include Map Studio, so its zones can be viewed and deleted but not created or edited.",
    ),
  ).toBeTruthy();
  // The scope's reason stands in place of the permission sentence, not beside it.
  expect(screen.queryByText("You don't have permission to edit this zone.")).toBeNull();
  expect((descriptionField() as HTMLTextAreaElement | HTMLInputElement).disabled).toBe(true);
});

test("edit mode mounts no collections picker", () => {
  const zone = savedZone();
  const { container } = setup({ activeZone: zone });

  // Editing a saved zone offers no membership picker: membership is managed through the
  // dedicated Manage collections modal, so the edit surface renders the metadata fields
  // with no zone collections control preceding the description.
  const collections = container.querySelector("[data-collections-mode]");
  expect(collections).toBeNull();
  expect(descriptionField()).toBeTruthy();
});

test("a saved zone shows its visibility, saved apart from the form, and a create shows none", () => {
  setup({ activeZone: { ...savedZone(), is_private: false } });

  // A zone is public or private as an itinerary is: the bound zone states which, and the
  // caption says the choice is written apart from Save.
  expect(screen.getByText("Visibility")).toBeTruthy();
  expect(
    screen.getByText("Saved to the zone as soon as you confirm, apart from Save zone."),
  ).toBeTruthy();
  const publicRadio = Array.from(
    document.querySelectorAll<HTMLInputElement>("input[type=radio]"),
  ).find((radio) => radio.value === "public");
  expect(publicRadio?.checked).toBe(true);

  cleanup();
  setup({ activeZone: null });

  // A create lands private, as an itinerary's does, and its visibility is chosen once it exists.
  expect(screen.queryByText("Visibility")).toBeNull();
});

test("Save on a create dispatches studio.zone.editCommit with the FULL create payload", () => {
  setup();

  arm({
    intent: "create",
    level: "danger",
    mode: "polygon",
    zoneId: "draft-1",
  });

  // Fill the required name and the optional description. Save stays disabled until a
  // shape is drawn: committing with no geometry is a silent no-op in the tool, so the
  // form gates the create Save on the session draft.
  fireEvent.change(nameField(), { target: { value: "  Avalanche couloir  " } });
  fireEvent.change(descriptionField(), { target: { value: "Avalanche danger zone" } });
  expect((screen.getByRole("button", { name: "Create zone" }) as HTMLButtonElement).disabled).toBe(
    true,
  );

  // Draw a shape (the engine pushes the drawn geometry into the session); Save now
  // commits the full create payload, the name trimmed.
  act(() => {
    store.getState().pushZoneDraft(polygon);
  });
  fireEvent.click(screen.getByRole("button", { name: "Create zone" }));

  expect(dispatch).toHaveBeenCalledWith(
    "studio.zone.editCommit",
    expect.objectContaining({
      description: "Avalanche danger zone",
      intent: "create",
      name: "Avalanche couloir",
      zoneId: "draft-1",
    }),
  );
});

test("a drawn create cannot Save until it is named, and leaves an empty description out", () => {
  setup();
  arm({
    intent: "create",
    level: "danger",
    mode: "polygon",
    zoneId: "draft-1",
  });
  act(() => {
    store.getState().pushZoneDraft(polygon);
  });

  const save = () => screen.getByRole("button", { name: "Create zone" }) as HTMLButtonElement;

  // A shape alone is not a zone: the name is required, and one character is not a name.
  expect(save().disabled).toBe(true);
  fireEvent.change(nameField(), { target: { value: "A" } });
  expect(save().disabled).toBe(true);
  expect(screen.getByText("Name must be between 2 and 30 characters.")).toBeTruthy();

  fireEvent.change(nameField(), { target: { value: "Avalanche couloir" } });
  expect(save().disabled).toBe(false);
  fireEvent.click(save());

  // The description was never filled, so the create says "none" by leaving it out.
  const commit = dispatch.mock.calls.find(([tool]) => tool === "studio.zone.editCommit");
  expect(commit?.[1]).toMatchObject({ intent: "create", name: "Avalanche couloir" });
  expect(commit?.[1]).toHaveProperty("description", undefined);
});

test("the collections picker belongs to the define step, and Step 2 is details alone", () => {
  const { container } = setup();

  // Define mounts the controlled picker (it collects ids for the not-yet-created
  // zone) and no description; the two steps split what is decided from what is
  // described, so neither restates the other.
  const collections = container.querySelector("[data-collections-mode]");
  expect(collections?.getAttribute("data-collections-mode")).toBe("controlled");
  expect(screen.queryByRole("textbox", { name: /Description/ })).toBeNull();

  arm({
    intent: "create",
    level: "danger",
    mode: "polygon",
    zoneId: "draft-1",
  });

  expect(container.querySelector("[data-collections-mode]")).toBeNull();
  expect(descriptionField()).not.toBeNull();
});

test("an armed draw create shows NO org selector: the org is fixed at the choice it armed with", () => {
  const { container } = setup();
  // Arm a create session, the way studio.zone.editBegin does once a shape is chosen.
  // The org is fixed from here and carried on the session, so the control goes away:
  // the same rule the itinerary form follows, which offers the org on a create and
  // never on a record whose org is settled. The co-pilot editPropose path arms
  // without ever showing the control either, so the org it proposed rides the
  // session rather than a control the user could contradict.
  arm({
    intent: "create",
    level: "warning",
    mode: "circle",
    zoneId: "draft-1",
  });

  // The mock marks the real OrganizationSelect with data-org-select; the armed
  // create view renders none.
  expect(container.querySelector("[data-org-select]")).toBeNull();
});

test("the chosen create collections thread into the editCommit payload", () => {
  setup();

  // The collections are chosen on the define step, then carried through the draw and
  // the details step to the commit: they are the create's payload, not a field of
  // whichever step happens to be on screen.
  fireEvent.click(screen.getByRole("button", { name: "collections" }));

  arm({
    intent: "create",
    level: "danger",
    mode: "polygon",
    zoneId: "draft-1",
  });

  fireEvent.change(nameField(), { target: { value: "Avalanche couloir" } });
  act(() => {
    store.getState().pushZoneDraft(polygon);
  });
  fireEvent.click(screen.getByRole("button", { name: "Create zone" }));

  expect(dispatch).toHaveBeenCalledWith(
    "studio.zone.editCommit",
    expect.objectContaining({
      collectionIds: ["col-x"],
      intent: "create",
    }),
  );
});

test("a create commit that loses some collection attaches raises a non-blocking warning", async () => {
  setup();
  arm({
    intent: "create",
    level: "danger",
    mode: "polygon",
    zoneId: "draft-1",
  });

  fireEvent.change(nameField(), { target: { value: "Avalanche couloir" } });
  act(() => {
    store.getState().pushZoneDraft(polygon);
  });

  // The commit succeeds but reports a failed attach: the zone still saved, so the
  // form raises a non-blocking warning banner rather than an error.
  dispatch.mockImplementation(async (tool) =>
    tool === "studio.zone.editCommit"
      ? { data: { failedCollectionIds: ["col-x"], zoneId: "zone-new" }, ok: true, summary: "" }
      : { ok: true, summary: "" },
  );

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Create zone" }));
  });

  expect(dispatch).toHaveBeenCalledWith(
    "studio.alert.show",
    expect.objectContaining({ level: "warning" }),
  );
});

test("an invalid date window shows an error on the End field and blocks the create Save", () => {
  setup();
  arm({
    intent: "create",
    level: "danger",
    mode: "polygon",
    zoneId: "draft-1",
  });

  fireEvent.change(nameField(), { target: { value: "Avalanche couloir" } });
  act(() => {
    store.getState().pushZoneDraft(polygon);
  });

  // Set a start AFTER the end → the window is contradictory.
  openWindow();
  fireEvent.change(screen.getByLabelText(/Start/), {
    target: { value: "2026-02-01T00:00" },
  });
  fireEvent.change(screen.getByLabelText(/End/), {
    target: { value: "2026-01-01T00:00" },
  });

  // The field error shows and Save is blocked even though a shape is drawn and the
  // name is valid.
  expect(screen.getByText("The end must be on or after the start.")).toBeTruthy();
  expect((screen.getByRole("button", { name: "Create zone" }) as HTMLButtonElement).disabled).toBe(
    true,
  );
});

test("an invalid date window shows the End error and blocks the edit Save (no dispatch)", () => {
  const zone = savedZone({ start_at: new Date("2026-01-01T00:00:00Z") });
  setup({ activeZone: zone });

  // Set the end BEFORE the saved start → the window is contradictory. The edit is
  // local until Save, so nothing dispatches; the field error shows and the Save
  // (revealed because the window diverges from the saved zone) stays blocked while
  // the window is invalid.
  fireEvent.change(screen.getByLabelText(/End/), {
    target: { value: "2025-06-01T00:00" },
  });

  expect(screen.getByText("The end must be on or after the start.")).toBeTruthy();
  expect((screen.getByRole("button", { name: "Save zone" }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  const dispatched = dispatch.mock.calls.some(
    (call) => call[0] === "studio.zone.update" || call[0] === "studio.zone.editCommit",
  );
  expect(dispatched).toBe(false);
});

test("editing a date on a bound zone does not dispatch until Save, and enables Save", () => {
  const zone = savedZone();
  setup({ activeZone: zone });

  // A seeded, unchanged edit has no Save (the fields match the saved zone).
  expect(screen.queryByRole("button", { name: "Save zone" })).toBeNull();

  // Picking a start is local (nothing dispatches), but it diverges from the saved
  // (null) start, so the metadata is dirty and Save appears, enabled.
  openWindow();
  fireEvent.change(screen.getByLabelText(/Start/), { target: { value: "2026-03-01T08:00" } });

  const dispatched = dispatch.mock.calls.some(
    (call) => call[0] === "studio.zone.update" || call[0] === "studio.zone.editCommit",
  );
  expect(dispatched).toBe(false);
  expect((screen.getByRole("button", { name: "Save zone" }) as HTMLButtonElement).disabled).toBe(
    false,
  );
});

test("a field typed and not saved is stated on the store while the form is mounted", () => {
  // The publish verb and the publication band read it there: only the form holds what its reader
  // typed, and publishing would freeze the zone without it.
  const view = setup({ activeZone: savedZone() });
  expect(store.getState().zoneFormUnsaved).toBe(false);

  fireEvent.change(descriptionField(), { target: { value: "A reworded closure" } });
  expect(store.getState().zoneFormUnsaved).toBe(true);

  // A form that unmounts holds nothing any more.
  view.unmount();
  expect(store.getState().zoneFormUnsaved).toBe(false);
});

test("an unarmed edit Save persists the metadata through studio.zone.update", () => {
  const zone = savedZone();
  setup({ activeZone: zone });

  // Edit the description: local until Save.
  fireEvent.change(descriptionField(), { target: { value: "A reworded closure" } });

  // No session is armed (the post-Escape state), so Save persists the metadata alone
  // through studio.zone.update: the description, the window, and the level in one write.
  fireEvent.click(screen.getByRole("button", { name: "Save zone" }));

  expect(dispatch).toHaveBeenCalledWith("studio.zone.update", {
    description: "A reworded closure",
    endAt: null,
    level: "warning",
    name: "Col closure",
    startAt: null,
    zoneId: "zone-1",
  });
  // The metadata rides the single Save; with no live draft there is no editCommit.
  const editCommit = dispatch.mock.calls.some((call) => call[0] === "studio.zone.editCommit");
  expect(editCommit).toBe(false);
});

test("a rename to a taken name surfaces the conflict inline and keeps the user's value", async () => {
  const zone = savedZone();
  setup({ activeZone: zone });

  // The unarmed metadata Save (studio.zone.update) is refused because another zone in the
  // organization carries the name: the form surfaces the shared inline error and keeps the
  // typed name rather than failing silently.
  dispatch.mockImplementation(async (tool) =>
    tool === "studio.zone.update"
      ? { code: "conflict", error: "update zone: name taken", ok: false }
      : { ok: true, summary: "" },
  );

  const field = nameField();
  fireEvent.change(field, { target: { value: "Couloir Nord" } });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Save zone" }));
  });

  // The conflict code resolves to the zone's own conflict copy, which is about the name,
  // and the typed value is retained so the user only has to change it.
  expect(
    screen.getByText("Another zone already has this name. Choose a different one."),
  ).toBeTruthy();
  expect(field.value).toBe("Couloir Nord");
  expect(dispatch).toHaveBeenCalledWith(
    "studio.zone.update",
    expect.objectContaining({ name: "Couloir Nord", zoneId: "zone-1" }),
  );
});

test("edit flow shows the mode picker locked at the saved zone's shape", () => {
  const zone = savedZone({ mode: "polygon" });
  setup({ activeZone: zone });
  // openForEdit arms the edit session; mimic it so the reveal matches.
  arm({
    intent: "edit",
    level: zone.level,
    mode: zone.mode,
    seedGeometry: polygon,
    zoneId: zone.id,
  });

  // The mode is locked in edit, and the description seeds from the saved zone.
  expect(modeRadiosDisabled()).toBe(true);
  expect(descriptionField().value).toBe("Saved closure");
});

test("a bound zone with NO armed session shows the fields (seeded) and NO Save button", () => {
  // Just after a create saves (openForEdit's edit session is cleared by
  // editCommit) or when a read-only view binds, a zone is bound to the panel but
  // no edit session is armed. The fields must stay visible, seeded from the
  // active zone, rather than collapsing to the mode picker, and the Save footer
  // is hidden because there is no draw/reshape session to commit (metadata edits
  // apply directly through studio.zone.update).
  const zone = savedZone();
  setup({ activeZone: zone });

  // No arm(): the session stays null, the post-save / view state. The primary
  // verb (the Save footer) is absent because there is no armed draw/reshape to
  // commit; metadata edits apply directly through studio.zone.update.
  expect(descriptionField().value).toBe("Saved closure");
  expect(screen.queryByRole("button", { name: "Save zone" })).toBeNull();
});

test("editing severity on a bound, unarmed zone enables Save and persists the new level on Save", () => {
  // The post-Escape state: a zone is bound (edit) but no reshape session is armed.
  // Picking a severity is local (with no live draft there is no setLevel recolor and
  // no instant update), but it diverges from the saved level, so Save appears and the
  // single Save persists the new level through studio.zone.update.
  const zone = savedZone(); // level: "warning"
  setup({ activeZone: zone });

  // No Save while the seeded fields match the saved zone.
  expect(screen.queryByRole("button", { name: "Save zone" })).toBeNull();

  const radios = screen.getAllByRole("radio") as HTMLInputElement[];
  const danger = radios.find((radio) => radio.value === "danger");
  expect(danger).toBeTruthy();
  fireEvent.click(danger as HTMLInputElement);

  // The pick is local (nothing dispatches yet), but Save appears, enabled.
  const preSave = dispatch.mock.calls.some(
    (call) => call[0] === "studio.zone.setLevel" || call[0] === "studio.zone.update",
  );
  expect(preSave).toBe(false);
  const saveButton = () => screen.getByRole("button", { name: "Save zone" }) as HTMLButtonElement;
  expect(saveButton().disabled).toBe(false);

  // Save persists the new level (alongside the seeded metadata) through
  // studio.zone.update: no live draft, so no editCommit.
  fireEvent.click(saveButton());
  expect(dispatch).toHaveBeenCalledWith("studio.zone.update", {
    description: "Saved closure",
    endAt: null,
    level: "danger",
    name: "Col closure",
    startAt: null,
    zoneId: "zone-1",
  });
  const editCommit = dispatch.mock.calls.some((call) => call[0] === "studio.zone.editCommit");
  expect(editCommit).toBe(false);
});

test("on an armed edit a description change enables Save, stays local until Save, then rides editCommit", () => {
  const zone = savedZone();
  setup({ activeZone: zone });
  arm({
    intent: "edit",
    level: zone.level,
    mode: zone.mode,
    seedGeometry: polygon,
    zoneId: zone.id,
  });

  // A clean edit's Save is disabled (no geometry or metadata change yet).
  const saveButton = () => screen.getByRole("button", { name: "Save zone" }) as HTMLButtonElement;
  expect(saveButton().disabled).toBe(true);

  // Editing the description alone (no reshape) makes the metadata dirty, so Save
  // enables, and nothing dispatches until Save.
  fireEvent.change(descriptionField(), { target: { value: "A reworded closure" } });
  expect(saveButton().disabled).toBe(false);
  const preSave = dispatch.mock.calls.some(
    (call) => call[0] === "studio.zone.editCommit" || call[0] === "studio.zone.update",
  );
  expect(preSave).toBe(false);

  // Save commits through editCommit (intent edit), carrying the reworded description
  // alongside the geometry the tool reads off the map.
  fireEvent.click(saveButton());
  expect(dispatch).toHaveBeenCalledWith(
    "studio.zone.editCommit",
    expect.objectContaining({
      description: "A reworded closure",
      intent: "edit",
      zoneId: "zone-1",
    }),
  );
});

test("clearing the name on an armed edit disables Save, since a zone cannot lose its name", () => {
  const zone = savedZone();
  setup({ activeZone: zone });
  arm({
    intent: "edit",
    level: zone.level,
    mode: zone.mode,
    seedGeometry: polygon,
    zoneId: zone.id,
  });

  // Blank the name: the metadata is dirty (the blank diverges from the saved name), yet
  // Save stays blocked until a valid name is back, because the name is required.
  fireEvent.change(nameField(), { target: { value: "   " } });
  expect((screen.getByRole("button", { name: "Save zone" }) as HTMLButtonElement).disabled).toBe(
    true,
  );
});

test("clearing the description on an armed edit saves it as cleared", () => {
  const zone = savedZone();
  setup({ activeZone: zone });
  arm({
    intent: "edit",
    level: zone.level,
    mode: zone.mode,
    seedGeometry: polygon,
    zoneId: zone.id,
  });

  // The description is optional, so blanking it is an edit like any other: Save enables,
  // and the commit sends null, which is how an update clears the saved text.
  fireEvent.change(descriptionField(), { target: { value: "   " } });
  const save = screen.getByRole("button", { name: "Save zone" }) as HTMLButtonElement;
  expect(save.disabled).toBe(false);
  fireEvent.click(save);

  expect(dispatch).toHaveBeenCalledWith(
    "studio.zone.editCommit",
    expect.objectContaining({ description: null, intent: "edit", name: "Col closure" }),
  );
});

test("a saved zone with no description opens clean, and Save keeps it that way", () => {
  // A zone that never had a description reads as the empty field, which is not an edit.
  const zone = savedZone({ description: null });
  setup({ activeZone: zone });

  expect(descriptionField().value).toBe("");
  expect(screen.queryByRole("button", { name: "Save zone" })).toBeNull();

  // An unrelated edit still says "none" for the description rather than an empty string.
  fireEvent.change(nameField(), { target: { value: "Col closure north" } });
  fireEvent.click(screen.getByRole("button", { name: "Save zone" }));

  expect(dispatch).toHaveBeenCalledWith(
    "studio.zone.update",
    expect.objectContaining({ description: null, name: "Col closure north" }),
  );
});

test("on an armed edit a date change enables Save without a geometry reshape", () => {
  const zone = savedZone();
  setup({ activeZone: zone });
  arm({
    intent: "edit",
    level: zone.level,
    mode: zone.mode,
    seedGeometry: polygon,
    zoneId: zone.id,
  });
  expect((screen.getByRole("button", { name: "Save zone" }) as HTMLButtonElement).disabled).toBe(
    true,
  );

  // Picking a start (the saved zone has none) diverges from the saved window, so the
  // metadata is dirty and Save enables, with no reshape required.
  openWindow();
  fireEvent.change(screen.getByLabelText(/Start/), { target: { value: "2026-03-01T08:00" } });
  expect((screen.getByRole("button", { name: "Save zone" }) as HTMLButtonElement).disabled).toBe(
    false,
  );
});

test("a severity change on an armed edit enables Save (the session level diverges from the saved level)", () => {
  const zone = savedZone(); // level: "warning"
  setup({ activeZone: zone });
  arm({
    intent: "edit",
    level: zone.level,
    mode: zone.mode,
    seedGeometry: polygon,
    zoneId: zone.id,
  });
  expect((screen.getByRole("button", { name: "Save zone" }) as HTMLButtonElement).disabled).toBe(
    true,
  );

  // The severity picker recolors the live draft through studio.zone.setLevel, which
  // advances the session level; the displayed level now diverges from the saved
  // level, so the metadata is dirty and Save enables without a geometry reshape.
  act(() => {
    store.getState().setZoneEditLevel("danger");
  });
  expect((screen.getByRole("button", { name: "Save zone" }) as HTMLButtonElement).disabled).toBe(
    false,
  );
});

test("changing severity during an armed reshape recolors via studio.zone.setLevel (not a direct update)", () => {
  const zone = savedZone();
  setup({ activeZone: zone });
  arm({
    intent: "edit",
    level: zone.level,
    mode: zone.mode,
    seedGeometry: polygon,
    zoneId: zone.id,
  });

  const radios = screen.getAllByRole("radio") as HTMLInputElement[];
  const danger = radios.find((radio) => radio.value === "danger");
  fireEvent.click(danger as HTMLInputElement);

  // An armed session paints the draft from the session level, so the change recolors
  // through setLevel and the committed level rides the editCommit: no direct update.
  expect(dispatch).toHaveBeenCalledWith("studio.zone.setLevel", { level: "danger" });
  const levelUpdateCall = dispatch.mock.calls.some(
    (call) =>
      call[0] === "studio.zone.update" && (call[1] as { level?: unknown }).level === "danger",
  );
  expect(levelUpdateCall).toBe(false);
});

test("a picked date rides the armed edit Save payload (editCommit)", () => {
  const zone = savedZone();
  setup({ activeZone: zone });
  arm({
    intent: "edit",
    level: zone.level,
    mode: zone.mode,
    seedGeometry: polygon,
    zoneId: zone.id,
  });

  // Pick a start, then Save: the armed edit commits it through editCommit as the
  // parsed Date the field reported, so the window persists.
  openWindow();
  fireEvent.change(screen.getByLabelText(/Start/), { target: { value: "2026-03-01T08:00" } });
  fireEvent.click(screen.getByRole("button", { name: "Save zone" }));

  const call = dispatch.mock.calls.find((c) => c[0] === "studio.zone.editCommit");
  const input = call?.[1] as { intent?: string; startAt?: Date };
  expect(input.intent).toBe("edit");
  expect(input.startAt).toBeInstanceOf(Date);
  expect(input.startAt?.getTime()).toBe(new Date("2026-03-01T08:00").getTime());
});

test("a picked date rides the unarmed edit Save payload (update)", () => {
  const zone = savedZone();
  setup({ activeZone: zone });

  // No armed session: pick a start, then Save → studio.zone.update carries the Date.
  openWindow();
  fireEvent.change(screen.getByLabelText(/Start/), { target: { value: "2026-03-01T08:00" } });
  fireEvent.click(screen.getByRole("button", { name: "Save zone" }));

  const call = dispatch.mock.calls.find((c) => c[0] === "studio.zone.update");
  const input = call?.[1] as { startAt?: Date; zoneId?: string };
  expect(input.zoneId).toBe("zone-1");
  expect(input.startAt).toBeInstanceOf(Date);
  expect(input.startAt?.getTime()).toBe(new Date("2026-03-01T08:00").getTime());
});

test("an armed severity-only Save dispatches editCommit so the session level persists", () => {
  const zone = savedZone(); // level: "warning"
  setup({ activeZone: zone });
  arm({
    intent: "edit",
    level: zone.level,
    mode: zone.mode,
    seedGeometry: polygon,
    zoneId: zone.id,
  });

  // Change the severity (the setLevel recolor advances the session level) with NO
  // geometry reshape, then Save: the commit still fires so the new session level
  // persists, the case a Save gated on geometry would lose silently.
  act(() => {
    store.getState().setZoneEditLevel("danger");
  });
  fireEvent.click(screen.getByRole("button", { name: "Save zone" }));

  expect(dispatch).toHaveBeenCalledWith(
    "studio.zone.editCommit",
    expect.objectContaining({ intent: "edit", zoneId: "zone-1" }),
  );
});

test("a Save on an armed edit reshape dispatches editCommit with intent edit and the metadata", () => {
  const zone = savedZone();
  setup({ activeZone: zone });
  arm({
    intent: "edit",
    level: zone.level,
    mode: zone.mode,
    seedGeometry: polygon,
    zoneId: zone.id,
  });

  // Reshape the geometry so the edit is dirty: Save disables until the draft
  // diverges from the saved baseline.
  act(() => {
    store.getState().pushZoneDraft(reshapedPolygon);
  });
  fireEvent.click(screen.getByRole("button", { name: "Save zone" }));

  // The single Save commits the reshaped geometry (read off the map inside the tool)
  // AND the metadata the panel holds: the description + window seeded from the saved
  // zone (the level rides the session).
  expect(dispatch).toHaveBeenCalledWith("studio.zone.editCommit", {
    description: "Saved closure",
    endAt: null,
    intent: "edit",
    name: "Col closure",
    startAt: null,
    zoneId: "zone-1",
  });
});

test("Save on a clean edit is disabled and enables once the geometry changes", () => {
  const zone = savedZone();
  setup({ activeZone: zone });
  // An edit opens clean (the baseline = the saved geometry), so Save is disabled:
  // there are no unsaved changes yet.
  arm({
    intent: "edit",
    level: zone.level,
    mode: zone.mode,
    seedGeometry: polygon,
    zoneId: zone.id,
  });
  expect((screen.getByRole("button", { name: "Save zone" }) as HTMLButtonElement).disabled).toBe(
    true,
  );

  // A reshape makes the draft diverge from the baseline: Save enables.
  act(() => {
    store.getState().pushZoneDraft(reshapedPolygon);
  });
  expect((screen.getByRole("button", { name: "Save zone" }) as HTMLButtonElement).disabled).toBe(
    false,
  );

  // Dragging the shape back to the saved geometry clears the dirty signal: Save
  // disables again (the compare is structural).
  act(() => {
    store.getState().pushZoneDraft(polygon);
  });
  expect((screen.getByRole("button", { name: "Save zone" }) as HTMLButtonElement).disabled).toBe(
    true,
  );
});

test("a second Save while the first commit is in flight does NOT dispatch a second editCommit", async () => {
  setup();
  arm({
    intent: "create",
    level: "danger",
    mode: "polygon",
    zoneId: "draft-1",
  });

  fireEvent.change(nameField(), { target: { value: "Avalanche couloir" } });
  act(() => {
    store.getState().pushZoneDraft(polygon);
  });

  // Make the editCommit dispatch hang so the in-flight window is observable: the
  // first click fires one editCommit and parks on this unresolved promise; the
  // create commit deliberately keeps the session armed (and only flips dirty false
  // after the rekey lands), so without the guard a second click would fire a
  // duplicate studio.zone.create.
  let releaseCommit: (result: ToolResult) => void = () => {};
  const commitPending = new Promise<ToolResult>((resolve) => {
    releaseCommit = resolve;
  });
  dispatch.mockImplementation(async (tool) =>
    tool === "studio.zone.editCommit" ? commitPending : { ok: true, summary: "" },
  );

  const saveButton = () => screen.getByRole("button", { name: "Create zone" }) as HTMLButtonElement;
  expect(saveButton().disabled).toBe(false);

  // First click: the commit dispatches and parks; Save greys out while in flight.
  await act(async () => {
    fireEvent.click(saveButton());
  });
  const commitCalls = () =>
    dispatch.mock.calls.filter((c) => c[0] === "studio.zone.editCommit").length;
  expect(commitCalls()).toBe(1);
  expect(saveButton().disabled).toBe(true);

  // Second click while the first is still in flight: no second editCommit fires
  // (the re-entry latch + the disabled button both gate it).
  await act(async () => {
    fireEvent.click(saveButton());
  });
  expect(commitCalls()).toBe(1);

  // Release the first commit: the finally re-enables Save for the next reshape.
  await act(async () => {
    releaseCommit({ ok: true, summary: "" });
    await commitPending;
  });
  expect(commitCalls()).toBe(1);
});

test("a failed editCommit surfaces the reason through the shared inline error above the footer", async () => {
  setup();
  arm({
    intent: "create",
    level: "danger",
    mode: "polygon",
    zoneId: "draft-1",
  });

  fireEvent.change(nameField(), { target: { value: "Avalanche couloir" } });
  act(() => {
    store.getState().pushZoneDraft(polygon);
  });

  // The tool rejects the commit (e.g. a draft with no drawn geometry, or an API
  // rejection): the form surfaces it in the shared inline error above the footer
  // rather than a map alert, so the failure reads in the same place every panel
  // surfaces one. The result carries no machine code, so the SERVER's own sentence stands,
  // never the `error` beside it, which is written for a model and a log.
  dispatch.mockImplementation(async (tool) =>
    tool === "studio.zone.editCommit"
      ? {
          detail: "Draw the zone on the map before saving it.",
          error: "commit zone edit: the draft has no drawn geometry",
          ok: false,
        }
      : { ok: true, summary: "" },
  );

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Create zone" }));
  });

  expect(screen.getByText("Draw the zone on the map before saving it.")).toBeTruthy();
  expect(screen.queryByText("commit zone edit: the draft has no drawn geometry")).toBeNull();
  // The commit failure does NOT route through the map alert.
  const alertCall = dispatch.mock.calls.some((call) => call[0] === "studio.alert.show");
  expect(alertCall).toBe(false);
});

test("permission gate: a non-creator without a writable-org membership has every input + Save disabled", () => {
  // The active zone was created by someone else and is owned by an org the user
  // cannot write to (writableOrgIds excludes it), so canEdit is false.
  viewerState.userId = "user-2";
  orgState.writableOrgIds = new Set(["org-other"]);
  const zone = savedZone({ created_by: { id: "user-1" }, organization_id: "org-locked" });
  setup({ activeZone: zone });
  arm({
    intent: "edit",
    level: zone.level,
    mode: zone.mode,
    seedGeometry: polygon,
    zoneId: zone.id,
  });

  // The read-only notice shows, the description is disabled, and Save is disabled
  // (the API is authoritative; this is the affordance mirror).
  expect(screen.getByText("You don't have permission to edit this zone.")).toBeTruthy();
  expect(descriptionField().disabled).toBe(true);
  expect((screen.getByRole("button", { name: "Save zone" }) as HTMLButtonElement).disabled).toBe(
    true,
  );
});

test("permission gate: the creator of an organization's zone without a write role there has every input + Save disabled", () => {
  // The organization keeps the zone: its creator, once they left it or read only there, holds
  // nothing more than any other reader.
  viewerState.userId = "user-1";
  orgState.writableOrgIds = new Set(["org-other"]);
  const zone = savedZone({ created_by: { id: "user-1" }, organization_id: "org-locked" });
  setup({ activeZone: zone });
  arm({
    intent: "edit",
    level: zone.level,
    mode: zone.mode,
    seedGeometry: polygon,
    zoneId: zone.id,
  });

  expect(screen.getByText("You don't have permission to edit this zone.")).toBeTruthy();
  expect(descriptionField().disabled).toBe(true);
  expect((screen.getByRole("button", { name: "Save zone" }) as HTMLButtonElement).disabled).toBe(
    true,
  );
});

test("permission gate: a write-member of the zone's org may edit (Save enabled)", () => {
  // The user did not create the zone but is a write-member of its owning org, so
  // canEdit is true and the inputs are live.
  viewerState.userId = "user-2";
  orgState.writableOrgIds = new Set(["org-shared"]);
  const zone = savedZone({ created_by: { id: "user-1" }, organization_id: "org-shared" });
  setup({ activeZone: zone });
  arm({
    intent: "edit",
    level: zone.level,
    mode: zone.mode,
    seedGeometry: polygon,
    zoneId: zone.id,
  });
  // Make the edit dirty so the (editable) Save is enabled: a clean edit's Save is
  // disabled regardless of permission.
  act(() => {
    store.getState().pushZoneDraft(reshapedPolygon);
  });

  expect(screen.queryByText("You don't have permission to edit this zone.")).toBeNull();
  expect(descriptionField().disabled).toBe(false);
  expect((screen.getByRole("button", { name: "Save zone" }) as HTMLButtonElement).disabled).toBe(
    false,
  );
});

test("a peer holding the zone's soft-lock freezes the form's inputs and Save", () => {
  const zone = savedZone();
  setup({ activeZone: zone });
  arm({
    intent: "edit",
    level: zone.level,
    mode: zone.mode,
    seedGeometry: polygon,
    zoneId: zone.id,
  });
  // Make the reshape dirty so Save would otherwise be enabled, isolating the peer lock
  // as the reason it, and every input, disables.
  act(() => {
    store.getState().pushZoneDraft(reshapedPolygon);
  });
  expect(descriptionField().disabled).toBe(false);
  expect((screen.getByRole("button", { name: "Save zone" }) as HTMLButtonElement).disabled).toBe(
    false,
  );

  // A peer takes the zone's soft-lock: the session mirrors a peer lock into the zone
  // resource's slice slot, the same resource the form reads its lock from.
  act(() => {
    store.getState().collabSetLock({ id: zone.id, kind: "zones" }, "zone", zone.id, "peer-1");
  });

  // The whole panel goes inert: the affordance-level mirror of the collaboration lock,
  // with the header carrying the "{holder} is editing this" badge.
  expect(descriptionField().disabled).toBe(true);
  expect((screen.getByRole("button", { name: "Save zone" }) as HTMLButtonElement).disabled).toBe(
    true,
  );
});

test("the reachability create persists one zone carrying the query, the org, and no band set", async () => {
  setup({ reachability: true });

  // The seed arrives with an origin, so the query resolves as soon as the catalog
  // does. A computed create is ONE surface, so Create is live right there: no step
  // to advance past, and no drawing step ever happening.
  const create = screen.getByRole("button", { name: "Create zone" }) as HTMLButtonElement;
  expect(create.disabled).toBe(false);

  dispatch.mockClear();
  await act(async () => {
    fireEvent.click(create);
  });

  const creates = dispatch.mock.calls.filter((call) => call[0] === "studio.zone.create");
  // ONE zone, not one per band: a zone carries a single budget.
  expect(creates).toHaveLength(1);

  const payload = creates[0]?.[1] as {
    mode: string;
    organizationId?: string;
    source: { activity: string; range: number; range_type: string; ranges?: number[] };
  };
  expect(payload.mode).toBe("polygon");
  // The create carries the organization: a reachability zone without one would sit outside
  // every organization, editable only by its creator.
  expect(payload.organizationId).toBe("org-root");
  expect(payload.source.activity).toBe("hiking-and-trail");
  // A zone opens on the distance budget: it is speed-independent, so it withdraws the
  // pace field and asks one question fewer than the time budget does.
  expect(payload.source.range_type).toBe("distance");
  expect(payload.source.range).toBe(5000);
  expect(payload.source.ranges).toBeUndefined();
  // Named from its parameters, and with no description, since nobody wrote one.
  expect(payload).toMatchObject({ name: "5 km by hiking" });
  expect(payload).toHaveProperty("description", undefined);
});

test("the reachability name pre-fills from the parameters and stops once the user types", () => {
  setup({ reachability: true });

  // It follows the budget while nobody has claimed it, so the required field names the
  // zone it is about to create rather than sitting empty, and on one surface the reader
  // watches it track the parameters they are setting. The description is left to them.
  act(() => {
    setBudget("8");
  });
  expect(nameField().value).toBe("8 km by hiking");
  expect(descriptionField().value).toBe("");

  // ...and then it is theirs, whatever else changes. Moving the budget afterwards is
  // the loudest version of "something else changed".
  act(() => {
    fireEvent.change(nameField(), { target: { value: "Rescue coverage" } });
  });
  act(() => {
    setBudget("12");
  });

  expect(nameField().value).toBe("Rescue coverage");
});

test("switching to the drawn method drops the name derived from the parameters", () => {
  setup({ reachability: true });

  expect(nameField().value).toBe("5 km by hiking");

  chooseMethod("draw");
  arm({ intent: "create", level: "info", mode: "circle", zoneId: "draft-1" });

  // A drawn zone has no travel budget, so a name about one is not a helpful default: it
  // names a zone that does not exist, riding all the way to the commit unless the user
  // notices and changes it.
  expect(nameField().value).toBe("");
});

test("a name the user typed survives the switch to the drawn method", () => {
  setup({ reachability: true });

  act(() => {
    fireEvent.change(nameField(), { target: { value: "Rescue coverage" } });
  });
  chooseMethod("draw");
  arm({ intent: "create", level: "info", mode: "circle", zoneId: "draft-1" });

  // Only the DERIVED name is the parameters' to drop; words the user typed are theirs
  // and outlive any change to how the zone is authored.
  expect(nameField().value).toBe("Rescue coverage");
});

test("a proposed zone opens under the name it was proposed with, and each proposal names it again", () => {
  setup();
  // An agent's editPropose names the zone it proposes, and the session carries it.
  arm({
    intent: "create",
    level: "danger",
    mode: "polygon",
    name: "Couloir Nord",
    zoneId: "draft-1",
  });
  expect(nameField().value).toBe("Couloir Nord");

  // A re-proposal that renames the zone is followed the same way...
  arm({
    intent: "create",
    level: "danger",
    mode: "polygon",
    name: "Couloir Nord-Est",
    zoneId: "draft-1",
  });
  expect(nameField().value).toBe("Couloir Nord-Est");

  // ...the user's typing holds until the next proposal, which fills every field it states,
  // the name included, as one step the user can undo.
  fireEvent.change(nameField(), { target: { value: "Couloir des Cosmiques" } });
  expect(nameField().value).toBe("Couloir des Cosmiques");
  arm({
    intent: "create",
    level: "danger",
    mode: "polygon",
    name: "Couloir Nord",
    zoneId: "draft-1",
  });
  expect(nameField().value).toBe("Couloir Nord");
});

test("the computed create is one surface: the parameters and the details share an action", () => {
  setup({ reachability: true });

  // No step to advance past, and no badge restating a query whose own fields are
  // sitting right above the description.
  expect(screen.queryByRole("button", { name: "Continue" })).toBeNull();
  expect(screen.queryByText(/Step 1/)).toBeNull();
  expect(screen.queryByText(/Step 2/)).toBeNull();

  expect(screen.getByText("Origin")).toBeTruthy();
  expect(screen.getByRole("textbox", { name: /Within/ })).toBeTruthy();
  expect(descriptionField()).toBeTruthy();

  // One action, and it is the only footer on the surface.
  expect(screen.getAllByRole("button", { name: "Create zone" })).toHaveLength(1);
});

test("the pace field is withdrawn for the default distance budget and offered for a time one", () => {
  setup({ reachability: true });

  // A distance budget is speed-independent, and the wire rejects the pairing, so the
  // measure a zone OPENS on is also the one that asks the fewest questions.
  expect(screen.queryByRole("textbox", { name: /Speed/ })).toBeNull();

  act(() => {
    fireEvent.click(screen.getByRole("radio", { name: "min" }));
  });

  // A time budget is only as good as the pace it is measured at, so that measure,
  // and only that one, brings the pace along.
  expect(screen.queryByRole("textbox", { name: /Speed/ })).not.toBeNull();
});

test("a computed zone is offered no availability window, having no period to speak of", () => {
  setup({ reachability: true });

  // Its extent is a travel budget, not a stretch of time: a toggle here would mean
  // nothing, and the two date pickers behind it even less.
  expect(screen.queryByText("Availability")).toBeNull();
  expect(screen.queryByText("Limit when this zone is active")).toBeNull();
});

test("a saved computed zone that already carries a window still shows it", () => {
  setup({
    activeZone: {
      ...savedZone(),
      end_at: new Date("2026-03-01T00:00:00Z"),
      source: {
        activity: "hiking-and-trail",
        kind: "isochrones",
        location: [6, 45],
        range: 1800,
        range_type: "time",
      },
      start_at: new Date("2026-02-01T00:00:00Z"),
    },
  });

  // Hiding a bound that persists would strand it: visible to the map's time slider,
  // editable by nobody. The window is withheld from the computed FORM, not from a
  // zone that already has one.
  expect(screen.getByText("Availability")).toBeTruthy();
});

test("a reachability create with no origin yet cannot create the zone", () => {
  setup({ origin: undefined, reachability: true });
  // Re-seed with no origin: the panel opened from the sidenav rather than from a
  // map right-click has nothing to measure from until the user places a point.
  act(() => {
    store
      .getState()
      .resetZoneCreate({ inheritItinerary: false, method: "reachability", origin: null });
  });

  // The one action holds the gate: an incomplete query cannot be committed, and the
  // field that would fix it is on the same surface as the disabled button.
  expect((screen.getByRole("button", { name: "Create zone" }) as HTMLButtonElement).disabled).toBe(
    true,
  );
});

test("a failed preview surfaces the upstream reason and blocks the create", async () => {
  // The preview is debounced. The clock that times it is fake, so the test runs the wait out
  // rather than sleeping through it.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  setup({ reachability: true });

  dispatch.mockClear();
  dispatch.mockImplementation(async (tool) =>
    tool === "studio.zone.reachabilityPreview"
      ? {
          code: "invalid-input",
          detail: "No routable way was found near this point. Move the origin closer to a road.",
          error: "invalid",
          ok: false,
        }
      : { ok: true, summary: "" },
  );

  // Nudge a parameter, then run the debounce out so the preview fires and resolves.
  await act(async () => {
    setBudget("60");
    await vi.runOnlyPendingTimersAsync();
  });

  // The reason the server gave, not "some details are invalid": the two ways this
  // fails are both fixed by changing a specific field, and per-code copy names
  // neither.
  expect(
    screen.getByText(
      "No routable way was found near this point. Move the origin closer to a road.",
    ),
  ).toBeTruthy();
  expect((screen.getByRole("button", { name: "Create zone" }) as HTMLButtonElement).disabled).toBe(
    true,
  );

  dispatch.mockImplementation(async () => ({ ok: true, summary: "" }));
});

test("a computed zone's parameters are editable in place and Save re-sends the source", async () => {
  const computed: Zone = {
    ...savedZone(),
    source: {
      activity: "hiking-and-trail",
      kind: "isochrones",
      location: [6, 45],
      range: 1800,
      range_type: "time",
    },
  };
  setup({ activeZone: computed });
  // openForEdit seeds the authoring origin from the stored query; the panel is
  // rendered directly here, so seed it the way that tool would.
  act(() => {
    store
      .getState()
      .resetZoneCreate({ inheritItinerary: false, method: "reachability", origin: [6, 45] });
  });

  // The shape picker is meaningless for a computed zone (its geometry follows the
  // query), so the parameters stand where the locked shape would.
  expect(screen.queryByText("Shape")).toBeNull();

  act(() => {
    setBudget("60");
  });

  dispatch.mockClear();
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Save zone" }));
  });

  const updates = dispatch.mock.calls.filter((call) => call[0] === "studio.zone.update");
  expect(updates).toHaveLength(1);
  const payload = updates[0]?.[1] as { source?: { range: number } };
  // Re-sending the source is what makes the API recompute the polygon, so a computed zone
  // changes in place rather than by a delete and a rebuild.
  expect(payload.source?.range).toBe(3600);
});

/** openItinerary is the itinerary a from-the-map create is begun inside. */
const openItinerary = (): ItineraryWithDetails =>
  ({
    activity_id: "activity-hiking",
    ascent: null,
    count: { groups: 0, segments: 0, waypoints: 0 },
    created_at: new Date("2026-01-01T00:00:00Z"),
    created_by: { id: "user-1" },
    description: null,
    distance: null,
    groups: [],
    has_unpublished_changes: false,
    id: "itin-1",
    is_private: true,
    is_verified: false,
    name: "Tour du Mont Blanc",
    organization_id: "org-alps",
    published_at: null,
    revision: 1,
    etag: '"d1"',
    segments: [],
    status: "draft",
    updated_at: new Date("2026-01-01T00:00:00Z"),
    waypoints: [],
  }) satisfies ItineraryWithDetails;

test("a create begun inside an open itinerary drops the three pickers it inherited", async () => {
  itineraryCollections.current = [
    { has_itinerary: true, id: "col-chamonix", name: "Chamonix" },
    { has_itinerary: false, id: "col-other", name: "Somewhere else" },
  ];
  const { container } = setup({
    activeItinerary: openItinerary(),
    inheritItinerary: true,
    reachability: true,
  });

  // The organization, the collections and the activity are already settled by the
  // itinerary the user right-clicked inside; three pre-filled pickers are three
  // chances to change one by accident.
  expect(container.querySelector("[data-org-select='true']")).toBeNull();
  expect(container.querySelector("[data-collections-mode]")).toBeNull();
  expect(screen.queryByText("Define by")).toBeNull();
  expect(screen.queryByRole("textbox", { name: /Activity/ })).toBeNull();
  expect(screen.queryByText("How it works")).toBeNull();

  // Gone is not the same as decided, so the panel states what it took, including
  // the collections it will file the zone into, which is the one thing here a user
  // cannot check anywhere else before saving.
  expect(screen.getByText(/Tour du Mont Blanc/)).toBeTruthy();
  expect(await screen.findByText(/Chamonix/)).toBeTruthy();
  expect(screen.queryByText(/Somewhere else/)).toBeNull();
});

test("an inherited create persists the itinerary's organization and collections", async () => {
  itineraryCollections.current = [{ has_itinerary: true, id: "col-chamonix", name: "Chamonix" }];
  setup({ activeItinerary: openItinerary(), inheritItinerary: true, reachability: true });
  await screen.findByText(/Chamonix/);

  dispatch.mockClear();
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Create zone" }));
  });

  const creates = dispatch.mock.calls.filter((call) => call[0] === "studio.zone.create");
  expect(creates).toHaveLength(1);
  const payload = creates[0]?.[1] as {
    collectionIds?: string[];
    organizationId?: string;
    source: { activity: string };
  };
  // Not the viewer's default org: the itinerary's. Filing the zone anywhere else is
  // the one mistake in this flow the panel cannot undo afterwards.
  expect(payload.organizationId).toBe("org-alps");
  expect(payload.collectionIds).toEqual(["col-chamonix"]);
  expect(payload.source.activity).toBe("hiking-and-trail");
});

test("a create inside a PERSONAL itinerary stays personal rather than taking the default organization", async () => {
  // A personal itinerary belongs to no organization, and the zone drawn inside it
  // inherits exactly that: the create says no organization at all.
  itineraryCollections.current = [];
  setup({
    activeItinerary: { ...openItinerary(), organization_id: null },
    inheritItinerary: true,
    reachability: true,
  });

  dispatch.mockClear();
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Create zone" }));
  });

  const creates = dispatch.mock.calls.filter((call) => call[0] === "studio.zone.create");
  expect(creates).toHaveLength(1);
  expect(creates[0]?.[1]).toHaveProperty("organizationId", undefined);
});

test("a create begun from the sidenav asks for all three even with an itinerary open", () => {
  const { container } = setup({
    activeItinerary: openItinerary(),
    inheritItinerary: false,
    reachability: true,
  });

  // The sidenav entry is reachable with no itinerary open at all, so one happening to
  // be loaded is not a decision the user made about this zone.
  expect(container.querySelector("[data-org-select='true']")).not.toBeNull();
  expect(container.querySelector("[data-collections-mode]")).not.toBeNull();
  expect(screen.queryByText(/Tour du Mont Blanc/)).toBeNull();
});

/**
 * The binding. The machine behind the form is `ZoneFormEngine` in `@mountaya/studio/engines`, and
 * its own suite holds the seeding, the debounce, the name it follows and the save routes. What
 * the cases below assert is what only the binding can get wrong: that the host's seams reach the
 * engine, that a render never shows another store's zone, that React's double mount asks once,
 * and that a server render answers.
 */

/** The tool a reachability preview is asked through. */
const PREVIEW = "studio.zone.reachabilityPreview";

/** previews is the input of every preview the form asked for, in order. */
const previews = (): unknown[] =>
  dispatch.mock.calls.filter((call) => call[0] === PREVIEW).map((call) => call[1]);

/** reachabilityStore is a store seeded the way the map's "Reachability from here" seeds it. */
const reachabilityStore = (): UiStoreApi => {
  const ui = createUiStore();
  ui.getState().resetZoneCreate({
    inheritItinerary: false,
    method: "reachability",
    origin: [6, 45],
  });

  return ui;
};

/**
 * formTree is the form under the providers a host mounts it in, over `ui`, with the ids a host
 * may pin on its seams or on its tool context.
 */
const formTree = (ui: UiStoreApi, ids: { context?: StudioIds; seams?: StudioIds } = {}) =>
  withClient(
    <MountayaElementsProvider language="en" translations={elementTranslations}>
      <MantineProvider>
        <StudioProvider
          behavior={ids.seams === undefined ? undefined : { seams: { ids: ids.seams } }}
          data={{
            context: {
              capabilities: new Set<ToolCapability>(["authenticated", "editor"]),
              ids: ids.context,
              viewer: createStaticViewer({ getUserId: () => viewerState.userId }),
            },
            store: ui,
          }}
        >
          <ZoneForm />
        </StudioProvider>
      </MantineProvider>
    </MountayaElementsProvider>,
  );

/** The id a Create and draw armed the engine under. */
const armedZoneId = (): unknown =>
  (
    dispatch.mock.calls.find((call) => call[0] === "studio.zone.editBegin")?.[1] as {
      zoneId?: string;
    }
  )?.zoneId;

test("Create and draw mints the zone's id through the host's ids seam", () => {
  // A host pins ids for a replay or a server-side frame render, and the id of a zone about to be
  // drawn is one of them: minted by the runtime's own generator, it would differ on every run.
  render(formTree(createUiStore(), { seams: sequentialStudioIds("zone") }));

  fireEvent.click(screen.getByRole("button", { name: "Create and draw on map" }));

  expect(armedZoneId()).toBe("zone-1");
});

test("the tool context's ids win over the host's seam, as they do for a handler", () => {
  render(
    formTree(createUiStore(), {
      context: sequentialStudioIds("context"),
      seams: sequentialStudioIds("seam"),
    }),
  );

  fireEvent.click(screen.getByRole("button", { name: "Create and draw on map" }));

  expect(armedZoneId()).toBe("context-1");
});

test("budget edits inside the debounce ask for one preview, for the last budget typed", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  render(formTree(reachabilityStore()));
  dispatch.mockClear();

  act(() => {
    setBudget("6");
  });
  await act(() => vi.advanceTimersByTimeAsync(599));
  act(() => {
    setBudget("7");
  });
  await act(() => vi.advanceTimersByTimeAsync(599));

  expect(previews()).toHaveLength(0);

  await act(() => vi.advanceTimersByTimeAsync(1));

  expect(previews()).toEqual([expect.objectContaining({ ranges: [7000] })]);
});

test("a preview's answer for a budget that has moved on is not shown", async () => {
  // The first preview is slow and fails; the budget moves and its preview succeeds. The slow
  // failure lands last, about a query nobody is looking at, and must not block the create.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  render(formTree(reachabilityStore()));

  let settleSlow: (result: ToolResult) => void = () => {};
  const slow = new Promise<ToolResult>((resolve) => {
    settleSlow = resolve;
  });
  let asked = 0;
  dispatch.mockImplementation(async (tool) => {
    if (tool !== PREVIEW) {
      return { ok: true, summary: "" };
    }

    asked += 1;

    return asked === 1 ? slow : { ok: true, summary: "" };
  });

  await act(async () => {
    setBudget("6");
    await vi.runOnlyPendingTimersAsync();
  });
  await act(async () => {
    setBudget("7");
    await vi.runOnlyPendingTimersAsync();
  });
  expect(asked).toBe(2);

  await act(async () => {
    settleSlow({ code: "invalid-input", detail: "No routable way.", error: "x", ok: false });
    await Promise.resolve();
  });

  expect(screen.queryByText("No routable way.")).toBeNull();
  expect((screen.getByRole("button", { name: "Create zone" }) as HTMLButtonElement).disabled).toBe(
    false,
  );
});

test("the render that carries another store shows that store's zone, never the previous one's", () => {
  // A store is the form's question: the fields answer for the zone it binds. The commit that
  // carries a replaced store must already answer for it.
  const first = createUiStore();
  first.getState().setActiveZone(savedZone());
  const second = createUiStore();
  second.getState().setActiveZone(savedZone({ id: "zone-2", name: "North face" }));

  const committed: string[] = [];
  const profiled = (ui: UiStoreApi) => (
    <Profiler id="zone-form" onRender={() => committed.push(nameField().value)}>
      {formTree(ui)}
    </Profiler>
  );

  const view = render(profiled(first));
  expect(nameField().value).toBe("Col closure");

  const from = committed.length;
  view.rerender(profiled(second));

  expect(committed.slice(from)).not.toContain("Col closure");
  expect(nameField().value).toBe("North face");
});

test("the commit that carries another store is read before the engine is configured, and shows that store's zone", () => {
  // The frame between the props and the engine's configure, read through the shared probe
  // (`test/commitFrames.tsx`): the binding configures in a passive effect, so the fields of
  // this commit are the binding's to answer, with the engine it built for the store in hand.
  const first = createUiStore();
  first.getState().setActiveZone(savedZone());
  const second = createUiStore();
  second.getState().setActiveZone(savedZone({ id: "zone-2", name: "North face" }));

  const commits = recordCommits(() => nameField().value);
  const framed = (ui: UiStoreApi) => (
    <>
      {formTree(ui)}
      <commits.Probe />
    </>
  );

  const view = render(framed(first));
  expect(commits.frames).toEqual(["Col closure"]);

  commits.frames.length = 0;
  view.rerender(framed(second));

  expect(commits.frames).toEqual(["North face"]);
});

test("what the host resolves after the form opened still reaches the engine", async () => {
  // The engine is configured after every render. The itinerary's collections are a read through
  // the transport and land after the form opened: a binding that configured once would create
  // the zone outside them.
  const ui = createUiStore();
  ui.getState().setActiveItinerary(openItinerary());
  ui.getState().resetZoneCreate({
    inheritItinerary: true,
    method: "reachability",
    origin: [6, 45],
  });
  itineraryCollections.current = [{ has_itinerary: true, id: "col-late", name: "Alps" }];
  render(formTree(ui));
  await screen.findByText(/Alps/);

  dispatch.mockClear();
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Create zone" }));
  });

  expect(dispatch).toHaveBeenCalledWith(
    "studio.zone.create",
    expect.objectContaining({ collectionIds: ["col-late"], organizationId: "org-alps" }),
  );
});

test("subscribes its engine once across re-renders", () => {
  // A fresh subscribe per render would park and resume the engine on every one, which drops the
  // preview waiting on the debounce each time.
  const subscribe = vi.spyOn(ZoneFormEngine.prototype, "subscribe");
  const ui = reachabilityStore();
  const view = render(formTree(ui));

  for (let rendered = 0; rendered < 5; rendered += 1) {
    view.rerender(formTree(ui));
  }

  expect(subscribe).toHaveBeenCalledTimes(1);
  subscribe.mockRestore();
});

test("React's double mount parks and resumes the engine, and one preview is asked for", async () => {
  // `reactStrictMode` is the root-level StrictMode, the one that replays effects: mount,
  // unmount, mount again.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const subscribe = vi.spyOn(ZoneFormEngine.prototype, "subscribe");
  dispatch.mockClear();

  render(formTree(reachabilityStore()), { reactStrictMode: true });
  await act(() => vi.advanceTimersByTimeAsync(2_000));

  expect(subscribe).toHaveBeenCalledTimes(2);
  expect(previews()).toHaveLength(1);
  expect(nameField().value).toBe("5 km by hiking");
  subscribe.mockRestore();
});

test("a server render shows the bound zone's fields, and asks for nothing", () => {
  // Nothing subscribes on a server and no effect runs, so the fields must be seeded by the
  // read itself.
  const ui = createUiStore();
  ui.getState().setActiveZone(savedZone());
  dispatch.mockClear();

  const html = renderToString(formTree(ui));

  expect(html).toContain('value="Col closure"');
  expect(html).toContain("Saved closure");
  expect(dispatch).not.toHaveBeenCalled();
});

test("a create's failed preview is not shown on a saved zone opened after it", async () => {
  // A drawn zone asks for no preview, so nothing after the bind would answer the failure away:
  // it would sit over a zone it says nothing about.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const ui = reachabilityStore();
  render(formTree(ui));
  dispatch.mockImplementation(async (tool) =>
    tool === PREVIEW
      ? { code: "invalid-input", detail: "No routable way.", error: "x", ok: false }
      : { ok: true, summary: "" },
  );

  await act(async () => {
    setBudget("6");
    await vi.runOnlyPendingTimersAsync();
  });
  expect(screen.getByText("No routable way.")).toBeTruthy();

  act(() => {
    ui.getState().setActiveZone(savedZone());
  });

  expect(nameField().value).toBe("Col closure");
  expect(screen.queryByText("No routable way.")).toBeNull();
});

test("a refused save is not shown on another zone opened after it", async () => {
  const conflict = "Another zone already has this name. Choose a different one.";
  const ui = createUiStore();
  ui.getState().setActiveZone(savedZone());
  render(formTree(ui));
  dispatch.mockImplementation(async (tool) =>
    tool === "studio.zone.update"
      ? { code: "conflict", error: "update zone: name taken", ok: false }
      : { ok: true, summary: "" },
  );
  fireEvent.change(nameField(), { target: { value: "Couloir Nord" } });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Save zone" }));
  });
  expect(screen.getByText(conflict)).toBeTruthy();

  act(() => {
    ui.getState().setActiveZone(savedZone({ id: "zone-2", name: "North face" }));
  });

  expect(nameField().value).toBe("North face");
  expect(screen.queryByText(conflict)).toBeNull();
});

test("an ids seam the host hands over after the form mounted mints the next zone's id", () => {
  // A handler reads the seam per dispatch, so a host that swaps it mid-life gets its handlers on
  // the new one. The form mints through the same seam, and must not keep the one it mounted with.
  const ui = createUiStore();
  const view = render(formTree(ui));
  view.rerender(formTree(ui, { seams: sequentialStudioIds("zone") }));

  fireEvent.click(screen.getByRole("button", { name: "Create and draw on map" }));

  expect(armedZoneId()).toBe("zone-1");
});

test("a tool context that names its ids after the form mounted is read the same way", () => {
  const ui = createUiStore();
  const view = render(formTree(ui, { seams: sequentialStudioIds("seam") }));
  view.rerender(
    formTree(ui, { context: sequentialStudioIds("context"), seams: sequentialStudioIds("seam") }),
  );

  fireEvent.click(screen.getByRole("button", { name: "Create and draw on map" }));

  expect(armedZoneId()).toBe("context-1");
});

test("a refused origin pick shows its reason above the footer, and the next pick clears it", async () => {
  // A pick is refused when the reader may not edit, and while an edit is armed. The engine keeps
  // the refusal for the form it was asked on, and the form words it where every other failure
  // of the panel reads.
  setup({ reachability: true });
  act(() => {
    store
      .getState()
      .resetZoneCreate({ inheritItinerary: false, method: "reachability", origin: null });
  });
  dispatch.mockImplementation(async (tool) =>
    tool === "studio.zone.beginOriginPick"
      ? { code: "capability-denied", error: "capability denied: editor", ok: false }
      : { ok: true, summary: "" },
  );

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Set on map" }));
  });

  expect(screen.getByText("You don't have access to this action.")).toBeTruthy();
  expect(screen.queryByText("capability denied: editor")).toBeNull();

  // The next pick is another question: its refusal leaves while it is asked, and it lands.
  dispatch.mockImplementation(async () => ({ ok: true, summary: "" }));
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Set on map" }));
  });

  expect(screen.queryByText("You don't have access to this action.")).toBeNull();
});

test("a refused draw shows its reason above the footer, with the server's sentence where it gave one", async () => {
  // Create and draw arms the map through the bus, which refuses it while a collaborator holds
  // the zone or another edit is armed. Nothing arms, so the form stays on its first step and
  // says why.
  setup();
  dispatch.mockImplementation(async (tool) =>
    tool === "studio.zone.editBegin"
      ? {
          code: "collab-locked",
          detail: "Ada is reshaping this zone.",
          error: "collab-locked: peer-1",
          ok: false,
        }
      : { ok: true, summary: "" },
  );

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Create and draw on map" }));
  });

  expect(screen.getByText("Ada is reshaping this zone.")).toBeTruthy();
  expect(screen.queryByText("collab-locked: peer-1")).toBeNull();
  expect(screen.getByRole("button", { name: "Create and draw on map" })).toBeTruthy();
});

/** backsDispatched counts the `studio.sidenav.back` the form sent. */
const backsDispatched = (): number =>
  dispatch.mock.calls.filter(([tool]) => tool === "studio.sidenav.back").length;

test("Escape over a bound zone routes back through studio.sidenav.back, the path that asks about a reshape", () => {
  // The editing keyboard leaves the press to the zone's surface while a saved zone is bound,
  // so a host that mounts the form alone has a taker for it.
  setup({ activeZone: savedZone() });

  fireEvent.keyDown(window, { key: "Escape" });

  expect(dispatch).toHaveBeenCalledWith("studio.sidenav.back", {});
  expect(backsDispatched()).toBe(1);
});

test("Escape over a create routes nowhere: the draw's own cancel is the taker", () => {
  setup();

  fireEvent.keyDown(window, { key: "Escape" });

  expect(backsDispatched()).toBe(0);
});

test("Escape waits for a segment edit or a waypoint session armed behind the bound zone, read when the key lands", () => {
  // The edit is the nearer thing: the editing keyboard cancels it on this press, and the same
  // press must not also route the panel back. Armed with no render of the form in between.
  setup({ activeZone: savedZone() });

  store.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-1" });
  fireEvent.keyDown(window, { key: "Escape" });
  expect(backsDispatched()).toBe(0);

  store.getState().cancelSegmentEdit();
  fireEvent.keyDown(window, { key: "Escape" });
  expect(backsDispatched()).toBe(1);
});

test("Escape is withheld while the co-pilot drives, and taken again once the run ends", () => {
  // The lock the form's fields read: a press must not tear the run's edit down mid-run.
  setup({ activeZone: savedZone() });

  act(() => {
    store.getState().setAgentDriving(true);
  });
  fireEvent.keyDown(window, { key: "Escape" });
  expect(backsDispatched()).toBe(0);

  act(() => {
    store.getState().setAgentDriving(false);
  });
  fireEvent.keyDown(window, { key: "Escape" });
  expect(backsDispatched()).toBe(1);
});

test("a zone that leaves the panel takes its Escape with it", () => {
  setup({ activeZone: savedZone() });

  act(() => {
    store.getState().setActiveZone(null);
  });
  fireEvent.keyDown(window, { key: "Escape" });

  expect(backsDispatched()).toBe(0);
});

/** The confirm of the host's gate, held for the dispatch a case stands in for the handler. */
const reshapeConfirmGate: { confirm: ConfirmGate["confirm"] | null } = { confirm: null };

/** ReshapeConfirmBeside mounts the host's confirm gate beside the form and draws its prompt. */
const ReshapeConfirmBeside = () => {
  const gate = useConfirmGate();
  reshapeConfirmGate.confirm = gate.confirm;

  return gate.modal;
};

test("Escape pressed inside the confirm the back raised dismisses it, and the form asks nothing again", async () => {
  // What the studio's handler does over an armed reshape: it asks before it tears the edit
  // down. The prompt is a dialog that closes on Escape, and the form hears the same press on
  // the window: a second dispatch would raise the prompt the reader has just dismissed.
  let asked = 0;
  dispatch.mockImplementation(async (tool) => {
    if (tool !== "studio.sidenav.back") {
      return { ok: true, summary: "" };
    }

    asked += 1;
    const approved = await reshapeConfirmGate.confirm?.({
      cancelLabel: "editor.unsavedEdits.continue",
      confirmLabel: "editor.unsavedEdits.discard",
      description: "",
      descriptionLabel: "editor.unsavedEdits.body",
      input: {},
      name: "studio.sidenav.back",
      titleLabel: "editor.unsavedEdits.title",
    });

    return approved === false
      ? { code: "confirmation-denied", error: "declined", ok: false }
      : { ok: true, summary: "" };
  });
  setup({ activeZone: savedZone(), beside: <ReshapeConfirmBeside /> });

  fireEvent.keyDown(window, { key: "Escape" });
  await act(async () => {});
  expect(asked).toBe(1);

  // The reader dismisses the prompt with the key every dialog closes on.
  fireEvent.keyDown(await screen.findByRole("dialog"), { key: "Escape" });
  await act(async () => {});
  await act(async () => {});

  expect(asked).toBe(1);
});

test.each([
  ["an element with the dialog role", <div key="prompt" role="dialog" />],
  ["an element with the alertdialog role", <div key="prompt" role="alertdialog" />],
  ["a native dialog", <dialog key="prompt" open />],
])("Escape pressed inside a prompt of the host's own, %s, is left to it", (_kind, prompt) => {
  setup({
    activeZone: savedZone(),
    beside: (
      <>
        <button type="button">Outside every prompt</button>
        <div data-testid="host-prompt">{prompt}</div>
      </>
    ),
  });
  const inside = screen.getByTestId("host-prompt").firstElementChild;

  fireEvent.keyDown(inside ?? window, { key: "Escape" });
  expect(inside).not.toBeNull();
  expect(backsDispatched()).toBe(0);

  // A press anywhere else is still the form's.
  fireEvent.keyDown(screen.getByRole("button", { name: "Outside every prompt" }), {
    key: "Escape",
  });
  expect(backsDispatched()).toBe(1);
});

test("Escape that closes an open list of a saved computed zone is the list's, and the next is the form's", () => {
  const computed: Zone = {
    ...savedZone(),
    source: {
      activity: "hiking-and-trail",
      kind: "isochrones",
      location: [6, 45],
      range: 1800,
      range_type: "time",
    },
  };
  const { container } = setup({ activeZone: computed });
  act(() => {
    store
      .getState()
      .resetZoneCreate({ inheritItinerary: false, method: "reachability", origin: [6, 45] });
  });
  const activity = container.querySelector<HTMLInputElement>('input[aria-haspopup="listbox"]');
  if (activity === null) {
    throw new Error("the computed zone drew no activity list");
  }
  act(() => {
    activity.focus();
  });
  fireEvent.keyDown(activity, { code: "ArrowDown", key: "ArrowDown" });
  expect(activity.getAttribute("aria-expanded")).toBe("true");

  fireEvent.keyDown(activity, { key: "Escape" });

  expect(activity.getAttribute("aria-expanded")).toBe("false");
  expect(backsDispatched()).toBe(0);

  fireEvent.keyDown(activity, { key: "Escape" });
  expect(backsDispatched()).toBe(1);
});

test("Escape pressed inside a dialog drawn in a shadow root is left to it, though the window hears its host", () => {
  // A studio drawn inside a shadow root keeps its surfaces inside that root, and a listener on
  // the window reads the root's host as the press's target: the dialog is on the composed path.
  setup({ activeZone: savedZone(), beside: <div data-testid="shadow-host" /> });
  const root = screen.getByTestId("shadow-host").attachShadow({ mode: "open" });
  const prompt = document.createElement("div");
  prompt.setAttribute("role", "dialog");
  root.append(prompt);

  prompt.dispatchEvent(
    new KeyboardEvent("keydown", { bubbles: true, composed: true, key: "Escape" }),
  );

  expect(backsDispatched()).toBe(0);
});

test("Escape on an item of an open menu beside the form closes the menu, and the next is the form's", async () => {
  // A menu's dropdown holds focus and states no trigger on the press's path; it closes on the
  // key without preventing its default.
  const closed = vi.fn();
  setup({
    activeZone: savedZone(),
    beside: (
      <Menu defaultOpened onClose={closed}>
        <Menu.Target>
          <button type="button">Zone actions</button>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Item>Duplicate</Menu.Item>
        </Menu.Dropdown>
      </Menu>
    ),
  });
  const item = await screen.findByRole("menuitem", { name: "Duplicate" });
  act(() => {
    item.focus();
  });

  fireEvent.keyDown(item, { key: "Escape" });

  expect(closed).toHaveBeenCalledTimes(1);
  expect(backsDispatched()).toBe(0);

  fireEvent.keyDown(window, { key: "Escape" });
  expect(backsDispatched()).toBe(1);
});

test("an armed reshape names undo and redo above Save, each while its side of the history holds a step", () => {
  const zone = savedZone();
  setup({ activeZone: zone });
  arm({
    intent: "edit",
    level: zone.level,
    mode: zone.mode,
    seedGeometry: polygon,
    zoneId: zone.id,
  });

  // The test runner's user agent is no Apple one, so the chords read Ctrl.
  const named = () =>
    [...screen.getByRole("group", { name: "Keyboard shortcuts" }).querySelectorAll("kbd")].map(
      (key) => key.textContent,
    );
  // A fresh reshape has taken no step, so neither way through the history is named.
  expect(named()).not.toContain("Ctrl+Z");
  expect(named()).not.toContain("Ctrl+Y");

  act(() => {
    store.getState().pushZoneDraft(reshapedPolygon);
  });
  expect(named()).toContain("Ctrl+Z");
  expect(named()).not.toContain("Ctrl+Y");

  act(() => {
    store.getState().undoZoneDraft();
  });
  expect(named()).not.toContain("Ctrl+Z");
  expect(named()).toContain("Ctrl+Y");

  // The line sits right above the one button, which has no lesser verbs beside it.
  const hint = screen.getByRole("group", { name: "Keyboard shortcuts" });
  const save = screen.getByRole("button", { name: "Save zone" });
  expect(hint.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Redo" })).toBeNull();
});

test("Escape over a saved zone is named as going back", () => {
  const zone = savedZone();
  setup({ activeZone: zone });
  arm({
    intent: "edit",
    level: zone.level,
    mode: zone.mode,
    seedGeometry: polygon,
    zoneId: zone.id,
  });

  expect(screen.getByRole("group", { name: "Keyboard shortcuts" }).textContent).toContain(
    "Esc Back",
  );
});

// The refusals the API answers a zone whose outline it cannot store, as the bus hands them to
// the form: its sentence in `detail`, and narration in `error` that no reader is shown. The
// first two are about the outline the reader drew, the last about the source an area is
// computed from.
const outlineRefusals = [
  [
    "crosses itself",
    {
      code: "invalid-input",
      detail: "Le contour de la zone se croise ou est invalide",
      error: "postZone: 400 VALIDATION_FAILED",
      ok: false,
    },
  ],
  [
    "is too intricate",
    {
      code: "invalid-input",
      detail: "Le contour de la zone est trop complexe pour être enregistré\u00a0: simplifiez-le",
      error: "postZone: 400 VALIDATION_FAILED",
      ok: false,
    },
  ],
] as const;
const sourceRefusal = {
  code: "invalid-input",
  detail:
    "La surface calculée à partir de cette source ne peut pas être enregistrée comme zone\u00a0: modifiez son lieu ou sa portée, ou dessinez la zone",
  error: "zone source refused: postZone: 400 VALIDATION_FAILED",
  ok: false,
} as const;

/** before reports whether `first` comes before `second` in the document. */
const before = (first: Node, second: Node): boolean =>
  (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

test.each(outlineRefusals)(
  "an outline that %s, refused on a create, reads the API's sentence where a failed save reads",
  async (_what, outlineRefusal) => {
    setup();
    arm({ intent: "create", level: "danger", mode: "polygon", zoneId: "draft-1" });
    fireEvent.change(nameField(), { target: { value: "Avalanche couloir" } });
    act(() => {
      store.getState().pushZoneDraft(polygon);
    });
    dispatch.mockImplementation(async (tool) =>
      tool === "studio.zone.editCommit" ? outlineRefusal : { ok: true, summary: "" },
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Create zone" }));
    });

    // The API's sentence as it wrote it, in the reader's language, and never a line of the
    // studio's own for the code. It sits above the action, below the fields that describe the zone.
    const sentence = screen.getByText(outlineRefusal.detail, asWritten);
    expect(before(nameField(), sentence)).toBe(true);
    expect(before(sentence, screen.getByRole("button", { name: "Create zone" }))).toBe(true);
    expect(screen.queryByText(outlineRefusal.error)).toBeNull();
    expect(
      screen.queryByText("Some details are invalid. Check the fields and try again."),
    ).toBeNull();
  },
);

test.each(outlineRefusals)(
  "an outline that %s, refused on a reshape, reads the API's sentence where a failed save reads",
  async (_what, outlineRefusal) => {
    const zone = savedZone();
    setup({ activeZone: zone });
    arm({
      intent: "edit",
      level: zone.level,
      mode: zone.mode,
      seedGeometry: polygon,
      zoneId: zone.id,
    });
    act(() => {
      store.getState().pushZoneDraft(reshapedPolygon);
    });
    dispatch.mockImplementation(async (tool) =>
      tool === "studio.zone.editCommit" ? outlineRefusal : { ok: true, summary: "" },
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save zone" }));
    });

    const sentence = screen.getByText(outlineRefusal.detail, asWritten);
    expect(before(nameField(), sentence)).toBe(true);
    expect(before(sentence, screen.getByRole("button", { name: "Save zone" }))).toBe(true);
    expect(screen.queryByText(outlineRefusal.error)).toBeNull();
    expect(
      screen.queryByText("Some details are invalid. Check the fields and try again."),
    ).toBeNull();
  },
);

test("a source the API refuses on a create reads its sentence at the source's fields, and no failed save", async () => {
  setup({ reachability: true });
  dispatch.mockImplementation(async (tool) =>
    tool === "studio.zone.create" ? sourceRefusal : { ok: true, summary: "" },
  );

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Create zone" }));
  });

  // Under the query the reader changes to answer it, and above the name: the location and the
  // range are what the sentence asks them to change.
  const sentences = screen.getAllByText(sourceRefusal.detail, asWritten);
  expect(sentences).toHaveLength(1);
  const [sentence] = sentences;
  if (sentence === undefined) {
    throw new Error("the refusal is not on screen");
  }
  expect(before(screen.getByRole("textbox", { name: /Within/ }), sentence)).toBe(true);
  expect(before(sentence, nameField())).toBe(true);
  expect(screen.queryByText(sourceRefusal.error)).toBeNull();
  expect(
    screen.queryByText("Some details are invalid. Check the fields and try again."),
  ).toBeNull();

  // A new budget is another query: the refusal of the last one leaves.
  await act(async () => {
    setBudget("60");
  });
  expect(screen.queryByText(sourceRefusal.detail, asWritten)).toBeNull();
});

test("a source the API refuses on an update reads its sentence at the source's fields", async () => {
  setup({
    activeZone: {
      ...savedZone(),
      source: {
        activity: "hiking-and-trail",
        kind: "isochrones",
        location: [6, 45],
        range: 1800,
        range_type: "time",
      },
    },
  });
  // openForEdit seeds the authoring origin from the stored query; the panel is rendered
  // directly here, so seed it the way that tool would.
  act(() => {
    store
      .getState()
      .resetZoneCreate({ inheritItinerary: false, method: "reachability", origin: [6, 45] });
  });
  dispatch.mockImplementation(async (tool) =>
    tool === "studio.zone.update" ? sourceRefusal : { ok: true, summary: "" },
  );

  await act(async () => {
    setBudget("60");
  });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Save zone" }));
  });

  const sentence = screen.getByText(sourceRefusal.detail, asWritten);
  expect(before(screen.getByRole("textbox", { name: /Within/ }), sentence)).toBe(true);
  expect(before(sentence, nameField())).toBe(true);
});
