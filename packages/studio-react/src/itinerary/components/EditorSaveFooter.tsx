import { Box, Button, Stack, Tooltip } from "@mantine/core";
import { useCallback, useRef, useState } from "react";

import type { SegmentEditMode } from "@mountaya/elements/data";
import type { MapClient } from "@mountaya/elements/editor";
import { SEGMENT_MIN_VIAS } from "@mountaya/elements/geo";
import {
  buildSegmentEditCommitInput,
  draftPositionCount,
  nextWaypointDefaultName,
  selectActiveDraftSession,
  selectAgentHandoffArmed,
  type ToolResult,
} from "@mountaya/studio";

import { useAgentDriving } from "../../headless/hooks/useAgentDriving.js";
import { useEditActions } from "../../headless/hooks/useEditActions.js";
import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioFailureAlert } from "../../headless/hooks/useStudioFailureAlert.js";
import { useUiStore, useUiStoreApi } from "../../headless/hooks/useUiStore.js";
import { useStudioBillingGate } from "../../headless/providers/billingGate.js";
import { useStudioWritableOrganizations } from "../../headless/providers/organizations.js";
import {
  type ScopedStudioStrings,
  StudioStringsScope,
  useStudioScopedStrings,
} from "../../headless/providers/studioStrings.js";
import { EditActions } from "../../lists/components/EditActions.js";
import { EditShortcutHint } from "../../panels/components/EditShortcutHint.js";
import { SidenavContentFooter } from "../../panels/components/SidenavContentFooter.js";
import { DisabledReason } from "../../primitives/components/DisabledReason.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = [
  "agentLock",
  "editing",
  "failure",
  "itineraryForm",
  "segmentEditor",
  "segments",
  "waypointEditor",
] as const;

/** An override of the words EditorSaveFooter says. */
export type EditorSaveFooterStrings = ScopedStudioStrings<(typeof SECTIONS)[number]>;

/**
 * SuggestSaveCreateFooterProps thread the live map client and the armed segment's
 * commit-relevant fields (its id, mode, and the from-scratch draft name/color, all
 * resolved by EditActions off the active session). The suggest flow arms the seeded
 * segment's edit on "Start from this itinerary", and this footer merges the two steps
 * that edit would otherwise need (a segment Save then a Create) into one.
 */
interface SuggestSaveCreateFooterProps {
  client: MapClient | null;
  draftColor: string | null;
  draftName: string | null;
  itineraryId: string | null;
  segmentId: string;
  segmentMode: SegmentEditMode;
}

/**
 * SuggestSaveCreateFooter is the suggest flow's one-click create (labelled "Create itinerary"):
 * it stands in for the plain segment Save while a suggest-draft segment edit is armed
 * (EditActions renders it in place of its own footer for that case only; import-draft and
 * persisted edits keep the plain Save). One press commits the armed geometry into the suggest
 * draft through the DraftSink (segment.editCommit), then persists the draft as a new itinerary
 * (suggest.commit), so the user is not walked through a Save then a separate Create. The
 * created itinerary opens in view mode, with no edit armed on it.
 *
 * The button carries the same minimum-points floor as the plain segment Save
 * (`segmentHasMinimumPoints`): one press commits the armed geometry, so a below-floor draft
 * that would be refused on commit is disabled up front rather than surfacing an error.
 *
 * It reads the host's billing gate as the staging create footer does: a refused create is
 * handed to the host, which may resolve it in its own words and replay it once resolved. The
 * create replays alone: the segment is already committed by then, so the retry never runs the
 * closed edit again. Every mutation flows through the bus.
 *
 * The button is held from the press until both steps have settled, so a second press runs
 * neither again, and it reads the suggest session's `generating` status for a create the host
 * replayed. A refused segment commit raises the failure alert, as the plain Save does,
 * and creates nothing. A commit that answers `closed: false` creates nothing either: the draft
 * changed while the write was out, so the edit stays open on it and the next press saves it.
 * The shared alert says so, since the press the reader made created no itinerary.
 *
 * While another create's request is out, the button is held with the one-edit rule as its reason:
 * the suggestion's commit would be refused with `edit-in-progress`.
 */
const SuggestSaveCreateFooter = ({
  client,
  draftColor,
  draftName,
  itineraryId,
  segmentId,
  segmentMode,
}: SuggestSaveCreateFooterProps) => {
  const { dispatch } = useStudioDispatch();
  const words = useStudioScopedStrings(SECTIONS);
  const reportFailure = useStudioFailureAlert();
  // While the co-pilot drives, the merged Save & create locks with the rest of the
  // workspace, the same as the plain segment Save in EditActions.
  const agentDriving = useAgentDriving();
  const { defaultOrganizationId } = useStudioWritableOrganizations("itinerary");
  const organizationId = useUiStore((state) => state.suggestSession?.organizationId ?? null);
  // The suggest commit marks the session `generating` while the create request is in
  // flight, so the button shows a loading state for it.
  const generating = useUiStore((state) => state.suggestSession?.status.kind === "generating");
  // Whether another create's request holds the editor. The suggestion's own commit holds it
  // under this session, and that one is shown by the loading state.
  const otherCreateOut = useUiStore(
    (state) => state.editorReservation !== null && state.editorReservation.session !== "suggest",
  );
  // The segment commit changes no store state until its sink answers, so the press itself is
  // what holds the button. The ref refuses a second press that lands before the render does.
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  // The armed segment must carry at least SEGMENT_MIN_VIAS handles before the merged
  // Save & create runs: the same floor the plain segment Save enforces, since one press
  // commits this geometry. Read as a boolean-threshold store selector so the footer
  // re-renders only when the count crosses the floor, not on every draft mutation. Before
  // the first interactive change the seeded start reads off the seed vias (the suggest flow
  // arms the seed with the itinerary's points).
  const segmentHasMinimumPoints = useUiStore((state) => {
    const session = state.segmentEditSession;
    if (!session) {
      return false;
    }

    const count = session.draft ? draftPositionCount(session.draft) : session.seedVias.length;

    return count >= SEGMENT_MIN_VIAS;
  });
  // The armed draft's history, read as two flags so a draft pushed mid-drag renders nothing here.
  const canUndo = useUiStore((state) => (state.segmentEditSession?.past.length ?? 0) > 0);
  const canRedo = useUiStore((state) => (state.segmentEditSession?.future.length ?? 0) > 0);

  // The billing gate is scoped to the draft's owning org (the chosen org, or the writable
  // default when the draft defers to the auth org). A refused create is handed to the host's
  // own resolution, which replays the create once it is settled.
  const billing = useStudioBillingGate(organizationId ?? defaultOrganizationId ?? null);

  // The create replays ALONE on a host retry: the segment is already committed into the
  // draft by the time the create runs, so a refusal → resolution → replay must re-run only
  // the create, never the (now-closed) segment edit.
  //
  // A refusal the gate does not take is said, as the staging footer says one: by the form when
  // the request failed and wrote its error on the session, and by the map alert otherwise.
  const store = useUiStoreApi();
  const createFromDraft = useCallback(async () => {
    const result = await dispatch("studio.itinerary.suggest.commit", {});
    if (result.ok || billing.handleRefusal(result, createFromDraft, "itinerary")) {
      return;
    }
    if (store.getState().suggestSession?.status.kind !== "error") {
      reportFailure(result, words.itineraryForm.createFailed);
    }
  }, [billing, dispatch, reportFailure, store, words]);

  // Create itinerary: commit the armed segment's geometry into the suggest draft (the
  // DraftSink recomputes the candidate), then create the itinerary. A failed segment
  // commit leaves the edit open so the user can correct against the surfaced error; the
  // create runs only once the geometry lands and the edit is closed.
  const saveAndCreate = useCallback(async () => {
    if (savingRef.current || otherCreateOut) {
      return;
    }

    savingRef.current = true;
    setSaving(true);

    try {
      const vias = client?.getSegmentDraft() ?? [];
      // A handle is a longitude and a latitude. A position that holds fewer is no handle, and
      // the commit's own floor answers for a draft left short by it.
      const coordinates = vias.flatMap((via): [number, number][] => {
        const [longitude, latitude] = via;

        return longitude === undefined || latitude === undefined ? [] : [[longitude, latitude]];
      });
      const committed = await dispatch(
        "studio.itinerary.segment.editCommit",
        buildSegmentEditCommitInput({
          coordinates,
          draftColor,
          draftName,
          itineraryId,
          mode: segmentMode,
          segmentId,
        }),
      );
      if (!committed.ok) {
        reportFailure(committed, words.segmentEditor.saveFailed);

        return;
      }

      if (!committed.data.closed) {
        // The route is saved into the draft and the edit is open on what changed since. The
        // press created nothing, which the footer has no slot to say.
        void dispatch("studio.alert.show", {
          level: "warning",
          message: words.editing.changedWhileSaving,
        });

        return;
      }

      await createFromDraft();
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [
    client,
    createFromDraft,
    dispatch,
    draftColor,
    draftName,
    itineraryId,
    otherCreateOut,
    reportFailure,
    segmentId,
    segmentMode,
    words,
  ]);

  const button = (
    <Button
      disabled={agentDriving || !segmentHasMinimumPoints || otherCreateOut}
      fullWidth
      loading={saving || generating}
      onClick={() => void saveAndCreate()}
      size="sm"
    >
      {words.itineraryForm.createFromSuggestion}
      {/* The tooltip opens on hover alone, so the reason also rides the button's name. */}
      {otherCreateOut ? <DisabledReason>{words.failure["edit-in-progress"]}</DisabledReason> : null}
    </Button>
  );

  return (
    <SidenavContentFooter>
      <Stack gap="xxs">
        {/* Enter commits the route into the suggestion, as the keymap does for any segment
            edit; the create itself is this button's alone. */}
        {agentDriving || client === null ? null : (
          <EditShortcutHint
            canCommit={segmentHasMinimumPoints}
            canRedo={canRedo}
            canUndo={canUndo}
            escape="cancel"
          />
        )}
        {otherCreateOut ? (
          <Tooltip label={words.failure["edit-in-progress"]}>
            {/* A disabled Button does not bubble pointer events to its Tooltip parent, so the
                Box shim is the hover surface that keeps the reason reachable. */}
            <Box>{button}</Box>
          </Tooltip>
        ) : (
          button
        )}
      </Stack>
    </SidenavContentFooter>
  );
};

/** EditorSaveFooterProps scope the footer's save to an itinerary and a map. */
export interface EditorSaveFooterProps {
  /**
   * The live map client, the segment family's draft source: a segment's handles live on the
   * canvas, not in the store. The waypoint family ignores it.
   */
  client: MapClient | null;
  /**
   * The itinerary every save is sent for, or null over a staged draft, whose saves the studio
   * writes into the draft.
   */
  itineraryId: string | null;
  /**
   * Overrides the words this surface says, for this surface only.
   *
   * Folded onto whatever the provider resolved, so an override naming one key leaves the rest of
   * the section alone, and carried down to the rows and pickers this surface mounts. Scoped to
   * the sections it renders: a key it never says is a type error rather than a silent no-op.
   */
  readonly strings?: EditorSaveFooterStrings | undefined;
}

/**
 * EditorSaveFooter seats the published Save at the foot of the sidenav panel.
 *
 * What it adds to `<EditActions>` is everything about THIS panel rather than about
 * saving: the sticky chrome the secondary sidenav pins its primary action in, the localized
 * verbs, and the one flow whose Save is not a save at all. A suggest-draft segment edit
 * merges the segment commit and the itinerary create into a single "Create itinerary"
 * press, so it stands in for the footer entirely.
 *
 * The frame is drawn only when a session is armed, which is why `useEditActions` is read here
 * as well as inside the component: the footer carries a divider and a background, so an empty
 * one is a line across the panel with nothing above it. Both reads see the same store, so they
 * cannot disagree about whether anything is open.
 */
export const EditorSaveFooter = ({ client, itineraryId, strings }: EditorSaveFooterProps) => {
  const { dispatch } = useStudioDispatch();
  const store = useUiStoreApi();
  const words = useStudioScopedStrings(SECTIONS, strings);
  const reportFailure = useStudioFailureAlert();
  const { canSave, family } = useEditActions();
  const agentDriving = useAgentDriving();

  // The run's hand-off carve-out. editPropose opens a live edit and leaves it armed on purpose,
  // for the user to adjust and save while the run keeps going.
  const handedBack = useUiStore(selectAgentHandoffArmed);

  // The armed session's history, as two flags, so a draft pushed mid-drag renders nothing here.
  // The family is read in the order `useEditActions` reads it.
  const canUndo = useUiStore(
    (state) => ((state.segmentEditSession ?? state.waypointEditSession)?.past.length ?? 0) > 0,
  );
  const canRedo = useUiStore(
    (state) => ((state.segmentEditSession ?? state.waypointEditSession)?.future.length ?? 0) > 0,
  );

  // A suggest-draft segment edit is the one session this footer does not save: "Start from this
  // itinerary" arms it, and one press commits the route into the draft then creates the
  // itinerary. Import-draft and persisted edits keep the plain Save. The question is whether
  // the draft that answers for the editor is the suggestion's.
  const suggestDraft = useUiStore((state) => {
    const answering = selectActiveDraftSession(state);

    return answering !== null && answering === state.suggestSession;
  });
  const segmentId = useUiStore((state) => state.segmentEditSession?.segmentId ?? null);
  const segmentMode = useUiStore((state) => state.segmentEditSession?.mode ?? null);
  const draftName = useUiStore((state) => state.segmentEditSession?.draftName ?? null);
  const draftColor = useUiStore((state) => state.segmentEditSession?.draftColor ?? null);

  // A from-scratch waypoint left unnamed persists the occurrence-aware icon label ("Water #2")
  // rather than an empty name, so the saved waypoint reads the same on the map sprite and in a
  // GPX or GeoJSON export. It has to land on the draft BEFORE the commit reads it, which is
  // what the published save's before-hook is for. A user-typed name is never clobbered, and a
  // move keeps its name: only a blank create gets the label injected. The session and the
  // waypoints the editor shows (a staged draft's while one answers for it, the open itinerary's
  // otherwise) are read at the press, and the name is the studio's own rule's.
  const beforeSave = useCallback(async () => {
    const state = store.getState();
    const session = state.waypointEditSession;
    if (session === null || session.intent !== "create" || session.draft.name !== "") {
      return;
    }

    const name = nextWaypointDefaultName(
      selectActiveDraftSession(state)?.draft?.waypoints ?? state.activeItinerary?.waypoints ?? [],
      session.draft.icon,
      words.waypointEditor.iconName,
    );
    await dispatch("studio.itinerary.waypoint.editSetName", {
      name,
      waypointId: session.waypointId,
    });
  }, [dispatch, store, words]);

  const onRefused = useCallback(
    (result: ToolResult) => {
      // The commit is where a draft meets the server's own rules, and a refused save leaves the
      // session open with the footer looking exactly as it did before the press. The sentence
      // names the entity the press saved.
      reportFailure(
        result,
        family === "waypoint" ? words.waypointEditor.saveFailed : words.segmentEditor.saveFailed,
      );
    },
    [family, words, reportFailure],
  );

  if (family === null) {
    return null;
  }

  if (suggestDraft && segmentId !== null && segmentMode !== null) {
    return (
      <StudioStringsScope sections={SECTIONS} strings={strings}>
        <SuggestSaveCreateFooter
          client={client}
          draftColor={draftColor}
          draftName={draftName}
          itineraryId={itineraryId}
          segmentId={segmentId}
          segmentMode={segmentMode}
        />
      </StudioStringsScope>
    );
  }

  return (
    <StudioStringsScope sections={SECTIONS} strings={strings}>
      <SidenavContentFooter>
        <Stack gap="xxs">
          {/* The keys answer only while the map's editing keyboard is bound, which a run that
              did not hand the edit back takes away along with the Save. */}
          {client === null || (agentDriving && !handedBack) ? null : (
            <EditShortcutHint
              canCommit={canSave}
              canRedo={canRedo}
              canUndo={canUndo}
              escape="cancel"
            />
          )}
          <EditActions
            agentLockHint={words.agentLock.rowLocked}
            beforeSave={beforeSave}
            draftSource={client}
            handedBack={handedBack}
            itineraryId={itineraryId}
            onRefused={onRefused}
          />
        </Stack>
      </SidenavContentFooter>
    </StudioStringsScope>
  );
};
