/**
 * `@mountaya/studio-react/embed`: configuring an Embedded Studio, and previewing what it will
 * be.
 *
 * An embed is a studio somebody else mounts, on terms its owner set: which sections show, which
 * controls are reachable, what the camera starts on, and which of those an organization's
 * safety rules allow to be set at all. This entry is the wizard that assembles those choices,
 * {@link EmbedWizard}, with the field controls, the live preview beside them and the snippet a
 * reader copies out drawn inside it; and the pickers and the field control it draws them with,
 * for a host's own settings page that sets an organization's embed defaults.
 *
 * **It is separate because most studios are not embeds.** A consumer mounting an editor for
 * their own signed-in users configures nothing here and should carry none of it: the preview
 * alone brings a second map, and the snippet panel brings a syntax highlighter. Importing this
 * entry is the decision to let somebody configure an embed.
 *
 * What an embed IS lives in `@mountaya/studio`: the config shape, the allowlists, the safety
 * clamps, the field vocabulary and the options each field offers. This entry renders them.
 */

export {
  type BaseMapOption,
  EmbedBaseMapPicker,
  type EmbedBaseMapPickerProps,
} from "./components/EmbedBaseMapPicker.js";
export {
  type EmbedConfigPatch,
  EmbedFieldControl,
  type EmbedFieldControlProps,
  EmbedToggleSwitch,
  type EmbedToggleSwitchProps,
} from "./components/EmbedFieldControl.js";
export {
  EmbedThemePicker,
  type EmbedThemePickerProps,
} from "./components/EmbedThemePicker.js";
export {
  EmbedTintPicker,
  type EmbedTintPickerProps,
} from "./components/EmbedTintPicker.js";
export {
  EmbedWizard,
  type EmbedWizardProps,
  type EmbedWizardStrings,
  type StudioEmbedKeysSeam,
  type StudioEmbedOrganization,
  type StudioEmbedOrganizationSeam,
} from "./components/EmbedWizard.js";
