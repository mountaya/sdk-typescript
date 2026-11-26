import { Box, Text } from "@mantine/core";
import type { ReactNode } from "react";

/** SectionHeadProps carry a section's name, the sentence under it and what stands at its end. */
interface SectionHeadProps {
  /**
   * What the section's heading ends on: the one act that concerns the section as a whole, such
   * as returning its fields to their defaults. Left out, the heading holds its words alone.
   */
  readonly action?: ReactNode;
  /** The sentence under the section's name, saying what the section holds and who reads it. */
  readonly description: ReactNode;
  readonly title: string;
}

/**
 * SectionHead is the heading a section of a full-screen surface opens on: its name, then one
 * sentence.
 *
 * **The heading is a settings page's.** The list beside it names the section, and the section
 * opens by saying the same name and what it holds, as an account page does under the row that
 * led to it. So a section reads top to bottom as its name, one sentence, and its fields,
 * whichever section it is.
 *
 * **The sentence is required.** A section is written for somebody other than its author (a
 * visitor reading a card, a developer pasting a snippet), and saying who is the difference
 * between a form and an editor.
 *
 * The name is a heading under the surface's own, so a reader moving by headings lands on the
 * open section.
 */
export const SectionHead = ({ action, description, title }: SectionHeadProps) => (
  <Box className="mtya-section-head">
    <Box className="mtya-section-head-words">
      <h3 className="mtya-section-title">{title}</h3>
      <Text c="dimmed">{description}</Text>
    </Box>
    {action === undefined || action === null ? null : (
      <Box className="mtya-section-head-action">{action}</Box>
    )}
  </Box>
);
