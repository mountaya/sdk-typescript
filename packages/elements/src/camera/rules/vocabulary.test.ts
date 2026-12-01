import { expect, expectTypeOf, test } from "vite-plus/test";

import type { VideoRecordingPhase as EditorRecordingPhase } from "../../editor/rules/camera.js";
import * as cameraEntry from "../index.js";
import { VIDEO_RECORDING_PHASES, type VideoRecordingPhase } from "./vocabulary.js";

test("a recording walks its phases in the order the tuple states them", () => {
  // The setup before the frame loop, the loop, then the muxer's finalize.
  expect(VIDEO_RECORDING_PHASES).toEqual(["preparing", "recording", "encoding"]);
});

test("the camera entry publishes the recording phases, with no renderer behind them", () => {
  // A studio builds its status schema from this tuple, and it may not read the editor's entry.
  expect(cameraEntry.VIDEO_RECORDING_PHASES).toBe(VIDEO_RECORDING_PHASES);
});

test("the phase a map client reports is the vocabulary's own", () => {
  expectTypeOf<EditorRecordingPhase>().toEqualTypeOf<VideoRecordingPhase>();
});
