import type { MantineThemeOverride } from "@mantine/core";
import { createTheme, mergeThemeOverrides } from "@mantine/core";

import { passwordManagerIgnoreProps } from "./passwordManager.js";

/** The interactive Mantine components a panel can hold, disabled as one. */
const lockedDefaults = { disabled: true } as const;

/**
 * StudioDensity is how tightly the studio draws its own regions.
 *
 * `compact` is the default: a map studio is chrome over a map, and its panels, forms and
 * conversation are read at a glance beside the thing they act on rather than filled in like a
 * page. `comfortable` steps every region up to Mantine's own baseline, which is the right answer
 * for a consumer embedding the studio in an application whose forms are all full-page.
 */
export type StudioDensity = "comfortable" | "compact";

/**
 * The regions of the studio that carry a theme of their own, plus the root.
 *
 * They are separate because they are separately SCOPED: a panel's compact inputs must not reach
 * a consumer's page form rendered beside the studio, and the conversation's `xs` prose must not
 * reach a panel. Each is mounted by the surface it belongs to, through a nested theme provider,
 * which is also why none of them may carry a colour: a nested provider deep-merges, so anything
 * stated here overrides a consumer's brand for that subtree.
 */
interface StudioDensityThemes {
  /**
   * The co-pilot's conversation body: reply prose, markdown links and lists, the composer.
   *
   * `Code`, `Table` and `Title` are deliberately absent. Mantine's `Code` already renders at the
   * `xs` font scale and the fenced-block and table wrappers pin `xs` in their own CSS, so both
   * are compact without a default here; `Title` sizes from its `order` rather than `size`, so a
   * `Text` default would not touch it, and it appears only in the gating cards' heroes, which
   * stay deliberately larger than the dense body.
   */
  readonly conversation: MantineThemeOverride;
  /**
   * A studio form's input controls.
   *
   * The text inputs also zero their vertical margins. A studio field's spacing comes from the
   * stack's gap alone, so a theme that gives `TextInput` margins of its own (as an application
   * with full-page account forms reasonably might) would put one field on a looser rhythm than
   * the marginless select and number inputs beside it.
   */
  readonly form: MantineThemeOverride;
  /**
   * A floating panel's contents, plus the tooltip direction a panel at the map's right edge
   * needs: an outward tooltip there opens off-screen.
   *
   * `Switch` is here for the same reason the text inputs are. Its OUTER label sizes off the
   * control's `size` (Mantine drives it through `--label-fz`), so a switch left at the default
   * would put the layers panel's enrichment rows and the POI picker's category rows a step above
   * the selects beside them. Those two are the one surface pair built from
   * {@link StudioToggleRow}, and a reader meets them from opposite sides of the map.
   */
  readonly panel: MantineThemeOverride;
  /**
   * The panel density with every interactive control inert, for the run the co-pilot drives.
   *
   * A THEME rather than a prop threaded through each panel, and that is the whole point: a
   * control added to a panel later inherits the lock instead of shipping live. Mantine drops
   * `undefined` props before merging its defaults, so a control that omits `disabled` inherits
   * this while one passing an explicit `false` keeps its own value.
   *
   * Merged over the panel density rather than replacing it, so a locked panel keeps the same
   * sizing and tooltip direction and only goes inert: the panel stays open, readable and
   * scrollable, so a user still sees what the run is working over.
   */
  readonly lockedPanel: MantineThemeOverride;
  /**
   * What the density changes about the studio ROOT, merged under a consumer's own override.
   *
   * Empty for `compact`, because compact is what every scoped theme above already expresses and
   * a root-level size default would reach a consumer's own surfaces mounted inside the studio.
   */
  readonly root: MantineThemeOverride;
}

/** lockedTheme is the disabled layer, merged over whichever panel density is in force. */
const lockedTheme = createTheme({
  components: {
    ActionIcon: { defaultProps: lockedDefaults },
    Autocomplete: { defaultProps: lockedDefaults },
    Button: { defaultProps: lockedDefaults },
    Checkbox: { defaultProps: lockedDefaults },
    Chip: { defaultProps: lockedDefaults },
    ColorInput: { defaultProps: lockedDefaults },
    MultiSelect: { defaultProps: lockedDefaults },
    NativeSelect: { defaultProps: lockedDefaults },
    NumberInput: { defaultProps: lockedDefaults },
    Radio: { defaultProps: lockedDefaults },
    RadioCard: { defaultProps: lockedDefaults },
    SegmentedControl: { defaultProps: lockedDefaults },
    Select: { defaultProps: lockedDefaults },
    Slider: { defaultProps: lockedDefaults },
    Switch: { defaultProps: lockedDefaults },
    Textarea: { defaultProps: lockedDefaults },
    TextInput: { defaultProps: lockedDefaults },
  },
});

/** tier builds one density's regions from the input size that defines it. */
const tier = (size: "sm" | "xs"): StudioDensityThemes => {
  const panel = createTheme({
    components: {
      Autocomplete: { defaultProps: { size } },
      MultiSelect: { defaultProps: { size } },
      NativeSelect: { defaultProps: { size } },
      NumberInput: { defaultProps: { size } },
      Select: { defaultProps: { size } },
      Switch: { defaultProps: { size } },
      Textarea: { defaultProps: { size } },
      TextInput: { defaultProps: { size } },
      Tooltip: { defaultProps: { position: "left" } },
    },
  });

  return {
    conversation: createTheme({
      components: {
        Anchor: { defaultProps: { size } },
        List: { defaultProps: { size } },
        Text: { defaultProps: { size } },
        Textarea: { defaultProps: { ...passwordManagerIgnoreProps, size } },
      },
    }),
    form: createTheme({
      components: {
        DateTimePicker: { defaultProps: { size } },
        NumberInput: { defaultProps: { size } },
        PasswordInput: { defaultProps: { mb: 0, mt: 0, size } },
        PillsInput: { defaultProps: { size } },
        Select: { defaultProps: { size } },
        Textarea: { defaultProps: { size } },
        TextInput: { defaultProps: { ...passwordManagerIgnoreProps, mb: 0, mt: 0, size } },
      },
    }),
    lockedPanel: mergeThemeOverrides(panel, lockedTheme),
    panel,
    root: createTheme({}),
  };
};

/**
 * densityThemes is every region's theme, at each tier.
 *
 * One home for declarations that would otherwise sit at each mount site (beside the form stack,
 * beside the conversation panel, beside the floating overlay), each a near-copy of the others
 * with its own paragraph explaining the same decision. They are still MOUNTED at those sites,
 * because the scoping is the point; what is shared is the declaration, so a tier is one edit.
 */
export const densityThemes: Record<StudioDensity, StudioDensityThemes> = {
  comfortable: tier("sm"),
  compact: tier("xs"),
};
