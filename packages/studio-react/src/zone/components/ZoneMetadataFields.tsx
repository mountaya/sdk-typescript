import { Textarea, TextInput } from "@mantine/core";

import type { ZoneEditLevel } from "@mountaya/studio";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { ZoneLevelSelect } from "./ZoneLevelSelect.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["zoneForm"] as const;

/**
 * ZoneMetadataFieldsProps are what a zone is called, what it says and how severe it is, plus
 * the callbacks reporting each change. Controlled: the panel owns the values and persists
 * them on its single Save.
 */
interface ZoneMetadataFieldsProps {
  description: string;
  descriptionError?: string | undefined;
  disabled?: boolean | undefined;
  level: ZoneEditLevel;
  name: string;
  nameError?: string | undefined;
  onDescriptionChange: (description: string) => void;
  onLevelChange: (level: ZoneEditLevel) => void;
  onNameChange: (name: string) => void;
}

/**
 * ZoneMetadataFields is the part of a zone that is the same whether it was drawn or
 * computed: what it is called, what it says, and how severe it is. Sharing one group across
 * both authoring methods is what keeps the panel a single form rather than two that happen
 * to sit in the same place.
 *
 * The name is required and the description is not: a zone is found and listed by its name,
 * and the description is whatever the author wants to add beside it.
 *
 * When it applies is {@link ZoneAvailabilityFields}, which the caller renders beside
 * this: that question belongs to a drawn zone and not to a computed one, so it is not
 * this group's to hold.
 *
 * The group carries no heading of its OWN: only the caller knows what precedes it, so
 * a heading here would sit under the caller's in half the cases it renders.
 *
 * The name input drops the global TextInput vertical rhythm (`mt`/`mb` of 0), as the
 * itinerary name does, because the form stack's gap is the only spacing between fields.
 */
export const ZoneMetadataFields = ({
  description,
  descriptionError,
  disabled,
  level,
  name,
  nameError,
  onDescriptionChange,
  onLevelChange,
  onNameChange,
}: ZoneMetadataFieldsProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <>
      <TextInput
        disabled={disabled}
        error={nameError}
        label={words.zoneForm.nameLabel}
        mb={0}
        mt={0}
        onChange={(event) => onNameChange(event.currentTarget.value)}
        placeholder={words.zoneForm.namePlaceholder}
        required
        value={name}
      />

      <Textarea
        autosize
        disabled={disabled}
        error={descriptionError}
        label={words.zoneForm.descriptionLabel}
        maxRows={4}
        minRows={2}
        onChange={(event) => onDescriptionChange(event.currentTarget.value)}
        placeholder={words.zoneForm.descriptionPlaceholder}
        value={description}
      />

      <ZoneLevelSelect disabled={disabled} onChange={onLevelChange} value={level} />
    </>
  );
};
