import { MantineThemeProvider, Stack, type StackProps } from "@mantine/core";
import type { ReactNode } from "react";

import { useStudioDensity } from "../../headless/providers/studio.js";
import { densityThemes } from "../../theme/rules/density.js";

/**
 * STUDIO_FORM_GAP is the vertical rhythm every studio form panel spaces its fields by.
 *
 * It is one token rather than a value per panel so two adjacent fields sit the same distance
 * apart regardless of which control kind they are: the controls carry no vertical margins of
 * their own, so this gap is the sole source of vertical spacing between them.
 */
export const STUDIO_FORM_GAP = "md";

/**
 * StudioFormStackProps carry the fields the stack lays out plus the `StackProps` a panel needs
 * to size itself: `flex` / `mih` for a form that fills the panel height so its footer seats at
 * the bottom. `gap` is withheld: the rhythm is the stack's decision, and a panel that could
 * pass its own would be the one panel spacing differently from every other.
 */
interface StudioFormStackProps extends Omit<StackProps, "gap"> {
  children: ReactNode;
}

/**
 * StudioFormStack is the field container a studio form panel wraps its inputs in.
 *
 * Two things come with it. The vertical rhythm is {@link STUDIO_FORM_GAP} and cannot be
 * overridden, so the create form, the import shell and the zone panel read as one surface. And
 * the inputs run at the compact `xs` tier, scoped by a nested theme provider rather than by a
 * style, so a page-level form elsewhere in the application keeps whatever size its own theme
 * gives it.
 *
 * The nested theme MERGES with the one above it (it adds size defaults for input components
 * and nothing else), so a consumer's brand colours and label treatment survive it untouched.
 */
export const StudioFormStack = ({ children, ...props }: StudioFormStackProps) => (
  <MantineThemeProvider theme={densityThemes[useStudioDensity()].form}>
    <Stack gap={STUDIO_FORM_GAP} {...props}>
      {children}
    </Stack>
  </MantineThemeProvider>
);
