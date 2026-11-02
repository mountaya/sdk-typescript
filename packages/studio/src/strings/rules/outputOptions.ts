import type {
  CameraFps,
  CameraOutput,
  CameraOutputFormat,
  CameraResolution,
  Quality,
} from "@mountaya/elements/camera";

import type { StudioStrings } from "./en.js";

/**
 * The Custom matrix's value sets (FORMAT_OPTIONS, RESOLUTION_OPTIONS, FPS_OPTIONS,
 * QUALITY_OPTIONS, ASPECT_OPTIONS), hoisted so the static option lists are not rebuilt per
 * render and shared between the Format step (which renders the matrix) and the Review step
 * (which resolves a chosen value back to its label). Resolution and aspect are
 * self-labelling literals (720p, 16:9) so they carry no locale key; format, fps, and quality
 * carry a `labelKey` naming an entry of the published video.format.matrix namespace at
 * render. Each value is exactly the cameraOutput field it sets, so a matrix change spreads
 * straight over the output.
 *
 * Each list is held to the vocabulary `@mountaya/elements/camera` closes, both ways and by the
 * compiler: {@link wholeVocabulary} refuses a list short of a member as the element type refuses
 * a wrong one, and a labelled list takes its keys from a record with one entry per member. The
 * tie is in the types, so this entry imports no value from the camera's.
 */
/**
 * MatrixBank is the published format-matrix copy bank, and MatrixLabel a key of it. Typing
 * the tables against MatrixLabel is what makes them checkable. A dotted path
 * ("matrix.fps24") would index the nested copy object with nothing: a lookup that compiles
 * and renders as `undefined`, with nothing anywhere failing.
 *
 * MatrixLabel is narrowed to the entries that ARE a string. The bank also holds templates
 * (`bitrateValue(count)`), and a key union covering those widens every lookup to
 * `string | ((count: number) => string)`, which a label prop rejects, so the whole table
 * would have to be cast back to what it already was.
 */
type MatrixBank = StudioStrings["video"]["format"]["matrix"];
type MatrixLabel = {
  [K in keyof MatrixBank]: MatrixBank[K] extends string ? K : never;
}[keyof MatrixBank];

/**
 * wholeVocabulary answers a list as it is written, and compiles only when the list names every
 * member of `T`.
 *
 * An array typed `readonly T[]` refuses a member outside `T` and says nothing of one it lacks,
 * so a vocabulary that gains a member leaves every such list one option short with no error
 * anywhere. Here a list that lacks a member has a parameter of type `never`, and the call fails
 * to compile at the list.
 */
const wholeVocabulary =
  <T>() =>
  <const TList extends readonly T[]>(
    list: TList & ([T] extends [TList[number]] ? TList : never),
  ): TList =>
    list;

/** The matrix sentence that labels each container, one per member of the format vocabulary. */
const formatLabels: { readonly [K in CameraOutputFormat]: MatrixLabel } = {
  mp4: "formatMp4",
  "webm-vp8": "formatWebmVp8",
  "webm-vp9": "formatWebmVp9",
};

/** The matrix sentence that labels each frame rate, one per member of the rate vocabulary. */
const fpsLabels: { readonly [K in CameraFps]: MatrixLabel } = {
  24: "fps24",
  30: "fps30",
  60: "fps60",
};

/** The matrix sentence that labels each quality tier, one per member of the tier vocabulary. */
const qualityLabels: { readonly [K in Quality]: MatrixLabel } = {
  high: "qualityHigh",
  low: "qualityLow",
  medium: "qualityMedium",
};

/**
 * FORMAT_OPTIONS is the Custom matrix's container set, each labelled under the studio
 * video.format.matrix namespace at render.
 */
export const FORMAT_OPTIONS: readonly { labelKey: MatrixLabel; value: CameraOutputFormat }[] =
  wholeVocabulary<CameraOutputFormat>()(["mp4", "webm-vp9", "webm-vp8"]).map((value) => ({
    labelKey: formatLabels[value],
    value,
  }));

/**
 * RESOLUTION_OPTIONS is the Custom matrix's resolution set, self-labelling literals the
 * segmented control renders directly.
 */
export const RESOLUTION_OPTIONS: readonly CameraResolution[] = wholeVocabulary<CameraResolution>()([
  "720p",
  "1080p",
  "1440p",
  "2160p",
]);

/**
 * FPS_OPTIONS is the Custom matrix's frame-rate set, each labelled under the studio
 * video.format.matrix namespace at render.
 */
export const FPS_OPTIONS: readonly { labelKey: MatrixLabel; value: CameraFps }[] =
  wholeVocabulary<CameraFps>()([24, 30, 60]).map((value) => ({
    labelKey: fpsLabels[value],
    value,
  }));

/**
 * QUALITY_OPTIONS is the Custom matrix's quality set, each labelled under the studio
 * video.format.matrix namespace at render.
 */
export const QUALITY_OPTIONS: readonly { labelKey: MatrixLabel; value: Quality }[] =
  wholeVocabulary<Quality>()(["low", "medium", "high"]).map((value) => ({
    labelKey: qualityLabels[value],
    value,
  }));

/**
 * ASPECT_OPTIONS is the Custom matrix's aspect set, self-labelling literals the segmented
 * control renders directly.
 */
export const ASPECT_OPTIONS: readonly CameraOutput["aspect"][] = wholeVocabulary<
  CameraOutput["aspect"]
>()(["16:9", "9:16", "1:1"]);
