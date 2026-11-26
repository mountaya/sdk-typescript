/**
 * The two shapes a word of the contract's words table takes beside a plain string, read into the
 * text an element shows: a counted word, in the form its count takes, and a template, filled.
 *
 * The words themselves are printed from the table (`words.gen.ts`, and the French entry's own), so
 * a language's words are data alone; these are the rules that turn the two shapes into text, the
 * same in every language, which is why a section type keeps a function where the table keeps a
 * shape: `search.resultCount` is called with a count and `waypointCard.summary.stop` with a
 * figure, and the function each holds calls one of these.
 */

import { numberFormat } from "../../profile/rules/intl.js";

/** A counted word: the forms CLDR's plural rules name, `other` among them. */
type CountedWord = Readonly<Partial<Record<Intl.LDMLPluralRule, string>>> & {
  readonly other: string;
};

/**
 * countedFormOf names the form a counted word takes for `count` in `language`: in French the `one`
 * form for zero and for one, and in every other language the `one` form for one alone, the
 * `other` form otherwise.
 *
 * The contract's rule, `geo.i18n.counted-words`, and never a platform's plural rules: those read a
 * count without its sign, so a count below zero would take the `one` form, and they name a `few`
 * or a `many` form for a language the table does not hold, which takes English's rule whatever
 * forms its words state.
 *
 * @param count The count the word states.
 * @param language The language its words are read in, a tag such as `fr` or `pl`.
 */
export const countedFormOf = (count: number, language: string): "one" | "other" => {
  const one = language === "fr" ? count === 0 || count === 1 : count === 1;

  return one ? "one" : "other";
};

/**
 * countedText writes a counted word in the form `category` names, `other` where the word states
 * none, with the count in place of `{count}`, written by the locale services in `locale`: the
 * digits, the grouping and the marks a reader of that locale reads a number in, never digits
 * assembled by hand.
 *
 * The category is the caller's, named by {@link countedFormOf} for the language its words are
 * read in, which is the contract's `geo.i18n.counted-words`.
 *
 * @example
 * ```ts
 * countedText({ one: "{count} résultat", other: "{count} résultats" }, "other", 1234, "fr");
 * // "1 234 résultats", grouped by a narrow no-break space
 * ```
 */
export const countedText = (
  forms: CountedWord,
  category: Intl.LDMLPluralRule,
  count: number,
  locale: string,
): string =>
  (forms[category] ?? forms.other).replace("{count}", () => numberFormat(locale).format(count));

/** A placeholder of a template: a name of ASCII letters and digits led by a letter, in braces. */
const firstPlaceholder = /\{[A-Za-z][A-Za-z0-9]*\}/;

/** Every placeholder of a template, its name captured. */
const everyPlaceholder = /\{([A-Za-z][A-Za-z0-9]*)\}/g;

/**
 * filledText writes a template with the value an element hands it.
 *
 * A single value fills the first placeholder, whatever it is named, so a host's own words that
 * name it otherwise than the table still take the value, and one after the first is written as
 * it stands. Values handed by name, as the readout's band range hands `{min}` and `{max}`, each
 * fill every placeholder of that name, wherever a language's words put it, and a placeholder no
 * value names is written as it stands. A placeholder is a name of ASCII letters and digits led by
 * a letter between braces.
 *
 * A value is the one the element hands it, already written by the locale services, and is written
 * as given, never read as a replacement pattern, so a figure holding `$&` stays that figure.
 *
 * @example
 * ```ts
 * filledText("{elapsed} stop", "15 min"); // "15 min stop"
 * filledText("Open {from} until {hours}", "8:00"); // "Open 8:00 until {hours}"
 * filledText("Between {min} and {max}", { max: "5 °C", min: "2 °C" }); // "Between 2 °C and 5 °C"
 * ```
 */
export const filledText = (
  template: string,
  value: string | Readonly<Record<string, string>>,
): string =>
  typeof value === "string"
    ? template.replace(firstPlaceholder, () => value)
    : template.replace(everyPlaceholder, (placeholder, name: string) =>
        Object.hasOwn(value, name) ? (value[name] ?? placeholder) : placeholder,
      );
