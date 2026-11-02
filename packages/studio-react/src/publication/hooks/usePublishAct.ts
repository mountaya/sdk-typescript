import { useCallback, useRef, useState } from "react";

import type { ToolResult } from "@mountaya/studio";

import { useStudioFailureAlert } from "../../headless/hooks/useStudioFailureAlert.js";

/**
 * PublishAct is what every publication surface needs to offer the act: the handler to call and
 * whether a dispatch is in flight (so the control can show its loading affordance).
 */
export interface PublishAct {
  /**
   * Whether a publish of the resource the hook is handed is in flight. One pressed for another
   * resource, before the surface was handed this one, does not count.
   */
  pending: boolean;
  /**
   * Publishes the resource through the bus. It returns nothing and never throws: a refusal is
   * raised on the shared alert, and the surfaces re-render from the store the tool writes. A
   * press while a publish of the same resource is out sends nothing.
   */
  publish: () => void;
}

/**
 * usePublishAct is the machine behind every publish control, an itinerary's and a zone's: it
 * sends the publish of the resource it is handed through `send`, holds whether one is in flight
 * per resource, and reports a refusal on the shared alert.
 *
 * Publishing is one dispatch with one failure treatment, and having each surface carry its own
 * copy is how the surfaces end up reporting the same error in different ways. The failure goes
 * through the shared reporter every studio dispatch site uses, which is what puts the SERVER's
 * own sentence in front of the user: a publish is refused for reasons only the API can name
 * (nothing to publish, a ceiling reached, a lock a collaborator still holds), and a per-code line
 * ("Some details are invalid") says none of them.
 *
 * The returned handler is void-returning on purpose: it is wired straight to an onClick, and the
 * promise is nobody's to await: the store write the tool performs is what the surfaces re-render
 * from.
 *
 * @param id The resource the act publishes.
 * @param send Dispatches the publish of the resource it is handed.
 * @param failed The sentence a refusal that names no reason of its own is reported with.
 * @returns The act and whether it is in flight.
 */
export const usePublishAct = (
  id: string,
  send: (id: string) => Promise<ToolResult>,
  failed: string,
): PublishAct => {
  const reportFailure = useStudioFailureAlert();
  // The resources a publish is in flight for. A surface keeps this hook mounted across the
  // resources it is handed, so a flag of the hook's own would spin the next resource's control
  // until the first one's publish settled.
  const [inFlight, setInFlight] = useState<ReadonlySet<string>>(() => new Set());
  // The same set, read at press time: two presses in one commit both see the state before
  // either, so the guard against a second publish of one resource cannot read the state.
  const sent = useRef(new Set<string>());

  const publish = useCallback(() => {
    if (sent.current.has(id)) {
      return;
    }

    sent.current.add(id);
    const run = async () => {
      setInFlight((current) => new Set(current).add(id));

      // The bus resolves rather than rejects, so neither arm below is on the normal path. They
      // are here because `void run()` turns a contract violation into an unhandled rejection
      // AND leaves the control spinning with no way back short of a remount, so a throw releases
      // the button and still says something, rather than being the one failure the user is told
      // nothing about.
      try {
        const result = await send(id);
        reportFailure(result, failed);
      } catch (error) {
        reportFailure(
          {
            code: "internal",
            error: error instanceof Error ? error.message : String(error),
            ok: false,
          },
          failed,
        );
      } finally {
        sent.current.delete(id);
        setInFlight((current) => {
          const next = new Set(current);
          next.delete(id);

          return next;
        });
      }
    };

    void run();
  }, [failed, id, reportFailure, send]);

  return { pending: inFlight.has(id), publish };
};
