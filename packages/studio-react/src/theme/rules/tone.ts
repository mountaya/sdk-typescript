import type { MantineColor } from "@mantine/core";

/**
 * StudioTone is the accent a published surface paints an affordance in, named for what it MEANS.
 *
 * One tone per distinction the studio actually draws: the ordinary action, the one with a live
 * side effect the reader cannot silently walk back, and the one that removes something. It
 * mirrors the bus's own `ConfirmationTone` (`primary`/`caution`/`danger` against
 * `affirmative`/`cautionary`/`destructive`) without being it: a tone is about PAINT and reaches
 * surfaces that confirm nothing, while a confirmation tone is about consequence and rides a
 * tool's policy.
 *
 * A name rather than a colour, and that is the whole reason it exists. A prop typed as Mantine's
 * `MantineColor` would put this package's design system in its published contract: a consumer's
 * call site would import from `@mantine/core` to pass a string, and the choice of Mantine could
 * never be revisited without a major. It would also let a caller invent another treatment by
 * passing a palette entry nobody sanctioned.
 */
export type StudioTone = "caution" | "danger" | "primary";

/**
 * toneColors is where a tone becomes a palette entry, and the one place that mapping exists.
 *
 * Internal on purpose: a consumer states a tone and this package decides what it looks like,
 * which is the direction that lets the palette change without a consumer's call site changing.
 */
const toneColors: Record<StudioTone, MantineColor> = {
  caution: "orange",
  danger: "red",
  primary: "blue",
};

/** toneColor resolves a tone to the colour the design system paints it in. */
export const toneColor = (tone: StudioTone): MantineColor => toneColors[tone];
