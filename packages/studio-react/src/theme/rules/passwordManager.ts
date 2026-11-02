/**
 * passwordManagerIgnoreProps is the opt-out attribute set a non-credential text field
 * carries so password managers (1Password, LastPass, Dashlane) stop offering to fill or save on
 * it: a manager popover over an itinerary name, a description or a search box is noise rather
 * than help.
 *
 * Mantine forwards `data-*` straight to the underlying `<input>`, so these reach the node the
 * managers inspect. It is deliberately NOT applied to `PasswordInput`: a manager must still
 * save and fill a credential, and a studio that suppressed that would be making a decision
 * about the consumer's own sign-in surfaces.
 *
 * It lives HERE rather than beside the form stack because the density
 * themes carry it (they are what puts it on every studio text field), and a constant
 * imported by the theme from a component the theme styles is a cycle.
 */
export const passwordManagerIgnoreProps = {
  "data-1p-ignore": "true",
  "data-form-type": "other",
  "data-lpignore": "true",
} as const;
