import {
  SectionCard,
  type SectionCardHeading,
  type SectionCardProps,
} from "../../sections/components/SectionCard.js";

/** PlaceCardHeading is the heading of a card that stands beside another in its section. */
type PlaceCardHeading = SectionCardHeading;

/** PlaceCardProps carry the card's body, and its heading where the card has one. */
interface PlaceCardProps extends SectionCardProps {
  /**
   * The card's own heading. Stated by a card that shares its section with another, which the
   * section's heading cannot tell apart. Left out by the one card of a section, whose section
   * heading already says what it holds.
   */
  readonly heading?: PlaceCardHeading | undefined;
}

/**
 * PlaceCard is the card every section of the waypoint editor lays its fields in.
 *
 * It is `SectionCard`, the card every surface laid out in sections draws: a padded, bordered
 * Card, the settings-card shape a reader already knows from an account's settings, so the
 * editor reads as one before a word of it is read. What a section IS is said by the heading
 * over its cards, as a settings page's title says it over its sections. A card says it again
 * only where a section holds more than one, and then it must: two cards under one heading are
 * two questions.
 *
 * The card's title is a heading element under the section's, so the outline a reader moves by
 * is the dialog, its open section and that section's cards.
 */
export const PlaceCard = ({ children, heading }: PlaceCardProps) => (
  <SectionCard heading={heading}>{children}</SectionCard>
);
