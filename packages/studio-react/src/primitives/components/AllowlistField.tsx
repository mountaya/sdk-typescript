import {
  Box,
  type ComboboxData,
  getOptionsLockup,
  getParsedComboboxData,
  Input,
  MultiSelect,
  type MultiSelectProps,
  Select,
  SimpleGrid,
} from "@mantine/core";
import {
  type CSSProperties,
  Fragment,
  type ReactNode,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  type AllowlistMode,
  allowlistForMode,
  allowlistMode,
  allowlistUnrestricted,
  type AllowlistVariant as StudioAllowlistVariant,
} from "@mountaya/studio";

/**
 * AllowlistVariant selects how the field reads and writes the empty allowlist, which the two
 * surfaces interpret differently. It is the studio's own type, under the name the field's
 * props state it by.
 *
 * A `cap` field enforces the list (an org security rule): an empty list is a real deny-all, so
 * it offers a `none` mode distinct from `all`. A `display` field only widens or narrows what an
 * embed shows (a default prop the org's own cap still bounds): an empty list is treated as
 * show-all, identical to the wildcard, so it offers no `none` mode.
 */
export type AllowlistVariant = StudioAllowlistVariant;

/** Every mode, in the order the mode select lists them. */
const ALLOWLIST_MODES = ["all", "none", "specific"] as const satisfies readonly AllowlistMode[];

/** isAllowlistMode narrows the mode select's string value to a mode by membership. */
const isAllowlistMode = (value: string): value is AllowlistMode =>
  ALLOWLIST_MODES.some((mode) => mode === value);

/**
 * AllowlistFieldProps drive one allowlist control: its label (text, or a node such as the text
 * followed by a mark) and optional description, the current `string[]` value and its change
 * callback, the Mantine option data (flat terrains or grouped overlay categories), the variant
 * that fixes the empty-list semantics, and the localized mode labels. The value encodes the
 * mode as the studio's `allowlistMode` reads it: a list holding the wildcard anywhere is all,
 * `[]` is none for a cap or all for a display field, and any other list is that specific set.
 * The field writes a mode back through `allowlistForMode`. `placeholder` and
 * `nothingFoundMessage` pass through to the picker, and `disabled` and `readOnly` to the select
 * and the picker, so a caller matches the surrounding form's loading, empty, and inert states.
 * The placeholder shows while nothing is picked, and on a disabled picker in place of what is
 * picked: there it says why the picker is out of reach. `selectionCountLabel` counts the picked
 * entries where not even one name fits whole on the picker's line. `onChange`
 * is optional because a `readOnly` field never emits, so a display-only card can omit it.
 */
export interface AllowlistFieldProps {
  label: ReactNode;
  description?: string | undefined;
  value: string[];
  onChange?: ((next: string[]) => void) | undefined;
  data: ComboboxData;
  variant: AllowlistVariant;
  modeLabels: { all: string; none?: string | undefined; specific: string };
  placeholder?: string | undefined;
  nothingFoundMessage?: string | undefined;
  /**
   * How the picker counts what it holds when not even one name fits whole on its line ("4
   * selected"), in place of the first name cut short. Left out, the first name is cut short
   * before the count of the rest.
   */
  selectionCountLabel?: ((count: number) => string) | undefined;
  disabled?: boolean | undefined;
  readOnly?: boolean | undefined;
  /**
   * Why the list was refused, shown under the picker, which it marks invalid and describes (under
   * the select while the mode is not Specific and the picker is away). A refusal answered at an
   * entry of the list (an entry the catalogue no longer holds) belongs here, beside the entry the
   * reader removes, rather than in a toast. Left out, the field shows none.
   */
  error?: ReactNode | undefined;
  /**
   * Whether the list is a value its request cannot do without, which the label marks with the
   * required asterisk, as every required field's is. Left out, the label carries none.
   */
  required?: boolean | undefined;
}

/**
 * SUMMARY_NAMES is how many picked entries the picker names before it counts the rest until it
 * has measured its line, and where it cannot measure it (a line with no layout, such as a hidden
 * tab, or a document that cannot measure text).
 */
const SUMMARY_NAMES = 2;

/** LABELS_SEPARATOR joins the picked labels into the one string the summary re-fits on. */
const LABELS_SEPARATOR = "\u0000";

/**
 * measureContext is the 2D context the summary measures text with, made once: null until made,
 * and where the document has no canvas to measure with, which makes it again at the next fit.
 */
let measureContext: CanvasRenderingContext2D | null = null;

/**
 * textWidthIn answers how wide a text reads in the font `style` states, or null where the
 * document cannot measure text. The font is composed from its parts: not every browser composes
 * the `font` shorthand of a computed style.
 */
const textWidthIn = (style: CSSStyleDeclaration): ((text: string) => number) | null => {
  measureContext ??= document.createElement("canvas").getContext("2d");
  const context = measureContext;
  if (context === null) {
    return null;
  }

  context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;

  return (text) => context.measureText(text).width;
};

/**
 * FIT_SLACK_PX is the room the summary keeps unused, in pixels: a line's width is read rounded to
 * whole pixels and text is laid out to fractions of one, so a fit to the last pixel can still cut
 * the last name by a fraction, and the ellipsis shows.
 */
const FIT_SLACK_PX = 2;

/** pixels reads a computed length in pixels, 0 where it states none. */
const pixels = (length: string): number => Number.parseFloat(length) || 0;

/**
 * roomOf answers how wide the summary may run on the picker's line, or null where the line has
 * no layout: the line's width less its padding, and the gap to the search field and the least
 * width the field keeps (pickerStyles), so a click on the line still reaches the field.
 */
const roomOf = (line: HTMLElement): number | null => {
  if (line.clientWidth === 0) {
    return null;
  }

  const style = getComputedStyle(line);
  const field = line.querySelector("input");

  return (
    line.clientWidth -
    pixels(style.paddingLeft) -
    pixels(style.paddingRight) -
    pixels(style.columnGap) -
    (field ? pixels(getComputedStyle(field).minWidth) : 0)
  );
};

/**
 * countText is how the summary counts the entries it does not name, after the names it does:
 * "Slopes, Contours, + 13". The comma closes the names, and a no-break space opens the count,
 * since a flex item's leading space would collapse.
 */
const countText = (rest: number): string => `,\u00a0+ ${rest}`;

/**
 * namesThatFit answers how many of the picked labels the summary names whole on a line `room`
 * wide, the rest counted after them: as many as fit together with the count that follows them,
 * and 0 where not even the first does.
 */
const namesThatFit = (
  labels: readonly string[],
  width: (text: string) => number,
  room: number,
): number => {
  let used = 0;
  let named = 0;
  for (const [index, label] of labels.entries()) {
    used += (index > 0 ? width(", ") : 0) + width(label);
    const rest = labels.length - index - 1;
    if (used + (rest > 0 ? width(countText(rest)) : 0) > room - FIT_SLACK_PX) {
      break;
    }

    named = index + 1;
  }

  return named;
};

/**
 * summaryStyle holds the summary to one line beside the picker's search field, giving way
 * (shrinking) before it; namesStyle cuts the names with an ellipsis where the line runs out, and
 * countStyle keeps the count whole, so the count always shows. Hoisted for stable references;
 * Mantine has no flex or text-overflow prop on a plain span.
 */
const summaryStyle = {
  display: "flex",
  flex: "0 1 auto",
  minWidth: 0,
  whiteSpace: "nowrap",
} satisfies CSSProperties;
const namesStyle = {
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
} satisfies CSSProperties;
const countStyle = { flex: "none" } satisfies CSSProperties;

/**
 * pickerStyles keep the picker one line high whatever it holds: the entries' row never wraps,
 * and the search field takes only the room the summary leaves (a typed search takes the
 * summary's place, so it then has the line). pickerPlaceholderStyles leave the field the width
 * Mantine gives it, which the placeholder it shows needs.
 */
const pickerStyles = {
  inputField: { flex: "1 1 0", minWidth: "1rem" },
  pillsList: { flexWrap: "nowrap", minWidth: 0 },
} satisfies MultiSelectProps["styles"];
const pickerPlaceholderStyles = {
  pillsList: { flexWrap: "nowrap", minWidth: 0 },
} satisfies MultiSelectProps["styles"];

/**
 * SelectionSummaryProps carry the picked entries the summary names, value and label, in the
 * order picked, and how it counts them where not even one name fits whole.
 */
interface SelectionSummaryProps {
  countLabel?: ((count: number) => string) | undefined;
  entries: readonly { label: string; value: string }[];
}

/**
 * SelectionSummary is the picker's selection on one line, however many entries it holds: as
 * many entries as the line holds whole, by name, then the count of the rest, "Slopes, Contours,
 * + 13", so no name is cut midway while another is counted. It measures the line before it paints
 * and again whenever the line is resized (namesThatFit). On a line too narrow for even the first
 * name whole beside the count, it counts every entry instead ("4 selected", `countLabel`); with
 * no `countLabel`, the first name gives way (cut with an ellipsis) before the count does. Where
 * it cannot measure, it names the first SUMMARY_NAMES. The whole list is the line's title, read
 * on hover, which is where a read-only field, whose picker opens no dropdown, lists it.
 */
const SelectionSummary = ({ countLabel, entries }: SelectionSummaryProps) => {
  const summaryRef = useRef<HTMLSpanElement>(null);
  const [named, setNamed] = useState(SUMMARY_NAMES);
  // The labels as one string, so the fit reruns when they change and not on every render.
  const labels = entries.map((entry) => entry.label).join(LABELS_SEPARATOR);

  useLayoutEffect(() => {
    const line = summaryRef.current?.parentElement;
    if (!line) {
      return;
    }

    // The summary is read at each fit: counting the entries renders it anew on the same line.
    const fit = () => {
      const summary = summaryRef.current;
      const room = roomOf(line);
      const width = summary && room !== null ? textWidthIn(getComputedStyle(summary)) : null;
      if (room !== null && width !== null) {
        setNamed(namesThatFit(labels.split(LABELS_SEPARATOR), width, room));
      }
    };
    fit();

    if (typeof ResizeObserver === "undefined") {
      return;
    }

    const observer = new ResizeObserver(fit);
    observer.observe(line);

    return () => observer.disconnect();
  }, [labels]);

  // Not even one name fits whole: the entries are counted, or, with no words to count them in,
  // the first is named cut short.
  if (named === 0 && countLabel) {
    return (
      // mantine:exempt (see summaryStyle): one line.
      <span
        ref={summaryRef}
        style={summaryStyle}
        title={entries.map((entry) => entry.label).join(", ")}
      >
        <span style={namesStyle}>{countLabel(entries.length)}</span>
      </span>
    );
  }

  const shown = Math.max(named, 1);
  const rest = entries.length - shown;

  return (
    // mantine:exempt (see summaryStyle): one line, the names cut before the count.
    <span
      ref={summaryRef}
      style={summaryStyle}
      title={entries.map((entry) => entry.label).join(", ")}
    >
      <span style={namesStyle}>
        {entries.slice(0, shown).map((entry, index) => (
          <Fragment key={entry.value}>
            {index > 0 ? ", " : null}
            <span>{entry.label}</span>
          </Fragment>
        ))}
      </span>
      {rest > 0 ? <span style={countStyle}>{countText(rest)}</span> : null}
    </span>
  );
};

/**
 * sameList reports whether two allowlists carry the same values in the same order.
 * The reseed guard compares by contents rather than reference so a parent that
 * recomputes an equal value each render (a common `value ?? []` fallback) is not
 * mistaken for an external reseed, which would loop the during-render state sync.
 */
const sameList = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((slug, index) => slug === b[index]);

/**
 * AllowlistField is the allowlist control every surface that caps a catalogue binds to (the
 * embed wizard's terrain and overlay lists, and an organization's own security rules): a select
 * of the intent (allow all, allow none, or allow a specific set) and, once Specific is chosen, a
 * searchable MultiSelect of that set beside it, so a publisher never types the `["*"]` wildcard by
 * hand. The `none` choice shows only for a `cap` variant, where an empty list is an enforced
 * deny-all; a `display` variant treats empty as show-all and omits it. The value is a `string[]`.
 *
 * The two controls share one row of two equal columns, `xs` apart: the grid the picker cards of
 * this package lay their cards on (UnitPickerGrid), so the select lines up with the first card of
 * a field above or below it and the picker with the second. The picker stays one line high
 * however many entries it holds: it names as many as the line holds whole and counts the rest
 * (SelectionSummary),
 * and lists every entry, checked, in its dropdown. When a description is present, the row sits an `xs` gap below it so the help
 * text never crowds the controls (flush under the label otherwise), matching UnitPickerField and
 * as replaceable by a host's own field layout. The
 * field's label names the select, the control it labels, and the picker after it.
 *
 * The mode is local state seeded from the derived mode and latched: it re-derives
 * only on an external reseed (an org switch, a discarded edit, or a config reset),
 * meaning an incoming value that changed since the last render and does not match what the
 * field last emitted. A controlled parent echoing the emission straight back leaves
 * the latched mode alone, so a mid-edit Specific selection that momentarily empties
 * does not snap the select back to None or All. Two refs (the previous value prop
 * and the field's last emission) tell an external reseed apart from the field's own
 * echo.
 */
export const AllowlistField = ({
  label,
  description,
  value,
  onChange,
  data,
  variant,
  modeLabels,
  placeholder,
  nothingFoundMessage,
  selectionCountLabel,
  disabled,
  readOnly,
  error,
  required,
}: AllowlistFieldProps) => {
  const id = useId();
  // The search typed into the picker, which takes the summary's place while it is typed.
  const [search, setSearch] = useState("");
  const [mode, setMode] = useState<AllowlistMode>(() => allowlistMode(value, variant));
  const [selection, setSelection] = useState<string[]>(() =>
    allowlistUnrestricted(value) ? [] : value,
  );

  // The value the field last emitted, and the value prop from the previous render,
  // together tell an external reseed apart from the field's own echo. The mode
  // re-derives only when the incoming value changed since the last render AND does not
  // match what the field last emitted: an external reseed (org switch, discarded
  // edit, config reset). A controlled parent echoing the emission back, or an
  // equal-but-fresh `value ?? []` fallback, leaves the latched mode alone. Both
  // comparisons are by contents, not reference, so the during-render sync never loops.
  const lastEmitted = useRef<string[] | null>(null);
  const previousValue = useRef<string[]>(value);

  if (!sameList(previousValue.current, value)) {
    previousValue.current = value;

    if (lastEmitted.current === null || !sameList(lastEmitted.current, value)) {
      // A reseed ends the exchange the emission belonged to. Kept, it would take a later reseed
      // to an equal value for the field's own echo and leave the mode on the value before it.
      lastEmitted.current = null;
      setMode(allowlistMode(value, variant));
      setSelection(allowlistUnrestricted(value) ? [] : value);
    }
  }

  const emit = (nextMode: AllowlistMode, nextSelection: string[]) => {
    const next = allowlistForMode(nextMode, variant, nextSelection);
    lastEmitted.current = next;
    onChange?.(next);
  };

  const handleModeChange = (nextMode: string | null) => {
    // A read-only field never emits: Mantine's read-only select keeps its options out of
    // reach, and only hides them. The select lists the modes below and no other value, and
    // allows no deselection, so a value that is none of them is no choice.
    if (readOnly || nextMode === null || !isAllowlistMode(nextMode)) {
      return;
    }

    setMode(nextMode);

    // Selecting Specific seeds the picker from the current value; the other modes
    // leave the remembered selection untouched so a round-trip back to Specific
    // restores it.
    if (nextMode === "specific") {
      const seeded = allowlistUnrestricted(value) ? selection : value;
      setSelection(seeded);
      emit(nextMode, seeded);

      return;
    }

    emit(nextMode, selection);
  };

  const handleSelectionChange = (next: string[]) => {
    setSelection(next);
    emit("specific", next);
  };

  // The none choice exists only for a cap field, where an empty list is an enforced
  // deny-all; a display field treats empty as show-all, so it offers only all and
  // specific.
  const modeData: { label: string; value: AllowlistMode }[] = [
    { label: modeLabels.all, value: "all" },
  ];
  if (variant === "cap" && modeLabels.none) {
    modeData.push({ label: modeLabels.none, value: "none" });
  }

  modeData.push({ label: modeLabels.specific, value: "specific" });

  // Each picked entry under its label in the catalogue, or under its own spelling where the
  // catalogue no longer lists it, for the summary to name.
  const options = useMemo(() => getOptionsLockup(getParsedComboboxData(data)), [data]);
  const picked = selection.map((slug) => ({ label: options[slug]?.label ?? slug, value: slug }));

  // The placeholder prompts for a first entry, so it shows only while nothing is picked: beside
  // a summary it would say the opposite of what the line holds. A disabled picker is the one
  // exception: it can be neither searched nor opened, so its placeholder is the one thing it can
  // say (why it is out of reach: a catalogue still loading, unreadable or empty), and that
  // matters more than entries it cannot let anybody change, so it is said in the summary's place.
  const status = disabled && placeholder ? placeholder : undefined;
  const placeholderShown = status !== undefined || selection.length === 0;

  return (
    // The wrapper's label is the select's (`id` is the select's input), and names the picker too.
    <Input.Wrapper description={description} id={id} label={label} required={required}>
      <Box className="mtya-field-control" mod={{ described: Boolean(description) }}>
        <SimpleGrid cols={2} spacing="xs">
          <Select
            allowDeselect={false}
            data={modeData}
            disabled={disabled}
            // The picker states a refusal while it shows; with the picker away, the select does.
            error={mode === "specific" ? undefined : error}
            id={id}
            onChange={handleModeChange}
            readOnly={readOnly}
            value={mode}
          />
          {mode === "specific" ? (
            <MultiSelect
              aria-labelledby={`${id}-label`}
              clearable
              data={data}
              disabled={disabled}
              // On the picker rather than the outer wrapper: the picker's own wrapper is the one
              // its input reads, so only there is the sentence the input's description and the
              // input marked invalid, and it sits under the entries a refusal names.
              error={error}
              nothingFoundMessage={nothingFoundMessage}
              onChange={handleSelectionChange}
              onSearchChange={setSearch}
              placeholder={placeholderShown ? placeholder : undefined}
              readOnly={readOnly}
              // The selection reads as one summary in place of a pill per entry, so the picker
              // stays one line high: an entry is taken out by unchecking it in the dropdown. A
              // typed search takes the summary's place, so the line reads what is typed.
              renderPill={({ value: slug }) =>
                slug === selection[0] && search === "" && status === undefined ? (
                  <SelectionSummary countLabel={selectionCountLabel} entries={picked} />
                ) : null
              }
              searchable
              // A placeholder shows in the search field, which keeps its width for it.
              styles={placeholderShown ? pickerPlaceholderStyles : pickerStyles}
              value={selection}
            />
          ) : null}
        </SimpleGrid>
      </Box>
    </Input.Wrapper>
  );
};
