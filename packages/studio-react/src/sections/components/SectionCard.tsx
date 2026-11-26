import { Card, Stack, Text } from "@mantine/core";
import type { ReactNode } from "react";

/** SectionCardHeading is the heading of a card that stands beside another in its section. */
export interface SectionCardHeading {
  /** The card's one-line "what this is", dimmed under the title. */
  readonly description: ReactNode;
  readonly title: ReactNode;
}

/** SectionCardProps carry the card's body, and its heading where the card has one. */
export interface SectionCardProps {
  readonly children: ReactNode;
  /**
   * The card's own heading. Stated by a card that shares its section with another, which the
   * section's heading cannot tell apart. Left out by the one card of a section, whose section
   * heading already says what it holds.
   */
  readonly heading?: SectionCardHeading | undefined;
}

/**
 * SectionCard is the card a section of a full-screen surface lays its content in.
 *
 * A padded, bordered Card: the settings-card shape a reader already knows from an account's
 * settings, so the surface reads as one before a word of it is read. What a section IS is said
 * by the heading over its cards, as a settings page's title says it over its sections. A card
 * says it again only where a section holds more than one, and then it must: two cards under one
 * heading are two questions.
 *
 * The three Card props are stated rather than inherited: a host's theme gives a Card whatever
 * theirs says, and a published card that read as a borderless box in somebody else's app would
 * be this shape only by coincidence.
 *
 * The card's title is a heading element under the section's, so the outline a reader moves by
 * is the surface, its open section and that section's cards.
 */
export const SectionCard = ({ children, heading }: SectionCardProps) => (
  <Card padding="lg" radius="md" withBorder>
    {heading === undefined ? null : (
      <Stack gap="xxs" mb="md">
        <h4 className="mtya-section-card-title">{heading.title}</h4>
        <Text c="dimmed">{heading.description}</Text>
      </Stack>
    )}
    {children}
  </Card>
);
