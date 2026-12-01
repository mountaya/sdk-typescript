import { readFile } from "node:fs/promises";
import { join } from "node:path";

import ts from "@typescript/typescript6";
import { describe, expect, test } from "vite-plus/test";
import { createStore } from "zustand/vanilla";

import { VIDEO_RECORDING_PHASES } from "@mountaya/elements/camera";

import {
  createVideoExportSlice,
  defaultVideoExportProfile,
  type VideoExport,
  type VideoExportSliceActions,
  type VideoExportSliceState,
  videoExportInitialState,
  videoExportProfileSchema,
  videoExportSchema,
  videoExportStatusSchema,
} from "./videoExport.js";

/**
 * The wizard's slot as its schemas state it: what an open leaves out and the schema fills, and
 * what a progress report has to hold to be stored.
 */

describe("the profile block's defaults", () => {
  test("are stated once: the seed is what the schema resolves an empty block to", () => {
    expect(videoExportProfileSchema.parse({})).toEqual(defaultVideoExportProfile);
    expect(defaultVideoExportProfile).toEqual({
      design: "graph",
      enabled: false,
      language: "en",
      length: "metric",
      pace: "per-time",
      slope: "degrees",
    });
  });

  test("a wizard parsed with no profile block opens on the seed, and one that states a member keeps it", () => {
    const opened = {
      itineraryId: "itin-1",
      plan: { mode: "smart" },
      segmentId: null,
      status: { kind: "idle" },
      step: "format",
    };

    expect(videoExportSchema.parse(opened).profile).toEqual(defaultVideoExportProfile);
    expect(videoExportSchema.parse({ ...opened, profile: { enabled: true } }).profile).toEqual({
      ...defaultVideoExportProfile,
      enabled: true,
    });
  });
});

describe("a progress report", () => {
  test.each([
    [{ fraction: 0, kind: "previewing" }],
    [{ fraction: 1, kind: "previewing" }],
    [{ fraction: 0.4, kind: "recording", phase: "encoding" }],
    [{ fraction: 0.4, kind: "parked" }],
    [{ fraction: 1, kind: "parked" }],
    [{ kind: "idle" }],
  ])("is taken when the wizard's status can hold it: %j", (report) => {
    expect(videoExportStatusSchema.safeParse(report).success).toBe(true);
  });

  test.each([
    [{ fraction: Number.NaN, kind: "previewing" }],
    [{ fraction: -0.1, kind: "previewing" }],
    [{ fraction: 1.01, kind: "previewing" }],
    [{ fraction: 1.01, kind: "parked" }],
    [{ kind: "parked" }],
    [{ fraction: -0.1, kind: "recording", phase: "recording" }],
    [{ fraction: 1.01, kind: "recording", phase: "recording" }],
    [{ fraction: 0.4, kind: "recording", phase: "muxing" }],
    [{ fraction: 0.4, kind: "recording" }],
  ])("is refused when it cannot: %j", (report) => {
    expect(videoExportStatusSchema.safeParse(report).success).toBe(false);
  });
});

/** textsWrittenIn lists every string a module's code writes, read through the parser. */
const textsWrittenIn = (source: string): string[] => {
  const texts: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node)) {
      texts.push(node.text);
    }

    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile("module.ts", source, ts.ScriptTarget.Latest, true));

  return texts;
};

describe("a recording's stage", () => {
  test("is every stage the recorder walks, and no other", () => {
    for (const phase of VIDEO_RECORDING_PHASES) {
      expect(
        videoExportStatusSchema.safeParse({ fraction: 0.4, kind: "recording", phase }).success,
        phase,
      ).toBe(true);
    }
  });

  test("is read from the elements' vocabulary: the slot's module writes no stage of its own", async () => {
    const source = await readFile(join(import.meta.dirname, "videoExport.ts"), "utf8");
    const written = textsWrittenIn(source);

    // The reader's control: the module writes the kinds of its status.
    expect(written).toContain("previewing");
    // `recording` is a kind of the status as well as a stage, so the two others are the signal.
    expect(written.filter((text) => text === "preparing" || text === "encoding")).toEqual([]);
  });
});

/** The video export slice composed alone: the slot the export wizard is bound to. */
const wizardStore = () =>
  createStore<VideoExportSliceActions & VideoExportSliceState>()((...args) => ({
    ...videoExportInitialState,
    ...createVideoExportSlice(...args),
  }));

/** The wizard as an open leaves it: a plan, a status and a step, and none of what the schema fills. */
const opened = {
  itineraryId: "itin-1",
  plan: { mode: "smart" },
  segmentId: null,
  status: { kind: "idle" },
  step: "format",
};

/** A store whose wizard is open on `itin-1`, parsed from {@link opened}. */
const openWizard = () => {
  const store = wizardStore();
  store.getState().setVideoExport(videoExportSchema.parse(opened));

  return store;
};

describe("a wizard parsed from what an open states", () => {
  test("is filled with the profile seed, no profile source, no route and no activity glyph", () => {
    const parsed = videoExportSchema.parse(opened);

    expect(parsed.profile).toEqual(defaultVideoExportProfile);
    expect(parsed.profileSource).toBeNull();
    expect(parsed.route).toBeNull();
    expect(parsed.activityGlyphUrl).toBeNull();
  });

  test("refuses a step the wizard has none of, and a wizard that names no itinerary", () => {
    expect(videoExportSchema.safeParse({ ...opened, step: "share" }).success).toBe(false);
    expect(videoExportSchema.safeParse({ ...opened, itineraryId: undefined }).success).toBe(false);
  });

  test("takes every step the wizard walks, in the order it walks them", () => {
    for (const step of ["format", "profile", "camera", "review"]) {
      expect(videoExportSchema.safeParse({ ...opened, step }).success).toBe(true);
    }
  });
});

describe("the wizard's slot", () => {
  test("starts closed, opens on what setVideoExport is handed, and closes on null", () => {
    const store = wizardStore();
    const wizard = videoExportSchema.parse(opened);

    expect(store.getState().videoExport).toBeNull();

    store.getState().setVideoExport(wizard);
    expect(store.getState().videoExport).toBe(wizard);

    store.getState().setVideoExport(null);
    expect(store.getState().videoExport).toBeNull();
  });

  test("with the wizard closed, every narrow setter writes nothing and opens nothing", () => {
    const store = wizardStore();
    const actions = store.getState();

    actions.setVideoExportActivityGlyph("https://glyphs.test/hiking.svg");
    actions.setVideoExportPlan(videoExportSchema.parse(opened).plan);
    actions.setVideoExportProfile({ enabled: true });
    actions.setVideoExportProfileSource(null);
    actions.setVideoExportRoute(null);
    actions.setVideoExportStatus({ fraction: 0.5, kind: "previewing" });
    actions.setVideoExportStep("review");

    expect(store.getState().videoExport).toBeNull();
  });

  test("each narrow setter writes its own member of the open wizard and keeps the others", () => {
    const store = openWizard();
    const before = store.getState().videoExport;
    const plan = videoExportSchema.parse({ ...opened, plan: { mode: "drone" } }).plan;
    const route = {
      line: [
        [6, 45],
        [6.1, 45.1],
      ],
    } satisfies NonNullable<VideoExport["route"]>;

    store.getState().setVideoExportActivityGlyph("https://glyphs.test/hiking.svg");
    store.getState().setVideoExportPlan(plan);
    store.getState().setVideoExportRoute(route);
    store.getState().setVideoExportStatus({ fraction: 0.5, kind: "previewing" });
    store.getState().setVideoExportStep("review");

    expect(store.getState().videoExport).toEqual({
      ...before,
      activityGlyphUrl: "https://glyphs.test/hiking.svg",
      plan,
      route,
      status: { fraction: 0.5, kind: "previewing" },
      step: "review",
    });
    expect(store.getState().videoExport?.plan).toBe(plan);
    expect(store.getState().videoExport?.profile).toBe(before?.profile);
  });

  test("a null clears the glyph, the route and the profile source", () => {
    const store = openWizard();
    store.getState().setVideoExportActivityGlyph("https://glyphs.test/hiking.svg");

    store.getState().setVideoExportActivityGlyph(null);
    store.getState().setVideoExportRoute(null);
    store.getState().setVideoExportProfileSource(null);

    expect(store.getState().videoExport).toMatchObject({
      activityGlyphUrl: null,
      profileSource: null,
      route: null,
    });
  });
});

describe("setVideoExportProfile", () => {
  test("merges the members it names over the profile the wizard holds", () => {
    const store = openWizard();

    store.getState().setVideoExportProfile({ enabled: true });
    store.getState().setVideoExportProfile({ length: "imperial", slope: "percentage" });

    expect(store.getState().videoExport?.profile).toEqual({
      ...defaultVideoExportProfile,
      enabled: true,
      length: "imperial",
      slope: "percentage",
    });
  });

  test("merges over the seed when the wizard was opened with no profile block", () => {
    const store = wizardStore();
    // The open path builds its wizard without the block, which the type allows.
    store.getState().setVideoExport({
      itineraryId: "itin-1",
      plan: videoExportSchema.parse(opened).plan,
      route: null,
      segmentId: null,
      status: { kind: "idle" },
      step: "format",
    });
    expect(store.getState().videoExport?.profile).toBeUndefined();

    store.getState().setVideoExportProfile({ language: "fr" });

    expect(store.getState().videoExport?.profile).toEqual({
      ...defaultVideoExportProfile,
      language: "fr",
    });
  });

  test("an empty patch leaves the profile's members as they were, and the seed as it was", () => {
    const store = openWizard();
    store.getState().setVideoExportProfile({ design: "strip" });

    store.getState().setVideoExportProfile({});

    expect(store.getState().videoExport?.profile).toEqual({
      ...defaultVideoExportProfile,
      design: "strip",
    });
    expect(defaultVideoExportProfile.design).toBe("graph");
  });

  test("a patch that states a member as undefined leaves that member as the wizard holds it", () => {
    const store = openWizard();
    store.getState().setVideoExportProfile({ enabled: true, language: "fr" });

    store.getState().setVideoExportProfile({ enabled: undefined, language: undefined });

    expect(store.getState().videoExport?.profile).toEqual({
      ...defaultVideoExportProfile,
      enabled: true,
      language: "fr",
    });
  });
});
