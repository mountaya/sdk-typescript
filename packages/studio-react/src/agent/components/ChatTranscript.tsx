import { Box, Button, Group, List, Loader, Paper, ScrollArea, Stack, Text } from "@mantine/core";
import type { CSSProperties, ReactElement, ReactNode, RefObject } from "react";
import {
  Children,
  createContext,
  isValidElement,
  lazy,
  memo,
  Suspense,
  use,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";

import { inDevelopment } from "@mountaya/elements";
import type {
  PendingConfirmation,
  QuestionEntry,
  SuggestionCardCandidate,
  SuggestionsEntry,
  TranscriptEntry,
} from "@mountaya/elements/agent";
import { isPinnedToBottom } from "@mountaya/elements/agent";
import { MountayaElementsError } from "@mountaya/elements/errors";
import {
  formatDistance,
  formatDuration,
  formatElevation,
  type UnitFormatOptions,
} from "@mountaya/elements/profile";
import { SUGGESTION_MAX_KEPT } from "@mountaya/studio";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { ErrorAlert } from "../../primitives/components/ErrorAlert.js";
import { WarningAlert } from "../../primitives/components/WarningAlert.js";
import { SuggestionList } from "../../rows/components/SuggestionList.js";
import {
  SuggestionRowLayout,
  SuggestionRowPin,
} from "../../rows/components/SuggestionRowLayout.js";
import { iconSizes } from "../../rules/sizing.js";
import { ActivityRow } from "./ActivityRow.js";
import { MessageFeedback, type MessageRating } from "./MessageFeedback.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["prompt"] as const;

/**
 * AgentMarkdown is code-split: it pulls react-markdown + remark-gfm, a chain only
 * the assistant turns need, so the chunk loads the first time a reply renders
 * rather than riding the statically imported chat surfaces. React.lazy needs a
 * default export, so the named component export is adapted here at the single
 * mount site: the ONE lazy site both the co-pilot panel and the video director
 * share, so neither surface's initial chunk ever pulls the markdown chain.
 * While the chunk loads, the Suspense fallback shows the same plain text, so the
 * first streamed reply is never blank.
 */
const AgentMarkdown = lazy(() =>
  import("./AgentMarkdown.js").then((module) => ({ default: module.AgentMarkdown })),
);

/**
 * userTurnStyle right-aligns a user turn's bubble and caps its width, so the
 * reader's own words read as a distinct chat bubble rather than a full-width block;
 * Mantine has no per-item alignment shortcut on Stack. Hoisted so each streamed
 * token reuses the object rather than rebuilding it per entry.
 */
const userTurnStyle = { alignSelf: "flex-end", maxWidth: "85%" } satisfies CSSProperties;

/**
 * agentTurnStyle lets every agent-side turn (a markdown reply, an error alert, a
 * tool-activity row, the thinking indicator, the confirmation card) span the
 * transcript's full column width. The assistant's prose then reads at full width for
 * legibility (the way a chat renders assistant text), while the user bubble stays
 * capped and right-aligned so the two speakers stay visually distinct. Mantine has
 * no per-item alignment shortcut on Stack. Hoisted so each streamed token reuses the
 * object rather than rebuilding it per entry.
 */
const agentTurnStyle = { alignSelf: "stretch" } satisfies CSSProperties;

/**
 * QuestionsSlotProps carry the question capability: the handler that sends a picked
 * option's label as the user's reply and settles the card.
 */
export interface QuestionsSlotProps {
  /** Sends the picked option's label as the reader's reply, and settles the question's card. */
  readonly onAnswer: (entryId: string, label: string) => void;
}

/**
 * SuggestionsSlotProps carry the route-suggestion capability: the pick handler (the
 * host stages the chosen route as an editable draft with its segment open, settles
 * the card, and sends the card-composed label as the user's reply), the hover/focus
 * preview, the pin and the pins the live suggest session holds (a pinned candidate
 * comes back in the next batch, the way the suggestions panel's pin works), the
 * "different options" request, the seed the map is currently previewing (that row
 * reads selected, taken from the live suggest session so the card and the map agree),
 * whether the session has a request out (the picked row shows a loader and the card's
 * other rows go inert for its duration), and the reader's unit format the metric lines
 * are rendered in.
 *
 * Every field is required, because they are one capability rather than independent
 * options: a surface that can stage a route can preview and pin one, knows its own
 * session state, and knows its reader's units. Letting any of them be omitted is how a
 * card ends up quietly rendering half of itself.
 */
export interface SuggestionsSlotProps {
  /** Stages the picked route as an editable draft, and sends the card's label as the reply. */
  readonly onSelect: (entryId: string, seed: number, label: string) => void;
  /** Paints one candidate route on the map, as a row is hovered or focused. */
  readonly onPreview: (candidateSeed: number) => void;
  /** Asks the run for different options. */
  readonly onRequestMore: () => void;
  /** Pins or unpins one candidate, by its seed, so the next batch keeps or drops it. */
  readonly onToggle: (candidateSeed: number) => void;
  /**
   * The live suggest session's candidates, each seed to whether it is pinned. A row whose seed
   * is absent belongs to a batch the session no longer holds, and its pin takes no change.
   */
  readonly pins: ReadonlyMap<number, boolean>;
  /** The seed the map previews, whose row reads selected, or null. */
  readonly previewedSeed: number | null;
  /** Whether the suggest session has a request out, which holds the card's rows inert. */
  readonly staging: boolean;
  /** The reader's units, which the candidates' metric lines are written in. */
  readonly unitFormat: UnitFormatOptions;
}

/**
 * FeedbackSlotProps carry the rating capability: the recorder, which names an
 * assistant message by its zero-based index among the run's replies, and the ratings
 * already recorded under those same indexes.
 */
interface FeedbackSlotProps {
  /** Records a rating of the reply at a zero-based index among the run's replies. */
  readonly onRate: (messageIndex: number, rating: MessageRating) => void;
  /** The ratings already recorded, by the same indexes. */
  readonly ratings: Readonly<Record<number, MessageRating>>;
}

/**
 * ConfirmationsSlotProps carry the in-chat destructive-tool approval: the decision
 * the run is parked on (null while it is not waiting on one) and the resolver that
 * settles it.
 */
interface ConfirmationsSlotProps {
  /** Settles the parked decision with the reader's answer. */
  readonly onResolve: (approved: boolean) => void;
  /** The decision the run is parked on, or null while it waits on none. */
  readonly pending: PendingConfirmation | null;
}

/**
 * Confirmations mounts the in-chat approval a run parks on before it will call a
 * destructive tool.
 *
 * Like every slot it renders nothing where it is written: ChatTranscript reads its
 * props off the element. A slot is a declaration of what this surface can do, not a
 * place in the layout.
 */
const Confirmations = (_props: ConfirmationsSlotProps): null => null;

/**
 * Feedback mounts the thumbs under every settled assistant reply.
 *
 * It is the one slot whose absence is not an error: feedback is an adornment on a
 * turn every surface already renders, not a turn kind of its own, so a surface that
 * does not collect ratings simply shows no thumbs. The co-pilot mounts it only once
 * its run has an id, since a rating names a run.
 */
const Feedback = (_props: FeedbackSlotProps): null => null;

/**
 * Questions mounts the structured-question turn: the assistant asks, its options
 * render as buttons, and a tap sends the label as the reply.
 */
const Questions = (_props: QuestionsSlotProps): null => null;

/**
 * Suggestions mounts the route-candidate turn: a generated batch renders as the
 * conversation's own suggestions list, hover previews a route on the map and a tap
 * stages it for editing.
 */
const Suggestions = (_props: SuggestionsSlotProps): null => null;

/**
 * QuestionsSlotContext publishes the mounted question capability to every question
 * card, so the entry loop hands a card its entry and nothing else. Undefined means
 * the surface mounted no {@link Questions} slot, which is what makes a question turn
 * on that surface a contract error rather than a card that renders read-only.
 */
const QuestionsSlotContext = createContext<QuestionsSlotProps | undefined>(undefined);

/**
 * SuggestionsSlotContext publishes the mounted route-suggestion capability to every
 * suggestions card. It is deliberately its OWN context rather than a field on a
 * combined one: `previewedSeed` moves on every hover, and a shared value would drag
 * every question card and every thumbs pair through that re-render for a highlight
 * none of them show.
 */
const SuggestionsSlotContext = createContext<SuggestionsSlotProps | undefined>(undefined);

/**
 * TranscriptSlots is the set of capabilities one surface mounted, read off the slot
 * elements it passed as children. An absent field is an absent capability: the
 * transcript never substitutes a default for one.
 */
interface TranscriptSlots {
  confirmations?: ConfirmationsSlotProps | undefined;
  feedback?: FeedbackSlotProps | undefined;
  questions?: QuestionsSlotProps | undefined;
  suggestions?: SuggestionsSlotProps | undefined;
}

/**
 * isSlot narrows one child of ChatTranscript to a given slot element, so that slot's
 * props are read at their declared type with no cast: matching on the slot
 * component's own identity is what guarantees the shape. Object.is compares the two
 * without asking TypeScript to relate a generic component to React's own element-type
 * union, which it cannot.
 */
const isSlot = <P,>(node: ReactNode, slot: (props: P) => null): node is ReactElement<P> =>
  isValidElement(node) && Object.is(node.type, slot);

/**
 * readSlots collects the capabilities a surface mounted. Anything that is not a slot
 * element is ignored, so a caller may render a slot conditionally (the co-pilot mounts
 * feedback only once its run has an id) and the `null` that leaves behind costs
 * nothing.
 */
const readSlots = (children: ReactNode): TranscriptSlots => {
  const slots: TranscriptSlots = {};

  Children.forEach(children, (child) => {
    if (isSlot(child, Confirmations)) {
      slots.confirmations = child.props;
    } else if (isSlot(child, Feedback)) {
      slots.feedback = child.props;
    } else if (isSlot(child, Questions)) {
      slots.questions = child.props;
    } else if (isSlot(child, Suggestions)) {
      slots.suggestions = child.props;
    }
  });

  return slots;
};

/**
 * sameSlotProps compares two slot prop records field by field. A slot's props are a
 * flat bag of the surface's own values and callbacks, so field identity is exactly
 * the right grain: it is what tells "the same surface, re-rendered" apart from "the
 * surface changed something".
 */
const sameSlotProps = <P extends object>(previous: P | undefined, next: P | undefined): boolean => {
  if (previous === undefined || next === undefined) {
    return previous === next;
  }

  // Object.keys answers string[]; the keys are P's own, read off a P.
  const keys = Object.keys(previous) as (keyof P)[];

  return (
    keys.length === Object.keys(next).length &&
    keys.every((key) => Object.is(previous[key], next[key]))
  );
};

/**
 * useSlot latches one slot's props so the context value built from them keeps its
 * identity for as long as the surface's own values do.
 *
 * This is the load-bearing half of the slot API. JSX rebuilds a slot element's props
 * object on every render of the surface, so publishing it straight into context would
 * hand every consumer a new value on every streamed token, and a context change
 * re-renders a consumer even when React.memo would have held it on its props. The
 * memoized question and suggestion cards would then be rebuilt on each token of an
 * unrelated turn, which is precisely the cost they are memoized to avoid.
 *
 * The latch is the same shape as zustand's useShallow: a pure last-value cache,
 * recomputed and compared from the current props on every render, so a render React
 * discards can only ever leave behind a different reference holding the same field
 * values.
 */
const useSlot = <P extends object>(next: P | undefined): P | undefined => {
  const latched = useRef<P | undefined>(undefined);
  if (!sameSlotProps(latched.current, next)) {
    latched.current = next;
  }

  return latched.current;
};

/**
 * warningLineKeys pairs each warning line with a stable React key.
 *
 * The key is the line's text plus how many times that text has already appeared, which is what
 * identifies a line in a list that is appended to once and never reordered or filtered. The
 * wire array is carried verbatim, so two retrieved skills promising the same criterion produce
 * the same sentence twice: the text alone is not a key, and a bare index only approximates one.
 */
const warningLineKeys = (lines: readonly string[]): Array<[string, string]> => {
  const seen = new Map<string, number>();

  return lines.map((line) => {
    const occurrence = seen.get(line) ?? 0;
    seen.set(line, occurrence + 1);

    return [`${line}#${occurrence}`, line];
  });
};

/**
 * missingSlot answers a turn kind whose slot the surface never mounted.
 *
 * In development it throws, and that is the point of the slot API: the alternative, rendering the
 * card read-only because its handler happens to be absent, is a degradation nobody notices until
 * a user reports that tapping an option does nothing. Every studio chat surface is mounted inside
 * StudioSectionBoundary, so the throw surfaces as that panel's retry card and a console trace
 * and never takes the route down.
 *
 * In production it renders nothing for that one turn and lets the rest of the conversation
 * stand: throwing there would trade a missing card for a blanked conversation, a worse failure
 * than the one it reports. {@link inDevelopment} decides which of the two a page is.
 *
 * @param role The role of the turn that has no slot.
 * @param slot The name of the slot that turn needs, as it is written after `ChatTranscript.`.
 * @returns `null`, the nothing a production page renders for that turn.
 * @throws {MountayaElementsError} In development, naming the turn and the slot to mount.
 */
const missingSlot = (role: string, slot: string): null => {
  if (inDevelopment()) {
    throw new MountayaElementsError(
      `ChatTranscript received a "${role}" turn but no <ChatTranscript.${slot}> slot is mounted. Mount the slot on this surface, or stop its bus producing that turn kind.`,
    );
  }

  return null;
};

/**
 * ConfirmationCardProps carry the destructive action the agent is waiting on: the
 * tool `name` interpolated into the localized title, an optional human `summary` of
 * what it does, and the approve/deny handlers wired to the surface's in-chat
 * confirmation resolver.
 */
interface ConfirmationCardProps {
  name: string;
  onApprove: () => void;
  onDeny: () => void;
  summary: string | null;
}

/**
 * ConfirmationCard is the in-chat approval prompt for a destructive tool the agent
 * wants to run: an assistant-aligned bordered card that stands in for the thinking
 * dots while the run awaits the user's decision (the agent is waiting on the user,
 * not thinking). It is deliberately NOT a modal (a chat surface must never raise a
 * fullscreen dialog while it works), so the approval lives in the conversation. The
 * destructive treatment (a red filled Approve) follows the studio's confirm convention
 * since these prompts exist only for destructive tools. It focuses the safe Deny
 * action on mount so a keyboard user lands on the non-destructive choice; the
 * transcript's own log region announces its arrival, and the focus move puts the
 * card under the reader's cursor besides. The decision unmounts the card, so the
 * host returns focus to that log region rather than letting it fall to <body>.
 */
const ConfirmationCard = ({ name, onApprove, onDeny, summary }: ConfirmationCardProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const denyRef = useRef<HTMLButtonElement>(null);

  // Land keyboard focus on the safe choice the moment the card appears, so the
  // destructive Approve is never the default target.
  useEffect(() => {
    denyRef.current?.focus();
  }, []);

  return (
    <Paper p="sm" withBorder>
      <Stack>
        <Text fw={500}>{words.prompt.confirmTitle(name)}</Text>
        {summary ? <Text c="dimmed">{summary}</Text> : null}
        <Group justify="flex-end">
          <Button onClick={onDeny} ref={denyRef} variant="default">
            {words.prompt.confirmDeny}
          </Button>
          <Button color="red" onClick={onApprove} variant="filled">
            {words.prompt.confirmApprove}
          </Button>
        </Group>
      </Stack>
    </Paper>
  );
};

/**
 * QuestionCardProps carry one structured question to render. That is the whole prop
 * list: the answer handler is the surface's Questions capability, read off the slot
 * context, so a card cannot be mounted on a surface that has no way to reply.
 */
interface QuestionCardProps {
  entry: QuestionEntry;
}

/**
 * QuestionCardBase renders the assistant's structured question: the question with
 * its options as full-width buttons the user picks from, so answering is one
 * tap instead of typing the choice back. Picking an option sends its label as
 * the user's reply through the ordinary send path; the card then settles inert
 * with the pick marked, and stays in the history as the record of what was
 * asked and chosen. A question superseded by a typed reply settles with no
 * pick. It is deliberately NOT a modal, exactly like the confirmation card: the
 * conversation is where the agent asks and the user answers.
 *
 * Its options are words, not entities: tapping one says something, and that is
 * the whole contract. Route candidates are the other kind of choice (a pick
 * there has to stage a route), and they render through the suggestions card below,
 * off the live suggest session rather than off anything the model retyped.
 *
 * Memoized as {@link QuestionCard}: a question entry is a stable object the
 * moment it lands, so re-rendering it costs a full option list for nothing every
 * time a sibling turn streams a token.
 */
const QuestionCardBase = ({ entry }: QuestionCardProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const slot = use(QuestionsSlotContext);

  // The slot contract is stated here, where the capability is consumed, so there is
  // exactly one check and the option handler below needs no optional call.
  if (slot === undefined) {
    return missingSlot(entry.role, "Questions");
  }

  // A settled card renders inert. It reports through `aria-disabled` +
  // `data-disabled` rather than the native attribute, which would take the option
  // away from the keyboard at the worst moment: the button the user just activated
  // settles the card under their own focus, and a natively disabled control drops
  // that focus to <body>, leaving the settled card unreachable, so the record of
  // what was asked and chosen can no longer be read back. Mantine styles
  // `data-disabled` exactly as `:disabled`, so the treatment is the same; the press
  // guard replaces the one thing the native attribute did enforce.
  const inert = entry.settled;

  return (
    <Paper p="sm" withBorder>
      <Stack gap="xs">
        <Text fw={500}>{entry.question}</Text>
        {entry.options.map((option) => {
          const picked = entry.selected === option.label;

          return (
            <Button
              aria-disabled={inert}
              className={"mtya-chat-option-row"}
              data-disabled={inert || undefined}
              fullWidth
              h="auto"
              justify="flex-start"
              key={option.label}
              leftSection={picked ? <Glyph name="check" size={iconSizes.sm} /> : undefined}
              onClick={() => {
                if (!inert) {
                  slot.onAnswer(entry.id, option.label);
                }
              }}
              py="xs"
              variant="default"
            >
              <Stack className={"mtya-chat-option-body"} gap={0}>
                <Text fw={500} size="sm">
                  {option.label}
                </Text>
                {option.description ? (
                  <Text c="dimmed" size="xs">
                    {option.description}
                  </Text>
                ) : null}
              </Stack>
            </Button>
          );
        })}
        {entry.settled ? null : (
          <Text c="dimmed" size="xs">
            {words.prompt.questionCaption}
          </Text>
        )}
      </Stack>
    </Paper>
  );
};

const QuestionCard = memo(QuestionCardBase);

/**
 * SuggestionsCardRowProps carry one candidate of a suggestions card and the states it renders
 * in, each derived by the card from its entry and its slot, so a row re-renders only when its
 * own state moves (a hover moves the preview across two rows, not every row of every card).
 */
interface SuggestionsCardRowProps {
  /** Whether this row's pick is the one landing, which shows its loader. */
  readonly busy: boolean;
  /** The candidate, as the card's entry snapshotted it. */
  readonly candidate: SuggestionCardCandidate;
  /** Whether the card settled on this candidate, which marks it as the pick. */
  readonly chosen: boolean;
  /** The id of the card, which a pick names. */
  readonly entryId: string;
  /** Whether the row takes no action: its card is settled, or a pick is landing. */
  readonly inert: boolean;
  /** Paints the candidate on the map, by its seed. */
  readonly onPreview: (candidateSeed: number) => void;
  /** Stages the candidate, and sends the pick's label as the reply. */
  readonly onSelect: (entryId: string, seed: number, label: string) => void;
  /** Pins or unpins the candidate, by its seed. */
  readonly onToggle: (candidateSeed: number) => void;
  /** The candidate's pin as the live session holds it, or undefined where it holds no such candidate. */
  readonly pinned: boolean | undefined;
  /** Whether the session holds as many pins as a set keeps, which disables an unpinned pin. */
  readonly pinsFull: boolean;
  /** The candidate's place on the card, from one, which its name and its pick message read. */
  readonly position: number;
  /** Whether this candidate is the one the map previews, or the card's pick. */
  readonly selected: boolean;
  /** Whether the card is settled, which drops the pins and marks the pick instead. */
  readonly settled: boolean;
  /** The reader's units, which the metric line is written in. */
  readonly unitFormat: UnitFormatOptions;
}

/**
 * SuggestionsCardRowBase is one candidate of a suggestions card, in the row the suggestions
 * panel offers its candidates in ({@link SuggestionRowLayout}): the same swatch, metric line,
 * spacing, selected edge and pin, so a candidate offered in the panel and the same candidate
 * offered in the conversation read as one thing.
 *
 * What differs is the click, because the conversation has no footer to commit a pick: hovering
 * or focusing the row previews the route on the map exactly as in the panel, and a click on its
 * metric line picks it. The pin is the panel's pin, offered while the card is open; once the card
 * settles the pin gives way to the check that marks the pick.
 *
 * Memoized as {@link SuggestionsCardRow}: every row formats a distance, an ascent and a
 * duration, and the card it sits in re-renders on every hover.
 */
const SuggestionsCardRowBase = ({
  busy,
  candidate,
  chosen,
  entryId,
  inert,
  onPreview,
  onSelect,
  onToggle,
  pinned,
  pinsFull,
  position,
  selected,
  settled,
  unitFormat,
}: SuggestionsCardRowProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  // A flat route carries no ascent, so the ↗ caption and its separator drop out, exactly as
  // in the panel's rows.
  const distance = formatDistance(candidate.distanceMeters, unitFormat);
  const ascent =
    candidate.ascentMeters > 0 ? formatElevation(candidate.ascentMeters, unitFormat) : "";
  const duration = formatDuration(candidate.durationSeconds, unitFormat);

  // The pick's label IS the user's message: it reads back exactly what the row showed, so the
  // conversation records the choice the way the user saw it (and the run reads the same
  // metrics the user compared).
  const metrics = [distance, ascent ? `↗ ${ascent}` : "", duration]
    .filter((part) => part.length > 0)
    .join(" · ");
  const pickLabel = metrics
    ? words.prompt.suggestionsPickMessage(position, metrics)
    : words.prompt.suggestionsPickMessageBare(position);

  const { seed } = candidate;
  const pick = useCallback(() => {
    onSelect(entryId, seed, pickLabel);
  }, [entryId, onSelect, pickLabel, seed]);
  const preview = useCallback(() => {
    onPreview(seed);
  }, [onPreview, seed]);
  const toggle = useCallback(() => {
    onToggle(seed);
  }, [onToggle, seed]);

  return (
    <SuggestionRowLayout
      ascent={ascent}
      busy={busy}
      color={candidate.color}
      distance={distance}
      duration={duration}
      inert={inert}
      label={words.prompt.suggestionsRowAria(position)}
      onBodyClick={pick}
      onPreview={preview}
      selected={selected}
    >
      {settled ? (
        chosen ? (
          <Glyph name="check" size={iconSizes.sm} />
        ) : null
      ) : (
        // A pin the live session holds no candidate for (a batch it no longer shows) takes no
        // change, and neither does an unpinned one once the session holds as many as it keeps.
        <SuggestionRowPin
          checked={pinned === true}
          disabled={inert || pinned === undefined || (pinned === false && pinsFull)}
          label={words.prompt.suggestionsPinAria}
          onToggle={toggle}
        />
      )}
    </SuggestionRowLayout>
  );
};

const SuggestionsCardRow = memo(SuggestionsCardRowBase);

/**
 * SuggestionsCardProps carry one generated route-candidate batch to render. That is
 * the whole prop list: everything the rows need to be picked, previewed, pinned,
 * regenerated and formatted is the surface's Suggestions capability, read off the slot
 * context.
 */
interface SuggestionsCardProps {
  entry: SuggestionsEntry;
}

/**
 * SuggestionsCardBase renders a generated route-candidate batch in the frame the suggestions
 * panel offers its candidates in ({@link SuggestionList}): the dimmed label with the pin hint
 * in its info tooltip and the candidate count, over the bordered box of rows (see
 * {@link SuggestionsCardRow}). Clicking a row confirms the pick: the host stages that route as
 * an editable draft with its segment open for editing, and the card settles inert with the pick
 * marked, staying in the history as the record of what was chosen. A batch superseded by a typed
 * reply or a regenerate settles with no pick.
 *
 * Under the frame, while the card is open, sit what only the conversation has: the caption
 * saying a click picks (in the panel a click previews, and the footer commits), and the quiet
 * action that asks the run for a different batch without the user having to type it. It is
 * deliberately NOT a modal and NOT a side panel: the conversation is where the co-pilot suggests
 * and the user decides.
 *
 * Memoized as {@link SuggestionsCard}: a settled batch is a stable entry, and re-rendering it
 * on every streamed token of an unrelated turn would rebuild every one of its rows. The
 * `unitFormat` on its slot has to be a stable reference for that to hold, and useStudioUnits
 * memoizes its result for exactly this.
 */
const SuggestionsCardBase = ({ entry }: SuggestionsCardProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const slot = use(SuggestionsSlotContext);

  // The slot contract is stated here, where the capability is consumed, so there is
  // exactly one check and the rows below need no optional calls.
  if (slot === undefined) {
    return missingSlot(entry.role, "Suggestions");
  }

  const { onSelect, onPreview, onRequestMore, onToggle, pins, previewedSeed, staging, unitFormat } =
    slot;
  const { settled } = entry;

  let pinnedCount = 0;
  for (const pinned of pins.values()) {
    if (pinned) {
      pinnedCount += 1;
    }
  }
  const pinsFull = pinnedCount >= SUGGESTION_MAX_KEPT;

  return (
    <Stack gap="xs">
      <SuggestionList
        count={entry.candidates.length}
        hint={words.prompt.suggestionsHint}
        title={words.prompt.suggestionsTitle}
      >
        {entry.candidates.map((candidate, index) => (
          <SuggestionsCardRow
            // While the pick applies, the picked row (which the hover or focus preview just
            // made the previewed one) shows the loader, and every row goes inert for the
            // length of it, so the card reads as busy on the one route the user chose.
            busy={!settled && staging && previewedSeed === candidate.seed}
            candidate={candidate}
            chosen={entry.chosenSeed === candidate.seed}
            entryId={entry.id}
            // A decided card, and every row while a pick is landing, render inert: a second
            // pick while the first is landing would apply two routes to one itinerary, and a
            // decided card that still previewed on hover would drive the map off a batch
            // decided turns ago.
            inert={settled || staging}
            key={candidate.seed}
            onPreview={onPreview}
            onSelect={onSelect}
            onToggle={onToggle}
            pinned={pins.get(candidate.seed)}
            pinsFull={pinsFull}
            position={index + 1}
            // The previewed row carries the edge the panel's selected row paints, so the row
            // and the line drawn on the map agree at a glance; a settled card singles out its
            // pick the same way.
            selected={
              settled ? entry.chosenSeed === candidate.seed : previewedSeed === candidate.seed
            }
            settled={settled}
            unitFormat={unitFormat}
          />
        ))}
      </SuggestionList>
      {settled ? null : (
        // Stacked, not side by side: the panel is narrow enough that a caption
        // sharing a row with the button would clip the button's label.
        <Stack align="flex-start" gap="xxs">
          <Text c="dimmed" size="xs">
            {words.prompt.suggestionsCaption}
          </Text>
          <Button
            disabled={staging}
            onClick={onRequestMore}
            px={0}
            size="compact-xs"
            variant="subtle"
          >
            {words.prompt.suggestionsMore}
          </Button>
        </Stack>
      )}
    </Stack>
  );
};

const SuggestionsCard = memo(SuggestionsCardBase);

/**
 * ChatTranscriptProps carry one conversation to render: its role-structured
 * `entries`, the live `running` flag the thinking indicator trails on, an optional
 * `emptyHint` shown before the first turn (both surfaces pass one; omitted, an empty
 * transcript renders nothing) whose vertical inset `emptyHintInset` a surface tunes, an
 * optional `maxHeight` that bounds the scroller (the director's rail chat) instead of the
 * full-height fill (the co-pilot panel), and the capability slots this surface mounts as
 * `children`.
 *
 * `entries` and `running` are props rather than slots because they are the data every
 * chat surface has. Everything a particular TURN KIND needs is a slot instead, so a
 * surface declares what it can do once and no card has to branch on whether its
 * handler happens to have been passed.
 */
interface ChatTranscriptProps {
  /**
   * The capability slots this surface mounts: `ChatTranscript.Questions`,
   * `.Suggestions`, `.Feedback`, `.Confirmations`, in any order. They render nothing
   * where they are written (the transcript reads their props and publishes them to
   * the turn bodies), and anything that is not a slot is ignored, so a slot may be
   * mounted conditionally.
   */
  readonly children?: ReactNode;
  /** The line shown before the first turn. Omitted, an empty transcript renders nothing. */
  readonly emptyHint?: string | undefined;
  /**
   * The empty hint's vertical inset, as a spacing step of the studio's theme. The co-pilot
   * panel tightens it so the hint aligns with its ask bar (its transcript region already insets
   * the top); the director's rail chat keeps the default breathing room, having no padded
   * region.
   * @default "sm"
   */
  readonly emptyHintInset?: "xxs" | "xs" | "sm" | "md" | "lg" | "xl" | undefined;
  /** The conversation's turns, oldest first. */
  readonly entries: readonly TranscriptEntry[];
  /**
   * The scroller's maximum height in pixels. Stated, the transcript grows to it and scrolls
   * past it. Omitted, the transcript fills the height its parent gives it.
   */
  readonly maxHeight?: number | undefined;
  /** Whether a turn is streaming, which is what the thinking indicator trails on. */
  readonly running: boolean;
}

/** What {@link useFollowToBottom} hands the scroller it follows. */
interface FollowToBottom {
  /** The scroller's scroll handler, which is what tells a reader moving up from content growing. */
  readonly trackScroll: () => void;
  /** The scroll viewport the follow reads and writes. */
  readonly viewportRef: RefObject<HTMLDivElement | null>;
}

/**
 * useFollowToBottom keeps a transcript's newest line in view while its reader is at the bottom,
 * and leaves a reader who scrolled up where they are.
 *
 * Its three arguments are read by nothing in its body: they are what schedules the follow, after
 * a turn lands, after a confirmation card appears or clears, and on every commit of a running
 * stream.
 *
 * @param entries The entries on screen, a new array per committed update.
 * @param pendingConfirmation The confirmation card showing, or null.
 * @param running Whether a turn is streaming.
 */
const useFollowToBottom = (
  entries: readonly TranscriptEntry[],
  pendingConfirmation: PendingConfirmation | null,
  running: boolean,
): FollowToBottom => {
  // The scroll viewport, so new content can follow to the bottom without the reader
  // having to chase it. Whether to follow lives in a ref (never a render input):
  // it starts pinned (a chat opens on its latest turn), drops to false the moment
  // the reader scrolls up to revisit earlier turns, and re-arms when they return to
  // the bottom, so a streaming reply keeps the newest line in view yet never yanks
  // someone away from the history they are reading.
  const viewportRef = useRef<HTMLDivElement>(null);
  const pinnedRef = useRef(true);

  // The animation frame the follow to the bottom is scheduled into, while one is: the
  // commits a fast stream makes within one frame share it (see the follow below).
  const followFrameRef = useRef<number | null>(null);

  // The offset the viewport was last known pinned at, written by the follow and by a scroll
  // that finds the reader at the bottom, and null until one of them has. While a follow is
  // scheduled, a scroll from here or below it is the content growing under the reader rather
  // than the reader moving up.
  const pinnedTopRef = useRef<number | null>(null);

  // A browser dispatches a frame's scroll events before its animation frame callbacks, so
  // the event the last follow's own write queued can arrive after a commit grew the reply
  // and before the frame that follows it. It measures the growth, not the reader, so while
  // a follow is scheduled only a move up from where the viewport was last pinned unpins it.
  const trackScroll = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport) {
      return;
    }

    const pinnedTop = pinnedTopRef.current;
    const heldForFollow =
      pinnedRef.current &&
      followFrameRef.current !== null &&
      pinnedTop !== null &&
      viewport.scrollTop >= pinnedTop;
    pinnedRef.current = heldForFollow || isPinnedToBottom(viewport);
    if (pinnedRef.current) {
      pinnedTopRef.current = viewport.scrollTop;
    }
  }, []);

  // Follow new content to the bottom while the reader is pinned there. Keyed on the
  // deferred entries (a fresh array per committed update, so it fires on each
  // streamed commit), the run flag, and the confirmation card, since each changes
  // the content height. The jump is instant (a smooth scroll would queue a backlog
  // of animations under a fast token stream) and gated on `pinnedRef` so a reader
  // who scrolled up is left where they are.
  //
  // The commit only SCHEDULES the jump, into the next animation frame, and a frame
  // already scheduled takes every commit after it. Reading the height is a layout, and
  // read in the commit it forces one per commit, where a fast stream commits more than
  // once a frame; read in the frame it is one read, folded into the layout the browser
  // makes before it paints anyway. The frame is scheduled from a layout effect, so it is
  // the frame that paints the new content: a passive effect would let the browser paint
  // the taller content at the old offset first, and a streamed reply would visibly settle
  // one frame low and then jump.
  //
  // The three values in the dependency list are read by NOTHING in the body, and that is the
  // point: the body reads refs, so the list is what SCHEDULES the re-pin, after a turn lands,
  // after a confirmation card appears or clears, and on every commit of a running stream. The
  // exhaustive list is EMPTY, and an effect with an empty list runs once on mount and never
  // follows the content again, which is the opposite of what a re-pin is for.
  useLayoutEffect(() => {
    if (followFrameRef.current !== null) {
      return;
    }

    followFrameRef.current = requestAnimationFrame(() => {
      followFrameRef.current = null;
      const viewport = viewportRef.current;
      if (viewport && pinnedRef.current) {
        viewport.scrollTop = viewport.scrollHeight;
        pinnedTopRef.current = viewport.scrollTop;
      }
    });
    // oxlint-disable-next-line mountaya/no-extra-effect-deps -- the list schedules, it does not read.
  }, [entries, pendingConfirmation, running]);

  // A frame still scheduled when the transcript unmounts would reach for a viewport that is
  // gone; it is cancelled with the transcript.
  useEffect(
    () => () => {
      if (followFrameRef.current !== null) {
        cancelAnimationFrame(followFrameRef.current);
        followFrameRef.current = null;
      }
    },
    [],
  );

  return { trackScroll, viewportRef };
};

/** TranscriptTurnProps carry one turn of the conversation and what its thumbs read. */
interface TranscriptTurnProps {
  /** The turn. */
  readonly entry: TranscriptEntry;
  /** The rating capability, latched by {@link useSlot}, or undefined where none is mounted. */
  readonly feedback: FeedbackSlotProps | undefined;
  /** The reply's number as the run numbers it, or undefined for a turn that is no reply. */
  readonly messageIndex: number | undefined;
  /** Whether a turn is streaming: an earlier reply's thumbs are inert for the run's span. */
  readonly running: boolean;
  /** Whether this turn is the reply still streaming, which takes no thumbs yet. */
  readonly streaming: boolean;
}

/**
 * TranscriptTurnBase draws one turn: its body by its kind, and the thumbs under a settled reply.
 *
 * It is memoized, and every prop is a primitive, an entry the store keeps by identity until it
 * changes, or a latched slot, so a token committed on the streaming reply renders that reply and
 * no other turn of the list.
 */
const TranscriptTurnBase = ({
  entry,
  feedback,
  messageIndex,
  running,
  streaming,
}: TranscriptTurnProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    // mantine:exempt (see userTurnStyle and agentTurnStyle): role-aligned
    // placement (the user bubble right, every agent turn full-width). The
    // turn class layers on the wrap + min-width:0 that keep a long token
    // contained.
    <Box
      className={"mtya-chat-turn"}
      style={entry.role === "user" ? userTurnStyle : agentTurnStyle}
    >
      {entry.role === "user" ? (
        // The user turn reads as a soft right-aligned bubble (the radius and
        // wrap live in the userBubble class), rendering its words verbatim.
        <Text
          bg="var(--mantine-color-default-hover)"
          className={"mtya-chat-user-bubble"}
          px="sm"
          py="xs"
        >
          {entry.content}
        </Text>
      ) : entry.role === "error" ? (
        // The assistant's failure reads as its reply to that turn: the shared
        // error alert carries the already-localized (or provider-forwarded)
        // message in the assistant's lane.
        <ErrorAlert>{entry.content}</ErrorAlert>
      ) : entry.role === "activity" ? (
        // The tool action is a permanent, collapsible row at its place in the
        // conversation, so nothing the run did flashes and vanishes.
        <ActivityRow entry={entry} />
      ) : entry.role === "question" ? (
        // The assistant asked the user to pick: the options render as
        // buttons, a tap sends the label as the reply, and the settled
        // card stays in the history as the record of what was chosen. The
        // card reads the answer handler off the Questions slot.
        <QuestionCard entry={entry} />
      ) : entry.role === "suggestions" ? (
        // The run generated route candidates: they render in the
        // suggestions panel's own list (hover previews a route on the
        // map, a tap stages it for editing, a pin keeps it for the next
        // batch), and the settled card stays in the history as the record
        // of what was offered and chosen. The card reads the pick, preview,
        // pin, regenerate and unit format off the Suggestions slot.
        <SuggestionsCard entry={entry} />
      ) : entry.role === "warning" ? (
        // The run answered, and the workspace does not back part of the
        // claim. Orange, not red: the run has not failed, it is handing the
        // user grounds for scepticism about the reply above. The criterion
        // sentences render verbatim, since they were authored for the user.
        <WarningAlert title={words.prompt.checksUnmetTitle}>
          {entry.lines.length === 1 ? (
            <Text size="sm">{entry.lines[0]}</Text>
          ) : (
            <List size="sm">
              {/* Keyed by the line's own OCCURRENCE, which is what identifies it
                  here: the list is appended to once and never reordered or
                  filtered, and the wire array is carried verbatim (two retrieved
                  skills that promise the same criterion produce the same sentence
                  twice), so the sentence alone is not a key. */}
              {warningLineKeys(entry.lines).map(([key, line]) => (
                <List.Item key={key}>{line}</List.Item>
              ))}
            </List>
          )}
        </WarningAlert>
      ) : (
        // The assistant turn renders its markdown source. The fallback shows
        // the same plain text while the markdown chunk loads, so the first
        // streamed reply is never blank, and streaming stays lossless.
        <Suspense fallback={<Text>{entry.content}</Text>}>
          <AgentMarkdown content={entry.content} />
        </Suspense>
      )}
      {feedback !== undefined && messageIndex !== undefined && !streaming ? (
        // Only a SETTLED reply is rateable: thumbs under a turn still
        // streaming would ask for a verdict on a sentence that is not
        // finished yet. Every other reply keeps its thumbs mounted but inert
        // for the run's duration, since the run owns the surface until it settles.
        // `running` is this chat's own run state, so the director chat locks
        // on its run and the co-pilot on its own.
        //
        // The slot's own handler is passed straight through, with the index
        // riding as a prop: an arrow closing over the index here would hand the
        // memoized pair a fresh identity on every streamed token, which is the
        // whole cost the memo exists to avoid.
        <MessageFeedback
          disabled={running}
          messageIndex={messageIndex}
          onRate={feedback.onRate}
          rating={feedback.ratings[messageIndex]}
        />
      ) : null}
    </Box>
  );
};

const TranscriptTurn = memo(TranscriptTurnBase);

/** TranscriptFootProps carry what trails the last turn. */
interface TranscriptFootProps {
  /** The confirmation the run is parked on, or null. */
  readonly pendingConfirmation: PendingConfirmation | null;
  /** Settles that confirmation with the reader's decision. */
  readonly resolveConfirmation: (approved: boolean) => void;
  /** Whether a turn is streaming. */
  readonly running: boolean;
}

/**
 * TranscriptFoot is what trails the last turn: the in-chat approval while the run waits on the
 * reader, the thinking dots while it runs, and nothing at rest.
 */
const TranscriptFoot = ({
  pendingConfirmation,
  resolveConfirmation,
  running,
}: TranscriptFootProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  if (pendingConfirmation) {
    return (
      // mantine:exempt (see agentTurnStyle): the approval card stands in for
      // the thinking dots in the assistant's lane while the run waits on the
      // user's decision (the agent is waiting, not thinking).
      <Box className={"mtya-chat-turn"} style={agentTurnStyle}>
        <ConfirmationCard
          name={pendingConfirmation.name}
          onApprove={() => resolveConfirmation(true)}
          onDeny={() => resolveConfirmation(false)}
          summary={pendingConfirmation.summary}
        />
      </Box>
    );
  }

  if (!running) {
    return null;
  }

  return (
    // mantine:exempt (see agentTurnStyle): the pending-reply indicator sits
    // in the assistant's lane at the left, where the reply's first line will
    // land, so it reads as the assistant composing its next message rather
    // than a stray glyph. It is a pure typing indicator (the permanent
    // activity rows above carry what the run is doing), kept calm with a muted
    // dot color and a little breathing room. Its arrival is an addition to the
    // scroller's log region, which announces it; a live region of its own would
    // nest inside that one and duplicate the announcement.
    //
    // The `thinking` class carries its reduced-motion guard. The theme's
    // respectReducedMotion covers Mantine's JS transitions, not the raw CSS
    // keyframes the dots loader animates on, and this loader has no static
    // variant, so the CSS stops the pulse and leaves the three dots standing,
    // which is what keeps the "composing" signal for a reader who asked for
    // less motion rather than removing it.
    <Box className={`${"mtya-chat-turn"} ${"mtya-chat-thinking"}`} py="xxs" style={agentTurnStyle}>
      <Loader
        aria-label={words.prompt.thinking}
        color="gray"
        role="img"
        size={iconSizes.xs}
        type="dots"
      />
    </Box>
  );
};

/** TranscriptScrollerProps carry the conversation's scroller and the follow it is wired to. */
interface TranscriptScrollerProps extends FollowToBottom {
  /** The turns. */
  readonly children: ReactNode;
  /** The scroller's maximum height in pixels, or undefined to fill the parent's height. */
  readonly maxHeight: number | undefined;
  /** Whether a turn is streaming, which holds the live region's announcement. */
  readonly running: boolean;
  /** The log region, which a decided confirmation returns focus to. */
  readonly scrollerRef: RefObject<HTMLDivElement | null>;
}

/**
 * TranscriptScroller is the conversation's scroller, in both footprints: the co-pilot panel
 * fills its parent's height (the flex space between header and composer), the director's rail
 * chat bounds itself with Autosize so the wizard rail keeps its rhythm.
 *
 * It is also the conversation's ONLY live region. Every turn lands inside it, so the log covers
 * each one as an addition; a card declaring its own polite region would nest inside this one,
 * and nested live regions announce twice or garble the pair into one run-on utterance.
 *
 * `additions` alone, never `additions text`: a streamed reply mutates the text of one node
 * hundreds of times, and with `text` in the set every one of those mutations would be an
 * announceable change, the reader hearing the answer re-read at itself token by token.
 * `aria-busy` carries the reply-complete boundary instead: assistive tech holds its
 * announcement while the region is busy and speaks once the flag clears.
 *
 * The residual: without `text`, growing one entry in place produces no additions event at
 * all, so the clearing `aria-busy` is the only thing that marks the answer. Fully correct is a
 * separate visually-hidden `aria-live="polite"` region carrying only the settled reply, with
 * this scroller demoted to `aria-live="off"`. That splits the announcement from the scroll
 * container and belongs with the structural change that gives the transcript a second region
 * to own.
 */
const TranscriptScroller = ({
  children,
  maxHeight,
  running,
  scrollerRef,
  trackScroll,
  viewportRef,
}: TranscriptScrollerProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const scrollerProps = {
    "aria-busy": running,
    "aria-label": words.prompt.transcriptLabel,
    "aria-live": "polite" as const,
    "aria-relevant": "additions" as const,
    onScrollPositionChange: trackScroll,
    ref: scrollerRef,
    role: "log",
    // Vertical-only scroll: the viewport clips the horizontal axis
    // (overflow-x: hidden), so even if some future turn slipped a wide child
    // past the content-level wrap/scroll guards, it degrades to a clipped edge
    // rather than surfacing a panel-level horizontal scrollbar.
    scrollbars: "y" as const,
    // The log region takes focus after an in-chat confirmation is decided (see
    // resolveConfirmation), so it must be focusable, but only programmatically:
    // a positive tabIndex would put a scroll container in the tab order between
    // the conversation's own controls.
    tabIndex: -1,
    type: "hover" as const,
    viewportRef,
  };

  if (maxHeight !== undefined) {
    return (
      <ScrollArea.Autosize {...scrollerProps} mah={maxHeight}>
        {children}
      </ScrollArea.Autosize>
    );
  }

  return (
    <ScrollArea {...scrollerProps} h="100%">
      {children}
    </ScrollArea>
  );
};

/**
 * ChatTranscriptRoot is the transcript itself: see {@link ChatTranscript} for what it renders
 * and why. A turn is drawn by {@link TranscriptTurn}, what trails the last one by
 * {@link TranscriptFoot}, the scroller by {@link TranscriptScroller}, and the scroll follow by
 * {@link useFollowToBottom}.
 */
const ChatTranscriptRoot = ({
  children,
  emptyHint,
  emptyHintInset = "sm",
  entries,
  maxHeight,
  running,
}: ChatTranscriptProps) => {
  // The capabilities this surface mounted, latched so each one keeps its identity
  // for as long as the surface's own values do (see useSlot).
  const mounted = readSlots(children);
  const confirmations = useSlot(mounted.confirmations);
  const feedback = useSlot(mounted.feedback);
  const questions = useSlot(mounted.questions);
  const suggestions = useSlot(mounted.suggestions);

  const pendingConfirmation = confirmations?.pending ?? null;

  // The streamed turn is non-urgent: every accumulated token rebuilds the
  // transcript array (and the running assistant entry). Deferring lets React
  // coalesce the rapid token bursts and render the latest committed transcript
  // off the urgent path, keeping a sibling composer input responsive while
  // the assistant streams. The full text always lives in the store, so the
  // deferred value loses no tokens: it converges to the latest accumulation.
  const deferredEntries = useDeferredValue(entries);

  const follow = useFollowToBottom(deferredEntries, pendingConfirmation, running);

  // The scroller's own element: the log region, which is the root, not the viewport.
  // A decided confirmation returns focus here (see below), so it carries tabIndex={-1}
  // to be focusable without joining the tab order.
  const scrollerRef = useRef<HTMLDivElement>(null);

  // Deciding the approval unmounts the card the reader's focus is sitting on (the
  // Deny button the card focused on mount), and a removed element takes its focus to
  // <body>, stranding a keyboard user at the top of the document with nothing to
  // resume from. Focus moves to the log region instead: it is the conversation
  // itself, which is exactly where the run's response to the decision arrives.
  const onResolve = confirmations?.onResolve;
  const resolveConfirmation = useCallback(
    (approved: boolean) => {
      onResolve?.(approved);
      scrollerRef.current?.focus();
    },
    [onResolve],
  );

  // Assistant replies numbered as the RUN numbers them, so a rating names the same
  // message the backend will see. The run's own index (carried on the turn itself, set
  // when its `message` event completed the reply) wins wherever it reported one. The
  // local count is a fallback: after a reload mid-run it restarts at zero while the
  // conversation is already several answers in. It is derived from the entry list rather
  // than the array position, because activity rows and errors share the transcript.
  //
  // Keyed on the DEFERRED entries, never the live ones: these numbers address the rows
  // actually on screen.
  const assistantIndexes = useMemo(() => {
    const indexes = new Map<string, number>();
    let next = 0;
    for (const entry of deferredEntries) {
      if (entry.role === "assistant") {
        indexes.set(entry.id, entry.messageIndex ?? next);
        next += 1;
      }
    }

    return indexes;
  }, [deferredEntries]);

  // The reply a run streams is the last reply that answers the last thing the reader said.
  // Between the reader's message and the first token of its answer, the last reply on screen
  // is the settled one before, which keeps its thumbs.
  const streamingId = useMemo(() => {
    const last = deferredEntries.findLast(
      (entry) => entry.role === "assistant" || entry.role === "user",
    );

    return last?.role === "assistant" ? last.id : undefined;
  }, [deferredEntries]);

  const turns =
    deferredEntries.length === 0 && !running ? (
      // Before the first turn: the caller's quiet hint (the co-pilot invites a first
      // prompt; the director invites the first shot direction), or nothing at all when
      // a caller omits it, at the caller's own vertical inset.
      emptyHint ? (
        <Text c="dimmed" py={emptyHintInset}>
          {emptyHint}
        </Text>
      ) : null
    ) : (
      <Stack gap="sm">
        {deferredEntries.map((entry) => (
          <TranscriptTurn
            entry={entry}
            feedback={feedback}
            // The entry id is stable across token accumulation (assistant turns)
            // and across settle (activity rows keyed by the tool call id), so a
            // row keeps its key as it grows or settles.
            key={entry.id}
            messageIndex={assistantIndexes.get(entry.id)}
            running={running}
            streaming={running && entry.id === streamingId}
          />
        ))}
        <TranscriptFoot
          pendingConfirmation={pendingConfirmation}
          resolveConfirmation={resolveConfirmation}
          running={running}
        />
      </Stack>
    );

  // The two turn-kind capabilities are published here rather than plumbed through the
  // entry loop, so each card reads only its own: a hover that moves `previewedSeed`
  // re-renders the suggestions cards and leaves every question card and thumbs pair
  // untouched. Both values are latched (see useSlot), so an unchanged surface hands
  // the same reference on every streamed token and both memos hold.
  return (
    <TranscriptScroller
      maxHeight={maxHeight}
      running={running}
      scrollerRef={scrollerRef}
      trackScroll={follow.trackScroll}
      viewportRef={follow.viewportRef}
    >
      <QuestionsSlotContext value={questions}>
        <SuggestionsSlotContext value={suggestions}>{turns}</SuggestionsSlotContext>
      </QuestionsSlotContext>
    </TranscriptScroller>
  );
};

/**
 * ChatTranscript renders a role-structured AI conversation: the presentational
 * core the studio co-pilot's `<CopilotTranscript>` and the video wizard's director
 * chat both mount, so the two surfaces share one turn grammar: a user turn as a
 * right-aligned soft bubble, an assistant reply as full-width markdown, an
 * assistant-side error as a full-width error alert (the failure reads as the reply
 * to the turn that failed), and every agent tool action as a permanent,
 * collapsible activity row at its chronological position, so nothing the run did
 * flashes and vanishes. While the run streams, a pure typing indicator (a dots
 * loader) trails the entries as the pending reply; when the run instead waits on
 * the user to approve a destructive tool, an in-chat confirmation card stands in
 * for the dots (the agent is waiting on the user, not thinking) so the approval
 * never becomes a fullscreen modal.
 *
 * It is a compound component. The conversation itself (`entries` and `running`)
 * arrives as props, because that is the data every chat surface has. Everything a
 * particular turn kind needs arrives as a SLOT the surface mounts as a child:
 * `CopilotTranscript` mounts every slot, and the video director's chat mounts none.
 *
 * A slot is a capability, and its absence is a fact about the surface: the video
 * director's bus holds camera verbs only, so its runs cannot ask a question or suggest
 * a route and it mounts neither slot. Expressing that by passing no handler is a branch
 * in every card, and the branch renders the card READ-ONLY, a silent degradation
 * nobody notices until a user reports that tapping an option does nothing. The turn
 * kind's body demands its slot and says so: loudly in development, and by dropping
 * that one turn in production, where blanking a conversation would be the worse
 * failure.
 *
 * The streamed turn is deferred (React coalesces rapid token bursts off the urgent
 * path so a sibling composer stays responsive), and new content follows to the
 * bottom on its own while the reader sits at the latest turn; scrolling up to read
 * history pauses that follow until they return to the bottom. It holds no
 * conversation state: the caller's store owns the entries, and this renders them.
 */
export const ChatTranscript = Object.assign(ChatTranscriptRoot, {
  Confirmations,
  Feedback,
  Questions,
  Suggestions,
});
