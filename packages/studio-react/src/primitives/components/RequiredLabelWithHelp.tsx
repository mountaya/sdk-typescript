import { Box, Tooltip, UnstyledButton } from "@mantine/core";
import type { CSSProperties, ReactNode } from "react";

import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";

/**
 * labelStyle lays the field label text, its required asterisk, and the info-tooltip
 * trigger in one inline row, so the glyph sits directly after the label without breaking
 * the <label> element's inline flow. Hoisted so the object is a stable reference across
 * renders.
 */
const labelStyle = {
  alignItems: "center",
  display: "inline-flex",
  gap: "var(--mantine-spacing-xxs)",
} satisfies CSSProperties;

/**
 * requiredMarkStyle paints the manual required asterisk in Mantine's error color, so it
 * reads as the same red mark the framework renders while letting us place it right after
 * the label text (before the help glyph) rather than after the whole label node. Hoisted
 * for a stable reference across renders.
 */
const requiredMarkStyle = { color: "var(--mantine-color-error)" } satisfies CSSProperties;

/**
 * helpIconStyle gives the info glyph a help cursor so it reads as an explain-on-hover
 * affordance rather than a click target. Hoisted for a stable reference across renders.
 */
const helpIconStyle = { cursor: "help" } satisfies CSSProperties;

/**
 * The help opens on focus as well as on hover, so a keyboard reaches it. Hoisted for a stable ref.
 */
const helpTooltipEvents = { focus: true, hover: true, touch: false };

/**
 * RequiredLabelWithHelpProps drive the shared required-field label: the label `label`
 * text, the `help` node shown in the hover tooltip, and the accessible `helpLabel` naming
 * the info trigger (so the tooltip's subject is reachable to assistive tech and testable).
 */
interface RequiredLabelWithHelpProps {
  readonly help: ReactNode;
  readonly helpLabel: string;
  readonly label: string;
}

/**
 * RequiredLabelWithHelp renders a required field's label node in the house order "Label * ⓘ": the
 * label text, a red required asterisk hugging it (Mantine's error color), then an info glyph that
 * reveals `help` on hover and on keyboard focus. It exists so a field whose label carries a help
 * tooltip keeps the asterisk next to the text: Mantine's own `withAsterisk` always trails the
 * whole label node, which reads "Label ⓘ *" once a glyph is inside the label. Consumers pass this
 * as their field's `label` and set `required withAsterisk={false}`, so the input stays semantically
 * required while this owns the visible mark. Purely presentational: it holds no state and reaches
 * no store or tool.
 */
export const RequiredLabelWithHelp = ({ help, helpLabel, label }: RequiredLabelWithHelpProps) => (
  <Box component="span" style={labelStyle}>
    <span>{label}</span>
    <span aria-hidden="true" style={requiredMarkStyle}>
      *
    </span>
    <Tooltip events={helpTooltipEvents} label={help} position="top">
      {/* The button is the tooltip TARGET and the named element: a bare svg the tooltip only
          describes is not reliably announced. It takes focus, as the control that discloses
          the help, and focus opens the tooltip, since the help lives there alone and a reader
          who never hovers would meet none. A press inside a label on a control of its own
          leaves the labelled field alone. */}
      <UnstyledButton aria-label={helpLabel} style={helpIconStyle}>
        <Glyph name="info" size={iconSizes.xs} />
      </UnstyledButton>
    </Tooltip>
  </Box>
);
