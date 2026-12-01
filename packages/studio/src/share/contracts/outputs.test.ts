import { describe, expect, it } from "vite-plus/test";

import { holds, type Same } from "../../../test/typeProbes.js";
import { toolNoDataSchema } from "../../bus/contracts/shared.js";
import type { StudioToolOutputs } from "../../bus/contracts/studioTools.js";
import type { ToolResult } from "../../bus/rules/types.js";
import type { FakeStudioBus } from "../../testing/studio.js";
import type { shareToolContracts } from "./share.js";
import { shareLinkToolContracts } from "./shareLink.js";

/**
 * What a share verb ANSWERS, held where it is stated: beside the contracts.
 *
 * Most of this is a conditional-type probe, because the claim is about what a reader compiles
 * against. A probe names the verb and the member it asks about, so a renamed member or a widened
 * schema fails it by name, where a suppression comment would pass for any error on its line.
 * The handler suites beside the handlers dispatch through the checking bus, which is where an
 * answer that leaves its schema is refused.
 */

/** The bus the probes ask about, declared and never built. */
declare const typedBus: FakeStudioBus;

/** Every verb the share topic states a contract for. */
type ShareVerb = keyof typeof shareToolContracts | keyof typeof shareLinkToolContracts;

/** The verbs of the topic that answer data: the two that issue a token. */
type TokenVerb = "studio.shareLink.mint" | "studio.shareLink.rotate";

/** What a dispatch of the mint answers, as a reader holds it. */
type MintAnswer = Awaited<ReturnType<typeof typedBus.dispatch<"studio.shareLink.mint">>>;

describe("what the verbs that issue a share token answer", () => {
  it("types the token as a string, for the mint and for the reset alike", () => {
    expect(holds<Same<MintAnswer, ToolResult<{ shareToken: string }>>>(true)).toBe(true);
    expect(holds<Same<StudioToolOutputs[TokenVerb], { shareToken: string }>>(true)).toBe(true);
  });

  it("refuses a member the schema does not hold", () => {
    type Minted = StudioToolOutputs["studio.shareLink.mint"];

    expect(holds<"shareToken" extends keyof Minted ? true : false>(true)).toBe(true);
    // The wire's spelling stays on the wire, and the link is built by a rule from the token.
    expect(holds<"share_token" extends keyof Minted ? true : false>(false)).toBe(false);
    expect(holds<"url" extends keyof Minted ? true : false>(false)).toBe(false);
  });

  it("lets a reader take the token after `ok` with no narrowing of its own", () => {
    const answer: MintAnswer = {
      data: { shareToken: "share_itinerary" },
      ok: true,
      summary: "Minted the share link for itinerary itin-1.",
    };

    // The read compiles only where `data` is a required member typed by its verb.
    const token: string | null = answer.ok ? answer.data.shareToken : null;

    expect(token).toBe("share_itinerary");
  });

  it("holds the answer to the token and no other member", () => {
    const { output } = shareLinkToolContracts["studio.shareLink.mint"];

    expect(output.safeParse({ shareToken: "share_itinerary" }).success).toBe(true);
    expect(output.safeParse({}).success).toBe(false);
    expect(output.safeParse({ shareToken: null }).success).toBe(false);
    // A link built from an empty token opens nothing, so an answer that holds one is no answer.
    expect(output.safeParse({ shareToken: "" }).success).toBe(false);
    expect(output.safeParse({ share_token: "share_itinerary", shareToken: "x" }).success).toBe(
      false,
    );
    expect(shareLinkToolContracts["studio.shareLink.rotate"].output).toBe(output);
  });
});

describe("what every other share verb answers", () => {
  it("is no data: a reader that reaches for `data` reads undefined", () => {
    type NoDataVerb = Exclude<ShareVerb, TokenVerb>;
    type Answer = Awaited<ReturnType<typeof typedBus.dispatch<"studio.shareLink.disable">>>;

    // One verb left unstated would widen the union to `unknown`.
    expect(holds<Same<StudioToolOutputs[NoDataVerb], undefined>>(true)).toBe(true);
    expect(holds<Same<Answer, ToolResult<undefined>>>(true)).toBe(true);
    expect(holds<Same<Extract<Answer, { ok: true }>["data"], undefined>>(true)).toBe(true);
    expect(shareLinkToolContracts["studio.shareLink.disable"].output).toBe(toolNoDataSchema);
  });
});
