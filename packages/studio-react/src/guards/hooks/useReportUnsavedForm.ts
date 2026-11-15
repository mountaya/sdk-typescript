import { useEffect } from "react";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";

/**
 * useReportUnsavedForm tells the studio whether a form whose fields it draws holds something
 * unsaved, so leaving the editor asks first: the in-app prompt and the browser's close-tab prompt
 * read the same answer.
 *
 * It says `true` when the form starts holding something, and `false` when it stops or unmounts, so
 * a form that leaves the screen never holds the studio's answer behind it. It says nothing while
 * the form holds nothing.
 *
 * @param form Which form reports: the itinerary's, or a waypoint's details.
 * @param unsaved Whether the form holds something leaving would lose.
 */
export const useReportUnsavedForm = (
  form: "itinerary" | "waypointDetails",
  unsaved: boolean,
): void => {
  const { dispatch } = useStudioDispatch();

  useEffect(() => {
    if (!unsaved) {
      return;
    }

    void dispatch("studio.edit.formUnsaved.set", { form, unsaved: true });

    return () => {
      void dispatch("studio.edit.formUnsaved.set", { form, unsaved: false });
    };
  }, [dispatch, form, unsaved]);
};
