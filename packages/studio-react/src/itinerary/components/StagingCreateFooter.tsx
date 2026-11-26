import { displayNameSchema, selectActiveDraftSession } from "@mountaya/studio";
import { type DraftEditorFlow, toolNamesFor } from "@mountaya/studio/strings";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioFailureAlert } from "../../headless/hooks/useStudioFailureAlert.js";
import { useUiStore, useUiStoreApi } from "../../headless/hooks/useUiStore.js";
import { useUiStoreShallow } from "../../headless/hooks/useUiStoreShallow.js";
import { useStudioBillingGate } from "../../headless/providers/billingGate.js";
import { useStudioWritableOrganizations } from "../../headless/providers/organizations.js";
import {
  type ScopedStudioStrings,
  StudioStringsScope,
  useStudioScopedStrings,
} from "../../headless/providers/studioStrings.js";
import { useItineraryUsage } from "../../hooks/useAgreementLimits.js";
import { SidenavFormActions } from "../../panels/components/SidenavFormActions.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["failure", "itineraryForm"] as const;

/** An override of the words StagingCreateFooter says. */
export type StagingCreateFooterStrings = ScopedStudioStrings<(typeof SECTIONS)[number]>;

/**
 * StagingCreateFooterProps thread the draft flow the Create action commits. The
 * flow selects the per-flow commit tool name (toolNamesFor); every read goes
 * through the neutral active-draft session selector, so the footer behaves
 * identically for import and suggest and only the dispatch target differs.
 */
export interface StagingCreateFooterProps {
  /** The flow whose staged draft the Create action commits. */
  draftFlow: DraftEditorFlow;
  /**
   * Overrides the words this surface says, for this surface only.
   *
   * Folded onto whatever the provider resolved, so an override naming one key leaves the rest of
   * the section alone, and carried down to the rows and pickers this surface mounts. Scoped to
   * the sections it renders: a key it never says is a type error rather than a silent no-op.
   */
  readonly strings?: StagingCreateFooterStrings | undefined;
}

/**
 * StagingCreateFooter is the one sticky footer of the staging panel: the Create
 * action that commits the import/suggest draft. It lives at the very bottom of the
 * panel (the host's sidenav renders it after the metadata form, the granularity
 * control, and the draft rows), so the one sticky footer seats below every staging
 * control rather than mid-panel.
 *
 * It reads the commit-time fields off the active draft session through ONE shallow
 * selector (selectActiveDraftSession, the neutral "which flow's draft is live"
 * reader): the draft presence + the name + the resolved activity drive the gate,
 * and the status drives the loading state. Create dispatches the per-flow commit and
 * reads its per-flow label (both off toolNamesFor: import "Create itinerary", suggest
 * "Save suggestion and create itinerary"), gated until a draft, a valid name (between
 * `DISPLAY_NAME_MIN_LENGTH` and `DISPLAY_NAME_MAX_LENGTH` characters), AND a resolved
 * activity are all present; it shows a loading state while the commit request is in
 * flight (import marks the session `confirming`, suggest `generating`).
 *
 * It self-gates on the geometry-edit session: while a draft row's "Edit on map"
 * arms a segment/waypoint edit, EditActions owns the panel footer, so this footer
 * renders null and exactly one footer shows. The selector flips only on a session
 * open/close, not on a draft push, so the footer does not churn while the user
 * reshapes the line. Every mutation flows through the bus.
 *
 * While another create's request is out, Create is held with the one-edit rule as its reason:
 * the commit would be refused with `edit-in-progress`. The draft's own commit shows the loading
 * state instead. The itinerary a commit creates takes the editor as it lands.
 *
 * While a change of the import's options waits for its preview (the session `settling` or
 * `previewing`), Create is held with that wait as its reason: the draft on screen is the one the
 * preview replaces, and the commit would be refused with `conflict`. It is free again once the
 * preview lands, or fails and leaves the draft standing.
 *
 * A refused Create is always said. The host's billing gate takes the refusals it resolves; a
 * failed request is said by the form, which shows the error the commit writes on the session;
 * any other refusal, answered before a request was sent, raises the map alert.
 */
export const StagingCreateFooter = ({ draftFlow, strings }: StagingCreateFooterProps) => {
  const words = useStudioScopedStrings(SECTIONS, strings);
  const { dispatch } = useStudioDispatch();
  const reportFailure = useStudioFailureAlert();
  const store = useUiStoreApi();
  const { defaultOrganizationId } = useStudioWritableOrganizations("itinerary");

  const tools = toolNamesFor(draftFlow);

  // A geometry edit (a draft row's "Edit on map") arms an edit session; while one
  // is open EditActions owns the panel footer, so the Create footer steps aside.
  // The selector flips only on a session open/close, not on a draft push, so the
  // footer does not churn while the user reshapes the line.
  const editSessionOpen = useUiStore(
    (state) => state.segmentEditSession !== null || state.waypointEditSession !== null,
  );

  // Whether another create's request holds the editor. The draft's own commit holds it too,
  // under this flow's session, and that one is shown by the loading state.
  const otherCreateOut = useUiStore(
    (state) => state.editorReservation !== null && state.editorReservation.session !== draftFlow,
  );

  // The commit-time fields off the active draft session through one shallow
  // selector: the draft presence + the name + the resolved activity drive the
  // gate, and the status drives the loading state. The owning org scopes the
  // itinerary limit and the billing gate (null defaults to the writable-default org).
  // useShallow keeps the footer stable across changes it does not render.
  const { draftActivityId, hasDraft, name, organizationId, previewPending, primaryLoading } =
    useUiStoreShallow((state) => {
      const session = selectActiveDraftSession(state);
      const status = session?.status;

      return {
        draftActivityId: session?.draft?.activityId ?? null,
        hasDraft: session?.draft != null,
        name: session?.name ?? "",
        organizationId: session?.organizationId ?? null,
        // A changed import option waits for its preview, settling or out: the draft on screen is
        // the one it replaces. Only the import previews again, so a suggest draft never waits.
        previewPending: status?.kind === "settling" || status?.kind === "previewing",
        // The commit request is in flight: import marks the session `confirming`,
        // suggest marks it `generating`; both mean "committing" in staging, so
        // the button shows loading for either.
        primaryLoading: status?.kind === "confirming" || status?.kind === "generating",
      };
    });

  // Whether the itinerary limit of the scope the commit lands in is reached: the Create action
  // disables with the limit's reason, so the limit is stated before the commit. The server
  // enforces it as well.
  const { atLimit, limit } = useItineraryUsage(organizationId ?? defaultOrganizationId);

  // The host's billing gate for the organization this create lands in (the draft's, or the
  // writable default): the prompt it places at the itinerary limit, and whether a refusal that
  // comes back is one the host resolves and replays. A draft that names no organization, for a
  // viewer with no writable one, is asked about as null. A studio mounted without a billing
  // binding meets the inert gate, which places nothing and takes no refusal.
  const billing = useStudioBillingGate(organizationId ?? defaultOrganizationId);

  // A refusal the host's billing gate takes is the host's to resolve, and it replays the commit.
  // A failed request is written on the draft session, and the form above the footer says it. A
  // refusal answered before any request, a host handler's among them, is written nowhere: the
  // map alert says it, as it does for every surface that cannot hold a message.
  const onCommit = async () => {
    const result = await dispatch(tools.commit, {});
    if (result.ok || billing.handleRefusal(result, onCommit, "itinerary")) {
      return;
    }
    if (selectActiveDraftSession(store.getState())?.status.kind !== "error") {
      reportFailure(result, words.itineraryForm.createFailed);
    }
  };

  // While a geometry edit is armed EditActions owns the panel footer, so the
  // Create action steps aside: exactly one footer renders.
  if (editSessionOpen) {
    return null;
  }

  const nameValid = displayNameSchema.safeParse(name).success;

  return (
    <StudioStringsScope sections={SECTIONS} strings={strings}>
      <SidenavFormActions
        // The host's limit prompt rides the footer banner slot, directly above the Create
        // button that carries the limit's reason, and shows only at the itinerary limit.
        banner={atLimit ? billing.limitPrompt : undefined}
        onPrimary={() => void onCommit()}
        primaryDisabled={!hasDraft || !nameValid || draftActivityId === null}
        // The holds that pass first, then the one that stands: a wait for another create or for
        // a preview, then the itinerary limit, whose prompt the banner shows meanwhile.
        primaryDisabledReason={
          otherCreateOut
            ? words.failure["edit-in-progress"]
            : previewPending
              ? words.itineraryForm.previewPending
              : atLimit && limit !== null
                ? words.itineraryForm.limit.guard(limit)
                : undefined
        }
        primaryLabel={words.itineraryForm[tools.commitLabel]}
        primaryLoading={primaryLoading}
      />
    </StudioStringsScope>
  );
};
