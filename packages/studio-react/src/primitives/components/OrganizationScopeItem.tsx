import { Group, Stack, Text } from "@mantine/core";

import type { OrganizationRole } from "@mountaya/studio";

import {
  type ScopedStudioStrings,
  StudioStringsScope,
  useStudioScopedStrings,
} from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["organizationScope"] as const;

/** An override of the words OrganizationScopeItem says. */
export type OrganizationScopeItemStrings = ScopedStudioStrings<(typeof SECTIONS)[number]>;

/**
 * OrganizationScopeIconProps carry the one thing the glyph turns on: whether the
 * scope is the caller's own personal space rather than an organization they belong to.
 */
export interface OrganizationScopeIconProps {
  personal: boolean;
}

/**
 * OrganizationScopeIcon is the glyph identifying one scope wherever a surface offers
 * a choice of them: the account glyph for the personal space, the building glyph for
 * an organization. A host's own organization switcher draws the same pair (the building
 * for an organization, the circled user for an account), so a scope reads the same in
 * that switcher and in the studio pickers, and the two never teach the user two glyphs
 * for one idea.
 *
 * The personal space is deliberately NOT drawn as an organization even though an
 * organization is what backs it: it is the user's own space, shared with nobody, and a
 * building would invite the reader to look for the members and settings it does not have.
 *
 * Decorative. Every place it renders names the scope right beside it, so the glyph
 * carries no label of its own rather than announcing the same thing twice.
 */
export const OrganizationScopeIcon = ({ personal }: OrganizationScopeIconProps) =>
  personal ? (
    <Glyph name="scope-personal" size={iconSizes.sm} />
  ) : (
    <Glyph name="scope-organization" size={iconSizes.sm} />
  );

/**
 * OrganizationScopeItemProps carry one scope's two lines: the name it goes by, and
 * the role the user holds in it, null for the personal space, which is nobody's
 * organization and so has no role to hold. A null role is the single spelling of
 * "this is the personal space", so a row can never claim to be personal and carry a
 * membership role at the same time.
 *
 * Named `membershipRole` rather than `role` because a bare `role` on a JSX element is
 * the ARIA attribute, which both a reader and the a11y lint would take it for.
 */
export interface OrganizationScopeItemProps {
  membershipRole: OrganizationRole | null;
  name: string;
  /**
   * Overrides the words this surface says, for this surface only.
   *
   * Folded onto whatever the provider resolved, so an override naming one key leaves the rest of
   * the section alone, and carried down to the rows and pickers this surface mounts. Scoped to
   * the sections it renders: a key it never says is a type error rather than a silent no-op.
   */
  readonly strings?: OrganizationScopeItemStrings | undefined;
}

/**
 * OrganizationScopeItem is the two-line identity of one scope: its name, and beneath
 * it, dimmed, the user's standing in it. It is the shared content of every place that
 * offers a choice of scopes (the studio's owning-organization picker, and a host's own
 * organization or collections switcher), so the same organization reads identically
 * wherever the user meets it.
 *
 * The second line answers "what am I here?": a role for an organization, and for the
 * personal space the fact that it is theirs alone. That slot is why the personal space
 * gets a sentence rather than a blank: a row whose caption disappeared would look
 * like a row whose role failed to load.
 *
 * The glyph is deliberately NOT part of this: a menu-based switcher pins it in a menu item's
 * left section while the pickers compose it inline, so each surface places
 * OrganizationScopeIcon in its own chrome and shares only the words.
 */
export const OrganizationScopeItem = ({
  membershipRole,
  name,
  strings,
}: OrganizationScopeItemProps) => {
  const words = useStudioScopedStrings(SECTIONS, strings);

  return (
    <StudioStringsScope sections={SECTIONS} strings={strings}>
      <Stack gap="xxs">
        {/* `inherit` rather than a size: every surface that places this row has already sized
            the box around it (a Combobox option takes its Select's `size`, a Menu.Item its own
            `fz`), so a size here would be the row overriding the picker that mounted it. Bare,
            it resolved to Mantine's `md`, which is why the owning-organization picker's options
            read larger than the closed input they drop out of. */}
        <Text inherit>{name}</Text>
        <Text c="dimmed" size="xs">
          {membershipRole === null
            ? words.organizationScope.personalCaption
            : words.organizationScope.roles[membershipRole]}
        </Text>
      </Stack>
    </StudioStringsScope>
  );
};

/**
 * OrganizationScopeOptionRowProps are the item's, minus the override.
 *
 * The row is placed by a scope picker (it is what the picker hands to Mantine's
 * `renderOption`), so its words come from the scope its picker provides rather than from a
 * prop a host writes on it. Stated as an `Omit` rather than a second list of the same two
 * members, so the row cannot drift from the item it wraps.
 */
export type OrganizationScopeOptionRowProps = Omit<OrganizationScopeItemProps, "strings">;

/**
 * OrganizationScopeOptionRow is one row inside a scope picker's dropdown: the glyph for
 * the scope's kind beside its two-line identity. It is what a Select offering a choice of
 * scopes (the studio's owning-organization picker, or a host's collections scope switcher)
 * hands to Mantine's `renderOption`, so no picker restates the row and two pickers cannot
 * drift apart.
 *
 * A menu-based switcher composes the same two pieces rather than this row, because a
 * Menu.Item pins its glyph in a left section of its own; what they share is the glyph and
 * the words, not the box around them.
 *
 * `wrap="nowrap"` keeps the glyph on the caption's line in a narrow dropdown (a sidenav's
 * is the panel's width), where a wrapping Group would drop it above the text.
 */
export const OrganizationScopeOptionRow = ({
  membershipRole,
  name,
}: OrganizationScopeOptionRowProps) => (
  <Group gap="xs" wrap="nowrap">
    <OrganizationScopeIcon personal={membershipRole === null} />
    <OrganizationScopeItem membershipRole={membershipRole} name={name} />
  </Group>
);
