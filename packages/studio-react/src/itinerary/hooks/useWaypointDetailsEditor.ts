import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { ItineraryWaypoint } from "@mountaya/elements/data";
import type { UserWaypointIcon } from "@mountaya/elements/icons";
import {
  descriptionSchema,
  type ToolResult,
  userWaypointIconSchema,
  type WaypointDetailsDraft,
  type WaypointDetailsForm,
  type WaypointIcon,
  type WaypointSaveStep,
  waypointDetailsForm,
  waypointSavePlan,
} from "@mountaya/studio";

import {
  type StudioDispatchFn,
  useStudioDispatch,
} from "../../headless/hooks/useStudioDispatch.js";
import { useStudioFailureAlert } from "../../headless/hooks/useStudioFailureAlert.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";

/** The sections this hook's own messages come from. */
const SECTIONS = ["waypointDetails"] as const;

/**
 * sendSaveStep dispatches one step of a save plan under its own verb.
 *
 * A step is a union over the verbs a save sends, and the dispatch is typed by one name at a time,
 * so each arm hands over the pair its own contract states.
 */
const sendSaveStep = (dispatch: StudioDispatchFn, step: WaypointSaveStep): Promise<ToolResult> => {
  switch (step.name) {
    case "studio.itinerary.waypoint.rename":
      return dispatch(step.name, step.input);
    case "studio.itinerary.waypoint.setIcon":
      return dispatch(step.name, step.input);
    case "studio.itinerary.waypoint.recolor":
      return dispatch(step.name, step.input);
    case "studio.itinerary.waypoint.setDetails":
      return dispatch(step.name, step.input);
  }
};

/**
 * WaypointDetailsEditor is the whole working state of editing one place, and the one thing every
 * layout over it consumes.
 *
 * **It is a hook rather than a component's own `useState` because the LAYOUT is the only thing
 * that differs between the surfaces that offer this.** A stepped wizard, a one-screen spec sheet
 * and a dense rapid-entry grid all hold the same draft, refuse the same invalid fields,
 * and dispatch the same verbs on Save, so a layout that owned its own copy of that would be
 * another place the identity verbs' fire-only-where-it-moved rule has to stay true.
 *
 * Everything is local until {@link save}, INCLUDING the mark. The details tool replaces each
 * named field wholesale rather than merging, so a save that only sent the sections the author
 * touched would leave a phone number they had just cleared exactly where it was. The identity
 * verbs are separate tools, so Save dispatches only the ones whose value actually moved, and
 * because none of them fires until Save, Cancel means the same thing for the icon as it does for
 * the opening hours.
 */
export interface WaypointDetailsEditor {
  /**
   * The name the place reads once its name field is empty, under the glyph the form holds: a
   * point's automatic name (the word of {@link icon} and the place's occurrence among the
   * siblings that carry it), and a point of interest's own.
   *
   * Carried on the editor and not threaded to whichever layout draws the name field, because it
   * is the field's placeholder and the name a preview draws for an emptied field. A save that
   * moves the glyph sends it with the name, so the field shows the name of the glyph the form
   * holds, and never the name of the glyph the place is leaving.
   */
  readonly autoName: string;
  /** The colour the mark is drawn in, never null: an unset colour reads the shipped default. */
  readonly color: string;
  /**
   * Why Save is unavailable, or undefined when it is available.
   *
   * A sentence rather than a boolean, because a disabled primary with no reason is the same dead
   * end as a refused save with no message (see `ModalFooter`'s `confirmDisabledReason`).
   */
  readonly confirmDisabledReason: string | undefined;
  /** The free-text line, capped at `DESCRIPTION_MAX_LENGTH`. */
  readonly description: string;
  /** True while the line is longer than the contract accepts, so the field can say so. */
  readonly descriptionInvalid: boolean;
  /**
   * True once anything a save would write has moved, so a surface can offer Save as the live
   * action. A name emptied over a named point is such a change, since it clears the name. One
   * emptied over a point of interest is none: nothing is written for it.
   */
  readonly dirty: boolean;
  /** The details draft: everything that is not the place's identity. */
  readonly draft: WaypointDetailsDraft;
  /** The glyph the mark is drawn with, or null, which draws `WAYPOINT_FALLBACK_ICON`. */
  readonly icon: WaypointIcon | null;
  /**
   * The typed name. Empty is not invalid. Over a point saved under a name it clears the name,
   * which puts the point back on its automatic one. Over a point of interest, which is never
   * unnamed, it keeps the name the place has. Either way the place then reads {@link autoName}.
   */
  readonly name: string;
  /** True for a name the bus will refuse: one character, which is neither empty nor a name. */
  readonly nameInvalid: boolean;
  /** One field or many, expressed once, so every section's control is shaped identically. */
  readonly patch: (next: Partial<WaypointDetailsDraft>) => void;
  /** True while a save is in flight; every control goes inert and the primary spins. */
  readonly pending: boolean;
  /**
   * {@link icon} narrowed to what the picker grid can highlight.
   *
   * An endpoint glyph (`flag-start` / `flag-end`) carried by a backend response reads as "no
   * selection" rather than poisoning the grid's value contract.
   */
  readonly pickerSelection: UserWaypointIcon | null;
  /**
   * Dispatches the steps of the save plan in order, the identity verbs that moved then the
   * details that moved, and closes on success. A save where nothing moved sends nothing and
   * closes. Called while a field withholds the save, it sends nothing and stays open.
   */
  readonly save: () => void;
  readonly setColor: (color: string) => void;
  readonly setDescription: (description: string) => void;
  readonly setIcon: (icon: UserWaypointIcon) => void;
  readonly setName: (name: string) => void;
}

/** What the editor needs to know about the place it is editing and where its writes go. */
interface WaypointDetailsEditorOptions {
  /**
   * The name the place reads once its name field is empty, for the glyph it is asked about:
   * {@link WaypointDetailsEditor.autoName} is its answer for the form's glyph. The mount site
   * answers it, since a point's automatic name counts the place among its siblings.
   */
  readonly autoNameOf: (icon: WaypointIcon | null) => string;
  readonly itineraryId: string;
  /**
   * Called once a save has landed, while the surface that mounted the editor still stands. The
   * surface closes itself; the editor never does.
   */
  readonly onSaved: () => void;
  readonly waypoint: ItineraryWaypoint;
}

/**
 * useWaypointDetailsEditor holds one place's edit in progress.
 *
 * Seeded ONCE from the waypoint, which is why every surface that mounts it is keyed on the
 * waypoint id: opening the editor on a different place remounts with that place's values rather
 * than reconciling one draft into another.
 *
 * It holds the form and decides nothing about a save. Which field withholds it, which verbs go
 * out, in which order and whether anything moved are `waypointSavePlan`'s to answer, asked at
 * every change of the form, and a save sends the plan's steps as it reads them.
 */
export const useWaypointDetailsEditor = ({
  autoNameOf,
  itineraryId,
  onSaved,
  waypoint,
}: WaypointDetailsEditorOptions): WaypointDetailsEditor => {
  const words = useStudioScopedStrings(SECTIONS);
  const { dispatch } = useStudioDispatch();
  const reportFailure = useStudioFailureAlert();

  const [form, setForm] = useState<WaypointDetailsForm>(() => waypointDetailsForm(waypoint));
  const [pending, setPending] = useState(false);

  // One setter per field would be one per member of the draft; this is the same edit expressed
  // once, and it keeps every section's control shaped identically.
  const patch = useCallback((next: Partial<WaypointDetailsDraft>) => {
    setForm((current) => ({ ...current, details: { ...current.details, ...next } }));
  }, []);
  const setColor = useCallback((color: string) => {
    setForm((current) => ({ ...current, color }));
  }, []);
  const setDescription = useCallback((description: string) => {
    setForm((current) => ({ ...current, description }));
  }, []);
  const setIcon = useCallback((icon: UserWaypointIcon) => {
    setForm((current) => ({ ...current, icon }));
  }, []);
  const setName = useCallback((name: string) => {
    setForm((current) => ({ ...current, name }));
  }, []);

  // The plan compares the details as the patch each side would send, which is a pass over the
  // whole form: once per change of the form or of the saved place, and not once per render.
  const plan = useMemo(
    () => waypointSavePlan(itineraryId, waypoint, form),
    [form, itineraryId, waypoint],
  );

  // The plan names the first field that refuses, in the order the sections stand, and the name
  // comes first. The line is the second, so its own field reads its own rule: a line too long
  // behind a name too short still shows its error.
  const nameInvalid = plan.refusal === "nameInvalid";
  const descriptionInvalid = !descriptionSchema.safeParse(form.description).success;

  // Save is withheld, with the field's own sentence, while any section shows an error.
  const confirmDisabledReason =
    plan.refusal === null ? undefined : words.waypointDetails[plan.refusal];

  const pickerSelection =
    form.icon === null ? null : (userWaypointIconSchema.safeParse(form.icon).data ?? null);

  const run = useCallback(async (): Promise<boolean> => {
    // A field that refuses withholds the save: nothing is sent and nothing has landed.
    if (plan.refusal !== null) {
      return false;
    }

    // A plan with no step and no refusal is a save with nothing to send, which has landed.
    if (plan.steps.length === 0) {
      return true;
    }

    setPending(true);

    // The first refusal stops the run: a rename the server turned down leaves the surface open
    // on the value that was refused, with none of the rest applied behind it.
    let outcome: ToolResult = { ok: true, summary: "" };
    for (const step of plan.steps) {
      outcome = await sendSaveStep(dispatch, step);
      if (!outcome.ok) {
        break;
      }
    }

    setPending(false);
    reportFailure(outcome, words.waypointDetails.saveFailed);

    return outcome.ok;
  }, [dispatch, plan, reportFailure, words]);

  // Whether the surface that mounted this editor still stands. A surface is keyed on its place,
  // so a reader who moves to another one while a save is out unmounts this editor under it.
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Exposed as a VOID call: the surface fires it from a click handler, and a handler returning a
  // promise is a floating one at every call site. A refused save reports nothing, which is what
  // keeps the editor open over the value that was refused. A save that lands after its surface
  // has gone tells nobody: `onSaved` closes the dialog, which shows another place by then.
  const fire = useCallback(() => {
    void run().then((ok) => {
      if (ok && mountedRef.current) {
        onSaved();
      }
    });
  }, [onSaved, run]);

  return {
    autoName: autoNameOf(form.icon),
    color: form.color,
    confirmDisabledReason,
    description: form.description,
    descriptionInvalid,
    dirty: plan.changed,
    draft: form.details,
    icon: form.icon,
    name: form.name,
    nameInvalid,
    patch,
    pending,
    pickerSelection,
    save: fire,
    setColor,
    setDescription,
    setIcon,
    setName,
  };
};
