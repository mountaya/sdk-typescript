/**
 * DEFAULT_ACCENT is the default of `--mtya-accent`, the one colour a host changes to make the
 * elements its own, as the editor paints it.
 *
 * Every element root declares the same default for itself, since a stylesheet reads no
 * constant. The editor reads it from here wherever the map is mounted under no element that
 * declares the token: the Street View bearing disc through its `var()` fallback, the coverage
 * tint through the hue rotation it computes, and the edit cursors, which are data URIs and read
 * no custom property at all.
 */
export const DEFAULT_ACCENT = "#1c7ed6";
