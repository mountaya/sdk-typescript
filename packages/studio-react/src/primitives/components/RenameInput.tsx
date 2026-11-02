import { Stack, Text, TextInput } from "@mantine/core";
import {
  type ChangeEvent,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
} from "react";

import { displayNameSchema } from "@mountaya/studio";

import type { StudioSize, StudioSpace } from "../../rules/sizing.js";

/**
 * RenameInputProps carry the controlled value plus the handlers the row wires to
 * commit (Enter), cancel (Escape/blur), and track edits. `ariaLabel` names the field
 * for assistive tech, since the input has no visible label. `details` is the content
 * shown beneath the field while the name is valid (e.g. the itinerary's metadata
 * line); `errorMessage` replaces it, in red, while the name is invalid.
 *
 * `size` and `fw` are the RESTING name's own typography, and `gap` is the resting
 * distance from that name to the details under it. All three are handed over so the
 * field reproduces the box the name occupied: the whole affordance is the name turned
 * editable, and a name that changes size, weight or spacing on the way into edit mode
 * moves the row under the user's cursor. The list rows all rest at `xs`, which is the
 * default; a surface whose name rests larger (the editor's header title) passes its
 * own pair. `gap` defaults to none because the common resting layout is a name and a
 * dimmed line stacked as plain blocks inside one button; the row that rests inside a
 * Stack of its own passes that Stack's gap.
 */
export interface RenameInputProps {
  ariaLabel: string;
  details?: ReactNode;
  errorMessage: string;
  fw?: number | undefined;
  gap?: StudioSpace | undefined;
  onBlur: () => void;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  size?: StudioSize | undefined;
  value: string;
}

/**
 * RenameInput is the inline rename field shared by the itinerary, collection, segment
 * and waypoint rows and by the editor's header title. It renders the
 * `variant="unstyled"` input styled through the package's stylesheet so the field reads as
 * the name itself turned editable, with the feel of slowly double-clicking a file name in
 * macOS Finder. It validates the draft against the studio's {@link displayNameSchema}
 * (trimmed, 2–30 characters): while the name is invalid it shows the error in red and
 * outlines the field in place of the `details` below it, and restores the details the
 * moment the name is valid again.
 *
 * The typography is declared ONCE, on the column, and the field reads it back through
 * custom properties (see the stylesheet). Mantine gives an input its own font size and its
 * own line height, both keyed to the control's `size` rather than to the text it
 * replaces, so a field that spelled its own metrics would agree with one caller's resting
 * name and drift a pixel or two from the next, enough to nudge the row taller the
 * instant a rename opened.
 *
 * It also OWNS the focus. A caller focusing the field itself from an effect
 * on its own open flag puts the claim inside the commit that opened the rename,
 * and a rename opened from a `Menu` item shares that commit with the menu closing.
 * Mantine's menu would then return focus to its trigger a few milliseconds later, the field
 * would blur, and the blur would cancel the rename the user had just asked for. Taking focus
 * here, one task after mounting, is what makes the two orders independent; it also
 * means a new caller cannot forget the select-all that makes the name overtypable.
 */
export const RenameInput = ({
  ariaLabel,
  details,
  errorMessage,
  fw,
  gap = 0,
  onBlur,
  onChange,
  onKeyDown,
  size = "xs",
  value,
}: RenameInputProps) => {
  const inputRef = useRef<HTMLInputElement>(null);

  // The field takes focus one task after it mounts, with the whole name selected so
  // typing replaces it.
  //
  // The deferral is load-bearing, not a nicety. Opening a rename from a menu item
  // renders the field and closes the menu in ONE commit, and Mantine's menu then
  // schedules a focus return to its trigger, which it performs only if the element
  // focused when the menu closed is still the focused one. Claiming focus during that
  // commit would satisfy the check and hand focus straight back; claiming it after the
  // menu has read the element makes the check fail, so the menu leaves the field
  // alone. Rename entered by double-click has no menu in the picture either way.
  useEffect(() => {
    const timer = setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });

    return () => clearTimeout(timer);
  }, []);

  const invalid = !displayNameSchema.safeParse(value).success;
  const reasonId = useId();

  return (
    <Stack
      // The resting name's tokens, published as custom properties rather than as type
      // on the column. The field is nested inside Mantine's own input wrapper, and
      // that wrapper carries a line height of its own, so an inherited one reaches
      // the field as the WRAPPER's, not the column's, and the row would grow by the
      // difference the moment a rename opened. A custom property passes through any
      // number of wrappers untouched, which is the only version of this that cannot
      // be intercepted.
      __vars={{
        "--mtya-rename-fw": fw === undefined ? "inherit" : String(fw),
        "--mtya-rename-fz": `var(--mantine-font-size-${size})`,
        "--mtya-rename-lh": `var(--mantine-line-height-${size})`,
      }}
      className="mtya-rename-column"
      gap={gap}
    >
      <TextInput
        // The reason beneath the field is linked as its error message. Mantine writes
        // `aria-describedby` itself, from the wrapper's own parts, over any stated here.
        aria-errormessage={invalid ? reasonId : undefined}
        aria-label={ariaLabel}
        classNames={{ input: "mtya-rename-input", root: "mtya-rename-root" }}
        // Mantine writes `aria-invalid` from `error`, over any stated here, with `disabled` and
        // the id beside it: the invalid name is stated through the member it reads, so a theme
        // that disables every text input still disables this one at the element.
        error={invalid}
        // The theme gives every TextInput an outer margin (mt:16/mb:24) and a 6px
        // label-gap meant for labeled form fields; this inline rename has no label,
        // so both are phantom space. Zero the root margin here (the input's own
        // margin is zeroed in the CSS module, where it can beat the theme's inline
        // style).
        mb={0}
        mt={0}
        onBlur={onBlur}
        onChange={onChange}
        onKeyDown={onKeyDown}
        ref={inputRef}
        value={value}
        variant="unstyled"
        // The typed name keeps its colour: the stylesheet outlines the field and the reason
        // beneath it is the red text.
        withErrorStyles={false}
      />
      {invalid ? (
        <Text c="red" id={reasonId} size="xs">
          {errorMessage}
        </Text>
      ) : (
        details
      )}
    </Stack>
  );
};
