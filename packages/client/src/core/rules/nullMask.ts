/**
 * The members a value may leave out that read null.
 *
 * The contract types a member required where every value states it, and nullable where its value
 * may be null, and a member that is both is one whose type a caller reads as `T | null`. A value
 * that leaves it out would hand that caller `undefined`, a value its type does not hold, so such a
 * member left out reads null: in an answer, in a webhook event, in a collaboration frame and in the
 * JSON `decodeRestSchema` decodes. A member the contract types optional is left out as it arrived,
 * and so is every member it does not type at all.
 *
 * Which members of which schema, and of which operation's answer, are required and nullable is the
 * contract's, printed from its model into `nullMasks.gen.ts` by
 * `scripts/generate/generate-null-masks.mjs`, and for a collaboration frame into
 * `events/rules/collabNulls.gen.ts`. This module reads neither, so the feed's entry carries the
 * walk and its own masks without the rest.
 */

/**
 * NullableMask names, in a JSON value, the members that read null where the value leaves them out.
 *
 * An object marks each member it names by that member's own mask: `true` for a member the contract
 * types required and nullable, a mask of what the member holds for one that holds such members
 * itself, and `[true, mask]` for a member that is both. A one-element array marks every element of
 * a list by that element's mask, as a `DateMask` does. `[discriminator, variants]` marks an object
 * of a union by the mask of its variant, the one `variants` names by the value the object holds at
 * `discriminator`: a member that reads null in one variant is no member of another.
 */
export type NullableMask =
  | true
  | { readonly [member: string]: NullableMask }
  | readonly [NullableMask]
  | readonly [true, NullableMask]
  | readonly [string, { readonly [value: string]: NullableMask }];

/** isHolding reports a mask that marks a member both nullable and holding what its second names. */
const isHolding = (mask: NullableMask): mask is readonly [true, NullableMask] =>
  Array.isArray(mask) && mask.length === 2 && mask[0] === true;

/** isVariants reports a mask that reads an object of a union by the variant it names. */
const isVariants = (
  mask: NullableMask,
): mask is readonly [string, { readonly [value: string]: NullableMask }] =>
  Array.isArray(mask) && mask.length === 2 && typeof mask[0] === "string";

/** isListMask reports a mask that marks every element of a list. */
const isListMask = (mask: NullableMask): mask is readonly [NullableMask] =>
  Array.isArray(mask) && mask.length === 1;

/** isMembers reports a value whose members a mask can name: an object that is no list. */
const isMembers = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * withAbsentNulls answers `value` with null at each member `mask` marks required and nullable that
 * it leaves out, at whatever depth the mask reaches, and never writes to `value`.
 *
 * It copies on the way back up, as `decodeRestSchema` copies an instant it decodes: an object or a
 * list is copied, one level, only where something under it was written, and is answered as itself
 * otherwise. So the answer shares with `value` everything that leaves out no such member, and a
 * value that leaves out none is its own answer.
 *
 * A member is left out where the value holds no member of its own by that name. A value whose shape
 * differs from its mask, a list where the mask names members or a string where it names a list, is
 * left as it arrived: a body that disagrees with its declaration in shape is the server's to answer
 * for, as its instants are read.
 *
 * @param value - The parsed JSON.
 * @param mask - The members that read null where they are left out, or undefined for none.
 * @returns The value, with null at each member the mask marks that it leaves out.
 */
export const withAbsentNulls = (value: unknown, mask: NullableMask | undefined): unknown => {
  if (mask === undefined || mask === true || isHolding(mask)) {
    return value;
  }

  if (isListMask(mask)) {
    if (!Array.isArray(value)) {
      return value;
    }

    let copy: unknown[] | undefined;
    for (const [index, element] of value.entries()) {
      const written = withAbsentNulls(element, mask[0]);
      if (written !== element) {
        copy ??= [...value];
        copy[index] = written;
      }
    }

    return copy ?? value;
  }

  if (!isMembers(value)) {
    return value;
  }

  if (isVariants(mask)) {
    const [discriminator, variants] = mask;
    const variant = value[discriminator];

    // A variant the build does not know is read as it arrived, and so is one that holds no member
    // that reads null.
    return typeof variant === "string" && Object.hasOwn(variants, variant)
      ? withAbsentNulls(value, variants[variant])
      : value;
  }

  let copy: Record<string, unknown> | undefined;
  for (const [member, inner] of Object.entries(mask)) {
    if (!Object.hasOwn(value, member)) {
      if (inner === true || isHolding(inner)) {
        copy ??= { ...value };
        copy[member] = null;
      }

      continue;
    }

    const held = value[member];
    const written = withAbsentNulls(held, isHolding(inner) ? inner[1] : inner);
    if (written !== held) {
      copy ??= { ...value };
      copy[member] = written;
    }
  }

  return copy ?? value;
};
