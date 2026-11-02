/**
 * What a host may put where the studio draws its own brand.
 *
 * `StudioHeader` renders the Mountaya lockup by default (a mark, the word "Mountaya", and
 * "Map Studio" under it), and this is the shape that replaces it. Two forms rather than one,
 * because the two consumers asking are asking different questions: a product with a lockup of
 * its own already has the markup and wants it rendered, and a product that has a name and a
 * logo and no opinion about type wants the studio's treatment with its own words in it.
 *
 * Which is why the union is a `ReactNode` OR an object rather than a node alone. A node-only
 * seam would make every consumer of the second kind reproduce the package's own stack (a mark
 * beside a two-line column, at the weights and the rhythm this package picked), and the first
 * time the studio's chrome moves, every one of those copies stays where it was.
 */

import { isValidElement, type ReactNode } from "react";

/**
 * A brand stated as its parts, for a host that wants the studio's own treatment of them.
 *
 * `title` is required and the other two are not, which is the shape of the thing: a product has
 * a name, and the mark and the second line are both things a product may or may not have. The
 * default lockup is exactly one of these (the Mountaya mark, "Mountaya", "Map Studio"), so the
 * override and the default are the same component rendering the same stack, and there is no
 * second layout for a consumer to fall out of step with.
 */
export interface StudioHeaderBrand {
  /** The dimmed second line under the title. Omitted, the title stands alone. */
  readonly baseline?: string | undefined;
  /** The mark beside the title: a logo, a monogram, a glyph. Omitted, the title stands alone. */
  readonly icon?: ReactNode;
  /** The name this studio is published under, in the package's own wordmark treatment. */
  readonly title: string;
}

/**
 * What a host sets on `appearance.header`, and what {@link useStudioHeader} answers.
 *
 * `null` is a MEANING here rather than an absence: it hides the header entirely, for a host
 * whose own chrome already says whose studio this is. "Not configured" is `undefined`, which is
 * what keeps the two apart: a seam that spelled both `null` would make "no header" and "the
 * Mountaya header" the same value.
 */
export type StudioHeaderOverride = ReactNode | StudioHeaderBrand;

/**
 * isStudioHeaderBrand narrows an override to the composed form.
 *
 * The one thing this union costs, and it has to be a RUNTIME check: `ReactNode` admits objects
 * (an element, a portal, an array, a promise), so there is no discriminant to switch on and no
 * way for the type system to tell a brand from a node a host built.
 *
 * So it asks what each of those is not. Not a valid element and not a portal (`isValidElement`
 * answers for both), not an array or any other iterable, not a promise: every one of them
 * would otherwise satisfy "an object carrying a `title`" if a host happened to hang one on it.
 * What is left is an object with a string `title`, which is this interface and nothing else
 * React can render.
 *
 * @returns True when `header` is a {@link StudioHeaderBrand}.
 */
export const isStudioHeaderBrand = (header: StudioHeaderOverride): header is StudioHeaderBrand =>
  typeof header === "object" &&
  header !== null &&
  !isValidElement(header) &&
  !(Symbol.iterator in header) &&
  !("then" in header) &&
  "title" in header &&
  typeof header.title === "string";
