import { ActionIcon, Group, Text, Textarea } from "@mantine/core";
import { type FormEvent, type KeyboardEvent, useState } from "react";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { pressedInComposition } from "../../headless/rules/inputMethod.js";
import { ControlGlyph, Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["prompt"] as const;

/**
 * ChatComposerProps carry one agent chat's verbs: `onSend`, handed the trimmed
 * draft when the user sends (the single entry the send button and the Enter key
 * share, so a surface never learns about form events), the live `running` flag
 * that morphs the send control into a Stop and keeps Enter inert while a turn
 * streams, `onStop` aborting that run, the surface's `placeholder`, and the
 * `stopLabel` naming the Stop for assistive tech (each surface keeps its own stop
 * wording). The keyboard hint, the send label and the input's accessible name are
 * the shared chat idiom, so the composer resolves them itself.
 *
 * The draft itself is deliberately NOT here. It is transient text belonging to
 * this input alone, and a surface that held it would re-render its whole
 * conversation body once per keystroke.
 */
interface ChatComposerProps {
  /** Called with the trimmed draft when the reader sends, by the button or by Enter. */
  readonly onSend: (message: string) => void;
  /** Called when the reader stops the turn that is streaming. */
  readonly onStop: () => void;
  /** The input's placeholder, which is the surface's own. */
  readonly placeholder: string;
  /** Whether a turn is streaming: the send control is a Stop and Enter is inert while it is. */
  readonly running: boolean;
  /** The Stop control's accessible name, in the surface's own words. */
  readonly stopLabel: string;
}

/**
 * ChatComposer is the agent chat input both assistant surfaces mount (the studio
 * co-pilot panel and the video wizard's director), so the two read as one product:
 * a bordered frame whose border lifts to the primary color on focus, an unstyled
 * autosize textarea stacked over a bottom action bar that pairs the dimmed
 * keyboard-shortcut caption (left, wrapping cleanly for the longer localizations)
 * with a circular send button anchored to the right. The textarea owns the top and
 * the actions own the base, so the input reads top-to-bottom like a message field
 * rather than crowding the button against a growing textarea. While a turn streams,
 * the send control morphs into a red Stop that aborts the run (the filled square is
 * the one deliberate filled glyph, drawn from the filled control set through
 * {@link ControlGlyph}) and Enter is inert so a stream cannot be cut by a second
 * submit; Enter submits and Shift+Enter inserts a newline otherwise.
 *
 * It owns the draft, and that ownership is the point rather than a convenience:
 * the transcript rendered beside it carries settled cards that format distances,
 * elevations and durations, and a draft held one level up would re-run all of that
 * once per character. The composer hands the trimmed text to `onSend` and clears
 * itself, so the surface above never sees a keystroke.
 */
export const ChatComposer = ({
  onSend,
  onStop,
  placeholder,
  running,
  stopLabel,
}: ChatComposerProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const [message, setMessage] = useState("");

  // A streaming turn owns the run: the send control is a Stop while running, but
  // the submit path is guarded too so an interrupt cannot slip past into a second
  // run. An empty draft never opens one.
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = message.trim();
    if (running || trimmed.length === 0) {
      return;
    }

    onSend(trimmed);
    setMessage("");
  };

  // Enter submits the draft; Shift+Enter inserts a newline. A streaming turn owns
  // the run (the send control is a Stop then), so Enter is inert while running.
  // Submitting through the form's requestSubmit keeps the single onSubmit path so
  // the send button and the Enter key share one entry point.
  //
  // An Enter that accepts an input method's candidate is the input method's key, never a
  // send: the draft is half composed. It is left whole, default included, since the default
  // is what commits the candidate.
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (pressedInComposition(event.nativeEvent)) {
      return;
    }

    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (!running) {
        event.currentTarget.form?.requestSubmit();
      }
    }
  };

  return (
    <form onSubmit={onSubmit}>
      <div className={"mtya-chat-composer"}>
        {/* A two-row floor so the input reads as a message field from the first
            keystroke and never collapses to a single line; autosize grows it to
            `maxRows` before it scrolls.

            The accessible name is the composer's own, not the placeholder: the
            placeholder rotates with whatever resource the surface has open (a
            per-editor example prompt), so a screen reader would hear the field
            renamed each time the reader switched resources, and a field with no
            label at all announces as an unnamed text area. This one name says what
            the input is, in every surface that mounts it. */}
        <Textarea
          aria-label={words.prompt.composerAria}
          autosize
          maxRows={6}
          minRows={2}
          onChange={(event) => setMessage(event.currentTarget.value)}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          size="sm"
          value={message}
          variant="unstyled"
        />
        <Group align="center" gap="sm" justify="space-between" wrap="nowrap">
          <Text c="dimmed" size="xs">
            {words.prompt.composerHint}
          </Text>
          {running ? (
            // While the run streams, the send control is the Stop that aborts it.
            // type="button" so Enter/submit never trip it.
            <ActionIcon
              aria-label={stopLabel}
              color="red"
              onClick={onStop}
              radius="xl"
              type="button"
              variant="filled"
            >
              <ControlGlyph name="agent-stop" size={iconSizes.sm} />
            </ActionIcon>
          ) : (
            <ActionIcon
              aria-label={words.prompt.send}
              disabled={message.trim().length === 0}
              radius="xl"
              type="submit"
              variant="filled"
            >
              <Glyph name="action-send" size={iconSizes.sm} />
            </ActionIcon>
          )}
        </Group>
      </div>
    </form>
  );
};
