import { Box, Image, Input, Radio, SimpleGrid } from "@mantine/core";
import { useId } from "react";

import { useStudioLayerThumbnail } from "../../headless/providers/studio.js";
import { PickerCard } from "../../panels/components/PickerCard.js";
import { GroupLabelledBy } from "../../primitives/components/GroupLabelledBy.js";

/**
 * CARD_THUMB_PX sizes the thumbnail filling each base-map card's media slot. It matches the
 * studio's Layers-panel thumbnails, so the base-map grid reads with the same card rhythm wherever
 * it renders.
 */
const CARD_THUMB_PX = 52;

/**
 * BaseMapOption is one terrain the grid offers: the slug the embed config stores, and the
 * localized name the card shows. It is declared here rather than named off the catalog hook
 * that happens to produce it, because the picker's contract is the pair: a caller assembling
 * the list some other way owes it nothing else.
 */
export interface BaseMapOption {
  label: string;
  value: string;
}

/**
 * EmbedBaseMapPickerProps drive the base-map card grid: the localized terrain
 * options to render as cards, the currently selected terrain slug, the field label and
 * optional description the Input.Wrapper shows, the change callback the caller patches the
 * config through, and whether the choice is shown read-only. Selection is single-choice and
 * cannot be cleared (the embed always carries a base map), so onChange only ever fires a
 * concrete slug.
 */
export interface EmbedBaseMapPickerProps {
  /** The help text under the label, as every other labelled picker carries it. */
  description?: string | undefined;
  label: string;
  /** Shows the choice without letting it change: every card is greyed and inert. */
  locked?: boolean | undefined;
  onChange: (slug: string) => void;
  options: readonly BaseMapOption[];
  value: string;
}

/**
 * EmbedBaseMapPicker renders the embed's base map as the studio Layers-panel card
 * grid: an Input.Wrapper label over a single-choice Radio.Group of terrain cards,
 * each showing the terrain's thumbnail (read through the host's `useStudioLayerThumbnail` seam)
 * as its media and the localized name below. It mirrors the Layers panel's terrain
 * section, so a publisher picks the base map with the same visual control the studio
 * uses. Selection is single-choice with no deselect (the embed always carries a base
 * map), so a card click always emits a concrete slug; the caller patches the config off
 * that slug.
 */
export const EmbedBaseMapPicker = ({
  description,
  label,
  locked,
  onChange,
  options,
  value,
}: EmbedBaseMapPickerProps) => {
  const layerThumbnail = useStudioLayerThumbnail();
  // The cards are one group, named by the label above them.
  const labelId = useId();

  return (
    <Input.Wrapper description={description} label={label} labelProps={{ id: labelId }}>
      <Box className="mtya-field-control" mod={{ described: Boolean(description) }}>
        <Radio.Group
          inputContainer={(children) => (
            <GroupLabelledBy labelledBy={labelId}>{children}</GroupLabelledBy>
          )}
          onChange={(slug) => {
            if (slug) {
              onChange(slug);
            }
          }}
          value={value}
        >
          <SimpleGrid cols={3} spacing="xs">
            {options.map((option) => {
              // A host with no picture for this terrain gets a named card with no media, rather
              // than an <Image> pointed at nothing, which draws a broken tile inside the card.
              const thumbnail = layerThumbnail("terrain", option.value);

              return (
                <PickerCard
                  imageMedia={thumbnail !== undefined}
                  key={option.value}
                  kindSlug="embed-terrain"
                  locked={locked}
                  name={option.label}
                  value={option.value}
                >
                  {thumbnail === undefined ? null : (
                    <Image alt={option.label} h={CARD_THUMB_PX} src={thumbnail} w="100%" />
                  )}
                </PickerCard>
              );
            })}
          </SimpleGrid>
        </Radio.Group>
      </Box>
    </Input.Wrapper>
  );
};
