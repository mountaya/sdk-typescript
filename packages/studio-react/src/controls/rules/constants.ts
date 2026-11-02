/**
 * The map-control chrome's own constants.
 *
 * The search column's width, the co-pilot panel's width and its slide duration live in
 * `src/rules/sizing.ts` rather than here. `sizing.ts` is where a published size belongs: it is
 * exported so a consumer mounting a published row beside one of their own can draw at the same
 * scale. Declared in both files they would be two files, one scale and nothing comparing them:
 * `STUDIO_COPILOT_PANEL_WIDTH` derives from `STUDIO_PROMPT_COLUMN_WIDTH`, so tuning the column in
 * one file would move its panel and leave the other pair agreeing with nothing else. This file
 * keeps what is about a boxed control over terrain.
 */

/**
 * STUDIO_CONTROL_RADIUS is the shared corner radius (a theme token) for the boxed map
 * controls the studio draws itself. Its published twin is `--mtya-control-radius`.
 */
export const STUDIO_CONTROL_RADIUS = "md";

/**
 * STUDIO_CONTROL_STACK_GAP is the Mantine spacing token for the vertical gap between the
 * floating map controls in the top-right stack, and the search column reuses it so the two
 * clusters read with one rhythm. The studio's stylesheet states the same gap as
 * `--mtya-control-gap`, which is what the published panels anchor themselves against, so a panel
 * lines up with the control cluster rather than drifting by the difference between two
 * spellings of one gap.
 */
export const STUDIO_CONTROL_STACK_GAP = "xxs";

/**
 * STUDIO_POI_MENU_WIDTH is the px width of the POI control's dropdown. The menu
 * opens bottom-start anchored to its button, sitting one stack gap to the right
 * of the prompt column.
 */
export const STUDIO_POI_MENU_WIDTH = 260;
