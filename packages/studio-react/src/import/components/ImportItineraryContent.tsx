import { useEffect, useRef } from "react";

import { useMountayaLanguage } from "@mountaya/elements-react";
import {
  firstActivityId,
  IMPORT_FILE_MAX_SIZE,
  importDropzoneAccept,
  selectImportSession,
} from "@mountaya/studio";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useUiStoreShallow } from "../../headless/hooks/useUiStoreShallow.js";
import { useStudioBillingGate } from "../../headless/providers/billingGate.js";
import { useStudioActivities } from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { useItineraryEntryUsage } from "../../hooks/useAgreementLimits.js";
import { ActivitySelect } from "../../itinerary/components/ActivitySelect.js";
import { SidenavContentFormBody } from "../../panels/components/SidenavContentBody.js";
import { SidenavContentHeader } from "../../panels/components/SidenavContentHeader.js";
import { FileDropInput } from "./FileDropInput.js";
import { ImportPrimer } from "./ImportPrimer.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["content", "import", "itineraryForm"] as const;

/**
 * ImportItineraryContent is the studio sidenav body for the import INPUT step: the
 * provider/file picker that produces a preview. Top to bottom it shares the studio
 * form rhythm (a SidenavContentFormBody at the canonical gap): the shared content header (a
 * back affordance that discards the import through the bus, behind the same confirm
 * the create back button uses); the activity chooser (kept first, since the dropzone
 * is gated on an activity); the primer, which says what the matching will do under
 * that activity; and the file dropzone, always shown with no source chooser and
 * the format auto-detected from the dropped file's extension. Once a preview resolves
 * into a draft, the unified create/edit panel takes over its staging step (the name,
 * organization, visibility, collections, granularity, the editable rows, and the
 * Import action all live there), so this surface stays input-only. Every mutation
 * flows through the bus, the one mutation surface the agent shares.
 *
 * One session seed runs here: the activity is defaulted to the first in the catalog
 * once it resolves, matching the create + suggest flows, which also un-gates the
 * dropzone. The itinerary name seeds (a friendly default and the source-name
 * adoption) run in the staging form, which owns the draft the name field reflects.
 */
export const ImportItineraryContent = () => {
  // The active language drives the activity labels; read off the elements provider so
  // the chooser localizes the same way the create form does.
  const language = useMountayaLanguage();
  const words = useStudioScopedStrings(SECTIONS);
  const { dispatch } = useStudioDispatch();
  const categories = useStudioActivities();

  // The shell reads the whole open session through one shallow selector: the fields
  // drive the gate (an activity opens the dropzone) and the seeding effect below.
  // useShallow keeps the shell stable across changes it does not render.
  const session = useUiStoreShallow((state) => selectImportSession(state));

  // Whether the itinerary limit is reached where the import can land: the dropzone is disabled
  // and the limit's sentence shows above it, so import is gated up front like create. An
  // organization the staging form can pick lifts the personal space's ceiling. The API limit
  // stays the authoritative backstop.
  const { atLimit } = useItineraryEntryUsage(session?.organizationId ?? null);
  // The limit prompt only: an import creates into the scope the staging form later picks.
  const billing = useStudioBillingGate(null);

  // The activity id we auto-seeded once, so a deliberate clear back to null is not
  // re-seeded on the next render.
  const seededActivityRef = useRef(false);
  const sessionOpen = session !== null;
  const sessionActivityId = session?.activityId ?? null;

  // Default the activity to the first in the catalog once it resolves, matching the
  // create form; this also un-gates the source input. Only seeds once: a deliberate
  // clear back to null is the user's choice and must not be re-seeded.
  useEffect(() => {
    if (!sessionOpen || sessionActivityId !== null || seededActivityRef.current) {
      return;
    }

    const first = firstActivityId(categories);
    if (!first) {
      return;
    }

    seededActivityRef.current = true;
    void dispatch("studio.itinerary.import.setActivity", { activityId: first });
  }, [dispatch, categories, sessionActivityId, sessionOpen]);

  if (!session) {
    return null;
  }

  const activityChosen = session.activityId !== null;

  return (
    <SidenavContentFormBody>
      {/* The description names no accepted format: the dropzone's own hint states them from
          the same table it enforces, and the header's one line says something else. */}
      <SidenavContentHeader
        backLabel={words.content.backToList}
        description={words.content.import.description}
        onBack={() => void dispatch("studio.itinerary.import.discard", {})}
        title={words.content.import.title}
      />
      <ActivitySelect
        categories={categories}
        language={language}
        locked={false}
        onChange={(activityId) => {
          void dispatch("studio.itinerary.import.setActivity", { activityId });
        }}
        value={session.activityId}
      />
      {/* What is about to happen to the file, stated before it is dropped. It sits
          between the activity and the drop target because it is the bridge between
          them: the activity is the profile the matching runs under, and the primer says
          what the matching does with it. Reading them after the drop would
          be reading them during the wait, when the answer is already being computed. */}
      <ImportPrimer />
      {/* The itinerary limit's prompt sits directly above the dropzone (the import action),
          which is disabled while at the limit, so the reader meets the fact where the import
          is blocked; the host attaches its own action through the `billingGate` seam. Absent
          under the limit. */}
      {atLimit ? billing.limitPrompt : null}
      <FileDropInput
        accept={importDropzoneAccept}
        activityChosen={activityChosen}
        disabled={atLimit}
        maxSize={IMPORT_FILE_MAX_SIZE}
      />
    </SidenavContentFormBody>
  );
};
