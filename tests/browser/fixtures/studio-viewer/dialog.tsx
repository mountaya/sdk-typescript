import { createRoot, type Root } from "react-dom/client";

import { Mountaya } from "@mountaya/client";
import { AppModal, FullscreenModal, MountayaStudioHost } from "@mountaya/studio-react";

import "@mountaya/studio-react/styles.css";

import type { DialogHarness, DialogKind, DialogLayout, DialogMountOptions } from "./dialogWindow";
import { json, nextFrame } from "./scene";

/**
 * The page a studio dialog is measured on.
 *
 * A dialog of the studio fills the studio's root rather than the window, which only a browser
 * that lays the page out can show: the bound is a stylesheet's, and a DOM environment applies
 * none. So the page mounts a host the way a case lays it out, opens one dialog over it, and
 * leaves the measuring to the spec.
 *
 * The full-screen surface carries two probes of the stylesheet's container queries: a wizard's
 * layout, whose rail, open section and stage stack in a studio narrower than the medium
 * breakpoint, and a part shown only from it. The frame is narrower than that breakpoint and
 * the window wider, so each probe answers which of the two it measured.
 */

const noop = (): void => undefined;

/** How long the host has to commit the content a case scrolls through, in milliseconds. */
const MOUNT_TIMEOUT_MS = 10_000;

/** The dialog a case opens, closed until the page has been scrolled. */
const Dialog = ({ kind, opened }: { kind: DialogKind; opened: boolean }) => {
  if (kind === "centered") {
    return (
      <AppModal closeLabel="Close" description={null} onClose={noop} opened={opened} title="Probe">
        <p>A centred dialog of the studio.</p>
      </AppModal>
    );
  }

  return opened ? (
    <FullscreenModal ariaLabel="Probe" onClose={noop}>
      <div className="mtya-wizard-layout" data-probe="layout">
        <div className="mtya-studio-visible-from-md" data-probe="wide-only">
          Shown in a studio of the medium breakpoint's width and up.
        </div>
      </div>
    </FullscreenModal>
  ) : null;
};

/** What the host wraps: the frame's own content, or a page taller than the window. */
const Content = ({ layout }: { layout: DialogLayout }) =>
  layout === "page" ? <div className="page-content" /> : <div style={{ height: "100%" }} />;

class DialogHarnessImpl implements DialogHarness {
  private root: Root | null = null;

  async mount({ dialog, layout, scrollY }: DialogMountOptions): Promise<void> {
    const container = document.getElementById("root");
    if (!container) {
      throw new Error("dialogHarness: the page has no #root to mount into");
    }

    document.documentElement.dataset.layout = layout;

    // The page asks nothing of the API it needs an answer to, so every request is refused. The
    // client carries a viewer's session, minted for `studio-embedded` without `user_id`: a studio
    // host refuses a publishable key given none.
    const client = new Mountaya({
      credential: {
        publishableKey: "pk_test_dialog",
        sessionToken: "sess_eyJzdXJmYWNlIjoic3R1ZGlvLWVtYmVkZGVkIn0.test-dialog",
      },
      fetch: () => Promise.resolve(json({ errors: [{ code: "not_found", status: 404 }] }, 404)),
    });

    this.root?.unmount();
    const root = createRoot(container);
    this.root = root;

    // A read-only studio: the page measures where a dialog lays out, which no grant changes.
    const draw = (opened: boolean) =>
      root.render(
        <MountayaStudioHost
          client={client}
          data={{ capabilities: ["embedding", "share"] }}
          itineraryId={null}
        >
          <Content layout={layout} />
          <Dialog kind={dialog} opened={opened} />
        </MountayaStudioHost>,
      );

    // The host commits its content when React gets to it, so the page is only as tall as the
    // scroll asks once it has; a scroll before then lands short of where the case stated.
    draw(false);
    const deadline = performance.now() + MOUNT_TIMEOUT_MS;
    while (document.documentElement.scrollHeight < scrollY + window.innerHeight) {
      if (performance.now() > deadline) {
        throw new Error(`dialogHarness: the page never grew tall enough to scroll to ${scrollY}`);
      }
      await nextFrame();
    }

    window.scrollTo(0, scrollY);
    await nextFrame();
    if (Math.round(window.scrollY) !== scrollY) {
      throw new Error(`dialogHarness: the page scrolled to ${window.scrollY}, not ${scrollY}`);
    }

    draw(true);
    await nextFrame();
    await nextFrame();
  }
}

window.dialogHarness = new DialogHarnessImpl();
