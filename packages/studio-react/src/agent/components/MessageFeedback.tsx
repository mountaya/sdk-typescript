import { ActionIcon, Group, Tooltip } from "@mantine/core";
import { memo } from "react";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["prompt"] as const;

/**
 * MessageRating is the thumb a user pressed on one assistant message.
 */
export type MessageRating = "up" | "down";

interface MessageFeedbackProps {
  /**
   * Renders both thumbs inert while the chat's run drives the workspace. Rating is a
   * verdict on a finished turn, and the run owns the surface until it settles.
   */
  disabled?: boolean | undefined;
  /**
   * The reply's index among the run's assistant messages, which is what a rating names.
   *
   * It rides here as a primitive rather than being closed over by the caller's
   * handler, which is what lets the memo below hold: an index baked into a fresh
   * arrow per render is a new prop identity on every streamed token, and this pair
   * is mounted once per settled reply in the conversation.
   */
  messageIndex: number;
  /** Records a rating. Called only for a value that differs from the current one. */
  onRate: (messageIndex: number, rating: MessageRating) => void;
  /** The rating already recorded for this message, if any. */
  rating?: MessageRating | undefined;
}

/**
 * MessageFeedbackBase is the thumbs up / thumbs down pair under a settled assistant
 * reply.
 *
 * It follows the shape every established assistant surface uses, and the restraint
 * is the point: icon-only, subtle, dimmed until pressed, and sitting under the
 * message rather than beside it. A rating is a quiet aside, not a call to action,
 * so anything louder would compete with the reply it is asking about.
 *
 * Pressing the rating that is already set does nothing. The recorded row is
 * append-only, so a no-op press would otherwise write a duplicate that reads as a
 * second, separate opinion.
 *
 * Memoized as {@link MessageFeedback}, and it is the turn body that most needs it: it
 * is mounted under EVERY settled reply, and each mount carries two floating-ui-backed
 * tooltips. Unmemoized, one committed token would re-render both of them for every
 * earlier answer in the conversation.
 */
const MessageFeedbackBase = ({ disabled, messageIndex, onRate, rating }: MessageFeedbackProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <Group gap="xxs" mt="xxs">
      <Tooltip label={words.prompt.feedbackUp}>
        <ActionIcon
          aria-label={words.prompt.feedbackUp}
          aria-pressed={rating === "up"}
          c={rating === "up" ? undefined : "dimmed"}
          color={rating === "up" ? "blue" : "gray"}
          disabled={disabled}
          onClick={() => {
            if (rating !== "up") {
              onRate(messageIndex, "up");
            }
          }}
          size="sm"
          variant="subtle"
        >
          <Glyph name="feedback-positive" size={iconSizes.md} />
        </ActionIcon>
      </Tooltip>
      <Tooltip label={words.prompt.feedbackDown}>
        <ActionIcon
          aria-label={words.prompt.feedbackDown}
          aria-pressed={rating === "down"}
          c={rating === "down" ? undefined : "dimmed"}
          color={rating === "down" ? "blue" : "gray"}
          disabled={disabled}
          onClick={() => {
            if (rating !== "down") {
              onRate(messageIndex, "down");
            }
          }}
          size="sm"
          variant="subtle"
        >
          <Glyph name="feedback-negative" size={iconSizes.md} />
        </ActionIcon>
      </Tooltip>
    </Group>
  );
};

export const MessageFeedback = memo(MessageFeedbackBase);
