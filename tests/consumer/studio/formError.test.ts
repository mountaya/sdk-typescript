/**
 * The published REST-error mapper, driven by the errors a consumer's client actually throws.
 *
 * `@mountaya/studio` reads a thrown REST failure STRUCTURALLY. It must: the studio takes the
 * client as a peer, and an `instanceof` against a peer class answers false the moment a
 * consumer's bundler resolves two copies of it, which is a studio that shows a generic alert
 * for every 409 and 400 in an application that is otherwise working. So the mapper looks at
 * `status` and `errors` and never at a constructor.
 *
 * That makes its own suite build the envelope by hand, which proves the read is structural and
 * proves nothing at all about whether the REAL errors satisfy it. This is the other half, and
 * it is only assertable from outside both packages: here the client is resolved exactly once,
 * so the genuine classes can be constructed and put through the published mapper. A field
 * renamed on `MountayaApiError` fails here while every test in `@mountaya/studio` stays green.
 * Resolving both packages at once is a property of being a consumer, which is why it belongs
 * here.
 */

import { expect, test } from "vite-plus/test";

import {
  type MountayaApiError,
  MountayaBadRequestError,
  MountayaConflictError,
} from "@mountaya/client";
import { mapRestError, studioStrings } from "@mountaya/studio/strings";

const copy = studioStrings.en.formError;

test("a real conflict error reaches the published mapper's conflict branch", () => {
  const result = mapRestError(new MountayaConflictError("patchCollection: 409", 409, []), {
    copy,
    resource: "organization",
  });

  // The field, not the alert: a conflict is something the reader can fix where they typed it,
  // and putting it in the banner instead is a form that says "something went wrong" over an
  // input that is still highlighted as valid.
  expect(result.fieldError).not.toBeNull();
  expect(result.formError).toBeNull();
});

test("a real envelope's own wording reaches the alert verbatim", () => {
  const error = new MountayaBadRequestError("postOrganization: 400", 400, [
    { message: "Name is taken." },
  ]);

  // The whole result, compared at once: a mapper that put the server's sentence in the right
  // place AND left a stale field error behind would satisfy either half on its own.
  expect(mapRestError(error, { copy, resource: "organization" })).toEqual({
    fieldError: null,
    formError: "Name is taken.",
  });
});

test("the two fields the structural read depends on are the ones the class carries", () => {
  // Named rather than inferred from the two cases above, because those would still pass if the
  // mapper fell through to its generic branch for the wrong reason: a `status` that arrived as
  // a string still compares unequal to every number the mapper switches on. This is the shape
  // contract itself, on an error a consumer actually throws.
  const error: MountayaApiError = new MountayaBadRequestError("postOrganization: 400", 400, [
    { message: "Name is taken." },
  ]);

  expect(typeof error.status).toBe("number");
  expect(Array.isArray(error.errors)).toBe(true);
});
