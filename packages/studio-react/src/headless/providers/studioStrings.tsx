/**
 * Overriding the words ONE studio surface says, without owning the provider.
 *
 * `StudioProvider` is the right seam for the studio as a whole: one `strings` prop, one language,
 * every panel and modal below it speaking the same way. It is the wrong seam for a host who
 * mounts one surface of it (an export wizard inside their own modal, a viewer embedded in a
 * page, an import flow behind their own chrome), because there is no provider of theirs to put
 * the override on, and because a host running two of a surface may need them to say different
 * things.
 *
 * The mechanism is `@mountaya/elements-react`'s, applied to the other bundle: a scope tuple per
 * module, a `Pick` for a return type, and a context so that a surface's override reaches the rows
 * and pickers it mounts. What differs is WHERE the prop goes. The elements are composed by a
 * consumer into a page the consumer owns, so every one of them takes it; most of what this
 * package publishes is placed by something else in this package, so the prop belongs on the
 * surfaces a HOST mounts and everything below them reads the scope. `apiShape.test.tsx` derives
 * that set rather than listing it.
 */

import { createContext, type ReactNode, use, useRef } from "react";

import { sameOverrides, sameWording } from "@mountaya/elements-react/headless";
import { mergeSection, type PartialDeep } from "@mountaya/elements/i18n";
import { type StudioStrings, studioStrings } from "@mountaya/studio/strings";

import { useStudioProviderStrings } from "./studio.js";

/**
 * An override of the sections one surface says.
 *
 * Every surface that takes the prop names its own alias over this (`VideoExportWizardStrings`,
 * `ShareViewModalStrings`), because the alias is what a host reads in the editor, and
 * `PartialDeep<Pick<StudioStrings, "video" | "publish">>` is not something anybody reads.
 */
export type ScopedStudioStrings<K extends keyof StudioStrings> = PartialDeep<
  Pick<StudioStrings, K>
>;

/**
 * The words a subtree resolves through, when a surface above it was given overrides.
 *
 * Null rather than the shipped bundle as the default, because null is "nobody scoped anything"
 * and the fallback for that is the PROVIDER's bundle, which already carries the application's
 * own overrides and its language. Defaulting to the shipped copy here would silently drop both
 * one surface down.
 */
const StudioStringsContext = createContext<StudioStrings | null>(null);

/**
 * The same words for the subtree's readers of a formatter: the fold that follows each formatter
 * restated above it, where {@link StudioStringsContext} holds the fold that keeps its identity
 * across them. Null by the same rule, and the fallback is the provider's bundle of the same kind.
 */
const StudioFollowingStringsContext = createContext<StudioStrings | null>(null);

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
  Object.entries(studioStrings.en)
    .filter(([, section]) => holdsFormatter(section))
    .map(([name]) => name),
);

/**
 * followsFormatters reports whether a surface that reads `sections` may call a formatter.
 *
 * Such a surface is handed the bundle that follows each formatter a host restates. Any other is
 * handed the settled one, and renders for no formatter restated above it.
 */
const followsFormatters = (sections: readonly (keyof StudioStrings)[]): boolean =>
  sections.some((section) => formatterSections.has(section));

/**
 * StudioStringsScopeProps is what {@link StudioStringsScope} takes: the sections a surface
 * reads, its overrides of them, and the subtree that resolves through them.
 */
export interface StudioStringsScopeProps<K extends keyof StudioStrings> {
  /** The subtree that resolves its words through this scope. */
  readonly children?: ReactNode;
  /**
   * The sections this scope may carry: the same list the surface reads.
   *
   * Stated rather than inferred from the override, so a section the surface does not declare
   * cannot travel down to a row it was never written for. The type erases; this does not.
   */
  readonly sections: readonly K[];
  /** The overrides to fold onto whatever this subtree would otherwise have resolved. */
  readonly strings?: ScopedStudioStrings<K> | undefined;
}

/**
 * StudioStringsScope carries a surface's `strings` down to everything it mounts.
 *
 * `<VideoExportWizard strings={{ video: … }}>` draws most of its words through steps, footers and
 * shot rows that read their own copy and know nothing about the prop written on the wizard.
 * Passing the prop down instead would not type-check (a surface's scope is the UNION of its
 * parts', and a union is not assignable to any one member of it), and would have to be repeated
 * at every mount site inside a tree this package keeps rearranging.
 *
 * The scope is mounted whether or not there is anything to fold, so the tree under it keeps its
 * shape when `strings` arrives or leaves: a surface whose override appears after it mounted keeps
 * its parts mounted, with their state. With nothing to fold it hands down what it was handed, the
 * enclosing scope or none, so a subtree nobody scoped still resolves through the provider's
 * bundle.
 */
export const StudioStringsScope = <K extends keyof StudioStrings>({
  children,
  sections,
  strings,
}: StudioStringsScopeProps<K>) => {
  const settled = useScopeValue(strings, sections, false);
  const following = useScopeValue(strings, sections, true);

  return (
    <StudioStringsContext value={settled}>
      <StudioFollowingStringsContext value={following}>{children}</StudioFollowingStringsContext>
    </StudioStringsContext>
  );
};

/**
 * What a scope hands down: its fold when it was given overrides, and otherwise what it was handed
 * itself. One object while neither changes, so the subtree renders for no new identity.
 *
 * A scope hands down one of each kind: `following` says which this call answers.
 */
const useScopeValue = <K extends keyof StudioStrings>(
  strings: ScopedStudioStrings<K> | undefined,
  sections: readonly K[],
  following: boolean,
): StudioStrings | null => {
  const enclosing = use(following ? StudioFollowingStringsContext : StudioStringsContext);
  const folded = useFoldedStrings(useScopeBase(following), strings, sections, following);

  return strings === undefined ? enclosing : folded;
};

/**
 * useStudioScopedStrings reads the sections one module renders, with that surface's overrides
 * folded on.
 *
 * Returns the object it was given (the provider's, or the enclosing scope's) when there is
 * nothing to fold, so a surface with no override costs one context read and no merge.
 *
 * `sections` is a value rather than a type argument so that `K` is INFERRED. The module writes
 * `useStudioScopedStrings(SECTIONS, strings)` once and both the return type and the prop's own type
 * follow from that list, which is also what makes the list readable as the vocabulary a Dart or
 * Swift port has to reproduce for that surface.
 *
 * The list also decides what the caller follows. A formatter among the overrides of the
 * provider, of a scope or of the surface is compared by identity, and one written in the JSX is a
 * new function at every render. A caller whose sections hold a formatter is handed a new bundle
 * at each such render, so a formatter that reads its host's state words the state as it stands.
 * A caller whose sections hold none is handed one bundle across those renders.
 *
 * @param sections - The sections the module reads, declared once as a constant tuple.
 * @param strings - The surface's own overrides of those sections, if any.
 * @returns The words of those sections, with every override above the caller folded on.
 */
export const useStudioScopedStrings = <K extends keyof StudioStrings>(
  sections: readonly K[],
  overrides?: ScopedStudioStrings<K>,
): Pick<StudioStrings, K> => {
  const following = followsFormatters(sections);

  return useFoldedStrings(useScopeBase(following), overrides, sections, following);
};

/**
 * The bundle a surface resolves against: the nearest scope, or the provider's own.
 *
 * Of the kind `following` names: the bundle that follows each formatter restated above the
 * surface, or the settled one.
 */
const useScopeBase = (following: boolean): StudioStrings => {
  const provider = useStudioProviderStrings(following);
  const scoped = use(following ? StudioFollowingStringsContext : StudioStringsContext);

  return scoped ?? provider;
};

/**
 * The fold itself, kept stable while the overrides say the same thing.
 *
 * The argument for the cache is written out in full above `useStableBundle`, which does the same
 * job one level up; the difference here is that the BASE belongs to the key. It changes when the
 * provider's language does, and the merge is onto it, so a cache keyed on the overrides alone
 * would keep serving the previous language's words to any surface holding an override.
 *
 * A fold that follows formatters compares one by identity, so its reader is handed the one the
 * latest render states. A settled fold reads two formatters under one key as the same, so it
 * keeps its identity across the renders that restate one.
 */
const useFoldedStrings = <K extends keyof StudioStrings>(
  base: StudioStrings,
  overrides: ScopedStudioStrings<K> | undefined,
  sections: readonly K[],
  following: boolean,
): StudioStrings => {
  const cache = useRef<{
    base: StudioStrings;
    input: ScopedStudioStrings<K>;
    output: StudioStrings;
  } | null>(null);

  if (overrides === undefined) {
    return base;
  }

  const cached = cache.current;
  const same = following ? sameOverrides : sameWording;
  if (cached !== null && cached.base === base && same(cached.input, overrides)) {
    return cached.output;
  }

  // Scoped at RUNTIME as well as in the type. The type is erased, so a host writing JavaScript
  // (or one who widened the prop through a helper) can hand over a section the surface does not
  // read; folding it would put keys into the bundle that travel down the scope and change a
  // sibling the override was never written for.
  const patch: { -readonly [S in keyof StudioStrings]?: PartialDeep<StudioStrings>[S] } = {};
  for (const section of sections) {
    if (Object.hasOwn(overrides, section)) {
      patch[section] = overrides[section];
    }
  }

  const output = Object.keys(patch).length === 0 ? base : mergeSection(base, patch);
  cache.current = { base, input: overrides, output };

  return output;
};
