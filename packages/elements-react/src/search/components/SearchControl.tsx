/**
 * The combobox pattern this file implements is the one WAI-ARIA specifies: a `listbox` of
 * `option`s that the input owns through `aria-activedescendant`. The three rules suppressed
 * here all push toward the shape that pattern deliberately avoids — options that are
 * focusable and take their own key events, which would put a second keyboard cursor beside the
 * input's and take Tab into a list the arrow keys already move through.
 *
 * biome-ignore-all lint/a11y/noNoninteractiveElementToInteractiveRole: `ul`/`li` are the only
 * valid markup for a list, and `listbox`/`option` the only valid roles for this pattern.
 * biome-ignore-all lint/a11y/useFocusableInteractive: focus stays on the input, by design.
 * biome-ignore-all lint/a11y/useKeyWithClickEvents: the input's keydown handles the list.
 */

import {
  type FocusEvent,
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";

import type { DataLanguage, MarkerOptions, MountayaMap } from "@mountaya/elements";
import { POINT_ZOOM } from "@mountaya/elements/camera";
import { dataLanguageFor } from "@mountaya/elements/i18n";
import {
  formatDistance,
  formatElevation,
  type UnitFormatOptions,
} from "@mountaya/elements/profile";
import {
  type MatchedRange,
  SEARCH_FILTERS,
  type SearchFetch,
  type SearchFilter,
  type SearchRow,
  type SearchRowPayload,
  type SearchSection,
  type SearchTargetName,
  type SearchViewport,
  type SearchWording,
  sectionsForFilter,
  splitByRanges,
} from "@mountaya/elements/search";

import { useElementUnits } from "../../elements/hooks/elementUnits.js";
import { revealInScroller } from "../../elements/rules/revealInScroller.js";
import {
  useMountayaLanguage,
  useMountayaMap,
  useMountayaTokens,
} from "../../headless/providers/MountayaElementsProvider.js";
import {
  type ScopedElementStrings,
  useMountayaScopedStrings,
} from "../../hooks/useMountayaScopedStrings.js";
import { Glyph } from "../../primitives/components/Glyph.js";
import { cx } from "../../primitives/rules/cx.js";
import type { ElementStyle } from "../../rules/elementStyle.js";
import type { SearchStrings } from "../../rules/strings.js";
import { ElementTokenScope } from "../../theme/providers/tokenScope.js";
import { useSearch } from "../hooks/useSearch.js";
import { useSearchKeyboard } from "../hooks/useSearchKeyboard.js";

/** The id the picked result's pin is held under, namespaced so an application's own cannot clash. */
export const SEARCH_RESULT_MARKER_ID = "mtya-search-result";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["profile", "search"] as const;

/** An override of the words {@link SearchControl} renders. */
export type SearchControlStrings = ScopedElementStrings<(typeof SECTIONS)[number]>;

/**
 * The props of {@link SearchControl}.
 *
 * Every prop is optional: with a map in context the control searches through the map's own
 * `search`, scoped to the visible area, and moves the camera onto a pick. Each `on*` handler takes
 * one of those defaults over, and `query` and `viewportScope` hand their state to the application.
 */
export interface SearchControlProps {
  readonly disabled?: boolean | undefined;
  /**
   * The branches to ask for.
   *
   * @default Every one the contract carries.
   */
  readonly targets?: readonly SearchTargetName[] | undefined;
  /**
   * The language the Data API answers in.
   *
   * @default The provider's `language`, through `dataLanguageFor`: English where the API carries
   *   no answers in it.
   */
  readonly language?: DataLanguage | undefined;
  /**
   * Per-target result cap: a whole number from 1 to 50, the range the API takes.
   *
   * @default The API's own.
   */
  readonly limit?: number | undefined;
  /**
   * The units every figure in the list is stated in: an itinerary's length and ascent, and the
   * distance or elevation in the sentence under a place, a way or a point of interest.
   *
   * A change of its `length` or its `language` asks a fresh round, since those sentences are
   * worded as their branch lands.
   *
   * @default `defaultUnits`, written in the provider's `locale`.
   */
  readonly units?: UnitFormatOptions | undefined;
  /**
   * How a row's title and second line are worded for the reader, as `SearchEngine` takes it.
   *
   * `resolveLabel` answers the word a wire value reads as: a category, a way's tags. `units`,
   * when stated here, replaces the control's own `units` for the sentences this wording words,
   * and an application states one or the other.
   *
   * @default No resolver: a wire value reads as its English title ("POPULATED_PLACE" as
   * "Populated place"), in the control's `units`.
   */
  readonly wording?: SearchWording | undefined;
  /**
   * The query, when the application owns it. Unset, the control owns its own, whether or not
   * `onQueryChange` is supplied.
   */
  readonly query?: string | undefined;
  /**
   * Called with the query each keystroke and each clear asks for. With `query` supplied it is
   * how the application is asked to change the value. With none it observes: the control has
   * already written its own.
   */
  readonly onQueryChange?: ((query: string) => void) | undefined;
  /**
   * Whether the search is restricted to the visible area, when the application owns it. Unset,
   * the control owns its own, whether or not `onViewportScopeChange` is supplied.
   *
   * @default The control's own state, which starts restricted to the visible area.
   */
  readonly viewportScope?: boolean | undefined;
  /**
   * Called with the scope a press on the checkbox asks for. With `viewportScope` supplied it is
   * how the application is asked to change the value. With none it observes.
   */
  readonly onViewportScopeChange?: ((scoped: boolean) => void) | undefined;
  /**
   * Overrides what picking a result does.
   *
   * Unset, the control moves the camera onto the result and drops a pin. Set, it does neither and
   * the handler decides: the assembled studio routes a pick through its own mutation surface this
   * way while rendering this exact list.
   */
  readonly onSelect?: ((row: SearchRow) => void) | undefined;
  /** Overrides how a round reaches the API. Unset, it routes the map's own `search`. */
  readonly onSearch?: SearchFetch | undefined;
  /**
   * Called once for each branch whose request failed, with the failure.
   *
   * Always an `Error`, as every element's `onError` is: an `onSearch` that rejects with any other
   * value is reported as a `MountayaElementsRejectionError` holding that value as its `cause`. It
   * reports and replaces nothing: the list still shows the branch's error line and its retry.
   */
  readonly onError?: ((error: Error) => void) | undefined;
  /**
   * The pin dropped on a picked result. Its id and position are the control's.
   *
   * @default The map's own marker.
   */
  readonly resultMarker?: Omit<MarkerOptions, "id" | "lngLat"> | undefined;
  readonly className?: string | undefined;
  /**
   * Overrides the words this element renders, for this element only.
   *
   * Folded onto whatever the provider resolved, so an override naming one key leaves the rest
   * of the section alone. Scoped to the sections this element reads: a key it never renders is a
   * type error rather than a silent no-op.
   */
  readonly strings?: SearchControlStrings | undefined;
  readonly style?: ElementStyle | undefined;
}

/** What the camera should do about a picked result, derived from its payload alone. */
interface SelectTarget {
  readonly bounds?: readonly [number, number, number, number] | undefined;
  readonly point?: readonly [number, number] | undefined;
}

const targetFor = (payload: SearchRowPayload): SelectTarget | null => {
  switch (payload.kind) {
    case "place":
      return { bounds: payload.bounds, point: payload.point };
    case "poi":
      return { point: payload.point };
    case "way":
      return { bounds: payload.bounds, point: payload.anchor };
    case "itinerary":
      return { bounds: payload.bounds, point: payload.start };
    case "zone":
      return { bounds: payload.bounds, point: payload.point };
    case "collection":
      // A collection is a bag of itineraries with no extent of its own. Moving the camera to one
      // would mean picking an arbitrary member and framing that, which is a decision the
      // application makes and this control cannot.
      return null;
  }
};

/**
 * showOnMap is the control's own answer to a pick: the camera moves onto the row and a pin is
 * dropped on it, where the row has a place of its own.
 */
const showOnMap = (
  map: MountayaMap,
  row: SearchRow,
  resultMarker: SearchControlProps["resultMarker"],
): void => {
  const target = targetFor(row.payload);
  if (target === null) {
    return;
  }

  // An extent frames the whole thing; a bare point has no extent to frame, so the camera
  // goes to it at a zoom close enough to see what was picked.
  if (target.bounds !== undefined) {
    map.fitBounds([...target.bounds]);
  } else if (target.point !== undefined) {
    map.flyTo({ center: [...target.point], zoom: POINT_ZOOM });
  }

  if (target.point !== undefined) {
    map.addMarker({ ...resultMarker, id: SEARCH_RESULT_MARKER_ID, lngLat: [...target.point] });
  }
};

/**
 * useStatedOrOwn answers a value the application may own: the one it states where it states
 * one, the control's own where it does not, and the writer that asks for another.
 *
 * Controlled on the VALUE being supplied, and on that alone. Not on its content: a controlled
 * search with an empty query passes "", and reading that as uncontrolled would let the control
 * start writing state the application believes it owns. And not on the handler: one supplied
 * without the value observes a value the control still holds.
 *
 * @param stated - The application's value, or `undefined` where the control owns it.
 * @param initial - What the control's own value starts as.
 * @param report - Called with every value asked for, whoever owns it.
 */
const useStatedOrOwn = <T,>(
  stated: T | undefined,
  initial: T,
  report: ((next: T) => void) | undefined,
): readonly [value: T, write: (next: T) => void] => {
  const [own, setOwn] = useState(initial);

  const write = (next: T) => {
    if (stated === undefined) {
      setOwn(next);
    }

    report?.(next);
  };

  return [stated ?? own, write];
};

/**
 * useMapSearch answers the two seams a search takes from the map: how a round reaches the API,
 * which `onSearch` replaces, and the area a round is scoped to.
 */
const useMapSearch = (
  map: MountayaMap | null,
  onSearch: SearchFetch | undefined,
): { fetch: SearchFetch | undefined; viewport: SearchViewport | undefined } => {
  const fetch = useMemo<SearchFetch | undefined>(() => {
    if (onSearch !== undefined) {
      return onSearch;
    }

    return map === null ? undefined : (input, options) => map.search(input, options);
  }, [map, onSearch]);

  const viewport = useMemo<SearchViewport | undefined>(() => {
    if (map === null) {
      return undefined;
    }

    return {
      read: () => {
        const camera = map.getCamera();

        return { center: camera.center, zoom: camera.zoom };
      },
      // The settled channel, not the live one: what this drives is a round trip to the API,
      // and a listener told per frame would restart its debounce on every one of them.
      subscribe: (listener) => map.on("moveend", () => listener()),
    };
  }, [map]);

  return { fetch, viewport };
};

/** ListReveal is whether the list under the box shows, and what shows and dismisses it. */
interface ListReveal {
  /** Closes the list while the box keeps focus, as a pick and Escape do. */
  readonly dismiss: () => void;
  /** Whether the reader dismissed a list the box could show: focused, over a query. */
  readonly dismissed: boolean;
  /** Hears focus leave a control inside the root. */
  readonly onBlur: (event: FocusEvent<HTMLDivElement>) => void;
  /** Hears focus arrive in the box. */
  readonly onFocus: () => void;
  /** Whether the list shows. */
  readonly open: boolean;
  /** The control's root, which a blur is measured against. */
  readonly rootRef: RefObject<HTMLDivElement | null>;
  /** Lifts a dismissal, as the reader typing on or pressing an arrow does. */
  readonly show: () => void;
}

/**
 * useListReveal decides when the list under the box shows: while the box holds focus over a
 * query, and the reader has not dismissed it.
 *
 * A pick and Escape close the list while the box keeps focus, and no focus event follows
 * either. So a dismissal is held apart from focus, and lifted when the reader types on,
 * presses an arrow in the box, or when focus arrives.
 */
const useListReveal = (query: string): ListReveal => {
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  // What the box could show a list for, and whether the reader dismissed it.
  const showable = focused && query.trim().length > 0;

  // Closes the list when focus leaves the control ENTIRELY. Scoped to the root rather than to
  // the input: focus moving from the input to a filter chip or to a retry button is still focus
  // inside this control, and a per-input handler would close the list before the press it was
  // moving toward could land.
  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget;
    if (next instanceof Node && rootRef.current?.contains(next) === true) {
      return;
    }

    setFocused(false);
  };

  return {
    dismiss: () => setDismissed(true),
    dismissed: showable && dismissed,
    onBlur,
    onFocus: () => {
      setFocused(true);
      setDismissed(false);
    },
    open: showable && !dismissed,
    rootRef,
    show: () => setDismissed(false),
  };
};

/** A section of the list whose branch failed, with the failure's message. */
type ErroredSection = SearchSection & { state: { kind: "error"; message: string } };

/**
 * SearchControl is a search box over Mountaya's unified search, with the results under it.
 *
 * Compose it into the stack's children, as `<MapControls.Search />` (the same component under the
 * stack's name), and it takes the stack's corner. It is not a flag on `<MapControls>`: it is a
 * panel-width bar rather than a square chip, and it takes handlers only the application holds.
 * Outside a stack it positions nothing itself, so its `className` places it where the
 * application's own chrome wants it, which in the assembled studio is the top-left of the map.
 *
 * Everything under the box comes from `useSearch`, which is exported beside this component: an
 * application with its own component library renders its own list from the same snapshot and gets
 * the same abort discipline, the same progressive paint and the same rows.
 *
 * **Without a map it is inert, unless `onSearch` says otherwise.** The map is what the default
 * transport, the area scope and the camera move all come from, so a search box over no map would be
 * a box that accepts typing and answers nothing. Given `onSearch` it works, without the area scope
 * and the camera move, both of which need a map to mean anything.
 *
 * The combobox pattern is implemented in full: `aria-expanded` and `aria-activedescendant` on the
 * input, `listbox`/`option` under it, and a `mousedown` that is prevented so a click on a result
 * lands before the blur that would otherwise close the list out from under it.
 *
 * A pick and Escape close the list and leave the box focused, with its query. The list shows again
 * when the reader types on, when the reader presses ArrowDown or ArrowUp in the box, or when focus
 * leaves the control and returns. A query the application writes into a controlled box, the picked
 * row's title for one, opens nothing. While no list is shown no key reaches a row: the arrow that
 * shows the list moves no cursor, and Enter picks nothing.
 */
export const SearchControl = ({
  className,
  disabled = false,
  language: statedLanguage,
  limit,
  onError,
  onQueryChange,
  onSearch,
  onSelect,
  onViewportScopeChange,
  query,
  resultMarker,
  strings,
  style,
  targets,
  units: statedUnits,
  viewportScope,
  wording,
}: SearchControlProps) => {
  const map = useMountayaMap();
  const { profile, search } = useMountayaScopedStrings(SECTIONS, strings);
  const tokens = useMountayaTokens();
  const units = useElementUnits(statedUnits);
  // The provider's language unless the control states one, so the answers read in the language
  // of the words around them.
  const providerLanguage = useMountayaLanguage();
  const language = statedLanguage ?? dataLanguageFor(providerLanguage);

  const [filter, setFilter] = useState<SearchFilter>("all");
  const [selectedIndex, setSelectedIndex] = useState(-1);

  const listRef = useRef<HTMLUListElement | null>(null);
  // Minted per instance: the page resolves `aria-controls` and `aria-activedescendant` by id, so
  // two search boxes sharing one would each point at whichever list came first in the document.
  const listId = `${useId()}-list`;

  const [value, writeQuery] = useStatedOrOwn(query, "", onQueryChange);
  const [scoped, setScope] = useStatedOrOwn(viewportScope, true, onViewportScopeChange);
  const reveal = useListReveal(value);
  const { open } = reveal;

  // The control's `units` state every figure in the list, so they word the sentences too unless
  // the wording states its own. Held on what it is made of: a call site writes `wording` inline.
  const resolveLabel = wording?.resolveLabel;
  const sentenceUnits = wording?.units ?? units;
  const rowWording = useMemo<SearchWording>(
    () => ({ resolveLabel, units: sentenceUnits }),
    [resolveLabel, sentenceUnits],
  );

  const { fetch, viewport } = useMapSearch(map, onSearch);

  const { retry, snapshot } = useSearch({
    fetch,
    language,
    limit,
    onError,
    open,
    query: value,
    targets,
    viewport,
    viewportScope: scoped,
    wording: rowWording,
  });

  const shown = sectionsForFilter(snapshot.sections, filter);
  const rows = shown.flatMap((section) => section.results);
  const errored = shown.filter(
    (section): section is ErroredSection => section.state.kind === "error",
  );

  // The pin is the control's, so it goes when the control does; otherwise a marker for a result the
  // user has navigated away from is stranded on a map with nothing pointing at it.
  useEffect(() => () => map?.removeMarker(SEARCH_RESULT_MARKER_ID), [map]);

  // Keeps the keyboard cursor in view as it moves, by the least that shows the row and inside the
  // panel alone: arrowing through a list that already fits scrolls nothing, and a box on a map
  // inside a long page never moves the page.
  useEffect(() => {
    const row = selectedIndex < 0 ? undefined : listRef.current?.children[selectedIndex];
    if (row !== undefined) {
      revealInScroller(row, "auto");
    }
  }, [selectedIndex]);

  const setQuery = (next: string) => {
    setSelectedIndex(-1);
    writeQuery(next);
  };

  const select = (row: SearchRow) => {
    reveal.dismiss();
    setSelectedIndex(-1);

    if (onSelect !== undefined) {
      onSelect(row);
    } else if (map !== null) {
      showOnMap(map, row, resultMarker);
    }
  };

  // A list that is not shown hands the keyboard no row: an arrow moves no cursor nobody sees,
  // and Enter picks nothing.
  const reachable = open ? rows : [];

  const { onKeyDown } = useSearchKeyboard({
    onClear: () => {
      reveal.dismiss();
      setSelectedIndex(-1);
    },
    onSelect: select,
    onSelectedIndexChange: setSelectedIndex,
    rows: reachable,
    selectedIndex,
  });

  // Shows a dismissed list again on ArrowDown or ArrowUp, as the combobox pattern has it, and
  // hands every other key to the list's keyboard.
  //
  // The press that shows the list moves no cursor: the list opens with no row lit, and the next
  // arrow moves through it. A key pressed while an input method composes is the input method's,
  // as the list's keyboard has it: 229 is what a browser reports for a key the input method
  // took, where it sets no flag.
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const composing = event.nativeEvent.isComposing || event.keyCode === 229;
    const arrow = event.key === "ArrowDown" || event.key === "ArrowUp";
    if (reveal.dismissed && arrow && !composing) {
      event.preventDefault();
      reveal.show();

      return;
    }

    onKeyDown(event);
  };

  const activeRow = selectedIndex < 0 ? undefined : reachable[selectedIndex];
  const nothingFound =
    snapshot.roundsSettled > 0 &&
    !snapshot.isSearching &&
    rows.length === 0 &&
    errored.length === 0;

  return (
    <ElementTokenScope>
      <div className={cx("mtya-search", className)} style={{ ...tokens, ...style }}>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: the blur is scoped to the whole
            control so a press on a chip or a retry does not close the list; the input inside
            carries the combobox semantics. */}
        <div onBlur={reveal.onBlur} ref={reveal.rootRef}>
          <SearchField
            activeDescendant={activeRow === undefined ? undefined : `${listId}-${activeRow.id}`}
            disabled={disabled}
            listId={open ? listId : undefined}
            onChange={(next) => {
              // The reader typing on, which a query the application writes is not.
              reveal.show();
              setQuery(next);
            }}
            onClear={() => setQuery("")}
            onFocus={reveal.onFocus}
            onKeyDown={handleKeyDown}
            search={search}
            value={value}
          />

          {open ? (
            <SearchPanel
              ascent={profile.ascent}
              errored={errored}
              fallbackActive={snapshot.fallbackActive}
              filter={filter}
              isSearching={snapshot.isSearching}
              listId={listId}
              listRef={listRef}
              nothingFound={nothingFound}
              onFilterChange={(name) => {
                setFilter(name);
                setSelectedIndex(-1);
              }}
              onRetry={retry}
              onSelect={select}
              // Scoping narrows the round to the camera's bounding box, so with no map there is
              // no box to narrow to and the round is issued unscoped whatever the box says.
              onViewportScopeChange={map === null ? undefined : setScope}
              rows={rows}
              search={search}
              selectedIndex={selectedIndex}
              units={units}
              viewportScope={scoped}
            />
          ) : null}
          {/*
            Mounted for the control's whole life, so a line written into it is announced: a round
            lands while focus stays in the box, and the list a sighted reader sees changing says
            nothing to a reader who hears it.
          */}
          <p className="mtya-visually-hidden" role="status">
            {errored.length > 0
              ? search.error
              : nothingFound
                ? search.emptyTitle
                : rows.length > 0 && !snapshot.isSearching
                  ? search.resultCount(rows.length)
                  : ""}
          </p>
        </div>
      </div>
    </ElementTokenScope>
  );
};

/** SearchFieldProps are the box's value, what it names of its list, and what a reader does in it. */
interface SearchFieldProps {
  /** The id of the option under the keyboard cursor, or `undefined` for a cursor on no row. */
  readonly activeDescendant: string | undefined;
  readonly disabled: boolean;
  /** The list's id while the list is in the document, and `undefined` while it is not. */
  readonly listId: string | undefined;
  /** Called with the query a keystroke asks for. */
  readonly onChange: (query: string) => void;
  /** Called by a press on the clear button. */
  readonly onClear: () => void;
  /** Called as focus arrives in the box. */
  readonly onFocus: () => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  readonly search: SearchStrings;
  readonly value: string;
}

/**
 * SearchField is the box itself: the combobox input, with the clear button beside it while
 * there is a query to clear.
 */
const SearchField = ({
  activeDescendant,
  disabled,
  listId,
  onChange,
  onClear,
  onFocus,
  onKeyDown,
  search,
  value,
}: SearchFieldProps) => (
  <div className="mtya-search-field">
    <Glyph name="search" />
    <input
      aria-activedescendant={activeDescendant}
      aria-autocomplete="list"
      // Named only while the list is in the document: an id that resolves to nothing is a
      // reference assistive technology follows to nowhere.
      aria-controls={listId}
      aria-expanded={listId !== undefined}
      // A name of its own: a placeholder is a hint, and it is gone once text is typed.
      aria-label={search.label}
      className="mtya-search-input"
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
      onFocus={onFocus}
      onKeyDown={onKeyDown}
      placeholder={search.placeholder}
      role="combobox"
      type="text"
      value={value}
    />
    {value.length === 0 ? null : (
      <button
        aria-label={search.clear}
        className="mtya-search-clear"
        disabled={disabled}
        onClick={onClear}
        type="button"
      >
        <Glyph name="close" size={14} />
      </button>
    )}
  </div>
);

/** SearchPanelProps are what the panel under the box shows, and what a reader does in it. */
interface SearchPanelProps {
  readonly errored: readonly ErroredSection[];
  /** Whether the round fell back from the visible area to everywhere. */
  readonly fallbackActive: boolean;
  readonly filter: SearchFilter;
  readonly isSearching: boolean;
  readonly listId: string;
  readonly listRef: RefObject<HTMLUListElement | null>;
  /** Whether a settled round found no row and no branch failed. */
  readonly nothingFound: boolean;
  readonly onFilterChange: (filter: SearchFilter) => void;
  readonly onRetry: () => void;
  readonly onSelect: (row: SearchRow) => void;
  /**
   * Called with the scope a press on the checkbox asks for. `undefined` where there is no area
   * to scope to, and the checkbox is then not drawn: rendering it anyway offers a control that
   * reports a choice it cannot make.
   */
  readonly onViewportScopeChange: ((scoped: boolean) => void) | undefined;
  readonly rows: readonly SearchRow[];
  readonly search: SearchStrings;
  readonly selectedIndex: number;
  readonly units: UnitFormatOptions;
  readonly viewportScope: boolean;
  /** The word an ascent is read out as, beside its arrow. */
  readonly ascent: string;
}

/**
 * SearchPanel is what shows under the box while its list is open: the filter chips, the area
 * scope, a line for each branch that failed, the results, and the empty state.
 */
const SearchPanel = ({
  ascent,
  errored,
  fallbackActive,
  filter,
  isSearching,
  listId,
  listRef,
  nothingFound,
  onFilterChange,
  onRetry,
  onSelect,
  onViewportScopeChange,
  rows,
  search,
  selectedIndex,
  units,
  viewportScope,
}: SearchPanelProps) => (
  <div className="mtya-search-panel">
    <div className="mtya-search-filters">
      {SEARCH_FILTERS.map((name) => (
        <button
          aria-pressed={filter === name}
          className="mtya-search-filter"
          key={name}
          onClick={() => onFilterChange(name)}
          type="button"
        >
          {filterLabel(name, search)}
        </button>
      ))}
    </div>

    {onViewportScopeChange === undefined ? null : (
      <label className="mtya-option mtya-search-scope">
        <input
          checked={viewportScope}
          className="mtya-option-input"
          onChange={(event) => onViewportScopeChange(event.target.checked)}
          type="checkbox"
        />
        <span className="mtya-option-label">{search.viewportScope}</span>
      </label>
    )}

    {fallbackActive ? (
      <p className="mtya-panel-note">
        <Glyph name="info" size={14} /> {search.viewportFallback}
      </p>
    ) : null}

    {errored.map((section) => (
      <p className="mtya-search-error" key={section.id}>
        <span>{search.error}</span>
        <span className="mtya-search-secondary">
          {section.state.detail ?? section.state.message}
        </span>
        <button className="mtya-search-retry" onClick={onRetry} type="button">
          {search.retry}
        </button>
      </p>
    ))}

    <ul
      aria-label={search.label}
      className="mtya-search-results"
      id={listId}
      ref={listRef}
      role="listbox"
    >
      {rows.map((row, index) => (
        <li
          aria-selected={index === selectedIndex}
          className="mtya-search-result"
          id={`${listId}-${row.id}`}
          key={row.id}
          // The press has to land before the blur it also causes, or the list would be
          // gone by the time the click arrived and the result would never be picked.
          onClick={() => onSelect(row)}
          onMouseDown={(event) => event.preventDefault()}
          role="option"
        >
          <span className="mtya-search-title">
            {highlight(row.title, row.matched ?? []).map((part) =>
              part.match ? (
                <mark key={part.key}>{part.text}</mark>
              ) : (
                <span key={part.key}>{part.text}</span>
              ),
            )}
          </span>
          {secondaryOf(row, units, { ascent, itineraries: search.categoryItineraries })}
        </li>
      ))}
    </ul>

    {isSearching ? <div aria-hidden="true" className="mtya-search-progress" /> : null}

    {nothingFound ? (
      <p className="mtya-search-empty">
        <Glyph name="search-empty" size={20} />
        <strong>{search.emptyTitle}</strong>
        <span className="mtya-search-secondary">{search.emptyDescription}</span>
      </p>
    ) : null}
  </div>
);

/**
 * highlight splits a title on its matched ranges and keys each piece by where it starts.
 *
 * The character offset rather than the list position, because a title re-splits as the query
 * grows: keyed by index, React would keep the `<mark>` it already had and swap only the text
 * inside it, which is the wrong element for the new range about half the time.
 */
const highlight = (
  title: string,
  ranges: readonly MatchedRange[],
): readonly { key: string; match: boolean; text: string }[] => {
  let offset = 0;

  return splitByRanges(title, ranges).map((part) => {
    const key = `${offset}`;
    offset += part.text.length;

    return { key, match: part.match, text: part.text };
  });
};

/**
 * The copy on one filter chip.
 *
 * A switch rather than a lookup table, so the union stays total: a new filter fails to compile here
 * until it is given copy, instead of rendering as a blank chip.
 */
const filterLabel = (name: SearchFilter, search: SearchStrings): string => {
  switch (name) {
    case "all":
      return search.categoryAll;
    case "itineraries":
      return search.categoryItineraries;
    case "places":
      return search.categoryPlaces;
    case "zones":
      return search.categoryZones;
  }
};

/**
 * The second line under a row's title, or nothing.
 *
 * Three shapes because the three read differently and the row model deliberately stops short
 * of joining them into one string: a sentence is already localized, an itinerary's figures
 * belong to whatever units the surface is showing, and a count is a number.
 */
const secondaryOf = (
  row: SearchRow,
  units: UnitFormatOptions,
  names: { readonly ascent: string; readonly itineraries: string },
) => {
  if (row.secondary === undefined) {
    return null;
  }

  if (row.secondary.kind === "text") {
    return <span className="mtya-search-secondary">{row.secondary.text}</span>;
  }

  if (row.secondary.kind === "count") {
    return (
      <span className="mtya-search-secondary">
        <Glyph label={names.itineraries} name="itinerary" size={12} /> {row.secondary.itineraries}
      </span>
    );
  }

  return (
    <span className="mtya-search-secondary">
      {formatDistance(row.secondary.distance, units)} ·{" "}
      <Glyph label={names.ascent} name="ascent" size={12} />{" "}
      {formatElevation(row.secondary.ascent, units)}
    </span>
  );
};
