import { Text } from "@mantine/core";

import type { InlineRename } from "../../headless/hooks/useInlineRename.js";
import {
  type ScopedStudioStrings,
  StudioStringsScope,
  useStudioScopedStrings,
} from "../../headless/providers/studioStrings.js";
import { RenameInput } from "../../primitives/components/RenameInput.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["itineraryForm"] as const;

/** An override of the words ItineraryHeaderTitle says. */
export type ItineraryHeaderTitleStrings = ScopedStudioStrings<(typeof SECTIONS)[number]>;

/**
 * TITLE_SIZE and TITLE_WEIGHT are the header name's type, named once because the
 * heading and the rename field that replaces it must render in the SAME pair: a
 * name that changes size on the way into edit mode moves the header under the
 * user's cursor. `sm` is the theme's own Text default, stated explicitly here so it
 * can be handed to the field rather than inferred from a prop that is not written.
 */
const TITLE_SIZE = "sm";
const TITLE_WEIGHT = 500;

/**
 * ItineraryHeaderTitleProps carry the name to show and the rename state machine driving it.
 *
 * `rename` is resolved by the surface above, not here, because both of its entry points are
 * there: this heading's own double-click and the actions menu's Rename item. A machine owned
 * by this component would leave the menu opening a field it could not reach.
 */
export interface ItineraryHeaderTitleProps {
  name: string;
  rename: InlineRename;
  /**
   * Overrides the words this surface says, for this surface only.
   *
   * Folded onto whatever the provider resolved, so an override naming one key leaves the rest of
   * the section alone, and carried down to the rows and pickers this surface mounts. Scoped to
   * the sections it renders: a key it never says is a type error rather than a silent no-op.
   */
  readonly strings?: ItineraryHeaderTitleStrings | undefined;
}

/**
 * ItineraryHeaderTitle is the editor header's name: a heading that turns into its
 * own rename field in place.
 *
 * The heading itself is editable, so the one place a reader already looks for the name is
 * also where it changes, and the panel holds no second, labelled name field below it.
 *
 * It opens on double-click (the same slow-double-click-a-filename gesture the
 * itinerary list rows and the segment rows use) and from the actions menu's Rename
 * item, which is the discoverable path and the keyboard one. Enter commits, Escape
 * cancels, and a blur that is not the commit's own focus loss cancels too. That wiring
 * is the published `useInlineRename`'s, including the check that holds the field open on
 * a name the shared schema rejects rather than closing on something the backend would.
 */
export const ItineraryHeaderTitle = ({ name, rename, strings }: ItineraryHeaderTitleProps) => {
  const words = useStudioScopedStrings(SECTIONS, strings);

  if (rename.editing) {
    return (
      <StudioStringsScope sections={SECTIONS} strings={strings}>
        <RenameInput
          ariaLabel={words.itineraryForm.nameLabel}
          errorMessage={words.itineraryForm.nameError}
          // The resting title's own tokens, so opening the rename swaps the text for a
          // field of exactly its size and weight rather than for the list rows' smaller
          // one: the header is the one caller whose name does not rest at `xs`.
          fw={TITLE_WEIGHT}
          size={TITLE_SIZE}
          {...rename.inputProps}
        />
      </StudioStringsScope>
    );
  }

  return (
    <StudioStringsScope sections={SECTIONS} strings={strings}>
      <Text fw={TITLE_WEIGHT} onDoubleClick={rename.start} size={TITLE_SIZE}>
        {name}
      </Text>
    </StudioStringsScope>
  );
};
