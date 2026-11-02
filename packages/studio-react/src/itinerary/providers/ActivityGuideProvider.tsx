import { useDisclosure } from "@mantine/hooks";
import { createContext, type ReactNode, use, useMemo, useState } from "react";

import { useMountayaLanguage } from "@mountaya/elements-react";
import { selectActiveDraftSession } from "@mountaya/studio";

import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioActivities } from "../../headless/providers/studio.js";
import { ActivityGuideModal } from "../components/ActivityGuideModal.js";

/**
 * ActivityGuideControls is what a surface needs in order to send a reader to the guide: its
 * openers, and nothing else. The dialog is read-only reference material, so no caller has any
 * reason to close it or to know whether it is open.
 */
export interface ActivityGuideControls {
  /**
   * Opens the guide with the row of the open itinerary's activity held, or a staged draft's
   * where no itinerary is open. It takes no argument, so it is safe as a click handler.
   */
  open: () => void;
  /**
   * Opens the guide with the row of `activityId` held, for an opener that holds a choice of its
   * own: a create form's chooser, or an import's before its draft. Null holds no row.
   */
  openFor: (activityId: string | null) => void;
}

/**
 * ActivityGuideContext carries the openers. The default does nothing so a component rendered
 * outside the provider (a unit test mounting one control in isolation) offers a link that does
 * nothing, where it would otherwise throw.
 */
const ActivityGuideContext = createContext<ActivityGuideControls>({
  open: () => {},
  openFor: () => {},
});

/**
 * useActivityGuide returns the guide's openers. Every surface that reaches a
 * decision about routing (the activity chooser, the import fork, the add-segment
 * menu) can send the reader to the same explanation.
 */
export const useActivityGuide = (): ActivityGuideControls => use(ActivityGuideContext);

/**
 * ActivityGuideProviderProps carry the subtree that may open the guide.
 */
export interface ActivityGuideProviderProps {
  children: ReactNode;
}

/**
 * ActivityGuideProvider owns the activity guide's open flag and renders the one
 * dialog for the whole studio.
 *
 * The routing choice is met at the chooser, at the import fork, and at the
 * add-segment menu, and a reader who wants to know what the two engines actually do
 * should not have to guess which of those surfaces hides the explanation, so the flag
 * lives here rather than in any one of them.
 *
 * It stays out of the tool bus deliberately. This is panel state (which reference
 * material is on screen), not a mutation of the itinerary, and the tool bus is the
 * mutation surface. An agent that opens the guide would need a store field and an
 * open/close tool pair.
 */
export const ActivityGuideProvider = ({ children }: ActivityGuideProviderProps) => {
  const language = useMountayaLanguage();
  const [opened, { close, open: show }] = useDisclosure(false);

  // The choice the opener of this opening stated, wrapped so that a stated null (a chooser that
  // holds nothing yet) is told from no statement at all.
  const [stated, setStated] = useState<{ readonly activityId: string | null } | null>(null);

  const categories = useStudioActivities();

  // The activity the guide reads as held where its opener states none: the open itinerary's, or
  // the staging draft's when there is no itinerary yet. Narrow selectors so the provider does
  // not re-render the studio on unrelated store writes.
  const itineraryActivityId = useUiStore((state) => state.activeItinerary?.activity_id ?? null);
  const draftActivityId = useUiStore(
    (state) => selectActiveDraftSession(state)?.draft?.activityId ?? null,
  );

  const controls = useMemo(
    (): ActivityGuideControls => ({
      open: () => {
        setStated(null);
        show();
      },
      openFor: (activityId) => {
        setStated({ activityId });
        show();
      },
    }),
    [show],
  );

  return (
    <ActivityGuideContext value={controls}>
      {children}
      <ActivityGuideModal
        categories={categories}
        language={language}
        onClose={close}
        opened={opened}
        selectedActivityId={
          stated === null ? (itineraryActivityId ?? draftActivityId) : stated.activityId
        }
      />
    </ActivityGuideContext>
  );
};
