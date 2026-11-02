/**
 * The two variables this application reads, typed as what Vite hands over: a string where the
 * variable was set when the dev server or the build started, and `undefined` where it was not.
 *
 * Vite types every `import.meta.env` member it does not know as `any`. Declared here, a misspelt
 * name is a compile error and an unset variable is a case `src/main.tsx` has to answer.
 */
interface ImportMetaEnv {
  /** The itinerary to draw: the id in its Map Studio address. */
  readonly VITE_MOUNTAYA_ITINERARY_ID?: string | undefined;
  /** The publishable key (`pk_…`) every request of the page is sent with. */
  readonly VITE_MOUNTAYA_PUBLISHABLE_KEY?: string | undefined;
}
