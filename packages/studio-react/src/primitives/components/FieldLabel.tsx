import { Input } from "@mantine/core";
import type { ReactNode } from "react";

/**
 * FieldLabelProps carry the label's text, the id of the control it names (for a
 * control that renders its own element rather than sitting inside a wrapper), and
 * whether the field is required.
 */
interface FieldLabelProps {
  children: ReactNode;
  htmlFor?: string | undefined;
  required?: boolean | undefined;
}

/**
 * FieldLabel is the canonical field label for a control that composes its own label
 * row instead of letting Mantine's Input.Wrapper render one.
 *
 * A theme that registers a shared label treatment (dimmed, xs, medium weight) does so on
 * InputWrapper, so it reaches every real labeled input and every custom control sat inside an
 * Input.Wrapper, but never a bare Input.Label. A row that seats its label BESIDE the control
 * rather than above it has no wrapper to inherit from, and a hand-written copy of the four
 * props drifts the moment one of them changes. This is the one place they are written down.
 *
 * The bottom margin is zeroed: a side-by-side row has no gap down to an input to own,
 * and the label's own margin would lift its text off the control's centre line. A
 * caller that stacks a control beneath the label supplies that gap itself, from
 * `INPUT_LABEL_MARGIN_BOTTOM`, so the rhythm still resolves in one place.
 */
export const FieldLabel = ({ children, htmlFor, required }: FieldLabelProps) => (
  <Input.Label c="dimmed" fw={500} fz="xs" htmlFor={htmlFor} mb={0} required={required}>
    {children}
  </Input.Label>
);
