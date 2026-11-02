import {
  ActionIcon,
  Box,
  Button,
  Group,
  NumberInput,
  Paper,
  Select,
  Stack,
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
 * The same scale `WaypointDetailFields` lays the tabs out on, restated for the lists.
 *
 * A row IS a field, so a list of rows sits on the same rhythm a stack of fields does: a gap of
 * its own would make the media and custom tabs read denser than the contact tab for no reason a
 * reader could name, since they hold the same kind of thing.
 *
 * `ROW_LINE_GAP` is the one gap that is deliberately tighter: the lines INSIDE a single
 * custom-field card, which are one row split in half rather than separate rows. `FIELD_GAP` is
 * read by `WaypointDetailFields` too, for every gap inside a card.
 */
export const FIELD_GAP = "md";
const ROW_LINE_GAP = "xs";

/**
 * How a media row splits its width: the address takes twice what the text beside it does.
 *
 * A URL is long and a caption is a few words, so an even split leaves one box scrolling while
 * the other sits mostly empty. Named so the photo and link rows cannot drift apart.
 */
const ADDRESS_FLEX = 2;
const TEXT_FLEX = 1;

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
      flex={1}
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
      // The field fills what the format chooser leaves of the row, as every other format's
      // does. Sized to its content it would be a little wider or narrower with each spelling
      // of the instant it holds.
      return (
        <Box flex={1} miw={0}>
          <DateTimeInput
            aria-label={label}
            disabled={disabled}
            onChange={(next) => onChange(next === null ? "" : next.toISOString())}
            placeholder={copy.propertyDatePlaceholder}
            value={instantOf(value)}
          />
        </Box>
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
          flex={1}
          inputMode="url"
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
          flex={1}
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

/** The list-editor chrome all three share: a titled card, an add, and its rows. */
interface RowListProps {
  add: () => void;
  children: ReactNode;
  count: number;
  description: string;
  disabled: boolean;
  empty: string;
  full: boolean;
  glyph: UiGlyph;
  label: string;
}

/**
 * RowList is the shape the three repeatable editors below share.
 *
 * They differ only in what one row holds, so the card, the add control, the ceiling and the empty
 * case are written once. A row's own delete lives in the row, because it is the one control that
 * needs to know which row it is.
 *
 * **It is the shape a list on a settings page takes.** The add sits in the card's header while
 * there is a list to add to (one place, whatever the list grows to), and an EMPTY list moves it
 * into the middle instead, under a backgroundless glyph and the sentence saying what would go
 * there. That is the one affordance on an empty card rather than a button hanging under a
 * heading with nothing between them.
 */
const RowList = ({
  add,
  children,
  count,
  description,
  disabled,
  empty,
  full,
  glyph,
  label,
}: RowListProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  const addButton = (
    <Button disabled={disabled || full} onClick={add}>
      {full ? words.waypointDetails.addRowFull : words.waypointDetails.addRow}
    </Button>
  );

  return (
    <PlaceCard action={count === 0 ? undefined : addButton} description={description} title={label}>
      {count === 0 ? (
        <EmptyState
          action={addButton}
          icon={<Glyph name={glyph} size={iconSizes.lg} />}
          size="compact"
          title={empty}
        />
      ) : (
        <Stack gap={FIELD_GAP}>{children}</Stack>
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
  <ActionIcon aria-label={label} color="red" disabled={disabled} onClick={onClick} variant="subtle">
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
      count={photos.length}
      description={words.waypointDetails.photosHelp}
      disabled={disabled}
      empty={words.waypointDetails.photosEmpty}
      full={photos.length >= WAYPOINT_MEDIA_MAX}
      glyph="media"
      label={words.waypointDetails.photosLabel}
    >
      {photos.map((photo, index) => (
        <Group align="flex-start" gap={FIELD_GAP} key={photo.rowId} wrap="nowrap">
          <TextInput
            aria-label={words.waypointDetails.photoUrl(index + 1)}
            disabled={disabled}
            error={onlyWhenFilled(photo.url, isWaypointWebUrl, words.waypointDetails.urlInvalid)}
            flex={ADDRESS_FLEX}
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
            disabled={disabled}
            flex={TEXT_FLEX}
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
        </Group>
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
      count={links.length}
      description={words.waypointDetails.linksHelp}
      disabled={disabled}
      empty={words.waypointDetails.linksEmpty}
      full={links.length >= WAYPOINT_MEDIA_MAX}
      glyph="external-link"
      label={words.waypointDetails.linksLabel}
    >
      {links.map((link, index) => (
        <Group align="flex-start" gap={FIELD_GAP} key={link.rowId} wrap="nowrap">
          {/* The ADDRESS first, then the word about it: the same order the photo row above
              uses. Opposite ways round, an author filling both lists would type into the
              left-hand box twice and mean two different things. */}
          <TextInput
            aria-label={words.waypointDetails.linkUrl(index + 1)}
            disabled={disabled}
            error={onlyWhenFilled(link.url, isWaypointWebUrl, words.waypointDetails.urlInvalid)}
            flex={ADDRESS_FLEX}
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
            disabled={disabled}
            flex={TEXT_FLEX}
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
        </Group>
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
 * PropertyRows edits the author's own fields: a key, a label, a value and a format each.
 *
 * The key is the slug a consumer looks the field up by and the label is what a reader sees, which
 * is why both are asked for rather than one derived from the other: a label translated into another
 * language would silently rename the field every client keys on.
 *
 * A key, a label, a value and a format do not fit one line at a dialog's width, so a field is a
 * small CARD of two lines rather than a row squeezed to a quarter of it: identity above, content
 * below. Photos and links carry two controls each and stay single rows, which is what keeps the
 * difference legible: a card here means "this one has more to it", not a second layout for the same
 * thing.
 */
export const PropertyRows = ({ disabled, onChange, properties }: PropertyRowsProps) => {
  const words = useStudioScopedStrings(SECTIONS);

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
      count={properties.length}
      description={words.waypointDetails.propertiesHelp}
      disabled={disabled}
      empty={words.waypointDetails.propertiesEmpty}
      full={properties.length >= WAYPOINT_PROPERTY_MAX}
      glyph="properties"
      label={words.waypointDetails.propertiesLabel}
    >
      {properties.map((property, index) => (
        <Paper key={property.rowId} p="sm" radius="sm" withBorder>
          <Stack gap={ROW_LINE_GAP}>
            <Group align="flex-start" gap={FIELD_GAP} wrap="nowrap">
              <TextInput
                aria-label={words.waypointDetails.propertyKey(index + 1)}
                disabled={disabled}
                error={onlyWhenFilled(
                  property.key,
                  isWaypointPropertyKey,
                  words.waypointDetails.keyInvalid,
                )}
                flex={1}
                maxLength={waypointDetailLimits.propertyKey}
                mb={0}
                mt={0}
                onChange={(event) => update(property.rowId, { key: event.currentTarget.value })}
                placeholder={words.waypointDetails.propertyKeyPlaceholder}
                value={property.key}
              />
              <TextInput
                aria-label={words.waypointDetails.propertyLabel(index + 1)}
                disabled={disabled}
                flex={1}
                maxLength={waypointDetailLimits.propertyLabel}
                mb={0}
                mt={0}
                onChange={(event) => update(property.rowId, { label: event.currentTarget.value })}
                placeholder={words.waypointDetails.propertyLabelPlaceholder}
                value={property.label}
              />
              <RemoveRowButton
                disabled={disabled}
                label={words.waypointDetails.removeProperty(index + 1)}
                onClick={() =>
                  onChange(properties.filter((entry) => entry.rowId !== property.rowId))
                }
              />
            </Group>
            <Group align="flex-start" gap={FIELD_GAP} wrap="nowrap">
              <PropertyValueInput
                aria-label={words.waypointDetails.propertyValue(index + 1)}
                disabled={disabled}
                format={property.format}
                onChange={(value) => update(property.rowId, { value })}
                value={property.value}
              />
              <Select
                aria-label={words.waypointDetails.propertyFormat(index + 1)}
                data={WAYPOINT_PROPERTY_FORMATS.map((format) => ({
                  label: words.waypointDetails.formats[format],
                  value: format,
                }))}
                disabled={disabled}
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
                w={120}
              />
            </Group>
          </Stack>
        </Paper>
      ))}
    </RowList>
  );
};
