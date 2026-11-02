/**
 * `@mountaya/studio-react/video`: the wizard that plans and records a flight over a route.
 *
 * A camera plan is a value the studio can build, preview, scrub and hand to an encoder. This
 * entry is the wizard around it, {@link VideoExportWizard}: the step rail, the shot editor, the
 * preview stage, the format and output choices, and the recording progress, all drawn inside
 * it.
 *
 * **It is the heaviest entry this package publishes, and separate for exactly that reason.**
 * Behind it sit `@mountaya/elements/video` (a frame pump, an encoder and the overlay designs)
 * and `@mountaya/elements/camera`'s trajectory maths. A consumer who never records a video
 * runs none of it, and a studio that mirrored this onto its root would hand every one of them
 * a muxer. Importing this entry is the decision to offer a recording.
 *
 * What a plan IS lives in `@mountaya/studio` and `@mountaya/elements/camera`: the shot
 * vocabulary, the schemas a tool call is validated against, the presets, the track resolution
 * and the clearance pass. This entry renders them.
 */

export {
  VideoExportWizard,
  type VideoExportWizardProps,
  type VideoExportWizardStrings,
} from "./components/VideoExportWizard.js";
