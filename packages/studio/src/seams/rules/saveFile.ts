/**
 * How a file the studio produced reaches the person who asked for it.
 *
 * A seam because "save this" is the most environment-specific thing the studio does. A browser
 * tab has no file system and answers with a synthetic anchor click; a Tauri or Electron shell
 * has a save dialog; a React Native host has a share sheet; a server-side render has nowhere to
 * put a file at all and should do nothing rather than throw. None of those is more correct than
 * the others, and none of them is something this package can decide.
 *
 * Without it, the handlers that produce a file (the video recorder and the itinerary export)
 * would each write the anchor click inline, in a package whose README opens by saying it renders
 * nothing and whose `boundary.test.ts` asserts it names no DOM. A rule that greps
 * `localStorage`, `navigator.geolocation` and `google.com` does not see `document.createElement`,
 * which is why the boundary rule here is the broad one `@mountaya/client` holds.
 *
 * Total, like every seam beside it: saving cannot fail in a way a caller has to handle. A host
 * that cannot save does nothing, and doing nothing is a state every surface already renders:
 * the export dialog closes, the recording finishes, and no file appears.
 *
 * What crosses the seam is BYTES, not a `Blob`, and that is the second half of the same
 * argument. `Blob` is a platform object: constructing one is the web's answer to "I have some
 * bytes and a type", and a package that renders nothing has no business building one to hand to
 * a host that might be a native shell, a worker or a server. It is also the shape a port cannot
 * copy (a Dart host has `Uint8List`, a Swift host has `Data`), so the seam carries what every
 * environment already has and lets each implementation make of it what it will.
 */

import { MILLISECONDS_PER_SECOND } from "@mountaya/elements/units";

/**
 * StudioFile is a produced file on its way out: the bytes, and what they are.
 *
 * `contentType` is optional because the platform's own answer is optional: a response may
 * arrive without one, and a host that writes to a path named by extension needs neither.
 */
export interface StudioFile {
  readonly bytes: ArrayBuffer;
  /** The MIME type the bytes arrived as, when the platform sent one. */
  readonly contentType?: string | undefined;
}

/** StudioSaveFile hands a produced file to the environment. */
export type StudioSaveFile = (file: StudioFile, filename: string) => void;

/**
 * OBJECT_URL_REVOKE_DELAY_MS is how long a saved file's object URL stands after the click.
 *
 * The click asks for a download and the browser reads the URL in a later task. A URL revoked in
 * the click's own task is gone by then, and Safari cancels the download of a large file that
 * way. No event tells a page the read has begun, so the URL is held for a span a large file's
 * download starts within, and short enough that a session's exports do not pin their bytes for
 * the life of the tab.
 */
const OBJECT_URL_REVOKE_DELAY_MS = 40 * MILLISECONDS_PER_SECOND;

/**
 * browserSaveFile saves through a transient object URL and a synthetic anchor click.
 *
 * The only way a browser tab can write a file it generated itself: a blob URL, an `<a download>`
 * clicked programmatically, and the URL revoked once the download has had the time to start
 * ({@link OBJECT_URL_REVOKE_DELAY_MS}). The anchor is appended and removed rather than left
 * detached because Firefox ignores a click on an anchor that is not in the document.
 *
 * The `download` attribute is authoritative for a blob URL, so the filename here wins over any
 * `Content-Disposition` the bytes arrived with, which is the point at the export call site,
 * where the studio names the file after the itinerary the reader is looking at.
 *
 * The `Blob` is constructed HERE rather than handed in, which is the whole shape of the seam:
 * this is the implementation that knows it is in a browser, so it is the one allowed to name a
 * browser type.
 *
 * It does nothing where there is no document, a worker or a server-side render: no file is
 * saved and nothing throws, as {@link inertStudioSaveFile} answers everywhere.
 */
export const browserSaveFile: StudioSaveFile = ({ bytes, contentType }, filename) => {
  if (typeof document === "undefined") {
    return;
  }

  const url = URL.createObjectURL(
    new Blob([bytes], contentType === undefined ? {} : { type: contentType }),
  );
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, OBJECT_URL_REVOKE_DELAY_MS);
};

/**
 * inertStudioSaveFile is the defined absence: a studio that produces files and writes none.
 *
 * The honest answer for a render with no document (a server-side frame render, a print export,
 * a preview worker) and for a deployment that must not write to the reader's disk. Not a test
 * double, though a test is welcome to it.
 */
export const inertStudioSaveFile: StudioSaveFile = () => {};
