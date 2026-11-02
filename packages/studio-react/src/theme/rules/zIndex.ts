/**
 * The studio's stacking ladder, bottom to top:
 *
 * ```
 *    2  the docked elevation profile
 *    9  the co-pilot panel          ({@link COPILOT_PANEL_Z_INDEX})
 *   10  the search row              (inset past the open co-pilot panel, so the two never meet)
 *  200  a full-screen wizard Modal  (Mantine's own default)
 *  250  a confirm                   ({@link CONFIRM_MODAL_Z_INDEX})
 *  400  Notifications               (Mantine's own default)
 * 1001  a map popup                 (MapLibre's own default)
 * ```
 *
 * It lives beside the Mantine theme because every rung of it is a fact about Mantine: some of
 * the numbers ARE Mantine's defaults, and the ones declared here exist only to land between
 * them. `@mountaya/studio` names no design system, so a constant whose whole reason is
 * Mantine's modal default is knowledge it has no way to hold honestly, and a Flutter port
 * reading it would inherit a number that means nothing there. `studio/src/boundary.test.ts` is
 * what keeps it out of that package.
 */

/**
 * CONFIRM_MODAL_Z_INDEX pins a confirm dialog above every scrim it can be raised over.
 *
 * Lifting the confirm above a wizard's own 200 by VALUE means a confirm raised over a full-screen
 * embed or video wizard wins on z-index rather than on portal mount order, which is not guaranteed.
 * It stays below Notifications, so a toast still shows above the confirm.
 */
export const CONFIRM_MODAL_Z_INDEX = 250;

/**
 * COPILOT_PANEL_Z_INDEX lifts the full-height co-pilot panel just above the map it slides over
 * (the map canvas and the docked elevation profile sit below it) while staying under every
 * portalled surface. The search row sits one rung above it and is inset past it while it is open.
 *
 * A small positive value is enough for the absolutely-positioned panel to win the stacking context
 * against the map's own layers; it never competes with a portalled dialog, which mounts at the app
 * root above this whole region.
 */
export const COPILOT_PANEL_Z_INDEX = 9;
