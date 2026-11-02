import { type ReactElement, useCallback, useEffect, useRef, useState } from "react";

import type { ConfirmationRequest } from "@mountaya/studio";
import { confirmSentence } from "@mountaya/studio/strings";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { CONFIRM_MODAL_Z_INDEX } from "../../theme/rules/zIndex.js";
import { ConfirmModal } from "../components/ConfirmModal.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["actions", "confirm", "editing", "editor", "share"] as const;

/**
 * ConfirmGate is the return shape of {@link useConfirmGate}: a `confirm` callback to hand the
 * tool context (the bus awaits it before a destructive tool runs) and the `modal` element to
 * render somewhere under a MantineProvider.
 */
export interface ConfirmGate {
  confirm: (request: ConfirmationRequest) => Promise<boolean>;
  modal: ReactElement;
}

/**
 * PendingConfirmation is a queued confirmation request and the monotonic `seq` that names it.
 * Requests are queued so two concurrent runs (different chats) that both ask for confirmation
 * are prompted one after another; the seq keys the resolver that settles the caller's promise,
 * and makes each prompt a distinct React element so a back-to-back queued confirm remounts the
 * modal and resets its acknowledge tick.
 */
interface PendingConfirmation {
  request: ConfirmationRequest;
  seq: number;
}

/**
 * ConfirmGateDialog resolves one queued request's wording and renders it.
 *
 * A COMPONENT rather than four lines in the hook below, and the reason is where each of them
 * runs. `useConfirmGate` is called in `MountayaStudioHost`'s own body (it has to be, because
 * the `confirm` it returns goes into the tool context built there), and that body is ABOVE the
 * `StudioProvider` it renders. So a `useStudioScopedStrings` call in the hook reads the DEFAULT
 * bundle, not the one the host was handed, while the element it produces is placed inside the
 * provider and looks for all the world like it resolved there.
 *
 * Nothing throws and nothing is blank: the shipped English is a real bundle, so a prompt
 * resolved in the hook reads English to a French reader, and one whose description a hook under
 * the provider resolved reads two languages at once.
 *
 * Rendering the resolution puts it under whichever provider answered, which is the same
 * argument `StudioRoot` is a component for.
 */
const ConfirmGateDialog = ({
  head,
  onSettle,
}: {
  readonly head: PendingConfirmation | undefined;
  readonly onSettle: (seq: number, approved: boolean) => void;
}) => {
  const words = useStudioScopedStrings(SECTIONS);
  const request = head?.request;

  // A mapped tool NAMES its own title/body/confirm wording; an agent/server request carries
  // only a pre-resolved description, so the title and confirm label fall back to the generic
  // prompt copy and the body to the raw description. The cancel label follows the request's own
  // name (the leave-an-edit confirm's "Continue editing") and otherwise the generic cancel.
  //
  // Every named wording resolves WITH the request's interpolation values, so a prompt names the
  // entities it is about to act on. The generic fallbacks are static copy and take none. A
  // sentence that takes no value ignores them, so a request carrying them for its body alone
  // costs the other three nothing.
  const values = request?.values;
  const named = (label: string | undefined) => confirmSentence(words, label, values);

  return (
    <ConfirmModal
      acknowledgeLabel={named(request?.acknowledge?.acknowledgeLabel)}
      body={named(request?.descriptionLabel) ?? request?.description ?? ""}
      cancelLabel={named(request?.cancelLabel) ?? words.actions.cancel}
      closeLabel={words.actions.close}
      confirmLabel={named(request?.confirmLabel) ?? words.confirm.confirm}
      key={head?.seq}
      // Each answer names the prompt it was given for, so a second press that lands before the
      // next prompt has drawn answers nothing.
      onCancel={() => {
        if (head !== undefined) {
          onSettle(head.seq, false);
        }
      }}
      onConfirm={() => {
        if (head !== undefined) {
          onSettle(head.seq, true);
        }
      }}
      opened={head !== undefined}
      title={named(request?.titleLabel) ?? words.confirm.title}
      // Straight through. The three sanctioned treatments live on the dialog, so a host raising it
      // directly reads the same three rather than restating two colours by hand.
      tone={request?.tone}
      zIndex={CONFIRM_MODAL_Z_INDEX}
    />
  );
};

/**
 * useConfirmGate bridges the tool bus's confirmation gate to {@link ConfirmModal}, and is what
 * a host hands the studio as `ctx.confirm`. It holds a queue of pending requests and shows the
 * modal for the head of the queue, so concurrent destructive tools (whether from a human click
 * or from any chat's agent run) are confirmed serially without dropping one another. `confirm`
 * enqueues a request and returns a promise the caller awaits; the modal's confirm/cancel
 * controls settle the head and advance to the next. State (not a ref) holds the queue so the
 * modal re-renders as it drains, and settling with false on close keeps the gate fail-safe,
 * which is the same direction the bus fails in when no gate is supplied at all.
 *
 * A gate that unmounts answers false to every request it still holds, the one shown and the
 * ones queued behind it, and a `confirm` called once it has gone is answered false a microtask
 * later: a dispatch awaits the gate, and no prompt is left to answer it. A gate React's strict
 * mode mounts twice is live after the rehearsal, and a request a child asks between the two
 * mounts, from a layout effect or a passive one, is prompted.
 *
 * Copy resolution follows the confirmation request and happens in {@link ConfirmGateDialog}
 * rather than here; its own note says why that separation is load-bearing. A mapped tool
 * carries its own title/body/confirm copy keys (the studio deletes) which resolve to
 * resource-specific wording, while an agent/server request that only carries a pre-resolved
 * `description` falls back to a generic title and confirm label. An acknowledge prompt (a
 * high-stakes delete) renders the gating checkbox; keying the modal on the head's seq remounts
 * it between queued requests, so one acknowledgement never carries over to the next.
 *
 * The request's tone selects the prompt's treatment (see {@link ConfirmModal}'s `tone`), so
 * the three sanctioned looks are resolved there and a tool declares only the consequence: a
 * re-shape confirms in the primary tone behind a caution-tinted glyph rather than wearing the
 * destructive look.
 */
export const useConfirmGate = (): ConfirmGate => {
  const [queue, setQueue] = useState<PendingConfirmation[]>([]);
  // A monotonic counter keys each enqueued prompt's modal so back-to-back queued
  // confirms remount rather than reuse one instance's mount-time state.
  const seqRef = useRef(0);
  // The resolvers of the requests out by their prompt's seq, held outside state so the unmount
  // and a settle reach them, and whether the gate's effects are torn down. False until the first
  // unmount, so a request asked by a child's effect in the commit that mounts both, ahead of this
  // hook's own, is queued like any other.
  const outstanding = useRef(new Map<number, (approved: boolean) => void>());
  const gone = useRef(false);

  useEffect(() => {
    gone.current = false;
    const held = outstanding.current;

    return () => {
      gone.current = true;
      // No prompt is left to answer these, so each is answered as a dismissal is. The queue is
      // emptied with them: under strict mode the gate mounts again, and a prompt kept from the
      // rehearsal would be one whose answer nobody awaits.
      for (const resolve of held.values()) {
        resolve(false);
      }
      held.clear();
      setQueue([]);
    };
  }, []);

  // A prompt is answered once, outside any state updater, which React may run twice; a settle
  // for a prompt already answered does nothing.
  const settle = useCallback((seq: number, approved: boolean) => {
    const resolve = outstanding.current.get(seq);
    if (resolve === undefined) {
      return;
    }

    outstanding.current.delete(seq);
    resolve(approved);
    setQueue((current) => current.filter((pending) => pending.seq !== seq));
  }, []);

  const confirm = useCallback(
    (request: ConfirmationRequest) =>
      new Promise<boolean>((resolve) => {
        const enqueue = (): void => {
          const seq = seqRef.current++;
          outstanding.current.set(seq, resolve);
          setQueue((current) => [...current, { request, seq }]);
        };

        if (!gone.current) {
          enqueue();

          return;
        }

        // Torn down as the request arrives is not gone for good. Strict mode unmounts the gate
        // once and mounts it again in one synchronous pass, and a child's effect, layout or
        // passive, runs ahead of this hook's own on the way back. So the flag is read again on a
        // microtask, which that pass has ended by: a gate mounted again takes the request, and
        // one that stayed down answers it as a dismissal.
        queueMicrotask(() => {
          if (gone.current) {
            resolve(false);

            return;
          }

          enqueue();
        });
      }),
    [],
  );

  return { confirm, modal: <ConfirmGateDialog head={queue[0]} onSettle={settle} /> };
};
