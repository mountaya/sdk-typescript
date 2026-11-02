import { Select, Stack, Text } from "@mantine/core";
import { useMemo } from "react";

import type { StudioWriteResource } from "@mountaya/studio";

import { useStudioWritableOrganizations } from "../../headless/providers/organizations.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { OrganizationScopeIcon, OrganizationScopeOptionRow } from "./OrganizationScopeItem.js";
import { RequiredLabelWithHelp } from "./RequiredLabelWithHelp.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["organizationScope", "organizationSelect"] as const;

/**
 * OrganizationSelectProps drive the shared owning-organization picker: the
 * currently-selected `value` (the wire `organization_id`, or null before the
 * default lands) and the `onChange` the consumer wires to its own store/tool.
 * Controlled: the component holds no selection state of its own, so the create
 * form (local state) and the import/suggest shells (their bus-backed sessions)
 * each own the source of truth and this only renders + reports the pick. The
 * `disabled` prop lets a permission-gated panel freeze it alongside its other
 * inputs.
 */
export interface OrganizationSelectProps {
  /** Whether the picker is frozen, alongside the other inputs of a gated panel. */
  disabled?: boolean | undefined;
  /** Called with the organization the reader picks. */
  onChange: (organizationId: string) => void;
  /**
   * The resource the create writes: only the organizations that take it are offered, as the
   * host's `writeRefusal` answers.
   */
  resource: StudioWriteResource;
  /** The organization picked, or null before the default lands. */
  value: string | null;
}

/**
 * OrganizationSelect is the one owning-organization picker the itinerary create
 * form, the import shell, the suggest shell, and the zone panel share, so each
 * sets `organization_id` with the same chrome and the same option set. The
 * options are the user's writable organizations resolved by the writable roster for the
 * `resource` the create writes: the personal space first (under its own label rather than its
 * organization's name), then every active write-role membership the user belongs to, each one
 * the host takes that resource in.
 *
 * Each option carries the same two lines a host's organization switcher shows (the
 * scope's name over the user's standing in it, through the shared
 * OrganizationScopeItem) beside the glyph for its kind. The closed input repeats
 * that glyph, so the field says which KIND of place a create lands in without the
 * user opening it.
 *
 * It renders NOTHING when the user belongs to no organization besides the personal
 * space: there is no meaningful choice to offer, so the consuming create omits
 * `organization_id` and the server writes to the personal space. When shown, the field is
 * required and never clearable (`allowDeselect={false}` keeps a value pinned), so a create
 * always forwards the chosen id. The default (the single org the user belongs to,
 * else the personal space) is the host roster's own. Mirrors
 * the controlled shape of PrivacyControl (it sits beside that control). The label
 * carries the required asterisk hugging its text and a trailing help tooltip through
 * the shared RequiredLabelWithHelp, so the asterisk stays next to the label rather
 * than after the whole node (Mantine's own asterisk trails a node-valued label), with
 * the auto-asterisk suppressed by `withAsterisk={false}` while `required` keeps the
 * semantics.
 */
export const OrganizationSelect = ({
  disabled,
  onChange,
  resource,
  value,
}: OrganizationSelectProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const { options } = useStudioWritableOrganizations(resource);

  // The combobox keeps only value + label, so everything an option's identity needs is
  // prepared here and indexed by id: the dropdown row, and whether the scope is the
  // personal space, which the closed input's own glyph reads. Both come off the option
  // record itself, so a role is never invented for an id the picker does not offer: a
  // miss yields no row, and the closed input reads as an organization, the safer of the
  // two to guess wrong about.
  const scopeById = useMemo(
    () =>
      new Map(
        options.map((option) => [
          option.id,
          {
            personal: option.role === null,
            row: <OrganizationScopeOptionRow membershipRole={option.role} name={option.label} />,
          },
        ]),
      ),
    [options],
  );

  // Derived beside the scope index rather than inline in the JSX: Select compares `data`
  // by identity, so rebuilding the array every render defeats the memo directly above it
  // and re-renders the whole option list on any parent update.
  const data = useMemo(
    () => options.map((option) => ({ label: option.label, value: option.id })),
    [options],
  );

  // No org besides the personal space → no picker (a user with no other organization
  // writes to the personal space by default, with organization_id omitted).
  if (options.length === 0) {
    return null;
  }

  return (
    <Select
      allowDeselect={false}
      data={data}
      disabled={disabled}
      label={
        <RequiredLabelWithHelp
          help={
            <Stack gap="xxs">
              <Text c="white" size="xs">
                {words.organizationSelect.helpTitle}
              </Text>
              <Text c="dimmed" size="xs">
                {words.organizationSelect.helpDescription}
              </Text>
            </Stack>
          }
          helpLabel={words.organizationSelect.helpTitle}
          label={words.organizationSelect.label}
        />
      }
      leftSection={
        value === null ? undefined : (
          <OrganizationScopeIcon personal={scopeById.get(value)?.personal === true} />
        )
      }
      onChange={(next) => {
        // The Select can only emit one of the rendered option values or null
        // (on a clear, which allowDeselect={false} disables); guard the null so
        // the consumer's organization_id is only ever set to a real id.
        if (next !== null) {
          onChange(next);
        }
      }}
      renderOption={({ option }) => scopeById.get(option.value)?.row}
      required
      value={value}
      withAsterisk={false}
    />
  );
};
