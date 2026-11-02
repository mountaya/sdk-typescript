import { Alert } from "@mantine/core";

import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";

/**
 * FormErrorAlertProps carry the single resolved message the alert shows.
 *
 * A null or empty message renders nothing, so a form mounts the alert unconditionally above its
 * footer and passes a mapper's result straight through: the alert takes space only on a
 * failure, and the form never branches on whether to render it.
 */
export interface FormErrorAlertProps {
  message: string | null;
}

/**
 * FormErrorAlert is the inline error a form shows directly above its actions.
 *
 * The sibling of {@link ErrorAlert} and deliberately not the same component: that one takes a
 * title and arbitrary content for a failure a surface explains, where this one takes ONE
 * resolved line and sits in a fixed place. A form that could pass a title would be a form
 * deciding how loudly its own failure reads, which is the drift the pair exists to prevent.
 *
 * Presentational: it holds no state and resolves no copy. The form owns the message and clears
 * it on the next attempt.
 */
export const FormErrorAlert = ({ message }: FormErrorAlertProps) =>
  message ? (
    <Alert color="red" icon={<Glyph name="warning" size={iconSizes.md} />}>
      {message}
    </Alert>
  ) : null;
