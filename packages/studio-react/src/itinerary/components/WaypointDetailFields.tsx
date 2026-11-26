import {
  Box,
  Button,
  ColorSwatch,
  Input,
  NumberInput,
  Popover,
  Stack,
  Text,
  Textarea,
  TextInput,
} from "@mantine/core";
import type { ComponentType, FocusEvent, ReactNode } from "react";
import { lazy, Suspense, useState } from "react";

import type { WaypointEditorSection } from "@mountaya/studio";
import {
  DESCRIPTION_MAX_LENGTH,
  DISPLAY_NAME_MAX_LENGTH,
  isWaypointEmail,
  isWaypointPhone,
  isWaypointWebUrl,
  waypointDetailLimits,
  waypointSectionLabel,
} from "@mountaya/studio";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { DateTimeInput } from "../../primitives/components/DateTimeInput.js";
import { iconSizes } from "../../rules/sizing.js";
import { SectionHead } from "../../sections/components/SectionHead.js";
import type { WaypointDetailsEditor } from "../hooks/useWaypointDetailsEditor.js";
import { PlaceCard } from "./PlaceCard.js";
import { WaypointAmenityPicker } from "./WaypointAmenityPicker.js";
import { FIELD_GAP, LinkRows, PhotoRows, PropertyRows } from "./WaypointDetailsRows.js";
import { WaypointIconPicker } from "./WaypointIconPicker.js";

/**
 * The one spacing scale every section of this editor lays itself out on.
 *
 * Named rather than spelled at each call site because a drift between sections is invisible one
 * file at a time: a section with a rhythm of its own looks deliberate on its own, and only the
 * editor as a whole shows the inconsistency.
 *
 * `CARD_GAP` matches the gap the sheet's own stack uses, so a section that lays its cards out
 * in a grid and one that stacks them read identically. `FIELD_GAP`, which the lists of rows
 * state, is every gap INSIDE a card: between stacked fields, and between fields sharing a line.
 */
const CARD_GAP = "xl";

/**
 * cardGridVars hand `CARD_GAP` to `.mtya-pe-card-grid`, the grid of the sections whose cards are
 * not prose-shaped: two columns in a studio of the `md` breakpoint's width and up, one below.
 * The columns are the stylesheet's, because the breakpoint is a container query on the studio
 * rather than a media query on the window. Hoisted so the object is a stable reference across
 * renders.
 */
const cardGridVars = { "--mtya-pe-card-gap": `var(--mantine-spacing-${CARD_GAP})` };

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = [
  "amenities",
  "amenityGroups",
  "segments",
  "waypointDetails",
  "waypointEditor",
] as const;

/**
 * COLOR_BUTTON_WIDTH holds the swatch button at one width whatever hex it is showing, so the
 * field does not resize as the colour changes under it.
 */
const COLOR_BUTTON_WIDTH = 160;

/**
 * ICON_PICKER_WIDTH holds the seven-column glyph grid at the density it was drawn for.
 *
 * The picker sizes to its container, which here is a card rather than a popover. Given a card's
 * full width the same seven columns spread a hand's width apart and stop reading as a set.
 */
const ICON_PICKER_WIDTH = 340;

/**
 * LazySegmentColorPicker is the published recolour surface, code-split: the same lazy mount the
 * waypoint disc uses, and for the same reason. The picker pulls in Mantine's colour-field
 * widgets, which a surface opened to read a place's opening hours should not download.
 *
 * The local binding is named apart from the component it loads on purpose: a bare
 * `SegmentColorPicker` here would read as a second implementation of a name this package already
 * publishes.
 */
const LazySegmentColorPicker = lazy(() =>
  import("../../segments/components/SegmentColorPicker.js").then((module) => ({
    default: module.SegmentColorPicker,
  })),
);

/**
 * onlyWhenFilled reports a value's error, or nothing while the field is still empty.
 *
 * An empty field is "not filled yet" and not "wrong", so a contact block a reader opened and left
 * alone must not light up in red. Every rule below therefore guards on the trimmed value, and the
 * predicates are the PUBLISHED ones from `@mountaya/studio`: the same answers the API's own
 * validators give, so a value this form accepts is one the save will accept.
 */
const onlyWhenFilled = (value: string, ok: (value: string) => boolean, message: string) =>
  value.trim() === "" || ok(value.trim()) ? undefined : message;

/**
 * Every block below takes the whole editor rather than the two or three values it reads.
 *
 * It is the editor's own shape that makes this right: a block is a SECTION of one place's edit,
 * not a control over a value, so the props it would otherwise take are the section, and a
 * layout that had to thread every one of them through to place the timing fields in a wizard
 * step would be threading them again to place the same fields on a board card.
 */
interface FieldsProps {
  readonly editor: WaypointDetailsEditor;
}

/** SectionProps carry one section: what it is, and the cards it lays out. */
interface SectionProps {
  readonly children: ReactNode;
  /** The sentence under the section's name, saying what the section holds and who reads it. */
  readonly description: string;
  readonly section: WaypointEditorSection;
}

/**
 * Section is one section of the editor: its heading, then its cards.
 *
 * **The heading is a settings page's.** The navigation beside it names the section, and the
 * section opens by saying the same name and what it holds, as an account page does under the
 * row that led to it. So a section reads top to bottom as its name, one sentence, and the
 * cards, whichever section it is, and the one card of a section needs no heading of its own.
 *
 * **The sentence is required.** Every section here is written for somebody other than the
 * author (a visitor reading the card, a runner checking a cut-off, an app following a link),
 * and saying who is the difference between a form and an editor.
 *
 * The name is a heading under the dialog's own, so a reader moving by headings lands on the
 * open section.
 */
const Section = ({ children, description, section }: SectionProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <Stack gap="lg">
      <SectionHead description={description} title={waypointSectionLabel(words, section)} />
      {children}
    </Stack>
  );
};

/**
 * IdentityCard holds the two lines that NAME a place: what it is called, and what it is.
 *
 * The description is a Textarea rather than a single line. It is capped at
 * `DESCRIPTION_MAX_LENGTH` characters either way, but a full-screen surface has the room to show
 * all of them at once, and a sentence a reader has to scroll horizontally inside a one-line
 * input is a sentence nobody proofreads.
 */
const IdentityCard = ({ editor }: FieldsProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <PlaceCard
      heading={{
        description: words.waypointDetails.identityHelp,
        title: words.waypointDetails.identityCard,
      }}
    >
      <Stack gap={FIELD_GAP}>
        <TextInput
          disabled={editor.pending}
          error={editor.nameInvalid ? words.waypointDetails.nameInvalid : undefined}
          label={words.waypointDetails.nameLabel}
          maxLength={DISPLAY_NAME_MAX_LENGTH}
          mb={0}
          mt={0}
          onChange={(event) => editor.setName(event.currentTarget.value)}
          // The name the list shows, so clearing the field reads as keeping it rather than as
          // leaving the place nameless.
          placeholder={editor.autoName}
          value={editor.name}
        />
        <Textarea
          autosize
          disabled={editor.pending}
          error={editor.descriptionInvalid ? words.waypointDetails.descriptionInvalid : undefined}
          label={words.waypointDetails.descriptionLabel}
          maxLength={DESCRIPTION_MAX_LENGTH}
          maxRows={4}
          mb={0}
          minRows={2}
          mt={0}
          onChange={(event) => editor.setDescription(event.currentTarget.value)}
          placeholder={words.waypointDetails.descriptionPlaceholder}
          value={editor.description}
        />
      </Stack>
    </PlaceCard>
  );
};

/**
 * The box that holds the wheel takes the focus as a place to start from and is no control of its
 * own, so it draws no ring. Hoisted so the object is a stable reference across renders.
 */
const wheelBoxStyle = { outline: "none" } as const;

/**
 * keepEscape marks the control that takes the focus inside the colour popover, so an Escape
 * pressed on it closes the popover and nothing behind it.
 *
 * The editor is a dialog, and a dialog reads Escape off the window before the popover it holds
 * does. Mantine's dialogs leave the key alone where its target says so, which is how its own
 * menus and selects keep a dialog open under them; a popover's contents say nothing, so each is
 * marked as the focus reaches it.
 */
const keepEscape = (event: FocusEvent<HTMLElement>): void => {
  event.target.setAttribute("data-mantine-stop-propagation", "true");
};

/**
 * MarkCard is the disc the place wears: the colour on the left, the glyph grid on the right.
 *
 * The same two controls the sidenav disc's popover offers. The glyph grid is inline; the colour
 * wheel opens from its swatch, since a wheel laid out inline is four times the height of every
 * other field of the form.
 *
 * **Escape closes the wheel, and only the wheel.** A popover inside a dialog gives the key two
 * things to close, and the dialog reads it first: left alone, an Escape meant for the wheel
 * would leave the editor, and drop everything typed into it. So the wheel takes the focus while
 * it is open and hands it back to the swatch when it closes, and the key stops at whichever of
 * the two holds it.
 */
const MarkCard = ({ editor }: FieldsProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const [wheelOpen, setWheelOpen] = useState(false);

  return (
    <PlaceCard
      heading={{
        description: words.waypointDetails.markHelp,
        title: words.waypointDetails.markCard,
      }}
    >
      {/* The swatch sits over the grid, because the card is a column: they are one decision and a
          reader picking a glyph is looking at the colour it will be drawn in, but a seven-column
          grid and a button do not share 340 pixels. */}
      <Stack gap={FIELD_GAP}>
        <Input.Wrapper label={words.waypointEditor.colorLabel}>
          <Box>
            {/* The swatch IS the control, and the wheel opens from it: the sidenav disc opens
                the same picker from the same kind of affordance. */}
            <Popover
              onChange={setWheelOpen}
              opened={wheelOpen}
              position="bottom-start"
              radius="md"
              returnFocus
              shadow="md"
              trapFocus
              withinPortal
            >
              <Popover.Target>
                <Button
                  // The swatch holds the focus until the wheel has loaded, and after a press
                  // with a pointer on some browsers. Escape on it closes the wheel it opened.
                  data-mantine-stop-propagation={wheelOpen}
                  justify="flex-start"
                  leftSection={<ColorSwatch color={editor.color} size={iconSizes.md} />}
                  onClick={() => setWheelOpen((open) => !open)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      setWheelOpen(false);
                    }
                  }}
                  variant="default"
                  w={COLOR_BUTTON_WIDTH}
                >
                  <Text ff="monospace" size="sm">
                    {editor.color}
                  </Text>
                </Button>
              </Popover.Target>
              <Popover.Dropdown onFocusCapture={keepEscape}>
                {/* The wheel is loaded once the popover is open, so there is nothing of its own
                    to take the focus yet. The box around it takes it, and the wheel's controls
                    are the next stops from there. */}
                <Box data-autofocus style={wheelBoxStyle} tabIndex={-1}>
                  <Suspense fallback={null}>
                    <LazySegmentColorPicker
                      onChange={editor.setColor}
                      onChangeEnd={editor.setColor}
                      value={editor.color}
                    />
                  </Suspense>
                </Box>
              </Popover.Dropdown>
            </Popover>
          </Box>
        </Input.Wrapper>

        <Input.Wrapper label={words.waypointEditor.iconLabel}>
          <Box maw={ICON_PICKER_WIDTH}>
            <WaypointIconPicker onChange={editor.setIcon} value={editor.pickerSelection} />
          </Box>
        </Input.Wrapper>
      </Stack>
    </PlaceCard>
  );
};

/**
 * AppearanceFields are what the place IS: its name, the line under it, and the mark it wears.
 *
 * One section rather than two. Naming a place and giving it a colour are the same pass by the
 * same author, and a section holding only a name and a description would be one whose whole
 * content fits above the colour swatch anyway. Two CARDS inside it, because they are still two
 * questions.
 *
 * **Side by side, and this is the one section that is.** Stacked, the icon grid would push the
 * card holding it below the fold, so the first thing an author does to a place (name it, then
 * mark it) would take a scroll to finish. Neither card wants the reading measure (a name is a
 * few words, a glyph grid is a fixed seven columns), so the width the others need for prose is
 * width these two would only pad. Everything else on this surface stays one column, because
 * everything else is prose-shaped.
 */
const AppearanceFields = ({ editor }: FieldsProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <Section description={words.waypointDetails.appearanceHelp} section="appearance">
      <Box __vars={cardGridVars} className="mtya-pe-card-grid">
        <IdentityCard editor={editor} />
        <MarkCard editor={editor} />
      </Box>
    </Section>
  );
};

/** AmenityFields are the services this place offers, as the sectioned tile grid. */
const AmenityFields = ({ editor }: FieldsProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <Section description={words.waypointDetails.amenitiesHelp} section="amenities">
      <PlaceCard>
        <WaypointAmenityPicker
          disabled={editor.pending}
          onChange={(amenities) => editor.patch({ amenities })}
          value={editor.draft.amenities}
        />
      </PlaceCard>
    </Section>
  );
};

/**
 * TimingFields are when the place can be used: the cut-off, then the planned stop.
 *
 * One card of two fields, each under its own sentence, which is the shape a field takes on a
 * settings page: its name, what it means, then the control. A cut-off is a RULE, an instant
 * (miss it and you are out), and the stop is PLANNING, how long to allow here. The sentences
 * say which is which, where a card apiece spent a heading and a second sentence on one control.
 */
const TimingFields = ({ editor }: FieldsProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const { draft, patch, pending } = editor;

  return (
    <Section description={words.waypointDetails.timingHelp} section="timing">
      <PlaceCard>
        <Stack gap={FIELD_GAP}>
          {/* The wrapper states the field's name and its sentence, in the order every field
              of this form states them, and the picker inside is named for a reader who meets
              it without them. A `div`, since the wrapper's label points at no control. */}
          <Input.Wrapper
            description={words.waypointDetails.cutoffHelp}
            label={words.waypointDetails.cutoffAtLabel}
            labelElement="div"
          >
            {/* The gap a control keeps under its field's sentence, which the wrapper gives only
                to an input of its own. */}
            <Box className="mtya-field-control" data-described>
              <DateTimeInput
                aria-label={words.waypointDetails.cutoffAtLabel}
                disabled={pending}
                onChange={(cutoffAt) => patch({ cutoffAt })}
                value={draft.cutoffAt}
              />
            </Box>
          </Input.Wrapper>
          <NumberInput
            allowDecimal={false}
            allowNegative={false}
            description={words.waypointDetails.stopHelp}
            disabled={pending}
            label={words.waypointDetails.stopLabel}
            mb={0}
            min={0}
            mt={0}
            // Text that spells no finite number (an empty field, a sign typed on its own) is no
            // stop, so the draft never holds a value the contract refuses.
            onChange={(value) => {
              const minutes = Number(value);
              patch({ stopMinutes: value === "" || !Number.isFinite(minutes) ? null : minutes });
            }}
            placeholder={words.waypointDetails.minutesPlaceholder}
            suffix={words.waypointDetails.minutesSuffix}
            value={draft.stopMinutes ?? ""}
          />
        </Stack>
      </PlaceCard>
    </Section>
  );
};

/**
 * ContactFields are how to reach the place: hours, address, and the ways to call it.
 *
 * The hours and the address take a line each, since each is a sentence. The four that follow
 * are short and go two to a line where the studio has the room for two, and one under the
 * other where it does not: half a phone's width cuts an email address to its first letters.
 */
const ContactFields = ({ editor }: FieldsProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const { draft, patch, pending } = editor;

  return (
    <Section description={words.waypointDetails.contactHelp} section="contact">
      <PlaceCard>
        <Stack gap={FIELD_GAP}>
          <TextInput
            disabled={pending}
            label={words.waypointDetails.openingHoursLabel}
            maxLength={waypointDetailLimits.openingHours}
            mb={0}
            mt={0}
            onChange={(event) => patch({ openingHours: event.currentTarget.value })}
            placeholder={words.waypointDetails.openingHoursPlaceholder}
            value={draft.openingHours}
          />
          <TextInput
            disabled={pending}
            label={words.waypointDetails.addressLabel}
            maxLength={waypointDetailLimits.address}
            mb={0}
            mt={0}
            onChange={(event) => patch({ address: event.currentTarget.value })}
            placeholder={words.waypointDetails.addressPlaceholder}
            value={draft.address}
          />
          <Box className="mtya-pe-field-pair">
            {/* `type` is the keyboard a phone raises and the autofill a browser offers, and the
                error is the rule the API keeps: a number that cannot be dialled makes a `tel:`
                link that silently does nothing. */}
            <TextInput
              disabled={pending}
              error={onlyWhenFilled(
                draft.phone,
                isWaypointPhone,
                words.waypointDetails.phoneInvalid,
              )}
              inputMode="tel"
              label={words.waypointDetails.phoneLabel}
              maxLength={waypointDetailLimits.phone}
              mb={0}
              mt={0}
              onChange={(event) => patch({ phone: event.currentTarget.value })}
              placeholder={words.waypointDetails.phonePlaceholder}
              type="tel"
              value={draft.phone}
            />
            <TextInput
              disabled={pending}
              error={onlyWhenFilled(
                draft.email,
                isWaypointEmail,
                words.waypointDetails.emailInvalid,
              )}
              inputMode="email"
              label={words.waypointDetails.emailLabel}
              maxLength={waypointDetailLimits.email}
              mb={0}
              mt={0}
              onChange={(event) => patch({ email: event.currentTarget.value })}
              placeholder={words.waypointDetails.emailPlaceholder}
              type="email"
              value={draft.email}
            />
          </Box>
          <Box className="mtya-pe-field-pair">
            <TextInput
              disabled={pending}
              error={onlyWhenFilled(
                draft.website,
                isWaypointWebUrl,
                words.waypointDetails.urlInvalid,
              )}
              inputMode="url"
              label={words.waypointDetails.websiteLabel}
              maxLength={waypointDetailLimits.url}
              mb={0}
              mt={0}
              onChange={(event) => patch({ website: event.currentTarget.value })}
              placeholder={words.waypointDetails.urlPlaceholder}
              type="url"
              value={draft.website}
            />
            <TextInput
              disabled={pending}
              error={onlyWhenFilled(
                draft.bookingUrl,
                isWaypointWebUrl,
                words.waypointDetails.urlInvalid,
              )}
              inputMode="url"
              label={words.waypointDetails.bookingUrlLabel}
              maxLength={waypointDetailLimits.url}
              mb={0}
              mt={0}
              onChange={(event) => patch({ bookingUrl: event.currentTarget.value })}
              placeholder={words.waypointDetails.urlPlaceholder}
              type="url"
              value={draft.bookingUrl}
            />
          </Box>
        </Stack>
      </PlaceCard>
    </Section>
  );
};

/**
 * MediaFields are what the place SHOWS: its photos, then its links.
 *
 * Two cards stacked at the same gap the grid sections put between theirs, stated here rather
 * than inherited from the sheet, so every section's cards sit the same distance apart whether
 * the section lays them out in a column or a grid.
 */
const MediaFields = ({ editor }: FieldsProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <Section description={words.waypointDetails.mediaHelp} section="media">
      <Stack gap={CARD_GAP}>
        <PhotoRows
          disabled={editor.pending}
          onChange={(photos) => editor.patch({ photos })}
          photos={editor.draft.photos}
        />
        <LinkRows
          disabled={editor.pending}
          links={editor.draft.links}
          onChange={(links) => editor.patch({ links })}
        />
      </Stack>
    </Section>
  );
};

/** PropertyFields are whatever else the author needs to say about the place. */
const PropertyFields = ({ editor }: FieldsProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <Section description={words.waypointDetails.propertiesHelp} section="properties">
      <PropertyRows
        disabled={editor.pending}
        onChange={(properties) => editor.patch({ properties })}
        properties={editor.draft.properties}
      />
    </Section>
  );
};

/**
 * fieldsBySection resolves a section to the block that edits it.
 *
 * A table rather than a chain of conditionals, and exhaustive by type: a section added to the
 * vocabulary is a compile error here rather than a row of the navigation with nothing under it.
 */
const fieldsBySection: Record<WaypointEditorSection, ComponentType<FieldsProps>> = {
  amenities: AmenityFields,
  appearance: AppearanceFields,
  contact: ContactFields,
  media: MediaFields,
  properties: PropertyFields,
  timing: TimingFields,
};

/** WaypointSectionFieldsProps name which of the blocks above to draw. */
interface WaypointSectionFieldsProps extends FieldsProps {
  readonly section: WaypointEditorSection;
}

/** WaypointSectionFields renders one section: its heading and its controls. */
export const WaypointSectionFields = ({ editor, section }: WaypointSectionFieldsProps) => {
  const Fields = fieldsBySection[section];

  return <Fields editor={editor} />;
};
