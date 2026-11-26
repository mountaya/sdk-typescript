import { Alert } from "@mantine/core";
import type { ReactNode } from "react";

import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";

/**
 * ErrorAlertProps drive the in-place failure alert: the already-localized message as
 * `children`, and an optional `title`.
 *
 * The message is content rather than a key because this package ships no i18n runtime: each
 * caller supplies its own words while the alert's red treatment and glyph stay identical
 * everywhere.
 */
export interface ErrorAlertProps {
  children: ReactNode;
  title?: string | undefined;
}

/**
 * ErrorAlert is the in-place failure surface a form or a dialog shows when an action did not
 * take: a red alert carrying an information glyph and the caller's message.
 *
 * One component rather than the treatment re-derived per surface, so a failure reads the same
 * way wherever it happens. It is not a notification: a notification is something that happened
 * elsewhere, and this is the answer to what the reader just did, shown where they did it.
 *
 * Its glyph is drawn at the size every alert's is, so the text of two alerts standing one under
 * the other starts at one left edge.
 */
export const ErrorAlert = ({ children, title }: ErrorAlertProps) => (
  <Alert color="red" icon={<Glyph name="info" size={iconSizes.md} />} title={title}>
    {children}
  </Alert>
);
