import { Box, Button, Menu, Tooltip } from "@mantine/core";
import { useCallback } from "react";

import { DEFAULT_WAYPOINT_COLOR, DEFAULT_WAYPOINT_ICON } from "@mountaya/elements/icons";
import {
  makeWaypointId,
  type StudioToolContext,
  type StudioToolInputs,
  selectEditorTakenBy,
} from "@mountaya/studio";
import { isEditInProgressError } from "@mountaya/studio/handlers";

import { useAgentDriving } from "../../headless/hooks/useAgentDriving.js";
import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioEntitlement } from "../../headless/hooks/useStudioEntitlement.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioDispatchSlice, useStudioMapSeams } from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { DescriptiveMenuItem } from "../../primitives/components/DescriptiveMenuItem.js";
import { DisabledReason } from "../../primitives/components/DisabledReason.js";
import { iconSizes } from "../../rules/sizing.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["agentLock", "editor", "waypointEditor"] as const;

/**
 * AddWaypointButton renders the create-waypoint affordance at the foot of the sidenav waypoint
 * list: a ghost dashed button with a chevron cue that opens a menu of the two authoring flows.
 * "Draw a point" opens a `point`-mode session, so the next click drops a fresh waypoint; "Pick
 * from a POI" opens a `poi-pick` session, so the next point of interest picked seeds the draft
 * with its category's defaults, and is offered to a viewer who holds `map-pois`, the points of
 * interest's own entitlement, which a host answers in the reader's own space too. Once a session
 * is open the affordance hides itself: the
 * session's Save and Cancel are the panel's sticky footer, which the host's sidenav mounts once.
 *
 * While something else holds the editor (an armed edit, a split pick, a create's request, a
 * staged draft's commit among them, as `selectEditorTakenBy` of `@mountaya/studio` reads it) the
 * button is held and says the one-edit rule, and while the co-pilot drives it says so. A begin
 * mints its waypoint id from the ids seam, the tool context's where it names one and the host's
 * otherwise, so a host that pins ids gets its own here as from a handler.
 */
export const AddWaypointButton = () => {
  const { dispatch } = useStudioDispatch();
  const words = useStudioScopedStrings(SECTIONS);
  const sessionOpen = useUiStore((state) => state.waypointEditSession !== null);
  // One edit at a time: the begin would be refused with `edit-in-progress` meanwhile, so the
  // button says why before the press. The handler's guard stays authoritative.
  const editorTaken = useUiStore((state) => selectEditorTakenBy(state) !== null);
  // While the co-pilot drives, the add affordance locks with the rest of the workspace.
  const agentDriving = useAgentDriving();
  // The points of interest are drawn for a viewer who holds `map-pois`: the begin refuses a pick
  // from one to anyone else, so the menu offers it to that viewer alone.
  const poisEntitled = useStudioEntitlement("map-pois");
  const seams = useStudioMapSeams();
  const ids = useStudioDispatchSlice<StudioToolContext>().context?.ids ?? seams.ids;

  const begin = useCallback(
    async (mode: StudioToolInputs["studio.itinerary.waypoint.editBegin"]["mode"]) => {
      const result = await dispatch("studio.itinerary.waypoint.editBegin", {
        initialColor: DEFAULT_WAYPOINT_COLOR,
        initialIcon: DEFAULT_WAYPOINT_ICON,
        initialLngLat: null,
        initialName: "",
        intent: "create",
        mode,
        waypointId: makeWaypointId(ids),
      });
      // An edit armed between the render and the press is refused by the handler; the rule is
      // said on the shared alert, in the reader's language.
      if (isEditInProgressError(result)) {
        void dispatch("studio.alert.show", {
          level: "info",
          message: words.editor.editInProgress,
        });
      }
    },
    [dispatch, ids, words],
  );

  // While a session is armed the entry affordance hides: the session's Save and Cancel are the
  // panel footer.
  if (sessionOpen) {
    return null;
  }

  const lockedReason = agentDriving
    ? words.agentLock.rowLocked
    : editorTaken
      ? words.editor.editInProgress
      : null;

  // A held button bypasses the menu, which has nothing to open, and wears its reason. The Box
  // shim restores the hover surface a disabled Button swallows, matching the segment add
  // button's locked treatment.
  if (lockedReason !== null) {
    return (
      <Tooltip label={lockedReason}>
        <Box>
          <Button
            className="mtya-dashed-add"
            disabled
            fullWidth
            leftSection={<Glyph name="action-add" size={iconSizes.sm} />}
            rightSection={<Glyph name="chevron-down" size={iconSizes.sm} />}
            variant="default"
          >
            {words.waypointEditor.add}
            {/* The tooltip opens on hover alone, so the reason also rides the button's name. */}
            <DisabledReason>{lockedReason}</DisabledReason>
          </Button>
        </Box>
      </Tooltip>
    );
  }

  return (
    // width="target" spans the descriptive items to the trigger's full width so
    // their two-line title + sub-description read as one column under the button,
    // matching the create-or-import menu's descriptive rows.
    <Menu position="bottom-start" width="target" withinPortal>
      <Menu.Target>
        <Button
          className="mtya-dashed-add"
          fullWidth
          leftSection={<Glyph name="action-add" size={iconSizes.sm} />}
          rightSection={<Glyph name="chevron-down" size={iconSizes.sm} />}
          variant="default"
        >
          {words.waypointEditor.add}
        </Button>
      </Menu.Target>
      <Menu.Dropdown>
        <DescriptiveMenuItem
          icon={<Glyph name="action-add-waypoint" size={iconSizes.sm} />}
          onClick={() => void begin("point")}
          sub={words.waypointEditor.addDrawPointSub}
          title={words.waypointEditor.addDrawPoint}
        />
        {poisEntitled ? (
          <DescriptiveMenuItem
            icon={<Glyph name="action-add-poi" size={iconSizes.sm} />}
            onClick={() => void begin("poi-pick")}
            sub={words.waypointEditor.addPickPoiSub}
            title={words.waypointEditor.addPickPoi}
          />
        ) : null}
      </Menu.Dropdown>
    </Menu>
  );
};
