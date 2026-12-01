import { Group, Loader, Text } from "@mantine/core";
import {
  type FocusEvent,
  type KeyboardEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import { useMountayaLanguage } from "@mountaya/elements-react";
import type { ItineraryWithDetails } from "@mountaya/elements/data";
import {
  activityForId,
  createFormChanged,
  displayNameSchema,
  firstActivityId,
  firstSegmentEditInput,
  generateFriendlyName,
  type StudioToolContext,
  selectActiveDraftSession,
  selectEditorTakenBy,
} from "@mountaya/studio";
import {
  type DraftEditorFlow,
  EMPTY_STRINGS,
  mapToolError,
  toolNamesFor,
} from "@mountaya/studio/strings";

import { CollectionMultiSelect } from "../../collections/components/CollectionMultiSelect.js";
import { useReportUnsavedForm } from "../../guards/hooks/useReportUnsavedForm.js";
import { useAgentDriving } from "../../headless/hooks/useAgentDriving.js";
import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioUrl } from "../../headless/hooks/useStudioUrl.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useUiStoreShallow } from "../../headless/hooks/useUiStoreShallow.js";
import { useStudioBillingGate } from "../../headless/providers/billingGate.js";
import { useStudioWritableOrganizations } from "../../headless/providers/organizations.js";
import {
  useStudioActivities,
  useStudioDispatchSlice,
  useStudioMapSeams,
} from "../../headless/providers/studio.js";
import {
  type ScopedStudioStrings,
  StudioStringsScope,
  useStudioScopedStrings,
} from "../../headless/providers/studioStrings.js";
import { useItineraryUsage } from "../../hooks/useAgreementLimits.js";
import { SidenavFormActions } from "../../panels/components/SidenavFormActions.js";
import { StudioFormStack } from "../../panels/components/StudioFormStack.js";
import { FormErrorAlert } from "../../primitives/components/FormErrorAlert.js";
import { OrganizationSelect } from "../../primitives/components/OrganizationSelect.js";
import { iconSizes } from "../../rules/sizing.js";
import { useFriendlyNameBanks } from "../hooks/useFriendlyNameBanks.js";
import { useItineraryEditable } from "../hooks/useItineraryEditable.js";
import { useSeedDraftOrganization } from "../hooks/useSeedDraftOrganization.js";
import { ItineraryIdentityFields } from "./ItineraryIdentityFields.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = [
  "failure",
  "formError",
  "itineraryForm",
  "organizationScope",
  "organizationSelect",
] as const;

/** An override of the words ItineraryForm says. */
export type ItineraryFormStrings = ScopedStudioStrings<(typeof SECTIONS)[number]>;

/**
 * ItineraryFormProps choose which of the form's three modes renders: EDIT where `itinerary` is
 * set, STAGING where `draftFlow` is set and `itinerary` is null, and CREATE where neither is.
 */
export interface ItineraryFormProps {
  /**
   * The flow whose staged draft the form edits while `itinerary` is null: its metadata is read
   * off the draft's session and written through the flow's setters, and Create commits the
   * draft. Omitted or null, with no itinerary, the form is the manual create, whose submit
   * creates an itinerary shell and arms its first segment.
   */
  draftFlow?: DraftEditorFlow | null | undefined;
  /**
   * The open itinerary, which the form edits: the activity is locked and the name renames in
   * place. Collection membership lives in the Manage collections dialog. Null for a create or a
   * staged draft.
   */
  itinerary: ItineraryWithDetails | null;
  /**
   * Overrides the words this surface says, for this surface only.
   *
   * Folded onto whatever the provider resolved, so an override naming one key leaves the rest of
   * the section alone, and carried down to the rows and pickers this surface mounts. Scoped to
   * the sections it renders: a key it never says is a type error rather than a silent no-op.
   */
  readonly strings?: ItineraryFormStrings | undefined;
}

/**
 * StagingFormProps thread the draft flow the staging form reads + writes through.
 * The flow selects the per-flow setter + commit tool names; every read goes through
 * the neutral active-draft session selector, so the body renders identically for
 * import and suggest and only the dispatch targets differ.
 */
interface StagingFormProps {
  draftFlow: DraftEditorFlow;
}

/**
 * StagingForm is the metadata form the unified panel shows while an import/suggest
 * draft is staging: the activity (live for an import, whose change previews the draft
 * again, and locked to a suggestion's), the name, the owning organization, and the
 * collections. It is the upper half of the staging panel; the
 * host's sidenav renders the content review (the editable rows, and for import the
 * granularity and snap callout), the Create action (`<StagingCreateFooter>`) and the
 * geometry-edit footer beneath it, so the one sticky Create footer seats at the very bottom of
 * the panel. While the draft's commit is out every field is held. While a change of the
 * import's options waits for its preview, a status line above the rows says so and every field
 * stays live.
 *
 * It reads the metadata fields off the active draft session through ONE shallow
 * selector (selectActiveDraftSession, the neutral "which flow's draft is live"
 * reader) and writes each field through the per-flow tool names (toolNamesFor), so
 * the body is flow-agnostic past that one resolution. The owning org is seeded to
 * the default through the shared useSeedDraftOrganization hook (the import shell is
 * unmounted while staging, so the staging form runs the seed), and the import name
 * seeds (a friendly default, then the preview source name) run here too since the
 * name field lives here. Every mutation flows through the bus.
 */
const StagingForm = ({ draftFlow }: StagingFormProps) => {
  const language = useMountayaLanguage();
  const words = useStudioScopedStrings(SECTIONS);
  const { dispatch } = useStudioDispatch();

  const categories = useStudioActivities();

  const tools = toolNamesFor(draftFlow);

  // The friendly-name banks (read off the active locale) seed a never-blank import
  // name, the same source of words the create form and the segment add control use.
  const friendlyBanks = useFriendlyNameBanks();

  // The whole active draft session through one shallow selector: the metadata
  // fields drive the controls, plus the draft presence, the status (the inline
  // error), and the preview source name (import only) the name seed adopts. The
  // Create action + its loading state live in StagingCreateFooter (the panel's
  // sticky footer), so they are not read here. useShallow keeps the form stable
  // across changes it does not render (the draft's deep arrays mutate behind the
  // rows' own subscriptions).
  const {
    chosenActivityId,
    collectionIds,
    errorMessage,
    hasDraft,
    name,
    organizationId,
    previewPending,
    previewName,
    sessionId,
  } = useUiStoreShallow((state) => {
    const session = selectActiveDraftSession(state);
    const status = session?.status;
    const draftActivityId = session?.draft?.activityId ?? null;
    // A changed option waits for its preview, settling or out. Only the import flow previews
    // again, so only its session ever waits.
    const pending = status?.kind === "settling" || status?.kind === "previewing";

    return {
      // While a preview waits, the chooser shows the activity it was asked for, which the draft
      // takes once it lands: a reader who picked one sees their pick, not the draft it replaces.
      // Otherwise it shows the draft's own, the one Create commits, so a refused preview shows
      // the activity of the draft that still stands.
      chosenActivityId: pending ? (session?.activityId ?? draftActivityId) : draftActivityId,
      collectionIds: session?.collectionIds ?? EMPTY_STRINGS,
      errorMessage: status?.kind === "error" ? status.message : null,
      hasDraft: session?.draft != null,
      name: session?.name ?? "",
      organizationId: session?.organizationId ?? null,
      previewPending: pending,
      // The import preview carries a source name (e.g. a GPX track name) the
      // name seed adopts; a suggest session has no preview, so read defensively.
      previewName: session && "preview" in session ? (session.preview?.name ?? "") : "",
      // The open of the shell the draft is staged in. A session keeps it through every write
      // and a second import mints another, which is what tells the two apart under one mount.
      sessionId: session?.sessionId ?? null,
    };
  });

  // While the co-pilot drives, the editable fields freeze with the rest of the
  // workspace, the same lock the create/edit form takes. While the draft's commit is out its
  // session is held, and every setter sent meanwhile is refused with `conflict`, so the fields
  // freeze until the commit settles.
  const agentDriving = useAgentDriving();
  const committing = useUiStore((state) => state.editorReservation?.session === draftFlow);
  const held = agentDriving || committing;

  // Seed the owning org to the resolved default once, matching the create form,
  // through the shared hook that owns the seed-once ref. The input shell is unmounted
  // while staging, so the staging form runs it.
  useSeedDraftOrganization({
    active: hasDraft,
    organizationId,
    setOrganization: tools.setOrganization,
  });

  // The name this form last seeded, and the session it seeded it for. The name is what tells a
  // seed from a name the reader typed: the field stops being ours the moment it no longer
  // matches. The session is what tells a second import from the first under one mount.
  const seededNameRef = useRef<{
    readonly name: string;
    readonly sessionId: number | null;
  } | null>(null);

  // Seed the staging name once the import draft lands, preferring the source name the
  // preview carries (a GPX track name) and falling back to a generated friendly one so
  // the field is never blank: create's useState initializer, deferred until the draft
  // exists. Import only: a suggest draft always lands with a generated name from
  // startFrom.
  //
  // ONE effect owns the field, deliberately. Split across two, each seed would guard on
  // `name`, a store value that lags its own async dispatch, so React's double-invoked
  // mount would run both passes against an empty name, the generator would fire twice,
  // and its second write would land AFTER the source name and win. A ref decides the
  // value instead of dispatch order, which makes "source name, else a friendly default"
  // true rather than merely likely, and also holds when `friendlyBanks` changes identity
  // with the locale bundle.
  useEffect(() => {
    if (draftFlow !== "import" || !hasDraft) {
      return;
    }

    // A seed belongs to the session it was written for. A second import met by this mounted
    // form is another session, whose name nobody has seeded: the first one's seed says nothing
    // about it. The seed outlives a draft that goes within its session (a step back to the
    // file step), because the session keeps its name through that and the next file's name is
    // then ours to put in its place.
    const seeded =
      seededNameRef.current?.sessionId === sessionId ? seededNameRef.current.name : null;

    // A name the reader typed is theirs; only our own seed is ours to replace, and an empty
    // field while nothing has been seeded yet. This is also what lets a re-preview adopt a
    // newly resolved source name without ever clobbering an edit. Once a seed has been
    // written, an empty field is the reader's: they deleted the name to type another, and
    // Create is held by the name rule until they do.
    const untouched = seeded === null ? name === "" : name === seeded;
    if (!untouched) {
      return;
    }

    // Generate at most once: reusing the ref keeps a re-run from rolling a different
    // pair of words under the reader, and `??` leaves the generator uncalled when we
    // already have one.
    const next =
      previewName !== ""
        ? previewName
        : (seeded ?? generateFriendlyName(friendlyBanks, Math.random));

    if (next === name) {
      return;
    }

    seededNameRef.current = { name: next, sessionId };
    void dispatch(tools.setName, { name: next });
  }, [dispatch, draftFlow, friendlyBanks, hasDraft, name, previewName, sessionId, tools.setName]);

  const nameValid = displayNameSchema.safeParse(name).success;

  // The activity stays LIVE for an import: it is the routing profile every segment
  // was matched under, and the difference between two of them (hiking versus a
  // technical trail profile, say) is a different set of trails and a different set
  // of numbers. A reader can only judge that by seeing it, so changing it here
  // re-runs the preview from the retained file: the tool owns that, and it keeps
  // the name, the owner and the collections. Per-segment edits are rebuilt, which is
  // the same trade the whole import is under while it is a draft.
  //
  // A suggest draft has no source to re-run (it was generated for one activity),
  // so its chooser stays locked, as does either flow's while the co-pilot drives or
  // the draft's commit is out.
  //
  // A preview waiting on a change locks nothing. A second change made while the first settles
  // joins it, so the two are one request. One made while the request is out stops it and
  // settles again: that request was counted when it was sent, so holding the chooser until it
  // lands would save no request, and would only make the reader wait for the answer to a
  // question they no longer ask. Create is the one control held meanwhile (StagingCreateFooter).
  const activityLocked = draftFlow !== "import" || held;

  return (
    // No flex: the staging form sizes to its content so the draft rows (and the
    // bottom-pinned StagingCreateFooter) flow right after it, the same as the
    // persisted editor, rather than a height-filling form pushing the rows down.
    <StudioFormStack>
      <ItineraryIdentityFields
        activity={chosenActivityId}
        activityLocked={activityLocked}
        categories={categories}
        language={language}
        name={name}
        nameDisabled={held}
        nameError={nameValid ? undefined : words.itineraryForm.nameError}
        nameLabel={words.itineraryForm.nameLabel}
        onActivityChange={(activityId) => {
          // Import only: the suggest chooser is locked and never fires this. The
          // tool re-previews from the retained file under the new profile; a null
          // (the chooser cannot produce one, but the tool accepts it) would just
          // record the choice.
          void dispatch(tools.setActivity, { activityId });
        }}
        onNameChange={(next) => {
          void dispatch(tools.setName, { name: next });
        }}
      />

      {/* Create order: organization, collections, then the inline error, the create
          form's field rhythm. The Create action seats at the panel bottom
          (StagingCreateFooter), after the draft rows the host's sidenav renders. The
          collections picker is controlled off the session: it collects ids for the
          not-yet-committed itinerary, which the commit attaches best-effort. */}
      <OrganizationSelect
        disabled={held}
        onChange={(next) => {
          void dispatch(tools.setOrganization, { organizationId: next });
        }}
        resource="itinerary"
        value={organizationId}
      />

      <CollectionMultiSelect
        disabled={held}
        mode="controlled"
        onChange={(next) => {
          void dispatch(tools.setCollections, { collectionIds: next });
        }}
        organizationId={organizationId}
        value={collectionIds}
      />

      {/* The wait sits where a refused preview is said, directly above the draft rows the
          preview replaces, and leaves every field above it live. */}
      {previewPending ? (
        <Group gap="xs" role="status" wrap="nowrap">
          <Loader size={iconSizes.xs} />
          <Text c="dimmed" size="xs">
            {words.itineraryForm.previewPending}
          </Text>
        </Group>
      ) : null}
      <FormErrorAlert message={errorMessage} />
    </StudioFormStack>
  );
};

/** The activity of an open itinerary is fixed at creation, so its locked chooser changes nothing. */
const noActivityChange = (): void => {};

/** EditFormProps carry the open itinerary the edit form shows and renames. */
interface EditFormProps {
  itinerary: ItineraryWithDetails;
}

/**
 * EditForm is the edit half of {@link ItineraryForm}: the activity, locked, and the name, which
 * renames in place on Enter and on blur.
 *
 * The name field follows the itinerary. A rename made anywhere else (the header title, the
 * actions menu, the co-pilot, a collaborator) changes the name and not the id this form is keyed
 * on, so the field adopts the new name while it still shows the one it followed. A name the
 * reader is typing is theirs and stays.
 *
 * The name is disabled for a reader who may not edit the itinerary, a member whose role reads
 * only among them: it shows the name and renames nothing.
 */
const EditForm = ({ itinerary }: EditFormProps) => {
  const language = useMountayaLanguage();
  const words = useStudioScopedStrings(SECTIONS);
  const { dispatch } = useStudioDispatch();
  const editable = useItineraryEditable({
    createdById: itinerary.created_by.id,
    organizationId: itinerary.organization_id,
  });

  const categories = useStudioActivities();

  // While the co-pilot drives, the editable fields freeze with the rest of the
  // workspace.
  const agentDriving = useAgentDriving();

  const [name, setName] = useState(itinerary.name);

  // The saved name the field last followed. When the itinerary's name moves, a field that
  // still shows the followed one adopts the new one, in the render that sees the change.
  const [followedName, setFollowedName] = useState(itinerary.name);
  if (itinerary.name !== followedName) {
    setFollowedName(itinerary.name);
    if (name.trim() === followedName) {
      setName(itinerary.name);
    }
  }

  // The inline error shown under the fields: a refused rename. Cleared on the next attempt so
  // a stale failure never lingers.
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const trimmed = name.trim();
  const nameValid = displayNameSchema.safeParse(name).success;

  // The name last sent as a rename, so a name on its way to the server is not unsaved work: the
  // blur that sends it comes before the click that leaves, and the itinerary's name moves only
  // once the rename lands.
  const [sentName, setSentName] = useState<string | null>(null);
  useReportUnsavedForm("itinerary", trimmed !== itinerary.name && trimmed !== sentName);

  // In edit mode the same value sits in the active itinerary; a blur/Enter that
  // did not change it must not fire a rename. Guards the blur against the Enter
  // commit that precedes it (Enter blurs the input).
  const committingRef = useRef(false);

  // A rename the server refuses leaves the field holding the typed name, so the refusal
  // is said in the form's own alert: dropped, it would read as a saved name. A name
  // another itinerary already carries is the update's 409, which the itinerary conflict
  // copy names; any other refusal reads as its own code's sentence. Leaving the field
  // again clears the last attempt's message first, whether or not there is a new rename
  // to send.
  const commitRename = useCallback(async () => {
    setErrorMessage(null);
    if (!nameValid || trimmed === itinerary.name) {
      return;
    }

    setSentName(trimmed);
    const result = await dispatch("studio.itinerary.rename", {
      itineraryId: itinerary.id,
      name: trimmed,
    });
    if (!result.ok) {
      // A refused rename leaves the typed name unsaved again.
      setSentName(null);
      setErrorMessage(mapToolError(result, { copy: words.formError, resource: "itinerary" }));
    }
  }, [dispatch, itinerary.id, itinerary.name, nameValid, trimmed, words]);

  const onNameKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "Enter") {
        event.preventDefault();

        committingRef.current = true;
        void commitRename();
        event.currentTarget.blur();
      }
    },
    [commitRename],
  );

  const onNameBlur = useCallback(
    (_event: FocusEvent<HTMLInputElement>) => {
      if (committingRef.current) {
        committingRef.current = false;

        return;
      }

      void commitRename();
    },
    [commitRename],
  );

  // The edit form sizes to its content so the segment + waypoint lists follow it.
  return (
    <StudioFormStack>
      <ItineraryIdentityFields
        activity={itinerary.activity_id}
        activityLocked
        categories={categories}
        language={language}
        name={name}
        nameDisabled={agentDriving || !editable}
        nameError={nameValid ? undefined : words.itineraryForm.nameError}
        nameLabel={words.itineraryForm.nameLabel}
        onActivityChange={noActivityChange}
        onNameBlur={onNameBlur}
        onNameChange={setName}
        onNameKeyDown={onNameKeyDown}
      />
      <FormErrorAlert message={errorMessage} />
    </StudioFormStack>
  );
};

/**
 * CreatedItinerary is an itinerary the create form created: its id, and the activity it was
 * created for, which decides the engine its first segment arms in.
 */
interface CreatedItinerary {
  readonly activityId: string;
  readonly itineraryId: string;
}

/**
 * useCreatedItineraryOpener answers how the create form opens an itinerary it created: the route
 * to its id, then its first segment armed.
 *
 * The route comes first. The host's guard holds a navigation that changes the open itinerary
 * while an edit is armed, so a segment armed ahead of the route would raise the unsaved-edits
 * prompt over the create's own transition. The route written, the activation it drives runs on
 * the id the segment is armed for, so the draw survives it.
 *
 * Which engine the segment opens in, its colour and its name are `firstSegmentEditInput`'s to
 * decide from the activity. The id and the colour's draw are this surface's to supply, and the id
 * is the ids seam's (the tool context's where it names one, the host's otherwise, as a handler
 * reads), so a host that pins ids gets its own here as from a handler.
 */
const useCreatedItineraryOpener = (): ((created: CreatedItinerary) => Promise<void>) => {
  const { dispatch } = useStudioDispatch();
  const url = useStudioUrl();
  const seams = useStudioMapSeams();
  const ids = useStudioDispatchSlice<StudioToolContext>().context?.ids ?? seams.ids;
  const categories = useStudioActivities();

  return useCallback(
    async ({ activityId, itineraryId }: CreatedItinerary) => {
      await url.write({ creating: undefined, itinerary_id: itineraryId });

      void dispatch(
        "studio.itinerary.segment.editBegin",
        firstSegmentEditInput(activityForId(categories, activityId), ids.next(), Math.random),
      );
    },
    [categories, dispatch, ids, url],
  );
};

/**
 * useCreateActivity holds the activity the create form creates for, with its setter.
 *
 * It starts unset and takes the first activity of the catalog once the host's catalog lands, so
 * a fresh create opens with an activity chosen, as the import flow does. It is seeded only while
 * unset, so a pick the reader made is never replaced.
 */
const useCreateActivity = (): readonly [
  string | null,
  (activityId: string) => void,
  string | null,
] => {
  const categories = useStudioActivities();
  const [activityId, setActivityId] = useState<string | null>(null);
  // The activity the form chose by itself, so a catalog that lands or moves later is never read
  // as the reader's change.
  const [seeded, setSeeded] = useState<string | null>(null);

  useEffect(() => {
    if (activityId !== null) {
      return;
    }

    const first = firstActivityId(categories);
    if (first) {
      setActivityId(first);
      setSeeded(first);
    }
  }, [activityId, categories]);

  return [activityId, setActivityId, seeded];
};

/**
 * useCreateOrganization holds the organization the create form creates in, with its setter.
 *
 * It starts unset and takes the default, the root organization, once the writable organizations
 * resolve, so a fresh create opens with its owner chosen. It is seeded only while unset, so a
 * pick the reader made is never replaced. A viewer with no organization leaves it unset, and the
 * create omits the id.
 */
const useCreateOrganization = (
  defaultOrganizationId: string | null,
): readonly [string | null, (organizationId: string | null) => void, string | null] => {
  const [organizationId, setOrganizationId] = useState<string | null>(null);
  // The organization the form chose by itself. The default follows the scope the reader browses
  // and the roster's refusals, so it can move after the seed; the form's own choice does not, and
  // it is what a create nobody touched still holds.
  const [seeded, setSeeded] = useState<string | null>(null);

  useEffect(() => {
    if (organizationId !== null || defaultOrganizationId === null) {
      return;
    }

    setOrganizationId(defaultOrganizationId);
    setSeeded(defaultOrganizationId);
  }, [defaultOrganizationId, organizationId]);

  return [organizationId, setOrganizationId, seeded];
};

/**
 * CreateForm is the create half of {@link ItineraryForm}: the manual empty create, whose submit
 * creates a shell, opens it and arms its first segment.
 *
 * The create's answer states the new itinerary's id and the collections it could not be attached
 * to, and both are read off it. A create is held, with its reason on the button, while something
 * holds the editor (an armed edit, a split pick or another create's request, as
 * `selectEditorTakenBy` of `@mountaya/studio` reads it) and at the itinerary limit, in that order.
 * Enter in the name field is the same submit as the button.
 */
const CreateForm = () => {
  const language = useMountayaLanguage();
  const words = useStudioScopedStrings(SECTIONS);
  const { dispatch } = useStudioDispatch();
  const openCreated = useCreatedItineraryOpener();

  const categories = useStudioActivities();

  // While the co-pilot drives, the editable fields freeze with the rest of the
  // workspace: both the name and the activity, so a create form left open beside a run
  // on another itinerary cannot be edited mid-run either.
  const agentDriving = useAgentDriving();

  // The friendly-name banks are read off the active locale and shared with the
  // segment add control so the form's pre-filled name and a newly added segment's
  // name share one source of words.
  const friendlyBanks = useFriendlyNameBanks();

  const [activityId, setActivityId, seededActivityId] = useCreateActivity();

  // The collections to attach are local state: the picker
  // collects ids for an itinerary that does not exist yet, and the create tool
  // attaches them best-effort after the shell lands.
  const [collectionIds, setCollectionIds] = useState<string[]>([]);

  const { defaultOrganizationId } = useStudioWritableOrganizations("itinerary");
  const [organizationId, setOrganizationId, seededOrganizationId] =
    useCreateOrganization(defaultOrganizationId);

  // Whether the itinerary limit of the scope the create lands in is reached. The Create button
  // disables with the limit's reason and the host's limit prompt shows above it, so the limit is
  // stated before the form is filled rather than after a refused create. The server enforces the
  // limit as well.
  const { atLimit: atItineraryLimit, limit: itineraryLimit } = useItineraryUsage(
    organizationId ?? defaultOrganizationId,
  );

  // The host's billing gate for the organization this create lands in (the chosen one, or the
  // default while the picker has not resolved): the prompt it places at the itinerary limit, and
  // whether a refusal that comes back is one the host resolves and replays. A create with no
  // writable organization names none, which the seam is asked about as null. A studio mounted
  // without a billing binding meets the inert gate, which places nothing and takes no refusal.
  const billing = useStudioBillingGate(organizationId ?? defaultOrganizationId);

  // What holds the editor, or null when a create may take it. The create is refused with
  // `edit-in-progress` meanwhile, so the button says why before the press.
  const editorTaken = useUiStore(selectEditorTakenBy) !== null;

  // The name is seeded once with a generated friendly name, so the field is never blank. The
  // generator reads the active locale's word banks so the suggestion is in the user's language.
  const [name, setName] = useState(() => generateFriendlyName(friendlyBanks, Math.random));
  // The name the form opened with, the one a create that nobody touched would keep.
  const [seededName] = useState(name);

  // Whether the reader changed anything since the form opened: the name, the activity, the
  // organization or the collections. A create nobody touched loses nothing when left.
  useReportUnsavedForm(
    "itinerary",
    createFormChanged({
      activityId,
      collectionIds,
      defaultActivityId: seededActivityId,
      defaultOrganizationId: seededOrganizationId,
      name,
      organizationId,
      seededName,
    }),
  );

  const [submitting, setSubmitting] = useState(false);

  // The inline error shown above the footer: an HTTP failure on create. Cleared on the next
  // attempt so a stale failure never lingers.
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const trimmed = name.trim();
  const nameValid = displayNameSchema.safeParse(name).success;

  // Why the create is held before it is attempted, or undefined when it is not: the one-edit
  // rule first, then the itinerary limit. The button shows it and Enter honours it. The form's
  // own create holds the editor while its request is out, and the button shows its loading state
  // rather than the rule meanwhile.
  const heldReason =
    editorTaken && !submitting
      ? words.failure["edit-in-progress"]
      : atItineraryLimit && itineraryLimit !== null
        ? words.itineraryForm.limit.guard(itineraryLimit)
        : undefined;

  // Holds the latest onSubmit so the host's retry can re-run the create without
  // onSubmit depending on itself (a self-referential useCallback). Assigned just
  // below the onSubmit definition; the retry reads `.current` at replay time, so it
  // always re-runs the current closure with the current form values.
  const submitRef = useRef<() => Promise<void>>(async () => {});

  const onSubmit = useCallback(async () => {
    if (submitting) {
      return;
    }

    if (!activityId || !nameValid || heldReason !== undefined) {
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);
    const result = await dispatch("studio.itinerary.create", {
      activityId,
      // The chosen collections (if any) the create attaches best-effort after the
      // shell lands; an empty list is omitted by the optional input.
      collectionIds: collectionIds.length > 0 ? collectionIds : undefined,
      // A fresh itinerary is private by default; visibility is authored later in the
      // embed wizard, so the create always sends the private-by-default literal.
      isPrivate: true,
      name: trimmed,
      // Omitted (undefined) when the user has no writable org, so the backend
      // defaults to the auth org; the chosen id otherwise.
      organizationId: organizationId ?? undefined,
    });

    // The answer names the new itinerary; route to its id so a reload reopens it and the
    // sidenav swaps from create to edit. The id is the answer's and never the store's active
    // itinerary, which is whatever was activated last. A failed create leaves the form intact
    // to retry and surfaces the shared inline error.
    if (result.ok) {
      const { failedCollectionIds, itineraryId } = result.data;

      // A lost collection attach is non-fatal (the itinerary was created), so it
      // raises a map warning rather than blocking; the failed ids ride in the
      // result data.
      if (failedCollectionIds.length > 0) {
        void dispatch("studio.alert.show", {
          level: "warning",
          message: words.itineraryForm.collectionAttachWarning(failedCollectionIds.length),
        });
      }

      // An itinerary that was saved and that nothing names (its answer could not be given again)
      // opens nothing: the tool closed this surface and reads the listings again, where it shows.
      if (itineraryId === "") {
        return;
      }

      // The create held the editor while its request was out, so the itinerary it made takes it
      // and lands ready to draw at once.
      await openCreated({ activityId, itineraryId });

      return;
    }

    // A refusal the host's billing gate takes is the host's to resolve, and it replays this
    // submit once resolved: the form is left intact with no inline error, so the retry runs
    // against the same values. Any other failure surfaces the shared mapped message.
    const gated = billing.handleRefusal(result, () => submitRef.current(), "itinerary");
    if (!gated) {
      setErrorMessage(mapToolError(result, { copy: words.formError, resource: "itinerary" }));
    }

    setSubmitting(false);
  }, [
    activityId,
    billing,
    collectionIds,
    words,
    dispatch,
    heldReason,
    nameValid,
    openCreated,
    organizationId,
    submitting,
    trimmed,
  ]);

  // Keep the retry ref pointed at the current onSubmit so the host's replay runs
  // the latest closure (current form values), not a stale capture.
  submitRef.current = onSubmit;

  const onNameKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "Enter") {
        event.preventDefault();
        void onSubmit();
      }
    },
    [onSubmit],
  );

  // The form fills the panel height so its footer (the Create action) seats at the very bottom.
  return (
    <StudioFormStack flex={1}>
      <ItineraryIdentityFields
        activity={activityId}
        activityLocked={agentDriving}
        categories={categories}
        language={language}
        name={name}
        nameDisabled={agentDriving}
        nameError={nameValid ? undefined : words.itineraryForm.nameError}
        nameLabel={words.itineraryForm.nameLabel}
        onActivityChange={setActivityId}
        onNameChange={setName}
        onNameKeyDown={onNameKeyDown}
      />

      {/* Create order: organization, collections, then the inline error above the
          footer. The collections picker is controlled: it collects ids for the
          not-yet-created itinerary, which the create tool attaches best-effort. */}
      <OrganizationSelect
        onChange={setOrganizationId}
        resource="itinerary"
        value={organizationId}
      />
      <CollectionMultiSelect
        mode="controlled"
        onChange={setCollectionIds}
        organizationId={organizationId ?? defaultOrganizationId}
        value={collectionIds}
      />
      <FormErrorAlert message={errorMessage} />
      <SidenavFormActions
        // The host's limit prompt rides the footer banner slot, directly above the Create
        // button that carries the limit's reason, and shows only at the itinerary limit.
        banner={atItineraryLimit ? billing.limitPrompt : undefined}
        onPrimary={() => void onSubmit()}
        primaryDisabled={!activityId || !nameValid}
        primaryDisabledReason={heldReason}
        primaryLabel={words.itineraryForm.create}
        primaryLoading={submitting}
      />
    </StudioFormStack>
  );
};

/**
 * ItineraryForm is the shared create/edit itinerary surface in the sidenav: the
 * activity chooser, the name field, and the collections the itinerary belongs to.
 * While creating, the activity is editable, the name is pre-filled with a generated
 * friendly name, and the order reads activity, name, organization, collections, then
 * the Create action; submitting dispatches studio.itinerary.create (private by
 * default) and opens the new itinerary by routing to ?itinerary_id=, which
 * re-renders this surface in edit mode. The chosen collections attach best-effort
 * after the shell lands; a lost attach raises a non-blocking warning while the create
 * still succeeds, and an HTTP failure surfaces the shared inline error above the
 * footer.
 *
 * While an edit, a split pick or another create holds the editor, Create is held with the
 * one-edit rule as its reason: the create would be refused with `edit-in-progress`.
 *
 * While editing, the activity is locked (it drives routing and recommendations), the
 * name renames in place on commit, and the order reads activity (locked), name, all
 * before the segment/waypoint lists the detail panel renders beneath this form.
 * Collection membership lives in the dedicated Manage collections modal, not this
 * form. Visibility is authored later in the embed wizard, not here, so a
 * fresh itinerary stays private until then. Every mutation flows through the bus,
 * the one mutation surface the agent shares.
 *
 * When an import/suggest draft is staging (`draftFlow` set, no itinerary), the form
 * delegates to StagingForm: the same metadata fields read from the active draft
 * session and written through the per-flow setters, with Create committing the
 * draft. Each of the three modes is its own body, so the form's state starts again when the
 * mode changes. The edit form starts again for another itinerary too, by the itinerary's id
 * and with no `key` from the host: a name typed for one itinerary, and a rename one was
 * refused, never show under another. For the itinerary it holds, its name field follows the
 * name it is handed: a rename made anywhere else shows in it.
 */
export const ItineraryForm = ({ draftFlow, itinerary, strings }: ItineraryFormProps) => (
  <StudioStringsScope sections={SECTIONS} strings={strings}>
    {itinerary !== null ? (
      // Keyed on the itinerary, so the edit form starts again for another one whatever the
      // host keys: a name typed for the first, and a refusal the first was told, are the
      // first's.
      <EditForm itinerary={itinerary} key={itinerary.id} />
    ) : draftFlow ? (
      // STAGING: an import/suggest draft is being reviewed before Create. The staging
      // form reads the active draft session and writes through the per-flow setters, so
      // it is a separate body from the local-state create form.
      <StagingForm draftFlow={draftFlow} />
    ) : (
      <CreateForm />
    )}
  </StudioStringsScope>
);
