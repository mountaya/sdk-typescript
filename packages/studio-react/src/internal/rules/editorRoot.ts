/**
 * EDITOR_ROOT_ATTRIBUTE is the attribute a studio of this package sets on its root, the
 * positioned element its map fills.
 *
 * What floats over the map (the edit tooltip, a picking hint) is mounted inside that root. A
 * hook finds it through `useStudioEditorRoot` where a studio is mounted above it, and by this
 * attribute in the document where none is.
 */
export const EDITOR_ROOT_ATTRIBUTE = "data-studio-root";
