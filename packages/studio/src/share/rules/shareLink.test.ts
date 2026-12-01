import { describe, expect, it } from "vite-plus/test";

import type { ToolErrorCode, ToolFailure, ToolResult } from "../../bus/rules/types.js";
import { defaultStudioScope } from "../../viewer/rules/scope.js";
import {
  isRetryableShareLinkFailure,
  isShareLinkDisableSettled,
  type ShareLinkActions,
  type ShareLinkScope,
  type ShareLinkScopeInput,
  shareLinkActions,
  shareLinkScope,
  tokenlessAnswerRefusal,
} from "./shareLink.js";

/** refusal builds a failed result, classified when a code is given. */
const refusal = (code?: ToolErrorCode): ToolFailure => ({ code, error: "refused", ok: false });

describe("isRetryableShareLinkFailure", () => {
  it.each<ToolErrorCode>([
    "capability-denied",
    "forbidden",
    "limit-reached",
    "not-found",
    "upgrade-required",
  ])("withholds the retry for %s, which a second attempt meets again", (code) => {
    expect(isRetryableShareLinkFailure(refusal(code))).toBe(false);
  });

  it.each<ToolErrorCode>(["internal", "no-api", "rate-limited", "timeout"])(
    "keeps the retry for %s, which a second attempt can clear",
    (code) => {
      expect(isRetryableShareLinkFailure(refusal(code))).toBe(true);
    },
  );

  it("keeps the retry for a failure that carries no code", () => {
    expect(isRetryableShareLinkFailure(refusal())).toBe(true);
  });
});

describe("tokenlessAnswerRefusal", () => {
  it.each([
    [
      "mint",
      "mint share link: the answer holds no share token, so there is no link to show. Mint again.",
    ],
    [
      "read",
      "read share link: the answer holds no share token, so there is no link to show. Read it again.",
    ],
    [
      "rotate",
      "rotate share link: the answer holds no share token. The link it retired may no longer open: read it again to see the link that stands.",
    ],
  ] as const)("names the verb and the next step for a %s, and keeps the retry", (verb, error) => {
    const failure = tokenlessAnswerRefusal(verb);

    expect(failure).toEqual({ code: "internal", error, ok: false });
    expect(isRetryableShareLinkFailure(failure)).toBe(true);
  });
});

describe("isShareLinkDisableSettled", () => {
  const done: ToolResult = { ok: true, summary: "Disabled." };

  it.each<[string, ToolResult, ShareLinkScope, boolean]>([
    ["a disable that ran", done, "organization", true],
    ["a disable that ran on a personal resource", done, "personal", true],
    ["no link found on a personal resource", refusal("not-found"), "personal", true],
    ["no link found on an organization's resource", refusal("not-found"), "organization", false],
    ["no link found while the scope is unanswered", refusal("not-found"), "pending", false],
    ["a refusal on a personal resource", refusal("forbidden"), "personal", false],
    ["an unclassified failure on a personal resource", refusal(), "personal", false],
  ])("%s", (_case, result, scope, settled) => {
    expect(isShareLinkDisableSettled(result, scope)).toBe(settled);
  });
});

describe("shareLinkScope", () => {
  const ROOT_ORGANIZATION_ID = "org-root";
  const { isPersonalScope } = defaultStudioScope;
  /** A host whose own data names a shared root organization as the reader's personal scope. */
  const rooted = (organizationId: string | null | undefined): boolean =>
    isPersonalScope(organizationId) || organizationId === ROOT_ORGANIZATION_ID;

  it.each<[string, ShareLinkScopeInput, ShareLinkScope]>([
    [
      "a record still loading leaves the scope unanswered",
      { failed: false, isPersonalScope, record: undefined },
      "pending",
    ],
    [
      "a record whose read failed leaves the question to the API",
      { failed: true, isPersonalScope, record: undefined },
      "organization",
    ],
    [
      "a record an organization owns can hold a link",
      { failed: false, isPersonalScope, record: { organization_id: "org-1" } },
      "organization",
    ],
    [
      "a record no organization owns cannot",
      { failed: false, isPersonalScope, record: { organization_id: null } },
      "personal",
    ],
    [
      "a record that names no owner at all cannot",
      { failed: false, isPersonalScope, record: {} },
      "personal",
    ],
    [
      "a record owned by what the host calls the reader's own scope cannot",
      { failed: false, isPersonalScope: rooted, record: { organization_id: ROOT_ORGANIZATION_ID } },
      "personal",
    ],
    [
      "an owner still blank, as a form holds it, cannot",
      { failed: false, isPersonalScope, record: { organization_id: "" } },
      "personal",
    ],
    [
      "a record that loaded answers whatever an earlier read did",
      { failed: true, isPersonalScope, record: { organization_id: null } },
      "personal",
    ],
  ])("%s", (_case, input, scope) => {
    expect(shareLinkScope(input)).toBe(scope);
  });
});

describe("shareLinkActions", () => {
  it.each<[string, Parameters<typeof shareLinkActions>[0], ShareLinkActions]>([
    [
      "a manager holding a link may reset and disable it",
      { canManage: true, scope: "organization", token: "share_1" },
      { disable: "ready", rotate: "ready" },
    ],
    [
      "nobody acts on a link that is not there yet",
      { canManage: true, scope: "organization", token: null },
      { disable: "waiting", rotate: "waiting" },
    ],
    [
      "a viewer without the edit grant is refused both, with no link to wait for",
      { canManage: false, scope: "organization", token: null },
      { disable: "denied", rotate: "denied" },
    ],
    [
      "a viewer without the edit grant is refused both, a link handed over included",
      { canManage: false, scope: "organization", token: "share_1" },
      { disable: "denied", rotate: "denied" },
    ],
    [
      "an unanswered scope waits, whatever the capability reads while its record loads",
      { canManage: true, scope: "pending", token: null },
      { disable: "waiting", rotate: "waiting" },
    ],
    [
      "an unanswered scope states no refusal while there is no link",
      { canManage: false, scope: "pending", token: null },
      { disable: "waiting", rotate: "waiting" },
    ],
    [
      "a personal resource keeps Disable alone, with no token to wait on",
      { canManage: true, scope: "personal", token: null },
      { disable: "ready", rotate: "unavailable" },
    ],
    [
      "a personal resource refuses Disable to a viewer who may not manage it",
      { canManage: false, scope: "personal", token: null },
      { disable: "denied", rotate: "unavailable" },
    ],
    [
      "a personal resource offers no reset even with a token held",
      { canManage: true, scope: "personal", token: "share_1" },
      { disable: "ready", rotate: "unavailable" },
    ],
  ])("%s", (_case, input, actions) => {
    expect(shareLinkActions(input)).toEqual(actions);
  });
});
