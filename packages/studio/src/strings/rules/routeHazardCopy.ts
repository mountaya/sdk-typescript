/**
 * The words of the route-hazard prompt, built from the hazards it asks about.
 *
 * The prompt is raised with the hazards as CODES (`private`, `tollway`), and every surface builds
 * its title and its body from them in its own language: the request that carries the codes is
 * language-free, so a confirm gate under a French provider reads French although the engine that
 * raised the prompt was handed English. Both builders live here, beside the copy, so the words
 * the engine pre-resolves and the words a confirm gate resolves are built by one rule.
 */

/** RouteHazardWords are the words a route-hazard prompt is built from, in one language. */
interface RouteHazardWords {
  /** The line the body closes on, after the sentence of each hazard. */
  readonly closing: string;
  /** Each hazard: the title of a prompt about it alone, and the sentence the body tells it in. */
  readonly hazards: Readonly<Record<string, { readonly sentence: string; readonly title: string }>>;
  /** The title of a prompt about more than one kind of hazard. */
  readonly severalTitle: string;
}

/**
 * HAZARD_CODE_SEPARATOR joins the hazards of a prompt into the one interpolation value a
 * confirmation request carries them in, and splits that value back.
 */
export const HAZARD_CODE_SEPARATOR = ",";

/** The hazards of `codes` the words tell, in the order given and each once. */
const toldHazards = (
  codes: readonly string[],
  words: RouteHazardWords,
): { readonly sentence: string; readonly title: string }[] =>
  [...new Set(codes)].flatMap((code) => {
    const told = Object.hasOwn(words.hazards, code) ? words.hazards[code] : undefined;

    return told === undefined ? [] : [told];
  });

/**
 * routeHazardTitle is the title of a prompt about the given hazards: the hazard's own title when
 * the route crosses one kind, and the title for several otherwise. A code the words do not tell
 * is left out, so a prompt about nothing they tell takes the title for several, which promises
 * nothing about who the way is for.
 *
 * @param codes The hazards asked about, as `routeAdvisorySchema` names them.
 * @param words The words, in the reader's language.
 */
export const routeHazardTitle = (codes: readonly string[], words: RouteHazardWords): string => {
  const told = toldHazards(codes, words);
  const [only] = told;

  return told.length === 1 && only !== undefined ? only.title : words.severalTitle;
};

/**
 * routeHazardBody is the body of a prompt about the given hazards: the sentence of each, in the
 * order given, then the closing line. A code the words do not tell is left out.
 *
 * @param codes The hazards asked about, as `routeAdvisorySchema` names them.
 * @param words The words, in the reader's language.
 */
export const routeHazardBody = (codes: readonly string[], words: RouteHazardWords): string =>
  [...toldHazards(codes, words).map((told) => told.sentence), words.closing].join(" ");
