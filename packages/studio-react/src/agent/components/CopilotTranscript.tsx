import { useCallback, useMemo, useState } from "react";

import type { TranscriptEntry } from "@mountaya/elements/agent";
import type { SuggestionCandidate } from "@mountaya/studio";

import { useShallowSelector } from "../../headless/hooks/useShallowSelector.js";
import { useStudioApi } from "../../headless/hooks/useStudioApi.js";
import { useStudioUnits } from "../../headless/hooks/useStudioUnits.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { useSuggestionPin } from "../../itinerary/hooks/useSuggestionPin.js";
import { useAgentThreads, useAgentThreadsStore } from "../providers/AgentThreadsProvider.js";
import { ChatTranscript } from "./ChatTranscript.js";
import type { MessageRating } from "./MessageFeedback.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["prompt"] as const;

/**
 * NO_CANDIDATES is what the suggest-session read answers with no session open: one array for
 * the mount, so the pins built from it keep their identity and the suggestions slot holds still.
 */
const NO_CANDIDATES: readonly SuggestionCandidate[] = [];

/**
 * CopilotTranscript is the co-pilot's conversation view, connected to the studio's store: the
 * view {@link PromptPanelConversation} draws inside the studio's co-pilot panel, `<CopilotPanel>`.
 *
 * It takes no props. It reads the active thread of the enclosing
 * {@link AgentThreadsProvider}, which `MountayaStudioHost` mounts, and mounts every slot the
 * shared view offers: the co-pilot's runs ask questions, suggest routes and park on
 * destructive-tool approvals, which resolve through that provider. Its reads are narrow (the
 * active thread's transcript, its run flag and its pending confirmation), so a streamed token
 * re-renders this view alone, not the chat header or the composer. Before the first turn the
 * shared view shows the hint that invites a first prompt.
 *
 * @throws {MountayaElementsError} Outside an `<AgentThreadsProvider>`.
 */
export const CopilotTranscript = () => {
  const api = useStudioApi();
  const words = useStudioScopedStrings(SECTIONS);
  // Route-candidate question options carry raw meters/seconds; the card renders
  // them in the reader's units, resolved exactly as the suggestions panel does.
  const unitFormat = useStudioUnits();
  const transcript = useAgentThreadsStore(
    useShallowSelector((store): TranscriptEntry[] =>
      store.activeId ? (store.threads[store.activeId]?.transcript ?? []) : [],
    ),
  );

  // The pending-reply indicator reads the live run flag + any pending
  // destructive-tool confirmation (not the transcript), so it appears the moment
  // the turn starts. A narrow shallow read so only a run transition or a
  // confirmation raise/clear re-renders it, not every streamed token.
  const { pendingConfirmation, running } = useAgentThreadsStore(
    useShallowSelector((store) => {
      const thread = store.activeId ? store.threads[store.activeId] : undefined;

      return {
        pendingConfirmation: thread?.pendingConfirmation ?? null,
        running: thread?.state === "running",
      };
    }),
  );

  // The card's Approve/Deny settle the active chat's in-flight confirmation through
  // the provider (resolving the run's parked workflow); a question card's option tap
  // settles the card and sends the label as the reply; a suggestions-card row tap
  // stages that route for editing through the provider's client-side chain. Reading
  // these here keeps the shared view a presentational leaf.
  const { answerQuestion, chooseSuggestion, previewCandidate, resolveConfirmation, submit } =
    useAgentThreads();

  // The live suggest-session slice the suggestions card renders against: the seed
  // the map is previewing (so the emphasized row and the drawn line agree) and
  // whether the session has a request out (the picked row's loader). Narrow
  // selectors, so only those flips re-render this view.
  //
  // `generating` is the session's own in-flight marker and applyCandidate raises it
  // for the length of the pick, so the loader means what the row shows: THIS pick is
  // landing. It is display only: a second tap is refused by the provider, which is
  // the only place that knows a chain is out.
  const previewedSeed = useUiStore((state) => state.suggestSession?.selectedSeed ?? null);
  const suggestionsStaging = useUiStore(
    (state) => state.suggestSession?.status.kind === "generating",
  );

  // The pins the suggestions card shows, off the same live session the suggestions panel
  // pins in: a pin in either place is the one `studio.itinerary.suggest.toggleKeep` flips, so
  // the next batch keeps it whichever surface asks for it. The session's candidate list keeps
  // its identity across a hover (a preview moves only the selected seed), so the map is built
  // again only when a pin or a batch lands.
  const sessionCandidates = useUiStore(
    (state) => state.suggestSession?.candidates ?? NO_CANDIDATES,
  );
  const suggestionPins = useMemo(
    () => new Map(sessionCandidates.map((candidate) => [candidate.seed, candidate.kept])),
    [sessionCandidates],
  );
  const toggleSuggestionPin = useSuggestionPin();

  // The suggestions card's quiet footer action: ask the run for a different batch
  // without the user having to type it. It travels the ordinary submit path, so
  // the request shows as the user's own bubble and the open cards settle inert.
  const requestMoreSuggestions = useCallback(() => {
    submit(words.prompt.suggestionsMoreMessage);
  }, [submit, words]);

  // The run this transcript belongs to. A rating names a run, so without one there
  // is nothing to attach it to and the thumbs stay hidden.
  const runId = useAgentThreadsStore((store) =>
    store.activeId ? (store.threads[store.activeId]?.runId ?? null) : null,
  );

  // Ratings are local to the mounted panel rather than stored or re-read. The
  // recorded row is engineering telemetry with no read path, so the only thing this
  // state is for is showing the user which thumb they just pressed.
  //
  // Keyed by run AND index, because the index alone is not unique across the panel.
  // This component mounts ONCE and every AI tab renders through it, so a bare index
  // key would paint thread A's thumb under thread B's reply of the same position once
  // the reader switched tabs: a rating the reader never gave, on an answer they may not
  // agree with. The write path names the run as well.
  const [ratings, setRatings] = useState<Record<string, MessageRating>>({});

  // The rating a message currently shows, resolved for THIS run. Rebuilt only when
  // the run or the recorded set changes, so a streaming token does not re-derive it.
  const runRatings = useMemo((): Record<number, MessageRating> => {
    if (!runId) {
      return {};
    }

    const prefix = `${runId}:`;

    return Object.fromEntries(
      Object.entries(ratings)
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, rating]) => [Number(key.slice(prefix.length)), rating]),
    );
  }, [ratings, runId]);

  const rateMessage = useCallback(
    (messageIndex: number, rating: MessageRating) => {
      if (!runId) {
        return;
      }

      setRatings((current) => ({ ...current, [`${runId}:${messageIndex}`]: rating }));

      // Deliberately swallowed. A rating that failed to record is not worth
      // interrupting someone to report, and retrying it would be worse: the write
      // is append-only, so a retry that actually succeeded twice would read as two
      // separate opinions.
      void api?.client.agent.runs
        .postAgentRunFeedback({ body: { message_index: messageIndex, rating }, run_id: runId })
        .catch(() => undefined);
    },
    [api, runId],
  );

  return (
    // `emptyHintInset="xxs"` stacks on the transcript region's `sm` top inset (see
    // PromptPanelConversation) so the empty hint seats `md` below the header divider,
    // level with the editor's "Ask the co-pilot" ask bar.
    //
    // The co-pilot mounts every slot the shared view offers: its runs ask structured
    // questions, suggest route candidates, and park on destructive-tool approvals.
    <ChatTranscript
      emptyHint={words.prompt.emptyHint}
      emptyHintInset="xxs"
      entries={transcript}
      running={running}
    >
      <ChatTranscript.Questions onAnswer={answerQuestion} />
      <ChatTranscript.Suggestions
        onPreview={previewCandidate}
        onRequestMore={requestMoreSuggestions}
        onSelect={chooseSuggestion}
        onToggle={toggleSuggestionPin}
        pins={suggestionPins}
        previewedSeed={previewedSeed}
        staging={suggestionsStaging}
        unitFormat={unitFormat}
      />
      {/* A rating names a run, so without one there is nothing to attach it to and
          the slot stays unmounted: no thumbs render at all. */}
      {runId ? <ChatTranscript.Feedback onRate={rateMessage} ratings={runRatings} /> : null}
      <ChatTranscript.Confirmations onResolve={resolveConfirmation} pending={pendingConfirmation} />
    </ChatTranscript>
  );
};
