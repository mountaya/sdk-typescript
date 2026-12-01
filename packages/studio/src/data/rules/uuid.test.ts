import { expect, test } from "vite-plus/test";

import { hasUuidShape } from "./uuid.js";

test("an id written as a UUID has the shape, in either case and of any version", () => {
  for (const value of [
    "6f1c2a34-9b7e-4c1d-8f20-1a2b3c4d5e6f",
    "6F1C2A34-9B7E-4C1D-8F20-1A2B3C4D5E6F",
    // Version 7, and a variant RFC 4122 does not name: the shape reads neither.
    "0190b5a4-7c3e-7d21-9f10-2b3c4d5e6f70",
    "0190b5a4-7c3e-1d21-0f10-2b3c4d5e6f70",
    "00000000-0000-0000-0000-000000000000",
  ]) {
    expect(hasUuidShape(value), value).toBe(true);
  }
});

test("a value that was never an id has no such shape", () => {
  for (const value of [
    "",
    "42",
    "professional-trail",
    "PROFESSIONAL_TRAIL",
    // A group short, a digit short, a digit that is not hexadecimal, and no hyphens.
    "6f1c2a34-9b7e-4c1d-8f20",
    "6f1c2a34-9b7e-4c1d-8f20-1a2b3c4d5e6",
    "6f1c2a34-9b7e-4c1d-8f20-1a2b3c4d5e6g",
    "6f1c2a349b7e4c1d8f201a2b3c4d5e6f",
  ]) {
    expect(hasUuidShape(value), value).toBe(false);
  }
});

test("the whole value is the id: nothing may lead or trail it", () => {
  expect(hasUuidShape(" 6f1c2a34-9b7e-4c1d-8f20-1a2b3c4d5e6f")).toBe(false);
  expect(hasUuidShape("6f1c2a34-9b7e-4c1d-8f20-1a2b3c4d5e6f\n")).toBe(false);
  expect(hasUuidShape("zone:6f1c2a34-9b7e-4c1d-8f20-1a2b3c4d5e6f")).toBe(false);
});
