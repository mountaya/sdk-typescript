import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import type { DataLanguage } from "@mountaya/elements";
import {
  SEARCH_TARGETS,
  SearchEngine,
  type SearchFetch,
  type SearchSnapshot,
  type SearchTargetName,
  type SearchViewport,
  type SearchWording,
} from "@mountaya/elements/search";

import { useLatestRef } from "../../headless/hooks/useLatestRef.js";

/**
 * The options of {@link useSearch}: the query and the two flags a surface owns (`open`,
 * `viewportScope`), and the seams a round runs through. With no `fetch` the hook is inert.
 */
export interface UseSearchOptions {
  /** How a round reaches the API. With none, the hook is inert and every section stays empty. */
  readonly fetch?: SearchFetch | undefined;
  readonly language?: DataLanguage | undefined;
  /**
   * Per-target result cap: a whole number from 1 to 50, the range the API takes.
   *
   * @default The API's own.
   */
  readonly limit?: number | undefined;
  /** Whether the results are being looked at. Gates the live area refresh alone. */
  readonly open: boolean;
  /**
   * Called once for each branch whose request failed, with the failure.
   *
   * Always an `Error`, as every element's `onError` is: a transport that rejects with any other
   * value is reported as a `MountayaElementsRejectionError` holding that value as its `cause`.
   * The branch's section reads its error whatever the handler does.
   */
  readonly onError?: ((error: Error) => void) | undefined;
  readonly query: string;
  /**
   * The branches to ask for.
   *
   * @default Every one the contract carries.
   */
  readonly targets?: readonly SearchTargetName[] | undefined;
  readonly viewport?: SearchViewport | undefined;
  readonly viewportScope: boolean;
  /**
   * How a row's title and second line are worded for the reader: the words its wire values read
   * as (`resolveLabel`), and the units a distance and an elevation are stated in (`units`).
   *
   * Handed to `SearchEngine` as it stands. A change of `units.language` or `units.length` asks a
   * fresh round, since a row holds its second line as text. A fresh object for the same reader,
   * or a replaced `resolveLabel`, asks nothing.
   *
   * @default No wording: a row reads as the wire states it, in English titles of the wire values
   * and metric figures.
   */
  readonly wording?: SearchWording | undefined;
}

/**
 * What {@link useSearch} answers: the snapshot to render, and the retry a failed section is wired
 * to.
 */
export interface UseSearchResult {
  /** Re-runs the current query from the top: what a failed section's retry is wired to. */
  readonly retry: () => void;
  readonly snapshot: SearchSnapshot;
}

/**
 * questionOf names what a round asks besides its query, compared the way the engine compares it:
 * the parameters a changed `configure` or `setViewportScope` starts a fresh round for, each by
 * value, the branch list by the names it holds and the transport by whether there is one.
 *
 * The query is not in it, because the engine's snapshot names the query it answers, which is the
 * one its typing pause last settled; the render compares that with the text it carries.
 */
const questionOf = ({
  fetch,
  language,
  limit,
  targets,
  viewportScope,
  wording,
}: UseSearchOptions): string =>
  [
    viewportScope,
    language ?? "",
    limit ?? "",
    (targets ?? SEARCH_TARGETS).join(","),
    fetch === undefined ? "inert" : "live",
    wording?.units?.language ?? "",
    wording?.units?.length ?? "",
  ].join("\0");

/**
 * unansweredSnapshot is what a query the engine has not answered yet reads as: the skeleton of the
 * round it is owed when there is a transport to ask it through and the query is not blank, and
 * every section settled with nothing otherwise. Either way no round is counted, and it names the
 * query it stands in for.
 */
const unansweredSnapshot = (
  targets: readonly SearchTargetName[],
  query: string,
  asks: boolean,
): SearchSnapshot => ({
  fallbackActive: false,
  isSearching: asks,
  query,
  roundsSettled: 0,
  sections: targets.map((id) => ({
    id,
    results: [],
    state: asks ? { kind: "loading" } : { kind: "settled" },
  })),
});

/**
 * useSearch binds `SearchEngine` to a component: props in, a snapshot out, React's own subscription
 * in between.
 *
 * **The search is not implemented here.** The debounce, the per-branch fan-out, the abort of a
 * round a newer keystroke replaced, the live area refresh and the broaden fallback all live in
 * `@mountaya/elements/search`, framework-free, because none of them are React work and a second
 * binding would otherwise reimplement every one of them. What is left is the three things only
 * React can do: hold the engine for the component's life, feed it the props, and re-render when its
 * snapshot changes.
 *
 * Each detail of that below is deliberate:
 *
 * - **The engine is constructed with the state the props already carry**, not commanded into it
 *   afterwards. A surface mounting with a query in the box, open, and scoped to the view would
 *   otherwise fire one round for the state it was constructed in and a second for the state it was
 *   told about, and the text was typed before this component existed, so the pause is not owed
 *   either.
 * - **`configure` runs on every render, with no dependency list.** `fetch` and `onError` are inline
 *   at every call site, so a dependency on them would fire every render regardless, and the engine,
 *   not this hook, is what knows which of those changes a round's PARAMETERS and which is only a
 *   closure that got re-created. The query, the open flag and the view scope go over in the same
 *   effect, and each is a no-op when it has not changed.
 * - **The render that carries a changed question or a changed query answers it.** The engine hears
 *   of a changed view scope, language, cap, branch list or transport in that effect, a commit after
 *   the render that carries it, and settles a keystroke only when its typing pause ends; until then
 *   its snapshot answers the previous question, under the query that snapshot names. So the
 *   engine's snapshot is drawn only once it has heard this render's question and names this
 *   render's query, trimmed as a round asks it. Every other render reads the skeleton of the round
 *   the query is owed, or every section settled and empty when there is nothing to ask (no
 *   transport, or a blank query), and never rows that answer another query, including a round still
 *   in flight that lands inside the pause. That stand-in keeps one identity while the query, the
 *   branch names and whether a round is owed hold, as the engine's snapshot does between changes.
 * - **Nothing is disposed on unmount, by design.** Unsubscribing IS the teardown: the engine aborts
 *   its round and releases the camera when its last listener leaves, which is the only teardown
 *   that survives StrictMode tearing an effect down and setting it up again with the same object.
 *
 * A server render reads the engine's snapshot as the server snapshot. Nothing subscribes there, so
 * every section reads settled and empty and nothing is asked.
 */
export const useSearch = (input: UseSearchOptions): UseSearchResult => {
  const { fetch, language, limit, open, query, targets, viewport, viewportScope, wording } = input;

  // The engine reports a failed branch as an Error, whatever its transport rejected with. The
  // handler is read through a ref when a branch fails, so the one of the latest render hears it.
  const onError = useLatestRef(input.onError);
  const [report] = useState(() => (error: Error) => {
    onError.current?.(error);
  });

  const [controller] = useState(
    () =>
      new SearchEngine({
        fetch,
        language,
        limit,
        onError: report,
        open,
        query,
        targets,
        viewport,
        viewportScope,
        wording,
      }),
  );

  // The question the engine was last told, written by the effect that tells it.
  const question = questionOf(input);
  const configured = useRef(question);

  // Both arguments are stable for the engine's life. `useSyncExternalStore` subscribes to the
  // function it is HANDED, so a fresh closure per render would unsubscribe and re-subscribe on
  // every one, and the subscription is the engine's lifecycle. The same reader is the server
  // snapshot: the engine's own, stable between changes.
  const read = useCallback(() => controller.getSnapshot(), [controller]);
  const snapshot = useSyncExternalStore(
    useCallback((listener: () => void) => controller.subscribe(listener), [controller]),
    read,
    read,
  );

  useEffect(() => {
    controller.configure({
      fetch,
      language,
      limit,
      onError: report,
      targets,
      viewport,
      wording,
    });
    controller.setQuery(query);
    controller.setOpen(open);
    controller.setViewportScope(viewportScope);
    configured.current = question;
  });

  // The query as a round asks it, which is how the engine's snapshot names the one it answers.
  const asked = query.trim();
  const branches = targets ?? SEARCH_TARGETS;
  const branchNames = branches.join(",");
  const asks = fetch !== undefined && asked.length > 0;

  // The stand-in for an unanswered query is held on what it is made of, so a consumer keyed on the
  // snapshot does not re-run on every render inside a typing pause. `branches` is read and
  // deliberately not depended on: a call site passes the list inline, a new array on every render
  // with the same names in it, so the memo is keyed on the names.
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the names, not the array
  const unanswered = useMemo(
    () => unansweredSnapshot(branches, asked, asks),
    [branchNames, asked, asks],
  );

  return {
    retry: useCallback(() => {
      controller.retry();
    }, [controller]),
    snapshot: configured.current === question && snapshot.query === asked ? snapshot : unanswered,
  };
};
