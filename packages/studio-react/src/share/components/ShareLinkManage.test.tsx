// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { ShareLinkTarget, StudioToolContext, ToolResult } from "@mountaya/studio";
import { ShareLinkEngine, type ShareLinkReadResult } from "@mountaya/studio/engines";

import { recordCommits } from "../../../test/commitFrames.js";
import { StudioNotifyProvider } from "../../headless/providers/notify.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { ShareLinkManage, type ShareLinkManageProps } from "./ShareLinkManage.js";

// The vitest config sets `globals: false`, so cleanup is registered here.
afterEach(cleanup);

// Mantine's Modal reads matchMedia and the copyable link row reads ResizeObserver;
// happy-dom omits both, so stub them so the dialog renders.
beforeEach(() => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matches: false,
      media: query,
      onchange: null,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    })),
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      disconnect() {}
      observe() {}
      unobserve() {}
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  dispatch.mockClear();
  read.mockClear();
  frames.length = 0;
  readResult.current = { ok: true, token: "share_minted" };
  mintResult.current = { data: { shareToken: "share_minted" }, ok: true, summary: "" };
  disableResult.current = { ok: true, summary: "" };
  rotateResult.current = { data: { shareToken: "share_rotated" }, ok: true, summary: "" };
});

/** readResult is what the read on open answers: the link set, `null` for none, or a refusal. */
const readResult = vi.hoisted(
  () =>
    ({ current: { ok: true, token: "share_minted" } }) as {
      current: ShareLinkReadResult;
    },
);

/**
 * read stands in for the studio's read of a share link, the one the shell hands its engine: it
 * records the context and the target it is asked about, and answers what the case set.
 */
const read = vi.hoisted(() =>
  vi.fn(
    async (_context: StudioToolContext, _target: ShareLinkTarget): Promise<ShareLinkReadResult> =>
      readResult.current,
  ),
);

vi.mock("@mountaya/studio/handlers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/studio/handlers")>()),
  readShareLink: read,
}));

/** mintResult is what the bus answers this shell's Create with. */
const mintResult = vi.hoisted(
  () =>
    ({ current: { data: { shareToken: "share_minted" }, ok: true, summary: "" } }) as {
      current: ToolResult;
    },
);

/** disableResult is what the bus answers the shell's Disable with. */
const disableResult = vi.hoisted(() => ({ current: { ok: true, summary: "" } as ToolResult }));

/** rotateResult is what the bus answers the shell's Reset with. */
const rotateResult = vi.hoisted(
  () =>
    ({ current: { data: { shareToken: "share_rotated" }, ok: true, summary: "" } }) as {
      current: ToolResult;
    },
);

/**
 * dispatch stands in for the studio's own: it records the verb, its payload and the options the
 * shell hands over, and answers each verb with the result a case set for it.
 */
const dispatch = vi.hoisted(() =>
  vi.fn(
    async (
      name: string,
      _input: unknown,
      _options?: { readonly context?: StudioToolContext },
    ): Promise<ToolResult> => {
      if (name === "studio.shareLink.mint") {
        return mintResult.current;
      }

      return name === "studio.shareLink.disable" ? disableResult.current : rotateResult.current;
    },
  ),
);

/**
 * notify stands in for the host's toasts. A finished Disable reports through it rather than
 * through the dialog, which closes, so a test reads the sentence a reader is left with there.
 */
const notify = { error: vi.fn(), success: vi.fn(), warning: vi.fn() };

/**
 * The tool context the shell's engine layers its own confirmation over. It reaches this through
 * the studio provider rather than a module stub, which is what makes the layering real: the
 * engine layers THIS object and hands the result back on the dispatch, so a harness stubbing the
 * read would be asserting against its own stand-in.
 */
const toolContext = {
  api: { config: { baseUrl: "https://api.test" } },
  confirm: async () => true,
} as unknown as StudioToolContext;

vi.mock("../../headless/hooks/useStudioDispatch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useStudioDispatch.js")>()),
  // The studio's own dispatch, which is what every surface here reaches for: the published
  // hook over the provider's bus, so the spy records the verb, its payload and the context the
  // shell's engine layered. The context read is deliberately NOT stubbed beside it: the engine
  // layers its own confirmation over the studio's context and hands the result back on the
  // dispatch, so a stand-in there would be asserting on itself.
  useStudioDispatch: () => ({ dispatch, pending: false }),
}));
/**
 * onError is the shell's failure seam: it hands the structured failure back to the
 * caller and renders the sentence the caller returns. The stub echoes the code so a
 * test can prove the classification reached the caller at all, rather than being
 * collapsed to null the way mintedShareToken collapses everything.
 */
const onError = vi.fn((result: Extract<ToolResult, { ok: false }>) => `refused: ${result.code}`);

const onClose = vi.fn();
const onToken = vi.fn();

/** The collection every case shares, unless it names another target. */
const collection: ShareLinkTarget = { id: "col-1", kind: "collection" };

/** The link `shellTree` hands the shell, whatever token it is rendered with. */
const SHELL_LINK = "https://app.test/studio/share?collection_id=col-1&share_token=share_minted";

/** Frame is what the dialog shows in one commit, read before that commit's effects run. */
interface Frame {
  /** The text of the body's alert, empty when there is none. */
  readonly alert: string;
  /** The text of the polite live region. */
  readonly announced: string;
  /** The link the body offers to copy, empty when it shows none. */
  readonly link: string;
  /** Whether a control spins. */
  readonly spinning: boolean;
  /** The id of the target the commit was rendered for. */
  readonly target: string;
}

/**
 * What the dialog shows in each commit a caller's render produces, read by the shared probe
 * (`test/commitFrames.tsx`): the frame a re-render records is the one that carried the new props
 * over the snapshot the engine held for the previous ones.
 */
const dialogCommits = recordCommits(
  ({ target }: { target: ShareLinkTarget }): Frame => ({
    alert: document.querySelector("[role='alert']")?.textContent ?? "",
    announced: document.querySelector("[aria-live='polite']")?.textContent ?? "",
    link: document.querySelector("input")?.value ?? "",
    spinning: document.querySelector("button[data-loading]") !== null,
    target: target.id,
  }),
);

/** Every frame a caller's render has produced since the last case. */
const frames = dialogCommits.frames;

/** ShellOptions are the props a test varies; everything else is one collection's dialog. */
interface ShellOptions {
  canManage?: boolean;
  onError?: ShareLinkManageProps["onError"];
  onToken?: ShareLinkManageProps["onToken"];
  refusalNote?: ShareLinkManageProps["refusalNote"];
  scope?: ShareLinkManageProps["scope"];
  target?: ShareLinkTarget;
  token?: string | null;
}

/**
 * shellTree builds the shell with a resolved token by default, so a capability test
 * exercises the "there IS a link" branch rather than the pre-read one. It is separate from
 * the render so a test can hand the same tree a later answer through `rerender`.
 */
const shellTree = ({
  canManage = true,
  onError: wordError = onError,
  onToken: liftToken = onToken,
  refusalNote,
  scope,
  target = collection,
  token = "share_minted",
}: ShellOptions = {}) => (
  <MantineProvider env="test">
    <StudioNotifyProvider notify={notify}>
      <StudioProvider data={{ context: toolContext }}>
        <ShareLinkManage
          canManage={canManage}
          description={
            <>
              Weekend rides
              <dialogCommits.Probe target={target} />
            </>
          }
          link={SHELL_LINK}
          note="What this link hands over"
          onClose={onClose}
          onError={wordError}
          onToken={liftToken}
          refusalNote={refusalNote}
          scope={scope}
          target={target}
          title="Share collection"
          token={token}
        />
      </StudioProvider>
    </StudioNotifyProvider>
  </MantineProvider>
);

/**
 * renderShell mounts the shell. `reactStrictMode` is the root-level StrictMode, the one that
 * replays effects: a StrictMode element further down doubles the render and never the effect.
 */
const renderShell = (options: ShellOptions = {}, reactStrictMode = false) =>
  render(shellTree(options), { reactStrictMode });

beforeEach(() => {
  onError.mockClear();
  onClose.mockClear();
  onToken.mockClear();
  notify.error.mockClear();
  notify.success.mockClear();
  notify.warning.mockClear();
});

/** readCalls are the reads the shell has sent, each with the context and the target it named. */
const readCalls = () => read.mock.calls;

/** mintCalls are the creates the shell has sent. */
const mintCalls = () => dispatch.mock.calls.filter(([name]) => name === "studio.shareLink.mint");

/**
 * liveRegion reads the dialog's polite status line. The dialog renders through a
 * portal, so it is queried off the document rather than the render container.
 */
const liveRegion = () => document.querySelector("[aria-live='polite']");

/**
 * holdNextRead keeps the next read the shell sends in flight, and returns what answers it, so a
 * case decides what the dialog shows while the read is out.
 */
const holdNextRead = (): ((result: ShareLinkReadResult) => void) => {
  let finish: (result: ShareLinkReadResult) => void = () => undefined;
  read.mockImplementationOnce(
    () =>
      new Promise<ShareLinkReadResult>((resolve) => {
        finish = resolve;
      }),
  );

  return (result) => finish(result);
};

/**
 * holdNextDispatch keeps the next tool the shell runs in flight, and returns what answers it, so
 * a case decides what the dialog shows while the request is out.
 */
const holdNextDispatch = (): ((result: ToolResult) => void) => {
  let finish: (result: ToolResult) => void = () => undefined;
  dispatch.mockImplementationOnce(
    () =>
      new Promise<ToolResult>((resolve) => {
        finish = resolve;
      }),
  );

  return (result) => finish(result);
};

/** settled lets every answer a case has just given reach the dialog, and React render it. */
const settled = () =>
  act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });

test("reads the link exactly once on open, and writes nothing", async () => {
  // Opening the dialog hands no link out: the read sets nothing, and no verb is dispatched.
  renderShell({ token: null });

  await waitFor(() => expect(onToken).toHaveBeenCalledWith("share_minted"));
  expect(readCalls()).toEqual([[toolContext, collection]]);
  expect(dispatch).not.toHaveBeenCalled();
});

test("a token the caller already holds shows its link before the read answers", () => {
  // The read on open is still out, and the dialog is whole from its first frame: the link the
  // caller built from the token it holds, and both controls live.
  holdNextRead();

  renderShell({ token: "share_minted" });

  screen.getByDisplayValue(SHELL_LINK);
  expect(document.querySelector(".mantine-Skeleton-root")).toBeNull();
  expect((screen.getByRole("button", { name: "Reset link" }) as HTMLButtonElement).disabled).toBe(
    false,
  );
  expect(readCalls()).toHaveLength(1);
});

test("the read on open hands the caller the token it answers with, held already or not", async () => {
  // The caller holds this very token. It is told all the same: the shell hands over what each
  // read answers, and a caller that compares has nothing to do.
  renderShell({ token: "share_minted" });

  await waitFor(() => expect(onToken).toHaveBeenCalledWith("share_minted"));
  await settled();
  expect(onToken).toHaveBeenCalledTimes(1);
});

test("an answer that changes nothing of the link hands the caller no token", async () => {
  // The capability moves after the read. The engine's answer moves, and its link does not.
  const view = renderShell({ canManage: true });
  await waitFor(() => expect(onToken).toHaveBeenCalledTimes(1));

  view.rerender(shellTree({ canManage: false }));
  await settled();
  view.rerender(shellTree({ canManage: true }));
  await settled();

  expect((screen.getByRole("button", { name: "Reset link" }) as HTMLButtonElement).disabled).toBe(
    false,
  );
  expect(onToken).toHaveBeenCalledTimes(1);
});

test("a callback replaced between renders is the one the token is handed to", async () => {
  const answer = holdNextRead();
  const view = renderShell({ token: null });
  const replacement = vi.fn();
  view.rerender(shellTree({ onToken: replacement, token: null }));

  answer(readResult.current);

  await waitFor(() => expect(replacement).toHaveBeenCalledWith("share_minted"));
  expect(onToken).not.toHaveBeenCalled();
});

test("React's double mount parks and resumes the engine, and one read is sent", async () => {
  // StrictMode mounts, unmounts and mounts every effect again. The subscription is the engine's
  // lifecycle, so it is set up twice, and the engine joins the read already in flight where a
  // second one would be a second request for the same link.
  const subscribe = vi.spyOn(ShareLinkEngine.prototype, "subscribe");

  renderShell({ token: null }, true);

  await waitFor(() => expect(onToken).toHaveBeenCalledWith("share_minted"));
  expect(subscribe).toHaveBeenCalledTimes(2);
  expect(readCalls()).toHaveLength(1);
});

test("subscribes its engine once across re-renders", async () => {
  // A fresh subscribe per render would park and resume the engine on every one.
  const subscribe = vi.spyOn(ShareLinkEngine.prototype, "subscribe");
  const view = renderShell({ token: null });

  for (let rendered = 0; rendered < 5; rendered += 1) {
    view.rerender(shellTree({ token: null }));
  }

  await waitFor(() => expect(onToken).toHaveBeenCalledWith("share_minted"));
  expect(subscribe).toHaveBeenCalledTimes(1);
  expect(readCalls()).toHaveLength(1);
});

test("a server render reads nothing and does not throw", () => {
  // Nothing subscribes on a server and no effect runs, so the engine is read and never resumed.
  expect(() => renderToString(shellTree({ token: null }))).not.toThrow();
  expect(readCalls()).toHaveLength(0);
});

test("a render that carries another target shows nothing of the previous one's refusal", async () => {
  // The engine is configured after the render, so the render that carries the new target still
  // reads the previous target's snapshot. It answers for its own props: no reason is resolved
  // for any resource but the one the dialog names, and that one's link is read.
  readResult.current = { code: "forbidden", error: "read share link col-1: 403", ok: false };
  const view = renderShell({ token: null });
  await screen.findByText("refused: forbidden");

  onError.mockClear();
  frames.length = 0;
  readResult.current = { ok: true, token: "share_other" };
  view.rerender(shellTree({ target: { id: "col-2", kind: "collection" }, token: null }));

  expect(frames).toEqual([
    { alert: "", announced: "", link: "", spinning: false, target: "col-2" },
  ]);
  await waitFor(() => expect(onToken).toHaveBeenCalledWith("share_other"));
  expect(onError).not.toHaveBeenCalled();
  expect(screen.queryByText("refused: forbidden")).toBeNull();
  expect(readCalls().map(([, input]) => input)).toEqual([
    { id: "col-1", kind: "collection" },
    { id: "col-2", kind: "collection" },
  ]);
});

test("a render that carries another target shows nothing of the previous one's link", async () => {
  // The previous target's link was announced and its reset is still running, and the caller
  // still holds its token. None of it is the new target's: no link built from the two, no
  // control that spins, and nothing for the live region to say yet.
  let finish: (result: ToolResult) => void = () => undefined;
  dispatch.mockImplementationOnce(async (_name, input, options) => {
    await options?.context?.confirm?.({ description: "", input, name: "studio.shareLink.rotate" });

    return new Promise<ToolResult>((resolve) => {
      finish = resolve;
    });
  });
  const view = renderShell();
  await waitFor(() => expect(liveRegion()?.textContent).toBe("The share link is ready to copy."));
  const reset = screen.getByRole("button", { name: "Reset link" });
  reset.click();
  await waitFor(() => expect(reset.hasAttribute("data-loading")).toBe(true));

  frames.length = 0;
  readResult.current = { ok: true, token: "share_other" };
  view.rerender(shellTree({ target: { id: "col-2", kind: "collection" } }));

  expect(frames).toEqual([
    { alert: "", announced: "", link: "", spinning: false, target: "col-2" },
  ]);
  await waitFor(() => expect(onToken).toHaveBeenCalledWith("share_other"));

  // The previous target's reset answers at last, and its token is nobody's here.
  finish(rotateResult.current);
  await settled();

  expect(onToken).not.toHaveBeenCalledWith("share_rotated");
  expect(reset.hasAttribute("data-loading")).toBe(false);
  expect(liveRegion()?.textContent).toBe("The share link is ready to copy.");
});

test("a viewer gets the management pair present-but-disabled, not a shorter footer", async () => {
  renderShell({ canManage: false });

  const reset = await screen.findByRole("button", { name: /Reset link/ });
  const disable = screen.getByRole("button", { name: /Disable link/ });

  // Both inputs that would fill the footer's secondary slot resolve asynchronously, so
  // withholding the pair would move the whole action row a beat after the dialog opens.
  // Rendering it disabled keeps the dialog the shape of its full-capability form from
  // the first frame, which is also what the footer contract asks of a dialog whose
  // actions are withheld by capability.
  expect((reset as HTMLButtonElement).disabled).toBe(true);
  expect((disable as HTMLButtonElement).disabled).toBe(true);
  // And no dismissal beside them. The corner X is this dialog's one way out, so the
  // action row holds the things that DO something and nothing that merely closes.
  expect(screen.queryByRole("button", { name: "Done" })).toBeNull();
});

test("the denial reason rides inside each disabled control, not only in a tooltip", async () => {
  renderShell({ canManage: false });

  const reset = await screen.findByRole("button", { name: /Reset link/ });
  const disable = screen.getByRole("button", { name: /Disable link/ });

  // A disabled button is dropped from the tab order and a Tooltip only exists under a
  // pointer, so a keyboard or screen-reader viewer would meet two dead controls and no reason.
  // A disabled button is still IN the accessibility tree, so the sentence goes there.
  expect(reset.textContent).toContain("Sharing, resetting or disabling this link");
  expect(disable.textContent).toContain("Sharing, resetting or disabling this link");
});

test("no denial text while the record that answers the grant is loading", async () => {
  // canManage is false here because it is false for EVERYONE while the record that
  // answers it is still loading, which the caller states as a pending scope. Reading that as
  // a refusal would announce the write-role rule to the collection's own author during every
  // open. "Not yet" is not "not allowed", so the reason waits for the record.
  renderShell({ canManage: false, scope: "pending", token: null });

  const reset = await screen.findByRole("button", { name: /Reset link/ });
  const disable = screen.getByRole("button", { name: /Disable link/ });

  expect(reset.textContent).not.toContain("Sharing, resetting or disabling this link");
  expect(disable.textContent).not.toContain("Sharing, resetting or disabling this link");

  // Still disabled, though: there is nothing to reset or disable yet.
  expect((reset as HTMLButtonElement).disabled).toBe(true);
  expect((disable as HTMLButtonElement).disabled).toBe(true);
});

test("a viewer without the edit grant is sent no read, and reads the rule in place of the link", async () => {
  // Reading takes the same grant as a create, a reset and a disable, so the dialog asks for no
  // link the API would refuse, and states the rule where the link would be.
  renderShell({ canManage: false, token: null });

  expect(
    await screen.findByText(
      "Sharing, resetting or disabling this link needs a write role in the organization that owns it.",
      { selector: ".mantine-Alert-message, .mantine-Alert-message *" },
    ),
  ).toBeTruthy();
  expect(readCalls()).toHaveLength(0);
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(document.querySelector(".mantine-Skeleton-root")).toBeNull();

  const disable = screen.getByRole("button", { name: /Disable link/ });
  expect((disable as HTMLButtonElement).disabled).toBe(true);
  expect(disable.textContent).toContain("Sharing, resetting or disabling this link");
});

test("a caller's refusal note stands in place of the rule", async () => {
  // A caller whose record failed to load answers no grant, and the rule may not be why.
  renderShell({ canManage: false, refusalNote: "The record could not be read.", token: null });

  expect(await screen.findByText("The record could not be read.")).toBeTruthy();
  expect(readCalls()).toHaveLength(0);
});

test("a grant that lands sends the read the dialog held", async () => {
  const { rerender } = renderShell({ canManage: false, token: null });
  await settled();
  expect(readCalls()).toHaveLength(0);

  rerender(shellTree({ canManage: true, token: null }));
  await settled();

  expect(readCalls()).toHaveLength(1);
});

test("a manager's controls carry no denial text at all", async () => {
  renderShell({ canManage: true });

  const reset = await screen.findByRole("button", { name: "Reset link" });

  // The reason exists only where there is something to explain: announcing the
  // write-role rule to someone who holds it is noise in their accessible name.
  expect(reset.textContent).not.toContain("Sharing, resetting or disabling this link");
  expect((reset as HTMLButtonElement).disabled).toBe(false);
});

test("a refused read renders the caller's sentence and withholds the retry", async () => {
  readResult.current = { code: "forbidden", error: "read share link col-1: 403", ok: false };

  renderShell({ token: null });

  // The structured failure reaches the caller, which is the whole point of the REST
  // fetchers throwing a MountayaForbiddenError: collapsed to null it would render as a
  // generic line over a retry that can never succeed.
  await screen.findByText("refused: forbidden");
  expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: "forbidden" }));
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  expect(onToken).not.toHaveBeenCalled();
});

test.each([
  ["a plain root", false],
  ["React's StrictMode", true],
] as const)(
  "the caller words a refused read once under %s, however often the dialog renders",
  async (_root, reactStrictMode) => {
    // `onError` is asked when the refusal lands, so a caller that also reports the failure
    // reports it once.
    readResult.current = { code: "forbidden", error: "read share link col-1: 403", ok: false };
    const view = renderShell({ token: null }, reactStrictMode);
    await screen.findByText("refused: forbidden");

    for (let rendered = 0; rendered < 5; rendered += 1) {
      view.rerender(shellTree({ token: null }));
    }

    screen.getByText("refused: forbidden");
    expect(onError).toHaveBeenCalledTimes(1);

    // A scope that turns moves the engine's answer, and the refusal it holds is the one already
    // worded.
    view.rerender(shellTree({ scope: "personal", token: null }));
    await settled();

    expect(onError).toHaveBeenCalledTimes(1);
  },
);

test("a retry that is refused again is worded again", async () => {
  // Each refused read is its own question to the caller, the same answer twice included.
  readResult.current = { code: "timeout", error: "read share link col-1: 504", ok: false };
  renderShell({ token: null });

  (await screen.findByRole("button", { name: "Try again" })).click();

  await waitFor(() => expect(onError).toHaveBeenCalledTimes(2));
  await screen.findByText("refused: timeout");
  expect(readCalls()).toHaveLength(2);
});

test("an onError replaced between renders is the one that words the refusal", async () => {
  const answer = holdNextRead();
  const view = renderShell({ token: null });
  view.rerender(shellTree({ onError: () => "worded by the replacement", token: null }));

  answer({ code: "forbidden", error: "read share link col-1: 403", ok: false });

  await screen.findByText("worded by the replacement");
  expect(onError).not.toHaveBeenCalled();
});

test("a fault keeps the retry, and pressing it reads again", async () => {
  readResult.current = { code: "timeout", error: "read share link col-1: 504", ok: false };

  renderShell({ token: null });

  const retry = await screen.findByRole("button", { name: "Try again" });
  expect(readCalls()).toHaveLength(1);

  readResult.current = { ok: true, token: "share_second" };
  retry.click();

  // A timeout is an interruption rather than an answer, so a second attempt is a
  // different attempt, unlike the 403 above, where it would be the identical request.
  await waitFor(() => expect(onToken).toHaveBeenCalledWith("share_second"));
  expect(readCalls()).toHaveLength(2);
});

test("the link that lands is announced through a polite live region", async () => {
  // The read resolves on its own, swapping a placeholder for a URL. Nothing about that swap is announced, so without a live
  // region a screen-reader user waits on a dialog that never says it is ready.
  renderShell({ token: null });

  await waitFor(() => expect(liveRegion()?.textContent).toBe("The share link is ready to copy."));
});

test("a refused read leaves the live region silent, and the region is there anyway", async () => {
  // The refusal announces itself through the Alert's implicit role="alert", so the
  // status line stays empty rather than saying the same thing twice. It is still
  // MOUNTED, which is what lets a later retry's success be heard: assistive technology
  // announces a change to a region it was already observing.
  readResult.current = { code: "forbidden", error: "read share link col-1: 403", ok: false };

  renderShell({ token: null });

  await screen.findByText("refused: forbidden");
  expect(liveRegion()).toBeTruthy();
  expect(liveRegion()?.textContent).toBe("");
});

test("a reset announces its own sentence rather than repeating the read's", async () => {
  // A live region only speaks when its content CHANGES, so reusing the read's sentence
  // would leave the rotation silent, and it retires the URL the user has already sent.
  renderShell();

  await waitFor(() => expect(liveRegion()?.textContent).toBe("The share link is ready to copy."));

  const reset = await screen.findByRole("button", { name: "Reset link" });
  reset.click();

  await waitFor(() => expect(liveRegion()?.textContent).toBe("Share link reset."));
});

test("a success carrying no token falls back to the shell's own line, with the retry", async () => {
  readResult.current = { ok: true, token: "" };

  renderShell({ token: null });

  // ok:true with an empty token is a contract breach, not a refusal: there is nothing
  // to explain and a second attempt is as good as the first, so it takes the generic
  // line AND keeps the retry, and the caller is never asked to word a non-failure.
  await screen.findByText("We couldn't load this share link. Please try again.");
  expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  expect(onError).not.toHaveBeenCalled();
});

test("a pending scope holds the read until the record answers", async () => {
  // The scope comes off a record the caller is still reading, and a personal resource is never
  // asked about a link it cannot hold. So an unanswered scope sends nothing, and the first
  // answer naming an organization sends the one read the latch allows.
  const { rerender } = renderShell({ scope: "pending", token: null });

  await screen.findByRole("button", { name: "Disable link" });
  expect(readCalls()).toHaveLength(0);

  rerender(shellTree({ scope: "organization", token: null }));

  await waitFor(() => expect(onToken).toHaveBeenCalledWith("share_minted"));
  expect(readCalls()).toHaveLength(1);
});

test("a personal resource reads and creates nothing and states the rule where the link would be", async () => {
  renderShell({ scope: "personal", token: null });

  expect(
    await screen.findByText(
      "Share links belong to organizations, so a personal itinerary or collection cannot have one. Any link created for it before no longer opens.",
    ),
  ).toBeTruthy();
  // No read, so no placeholder waiting on one, no link to copy and nothing to create.
  expect(readCalls()).toHaveLength(0);
  expect(screen.queryByRole("button", { name: "Create link" })).toBeNull();
  expect(document.querySelector(".mantine-Skeleton-root")).toBeNull();
  expect(screen.queryByRole("textbox")).toBeNull();
});

test("a personal resource offers Disable alone, live without a token", async () => {
  renderShell({ scope: "personal", token: null });

  const disable = await screen.findByRole("button", { name: "Disable link" });

  // A reset issues a fresh link, which the API refuses a personal resource.
  expect(screen.queryByRole("button", { name: /Reset link/ })).toBeNull();
  // Whether a link survives from before the rule goes unread, so Disable waits on the
  // capability alone rather than on a token this dialog never holds.
  expect((disable as HTMLButtonElement).disabled).toBe(false);
});

test("a personal resource's Disable states the refusal to a caller who may not manage it", async () => {
  renderShell({ canManage: false, scope: "personal", token: null });

  const disable = await screen.findByRole("button", { name: /Disable link/ });

  // The record that made the scope personal has answered the capability too, so this is a
  // refusal rather than "not yet", and the control carries its reason: no organization owns the
  // resource, so the reason names its creator rather than a write role.
  expect((disable as HTMLButtonElement).disabled).toBe(true);
  expect(disable.textContent).toContain("Only the person who created this can disable its link.");
  expect(disable.textContent).not.toContain("write role");
});

test("an organization's refused controls name the write role, never the creator", async () => {
  renderShell({ canManage: false });

  const disable = await screen.findByRole("button", { name: /Disable link/ });

  expect(disable.textContent).toContain(
    "Sharing, resetting or disabling this link needs a write role in the organization that owns it.",
  );
  expect(disable.textContent).not.toContain("created");
});

test("disabling a personal resource with no link left reports nothing to disable", async () => {
  // `not-found` is the API saying no link was active: the state the reader asked for. The
  // code's shared copy would tell them the collection itself is gone.
  disableResult.current = { code: "not-found", error: "disable share link col-1: 404", ok: false };

  renderShell({ scope: "personal", token: null });

  (await screen.findByRole("button", { name: "Disable link" })).click();

  await waitFor(() =>
    expect(notify.success).toHaveBeenCalledWith(
      "No share link was active, so there was nothing to disable.",
    ),
  );
  expect(notify.error).not.toHaveBeenCalled();
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("an organization's resource keeps the code's own copy for the same answer", async () => {
  // Its link was read in this dialog, so a `not-found` there is a link that went away
  // under it, and the answer it has always had stands, with the dialog left open.
  disableResult.current = { code: "not-found", error: "disable share link col-1: 404", ok: false };

  renderShell();

  (await screen.findByRole("button", { name: "Disable link" })).click();

  await waitFor(() => expect(notify.error).toHaveBeenCalledWith("That item no longer exists."));
  expect(notify.success).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
});

test("a link refused with a conflict says the shared sentence, never a resource's name clash", async () => {
  // A resource's own `conflict` is about its NAME, which a link is not: for either kind the
  // refusal reads the shared line.
  disableResult.current = { code: "conflict", error: "disable share link col-1: 409", ok: false };

  renderShell();

  (await screen.findByRole("button", { name: "Disable link" })).click();

  await waitFor(() =>
    expect(notify.error).toHaveBeenCalledWith(
      "This changed since you opened it. Reload and try again.",
    ),
  );
});

/** CallerProps are what a case varies about the caller of the shell. */
interface CallerProps {
  /**
   * Whether the caller drops its token when it names another target, as one that resets its
   * state on a prop change does.
   *
   * @default false
   */
  readonly forgetful?: boolean;
  /**
   * The token the caller holds when the dialog mounts.
   *
   * @default null
   */
  readonly held?: string | null;
  readonly target: ShareLinkTarget;
}

/**
 * Caller holds the lifted token as a real caller does: in state `onToken` writes, with the link
 * built from that token and the target's id.
 */
const Caller = ({ forgetful = false, held = null, target }: CallerProps) => {
  const [token, setToken] = useState<string | null>(held);
  const [named, setNamed] = useState(target.id);
  if (forgetful && named !== target.id) {
    setNamed(target.id);
    setToken(null);
  }

  return (
    <MantineProvider env="test">
      <StudioNotifyProvider notify={notify}>
        <StudioProvider data={{ context: toolContext }}>
          <ShareLinkManage
            canManage
            description="Weekend rides"
            link={token === null ? "" : `https://app.test/share?id=${target.id}&token=${token}`}
            note="What this link hands over"
            onClose={onClose}
            onError={onError}
            onToken={setToken}
            target={target}
            title="Share collection"
            token={token}
          />
        </StudioProvider>
      </StudioNotifyProvider>
    </MantineProvider>
  );
};

test("a caller that names another target is shown no link until that target has one", async () => {
  // The caller still holds the previous target's token when it names the next one, and a link
  // built from the two opens nothing. The shell shows the pending state until the engine holds
  // a token for the target it is rendered with.
  const view = render(<Caller target={collection} />);
  await screen.findByDisplayValue("https://app.test/share?id=col-1&token=share_minted");

  const finish = holdNextRead();
  view.rerender(<Caller target={{ id: "col-2", kind: "collection" }} />);

  expect(screen.queryByRole("textbox")).toBeNull();
  expect((screen.getByRole("button", { name: "Reset link" }) as HTMLButtonElement).disabled).toBe(
    true,
  );

  finish({ ok: true, token: "share_other" });

  await screen.findByDisplayValue("https://app.test/share?id=col-2&token=share_other");
});

test("a caller that drops its token with the target is handed it again on the way back", async () => {
  // The first target's token is the last one the shell handed over when the caller returns to
  // it, since the target in between was refused. It is handed over again all the same: the
  // caller holds none, and a shell that compared tokens would leave it on the placeholder.
  const view = render(<Caller forgetful target={collection} />);
  await screen.findByDisplayValue("https://app.test/share?id=col-1&token=share_minted");

  readResult.current = { code: "forbidden", error: "read share link col-2: 403", ok: false };
  view.rerender(<Caller forgetful target={{ id: "col-2", kind: "collection" }} />);
  await screen.findByText("refused: forbidden");

  readResult.current = { ok: true, token: "share_minted" };
  view.rerender(<Caller forgetful target={collection} />);

  await screen.findByDisplayValue("https://app.test/share?id=col-1&token=share_minted");
});

test("a reset pressed while the read on open is in flight keeps the reset's link", async () => {
  // The caller holds a token, so Reset is live while the read on open is out. That read was
  // sent before the reset and answers with the token the reset retired.
  const answerRead = holdNextRead();
  render(<Caller held="share_minted" target={collection} />);
  screen.getByDisplayValue("https://app.test/share?id=col-1&token=share_minted");

  screen.getByRole("button", { name: "Reset link" }).click();
  await screen.findByDisplayValue("https://app.test/share?id=col-1&token=share_rotated");

  answerRead({ ok: true, token: "share_minted" });
  await settled();

  screen.getByDisplayValue("https://app.test/share?id=col-1&token=share_rotated");
  expect(liveRegion()?.textContent).toBe("Share link reset.");
});

test("between a settled disable and the close, the link stays and its controls wait", async () => {
  // The host closes the dialog. Until it does, the body keeps the link where it was, so nothing
  // moves under the toast, and there is no link left to reset or disable.
  renderShell();

  (await screen.findByRole("button", { name: "Disable link" })).click();
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  await settled();

  screen.getByDisplayValue(SHELL_LINK);
  expect(document.querySelector(".mantine-Skeleton-root")).toBeNull();
  const reset = screen.getByRole("button", { name: "Reset link" });
  const disable = screen.getByRole("button", { name: "Disable link" });
  expect((reset as HTMLButtonElement).disabled).toBe(true);
  expect((disable as HTMLButtonElement).disabled).toBe(true);
});

test("the caller is never handed null, across a read, a settled disable and another target", async () => {
  const view = renderShell();
  await waitFor(() => expect(onToken).toHaveBeenCalledWith("share_minted"));

  (await screen.findByRole("button", { name: "Disable link" })).click();
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  await settled();

  readResult.current = { ok: true, token: "share_other" };
  view.rerender(shellTree({ target: { id: "col-2", kind: "collection" } }));
  await waitFor(() => expect(onToken).toHaveBeenCalledWith("share_other"));

  // The disable and the target change each empty the engine's token, and neither reaches here.
  expect(onToken.mock.calls.map(([token]) => token)).toEqual(["share_minted", "share_other"]);
});

test("a reset hands the caller the new token and says so once", async () => {
  renderShell();

  (await screen.findByRole("button", { name: "Reset link" })).click();

  await waitFor(() => expect(onToken).toHaveBeenCalledWith("share_rotated"));
  await waitFor(() => expect(notify.success).toHaveBeenCalledWith("Share link reset."));
  expect(notify.success).toHaveBeenCalledTimes(1);
  expect(notify.error).not.toHaveBeenCalled();
});

test.each([
  ["refused", "confirmation-denied"],
  ["left to expire", "confirmation-timeout"],
] as const)(
  "a confirmation that is %s raises no toast and leaves the dialog open",
  async (_case, code) => {
    // No verb ran, so there is nothing to report: a toast reading "we couldn't reset this link"
    // after the reader pressed Cancel would blame them for their own decision.
    rotateResult.current = { code, error: "withheld", ok: false };
    disableResult.current = { code, error: "withheld", ok: false };
    renderShell();

    (await screen.findByRole("button", { name: "Reset link" })).click();
    await waitFor(() =>
      expect(dispatch).toHaveBeenCalledWith(
        "studio.shareLink.rotate",
        collection,
        expect.anything(),
      ),
    );
    screen.getByRole("button", { name: "Disable link" }).click();
    await waitFor(() =>
      expect(dispatch).toHaveBeenCalledWith(
        "studio.shareLink.disable",
        collection,
        expect.anything(),
      ),
    );

    expect(notify.error).not.toHaveBeenCalled();
    expect(notify.success).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  },
);

test("a refused reset raises the code's own copy", async () => {
  rotateResult.current = { code: "forbidden", error: "rotate share link col-1: 403", ok: false };
  renderShell();

  (await screen.findByRole("button", { name: "Reset link" })).click();

  await waitFor(() => expect(notify.error).toHaveBeenCalledTimes(1));
  expect(notify.success).not.toHaveBeenCalled();
  expect(onToken).not.toHaveBeenCalledWith("share_rotated");
});

test("a reset runs in a layer over the studio's context, and spins once it is approved", async () => {
  // The bus asks the confirmation inside the dispatch, so the spinner waits for the approval:
  // the stand-in asks the layered gate as a bus does, and holds its answer until then.
  let finish: (result: ToolResult) => void = () => undefined;
  dispatch.mockImplementationOnce(async (_name, input, options) => {
    await options?.context?.confirm?.({ description: "", input, name: "studio.shareLink.rotate" });

    return new Promise<ToolResult>((resolve) => {
      finish = resolve;
    });
  });
  renderShell();

  const reset = await screen.findByRole("button", { name: "Reset link" });
  expect(reset.hasAttribute("data-loading")).toBe(false);
  reset.click();

  await waitFor(() => expect(reset.hasAttribute("data-loading")).toBe(true));
  const layered = dispatch.mock.calls[0]?.[2]?.context;
  expect(Object.getPrototypeOf(layered)).toBe(toolContext);

  finish(rotateResult.current);

  await waitFor(() => expect(reset.hasAttribute("data-loading")).toBe(false));
});

/** disableCalls are the disables the shell has sent. */
const disableCalls = () =>
  dispatch.mock.calls.filter(([name]) => name === "studio.shareLink.disable");

test("while a reset's confirmation is asked neither control is live, and both are offered again", async () => {
  // The engine holds both actions back from a reset's call to its answer, and the controls read
  // its answer: a press on Disable meanwhile would run nothing, so there is none to make.
  renderShell();
  const reset = (await screen.findByRole("button", { name: "Reset link" })) as HTMLButtonElement;
  const disable = screen.getByRole("button", { name: "Disable link" }) as HTMLButtonElement;
  await waitFor(() => expect(onToken).toHaveBeenCalledWith("share_minted"));

  const answer = holdNextDispatch();
  reset.click();

  await waitFor(() => expect(disable.disabled).toBe(true));
  expect(reset.disabled).toBe(true);
  // Nothing spins while the confirmation is asked, and "not yet" states no rule.
  expect(reset.hasAttribute("data-loading")).toBe(false);
  expect(disable.textContent).not.toContain("Sharing, resetting or disabling this link");

  // The reader withholds the confirmation, so no verb ran and both controls are live again.
  answer({ code: "confirmation-denied", error: "withheld", ok: false });

  await waitFor(() => expect(disable.disabled).toBe(false));
  expect(reset.disabled).toBe(false);
  expect(disableCalls()).toHaveLength(0);
  expect(notify.error).not.toHaveBeenCalled();
});

test("while a disable runs, Reset waits and takes no press", async () => {
  let finish: (result: ToolResult) => void = () => undefined;
  renderShell();
  const reset = (await screen.findByRole("button", { name: "Reset link" })) as HTMLButtonElement;
  const disable = screen.getByRole("button", { name: "Disable link" }) as HTMLButtonElement;
  await waitFor(() => expect(onToken).toHaveBeenCalledWith("share_minted"));

  dispatch.mockImplementationOnce(async (_name, input, options) => {
    await options?.context?.confirm?.({ description: "", input, name: "studio.shareLink.disable" });

    return new Promise<ToolResult>((resolve) => {
      finish = resolve;
    });
  });
  disable.click();

  await waitFor(() => expect(disable.hasAttribute("data-loading")).toBe(true));
  expect(reset.disabled).toBe(true);
  expect(reset.hasAttribute("data-loading")).toBe(false);

  finish({ code: "forbidden", error: "disable share link col-1: 403", ok: false });

  // The refusal leaves the link as it was, so both controls are offered again.
  await waitFor(() => expect(reset.disabled).toBe(false));
  expect(disable.disabled).toBe(false);
  expect(notify.error).toHaveBeenCalledTimes(1);
});

/**
 * surfacedFaults holds what a microtask threw, where the runtime would raise it as an uncaught
 * error. Every task still runs, so React and the engine are told as they would be.
 */
const surfacedFaults = (): unknown[] => {
  const surfaced: unknown[] = [];
  const queue = globalThis.queueMicrotask;
  vi.stubGlobal("queueMicrotask", (task: () => void) => {
    queue(() => {
      try {
        task();
      } catch (fault) {
        surfaced.push(fault);
      }
    });
  });

  return surfaced;
};

test("an onToken that throws does not leave the dialog pending", async () => {
  // The read answered and the caller took nothing, so there is no link to show and nothing to
  // wait for: the dialog states its own line, announces no link, and the fault is the caller's.
  const surfaced = surfacedFaults();
  const fault = new Error("the caller's own fault");

  renderShell({
    onToken: () => {
      throw fault;
    },
    token: null,
  });

  await screen.findByText("We couldn't load this share link. Please try again.");
  expect(document.querySelector(".mantine-Skeleton-root")).toBeNull();
  expect(liveRegion()?.textContent).toBe("");
  // The read did not fail, so there is nothing to ask again.
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  expect(readCalls()).toHaveLength(1);
  await waitFor(() => expect(surfaced).toEqual([fault]));
});

test("an onToken that lifts the token before it throws still shows the link", async () => {
  const surfaced = surfacedFaults();
  const fault = new Error("thrown once the token is lifted");
  const Lifting = () => {
    const [token, setToken] = useState<string | null>(null);

    return shellTree({
      onToken: (issued) => {
        setToken(issued);
        throw fault;
      },
      token,
    });
  };

  render(<Lifting />);

  await screen.findByDisplayValue(SHELL_LINK);
  expect(screen.queryByRole("alert")).toBeNull();
  await waitFor(() => expect(surfaced).toEqual([fault]));
});

test("a later read the caller takes clears the line an earlier fault left", async () => {
  const surfaced = surfacedFaults();
  const fault = new Error("the first hand-over fails");
  const Recovering = ({ target }: { target: ShareLinkTarget }) => {
    const [token, setToken] = useState<string | null>(null);

    return shellTree({
      onToken: (issued) => {
        if (issued === "share_minted") {
          throw fault;
        }
        setToken(issued);
      },
      target,
      token,
    });
  };
  const view = render(<Recovering target={collection} />);
  await screen.findByText("We couldn't load this share link. Please try again.");

  readResult.current = { ok: true, token: "share_other" };
  view.rerender(<Recovering target={{ id: "col-2", kind: "collection" }} />);

  await screen.findByDisplayValue(SHELL_LINK);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(surfaced).toEqual([fault]);
});

test("an onError that throws leaves the shell's own line over the refusal's retry", async () => {
  // The refusal stands whatever its wording came to, so the retry a timeout keeps is offered.
  const surfaced = surfacedFaults();
  const fault = new Error("the caller cannot word it");
  readResult.current = { code: "timeout", error: "read share link col-1: 504", ok: false };

  renderShell({
    onError: () => {
      throw fault;
    },
    token: null,
  });

  await screen.findByText("We couldn't load this share link. Please try again.");
  expect(document.querySelector(".mantine-Skeleton-root")).toBeNull();
  screen.getByRole("button", { name: "Try again" });
  await waitFor(() => expect(surfaced).toEqual([fault]));
});

/** refuted holds a type-level claim that must not compile: its argument's type must be `false`. */
const refuted = <T extends false>(_probe: T): void => {};

test("onToken takes a token, and null is no token", () => {
  type Handed = Parameters<ShareLinkManageProps["onToken"]>[0];

  refuted<null extends Handed ? true : false>(false);
  refuted<undefined extends Handed ? true : false>(false);
});

test("a read that throws falls back to the shell's own line, with the retry", async () => {
  // The studio's read answers its refusals, so this is a host's own. There is no refusal to
  // word, and a second attempt is as good as the first.
  read.mockImplementationOnce(async () => {
    throw new Error("offline");
  });

  renderShell({ token: null });

  await screen.findByText("We couldn't load this share link. Please try again.");
  screen.getByRole("button", { name: "Try again" });
  expect(onError).not.toHaveBeenCalled();
});

test("a disable that settles once the dialog is gone says so and closes nothing", async () => {
  // The write happened, so its reader is told. The close belongs to the dialog the disable came
  // from, and by now the host may show another one behind the same handler.
  let finish: (result: ToolResult) => void = () => undefined;
  const view = renderShell();
  const disable = await screen.findByRole("button", { name: "Disable link" });
  await waitFor(() => expect(onToken).toHaveBeenCalledWith("share_minted"));
  dispatch.mockImplementationOnce(async (_name, input, options) => {
    await options?.context?.confirm?.({ description: "", input, name: "studio.shareLink.disable" });

    return new Promise<ToolResult>((resolve) => {
      finish = resolve;
    });
  });
  disable.click();
  await waitFor(() => expect(disable.hasAttribute("data-loading")).toBe(true));

  view.unmount();
  finish({ ok: true, summary: "" });

  await waitFor(() => expect(notify.success).toHaveBeenCalledWith("Share link disabled."));
  expect(onClose).not.toHaveBeenCalled();
});

test("a disable that settles once the dialog shows another link closes nothing", async () => {
  // The caller names another target on the same mounted dialog while the first one's disable is
  // out. The write happened, so its reader is told, and the dialog on screen is the second
  // link's: the first one's disable is not its to close.
  let finish: (result: ToolResult) => void = () => undefined;
  const view = renderShell();
  const disable = await screen.findByRole("button", { name: "Disable link" });
  await waitFor(() => expect(onToken).toHaveBeenCalledWith("share_minted"));
  dispatch.mockImplementationOnce(async (_name, input, options) => {
    await options?.context?.confirm?.({ description: "", input, name: "studio.shareLink.disable" });

    return new Promise<ToolResult>((resolve) => {
      finish = resolve;
    });
  });
  disable.click();
  await waitFor(() => expect(disable.hasAttribute("data-loading")).toBe(true));

  view.rerender(shellTree({ target: { id: "col-2", kind: "collection" } }));
  await settled();

  await act(async () => {
    finish({ ok: true, summary: "" });
  });

  await waitFor(() => expect(notify.success).toHaveBeenCalledWith("Share link disabled."));
  expect(onClose).not.toHaveBeenCalled();
});

test("a resource with no link offers Create, and nothing is created until it is pressed", async () => {
  readResult.current = { ok: true, token: null };

  renderShell({ token: null });

  const create = await screen.findByRole("button", { name: "Create link" });
  // The offer as the body states it, apart from the live region that says it too.
  screen.getByText(
    "There is no share link yet. Create one to let anyone who has it open this, read-only, with no Mountaya account.",
    { selector: ".mantine-Text-root" },
  );
  // Nothing to copy, nothing to reset or disable, and nothing written.
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(document.querySelector(".mantine-Skeleton-root")).toBeNull();
  expect((screen.getByRole("button", { name: "Reset link" }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  expect((screen.getByRole("button", { name: "Disable link" }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  expect(mintCalls()).toHaveLength(0);
  expect(onToken).not.toHaveBeenCalled();
  // The swap from the placeholder to the offer is said aloud, as a link's arrival is.
  await waitFor(() =>
    expect(liveRegion()?.textContent).toBe(
      "There is no share link yet. Create one to let anyone who has it open this, read-only, with no Mountaya account.",
    ),
  );
  expect((create as HTMLButtonElement).disabled).toBe(false);
});

test("Create mints the link through the bus, and the link it answers is the one shown", async () => {
  readResult.current = { ok: true, token: null };
  const Lifting = () => {
    const [token, setToken] = useState<string | null>(null);

    return shellTree({ onToken: setToken, token });
  };
  render(<Lifting />);

  (await screen.findByRole("button", { name: "Create link" })).click();

  await screen.findByDisplayValue(SHELL_LINK);
  // Through the studio's own dispatch, in its own context, for the dialog's target.
  expect(mintCalls()).toEqual([["studio.shareLink.mint", collection]]);
  expect(onToken).not.toHaveBeenCalled();
  // The create's answer is the link: nothing is read again.
  expect(readCalls()).toHaveLength(1);
  expect(liveRegion()?.textContent).toBe("The share link is ready to copy.");
  expect((screen.getByRole("button", { name: "Reset link" }) as HTMLButtonElement).disabled).toBe(
    false,
  );
});

test("Create spins while its request runs", async () => {
  readResult.current = { ok: true, token: null };
  renderShell({ token: null });
  const create = await screen.findByRole("button", { name: "Create link" });

  const answer = holdNextDispatch();
  create.click();

  await waitFor(() => expect(create.hasAttribute("data-loading")).toBe(true));

  answer(mintResult.current);

  await waitFor(() => expect(onToken).toHaveBeenCalledWith("share_minted"));
});

test("a refused create states the caller's sentence and withholds Create", async () => {
  // A refusal a second press meets again is an answer, so the offer goes and the reason stays.
  readResult.current = { ok: true, token: null };
  mintResult.current = { code: "forbidden", error: "mint share link col-1: 403", ok: false };
  renderShell({ token: null });

  (await screen.findByRole("button", { name: "Create link" })).click();

  await screen.findByText("refused: forbidden");
  expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: "forbidden" }));
  expect(screen.queryByRole("button", { name: "Create link" })).toBeNull();
  expect(onToken).not.toHaveBeenCalled();
});

test("an interrupted create keeps Create, which is its retry", async () => {
  readResult.current = { ok: true, token: null };
  mintResult.current = { code: "timeout", error: "mint share link col-1: 504", ok: false };
  renderShell({ token: null });

  (await screen.findByRole("button", { name: "Create link" })).click();
  await screen.findByText("refused: timeout");

  mintResult.current = { data: { shareToken: "share_second" }, ok: true, summary: "" };
  screen.getByRole("button", { name: "Create link" }).click();

  await waitFor(() => expect(onToken).toHaveBeenCalledWith("share_second"));
  expect(mintCalls()).toHaveLength(2);
});

test("a create that answers no token falls back to the shell's own line, keeping Create", async () => {
  readResult.current = { ok: true, token: null };
  mintResult.current = { data: {}, ok: true, summary: "" };
  renderShell({ token: null });

  (await screen.findByRole("button", { name: "Create link" })).click();

  await screen.findByText("We couldn't create a share link. Please try again.");
  screen.getByRole("button", { name: "Create link" });
  expect(onError).not.toHaveBeenCalled();
});

test("a link disabled since the caller took its token is dropped by the read, and Create is offered", async () => {
  // The caller holds a token from an earlier open, and the link was disabled elsewhere since.
  const answer = holdNextRead();
  renderShell({ token: "share_minted" });
  screen.getByDisplayValue(SHELL_LINK);

  answer({ ok: true, token: null });

  await screen.findByRole("button", { name: "Create link" });
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(onToken).not.toHaveBeenCalled();
});

test("a server render reads nothing and offers nothing to create", () => {
  readResult.current = { ok: true, token: null };

  const html = renderToString(shellTree({ token: null }));

  expect(html).not.toContain("Create link");
  expect(readCalls()).toHaveLength(0);
});
