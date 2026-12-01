import { Text } from "@mantine/core";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { useCollections } from "@mountaya/client-react";
import { useMountayaLanguage } from "@mountaya/elements-react";
import { localizedName } from "@mountaya/elements/i18n";
import {
  activityForId,
  canEditOwnedResource,
  defaultSpeedForActivity,
  type StudioToolContext,
  selectActiveEditEngine,
  type ToolFailure,
} from "@mountaya/studio";
import {
  type ZoneFormConfig,
  ZoneFormEngine,
  type ZoneFormSnapshot,
} from "@mountaya/studio/engines";
import type { StudioIds } from "@mountaya/studio/seams";
import { mapToolError } from "@mountaya/studio/strings";

import { CollectionMultiSelect } from "../../collections/components/CollectionMultiSelect.js";
import { useEveryPage } from "../../collections/hooks/useEveryPage.js";
import { useAgentDriving } from "../../headless/hooks/useAgentDriving.js";
import {
  useActiveZoneResource,
  usePeerLockHolderId,
} from "../../headless/hooks/useCollabResources.js";
import { useEscapeKey } from "../../headless/hooks/useEscapeKey.js";
import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioUnits } from "../../headless/hooks/useStudioUnits.js";
import { useStudioUserId } from "../../headless/hooks/useStudioUserId.js";
import { useUiStore, useUiStoreApi } from "../../headless/hooks/useUiStore.js";
import {
  useStudioOrganizations,
  useStudioWritableOrganizations,
} from "../../headless/providers/organizations.js";
import {
  useStudioActivities,
  useStudioContext,
  useStudioMapSeams,
} from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { ActivitySelect } from "../../itinerary/components/ActivitySelect.js";
import { keyTakenNearer, watchNearerEscape } from "../../map/rules/nearerEscape.js";
import { EditShortcutHint } from "../../panels/components/EditShortcutHint.js";
import { SidenavFormActions } from "../../panels/components/SidenavFormActions.js";
import { StudioFormStack } from "../../panels/components/StudioFormStack.js";
import { FormErrorAlert } from "../../primitives/components/FormErrorAlert.js";
import { OrganizationSelect } from "../../primitives/components/OrganizationSelect.js";
import { ZoneAvailabilityFields } from "./ZoneAvailabilityFields.js";
import { ZoneInheritedContext } from "./ZoneInheritedContext.js";
import { ZoneMetadataFields } from "./ZoneMetadataFields.js";
import { ZoneMethodSelect } from "./ZoneMethodSelect.js";
import { ZoneModeSelect } from "./ZoneModeSelect.js";
import { ZoneReachabilityFields } from "./ZoneReachabilityFields.js";
import { ZoneVisibility } from "./ZoneVisibility.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = [
  "actions",
  "editing",
  "failure",
  "formError",
  "itineraryForm",
  "organizationScope",
  "organizationSelect",
  "privacy",
  "segments",
  "suggest",
  "zoneForm",
] as const;

/** ZoneFormBinding is what {@link useZoneFormBinding} hands the form. */
interface ZoneFormBinding {
  /** The engine, for the form's commands. */
  readonly engine: ZoneFormEngine;
  /** The engine's answer, which the form renders from. */
  readonly form: ZoneFormSnapshot;
}

/**
 * useZoneFormBinding does what React must around a `ZoneFormEngine`: hold one for the store's
 * life, hand it the host's seams after every render, and re-render when its snapshot changes.
 */
const useZoneFormBinding = (config: ZoneFormConfig): ZoneFormBinding => {
  const ui = useUiStoreApi();
  // The ids seam: the tool context's when it names one, the host's otherwise, as a handler reads.
  const seams = useStudioMapSeams();
  const ids = useStudioContext<StudioToolContext>().context?.ids ?? seams.ids;
  // An engine takes its ids for life, and a host may hand over another seam after the form
  // mounted, which its handlers read on their next dispatch. So every engine is given the one
  // reader below, which asks whichever seam the latest commit carried. A zone's id is minted by
  // a click, which comes after that commit's effect wrote the seam.
  const idsRef = useRef(ids);
  const [latestIds] = useState<StudioIds>(() => ({ next: () => idsRef.current.next() }));

  // The engine is held with the store it reads. Constructing one has no side effect, so the
  // render that carries another store builds the engine for it at once: React discards this
  // pass and renders again with the new one before anything commits.
  const [held, setHeld] = useState(() => ({
    engine: new ZoneFormEngine({ ...config, ids: latestIds, ui }),
    ui,
  }));
  if (held.ui !== ui) {
    setHeld({ engine: new ZoneFormEngine({ ...config, ids: latestIds, ui }), ui });
  }
  const { engine } = held;

  // Both callbacks are stable for the engine's life. `useSyncExternalStore` subscribes to the
  // function it is handed, so a fresh closure per render would park and resume on every one,
  // and the subscription is the engine's lifecycle. A server render reads the same snapshot.
  const subscribe = useCallback((listener: () => void) => engine.subscribe(listener), [engine]);
  const getSnapshot = useCallback(() => engine.getSnapshot(), [engine]);
  const form = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  // After every render, with no dependency list: the engine is what knows which change seeds
  // a field, and an unchanged configuration costs it a comparison. The ids seam of this render
  // is handed over with it.
  useEffect(() => {
    idsRef.current = ids;
    engine.configure(config);
  });

  return { engine, form };
};

/**
 * useZoneCreateInheritance reads what a create begun inside an open itinerary takes from it: the
 * itinerary, and the collections it belongs to.
 */
const useZoneCreateInheritance = (isCreating: boolean) => {
  const inheritsItinerary = useUiStore((state) => state.zoneCreateInheritsItinerary);
  const openItinerary = useUiStore((state) => state.activeItinerary);

  // The inheritance only holds while the itinerary it reads from is actually open: the flag and
  // the itinerary are separate store slots, and a panel showing a line about an itinerary that
  // is gone would be worse than showing the pickers.
  const itinerary = isCreating && inheritsItinerary ? openItinerary : null;

  // An inherited create takes the open itinerary's collections. Membership is a listing of the
  // collections holding the itinerary and not a field on it, so it is a read of its own, read to
  // its last page. With no itinerary to inherit from the read stays disabled, which is every case
  // but this one.
  const holding = useCollections(
    { itinerary_id: itinerary?.id ?? "" },
    { enabled: itinerary !== null },
  );
  useEveryPage(holding);
  const collections = useMemo(() => holding.data ?? [], [holding.data]);
  const collectionIds = useMemo(() => collections.map((entry) => entry.id), [collections]);

  return { collectionIds, collections, itinerary };
};

/** ZoneFormPartProps are what each part of the form is laid out from. */
interface ZoneFormPartProps {
  /** Whether the reader may change nothing: no permission, a peer's lock or the co-pilot's turn. */
  readonly disabled: boolean;
  /** The engine, for the part's edits. */
  readonly engine: ZoneFormEngine;
  /** The engine's answer, which the part renders from. */
  readonly form: ZoneFormSnapshot;
}

/**
 * ZoneFormOpeningChoices is where a create is filed and how it is authored: the organization,
 * the collections and the method.
 */
const ZoneFormOpeningChoices = ({ disabled, engine, form }: ZoneFormPartProps) => {
  const { fields, method } = form;

  // The collections picker takes an array it may change, where the snapshot's is read-only.
  const collectionIds = useMemo(() => [...fields.collectionIds], [fields.collectionIds]);

  return (
    <>
      <OrganizationSelect
        disabled={disabled}
        onChange={(organizationId) => engine.edit({ organizationId })}
        resource="zone"
        value={fields.organizationId}
      />
      <CollectionMultiSelect
        disabled={disabled}
        mode="controlled"
        onChange={(next) => engine.edit({ collectionIds: next })}
        organizationId={fields.organizationId}
        value={collectionIds}
      />
      <ZoneMethodSelect
        disabled={disabled}
        onChange={(next) => engine.setMethod(next)}
        value={method}
      />
    </>
  );
};

/**
 * ZoneFormReachability is a computed zone's extent, stated as the live query it is generated
 * from: the origin, the activity, the measure, the budget and the pace.
 *
 * A save the API refused for that query reads here, under its fields, in the API's own sentence:
 * the area it computed cannot be stored as a zone, and the origin or the budget is what the
 * reader changes to answer it. It is no failed save, so the line above the action stays clear.
 */
const ZoneFormReachability = ({
  disabled,
  engine,
  form,
  inheriting,
}: ZoneFormPartProps & { readonly inheriting: boolean }) => {
  const words = useStudioScopedStrings(SECTIONS);
  const language = useMountayaLanguage();
  const { length, pace } = useStudioUnits();
  const catalog = useStudioActivities();
  const createOrigin = useUiStore((state) => state.zoneCreateOrigin);
  const originPicking = useUiStore((state) => state.zoneOriginPicking);
  const { fields } = form;

  const activity = fields.activityId === null ? null : activityForId(catalog, fields.activityId);
  const sourceError =
    form.sourceFailure === null
      ? null
      : mapToolError(form.sourceFailure, { copy: words.formError, resource: "zone" });

  return (
    <>
      <ZoneReachabilityFields
        // Only routable activities are offered: an activity with no routing profile has no
        // reachable area, and the API refuses it. The guide link rides along: a sidenav panel has
        // no dialog for it to collide with. An inherited create offers nothing here: the itinerary
        // the zone was begun inside already answered it, and the context line above says so.
        activity={
          inheriting ? null : (
            <ActivitySelect
              capability="directions"
              categories={catalog}
              language={language}
              locked={disabled}
              onChange={(activityId) => engine.edit({ activityId })}
              value={fields.activityId}
            />
          )
        }
        defaultSpeedKmh={defaultSpeedForActivity(activity?.capabilities)}
        disabled={disabled}
        length={length}
        onBeginOriginPick={() => engine.beginOriginPick()}
        onRangeChange={(range) => engine.edit({ range })}
        onRangeTypeChange={(rangeType) => engine.edit({ rangeType })}
        onSpeedChange={(speedKmh) => engine.edit({ speedKmh })}
        origin={createOrigin}
        pace={pace}
        picking={originPicking}
        range={fields.range}
        rangeType={fields.rangeType}
        speedKmh={fields.speedKmh}
      />
      <FormErrorAlert message={sourceError} />
    </>
  );
};

/**
 * ZoneFormDetails is what describes a zone once it has an extent: the name, the description,
 * the severity and the availability window.
 */
const ZoneFormDetails = ({ disabled, engine, form }: ZoneFormPartProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const { fields } = form;

  // A COMPUTED zone has no availability question: its extent is a travel budget, not a period,
  // so the panel omits the window and offers no toggle that means nothing there. The bounds are
  // still shown when a saved computed zone carries one: hiding a value that persists would
  // strand it, editable by nothing.
  const showAvailability =
    form.method !== "reachability" || fields.startAt !== null || fields.endAt !== null;

  return (
    <>
      <ZoneMetadataFields
        description={fields.description}
        descriptionError={form.descriptionValid ? undefined : words.zoneForm.descriptionError}
        disabled={disabled}
        level={fields.level}
        name={fields.name}
        nameError={fields.name.length > 0 && !form.nameValid ? words.zoneForm.nameError : undefined}
        onDescriptionChange={(description) => engine.edit({ description })}
        onLevelChange={(level) => engine.edit({ level })}
        onNameChange={(name) => engine.edit({ name })}
      />
      {showAvailability ? (
        <ZoneAvailabilityFields
          dateError={form.windowValid ? undefined : words.zoneForm.dateError}
          disabled={disabled}
          endAt={fields.endAt}
          onEndChange={(endAt) => engine.edit({ endAt })}
          onStartChange={(startAt) => engine.edit({ startAt })}
          onWindowToggle={(windowOpen) => engine.edit({ windowOpen })}
          startAt={fields.startAt}
          windowOpen={fields.windowOpen}
        />
      ) : null}
    </>
  );
};

/**
 * ZoneForm is the single zone authoring surface in the sidenav: one form that creates a zone by
 * hand or by reachability, and edits either kind afterwards.
 *
 * The machine is `ZoneFormEngine` in `@mountaya/studio/engines`. It holds the fields, seeds them
 * from the zone the store binds or from a create's defaults, keeps a create's name following its
 * parameters until the reader types one, asks for the reachability preview once the parameters
 * hold still, decides when Save is offered and ready, and saves through the one tool the form's
 * state calls for. Every mutation it makes goes through the bus, the one mutation surface: the
 * form never writes the store and never touches the draw engine. This component does only what
 * React must: hold the engine for the store's life, hand it the host's seams after every render,
 * re-render when its snapshot changes, and lay the fields out.
 *
 * `method` is the one branch key, and the engine derives it: a create reads the seeded method,
 * an EDIT derives it from whether the saved zone carries a `source`. So a computed zone shows the
 * parameters it is generated from exactly where a drawn zone shows its locked shape, and neither
 * mode needs its own copy of the fields around them.
 *
 * A DRAWN create is two steps, because there is nothing to describe until a shape exists.
 *
 * - Step 1, Define: the owning organization, the collections, the method and the shape, then
 *   "Create and draw on map", which mints a client zone id through the `ids` seam as it stands
 *   at the click (the tool context's when it names one, the host's otherwise) and arms the
 *   engine. Arming IS the step change, so the step is derived from the session and cannot fall
 *   out of sync with the engine. A zone cannot persist empty, so this arms and does not persist.
 * - Step 2, Details: the name, the description, the severity and the availability window, then
 *   Save. The name is required and the description is not.
 *
 * A REACHABILITY create is one surface with one action: the origin, activity, measure, budget and
 * pace, painting a live preview on the map as they change, beside the details. Nothing is armed,
 * since there is nothing to draw, and its extent is a query whose every field is a value.
 *
 * A create begun from the map INSIDE an open itinerary inherits that itinerary's organization,
 * collections and activity, and shows a line naming them in place of the three pickers (see
 * `ZoneInheritedContext`). The sidenav's own zone entry inherits nothing, because no itinerary
 * need be open there at all.
 *
 * An EDIT is not stepped: everything about a saved zone sits on one surface, because there is no
 * order to impose on decisions already made. Its visibility sits there too, and is the one field
 * saved apart from Save: a flip between private and public is acknowledged and written at once,
 * as an itinerary's is, since it changes what every collection embed draws. A create lands
 * private, as an itinerary does. A DRAWN zone opens with its reshape armed and Save
 * commits the reshaped geometry. A COMPUTED zone opens unarmed and its parameters are editable in
 * place: Save re-sends the source, which the API recomputes from. Reshaping a computed zone by
 * hand is a deliberate action in the panel header's menu, behind a warning, because it replaces
 * the query with the drawn shape one-way.
 *
 * Save is the footer's one button. Above it, a dimmed line names the keyboard shortcuts that act
 * on the zone right now: undo and redo while the drawn shape has a step on that side of its
 * history, Escape (back to the list over a saved zone, cancelling the draw over a create), and
 * Enter while Save would go through.
 *
 * Permission gate: every input and Save are disabled unless the reader may edit the active zone
 * (a write role in its organization, or its creator for a personal zone). The API's write is
 * authoritative; this is the affordance-level mirror, so a read-only viewer cannot begin an edit
 * they could not save. It is computed here, from this render's reader, where the engine learns
 * of a changed reader only after the render: the snapshot holds what follows from the store and
 * the fields, and what follows from the reader alone is this render's to say.
 *
 * Escape over a saved zone is this surface's own: it binds the key on the window and dispatches
 * `studio.sidenav.back`, the path a back affordance takes, which asks about an armed reshape
 * before it tears it down. The binding stands while a saved zone is bound, and a press is taken
 * unless a segment edit or a waypoint session is armed behind the zone, which is the nearer thing
 * and takes it, or the co-pilot is driving, or a surface nearer the press took it
 * (`keyTakenNearer`): a dialog inside the studio (an element with the `dialog` or the
 * `alertdialog` role, or a native `<dialog>`), an open list it closed (a select, a combobox, a
 * menu), or a default prevented. A dialog closes on the key itself, so the press that dismisses
 * the confirm the verb raised asks nothing again, and a dialog a host mounts the studio in takes
 * no key from it. A create binds nothing, since its Escape is the draw's own cancel. A host that
 * mounts the form binds no Escape of its own to the same verb: one press would dispatch it
 * twice.
 *
 * Another store is another form: the engine is held per store, so the render that carries a
 * replaced store reads a fresh engine seeded from it and never the previous store's fields.
 * Nothing is disposed on unmount: unsubscribing parks the engine, which drops the pending
 * preview, and which survives StrictMode tearing an effect down and setting it up again with
 * the same object. A server render reads the same snapshot, which a parked engine seeds on the
 * read.
 */
export const ZoneForm = () => {
  const language = useMountayaLanguage();
  const words = useStudioScopedStrings(SECTIONS);
  const { dispatch } = useStudioDispatch();

  const currentUserId = useStudioUserId();
  const { writable, writeRefusal } = useStudioOrganizations();
  const { writableOrgIds } = writable;
  // A zone create preselects an organization that takes a zone: the personal space holds none.
  const { defaultOrganizationId } = useStudioWritableOrganizations("zone");
  const catalog = useStudioActivities();

  // What this surface reads of the store itself: the saved zone the panel is bound to (for the
  // permission gate and the peer lock), and the itinerary a create was begun inside.
  const activeZone = useUiStore((state) => state.activeZone);

  const isCreating = activeZone === null;
  const {
    collectionIds: inheritedCollectionIds,
    collections: inheritedCollections,
    itinerary: inheritedItinerary,
  } = useZoneCreateInheritance(isCreating);
  const inheriting = inheritedItinerary !== null;

  const { engine, form } = useZoneFormBinding({
    activities: catalog,
    defaultOrganizationId,
    dispatch,
    inheritedCollectionIds,
    language,
    strings: words,
    userId: currentUserId,
    writableOrganizationIds: writableOrgIds,
  });

  const { armed, fields, method } = form;
  const isReachability = method === "reachability";

  // Whether the scope the zone is written in takes it, as the host's scope seam answers: the
  // organization a create names, and a saved zone's own. The personal space holds no zone and an
  // organization whose agreement does not include Map Studio takes none, so the surface reads
  // only, and says why, rather than offering a save the API refuses.
  const scopeRefusal =
    writeRefusal?.("zone", isCreating ? fields.organizationId : activeZone.organization_id) ?? null;

  // canEdit: a write role in the active zone's organization, whoever created it (the same grant
  // the API enforces, mirrored here so the inputs are disabled when a save would be refused). A
  // personal zone is owned by no organization, so only its creator may edit it. While creating
  // there is no active zone to gate. Either way, the zone's scope has to take the write.
  const canEdit =
    scopeRefusal === null &&
    (isCreating ||
      canEditOwnedResource(
        { createdById: activeZone.created_by.id, organizationId: activeZone.organization_id },
        currentUserId,
        writableOrgIds,
      ));

  const zoneResource = useActiveZoneResource();
  const peerLockHolderId = usePeerLockHolderId(zoneResource, "zone", activeZone?.id ?? null);
  const peerLocked = peerLockHolderId !== null;
  const agentDriving = useAgentDriving();

  const activity = fields.activityId === null ? null : activityForId(catalog, fields.activityId);

  // The draw create's first phase, where the zone gets its extent: a shape is chosen and the
  // engine is not armed yet. It is the ONE surface in this panel that still withholds the
  // details, and the break is physical, not a wizard step: there is nothing to describe until a
  // shape exists, and arming the engine IS the change, so the phase is derived from `armed` and
  // cannot fall out of step with it.
  //
  // A COMPUTED create has no such break: its extent is a query whose every field is a value, so
  // the parameters and the details are one surface with one action, and a preview paints the
  // shape on the map as the fields change.
  const drawDefining = isCreating && !isReachability && !armed;
  const modeLocked = !isCreating || armed;

  const inputsDisabled = !canEdit || peerLocked || agentDriving;

  // The failures the engine keeps, in the reader's words. A failed preview shows the reason the
  // API gave when it gave one: the two ways a reachability zone goes wrong (no routable way near
  // the origin, an activity that cannot be routed) are both fixed by changing a field, and
  // per-code copy names neither. A refused origin pick and a refused draw are kept the same way,
  // each until the engine drops it: nothing armed, so the form is where the reader learns why.
  const worded = (failure: ToolFailure | null): string | null =>
    failure === null ? null : mapToolError(failure, { copy: words.formError, resource: "zone" });
  const previewError = form.previewFailure?.detail ?? worded(form.previewFailure);
  const pickError = worded(form.pickFailure);
  const drawError = worded(form.drawFailure);
  const errorMessage = worded(form.saveFailure);

  // The engine says whether the fields are worth saving; who may save them is this surface's to
  // add: the permission gate, a peer's lock and the co-pilot's turn.
  const saveDisabled = !canEdit || peerLocked || agentDriving || !form.saveReady;

  // The armed draft's history, read as two flags so a draft pushed mid-drag renders nothing here.
  const canUndo = useUiStore((state) => (state.zoneEditSession?.past.length ?? 0) > 0);
  const canRedo = useUiStore((state) => (state.zoneEditSession?.future.length ?? 0) > 0);
  // The keys that act on the zone now. The map's editing keyboard binds undo, redo and Enter
  // while the shape is armed, and Escape too over a create; over a saved zone Escape is this
  // surface's own, bound below, and goes back. The co-pilot's turn takes every one of them.
  const shortcuts = agentDriving ? null : (
    <EditShortcutHint
      canCommit={armed && !saveDisabled}
      canRedo={armed && canRedo}
      canUndo={armed && canUndo}
      escape={isCreating ? (armed ? "cancel" : null) : "back"}
    />
  );

  // Escape over a bound zone routes back through `studio.sidenav.back`, the path a back
  // affordance takes, which asks about an armed reshape before it tears it down. The editing
  // keyboard leaves that press to this surface while a saved zone is bound, so a host that
  // mounts the form alone has a taker for it. A create binds none: its Escape is the draw's own
  // cancel.
  //
  // What stands around the zone is read when the key lands. A segment edit or a waypoint
  // session armed behind the zone is the nearer thing and takes the press, so one press is one
  // action. The co-pilot's turn takes none, by the lock the fields read.
  //
  // A press a nearer surface took is that surface's: a dialog's (the confirm this verb raises
  // over an armed reshape closes on Escape, and dispatched again the verb would ask again), an
  // open list's the press closed, and one whose default was prevented.
  const uiStore = useUiStoreApi();
  useEffect(() => {
    watchNearerEscape();
  }, []);
  useEscapeKey((event) => {
    if (keyTakenNearer(event)) {
      return;
    }

    const state = uiStore.getState();
    const armedBehind = selectActiveEditEngine(state)?.kind ?? null;
    if (state.agentDriving || (armedBehind !== null && armedBehind !== "zone")) {
      return;
    }

    void dispatch("studio.sidenav.back", {});
  }, !isCreating);

  return (
    // The form fills the panel height so its footer seats at the very bottom in every mode.
    // Unconditional, unlike the itinerary form's create-only fill: the itinerary panel follows
    // its edit form with the segment and waypoint lists, which must flow after it, while the
    // zone panel renders nothing below this, so a form that sized to its content would leave the
    // action stranded mid-panel.
    <StudioFormStack flex={1}>
      {scopeRefusal !== null ? (
        <Text c="dimmed">{words.zoneForm.scopeRefused[scopeRefusal]}</Text>
      ) : !canEdit ? (
        <Text c="dimmed">{words.zoneForm.readOnly}</Text>
      ) : null}

      {/* What the create took from the itinerary it was begun inside, in place of the
          three pickers it does not show. It rides at the top because it is context
          for the whole flow and not for any one part of it. */}
      {inheriting ? (
        <ZoneInheritedContext
          activityName={activity ? localizedName(activity, language) : null}
          activitySlug={activity?.slug ?? null}
          collections={inheritedCollections.map((entry) => entry.name)}
          name={inheritedItinerary.name}
        />
      ) : null}

      {/* Where the zone is filed and how it is authored: a create's opening choices,
          and never a persisted record's (the organization rule the itinerary form follows).
          The single `!armed` covers both methods: a draw create fixes its organization the
          moment it arms the engine, and a computed create never arms at all. */}
      {isCreating && !inheriting && !armed ? (
        <ZoneFormOpeningChoices disabled={inputsDisabled} engine={engine} form={form} />
      ) : null}

      {/* The extent. A computed zone states it as the live query it is generated from:
          the fields ARE the record of it in both modes, so nothing above them restates
          the same parameters back in prose. */}
      {isReachability ? (
        <ZoneFormReachability
          disabled={inputsDisabled}
          engine={engine}
          form={form}
          inheriting={inheriting}
        />
      ) : (
        <ZoneModeSelect
          locked={modeLocked || inputsDisabled}
          onChange={(mode) => engine.edit({ mode })}
          value={fields.mode}
        />
      )}

      {drawDefining ? null : (
        <ZoneFormDetails disabled={inputsDisabled} engine={engine} form={form} />
      )}

      {/* A saved zone's visibility, which is saved apart from the form, behind an
          acknowledgement, as an itinerary's is. A create is private, as an itinerary's
          is, and its visibility is chosen once it exists. */}
      {isCreating ? null : (
        <ZoneVisibility
          disabled={inputsDisabled}
          isPrivate={activeZone.is_private}
          zoneId={activeZone.id}
        />
      )}

      {/* The preview failure sits with the parameters that caused it, above the commit
          error, so the two never read as one problem. A refused pick is about the same
          parameters, and a refused draw about the action below. */}
      <FormErrorAlert message={pickError} />
      <FormErrorAlert message={previewError} />
      <FormErrorAlert message={drawError} />
      <FormErrorAlert message={errorMessage} />

      {drawDefining ? (
        <SidenavFormActions
          onPrimary={() => engine.beginDraw()}
          primaryDisabled={inputsDisabled || fields.mode === null}
          primaryLabel={words.zoneForm.createAndDraw}
        />
      ) : form.saveOffered ? (
        <SidenavFormActions
          onPrimary={() => void engine.save()}
          primaryDisabled={saveDisabled}
          primaryLabel={isCreating ? words.zoneForm.create : words.zoneForm.save}
          primaryLoading={form.saving}
          shortcuts={shortcuts}
        />
      ) : null}
    </StudioFormStack>
  );
};
