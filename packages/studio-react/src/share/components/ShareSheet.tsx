import { ActionIcon, Group, Stack, Text, TextInput, Tooltip } from "@mantine/core";
import type { CSSProperties, ReactNode } from "react";

import { formatDistance, formatElevation } from "@mountaya/elements/profile";
import { controlGlyphIcon, type GlyphComponent, uiGlyphIcon } from "@mountaya/elements-react";
import { buildShareText, SOCIAL_SHARE_TARGETS, type SocialShareTargetId } from "@mountaya/studio";

import { useStudioUnits } from "../../headless/hooks/useStudioUnits.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { CopyIconButton } from "../../primitives/components/CopyIconButton.js";
import { joinMetadata } from "../../rows/components/RowMetadata.js";
import { iconSizes } from "../../rules/sizing.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["share"] as const;

/**
 * ShareEmailGlyph is the envelope, adapted from the control ROLE to the component shape
 * the brand marks beside it already have.
 *
 * Named rather than inlined so it is one component identity: an adapter minted inside the
 * table literal would be one too, but a reader cannot tell that from the call, and a row
 * that remounts on every render is the bug that shape invites.
 */
export const ShareEmailGlyph: GlyphComponent = uiGlyphIcon("share-email");

/**
 * shareGlyphs pairs each share destination with the mark the social row draws for it, so the
 * row renders every target through one lookup. Every mark is monochrome `currentColor`, so a
 * button tints its glyph with its own text color rather than flooding the row with brand colors.
 *
 * **Two seams in one table, and the split is the paint mode rather than the licence.** A brand mark
 * is a solid shape and no set anywhere draws an outline logo, so the brand marks read the FILLED
 * control seam; the envelope is an ordinary studio role and reads the outlined one beside it.
 * Painting either through the other's provider does not fail, it draws a blob or a hairline, which
 * is why the two are written out here instead of the row picking a seam.
 *
 * Every entry is a ROLE, the networks included. Naming them is what lets their artwork reach a
 * published surface at all: the marks are licensed, a licence to draw one is not a licence to
 * redistribute it, and the role is the half that can travel. A set with no brand artwork answers
 * every network with the generic share mark, which stays readable because the row names every
 * button it draws.
 */
export const shareGlyphs: Record<SocialShareTargetId, GlyphComponent> = {
  email: ShareEmailGlyph,
  facebook: controlGlyphIcon("share-facebook"),
  linkedin: controlGlyphIcon("share-linkedin"),
  reddit: controlGlyphIcon("share-reddit"),
  telegram: controlGlyphIcon("share-telegram"),
  whatsapp: controlGlyphIcon("share-whatsapp"),
  x: controlGlyphIcon("share-x"),
};

/**
 * linkInputStyle lets the read-only link field flex to fill the row beside the copy
 * button. Hoisted so the object is a stable reference across renders; Mantine has no
 * flex-grow prop.
 */
const linkInputStyle = { flex: 1 } satisfies CSSProperties;

/**
 * ShareLinkFieldProps carry the absolute share URL the read-only field presents and
 * copies. The labels resolve from the studio namespace inside the field, so a caller
 * passes only the link.
 */
interface ShareLinkFieldProps {
  link: string;
  note?: ReactNode;
}

/**
 * ShareLinkField is the read-only link row with its copy affordance and a dimmed note
 * beneath it: the single copy surface every share sheet presents, lifted here so the
 * field and its copy button stay identical across them. The note defaults to the
 * itinerary rule (a link serves the publication, not the draft); a surface sharing
 * something else passes its own, because what a link hands over is the one thing that
 * changes with the resource.
 */
const ShareLinkField = ({ link, note }: ShareLinkFieldProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <Stack gap="xxs">
      <Group align="flex-end">
        <TextInput
          label={words.share.linkLabel}
          mb={0}
          mt={0}
          readOnly
          style={linkInputStyle}
          value={link}
        />
        <CopyIconButton
          ariaLabel={words.share.copyAriaLabel}
          copiedLabel={words.share.copied}
          copyLabel={words.share.copy}
          tooltipPosition="top"
          value={link}
        />
      </Group>
      <Text c="dimmed" size="xs">
        {note ?? words.share.note}
      </Text>
    </Stack>
  );
};

/**
 * ShareSocialProps carry what a social post needs: the itinerary name and its
 * distance/ascent (to compose the caption) plus the share link each destination
 * carries. The metrics arrive raw and are formatted in the viewer's units here.
 */
interface ShareSocialProps {
  ascent: number | null;
  distance: number | null;
  link: string;
  name: string;
}

/**
 * ShareSocial is the row of desktop share destinations. Each is a real anchor to the
 * network's web share-intent URL (opened in a new tab; email is a mailto), so it
 * mutates no app state and needs no tool-bus dispatch: the share link is a bearer
 * capability, and posting it is plain navigation. The caption composes the itinerary
 * name with its formatted distance · ascent; each target percent-encodes the link and
 * caption in its own builder. Each destination draws its own brand mark (email the
 * generic envelope); the buttons stay monochrome (the glyph inherits the button's
 * text color) rather than flooding each with its brand color.
 */
const ShareSocial = ({ ascent, distance, link, name }: ShareSocialProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const unitFormat = useStudioUnits();

  const meta = joinMetadata([
    formatDistance(distance, unitFormat),
    formatElevation(ascent, unitFormat),
  ]);
  const text = buildShareText(name, meta || null);

  return (
    <Stack>
      <Text variant="section-label">{words.share.social.label}</Text>
      <Group gap="xxs">
        {SOCIAL_SHARE_TARGETS.map((target) => {
          const label = words.share.social[target.id];
          const Glyph = shareGlyphs[target.id];

          return (
            <Tooltip key={target.id} label={label} position="top" withinPortal>
              <ActionIcon
                aria-label={label}
                component="a"
                href={target.buildHref(link, text)}
                rel="noopener noreferrer"
                size="lg"
                target="_blank"
              >
                <Glyph size={iconSizes.sm} />
              </ActionIcon>
            </Tooltip>
          );
        })}
      </Group>
    </Stack>
  );
};

/**
 * ShareSheet is the compound body both share modals compose: the copyable Link with its
 * note and the Social destination row. The owner modal adds its rotate/disable
 * management block below; the visitor modal adds nothing.
 * Grouping the shared pieces here keeps the two surfaces pixel-identical where they
 * overlap rather than each re-deriving the layout.
 */
export const ShareSheet = {
  Link: ShareLinkField,
  Social: ShareSocial,
};
