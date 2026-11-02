import { createContext, type ReactNode, use, useMemo } from "react";

import {
  editorItineraryView,
  type ItineraryView,
  type ItineraryViewSource,
  selectActiveDraft,
  selectSelectedSuggestionCandidate,
} from "@mountaya/studio";

import { useUiStore } from "../../headless/hooks/useUiStore.js";

/**
 * ItineraryViewContext carries the ItineraryView the studio editor renders from: a
 * persisted itinerary or an unconfirmed import preview. It is nullable so a consumer
 * reached through useItineraryView with no provider mounted falls back to the store's
 * active itinerary; mounting a provider is the opt-in that swaps the source.
 */
const ItineraryViewContext = createContext<ItineraryView | null>(null);

/**
 * useItineraryView returns the ItineraryView the editor renders from. Inside an
 * ItineraryViewProvider it returns the provided view (persisted or preview). Outside one it
 * answers what `editorItineraryView` makes of the store: the staged draft that answers for the
 * editor, then the suggest session's selected candidate while the suggest surface shows, then the
 * active itinerary, then the studio's one empty view. The precedence is that rule's, and this hook
 * reads the sources it names and holds the answer still between unrelated store writes.
 */
export const useItineraryView = (): ItineraryView => {
  // use(Context) may be called unconditionally (React 19); the store fallback
  // selectors below must also run unconditionally, so all always execute and the
  // provided view simply wins when a provider is mounted.
  const provided = use(ItineraryViewContext);

  const itinerary = useUiStore((state) => state.activeItinerary);
  const draft = useUiStore(selectActiveDraft);
  const selectedCandidate = useUiStore(selectSelectedSuggestionCandidate);
  const suggestSurfaceShows = useUiStore((state) => state.openContent === "suggest");

  // Each answer of the rule is held on its own sources. A preview reads no itinerary, so a
  // write of the itinerary behind a showing draft or candidate hands every reader the same
  // source, and the panel's memos over it stand.
  //
  // The store may hand back a fresh candidate object across unrelated writes, and a seed
  // reproduces one route. So the preview is keyed on the seed and reads the candidate without
  // depending on its reference. Reading the candidate through a ref would resolve the previous
  // one on the render the seed changes.
  const candidateSeed = selectedCandidate?.seed ?? null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the seed, not the reference
  const previewView = useMemo<ItineraryView>(
    () => editorItineraryView({ draft, itinerary: null, selectedCandidate, suggestSurfaceShows }),
    [candidateSeed, draft, suggestSurfaceShows],
  );
  const persistedView = useMemo<ItineraryView>(
    () =>
      editorItineraryView({
        draft: null,
        itinerary,
        selectedCandidate: null,
        suggestSurfaceShows: false,
      }),
    [itinerary],
  );

  // The precedence is the rule's: where it answers a preview with no itinerary to read, that is
  // its answer with one.
  const fallbackView = previewView.mode === "preview" ? previewView : persistedView;

  return provided ?? fallbackView;
};

/**
 * ItineraryViewProviderPersistedProps wrap the persisted variant: children only. The view's
 * source is derived from the store's active itinerary inside the variant, so no source prop is
 * threaded: the persisted variant is the explicit "render the loaded itinerary" surface.
 */
export interface ItineraryViewProviderPersistedProps {
  /** The subtree that reads the open itinerary's view. */
  readonly children: ReactNode;
}

/**
 * ItineraryViewProviderPersisted publishes a `persisted` view derived from the
 * store's active itinerary, so descendants that consume the view render the
 * loaded itinerary through the same path the store fallback gives an unwrapped
 * consumer. It exists as the explicit counterpart to the Preview variant: a tree
 * that wants the persisted itinerary on the context (rather than relying on the
 * fallback) mounts this. The active itinerary is selected by reference and the
 * persisted view memoized over it, so the published value is stable across
 * unrelated store mutations.
 */
const ItineraryViewProviderPersisted = ({ children }: ItineraryViewProviderPersistedProps) => {
  const activeItinerary = useUiStore((state) => state.activeItinerary);

  // The rule with the open itinerary as its one source: a persisted view of it, or the studio's
  // one empty view.
  const view = useMemo<ItineraryView>(
    () =>
      editorItineraryView({
        draft: null,
        itinerary: activeItinerary,
        selectedCandidate: null,
        suggestSurfaceShows: false,
      }),
    [activeItinerary],
  );

  return <ItineraryViewContext value={view}>{children}</ItineraryViewContext>;
};

/**
 * ItineraryViewProviderPreviewProps wrap the preview variant: the in-flight import projection
 * to render and the children that consume it. The variant tags the source `preview`, so the
 * editor's consumers know writes target the import draft rather than the tool bus.
 */
export interface ItineraryViewProviderPreviewProps {
  /** The subtree that reads the projection's view. */
  readonly children: ReactNode;
  /** The `ItineraryViewSource` an import draft projects to, whose ids are the client's own. */
  readonly source: ItineraryViewSource;
}

/**
 * ItineraryViewProviderPreview publishes a `preview` view over a passed-in
 * import projection, so the same editor surfaces render an unconfirmed import
 * draft. The view is memoized over the source reference, so a stable draft
 * projection yields a stable published value.
 */
const ItineraryViewProviderPreview = ({ children, source }: ItineraryViewProviderPreviewProps) => {
  const view = useMemo<ItineraryView>(() => ({ mode: "preview", source }), [source]);

  return <ItineraryViewContext value={view}>{children}</ItineraryViewContext>;
};

/**
 * ItineraryViewProvider is the compound provider the studio editor reads its
 * itinerary through. It is not called directly; mount one of its explicit
 * variants (`ItineraryViewProvider.Persisted` for the loaded itinerary, or
 * `ItineraryViewProvider.Preview` for an import projection), so the surface a
 * subtree renders is self-documenting rather than gated on a boolean mode prop.
 * A subtree with no variant mounted reads the persisted itinerary from the studio's store.
 */
export const ItineraryViewProvider = {
  Persisted: ItineraryViewProviderPersisted,
  Preview: ItineraryViewProviderPreview,
};
