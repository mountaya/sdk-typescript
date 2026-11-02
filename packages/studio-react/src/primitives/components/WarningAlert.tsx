import { Alert } from "@mantine/core";
import type { ReactNode } from "react";

import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";

/**
 * WarningAlertProps carry the already-localized caution line as `children`, plus an optional
 * bold `title` (parity with {@link ErrorAlert}) for a richer two-line warning.
 *
 * The message is content rather than a key because this package ships no i18n runtime: each
 * caller supplies its own words while the orange treatment and the warning glyph stay identical
 * everywhere.
 */
export interface WarningAlertProps {
  children: ReactNode;
  title?: string | undefined;
}

/**
 * WarningAlert is the in-place caution surface: the third member of the family
 * {@link ErrorAlert} and {@link FormErrorAlert} open, and the one that reports something that
 * has NOT gone wrong yet.
 *
 * An orange alert carrying the warning glyph and the caller's message, so every "heads up" (a
 * key shown only once, an irreversible switch) reads with one treatment. The hue is orange
 * rather than yellow deliberately: it is the same warning hue a header notice uses, so an
 * in-place caution and a banner read as the same class of thing.
 */
export const WarningAlert = ({ children, title }: WarningAlertProps) => (
  <Alert color="orange" icon={<Glyph name="warning" size={iconSizes.md} />} title={title}>
    {children}
  </Alert>
);
