// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { EmbedElement, Itinerary, ToolResult } from "@mountaya/studio";

import { studioCopy, studioTranslations } from "../../../test/studioLanguages.js";
import { StudioNotifyProvider } from "../../headless/providers/notify.js";
import { StudioProvider } from "../../headless/providers/studio.js";

/**
 * EmbedGeneralSection is what an embed shows and who may embed it. These tests pin what the
 * section holds for each target and each element: over an itinerary its visibility, flipped
 * behind an acknowledgement, and for the hosted map the collection to frame it in; over a
 * collection, the itinerary a table lists, which is the wizard's answer to a table being of one
 * itinerary.
 */

// The vitest config leaves `globals` off, so cleanup is registered explicitly.
afterEach(cleanup);

/** The verbs the section dispatched, and what a case has the update answer. */
const bus = vi.hoisted(() => ({
  answer: { ok: true, summary: "" } as unknown,
  sent: [] as [string, unknown][],
}));

vi.mock("../../headless/hooks/useStudioDispatch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useStudioDispatch.js")>()),
  useStudioDispatch: () => ({
    dispatch: async (name: string, input: unknown): Promise<ToolResult<undefined>> => {
      bus.sent.push([name, input]);

      return bus.answer as ToolResult<undefined>;
    },
    pending: false,
  }),
}));

/** Whether the reader may edit the itinerary, as a case states it. */
const grant = vi.hoisted(() => ({ editable: true, owners: [] as unknown[] }));

vi.mock("../../itinerary/hooks/useItineraryEditable.js", () => ({
  useItineraryEditable: (owner: unknown) => {
    grant.owners.push(owner);

    return grant.editable;
  },
}));

/** The collections that hold the itinerary, and what each read of them was asked. */
const holding = vi.hoisted(() => ({
  asked: [] as { readonly enabled: boolean | undefined; readonly filter: unknown }[],
  collections: [] as { readonly id: string; readonly name: string }[],
  isLoading: false,
}));

vi.mock("@mountaya/client-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/client-react")>()),
  useCollections: (filter: unknown, options?: { readonly enabled?: boolean }) => {
    holding.asked.push({ enabled: options?.enabled, filter });

    return {
      data: holding.isLoading ? undefined : holding.collections,
      fetchNextPage: async () => undefined,
      hasNextPage: false,
      isError: false,
      isFetchingNextPage: false,
      isLoading: holding.isLoading,
    };
  },
}));

const { EmbedGeneralSection } = await import("./EmbedGeneralSection.js");

/** The host's toasts, which is where a refusal reaches a reader behind a full-screen dialog. */
const notify = { error: vi.fn(), success: vi.fn(), warning: vi.fn() };

// Mantine reads matchMedia; happy-dom omits it.
beforeEach(() => {
  bus.answer = { ok: true, summary: "" };
  bus.sent = [];
  grant.editable = true;
  grant.owners = [];
  holding.asked = [];
  holding.collections = [];
  holding.isLoading = false;
  notify.error.mockClear();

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

afterEach(() => vi.unstubAllGlobals());

/** An itinerary of a collection's listing, as far as the picker reads one. */
const itinerary = (id: string, name: string): Itinerary => ({ id, name }) as Itinerary;

const DAYS = [itinerary("itin-1", "Day one"), itinerary("itin-2", "Day two")];

interface SectionOptions {
  readonly collectionId?: string | null;
  readonly element?: EmbedElement;
  readonly isPrivate?: boolean;
  readonly itineraries?: readonly Itinerary[];
  readonly itinerariesPending?: boolean;
  /** The itinerary the wizard was opened on, or "collection" where it was opened on one. */
  readonly itineraryId?: string | "collection";
  readonly language?: "en" | "fr";
  readonly onCollectionIdChange?: (collectionId: string | null) => void;
  readonly onTableItineraryIdChange?: (itineraryId: string) => void;
  readonly tableItineraryId?: string | null;
}

const renderSection = ({
  collectionId = null,
  element = "map",
  isPrivate = false,
  itineraries = [],
  itinerariesPending = false,
  itineraryId = "itin-1",
  language = "en",
  onCollectionIdChange = vi.fn(),
  onTableItineraryIdChange = vi.fn(),
  tableItineraryId = null,
}: SectionOptions = {}) =>
  render(
    <StudioProvider i18n={{ language, studioTranslations }}>
      <StudioNotifyProvider notify={notify}>
        <MantineProvider env="test">
          <EmbedGeneralSection
            collectionId={collectionId}
            element={element}
            isPrivate={isPrivate}
            itineraries={itineraries}
            itinerariesPending={itinerariesPending}
            itineraryId={itineraryId === "collection" ? undefined : itineraryId}
            onCollectionIdChange={onCollectionIdChange}
            onTableItineraryIdChange={onTableItineraryIdChange}
            organizationId="org-1"
            tableItineraryId={tableItineraryId}
          />
        </MantineProvider>
      </StudioNotifyProvider>
    </StudioProvider>,
  );

const words = studioCopy.en;

/** The picker of the itinerary a table lists, by its placeholder: Mantine doubles a label. */
const itineraryPicker = (language: "en" | "fr" = "en"): HTMLInputElement =>
  screen.getByPlaceholderText(studioCopy[language].embed.itinerary.pickerPlaceholder);

/** The picker of the collection a map's itinerary is framed in. */
const collectionPicker = (): HTMLInputElement =>
  screen.getByPlaceholderText(words.embed.collection.pickerPlaceholder);

test("over an itinerary, the section opens on who may embed it and what it is shown with", () => {
  renderSection();

  expect(
    screen.getByRole("heading", { level: 3, name: words.embed.sections.general }),
  ).toBeTruthy();
  expect(screen.getByText(words.embed.sectionHelp.general)).toBeTruthy();
});

test("over an itinerary, the hosted map holds its visibility and the collection to frame it in", () => {
  renderSection({ element: "map" });

  expect(screen.getByRole("radio", { name: "Private" })).toBeTruthy();
  expect(screen.getByRole("radio", { name: "Public" })).toBeTruthy();
  expect(collectionPicker()).toBeTruthy();
  // No itinerary to choose: the wizard was opened on one.
  expect(screen.queryByPlaceholderText(words.embed.itinerary.pickerPlaceholder)).toBeNull();
});

test.each(["segment-table", "waypoint-table"] as const)(
  "over an itinerary, the %s holds the visibility and offers no collection",
  (element) => {
    renderSection({ element });

    // The visibility decides who may read the itinerary, whatever element reads it.
    expect(screen.getByRole("radio", { name: "Private" })).toBeTruthy();
    // A table lists one itinerary and nothing around it: there is nothing to frame it in.
    expect(screen.queryByPlaceholderText(words.embed.collection.pickerPlaceholder)).toBeNull();
    expect(holding.asked).toEqual([]);
  },
);

test("the visibility control stands where the itinerary does", () => {
  renderSection({ isPrivate: true });

  expect(screen.getByRole("radio", { name: "Private" })).toHaveProperty("checked", true);
  expect(screen.getByRole("radio", { name: "Public" })).toHaveProperty("checked", false);
});

test("the collection picker offers the collections that hold the itinerary, and no other", async () => {
  holding.collections = [
    { id: "col-1", name: "Weekend rides" },
    { id: "col-2", name: "Classics" },
  ];
  renderSection({ itineraryId: "itin-9" });

  // Asked by the itinerary: those are the only collections whose id the embed can render.
  expect(holding.asked.at(-1)).toEqual({ enabled: true, filter: { itinerary_id: "itin-9" } });

  fireEvent.click(collectionPicker());

  expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual([
    "Weekend rides",
    "Classics",
  ]);
});

test("choosing a collection tells the wizard which, and clearing it returns to the itinerary alone", async () => {
  holding.collections = [{ id: "col-1", name: "Weekend rides" }];
  const onCollectionIdChange = vi.fn();
  const { rerender } = renderSection({ onCollectionIdChange });

  fireEvent.click(collectionPicker());
  fireEvent.click(await screen.findByRole("option", { name: "Weekend rides" }));

  expect(onCollectionIdChange.mock.calls.at(-1)?.[0]).toBe("col-1");

  rerender(
    <StudioProvider i18n={{ language: "en", studioTranslations }}>
      <StudioNotifyProvider notify={notify}>
        <MantineProvider env="test">
          <EmbedGeneralSection
            collectionId="col-1"
            element="map"
            isPrivate={false}
            itineraries={[]}
            itinerariesPending={false}
            itineraryId="itin-1"
            onCollectionIdChange={onCollectionIdChange}
            onTableItineraryIdChange={() => {}}
            organizationId="org-1"
            tableItineraryId={null}
          />
        </MantineProvider>
      </StudioNotifyProvider>
    </StudioProvider>,
  );

  expect(collectionPicker().value).toBe("Weekend rides");

  // Clearable: the embed returns to the standalone itinerary.
  const clear = document.querySelector<HTMLButtonElement>(".mantine-InputClearButton-root");
  expect(clear).not.toBeNull();
  fireEvent.click(clear as HTMLButtonElement);

  expect(onCollectionIdChange.mock.calls.at(-1)?.[0]).toBeNull();
});

test("the collection picker waits for its list before it takes a press", () => {
  holding.isLoading = true;
  renderSection();

  expect(collectionPicker().disabled).toBe(true);
});

test("flipping the visibility asks for an acknowledgement, and writes nothing until it is given", async () => {
  renderSection({ itineraryId: "itin-7" });

  fireEvent.click(screen.getByText("Private"));

  // Flipping changes who can embed the itinerary across organizations, so the reader
  // acknowledges the consequence first.
  expect(await screen.findByText(words.privacy.confirm.toPrivate.title)).toBeTruthy();
  const confirm = screen.getByRole("button", { name: words.privacy.confirm.toPrivate.confirm });
  expect(confirm).toHaveProperty("disabled", true);
  expect(bus.sent).toEqual([]);

  fireEvent.click(screen.getByLabelText(words.privacy.confirm.toPrivate.acknowledge));
  fireEvent.click(screen.getByRole("button", { name: words.privacy.confirm.toPrivate.confirm }));

  await waitFor(() =>
    expect(bus.sent).toEqual([
      ["studio.itinerary.update", { isPrivate: true, itineraryId: "itin-7" }],
    ]),
  );
  expect(notify.error).not.toHaveBeenCalled();
});

test("the acknowledgement is worded for the direction of the flip", async () => {
  renderSection({ isPrivate: true });

  fireEvent.click(screen.getByText("Public"));

  expect(await screen.findByText(words.privacy.confirm.toPublic.title)).toBeTruthy();
  expect(screen.queryByText(words.privacy.confirm.toPrivate.title)).toBeNull();
});

test("cancelling the acknowledgement writes nothing", async () => {
  renderSection();

  fireEvent.click(screen.getByText("Private"));
  await screen.findByText(words.privacy.confirm.toPrivate.title);
  fireEvent.click(screen.getByRole("button", { name: words.actions.cancel }));

  await waitFor(() => expect(screen.queryByText(words.privacy.confirm.toPrivate.title)).toBeNull());
  expect(bus.sent).toEqual([]);
});

test("a refused flip says so through the host's toasts", async () => {
  // The dialog closes on the confirmation either way, so a refusal that reported nothing would
  // leave a public itinerary its reader believes private.
  bus.answer = {
    code: "forbidden",
    detail: "Only an admin can change who sees this itinerary.",
    error: "update itinerary: 403",
    ok: false,
  };
  renderSection();

  fireEvent.click(screen.getByText("Private"));
  await screen.findByText(words.privacy.confirm.toPrivate.title);
  fireEvent.click(screen.getByLabelText(words.privacy.confirm.toPrivate.acknowledge));
  fireEvent.click(screen.getByRole("button", { name: words.privacy.confirm.toPrivate.confirm }));

  await waitFor(() =>
    expect(notify.error).toHaveBeenCalledExactlyOnceWith(
      "Only an admin can change who sees this itinerary.",
    ),
  );
});

test("a reader who may not edit the itinerary reads its visibility and cannot flip it", () => {
  grant.editable = false;
  renderSection();

  expect(screen.getByRole("radio", { name: "Private" })).toHaveProperty("disabled", true);

  fireEvent.click(screen.getByText("Private"));

  expect(screen.queryByText(words.privacy.confirm.toPrivate.title)).toBeNull();
  // An embed is an organization's, so the organization's arm of the grant answers.
  expect(grant.owners.at(-1)).toEqual({ createdById: undefined, organizationId: "org-1" });
});

test.each(["segment-table", "waypoint-table"] as const)(
  "over a collection, the %s is told which of the collection's itineraries it lists",
  async (element) => {
    renderSection({
      element,
      itineraries: DAYS,
      itineraryId: "collection",
      tableItineraryId: "itin-1",
    });

    // The section says what there is to choose, since a table is of one itinerary.
    expect(screen.getByText(words.embed.sectionHelp.generalCollection)).toBeTruthy();
    expect(screen.getByText(words.embed.itinerary.pickerDescription)).toBeTruthy();
    // The wizard opens on the collection's first, so the picker is never empty.
    expect(itineraryPicker().value).toBe("Day one");

    fireEvent.click(itineraryPicker());

    // The collection's own itineraries, in the collection's order.
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual([
      "Day one",
      "Day two",
    ]);
  },
);

test("choosing another itinerary of the collection tells the wizard which", async () => {
  const onTableItineraryIdChange = vi.fn();
  renderSection({
    element: "segment-table",
    itineraries: DAYS,
    itineraryId: "collection",
    onTableItineraryIdChange,
    tableItineraryId: "itin-1",
  });

  fireEvent.click(itineraryPicker());
  fireEvent.click(await screen.findByRole("option", { name: "Day two" }));

  expect(onTableItineraryIdChange).toHaveBeenCalledExactlyOnceWith("itin-2");
});

test("the table's itinerary is never emptied: choosing the chosen one changes nothing", async () => {
  const onTableItineraryIdChange = vi.fn();
  renderSection({
    element: "waypoint-table",
    itineraries: DAYS,
    itineraryId: "collection",
    onTableItineraryIdChange,
    tableItineraryId: "itin-2",
  });

  fireEvent.click(itineraryPicker());
  fireEvent.click(await screen.findByRole("option", { name: "Day two" }));

  // A table of no itinerary is no table.
  expect(onTableItineraryIdChange).not.toHaveBeenCalled();
  expect(document.querySelector(".mantine-InputClearButton-root")).toBeNull();
});

test("over a collection, the section holds no visibility and no collection picker", () => {
  renderSection({
    element: "segment-table",
    itineraries: DAYS,
    itineraryId: "collection",
    tableItineraryId: "itin-1",
  });

  // A collection's own privacy is neither flipped nor remarked on here: its update is a full
  // metadata replace, which the collection's own dialog owns, and an organization's key reads
  // its collections whether public or private.
  expect(screen.queryByRole("radio", { name: "Private" })).toBeNull();
  expect(screen.queryByPlaceholderText(words.embed.collection.pickerPlaceholder)).toBeNull();
  expect(screen.queryByText(/private/i)).toBeNull();
  // Nothing asks which collections hold an itinerary: there is no itinerary to ask about.
  expect(holding.asked).toEqual([]);
  expect(grant.owners).toEqual([]);
});

test("the itinerary picker waits for the collection's listing", () => {
  renderSection({
    element: "segment-table",
    itinerariesPending: true,
    itineraryId: "collection",
  });

  expect(itineraryPicker().disabled).toBe(true);
  expect(itineraryPicker().value).toBe("");
});

test("a collection that holds no itinerary offers none, and says so when asked", async () => {
  renderSection({ element: "segment-table", itineraryId: "collection" });

  fireEvent.click(itineraryPicker());
  fireEvent.change(itineraryPicker(), { target: { value: "x" } });

  expect(await screen.findByText(words.embed.itinerary.pickerEmpty)).toBeTruthy();
});

test("in French, the section and its pickers speak French", () => {
  const french = studioCopy.fr.embed;

  renderSection({ language: "fr" });
  expect(screen.getByRole("heading", { level: 3, name: french.sections.general })).toBeTruthy();
  expect(screen.getByText(french.sectionHelp.general)).toBeTruthy();
  expect(screen.getByPlaceholderText(french.collection.pickerPlaceholder)).toBeTruthy();
  cleanup();

  renderSection({
    element: "waypoint-table",
    itineraries: DAYS,
    itineraryId: "collection",
    language: "fr",
    tableItineraryId: "itin-1",
  });
  expect(screen.getByText(french.sectionHelp.generalCollection)).toBeTruthy();
  expect(screen.getByText(french.itinerary.pickerDescription)).toBeTruthy();
  expect(itineraryPicker("fr").value).toBe("Day one");
});
