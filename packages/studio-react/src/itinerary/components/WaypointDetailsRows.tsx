import {
  ActionIcon,
  Box,
  Button,
  Group,
  NumberInput,
  Paper,
  Select,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import { type ReactNode, useState } from "react";

import { type UiGlyph, WAYPOINT_PROPERTY_FORMATS } from "@mountaya/elements/icons";
import { SECONDS_PER_MINUTE } from "@mountaya/elements/units";
import type { LinkDraft, PhotoDraft, PropertyDraft } from "@mountaya/studio";
import {
  isWaypointPropertyKey,
  isWaypointWebUrl,
  mintRowId,
  nextPropertyKey,
  type WaypointPropertyFormat,
  waypointDetailLimits,
  waypointPropertyFormatSchema,
  waypointPropertyValueMatchesFormat,
} from "@mountaya/studio";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { DateTimeInput } from "../../primitives/components/DateTimeInput.js";
import { EmptyState } from "../../primitives/components/EmptyState.js";
import { menuActionIcons } from "../../rules/menuActions.js";
import { iconSizes } from "../../rules/sizing.js";
import { PlaceCard } from "./PlaceCard.js";

/**
 * The same scale `WaypointDetailFields` lays the sections out on, restated for the lists.
 *
 * A row IS a field, so a list of rows sits on the same rhythm a stack of fields does: a gap of
 * its own would make the lists read denser than the contact section for no reason a reader
 * could name, since they hold the same kind of thing. `WaypointDetailFields` reads it too, for
 * every gap inside a card.
 */
export const FIELD_GAP = "md";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["waypointDetails"] as const;

/** One verb, one picture: a row's delete draws what every delete in the app draws. */
const RemoveIcon = menuActionIcons.delete;

/**
 * The ceilings the contract declares, READ from it rather than restated.
 *
 * They are what stops an author adding a row that cannot be saved: a ceiling only checked at
 * dispatch is one the user meets as a refused save after typing. `waypointDetailLimits` is
 * published by `@mountaya/studio` and the API's own validators hold the same numbers, so the
 * form and the server cannot drift apart the way two hand-written copies would.
 */
const WAYPOINT_MEDIA_MAX = waypointDetailLimits.media;
const WAYPOINT_PROPERTY_MAX = waypointDetailLimits.properties;

/**
 * onlyWhenFilled reports a value's error, or nothing while the field is still empty.
 *
 * A blank row is dropped on save rather than refused, so an author who pressed Add and has not
 * typed yet must not be looking at an error. Every rule here is the PUBLISHED predicate the API's
 * own validator uses, so a value this form accepts is one the save will accept.
 */
const onlyWhenFilled = (value: string, ok: (value: string) => boolean, message: string) =>
  value.trim() === "" || ok(value.trim()) ? undefined : message;

/**
 * instantOf reads a stored `date` value as the Date the picker takes, or null.
 *
 * Anything unparseable opens the field empty rather than throwing: a value written by a client
 * that reached the column another way is exactly what this has to survive.
 */
const instantOf = (value: string): Date | null => {
  if (value.trim() === "") {
    return null;
  }

  const parsed = new Date(value);

  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

/**
 * A decimal as an input spells it while it is typed: an optional minus sign, then digits around
 * at most one separator. An exponent spelling ("1e-7") is a number and is not this.
 */
const typedDecimal = /^-?\d*\.?\d*$/;

/**
 * readsAsNumber says whether a text is a finite number written in base ten, as the API reads a
 * number field: the format's own rule. An empty text is none, though `Number` reads it as zero,
 * and so is a hexadecimal or a binary spelling, which `Number` reads as a number the API does
 * not: such a text is shown and kept as it was written, under the format's message.
 */
const readsAsNumber = (text: string): boolean =>
  text.trim() !== "" && waypointPropertyValueMatchesFormat(text, "number");

/**
 * numericValueText is what a numeric field stores for what its input reports: the text of the
 * number, in the unit the wire carries.
 *
 * The input reports a number for most of what is typed and the TEXT for the rest: a separator
 * with nothing after it yet ("1."), a zero after the separator ("1.0"), a leading zero, and
 * text that is no number at all ("-", an emptied field). Which of the two arrives says nothing
 * about the unit, so both go through the same scale.
 *
 * Where the field's unit is the wire's (`scale` 1) the value is stored as it was typed:
 * rounding it would store another number. A field typed in a larger unit is stored in whole
 * wire units, so a minute and a half is ninety seconds, and so is "1." sixty. Text that is no
 * number is held as typed, so the reader goes on typing it, and never as the "NaN" a
 * conversion of it would spell.
 */
const numericValueText = (reported: number | string, scale: number): string => {
  if (typeof reported === "string" && !readsAsNumber(reported)) {
    return reported;
  }

  return scale === 1 ? String(reported) : String(Math.round(Number(reported) * scale));
};

/**
 * numericFieldValue is what a numeric field shows for the text it stored, where the reader is
 * not typing it.
 *
 * Text that is no finite number is shown as it stands. A value stored in the field's own unit
 * is shown as it was typed, so a separator the reader has not typed past yet stays in the
 * field. Every other value is the number in the unit the field is typed in.
 *
 * A field typed in a larger unit stores whole wire units, and its value is spelled with the
 * fewest decimals that read back to the same whole count: a hundredth of a minute is under a
 * second, so sixty-one seconds read "1.02" and "1.02" stores sixty-one seconds. The quotient
 * itself would spell the division's own digits ("1.0166666666666666").
 */
const numericFieldValue = (stored: string, scale: number): number | string => {
  if (!readsAsNumber(stored) || (scale === 1 && typedDecimal.test(stored))) {
    return stored;
  }

  if (scale === 1) {
    return Number(stored);
  }

  // Rounded by arithmetic: the value is a number the input spells, and no formatter's text.
  const decimals = 10 ** Math.ceil(Math.log10(scale));

  return Math.round((Number(stored) / scale) * decimals) / decimals;
};

/**
 * heldNumericText is the text a numeric field goes on showing while the reader types it, or
 * null where the field shows what {@link numericFieldValue} makes of the stored value.
 *
 * The text is held while it is what stored the value the field holds. A field typed in a larger
 * unit stores one count for "1" and for "1.", and a rounded one for a decimal that is no whole
 * count ("1.01" minutes is sixty-one seconds), so the stored value alone cannot spell what the
 * reader has typed so far. A text another format stored, and one an input cannot show as typed
 * (an exponent spelling), are not held.
 */
const heldNumericText = (typed: string | null, stored: string, scale: number): string | null =>
  typed !== null && typedDecimal.test(typed) && numericValueText(typed, scale) === stored
    ? typed
    : null;

/**
 * carriesMinusSign says whether the text a numeric field stored leads with a minus sign: a
 * negative number, or the sign alone on the way out of one.
 *
 * A field that takes no minus sign from the reader still shows one another writer stored: a caller
 * of the API or a collaborator can leave a negative distance or duration, which the format refuses.
 * A field that dropped the sign would show a value the place does not hold, so the field shows it
 * with its sign and the format's message under it, and the reader corrects it.
 */
const carriesMinusSign = (stored: string): boolean => stored.trimStart().startsWith("-");

/** PropertyValueInputProps drive the one field whose KIND is chosen by the row beside it. */
interface PropertyValueInputProps {
  readonly "aria-label": string;
  readonly disabled: boolean;
  readonly format: WaypointPropertyFormat;
  /** The word shown over the control, which every format's control wears alike. */
  readonly label: string;
  readonly onChange: (value: string) => void;
  readonly value: string;
}

/**
 * PropertyValueInput is the custom field's value, rendered as the KIND of input its format says
 * it is.
 *
 * One text box for every format, with a message underneath when the text does not match,
 * puts the whole burden on the author: a field declared `date` takes a typed
 * string and says afterwards it was wrong, while every other date in this editor opens a
 * calendar. A format that changes the validation and not the control is a format the form only
 * pretends to know about.
 *
 * **The units are the contract's, and they are shown rather than assumed.** `distance` is
 * METERS and `duration` is SECONDS on the wire, because that is what every other measure on
 * this API carries and what lets a reader format them into their own units. Meters are typed
 * directly, with the unit in the field, so what is stored is what was typed. A duration is the
 * one conversion: nobody plans a stop in seconds, so the field is MINUTES, the same spelling
 * and the same suffix the timing tab uses a few tabs away.
 *
 * A numeric field that holds text the format cannot read (a lone minus sign on the way to a
 * negative number) says so under the field, as a web address does. A distance and a duration
 * take no minus sign from the reader: a place is no negative distance away and a stop lasts no
 * negative time, and the format refuses either one negative. One another writer stored negative is
 * shown with its sign and the format's message, and its field holds the sign for as long as the
 * value carries one, so the reader reads what the place holds and corrects it
 * ({@link carriesMinusSign}).
 *
 * A numeric field shows the text the reader types until they leave it, and the stored value's
 * own spelling from then on ({@link heldNumericText}, {@link numericFieldValue}).
 */
const PropertyValueInput = ({
  disabled,
  format,
  label: shownLabel,
  onChange,
  value,
  ...rest
}: PropertyValueInputProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const copy = words.waypointDetails;
  const label = rest["aria-label"];

  // What the reader has typed since they entered the field, as the input reported it. It ends
  // with the visit: a field left shows the value it stored.
  const [typed, setTyped] = useState<string | null>(null);

  // The three numeric formats share everything but their suffix, their unit and their sign, so
  // they share the control too. `NumberInput` hands back a string while a value is mid-typing
  // ("-", "1."), and `numericValueText` says what is stored for each of the two. A format that
  // refuses the minus key refuses it over a value that carries no sign, and over no other.
  const numeric = (placeholder: string, suffix?: string, scale = 1, allowNegative = true) => (
    <NumberInput
      allowNegative={allowNegative || carriesMinusSign(value)}
      aria-label={label}
      disabled={disabled}
      error={onlyWhenFilled(
        value,
        (text) => waypointPropertyValueMatchesFormat(text, format),
        copy.valueFormatInvalid,
      )}
      label={shownLabel}
      mb={0}
      mt={0}
      onBlur={() => setTyped(null)}
      onChange={(next) => {
        setTyped(String(next));
        onChange(numericValueText(next, scale));
      }}
      placeholder={placeholder}
      {...(suffix === undefined ? {} : { suffix })}
      value={heldNumericText(typed, value, scale) ?? numericFieldValue(value, scale)}
    />
  );

  switch (format) {
    case "date":
      // The same field a cut-off is picked in: a `date` carries a TIME as well as a day, like
      // every other instant on this API, and it is stored as the RFC 3339 spelling the contract
      // takes. UTC, because the instant is the instant and only its SPELLING is local.
      //
      return (
        <DateTimeInput
          aria-label={label}
          disabled={disabled}
          label={shownLabel}
          onChange={(next) => onChange(next === null ? "" : next.toISOString())}
          placeholder={copy.propertyDatePlaceholder}
          value={instantOf(value)}
        />
      );
    case "distance":
      return numeric(copy.propertyDistancePlaceholder, copy.metersSuffix, 1, false);
    case "duration":
      return numeric(copy.minutesPlaceholder, copy.minutesSuffix, SECONDS_PER_MINUTE, false);
    case "number":
      return numeric(copy.propertyNumberPlaceholder);
    case "url":
      return (
        <TextInput
          aria-label={label}
          disabled={disabled}
          error={onlyWhenFilled(value, isWaypointWebUrl, copy.urlInvalid)}
          inputMode="url"
          label={shownLabel}
          maxLength={waypointDetailLimits.propertyValue}
          mb={0}
          mt={0}
          onChange={(event) => onChange(event.currentTarget.value)}
          placeholder={copy.urlPlaceholder}
          type="url"
          value={value}
        />
      );
    default:
      return (
        <TextInput
          aria-label={label}
          disabled={disabled}
          label={shownLabel}
          maxLength={waypointDetailLimits.propertyValue}
          mb={0}
          mt={0}
          onChange={(event) => onChange(event.currentTarget.value)}
          placeholder={copy.propertyValuePlaceholder}
          value={value}
        />
      );
  }
};

/** The list-editor chrome all three share: a card, its rows, and the add under them. */
interface RowListProps {
  add: () => void;
  /** The add button's own words, which name what it adds. */
  addLabel: string;
  children: ReactNode;
  count: number;
  disabled: boolean;
  empty: string;
  glyph: UiGlyph;
  /** The card's heading, stated by a list that shares its section with another. */
  heading?: { readonly description: string; readonly title: string } | undefined;
  /** How many rows the contract takes, which the add stops at and states. */
  limit: number;
}

/**
 * RowList is the shape the three repeatable editors below share.
 *
 * They differ only in what one row holds, so the card, the add control, the ceiling and the empty
 * case are written once. A row's own delete lives in the row, because it is the one control that
 * needs to know which row it is.
 *
 * **It is the shape a list of values takes on a settings page**: one row per entry, each with
 * its own delete, then the add under the rows, where the next row lands. The add names what it
 * adds, since a section may hold two lists and two buttons reading "Add" say nothing apart. An
 * EMPTY list moves it into the middle instead, under a backgroundless glyph and the sentence
 * saying what is missing: the one affordance on an empty card.
 *
 * **The ceiling is said, and not only enforced.** At the contract's limit the add is disabled
 * and the sentence beside it gives the figure and the way out, so the button is never a dead
 * end with no reason.
 */
const RowList = ({
  add,
  addLabel,
  children,
  count,
  disabled,
  empty,
  glyph,
  heading,
  limit,
}: RowListProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const full = count >= limit;

  const addButton = (
    <Button
      disabled={disabled || full}
      leftSection={<Glyph name="action-add" size={iconSizes.sm} />}
      onClick={add}
      variant="default"
    >
      {addLabel}
    </Button>
  );

  return (
    <PlaceCard heading={heading}>
      {count === 0 ? (
        <EmptyState
          action={addButton}
          icon={<Glyph name={glyph} size={iconSizes.lg} />}
          size="compact"
          title={empty}
        />
      ) : (
        <Stack gap={FIELD_GAP}>
          {children}
          <Group gap="sm">
            {addButton}
            {full ? (
              <Text c="dimmed" size="xs">
                {words.waypointDetails.limitReached(limit)}
              </Text>
            ) : null}
          </Group>
        </Stack>
      )}
    </PlaceCard>
  );
};

/**
 * RemoveRowButton is a row's own delete, kept identical across the three lists.
 *
 * Unlabelled visually and named for a reader, because three of them stacked would otherwise
 * announce as three identical "remove" targets with nothing to tell them apart.
 */
const RemoveRowButton = ({
  disabled,
  label,
  onClick,
}: {
  disabled: boolean;
  label: string;
  onClick: () => void;
}) => (
  <ActionIcon
    aria-label={label}
    className="mtya-pe-entry-remove"
    color="red"
    disabled={disabled}
    onClick={onClick}
    variant="subtle"
  >
    <RemoveIcon size={iconSizes.sm} />
  </ActionIcon>
);

interface PhotoRowsProps {
  disabled: boolean;
  onChange: (photos: PhotoDraft[]) => void;
  photos: PhotoDraft[];
}

/**
 * PhotoRows edits the place's photos: an address and an optional caption each.
 *
 * The URL is required and the caption is not, which is why a row with only a caption is dropped
 * on save rather than refused: a caption with nothing to caption is not a photo.
 */
export const PhotoRows = ({ disabled, onChange, photos }: PhotoRowsProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  const update = (rowId: string, patch: Partial<PhotoDraft>) => {
    onChange(photos.map((photo) => (photo.rowId === rowId ? { ...photo, ...patch } : photo)));
  };

  return (
    <RowList
      add={() => onChange([...photos, { caption: "", rowId: mintRowId(), url: "" }])}
      addLabel={words.waypointDetails.addPhoto}
      count={photos.length}
      disabled={disabled}
      empty={words.waypointDetails.photosEmpty}
      glyph="media"
      heading={{
        description: words.waypointDetails.photosHelp,
        title: words.waypointDetails.photosLabel,
      }}
      limit={WAYPOINT_MEDIA_MAX}
    >
      {photos.map((photo, index) => (
        <Box className="mtya-pe-entry" key={photo.rowId}>
          <TextInput
            aria-label={words.waypointDetails.photoUrl(index + 1)}
            className="mtya-pe-entry-field"
            disabled={disabled}
            error={onlyWhenFilled(photo.url, isWaypointWebUrl, words.waypointDetails.urlInvalid)}
            inputMode="url"
            maxLength={waypointDetailLimits.url}
            mb={0}
            mt={0}
            onChange={(event) => update(photo.rowId, { url: event.currentTarget.value })}
            placeholder={words.waypointDetails.urlPlaceholder}
            type="url"
            value={photo.url}
          />
          <TextInput
            aria-label={words.waypointDetails.photoCaption(index + 1)}
            className="mtya-pe-entry-field"
            disabled={disabled}
            maxLength={waypointDetailLimits.photoCaption}
            mb={0}
            mt={0}
            onChange={(event) => update(photo.rowId, { caption: event.currentTarget.value })}
            placeholder={words.waypointDetails.photoCaptionPlaceholder}
            value={photo.caption}
          />
          <RemoveRowButton
            disabled={disabled}
            label={words.waypointDetails.removePhoto(index + 1)}
            onClick={() => onChange(photos.filter((entry) => entry.rowId !== photo.rowId))}
          />
        </Box>
      ))}
    </RowList>
  );
};

interface LinkRowsProps {
  disabled: boolean;
  links: LinkDraft[];
  onChange: (links: LinkDraft[]) => void;
}

/** LinkRows edits the place's links: a label and an address, both required. */
export const LinkRows = ({ disabled, links, onChange }: LinkRowsProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  const update = (rowId: string, patch: Partial<LinkDraft>) => {
    onChange(links.map((link) => (link.rowId === rowId ? { ...link, ...patch } : link)));
  };

  return (
    <RowList
      add={() => onChange([...links, { label: "", rowId: mintRowId(), url: "" }])}
      addLabel={words.waypointDetails.addLink}
      count={links.length}
      disabled={disabled}
      empty={words.waypointDetails.linksEmpty}
      glyph="external-link"
      heading={{
        description: words.waypointDetails.linksHelp,
        title: words.waypointDetails.linksLabel,
      }}
      limit={WAYPOINT_MEDIA_MAX}
    >
      {links.map((link, index) => (
        <Box className="mtya-pe-entry" key={link.rowId}>
          {/* The ADDRESS first, then the word about it: the same order the photo row above
              uses. Opposite ways round, an author filling both lists would type into the
              left-hand box twice and mean two different things. */}
          <TextInput
            aria-label={words.waypointDetails.linkUrl(index + 1)}
            className="mtya-pe-entry-field"
            disabled={disabled}
            error={onlyWhenFilled(link.url, isWaypointWebUrl, words.waypointDetails.urlInvalid)}
            inputMode="url"
            maxLength={waypointDetailLimits.url}
            mb={0}
            mt={0}
            onChange={(event) => update(link.rowId, { url: event.currentTarget.value })}
            placeholder={words.waypointDetails.urlPlaceholder}
            type="url"
            value={link.url}
          />
          <TextInput
            aria-label={words.waypointDetails.linkLabel(index + 1)}
            className="mtya-pe-entry-field"
            disabled={disabled}
            maxLength={waypointDetailLimits.linkLabel}
            mb={0}
            mt={0}
            onChange={(event) => update(link.rowId, { label: event.currentTarget.value })}
            placeholder={words.waypointDetails.linkLabelPlaceholder}
            value={link.label}
          />
          <RemoveRowButton
            disabled={disabled}
            label={words.waypointDetails.removeLink(index + 1)}
            onClick={() => onChange(links.filter((entry) => entry.rowId !== link.rowId))}
          />
        </Box>
      ))}
    </RowList>
  );
};

interface PropertyRowsProps {
  disabled: boolean;
  onChange: (properties: PropertyDraft[]) => void;
  properties: PropertyDraft[];
}

/**
 * PropertyRows edits the author's own fields: a label, a key, a value and a format each.
 *
 * The label is what a reader sees and the key is the slug a consumer looks the field up by, which
 * is why both are asked for rather than one derived from the other: a label translated into
 * another language would silently rename the field every client keys on. The label comes first,
 * because it is the half an author thinks in.
 *
 * A label, a key, a value and a format do not fit one line at a dialog's width, so a field is a
 * small CARD of two lines rather than a row squeezed to a quarter of it: what the field is
 * called above, what it holds below. Photos and links carry two controls each and stay single rows, which is what keeps the
 * difference legible: a card here means "this one has more to it", not a second layout for the
 * same thing.
 *
 * **Each control wears its word.** A placeholder says what goes in a control only until
 * something does, and a filled field whose boxes carry no word leaves an author who comes back
 * to it guessing which box is the key. The placeholders show a value's shape instead.
 */
export const PropertyRows = ({ disabled, onChange, properties }: PropertyRowsProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const copy = words.waypointDetails;

  const update = (rowId: string, patch: Partial<PropertyDraft>) => {
    onChange(
      properties.map((property) =>
        property.rowId === rowId ? { ...property, ...patch } : property,
      ),
    );
  };

  return (
    <RowList
      add={() =>
        onChange([
          ...properties,
          {
            format: "text",
            key: nextPropertyKey(properties),
            label: "",
            rowId: mintRowId(),
            value: "",
          },
        ])
      }
      addLabel={copy.addProperty}
      count={properties.length}
      disabled={disabled}
      empty={copy.propertiesEmpty}
      glyph="properties"
      limit={WAYPOINT_PROPERTY_MAX}
    >
      {properties.map((property, index) => (
        <Paper key={property.rowId} p="sm" radius="sm" withBorder>
          <Box className="mtya-pe-entry" data-even>
            <TextInput
              aria-label={copy.propertyLabel(index + 1)}
              className="mtya-pe-entry-field"
              disabled={disabled}
              label={copy.fieldLabel}
              maxLength={waypointDetailLimits.propertyLabel}
              mb={0}
              mt={0}
              onChange={(event) => update(property.rowId, { label: event.currentTarget.value })}
              placeholder={copy.propertyLabelPlaceholder}
              value={property.label}
            />
            <TextInput
              aria-label={copy.propertyKey(index + 1)}
              className="mtya-pe-entry-field"
              disabled={disabled}
              error={onlyWhenFilled(property.key, isWaypointPropertyKey, copy.keyInvalid)}
              label={copy.fieldKey}
              maxLength={waypointDetailLimits.propertyKey}
              mb={0}
              mt={0}
              onChange={(event) => update(property.rowId, { key: event.currentTarget.value })}
              placeholder={copy.propertyKeyPlaceholder}
              value={property.key}
            />
            <RemoveRowButton
              disabled={disabled}
              label={copy.removeProperty(index + 1)}
              onClick={() => onChange(properties.filter((entry) => entry.rowId !== property.rowId))}
            />
            <Box className="mtya-pe-entry-field">
              <PropertyValueInput
                aria-label={copy.propertyValue(index + 1)}
                disabled={disabled}
                format={property.format}
                label={copy.fieldValue}
                onChange={(value) => update(property.rowId, { value })}
                value={property.value}
              />
            </Box>
            <Select
              aria-label={copy.propertyFormat(index + 1)}
              className="mtya-pe-entry-field"
              data={WAYPOINT_PROPERTY_FORMATS.map((format) => ({
                label: copy.formats[format],
                value: format,
              }))}
              disabled={disabled}
              label={copy.fieldFormat}
              mb={0}
              mt={0}
              // Changing the format changes what the value MEANS, so a value the new format
              // cannot hold is cleared rather than carried into a control that cannot show
              // it: a date picker handed "Mandatory" opens empty and would silently save the
              // old text the moment anything else on the row moved.
              onChange={(next) => {
                // The chooser lists the contract's formats and nothing else, so the value
                // parses. A cleared chooser reads as plain text.
                const parsed = waypointPropertyFormatSchema.safeParse(next);
                const format: WaypointPropertyFormat = parsed.success ? parsed.data : "text";

                update(property.rowId, {
                  format,
                  ...(waypointPropertyValueMatchesFormat(property.value, format)
                    ? {}
                    : { value: "" }),
                });
              }}
              value={property.format}
            />
          </Box>
        </Paper>
      ))}
    </RowList>
  );
};
