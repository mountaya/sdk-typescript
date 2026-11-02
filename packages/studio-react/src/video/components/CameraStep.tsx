import { Box } from "@mantine/core";
import type { ReactNode } from "react";

import type { CameraPlan } from "@mountaya/elements/camera";

import { ModeCards } from "./ModeCards.js";
import { ShotList } from "./ShotList.js";

/**
 * DIRECTOR_SLOT_REGION_ID is the stable id of the Camera step's director region.
 * The in-wizard AI director surface mounts into this region; exposing the id lets
 * that surface anchor itself (and a test assert the seam exists) without this
 * step importing the director.
 */
const DIRECTOR_SLOT_REGION_ID = "video-director-slot";

/**
 * CameraStepDirectorSlotProps carry the optional director surface the wizard passes in for a
 * viewer granted `video-organization-modes`. `children` is the director chat the wizard supplies;
 * absent (any other viewer) the region renders empty, so the layout is stable whether or not the
 * assistant is present.
 */
interface CameraStepDirectorSlotProps {
  children?: ReactNode;
}

/**
 * CameraStepDirectorSlot is the reserved region on the Camera step where the
 * in-wizard AI director surface mounts. It is intentionally a thin, stable
 * wrapper: the wizard supplies the director chat as `children` only for a viewer
 * granted `video-organization-modes`, and this step neither builds nor imports that
 * surface, which keeps the director a separate concern behind a documented seam. The
 * region carries a stable id and a region role so the assistant anchors
 * consistently, and it sits OUTSIDE the directing scrim so the chat (and its Stop)
 * stay interactive while the director drives the camera. With no children it
 * renders nothing visible.
 */
const CameraStepDirectorSlot = ({ children }: CameraStepDirectorSlotProps) => (
  <div id={DIRECTOR_SLOT_REGION_ID}>{children}</div>
);

/**
 * CameraStepProps are what the wizard's Camera step takes: the Camera Plan (the mode cards
 * highlight its mode, and the director-mode shot list edits its shots), the optional director
 * surface the wizard mounts into the reserved slot for an organization user, the optional
 * directing scrim the wizard renders over the mode cards and the shot list while the director
 * drives the camera, and the `directing` flag that disables both for that duration.
 *
 * The step is the Camera rail content only: the preview lives on the persistent preview stage
 * the shell owns.
 */
interface CameraStepProps {
  directing?: boolean | undefined;
  director?: ReactNode;
  plan: CameraPlan;
  scrim?: ReactNode;
}

/**
 * CameraStep is the wizard's Camera rail content: the camera-mode chooser, the director-mode shot
 * list beneath it, and the AI director chat below both. The mode cards read the shared Camera
 * Plan's mode and drive it through the bus, so picking a style is one mutation surface a clicking
 * user and the director agent share; in director mode the shot list surfaces the same plan's
 * keyframes for hand editing through the same shot verbs the agent calls. While the director drives
 * the camera (`directing`), the cards and the list are disabled and the wizard's directing scrim
 * fills exactly that region; the director chat sits below the scrim so it (and its Stop) stay live.
 * The director surface + scrim are supplied by the wizard (for a viewer granted
 * `video-organization-modes` only); this step stays agnostic of how they are built. The live WYSIWYG
 * preview is the persistent stage on the right of every step, not part of this rail panel.
 */
export const CameraStep = ({ directing, director, plan, scrim }: CameraStepProps) => (
  <>
    {/* The positioned ancestor the directing scrim fills, so it covers exactly the mode
        cards. */}
    <Box pos="relative">
      <ModeCards disabled={directing} mode={plan.mode} />
      {plan.mode === "director" ? <ShotList directing={directing} plan={plan} /> : null}
      {scrim}
    </Box>
    <CameraStepDirectorSlot>{director}</CameraStepDirectorSlot>
  </>
);
