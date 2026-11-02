import {
  Alert,
  Button,
  Group,
  Skeleton,
  Stack,
  Text,
  Tooltip,
  VisuallyHidden,
} from "@mantine/core";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import {
  type ShareLinkActions,
  type ShareLinkScope,
  type ShareLinkTarget,
  type StudioToolContext,
  shareLinkActions,
  type ToolResult,
} from "@mountaya/studio";
import {
  type ShareLinkConfig,
  type ShareLinkDispatch,
  ShareLinkEngine,
  type ShareLinkFailure,
  type ShareLinkSnapshot,
} from "@mountaya/studio/engines";
import { readShareLink } from "@mountaya/studio/handlers";
import type { StudioStrings } from "@mountaya/studio/strings";
import { mapToolError } from "@mountaya/studio/strings";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioNotify } from "../../headless/providers/notify.js";
import { useStudioToolContext } from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { AppModal } from "../../modals/components/AppModal.js";
import { ModalFooter } from "../../modals/components/ModalFooter.js";
import { DisabledReason } from "../../primitives/components/DisabledReason.js";
import { ErrorAlert } from "../../primitives/components/ErrorAlert.js";
import { menuActionIcons } from "../../rules/menuActions.js";
import { iconSizes } from "../../rules/sizing.js";
import { ShareSheet } from "./ShareSheet.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["actions", "formError", "share"] as const;

/**
 * ShareLinkIcon is the share-a-link glyph, read from the registry the menu items that open this
 * dialog read, so a trigger and the header it raises cannot drift apart.
 */
const ShareLinkIcon = menuActionIcons.shareLink;

/**
 * SKELETON_HEIGHT is the placeholder's height in pixels while the first read is in flight, set
 * to what `ShareSheet.Link` occupies so the footer does not move down when the token lands. The
 * body that offers to create a link where none is set keeps the same height, for the same reason.
 * Measured in a real browser at the `lg` dialog's 588px content box: a labeled TextInput beside
 * its copy button (65.6px), the Stack's `xxs` gap (4px), and the two-line dimmed note (33.6px),
 * which is 103.2px, identical for the itinerary and the collection note, since both wrap to two
 * lines.
 */
const SKELETON_HEIGHT = 103;

/**
 * heldBackBy is what the two controls offer: `offered`, with an action that reads `"ready"`
 * waiting wherever the engine would not run it.
 *
 * `offered` is decided from a render's own props, so a capability or a scope that just changed
 * gates the controls at once. `engine` is the engine's own answer for the same target, or null
 * while it answers for another: it holds both actions back while one of them is in flight, its
 * confirmation being asked included, and a press it would not run is a press nobody can make.
 */
const heldBackBy = (
  offered: ShareLinkActions,
  engine: ShareLinkActions | null,
): ShareLinkActions => ({
  disable: offered.disable === "ready" && engine?.disable !== "ready" ? "waiting" : offered.disable,
  rotate: offered.rotate === "ready" && engine?.rotate !== "ready" ? "waiting" : offered.rotate,
});

/**
 * ShareLinkManageProps carry what differs between the resources that can be handed out as a
 * link. The shell owns the token's lifecycle (reading it on open, creating it when the reader
 * asks, resetting it, disabling it) and the caller owns what the token means: the dialog's title,
 * the header's second line, the note stating what the link exposes, the copyable URL built from
 * the token, and any extra body content describing the thing being shared.
 *
 * `token` and `onToken` lift the token to the caller, because the link and the extras are both
 * derived from it. `onToken` receives the link's token after each read that finds one, each
 * create and each reset that succeeds, whether or not it is the one the caller holds, and is
 * never handed null. `token` is the one the caller holds: the body shows `link` once it is not
 * null and the shell holds a token for `target`. A token the caller already holds when the dialog
 * mounts shows at once, and the read on open confirms it, hands over the one that replaced it, or
 * finds the link was disabled and offers to create one.
 *
 * A callback that throws is the caller's own fault, and the dialog never waits on it. The fault
 * reaches the program as an uncaught error on a microtask, which is how `ShareLinkEngine`
 * surfaces a listener that throws. An `onError` that throws leaves the refusal under the shell's
 * own line. An `onToken` that throws before the caller holds the token leaves that line where
 * the link would be, with no retry: the link was answered, so there is nothing to ask again.
 *
 * `canManage` is required rather than defaulted. It is the edit grant on the resource, which
 * reading, creating, resetting and disabling its link all take: a write role in the organization
 * that owns it, or the authorship of a personal one. A shell that assumed it would read for a
 * viewer the API answers 403 and present two live destructive buttons beside the refusal. Making
 * the caller state it means a third resource adopting this shell has to answer the question
 * rather than inherit a permissive default. On an organization's resource a viewer without it is
 * sent no read: the body states the rule (`refusalNote` replaces it) and both controls are
 * refused.
 *
 * `onError` is the failure seam of the read and the create, and it resolves rather than
 * observes: it takes the structured failure and returns the one sentence the body shows for it.
 * It is called once for each refused read and each refused create, when the refusal lands and
 * never while rendering, so a caller that also reports the failure reports it once. The copy is
 * resource-specific (`formError.collection.*` reads differently from `formError.itinerary.*`) and
 * this shell is resource-agnostic, so returning the sentence keeps one signal on screen and puts
 * its wording where the resource is known, as `note` and `title` are. It is required for the
 * same reason `canManage` is.
 *
 * `scope` says whether the resource can hold a link at all (`ShareLinkScope` in
 * `@mountaya/studio`), because a share link belongs to an organization. `"organization"` is the
 * lifecycle above, and the default, so a caller that never answers keeps it. `"personal"` is a
 * resource owned by no organization, for which the API creates and resets nothing: the shell
 * reads and creates nothing, drops Reset and states the rule in place of the link. It keeps
 * Disable, because a link made before that rule stays stored until its owner clears it.
 * `"pending"` is the record that answers still loading, and it holds the read rather than sending
 * one the API may refuse. `canManage` keeps its meaning in every scope: it decides whether a read
 * is sent and whether the controls that remain are live.
 *
 * `refusalNote` is what the body says in place of the link where `canManage` is false on an
 * organization's resource. Omitted, the shell states the rule (the edit grant in the
 * organization that owns it). A caller that answered false because its record failed to load
 * passes what happened instead, since the rule may not be why.
 *
 * `target` is the resource the link is for. A target that differs by kind or id is another
 * link: the shell reads it, and shows the pending state rather than anything of the previous
 * target's until it answers.
 *
 * `onClose` is called after a disable only while the dialog is mounted and still shows the link
 * the disable was pressed for. A disable that settles later reports its outcome through the
 * notify seam and closes nothing.
 */
export interface ShareLinkManageProps {
  canManage: boolean;
  children?: ReactNode;
  description: ReactNode;
  link: string;
  note: ReactNode;
  onClose: () => void;
  onError: (result: Extract<ToolResult, { ok: false }>) => string;
  /**
   * Called with the link's token after each read that finds one, each create and each reset that
   * succeeds, so the caller can build `link` from it and hand it back as `token`. A read that
   * finds none, a disable and a change of `target` hand over nothing.
   */
  onToken: (token: string) => void;
  /**
   * What the body says in place of the link where the viewer is not granted it, `canManage`
   * being false on an organization's resource. Omitted, the shell states the edit-grant rule.
   */
  refusalNote?: ReactNode | undefined;
  scope?: ShareLinkScope | undefined;
  target: ShareLinkTarget;
  title: string;
  token: string | null;
}

/** ShareLinkBinding is what {@link useShareLinkBinding} hands the dialog. */
interface ShareLinkBinding {
  /** The engine, for the dialog's commands. */
  readonly engine: ShareLinkEngine;
  /** The token the caller's `onToken` faults on, or null once the caller takes one. */
  readonly refusedToken: string | null;
  /** The caller's sentence for each refused read and create, by the failure the engine holds. */
  readonly sentences: WeakMap<ShareLinkFailure, string>;
  /** The engine's answer, which the dialog renders from. */
  readonly snapshot: ShareLinkSnapshot;
}

/**
 * useShareLinkBinding does what React must around a `ShareLinkEngine`: hold one for the dialog's
 * life, hand it the props after every render, re-render when its answer changes, and tell the
 * caller of each answer through `onToken` and `onError`.
 */
const useShareLinkBinding = (
  config: ShareLinkConfig,
  { onError, onToken, token }: Pick<ShareLinkManageProps, "onError" | "onToken" | "token">,
): ShareLinkBinding => {
  // Constructing one has no side effect, so React is free to discard this render.
  const [engine] = useState(() => new ShareLinkEngine({ ...config, token }));

  // The caller's sentence for each refused read and create, by the failure the engine holds for
  // it. It is written when the refusal lands, so the render that shows the refusal finds it there.
  const [sentences] = useState(() => new WeakMap<ShareLinkFailure, string>());
  // The token the caller's `onToken` faults on, or null. Written when the answer lands, as the
  // sentences are, and cleared by the next hand-over the caller takes.
  const [handover] = useState<{ refused: string | null }>(() => ({ refused: null }));
  const latestOnToken = useRef(onToken);
  const latestOnError = useRef(onError);

  // Both callbacks are stable for the engine's life. `useSyncExternalStore` subscribes to the
  // function it is handed, so a fresh closure per render would park and resume on every one,
  // and the subscription is the engine's lifecycle. A server render reads the same snapshot.
  //
  // The caller is told of an answer before React is: `onToken` takes the token a read, a create
  // or a reset answered with and `onError` words a refused read or create, so both land in the
  // update that renders the answer, and each is called once per answer however often the dialog
  // renders.
  const subscribe = useCallback(
    (listener: () => void) => {
      // What the engine answered when this subscription last heard from it.
      let heard = engine.getSnapshot();

      return engine.subscribe(() => {
        const answer = engine.getSnapshot();
        const previous = heard;
        heard = answer;

        try {
          // A read, a create or a reset answered when the latest change is one of theirs and it,
          // or the token, differs from what was last heard. Comparing the token alone would hand
          // a caller nothing when a read confirms the token it holds, or one it dropped since.
          const issued =
            answer.change === "minted" || answer.change === "read" || answer.change === "rotated";
          const differs = answer.token !== previous.token || answer.change !== previous.change;
          if (issued && differs && answer.token !== null) {
            handover.refused = answer.token;
            latestOnToken.current(answer.token);
            handover.refused = null;
          }

          for (const refused of [answer.readFailure, answer.mintFailure]) {
            if (refused !== null && refused.failure !== null && !sentences.has(refused)) {
              sentences.set(refused, latestOnError.current(refused.failure));
            }
          }
        } finally {
          // React hears every answer, whatever a caller's callback did with it. What the
          // callback threw goes on to the engine, which surfaces a listener's fault.
          listener();
        }
      });
    },
    [engine, handover, sentences],
  );
  const getSnapshot = useCallback(() => engine.getSnapshot(), [engine]);
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  // After every render, with no dependency list: the engine is what knows which change is
  // another question, and an unchanged configuration costs it a comparison.
  useEffect(() => {
    latestOnToken.current = onToken;
    latestOnError.current = onError;
    engine.configure(config);
  });

  return { engine, refusedToken: handover.refused, sentences, snapshot };
};

/**
 * useLifecycleFailureToast returns what raises the one toast a refused lifecycle action gets,
 * resolving copy most specific first: the server's own already-localized sentence, then the
 * classified code's shared line, then the action's own copy, which is where a failure
 * carrying no code at all lands (a missing persistence seam).
 *
 * A withheld confirmation never reaches it: the engine reports that one as `"withheld"`, with
 * no failure to show, so a reader who pressed Cancel is told nothing.
 */
const useLifecycleFailureToast = () => {
  const notify = useStudioNotify();
  const words = useStudioScopedStrings(SECTIONS);

  return useCallback(
    (
      failure: Extract<ToolResult, { ok: false }>,
      action: Extract<keyof StudioStrings["share"], "disableError" | "rotateError">,
    ) => {
      // A coded failure resolves through the shared mapper rather than indexing
      // `words.formError` here: the bank carries a nested object per resource as well as a
      // message per code, and it does not name every code the bus can return, so a direct
      // lookup is both untyped and able to hand a notification an object.
      //
      // It names no resource: a resource's own entries speak of its name (a `conflict` is a
      // name already taken), and a link is neither resource's name.
      //
      // An uncoded failure keeps naming the action instead, which is the one case where that
      // is all the copy can do. It cannot go through the mapper: with no code the mapper
      // falls to the result's own error string, and a handler's seam-missing text is not a
      // sentence to show a reader.
      notify.error(
        failure.detail ||
          (failure.code === undefined
            ? words.share[action]
            : mapToolError(failure, { copy: words.formError })),
      );
    },
    [words, notify],
  );
};

/** ShareLinkControlsProps are what the footer's pair is drawn from. */
interface ShareLinkControlsProps {
  /** What each control is worth offering. */
  readonly actions: ShareLinkActions;
  /** The action whose request is running, which spins its control. */
  readonly busy: ShareLinkSnapshot["busy"];
  /** What each control runs when it is pressed, by the action it is. */
  readonly commands: Readonly<Record<"disable" | "rotate", () => void>>;
  /**
   * The sentence a refused reader is told: the write role an organization's link asks for, or
   * the creator a personal resource's link answers to.
   */
  readonly deniedReason: string;
}

/**
 * ShareLinkControls is the dialog's whole action row: Reset and Disable, in the footer's
 * secondary slot.
 *
 * Both are rendered always: "waiting" and "denied" draw the same disabled pair, so the row's
 * layout is settled from the first frame and does not move as the read of the link and the
 * membership reads land. A Group bubbles pointer events, so the tooltip reaches the hover surface without the
 * span shim a bare disabled Button would need.
 */
const ShareLinkControls = ({ actions, busy, commands, deniedReason }: ShareLinkControlsProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  // The reason rides inside each control as well as on the pair. A disabled Button is dropped
  // from the tab order and Mantine hangs the tooltip's aria-describedby on the Group, so the
  // tooltip reaches a pointer and nobody else. A disabled button still sits in the
  // accessibility tree, so a reader browsing the footer hears each verb and its reason
  // together. It is withheld while the actions wait for a link: "not yet" is no refusal, and
  // announcing the write-role rule then would state a rule that may not apply.
  const denied = actions.disable === "denied";
  const reason = denied ? <DisabledReason>{deniedReason}</DisabledReason> : null;

  return (
    <Tooltip disabled={!denied} label={deniedReason} position="bottom">
      <Group gap="xs">
        {actions.rotate === "unavailable" ? null : (
          <Button
            disabled={actions.rotate !== "ready"}
            leftSection={<Glyph name="action-rotate-link" size={iconSizes.sm} />}
            loading={busy === "rotate"}
            onClick={commands.rotate}
            variant="default"
          >
            {words.share.rotate}
            {reason}
          </Button>
        )}
        <Button
          color="red"
          disabled={actions.disable !== "ready"}
          leftSection={<Glyph name="action-disable-link" size={iconSizes.sm} />}
          loading={busy === "disable"}
          onClick={commands.disable}
          variant="light"
        >
          {words.share.disable}
          {reason}
        </Button>
      </Group>
    </Tooltip>
  );
};

/**
 * ShareLinkManage is the owner's share-link dialog for any resource that has one. On open it
 * READS the target's share link, which sets nothing, so opening the dialog hands no link out.
 * The body shows a skeleton while that read is in flight, the reason when it is refused, the
 * offer to create a link where none is set, and, once there is one, the copyable read-only link
 * followed by whatever the caller describes the target with. Two destructive management actions
 * ride the footer's secondary slot: Reset link retires the token (the previous URL stops working)
 * and Disable link revokes it entirely.
 *
 * The machine is `ShareLinkEngine` in `@mountaya/studio/engines`, reading through
 * `readShareLink` of `@mountaya/studio/handlers`. It reads the link once somebody watches,
 * creates one when the reader presses Create, keeps a refusal with whether a retry is worth
 * offering (`isRetryableShareLinkFailure`), runs Reset and Disable through the tool bus, and
 * reports a withheld confirmation as no failure at all. Each write's answer is the link as it now
 * stands, so nothing is read again after one. This component does what React must: hold the
 * engine for the dialog's life, hand it the props, re-render when its answer changes, and word
 * what it reports.
 *
 * A refused read or create offers a retry only when a retry could succeed. A refusal the caller
 * would meet again (a grant the shell was told of and the API does not see, a resource that is
 * gone) is an answer, and "Try again" under that reason is a loop with no exit, so a timeout still
 * retries and a refusal states itself once. A viewer the caller already knows holds no grant is
 * sent no read at all, and reads the rule in its place.
 *
 * Every one of the three verbs is a bus dispatch (`studio.shareLink.mint`, `.rotate` and
 * `.disable`), as is the close. The bus raises the confirm for the two destructive ones from
 * each tool's own declared policy and tone, so this dialog renders no confirm of its own. A
 * control spins once its confirmation is approved, never while it is asked, and Create spins
 * while its request runs.
 *
 * The two management actions are always in the footer, and disabled until there is a link and a
 * viewer who may invalidate one (`shareLinkActions`). A Manage footer's geometry is settled by
 * whether its secondary slot is occupied, and both inputs that would fill it here resolve
 * asynchronously (the read, and the membership reads behind `canManage`, which answer false
 * while loading), so withholding the pair would move the whole action row a beat after the
 * dialog opens. Rendering it disabled keeps the dialog the shape of its full-capability form
 * from the first frame. One tooltip over the pair says why, and a DisabledReason inside each
 * control carries the same sentence into its accessible name, so a viewer learns the rule with
 * a pointer or without one.
 *
 * A personal resource has no link to show. A share link belongs to an organization, and the API
 * refuses to create or reset one for a resource owned by none, so the body states that rule, the
 * footer carries Disable alone, and nothing is read or created. Disable stays for a link made
 * before the rule, and an answer that none was active is the outcome the reader asked for,
 * reported as such rather than as a failure.
 *
 * One shell rather than one per resource, because the difference between sharing an itinerary
 * and sharing a collection is entirely in what is being described: the lifecycle, the confirms
 * and the chrome are the same dialog.
 */
export const ShareLinkManage = ({
  canManage,
  children,
  description,
  link,
  note,
  onClose,
  onError,
  onToken,
  refusalNote,
  scope = "organization",
  target,
  title,
  token,
}: ShareLinkManageProps) => {
  const notify = useStudioNotify();
  const words = useStudioScopedStrings(SECTIONS);
  const { dispatch } = useStudioDispatch();
  const context = useStudioToolContext<StudioToolContext>();

  // The engine runs each tool in the context it hands over: the studio's own for a create, which
  // is the one the studio's dispatch reads by itself, and a layer carrying the engine's confirm
  // gate for a reset and a disable.
  const run = useCallback<ShareLinkDispatch>(
    (running, name, input) =>
      running === context ? dispatch(name, input) : dispatch(name, input, { context: running }),
    [context, dispatch],
  );
  const config: ShareLinkConfig = {
    canManage,
    context,
    dispatch: run,
    read: readShareLink,
    scope,
    target,
  };

  const { engine, refusedToken, sentences, snapshot } = useShareLinkBinding(config, {
    onError,
    onToken,
    token,
  });

  // Whether the dialog is mounted. A disable in flight when the dialog goes away is a write that
  // happened, so its answer still lands here, and the close it asks for is this dialog's alone.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;

    return () => {
      mounted.current = false;
    };
  }, []);

  // The target the dialog shows, as the latest render states it. A disable keeps the target it
  // was pressed for and compares the two once it settles.
  const shown = useRef(target);
  useEffect(() => {
    shown.current = target;
  });

  // The engine answers for the target it was last configured with, and it is configured after
  // the render. So a render that carries another target reads nothing of the previous one's:
  // no refusal, no spinner and nothing to announce, which is the new target's pending state.
  const answered = snapshot.target.kind === target.kind && snapshot.target.id === target.id;
  const readFailure = answered ? snapshot.readFailure : null;
  const mintFailure = answered ? snapshot.mintFailure : null;
  const busy = answered ? snapshot.busy : null;
  const change = answered ? snapshot.change : null;
  // The resource holds no link, and the engine knows it: the body offers to create one.
  const unset = answered && snapshot.known && snapshot.token === null;
  const minting = answered && snapshot.minting;

  // The link on screen is the caller's, since `link` is built from the token it holds, once the
  // engine holds a token for this target. A caller that has just named another target still
  // holds the previous one's token, and a link built from the two opens nothing, so it waits for
  // the new target's read. A disable keeps the link up for the moment the dialog takes to close,
  // with nothing left to manage: `managed` is the token Reset and Disable are decided from.
  const linked = answered && snapshot.token !== null;
  const held = linked || change === "disabled" ? token : null;
  const managed = linked ? token : null;

  // The engine holds a link the caller's `onToken` faults on, and the caller holds none of it.
  // No answer is on its way, so the body states the shell's own line where the link would be.
  const undelivered = linked && token === null && snapshot.token === refusedToken;

  // What the polite live region below announces. A refusal already announces itself, since
  // Mantine's Alert carries an implicit role="alert", but every success here is a silent swap:
  // the placeholder becomes a link or the offer to create one, the offer becomes a link, or the
  // link's text becomes a different link. Each is the whole outcome the user is waiting on, so
  // each has its own sentence: two identical strings would leave a reset unannounced, since a
  // live region only speaks when its content changes.
  const announced =
    change === "rotated"
      ? words.share.rotated
      : linked && (change === "minted" || change === "read")
        ? words.share.linkReady
        : unset && change === "read"
          ? words.share.empty
          : "";
  const status = undelivered ? "" : announced;

  const personal = scope === "personal";
  // An organization's link the viewer is not granted: no read is sent, so there is no link to
  // show, and the body says why in its place.
  const refused = scope === "organization" && !canManage;

  const notifyFailure = useLifecycleFailureToast();

  const onRetry = useCallback(() => {
    void engine.read();
  }, [engine]);

  const onCreate = useCallback(() => {
    void engine.mint();
  }, [engine]);

  const onRotate = useCallback(async () => {
    const outcome = await engine.rotate();

    if (outcome.status === "refused") {
      notifyFailure(outcome.failure, "rotateError");
    } else if (outcome.status === "settled") {
      notify.success(words.share.rotated);
    }
  }, [engine, words, notify, notifyFailure]);

  const onDisable = useCallback(async () => {
    const pressedFor = shown.current;
    const outcome = await engine.disable();

    if (outcome.status === "refused") {
      notifyFailure(outcome.failure, "disableError");

      return;
    }

    if (outcome.status !== "settled") {
      return;
    }

    // A personal resource's Disable is offered without knowing a link exists, so a disable that
    // found none is the state the reader asked for. It has its own sentence: the code's shared
    // copy says the item itself is gone, which would misreport it.
    notify.success(outcome.linkWasActive ? words.share.disabled : words.share.noActiveLink);

    // The close is asked of the dialog the disable was pressed in: one still mounted, and still
    // on that link. A caller that has named another target since shows another link, which this
    // disable does not close.
    const latest = shown.current;
    if (mounted.current && latest.kind === pressedFor.kind && latest.id === pressedFor.id) {
      onClose();
    }
  }, [engine, words, notify, notifyFailure, onClose]);

  // A personal resource's body is the rule that keeps it from holding a link, in the gray
  // treatment the embed wizard gives the same refusal: nothing failed, and nothing the reader
  // does here changes it. An organization's link the viewer is not granted reads the same way,
  // with the edit-grant rule or the caller's own note in its place.
  //
  // Any other resource has five bodies, in the order they can be reached: the link once there
  // is one, the read's refusal (with a retry only where one could land), the shell's own line
  // for a link the caller did not take, the offer to create a link where none is set, and
  // otherwise the placeholder. The retry carries no spinner of its own, because pressing it
  // clears the failure while the link is read again, which is the last branch: the placeholder
  // is the pending affordance, and the button is gone. Create spins while its request runs, and
  // a refused create states its reason above it, keeping it only where pressing again could
  // land.
  let body: ReactNode;
  if (personal) {
    body = <Alert color="gray">{words.share.personalNote}</Alert>;
  } else if (refused) {
    body = refusalNote ?? <Alert color="gray">{words.share.manageDenied}</Alert>;
  } else if (held !== null) {
    body = (
      <Stack gap="md">
        <ShareSheet.Link link={link} note={note} />
        {children}
      </Stack>
    );
  } else if (readFailure !== null) {
    body = (
      <Stack gap="sm">
        {/* A refusal is worded by the caller, who knows the resource, when it lands. A read
            that gave nothing to word (a read that threw, or a caller whose wording threw)
            takes the shell's own line. */}
        <ErrorAlert>{sentences.get(readFailure) ?? words.share.readError}</ErrorAlert>
        {readFailure.retryable ? (
          <Group justify="flex-end">
            <Button onClick={onRetry} variant="default">
              {words.share.retry}
            </Button>
          </Group>
        ) : null}
      </Stack>
    );
  } else if (undelivered) {
    body = <ErrorAlert>{change === "read" ? words.share.readError : words.share.error}</ErrorAlert>;
  } else if (unset) {
    body = (
      <Stack gap="sm" justify="space-between" mih={SKELETON_HEIGHT}>
        {mintFailure === null ? (
          <Text c="dimmed" size="sm">
            {words.share.empty}
          </Text>
        ) : (
          // Worded by the caller as the read's refusal is, with the shell's own line for a
          // create that gave nothing to word.
          <ErrorAlert>{sentences.get(mintFailure) ?? words.share.error}</ErrorAlert>
        )}
        {mintFailure === null || mintFailure.retryable ? (
          <Group justify="flex-end">
            <Button
              leftSection={<ShareLinkIcon size={iconSizes.sm} />}
              loading={minting}
              onClick={onCreate}
            >
              {words.share.create}
            </Button>
          </Group>
        ) : null}
      </Stack>
    );
  } else {
    body = <Skeleton height={SKELETON_HEIGHT} />;
  }

  // Decided from this render's own props, so a capability or a scope that just changed gates
  // the controls at once, from the link the shell holds for the target, and from what the
  // engine offers, so a control is live only when the engine runs it: both wait while a reset
  // or a disable is in flight. A personal resource keeps Disable alone and has no token to
  // wait on.
  const actions = heldBackBy(
    shareLinkActions({ canManage, scope, token: managed }),
    answered ? snapshot.actions : null,
  );

  return (
    <AppModal
      closeLabel={words.actions.close}
      description={description}
      footer={
        // The link-lifecycle controls (Reset and Disable) are this dialog's whole action row,
        // one control per thing that can happen: the corner X is the way out, so no button
        // beside them only closes. `mt` opens a clear gap between the body and the action bar
        // so the two rows of controls read as distinct.
        <ModalFooter
          mt="sm"
          secondary={
            <ShareLinkControls
              actions={actions}
              busy={busy}
              commands={{ disable: () => void onDisable(), rotate: () => void onRotate() }}
              // Who may act differs by owner: an organization's link answers to a write role in
              // it, whoever made the resource, and a personal resource's to its creator.
              deniedReason={personal ? words.share.manageDeniedPersonal : words.share.manageDenied}
            />
          }
        />
      }
      icon={<ShareLinkIcon size={iconSizes.md} />}
      onClose={onClose}
      opened
      size="lg"
      title={title}
    >
      {/* Mounted from the first frame and empty until there is something to say: a live
          region added at the moment of the news is not read out, because assistive
          technology announces a change to a region it was already observing. */}
      <VisuallyHidden aria-live="polite">{status}</VisuallyHidden>
      {body}
    </AppModal>
  );
};
