import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useCapability } from "../../headless/providers/studio.js";
import { useItineraryView } from "../providers/ItineraryViewProvider.js";
import { useItineraryEditable } from "./useItineraryEditable.js";

/**
 * useOpenItineraryEditable answers whether the itinerary the editor shows offers its writes.
 *
 * Two facts, and both have to hold. The surface grants `editor`: the share and embed viewers do
 * not, and get the read-only rows. And the reader may edit the itinerary, as
 * {@link useItineraryEditable} answers it: a write role in the organization that owns it (its
 * authorship for a personal one), in a scope that takes an itinerary write. A member whose role
 * reads only, and a member of an organization whose agreement does not include Map Studio, get
 * the read-only editor, as the begin verbs refuse them (`refuseReadOnlyItinerary` of
 * `@mountaya/studio`).
 *
 * The itinerary is judged only where the store holds it open. A staged draft or a preview is
 * the draft's, whose create answers for the scope it lands in.
 */
export const useOpenItineraryEditable = (): boolean => {
  const canEdit = useCapability("editor");
  const { source } = useItineraryView();
  const open = useUiStore((state) => state.activeItinerary);
  const editable = useItineraryEditable(
    open === null
      ? null
      : { createdById: open.created_by.id, organizationId: open.organization_id },
  );

  if (!canEdit) {
    return false;
  }

  if (open === null || source.id !== open.id) {
    return true;
  }

  return editable;
};
