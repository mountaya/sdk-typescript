import { Box, Modal, type ModalProps } from "@mantine/core";
import type { ReactNode } from "react";

/**
 * FullscreenModalProps carry the accessible `ariaLabel` the Modal announces, the
 * `onClose` handler the overlay/escape dispatches, and the `children` it frames (the
 * full-screen surface's own chrome and body). The modal owns no surface state, so the
 * same shell frames every surface and, within a wizard, every phase.
 */
export interface FullscreenModalProps {
  readonly ariaLabel: string;
  readonly children: ReactNode;
  readonly onClose: () => void;
}

/**
 * fullscreenClassNames are the parts the shell's own column hangs from: the dialog box, which
 * is the size container a surface measures its height against, and the body, held to the
 * dialog's height so the shell inside it fills the box. Hoisted so the object is a stable
 * reference across renders.
 */
const fullscreenClassNames = {
  body: "mtya-fullscreen-body",
  content: "mtya-fullscreen-content",
} satisfies ModalProps["classNames"];

/**
 * FullscreenModal is the editor-style chrome shared by the full-screen studio
 * surfaces (the export-as-video and embed-in-website wizards and the waypoint details
 * workbench): a padding-less, square Mantine Modal whose body is a full-height flex
 * column, so a pinned header and the scrolling body sit without sticky positioning.
 * It holds no surface state (the content to render is passed as children), so the
 * same shell frames a wizard's loader, its defensive state, and its loaded body, as
 * well as the waypoint workbench, alike.
 *
 * Inside a studio it covers the studio and nothing beside it, so a studio embedded in one
 * region of a page opens its full-screen surfaces in that region. Outside one it covers the
 * window.
 *
 * The name is an `aria-label` rather than an `aria-labelledby` pointing at
 * FullscreenHeader's `<h2>`, precisely because the shell frames phases that render no
 * header: a wizard's loading and error states are children too, and an idref into a
 * heading that is not mounted yet leaves the dialog with no accessible name at all.
 * The label and that heading read the same locale key, so they cannot say two things.
 */
export const FullscreenModal = ({ ariaLabel, children, onClose }: FullscreenModalProps) => (
  <Modal
    aria-label={ariaLabel}
    classNames={fullscreenClassNames}
    fullScreen
    onClose={onClose}
    opened
    padding={0}
    radius={0}
    withCloseButton={false}
  >
    <Box className={"mtya-fullscreen-shell"}>{children}</Box>
  </Modal>
);
