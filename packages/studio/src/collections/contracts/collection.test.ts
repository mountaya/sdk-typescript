import { describe, expect, it } from "vite-plus/test";

import {
  DESCRIPTION_MAX_LENGTH,
  DISPLAY_NAME_MAX_LENGTH,
  DISPLAY_NAME_MIN_LENGTH,
  descriptionSchema,
  displayNameSchema,
} from "../../edit/rules/draftMetadata.js";
import { collectionFormSchema } from "../rules/collections.js";
import { collectionToolContracts } from "./collection.js";

/**
 * A collection's name and description are held to the one display-name rule and the one
 * description rule of the package. A second spelling of either is a second answer to which name
 * a form accepts and a tool refuses.
 */
describe("a collection's name and description", () => {
  const create = collectionToolContracts["studio.collection.create"].input.shape;
  const update = collectionToolContracts["studio.collection.update"].input.shape;

  it("are the shared schemas themselves, in the tools and in the form", () => {
    expect(create.name).toBe(displayNameSchema);
    expect(update.name.unwrap()).toBe(displayNameSchema);
    expect(collectionFormSchema.shape.name).toBe(displayNameSchema);

    expect(create.description.unwrap()).toBe(descriptionSchema);
    expect(update.description.unwrap().unwrap()).toBe(descriptionSchema);
    expect(collectionFormSchema.shape.description).toBe(descriptionSchema);
  });

  it("publish the bounds those schemas enforce, read from them", () => {
    expect(DISPLAY_NAME_MIN_LENGTH).toBe(displayNameSchema.minLength);
    expect(DISPLAY_NAME_MAX_LENGTH).toBe(displayNameSchema.maxLength);
    expect(DESCRIPTION_MAX_LENGTH).toBe(descriptionSchema.maxLength);
    expect(displayNameSchema.safeParse("x".repeat(DISPLAY_NAME_MIN_LENGTH)).success).toBe(true);
    expect(displayNameSchema.safeParse("x".repeat(DISPLAY_NAME_MIN_LENGTH - 1)).success).toBe(
      false,
    );
  });
});

describe("the collection verbs' inputs", () => {
  it("are spelled in camelCase, as every studio verb's are, and the handler maps them to the wire", () => {
    const create = collectionToolContracts["studio.collection.create"].input;
    const update = collectionToolContracts["studio.collection.update"].input;

    expect(Object.keys(create.shape).sort()).toEqual([
      "description",
      "isPrivate",
      "itineraryId",
      "name",
      "organizationId",
    ]);
    expect(Object.keys(update.shape).sort()).toEqual([
      "collectionId",
      "description",
      "isPrivate",
      "name",
    ]);
    expect(
      create.safeParse({ isPrivate: true, name: "Alps", organizationId: "org-1" }).success,
    ).toBe(true);
  });
});
