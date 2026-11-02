import type { ElementTokens } from "./tokens.js";

/**
 * elementTokenStyle renders a token override as the `style` object an element root takes.
 *
 * Its own module, and the import is TYPE-only, so nothing that calls it pulls the default map
 * into its bundle. Every element root calls this; only a consumer reading the documented
 * defaults imports the map.
 *
 * A function rather than a spread at the call site, because the same block has to be written in
 * more than one place (the provider hands it down and each token-declaring root merges it), and
 * because there is exactly one rule about ORDER that all of them have to follow. That rule is at
 * the call sites rather than here: `style={{ ...tokens, ...style }}`, so a consumer's per-element
 * `style` still outranks their provider-level tokens. Reversing it would make the coarse setting
 * beat the specific one, which is the opposite of how every other cascade in CSS reads.
 *
 * **Why an inline style at all**, when a provider could declare the block on a wrapper: an
 * element root ASSIGNS its own token block rather than inheriting one. `styles.css` argues that
 * at `.mtya-profile`: the search bar and the profile mount outside the control stack, so there
 * is no `.mtya-controls` ancestor to inherit from, and a `var()` with no declaration and no
 * fallback does not degrade, it drops the whole declaration at computed-value time and the
 * surface loses its background. An assignment on the root beats a declaration on an ancestor, so
 * the inline style is the one place that outranks it.
 */
export const elementTokenStyle = (tokens: ElementTokens | undefined): Record<string, string> =>
  tokens === undefined ? {} : { ...tokens };
