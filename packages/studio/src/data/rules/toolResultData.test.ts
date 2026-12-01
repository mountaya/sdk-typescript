import { expect, test } from "vite-plus/test";

import type { ToolResult } from "../../bus/rules/types.js";
import { issuedShareTokenSchema } from "../../share/contracts/shareLink.js";
import { failedCollectionIdsOf, mintedShareToken } from "./toolResultData.js";

const ok = (data: unknown): ToolResult => ({ data, ok: true, summary: "done" });

test("mintedShareToken reads the token out of a successful mint or rotate", () => {
  expect(mintedShareToken(ok({ shareToken: "share_abc" }))).toBe("share_abc");
});

test("mintedShareToken answers null for a failed dispatch that carries data", () => {
  // A refused rotate retires nothing, so the live link must stand. Reading a token off a
  // failure would swap the dialog's URL for one the server never issued.
  const failed = { data: { shareToken: "share_abc" }, ok: false } as unknown as ToolResult;

  expect(mintedShareToken(failed)).toBeNull();
});

test("mintedShareToken answers null rather than undefined for a missing token", () => {
  // The disable answers with no data at all, and the caller branches on null.
  expect(mintedShareToken(ok({}))).toBeNull();
  expect(mintedShareToken(ok(undefined))).toBeNull();
  expect(mintedShareToken(ok(null))).toBeNull();
});

test("mintedShareToken answers null for a wrongly-typed payload instead of throwing", () => {
  // The case an unchecked cast cannot see: it asserts the shape, so a tool that stopped
  // returning the token would render a link with an empty credential in it rather than
  // surfacing as a checked absence here.
  expect(mintedShareToken(ok("share_abc"))).toBeNull();
  expect(mintedShareToken(ok(42))).toBeNull();
  expect(mintedShareToken(ok({ shareToken: 42 }))).toBeNull();
  expect(mintedShareToken(ok({ shareToken: "" }))).toBeNull();
});

test("mintedShareToken reads a token wherever the mint's contract states one, and nowhere else", () => {
  // One statement of a share token: a value the contract refuses is a value the reader does
  // not hand to a dialog, and a value it takes is read as it came.
  for (const shareToken of ["share_abc", " ", "", 42, null, undefined]) {
    const stated = issuedShareTokenSchema.safeParse({ shareToken }).success;

    expect(mintedShareToken(ok({ shareToken })), String(shareToken)).toBe(
      stated ? shareToken : null,
    );
  }

  // The reader takes its slice of a wider answer, where the contract holds the whole of it.
  expect(mintedShareToken(ok({ expiresAt: null, shareToken: "share_abc" }))).toBe("share_abc");
});

test("failedCollectionIdsOf reads the best-effort attach failures a create reports", () => {
  expect(failedCollectionIdsOf(ok({ failedCollectionIds: ["col-a", "col-b"] }))).toEqual([
    "col-a",
    "col-b",
  ]);
});

test("failedCollectionIdsOf answers an empty list where there is nothing to report", () => {
  // Three different absences, one answer: a refused create attached nothing, a create with no
  // chosen collections reports no field, and a malformed payload is not a list of ids. The
  // panels raise a warning per id, so each of the three must produce no warning at all.
  const failed = { data: { failedCollectionIds: ["col-a"] }, ok: false } as unknown as ToolResult;

  expect(failedCollectionIdsOf(failed)).toEqual([]);
  expect(failedCollectionIdsOf(ok({}))).toEqual([]);
  expect(failedCollectionIdsOf(ok({ failedCollectionIds: "col-a" }))).toEqual([]);
});
