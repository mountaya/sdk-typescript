/**
 * Overriding one element's words without owning the provider, and without a second bundle.
 *
 * The provider is the right answer for an application: one `strings` prop, one language, every
 * element below it speaking the same way. It is the wrong answer for the consumer who mounts a
 * single `<ItineraryProfile>` inside a page they do not own the root of, and for the one who
 * renders two of them (a summary card and a full report) that must not say the same thing.
 * Both of those are a PROP, and a prop that only reaches the element it is written on.
 *
 * Two rules make that prop safe to publish.
 *
 * **It is scoped to the sections the element reads.** `ZoomControlStrings` names `controls` and
 * `tooltips` and nothing else, so the editor offers a consumer the keys that will have an effect
 * and refuses the ones that will not. The alternative, one `PartialElementsStrings` on every
 * component, type-checks an override of the elevation axis written on a zoom button, renders
 * nothing, and reports nothing.
 *
 * **The scope is enforced in both directions.** {@link useMountayaScopedStrings} returns a
 * `Pick<ElementsStrings, K>`, so a component cannot read a section it did not declare; and
 * `apiShape.test.tsx` fails a component that declares one it does not read. Between them the
 * declared type stays the truth rather than a comment that was true once.
 *
 * A composite reaches the elements it MOUNTS through {@link ElementStringsScope} rather than by
 * threading the prop down, because a composite's scope is the union of its children's and a union
 * is not assignable to any one member of it. The scope is a context, so the fold happens once per
 * subtree rather than once per child.
 */

import { createContext, type ReactNode, use, useRef } from "react";

import {
  type ElementsStrings,
  elementsStrings,
  mergeSection,
  type PartialDeep,
} from "@mountaya/elements/i18n";

import { sameOverrides, sameWording } from "../headless/hooks/useStableBundle.js";
import { useMountayaElementStrings } from "../headless/providers/MountayaElementsProvider.js";

/**
 * An override of the sections one element reads.
 *
 * Every published component names its own alias over this (`ZoomControlStrings`,
 * `ItineraryProfileStrings`), because the alias is what a consumer reads in the editor, and
 * `PartialDeep<Pick<ElementsStrings, "controls" | "tooltips">>` is not something anybody reads.
 */
export type ScopedElementStrings<K extends keyof ElementsStrings> = PartialDeep<
  Pick<ElementsStrings, K>
>;

/**
 * The words a subtree resolves through, when a composite above it was given overrides.
 *
 * Null rather than the shipped bundle as the default, because null is "nobody scoped anything"
 * and the fallback for that is the PROVIDER's bundle, which already carries the application's
 * own overrides. Defaulting to the shipped copy here would silently drop them one composite down.
 */
const ElementStringsContext = createContext<ElementsStrings | null>(null);

/**
 * The same words for the subtree's readers of a formatter: the fold that follows each formatter
 * restated above it, where {@link ElementStringsContext} holds the fold that keeps its identity
 * across them. Null by the same rule, and the fallback is the provider's bundle of the same kind.
 */
const ElementFollowingStringsContext = createContext<ElementsStrings | null>(null);

/**
 * holdsFormatter reports whether a section of the bundle, or a branch of one, holds a function.
 *
 * The walk reads a branch as `unknown` because a section is a tree of its own shape, and each
 * step narrows it to a function, a record or a leaf.
 */
const holdsFormatter = (branch: unknown): boolean =>
  typeof branch === "function" ||
  (typeof branch === "object" && branch !== null && Object.values(branch).some(holdsFormatter));

/**
 * The sections that hold a formatter, read off the English bundle: every language holds a
 * function where English does, since each is typed by the one interface.
 */
const formatterSections: ReadonlySet<string> = new Set(
  Object.entries(elementsStrings.en)
    .filter(([, section]) => holdsFormatter(section))
    .map(([name]) => name),
);

/**
 * followsFormatters reports whether an element that reads `sections` may call a formatter.
 *
 * Such an element is handed the bundle that follows each formatter a host restates. Any other
 * is handed the settled one, and renders for no formatter restated above it.
 */
const followsFormatters = (sections: readonly (keyof ElementsStrings)[]): boolean =>
  sections.some((section) => formatterSections.has(section));

/** The props of {@link ElementStringsScope}. */
export interface ElementStringsScopeProps<K extends keyof ElementsStrings> {
  readonly children?: ReactNode;
  /**
   * The sections this scope may carry: the same list the composite reads.
   *
   * Stated rather than inferred from the override, so a section the composite does not declare
   * cannot travel down to a child it was never written for. The type erases; this does not.
   */
  readonly sections: readonly K[];
  /** The overrides to fold onto whatever this subtree would otherwise have resolved. */
  readonly strings?: ScopedElementStrings<K> | undefined;
}

/**
 * ElementStringsScope carries a composite's `strings` down to the elements it mounts.
 *
 * `<ItineraryProfile strings={{ amenities: … }}>` draws its amenity labels through
 * `<ItineraryProfileAmenities>`, which reads its own words and knows nothing about the prop
 * written on its parent. Passing the prop down instead would not type-check (a parent's scope
 * is the UNION of its children's, and a union is not assignable to any one member of it) and
 * would have to be repeated at every mount site.
 *
 * The scope is mounted whether or not there is anything to fold, so the tree under it keeps
 * its shape when `strings` arrives or leaves: a composite whose override appears after it
 * mounted keeps its children mounted, with their state. With nothing to fold it hands down
 * what it was handed, the enclosing scope or none, so a subtree nobody scoped still resolves
 * through the provider's bundle.
 */
export const ElementStringsScope = <K extends keyof ElementsStrings>({
  children,
  sections,
  strings,
}: ElementStringsScopeProps<K>) => {
  const settled = useScopeValue(strings, sections, false);
  const following = useScopeValue(strings, sections, true);

  return (
    <ElementStringsContext value={settled}>
      <ElementFollowingStringsContext value={following}>{children}</ElementFollowingStringsContext>
    </ElementStringsContext>
  );
};

/**
 * What a scope hands down: its fold when it was given overrides, and otherwise what it was
 * handed itself. One object while neither changes, so the subtree renders for no new identity.
 *
 * A scope hands down one of each kind: `following` says which this call answers.
 */
const useScopeValue = <K extends keyof ElementsStrings>(
  strings: ScopedElementStrings<K> | undefined,
  sections: readonly K[],
  following: boolean,
): ElementsStrings | null => {
  const enclosing = use(following ? ElementFollowingStringsContext : ElementStringsContext);
  const folded = useFoldedStrings(useScopeBase(following), strings, sections, following);

  return strings === undefined ? enclosing : folded;
};

/**
 * useMountayaScopedStrings reads the sections one element renders, with that element's own
 * overrides folded on.
 *
 * Returns the object it was given (the provider's, or the enclosing scope's) when there is
 * nothing to fold. That is not a micro-optimisation: the overrides a consumer writes are an
 * object literal in JSX, new on every render of the component holding it, so a hook that merged
 * unconditionally would hand every element a new bundle on every parent render and re-render all
 * of them through a pan.
 *
 * `sections` is a value rather than a type argument so that `K` is INFERRED. A consumer never
 * writes it; the component author writes
 * `useMountayaScopedStrings(["controls", "tooltips"], strings)` and both the return type and
 * the prop's own type follow from that one list.
 *
 * The list also decides what the caller follows. A formatter among the overrides of the
 * provider, of a scope or of the element is compared by identity, and one written in the JSX is
 * a new function at every render. A caller whose sections hold a formatter is handed a new
 * bundle at each such render and renders again, so a formatter that reads its host's state
 * words the state as it stands. A caller whose sections hold none is handed one bundle across
 * those renders.
 *
 * @param sections The sections the element renders, and the only ones an override may name.
 * @param overrides The element's own `strings` prop, folded onto the nearest scope's bundle or
 *   the provider's. A section outside `sections` is dropped, whatever the type let through.
 * @returns The sections, with the overrides folded on.
 */
export const useMountayaScopedStrings = <K extends keyof ElementsStrings>(
  sections: readonly K[],
  overrides?: ScopedElementStrings<K>,
): Pick<ElementsStrings, K> => {
  const following = followsFormatters(sections);

  return useFoldedStrings(useScopeBase(following), overrides, sections, following);
};

/**
 * The bundle an element resolves against: the nearest scope, or the provider's own.
 *
 * Of the kind `following` names: the bundle that follows each formatter restated above the
 * element, or the settled one.
 */
const useScopeBase = (following: boolean): ElementsStrings => {
  const provider = useMountayaElementStrings(following);
  const scoped = use(following ? ElementFollowingStringsContext : ElementStringsContext);

  return scoped ?? provider;
};

/**
 * The fold itself, kept stable while the overrides say the same thing.
 *
 * The argument for the cache is written out in full above {@link useStableBundle}, which does the
 * same job one level up; the difference here is that the BASE belongs to the key. It changes when
 * the provider's language does, and the merge is onto it, so a cache keyed on the overrides
 * alone would keep serving the previous language's words to any element holding an override.
 *
 * A fold that follows formatters compares one by identity, so its reader is handed the one the
 * latest render states. A settled fold reads two formatters under one key as the same, so it
 * keeps its identity across the renders that restate one.
 */
const useFoldedStrings = <K extends keyof ElementsStrings>(
  base: ElementsStrings,
  overrides: ScopedElementStrings<K> | undefined,
  sections: readonly K[],
  following: boolean,
): ElementsStrings => {
  const cache = useRef<{
    base: ElementsStrings;
    input: ScopedElementStrings<K>;
    output: ElementsStrings;
  } | null>(null);

  if (overrides === undefined) {
    return base;
  }

  const cached = cache.current;
  const same = following ? sameOverrides : sameWording;
  if (cached !== null && cached.base === base && same(cached.input, overrides)) {
    return cached.output;
  }

  // Scoped at RUNTIME as well as in the type. The type is erased, so a consumer writing
  // JavaScript, or one who widened the prop through a helper, can hand over a section the
  // element does not read; folding it would put keys into the bundle that travel down the scope
  // and change a sibling the override was never written for.
  const patch: { -readonly [S in keyof ElementsStrings]?: PartialDeep<ElementsStrings>[S] } = {};
  for (const section of sections) {
    if (Object.hasOwn(overrides, section)) {
      patch[section] = overrides[section];
    }
  }

  const output = Object.keys(patch).length === 0 ? base : mergeSection(base, patch);
  cache.current = { base, input: overrides, output };

  return output;
};
