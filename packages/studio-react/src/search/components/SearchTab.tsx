import { Checkbox, Divider, Group, Paper, ScrollArea, Stack, Text } from "@mantine/core";
import {
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  useCallback,
  useId,
  useMemo,
  useState,
} from "react";

import { dataLanguageFor } from "@mountaya/elements/i18n";
import {
  createSearchViewport,
  type SearchRow,
  type SearchSection,
  type SearchSnapshot,
  type SearchTargetName,
} from "@mountaya/elements/search";
import { useSearch, useSearchKeyboard } from "@mountaya/elements-react";
import { createSearchFetch, type StudioToolContext, type ToolResult } from "@mountaya/studio";
import { failureAlertFor } from "@mountaya/studio/strings";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioDispatchUnsafe } from "../../headless/hooks/useStudioDispatchUnsafe.js";
import { useStudioPreferences } from "../../headless/hooks/useStudioPreferences.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { pressedInComposition } from "../../headless/rules/inputMethod.js";
import { useStudioHostRegistry } from "../../host/providers/hostRegistry.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { EmptyState as SharedEmptyState } from "../../primitives/components/EmptyState.js";
import { iconSizes } from "../../rules/sizing.js";
import { CategoryTabs } from "./CategoryTabs.js";
import { ResultsList, resultOptionId } from "./ResultsList.js";
import { SearchInput } from "./SearchInput.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["failure", "search"] as const;

/**
 * ViewportScopeToggleProps wire the "search in this area only" checkbox to the
 * owner's viewport-scope flag. The owner renders it in the dropdown footer under
 * both the results and the empty state, so the control is always in reach: in
 * the empty state it is the lever the user pulls to broaden beyond the view.
 */
interface ViewportScopeToggleProps {
  onChange: (scoped: boolean) => void;
  scoped: boolean;
}

/**
 * ViewportScopeToggle is the results-dropdown footer checkbox that limits the
 * fan-out to the current viewport (and, while checked, re-runs the search live
 * as the map pans). It is small (xs) and margin-free so it sits flush in the
 * footer, and it dispatches `studio.search.viewportScope.set` through the owner
 * so a human toggle and an agent-issued scope share the bus.
 */
const ViewportScopeToggle = ({ onChange, scoped }: ViewportScopeToggleProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <Checkbox
      checked={scoped}
      label={words.search.viewportScope}
      mb={0}
      mt={0}
      onChange={(event) => onChange(event.currentTarget.checked)}
      size="xs"
    />
  );
};

/**
 * SearchEmptyState is the global "no matches" block rendered when every category
 * settled with zero rows. The owner branches to this in place of the tab strip
 * so the panel never shows a rail of disabled tabs. It composes the shared
 * empty-state block with the search glyph and words.
 */
const SearchEmptyState = () => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <SharedEmptyState
      description={words.search.empty.description}
      icon={<Glyph name="search-empty" size={iconSizes.lg} />}
      title={words.search.empty.title}
    />
  );
};

/**
 * RESULTS_MAX_HEIGHT caps the scrollable results body so a full fan-out scrolls
 * inside the dropdown rather than running off the viewport. Hoisted so the cap is
 * one value across renders.
 */
const RESULTS_MAX_HEIGHT = 360;

/**
 * firstActiveSection picks the active category as the first section that has
 * rows (or is loading / errored). A snapshot of every-empty settled sections
 * returns null so the caller can branch to the global empty state.
 */
const firstActiveSection = (snapshot: SearchSnapshot): SearchTargetName | null => {
  for (const section of snapshot.sections) {
    if (section.state.kind === "loading" || section.state.kind === "error") {
      return section.id;
    }
    if (section.state.kind === "settled" && section.results.length > 0) {
      return section.id;
    }
  }

  return null;
};

/**
 * everySectionEmpty is the predicate for branching to the global empty state.
 * True when every category is settled with zero rows AND nothing is loading or
 * errored AND at least one full round has actually settled: the snapshot is
 * at rest with nothing to show anywhere. The `roundsSettled` gate is what
 * keeps a viewport-empty first round from flashing the empty state in the brief
 * window before the broader second round reseeds the sections to loading.
 */
const everySectionEmpty = (snapshot: SearchSnapshot): boolean =>
  !snapshot.isSearching &&
  snapshot.roundsSettled > 0 &&
  snapshot.sections.every(
    (section) => section.state.kind === "settled" && section.results.length === 0,
  );

/**
 * sectionHasRows is true when the active section has settled with at least one
 * row: the gate the viewport-scope footer renders behind, so the checkbox
 * shows only once there are results to scope.
 */
const sectionHasRows = (section: SearchSection | null): boolean =>
  section?.state.kind === "settled" && section.results.length > 0;

/**
 * nextActiveCategory is the category a new snapshot shows: the one shown before while it still
 * has rows or has not settled, else the first category with rows.
 *
 * A category that settled empty hands over to the first populated one, so the panel never opens
 * on an empty body: its tab is disabled, so no reader picks it either.
 */
const nextActiveCategory = (
  snapshot: SearchSnapshot,
  current: SearchTargetName | null,
): SearchTargetName | null => {
  const candidate = firstActiveSection(snapshot);
  if (!candidate || !current) {
    return candidate;
  }

  const currentSection = snapshot.sections.find((section) => section.id === current);
  const currentEmpty =
    currentSection?.state.kind === "settled" && currentSection.results.length === 0;

  return currentEmpty ? candidate : current;
};

/**
 * useActiveCategory holds the category whose rows the dropdown shows.
 *
 * The category is chosen DURING RENDER by {@link nextActiveCategory}, as the cursor's category
 * is: an effect would paint a snapshot's rows under the category before it for one frame, and
 * the first populated round with no category at all. A reader's pick holds for as long as the
 * rule keeps it. The rule answers the same category for the one it chose, so a render sets the
 * state at most once.
 */
const useActiveCategory = (
  snapshot: SearchSnapshot,
): [SearchTargetName | null, (id: SearchTargetName) => void] => {
  const [held, setHeld] = useState<SearchTargetName | null>(null);

  const id = nextActiveCategory(snapshot, held);
  if (id !== held) {
    setHeld(id);
  }

  return [id, setHeld];
};

/**
 * keepFocusInBox stops a press inside the dropdown from moving focus out of the search box.
 *
 * The dropdown shows while focus is inside the search. An engine that focuses no button on a
 * press would blur the box to nothing, and the dropdown would close under the pointer before the
 * click landed. The click itself is untouched: a tab still switches and the checkbox still flips.
 */
const keepFocusInBox = (event: MouseEvent<HTMLDivElement>): void => {
  event.preventDefault();
};

/** SearchDropdownProps carry what the results dropdown draws. */
interface SearchDropdownProps {
  /** The category whose rows show, or null while none is chosen. */
  readonly activeId: SearchTargetName | null;
  /** The id the listbox carries, which the search box names as the one it controls. */
  readonly listboxId: string;
  readonly onActiveChange: (id: SearchTargetName) => void;
  readonly onRetry: () => void;
  readonly onSelect: (row: SearchRow) => void;
  readonly onViewportScopeChange: (scoped: boolean) => void;
  /** The index of the row the keyboard cursor stands on, or -1 for none. */
  readonly selectedIndex: number;
  readonly snapshot: SearchSnapshot;
  readonly viewportScope: boolean;
}

/**
 * SearchDropdown is the results panel under the search box: the note for a broadened round, the
 * category rail beside the active category's rows or the empty state in their place, and the
 * viewport-scope footer.
 */
const SearchDropdown = ({
  activeId,
  listboxId,
  onActiveChange,
  onRetry,
  onSelect,
  onViewportScopeChange,
  selectedIndex,
  snapshot,
  viewportScope,
}: SearchDropdownProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const activeSection = snapshot.sections.find((section) => section.id === activeId) ?? null;

  const showGlobalEmpty = everySectionEmpty(snapshot);
  // The fallback note is only truthful when the broadened round actually found
  // nearby matches to show; in the empty state its "showing the nearest results"
  // copy would be wrong, so it is suppressed there in favour of the footer checkbox.
  const showBanner = snapshot.fallbackActive && !showGlobalEmpty;
  // The viewport-scope checkbox grounds the footer whenever there are rows to
  // scope OR nothing was found: in the empty state it is the user's lever to
  // broaden the area. It steps aside while the fallback note is showing so the
  // panel does not pair a "showing the nearest results" line with a checkbox that
  // would narrow straight back to the empty view.
  const showFooter = showGlobalEmpty || (sectionHasRows(activeSection) && !snapshot.fallbackActive);

  return (
    // mantine:exempt (see the dropdown class): the panel floats beneath the
    // bar anchored to the prompt row, so its right edge lands flush with the
    // POI button's; a Mantine primitive carries no hook for that anchor.
    <Paper className={"mtya-search-dropdown"} onMouseDown={keepFocusInBox} p="xs" withBorder>
      <Stack>
        {showBanner ? (
          // A calm, dimmed note rather than a warning: broadening the search
          // to nearby matches is informational, not an error, so it reads in
          // the studio's helper-text hue with a soft `info` glyph and no action.
          <Group>
            <Glyph name="info" size={iconSizes.xs} />
            <Text c="dimmed" size="xs">
              {words.search.viewportFallback}
            </Text>
          </Group>
        ) : null}
        {showGlobalEmpty ? (
          <SearchEmptyState />
        ) : (
          <CategoryTabs
            activeId={activeId}
            onActiveChange={onActiveChange}
            sections={snapshot.sections}
          >
            {activeSection ? (
              <ScrollArea.Autosize
                mah={RESULTS_MAX_HEIGHT}
                offsetScrollbars="y"
                scrollbars="y"
                type="hover"
              >
                <ResultsList
                  activeSection={activeSection}
                  listboxId={listboxId}
                  onRetry={onRetry}
                  onSelect={onSelect}
                  selectedIndex={selectedIndex}
                />
              </ScrollArea.Autosize>
            ) : null}
          </CategoryTabs>
        )}
        {showFooter ? (
          <>
            {/* The footer sits below whichever body is shown (results or the
                empty state), so the viewport-scope checkbox is always in the
                same place; a divider grounds it as the panel's footer. */}
            <Divider />
            <ViewportScopeToggle onChange={onViewportScopeChange} scoped={viewportScope} />
          </>
        ) : null}
      </Stack>
    </Paper>
  );
};

/** SearchVerbs are what the search surface asks of the bus. */
interface SearchVerbs {
  /** Activates a picked row, and says a refusal on the shared map alert. */
  readonly activate: (row: SearchRow) => void;
  /** Runs one round of the search through the bus. */
  readonly fetch: ReturnType<typeof createSearchFetch>;
  /** Writes the search box's text. */
  readonly onQueryChange: (next: string) => void;
  /** Limits the search to the area in view, or lifts the limit. */
  readonly onViewportScopeChange: (scoped: boolean) => void;
}

/**
 * useSearchVerbs binds the search surface's writes to the bus, so a keystroke, a scope toggle
 * and a pick take the path the agent's own search takes.
 */
const useSearchVerbs = (): SearchVerbs => {
  const words = useStudioScopedStrings(SECTIONS);
  const { dispatch } = useStudioDispatch();
  const { dispatch: dispatchUnsafe } = useStudioDispatchUnsafe<StudioToolContext>();

  const onQueryChange = useCallback(
    (next: string) => {
      void dispatch("studio.search.query.set", { query: next });
    },
    [dispatch],
  );

  const onViewportScopeChange = useCallback(
    (scoped: boolean) => {
      void dispatch("studio.search.viewportScope.set", { scoped });
    },
    [dispatch],
  );

  // A refused pick is said on the shared map alert: the dropdown closes on a pick, so nothing
  // else is left to hold the sentence. The alert says what failed, the pick, ahead of the
  // refusal's reason.
  const reportRefusal = useCallback(
    (result: ToolResult) => {
      const alert = failureAlertFor(result, words.search.pickFailed, words.failure);
      if (alert !== null) {
        void dispatch("studio.alert.show", alert);
      }
    },
    [dispatch, words.failure, words.search.pickFailed],
  );

  const activate = useCallback(
    (row: SearchRow) => {
      // A row's payload is wider than the activation tool's input in one place: a way's trace
      // is typed as GeoJSON positions, and the tool states longitude and latitude pairs. The
      // bus parses the payload against the tool's own schema, so this one call goes through
      // dispatchUnsafe, and a trace the schema does not take is refused at that boundary
      // where the typed useStudioDispatch beside it would have it narrowed away here.
      //
      // The answer is read, and a bus that rejects is read as a refusal too, so neither a
      // refused pick nor a thrown one passes in silence.
      void dispatchUnsafe("studio.search.selectResult", row.payload).then(reportRefusal, (error) =>
        reportRefusal({
          code: "internal",
          error: error instanceof Error ? error.message : String(error),
          ok: false,
        }),
      );
    },
    [dispatchUnsafe, reportRefusal],
  );

  // Pinned to the dispatch it closes over, for the reason the tab pins its viewport adapter.
  const fetch = useMemo(() => createSearchFetch(dispatch), [dispatch]);

  return { activate, fetch, onQueryChange, onViewportScopeChange };
};

/** SearchReveal is whether the results dropdown shows, with the events that decide it. */
interface SearchReveal {
  /** Closes the dropdown over the query a pick was made on. */
  readonly dismiss: () => void;
  /** Whether a pick closed the dropdown over the query the box holds, with focus still inside. */
  readonly dismissed: boolean;
  /** Hears focus leave a control inside the search root. */
  readonly onBlur: (event: FocusEvent<HTMLDivElement>) => void;
  /** Hears focus arrive at a control inside the search root. */
  readonly onFocus: () => void;
  /** Whether the dropdown shows. */
  readonly open: boolean;
  /** Shows the dropdown again over the query a pick closed it on. */
  readonly reveal: () => void;
}

/**
 * useSearchReveal decides when the results dropdown shows: while focus is inside the search, the
 * query holds text, and no pick has closed the dropdown over that query.
 *
 * A pick closes the dropdown and leaves the query in the box, so the reader refines it without
 * typing it again. The box holds focus through a pick, since a press on a row keeps its default
 * from moving it, and no focus event follows. So a pick is remembered as the query it was made
 * over and never as focus lost: the next query shows the results again, and so does focus that
 * leaves the search and returns. An arrow key in the box shows them again too, through `reveal`,
 * as the combobox pattern has it.
 *
 * A disabled bar shows nothing and forgets its focus. Disabling the box drops focus with no blur
 * to hear, so a bar enabled again shows the results only once focus returns to it.
 */
const useSearchReveal = (query: string, disabled: boolean): SearchReveal => {
  const [focused, setFocused] = useState(false);
  const [pickedOver, setPickedOver] = useState<string | null>(null);

  if (disabled && focused) {
    setFocused(false);
  }

  // A pick holds for the query it was made over and no other. Adjusted during render, as the
  // cursor's category is in the tab: a reader who types on and comes back to the same text has
  // typed since the pick.
  if (pickedOver !== null && pickedOver !== query) {
    setPickedOver(null);
  }

  const dismiss = useCallback(() => setPickedOver(query), [query]);
  const reveal = useCallback(() => setPickedOver(null), []);

  const onFocus = useCallback(() => {
    setFocused(true);
    setPickedOver(null);
  }, []);

  // A blur closes the dropdown only when focus leaves the bar AND its dropdown
  // entirely; tabbing from the input to a chip or a row keeps it open. The
  // relatedTarget is the element receiving focus: when it sits inside the same
  // search root, the dropdown stays.
  //
  // Both are heard on the root, where a focus event of every control inside it arrives: the
  // box, a category tab, the scope checkbox and the retry control alike. Heard on the box
  // alone, focus that moves into the dropdown and then out of the search would close nothing.
  const onBlur = useCallback((event: FocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget;
    if (next instanceof Node && event.currentTarget.contains(next)) {
      return;
    }

    setFocused(false);
  }, []);

  // An empty query, a blur outside the bar and its dropdown, Esc (which clears the query) and a
  // disabled bar all collapse it.
  const shows = focused && !disabled && query.trim().length > 0;
  const dismissed = shows && pickedOver === query;

  return { dismiss, dismissed, onBlur, onFocus, open: shows && !dismissed, reveal };
};

/** BoxKeysOptions are the list's key handler and what decides whether a key reaches it. */
interface BoxKeysOptions extends Pick<SearchReveal, "dismissed" | "open" | "reveal"> {
  /** The keyboard cursor's handler over the rows the list shows. */
  readonly onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
}

/**
 * useBoxKeys answers the search box's key handler: a key acts on the list only while the list
 * shows.
 *
 * With no list drawn, Enter would activate a row the reader cannot see and an arrow would move
 * a cursor nobody is shown. Escape is the box's own key and clears the query either way.
 *
 * An arrow key over a list a pick closed shows it again, as the combobox pattern has it, and
 * moves the cursor nowhere: it stands on the row the pick left it on. A key an input method
 * takes is the input method's, read by {@link pressedInComposition}.
 */
const useBoxKeys = ({
  dismissed,
  onKeyDown,
  open,
  reveal,
}: BoxKeysOptions): ((event: KeyboardEvent<HTMLInputElement>) => void) =>
  useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      if (open || event.key === "Escape") {
        onKeyDown(event);

        return;
      }

      if (pressedInComposition(event.nativeEvent)) {
        return;
      }

      if (dismissed && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
        event.preventDefault();
        reveal();
      }
    },
    [dismissed, onKeyDown, open, reveal],
  );

/**
 * SearchTabProps carry the inert flag the studio threads down while an agent run
 * drives the workspace: the bar stops taking a query, which also keeps the results
 * dropdown shut, so no activation moves the camera or the selection under the run.
 */
interface SearchTabProps {
  /** Whether the bar takes no query and shows no results, as while an agent run drives. */
  readonly disabled?: boolean | undefined;
}

/**
 * SearchTab is the studio's search surface. It is the surface a visitor lands
 * on, and the only place a human-clicked result is activated outside of the
 * agent thread surface: every activation flows through `studio.search.*` so
 * the bus stays the single mutation entry point a human and the agent share.
 *
 * The composition root pairs a control-skinned search bar with an inline results
 * dropdown that opens in normal flow directly below the bar (not a portal) when
 * the bar is focused and the query is non-empty. A pick closes it and keeps the
 * query, and the next query shows it again. The dropdown lays its body out
 * in two columns (a category rail on the left, the active category's results on
 * the right) over a viewport-scope footer that limits the search to the current
 * map area. The footer rides under both the results and the empty state, so the
 * checkbox is the user's lever to broaden when an in-view search comes up empty;
 * while it is checked the search re-runs live as the map pans. `useSearch` owns
 * the debounced fan-out over the two adapters below; the input owns the keyboard
 * cursor over the active section; the click handler dispatches a single bus call
 * which itself drives the camera, highlight, and per-kind activation.
 */
export const SearchTab = ({ disabled }: SearchTabProps) => {
  const { activate, fetch, onQueryChange, onViewportScopeChange } = useSearchVerbs();
  const { client } = useStudioHostRegistry();
  const language = useStudioPreferences()?.language;

  // The search box value and the viewport-scope flag live on the UI store so a
  // human keystroke, a keyboard clear, and an agent-issued query share one
  // mutation path (the bus). Narrow selectors keep streaming-token re-renders
  // in the agent panel from waking this tab.
  const query = useUiStore((state) => state.searchQuery);
  const viewportScope = useUiStore((state) => state.searchViewportScope);

  const [selectedIndex, setSelectedIndex] = useState(-1);
  const [cursorCategory, setCursorCategory] = useState<SearchTargetName | null>(null);

  const listboxId = useId();

  // `open` also gates the search itself: a round runs, and a pan re-runs it, only while the
  // results show, so a bar disabled while the agent drives sends no request.
  const { dismiss, dismissed, onBlur, onFocus, open, reveal } = useSearchReveal(
    query,
    disabled === true,
  );

  // Every round reaches the API through the bus, and reads the area it is scoped
  // to off the studio's own client. Both are pinned to the seams they close over:
  // typing in this bar re-renders the tab on every keystroke, and an adapter
  // rebuilt on each of those is churn the search underneath would have to absorb.
  const searchViewport = useMemo(
    () => (client ? createSearchViewport(client) : undefined),
    [client],
  );

  const { retry, snapshot } = useSearch({
    fetch,
    // The reader's language in the Data API's spelling, by the rule the map's labels follow, so
    // the names a search returns read in the language the map beside it is labelled in.
    language: dataLanguageFor(language),
    open,
    query,
    viewport: searchViewport,
    viewportScope,
  });

  const [activeId, setActiveId] = useActiveCategory(snapshot);

  // The keyboard cursor clears on every category switch, so no row is highlighted by default
  // and the cursor lands on one only once the reader arrows into the list.
  //
  // Adjusted DURING RENDER rather than in an effect, which is what React prescribes for state
  // that has to follow another value: an effect would paint the old category's highlight for
  // one frame first, and the switch is a click, so the frame is visible. The remembered category
  // is what makes this run once per change rather than on every render.
  if (cursorCategory !== activeId) {
    setCursorCategory(activeId);
    setSelectedIndex(-1);
  }

  const activeSection = useMemo<SearchSection | null>(
    () => snapshot.sections.find((section) => section.id === activeId) ?? null,
    [activeId, snapshot.sections],
  );

  // The keyboard cursor is scoped to the rows the user can SEE, which is the
  // active category's: a reader filtered to zones arrows through zones.
  const activeRows = useMemo<readonly SearchRow[]>(
    () => activeSection?.results ?? [],
    [activeSection],
  );

  const onSelectResult = useCallback(
    (row: SearchRow) => {
      activate(row);
      dismiss();
    },
    [activate, dismiss],
  );

  const onClear = useCallback(() => onQueryChange(""), [onQueryChange]);

  const { onKeyDown } = useSearchKeyboard({
    onClear,
    onSelect: onSelectResult,
    onSelectedIndexChange: setSelectedIndex,
    rows: activeRows,
    selectedIndex,
  });

  const onBoxKeyDown = useBoxKeys({ dismissed, onKeyDown, open, reveal });

  // The row the keyboard cursor stands on, named to the box only while one does: an id no
  // element carries would tell a screen reader of an active option that is not there.
  const cursorRow = sectionHasRows(activeSection) ? activeRows[selectedIndex] : undefined;
  const activeDescendantId =
    cursorRow === undefined ? undefined : resultOptionId(listboxId, cursorRow.id);

  return (
    // mantine:exempt: data-search-root scopes the blur-close check to focus
    // leaving the bar AND its dropdown; the dropdown stays a DOM child here even
    // though it floats out of flow, so tabbing into a row keeps the panel open. A
    // Mantine primitive carries no hook for this structural marker.
    // biome-ignore lint/a11y/noStaticElementInteractions: the root hears focus arrive at and leave the controls inside it, the bar's and the dropdown's alike, and takes none itself.
    <div data-search-root onBlur={onBlur} onFocus={onFocus}>
      <SearchInput
        activeDescendantId={open ? activeDescendantId : undefined}
        disabled={disabled}
        listboxId={listboxId}
        onChange={onQueryChange}
        onKeyDown={onBoxKeyDown}
        open={open}
        value={query}
      />
      {open ? (
        <SearchDropdown
          activeId={activeId}
          listboxId={listboxId}
          onActiveChange={setActiveId}
          onRetry={retry}
          onSelect={onSelectResult}
          onViewportScopeChange={onViewportScopeChange}
          selectedIndex={selectedIndex}
          snapshot={snapshot}
          viewportScope={viewportScope}
        />
      ) : null}
    </div>
  );
};
