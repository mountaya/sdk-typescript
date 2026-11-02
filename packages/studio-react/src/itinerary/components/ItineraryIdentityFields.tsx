import { TextInput } from "@mantine/core";
import type { FocusEvent, KeyboardEvent } from "react";

import type { CategoryActivities } from "@mountaya/studio";

import { ActivitySelect } from "./ActivitySelect.js";

/**
 * ItineraryNameInputProps drive the shared itinerary name field. `value` is the
 * current name, `onChange` fires with the next value, `error` shows beneath when
 * set, `label` localizes the field, and `required` marks it as such. The optional
 * `onKeyDown` / `onBlur` let a caller layer its own commit semantics (the create
 * form's Enter-to-submit, the edit form's rename on Enter and on blur, the staging
 * form's plain edit) without this component owning them.
 */
interface ItineraryNameInputProps {
  disabled?: boolean | undefined;
  error?: string | undefined;
  label: string;
  onBlur?: ((event: FocusEvent<HTMLInputElement>) => void) | undefined;
  onChange: (name: string) => void;
  onKeyDown?: ((event: KeyboardEvent<HTMLInputElement>) => void) | undefined;
  required: boolean;
  value: string;
}

/**
 * ItineraryNameInput is the itinerary name field {@link ItineraryIdentityFields} renders,
 * so the name input reads the same on the create, edit and staging forms. It is a fully
 * controlled Mantine TextInput: the caller owns the value, the change handler, the error,
 * and the optional key/blur handlers it wires its commit behavior into. The component holds
 * no state and dispatches nothing: it is presentational chrome the caller drives.
 *
 * It sets `mt={0} mb={0}` because every surface that renders it lays its fields out in the
 * shared form stack, whose gap is the sole source of inter-field spacing; a margin a host's
 * theme gives every TextInput would double-space this field against every other control in
 * the stack.
 */
const ItineraryNameInput = ({
  disabled,
  error,
  label,
  onBlur,
  onChange,
  onKeyDown,
  required,
  value,
}: ItineraryNameInputProps) => (
  <TextInput
    disabled={disabled}
    error={error}
    label={label}
    mb={0}
    mt={0}
    onBlur={onBlur}
    onChange={(event) => onChange(event.currentTarget.value)}
    onKeyDown={onKeyDown}
    required={required}
    value={value}
  />
);

/**
 * ItineraryIdentityFieldsProps drive the shared activity + name block. The
 * activity side mirrors ActivitySelect (the grouped catalog, the localizing
 * language, the chosen id, the change handler, and the `activityLocked` flag that
 * disables it). The name side is a controlled input: `name` is the current value,
 * `onNameChange` fires with the next value, `nameError` shows beneath when set,
 * and the optional `onNameKeyDown` / `onNameBlur` let a caller layer its own
 * commit semantics (the editor's Enter-to-rename / blur-to-commit) without this
 * component owning them. `nameLabel` localizes the field. Keeping the two fields
 * in one block, rather than reusing the whole ItineraryForm, lets the create, edit
 * and staging forms share the identity chrome while each keeps its own submit
 * semantics.
 */
interface ItineraryIdentityFieldsProps {
  activityLocked: boolean;
  categories: readonly CategoryActivities[];
  language: string;
  name: string;
  /**
   * nameDisabled disables the name field independently of the activity lock: the
   * editor passes it while the co-pilot drives so the rename input freezes with the
   * rest of the workspace (the activity is already locked in edit mode). Omitted, the
   * field is enabled.
   */
  nameDisabled?: boolean | undefined;
  nameError?: string | undefined;
  nameLabel: string;
  /**
   * Called with the id of the activity the reader chose. The chooser offers no way to choose
   * none, so it reports an activity and never an absence.
   */
  onActivityChange: (activity: string) => void;
  onNameBlur?: ((event: FocusEvent<HTMLInputElement>) => void) | undefined;
  onNameChange: (name: string) => void;
  onNameKeyDown?: ((event: KeyboardEvent<HTMLInputElement>) => void) | undefined;
  /** The id of the chosen activity, or null while none is chosen. */
  activity: string | null;
}

/**
 * ItineraryIdentityFields is the shared activity-chooser and name-field block the
 * itinerary form renders in its create, edit and staging modes. The activity select
 * locks via `activityLocked` (editable while creating, locked once an itinerary exists)
 * and carries its own guide link, which opens the comparison of every activity. The
 * name field is the shared ItineraryNameInput, fully controlled, surfacing its value,
 * change, error, and the optional key/blur handlers the caller wires its commit behavior
 * into. The component holds no state and dispatches nothing: it is presentational chrome
 * the caller drives.
 */
export const ItineraryIdentityFields = ({
  activityLocked,
  activity,
  categories,
  language,
  name,
  nameDisabled,
  nameError,
  nameLabel,
  onActivityChange,
  onNameBlur,
  onNameChange,
  onNameKeyDown,
}: ItineraryIdentityFieldsProps) => {
  return (
    <>
      <ActivitySelect
        categories={categories}
        language={language}
        locked={activityLocked}
        // The chooser's own handler takes an absence its control never reports.
        onChange={(chosen) => {
          if (chosen !== null) {
            onActivityChange(chosen);
          }
        }}
        value={activity}
      />

      <ItineraryNameInput
        disabled={nameDisabled}
        error={nameError}
        label={nameLabel}
        onBlur={onNameBlur}
        onChange={onNameChange}
        onKeyDown={onNameKeyDown}
        required
        value={name}
      />
    </>
  );
};
