import { Text } from "@mantine/core";
import { useCallback, useEffect, useState } from "react";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioGeolocation } from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";
import { AppModal } from "./AppModal.js";
import { ModalFooter } from "./ModalFooter.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["actions", "geolocate"] as const;

/**
 * LocationPermissionModal is the studio's pre-prompt for geolocation. It opens
 * when the geolocate prompt slot is set: a Cancel click reuses the close tool and
 * an Enable click reuses the confirm tool, so the bus owns the mutation surface.
 *
 * When the browser has already denied location, Enable is disabled and a note says
 * where the viewer turns it back on, so the click is never silent. The note is words
 * and no link: a browser's settings live at a privileged address (`chrome://` in
 * Chromium) that no page may navigate to, and each browser keeps them elsewhere, so a
 * link would open nothing for anyone.
 *
 * The modal mounts at the studio root next to the other portalled modals so its
 * z-index resolves above the map chrome.
 */
export const LocationPermissionModal = () => {
  const words = useStudioScopedStrings(SECTIONS);
  const { dispatch } = useStudioDispatch();
  const geolocation = useStudioGeolocation();
  const opened = useUiStore((state) => state.geolocatePromptOpen);
  const [denied, setDenied] = useState(false);

  // An open starts from the neutral prompt until its own read answers, so the note a previous
  // open read is never shown over a setting the viewer has changed since. Adjusted during render
  // on the closed-to-open edge, which commits once with no extra pass.
  const [wasOpened, setWasOpened] = useState(opened);
  if (wasOpened !== opened) {
    setWasOpened(opened);
    if (opened) {
      setDenied(false);
    }
  }

  // Re-read the denied state every time the modal opens: a viewer might have
  // flipped the toggle in site settings between the previous open and now, so a
  // stale flag would point them at a setting they already changed.
  useEffect(() => {
    if (!opened) {
      return;
    }

    let cancelled = false;
    // Through the host's seam rather than `navigator.permissions` directly, which would go past
    // the published `GeolocationSeam` whose `permission()` member is the question this asks: a
    // host serving fixes from a native shell could not answer it, and a deployment that has
    // turned location off entirely would still get the browser's opinion.
    //
    // Every non-denied answer (including `"unknown"`, which is what a browser with no
    // Permissions API reports) renders the neutral prompt copy: the real permission UI surfaces
    // the true state on Enable, and saying "blocked" wrongly is worse than not saying it.
    //
    // A read that rejects is a permission the host cannot tell, and reads as `"unknown"` does.
    void geolocation.permission().then(
      (state) => {
        if (!cancelled) {
          setDenied(state === "denied");
        }
      },
      () => {
        if (!cancelled) {
          setDenied(false);
        }
      },
    );

    return () => {
      cancelled = true;
    };
  }, [geolocation, opened]);

  const close = useCallback(() => {
    void dispatch("studio.geolocate.prompt.close", {});
  }, [dispatch]);

  const confirm = useCallback(() => {
    void dispatch("studio.geolocate.confirm", {});
  }, [dispatch]);

  if (!opened) {
    return null;
  }

  return (
    <AppModal
      closeLabel={words.actions.close}
      description={words.geolocate.modalDescription}
      footer={
        <ModalFooter
          cancelLabel={words.actions.cancel}
          confirmDisabled={denied}
          confirmLabel={words.geolocate.enable}
          onCancel={close}
          onConfirm={confirm}
        />
      }
      icon={
        // The same glyph the geolocate control carries, so the dialog reads as that
        // button's own explanation rather than as an unrelated surface. Outline here and
        // fill on the control is the studio's weight split between modals and map
        // controls, not a different icon.
        <Glyph name="geolocate" size={iconSizes.md} />
      }
      onClose={close}
      opened
      size="sm"
      title={words.geolocate.modalTitle}
    >
      {denied ? (
        <Text c="dimmed" size="xs">
          {words.geolocate.deniedNote}
        </Text>
      ) : null}
    </AppModal>
  );
};
