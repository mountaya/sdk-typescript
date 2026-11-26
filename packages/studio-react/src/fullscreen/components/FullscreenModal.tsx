import { Box, Modal, type ModalRootProps } from "@mantine/core";
import type { ReactNode } from "react";

import { useOpenerFocus } from "@mountaya/elements-react/headless";

/**
 * FullscreenModalProps carry the accessible `ariaLabel` the dialog announces, the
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
 * fullscreenClassNames names the dialog box, which is the size container a surface measures its
 * height against. It rides the root's Styles API: a `className` handed to `Modal.Content` lands
 * on the positioning wrapper around the box as well as on the box. Hoisted so the object is a
 * stable reference across renders.
 */
const fullscreenClassNames = {
  content: "mtya-fullscreen-content",
} satisfies ModalRootProps["classNames"];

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
 *
 * **Built on Mantine's composed parts, because the name has to land on the dialog.** Handed to
 * the `<Modal>` shorthand, an `aria-label` rides the root wrapper, which carries no role, and
 * the element with `role="dialog"` is left unnamed: nothing renders wrong, and a reader
 * navigating by name meets "dialog" and nothing else. `Modal.Content` is that element, and
 * what it is handed it keeps.
 *
 * The body is a plain box rather than `Modal.Body`, which would make the whole surface the
 * dialog's `aria-describedby`: a description is one sentence, and a wizard read out in full as
 * one is no description. A full-screen surface is described by nothing, and named by its label.
 *
 * Leaving one puts the reader back on what opened it (`useOpenerFocus`): a surface is mounted
 * while it is open, which is the case Mantine's own return of the focus does not cover.
 */
export const FullscreenModal = ({ ariaLabel, children, onClose }: FullscreenModalProps) => {
  useOpenerFocus(true);

  return (
    <Modal.Root
      classNames={fullscreenClassNames}
      fullScreen
      onClose={onClose}
      opened
      padding={0}
      radius={0}
    >
      <Modal.Overlay />
      <Modal.Content aria-label={ariaLabel} radius={0}>
        <Box className={"mtya-fullscreen-body"}>
          <Box className={"mtya-fullscreen-shell"}>{children}</Box>
        </Box>
      </Modal.Content>
    </Modal.Root>
  );
};
