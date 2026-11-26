import { Alert, Box, Center, Group, Loader, Stack, Tabs, Text } from "@mantine/core";
import { useId, useWindowEvent } from "@mantine/hooks";
import {
  type CSSProperties,
  memo,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import type { MountayaMapOptions } from "@mountaya/elements";
import type { MapClient, TileRequestTransform } from "@mountaya/elements/editor";
import type { UiGlyph } from "@mountaya/elements/icons";
import {
  type StudioToolContext,
  selectVideoExportPlan,
  selectVideoExportRoute,
  selectVideoExportStatus,
  VIDEO_STEP_ORDER,
  type VideoStep,
} from "@mountaya/studio";
import type { RecoveryAddendum } from "@mountaya/studio/agent";
import { failureAlertFor } from "@mountaya/studio/strings";

import { CopilotNoAccessNotice, CopilotSetupNotice } from "../../agent/components/CopilotStates.js";
import { FullscreenHeader } from "../../fullscreen/components/FullscreenHeader.js";
import { FullscreenModal } from "../../fullscreen/components/FullscreenModal.js";
import { WizardLayout } from "../../fullscreen/components/WizardLayout.js";
import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioEntitlement } from "../../headless/hooks/useStudioEntitlement.js";
import { useUiStore, useUiStoreApi } from "../../headless/hooks/useUiStore.js";
import { useCopilotAvailability, useCopilotSetupAction } from "../../headless/providers/copilot.js";
import { useStudioToolContext } from "../../headless/providers/studio.js";
import {
  type ScopedStudioStrings,
  StudioStringsScope,
  useStudioScopedStrings,
} from "../../headless/providers/studioStrings.js";
import { DialogSubject } from "../../primitives/components/DialogSubject.js";
import { PublicationNotice } from "../../publication/components/PublicationNotice.js";
import { SectionHead } from "../../sections/components/SectionHead.js";
import { SectionNav, type SectionNavEntry } from "../../sections/components/SectionTabs.js";
import { useVideoItinerarySubject } from "../hooks/useVideoItinerarySubject.js";
import { useVideoOrganizationId } from "../hooks/useVideoOrganizationId.js";
import { useVideoProfileSeed } from "../hooks/useVideoProfileSeed.js";
import { useVideoPublication } from "../hooks/useVideoPublication.js";
import { useVideoRouteReady } from "../hooks/useVideoRouteReady.js";
import { useVideoRouteSync } from "../hooks/useVideoRouteSync.js";
import { DirectorChatProvider, useDirectorChatSurface } from "../providers/DirectorChatProvider.js";
import { CameraStep } from "./CameraStep.js";
import { DirectingScrim } from "./DirectingScrim.js";
import { DirectorChat } from "./DirectorChat.js";
import { FormatStep } from "./FormatStep.js";
import { PreviewStage, UnpublishedStage } from "./PreviewStage.js";
import { ProfileStep } from "./ProfileStep.js";
import type { RecordOutcome } from "./RecordProgress.js";
import { ReviewStep } from "./ReviewStep.js";
import { WizardDirectingIndicator } from "./WizardDirectingIndicator.js";
import { WizardFooter } from "./WizardFooter.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = [
  "actions",
  "confirm",
  "copilot",
  "director",
  "failure",
  "itineraryActions",
  "preferences",
  "prompt",
  "publish",
  "video",
] as const;

/** An override of the words {@link VideoExportWizard} says. */
export type VideoExportWizardStrings = ScopedStudioStrings<(typeof SECTIONS)[number]>;

/**
 * stepGlyphs pairs each step with its glyph ROLE, so the rows of the wizard's list read with
 * the icon-beside-name rhythm of a settings rail: the frame the video is rendered into, the
 * camera that flies it, the profile drawn over it, and the check a reader gives it before
 * recording.
 */
const stepGlyphs: Record<VideoStep, UiGlyph> = {
  camera: "action-capture-view",
  format: "frame-widescreen",
  profile: "profile-graph",
  review: "check",
};

/**
 * VIDEO_WIZARD_CLASS is the class the wizard's layout carries beside the one every full-screen
 * wizard shares, so a host's stylesheet reaches this wizard's steps, rail and stage and no other
 * wizard's.
 */
const VIDEO_WIZARD_CLASS = "mtya-video-wizard";

/** SEEK_STEP_FRACTION is how far one arrow-key press nudges the preview along the flight. */
const SEEK_STEP_FRACTION = 0.05;

/** INTERACTIVE_SELECTOR matches a control that keeps its own keys from the preview shortcuts. */
const INTERACTIVE_SELECTOR =
  "input, textarea, select, button, a, [contenteditable], [role='slider'], [role='menuitem']";

/**
 * recordingStepStyle dims the inert step while a capture runs, so the blocked controls read
 * as blocked rather than merely unresponsive. Hoisted for a stable reference; inert itself is
 * the semantic lock.
 */
const recordingStepStyle: CSSProperties = { opacity: 0.5 };

/**
 * The always-mounted step panels are memoized so a WizardShell re-render that leaves
 * a panel's props unchanged (a step change, a recording flip, a client or outcome change,
 * a format-only cache-hit plan refresh) re-renders none of them. Each still re-renders
 * when its own props or its narrow store subscriptions change. Module-scope wrappers keep
 * the memo boundary stable across renders (a wrapper defined in the shell body would be a
 * fresh component type each render, defeating the memo).
 */
const MemoFormatStep = memo(FormatStep);
const MemoCameraStep = memo(CameraStep);
const MemoProfileStep = memo(ProfileStep);
const MemoReviewStep = memo(ReviewStep);

/**
 * WizardShellProps carry the open wizard state the shell renders from, plus the
 * director-driven slots an organization wizard threads in: `directing` disables
 * the mode cards, the preview transport, and the footer Next/Back while the
 * director drives the camera; `director` is the chat surface mounted into the
 * Camera step's slot; `indicator` is the directing cue + Stop anchored over the
 * whole preview stage; `scrim` is the bare dimming layer over the Camera step's
 * mode cards. They are all optional/absent for a non-organization wizard, which
 * renders the presets + preview + record with no director.
 */
interface WizardShellProps {
  director?: ReactNode;
  directing?: boolean | undefined;
  indicator?: ReactNode;
  itineraryId: string;
  mapClient: MountayaMapOptions["client"];
  scrim?: ReactNode;
  transformRequest?: TileRequestTransform | undefined;
}

/** idleOutcome is a record run that has come to nothing yet, one identity for every reset. */
const idleOutcome: RecordOutcome = { kind: "idle" };

/** doneOutcome is a finished recording. */
const doneOutcome: RecordOutcome = { kind: "done" };

/**
 * useRecordOutcome holds what the last recording came to, and the act that starts one.
 *
 * The outcome is lifted to the shell so the footer's Record owns the dispatch and the Review
 * step renders the progress, the download or the refusal from the outcome the footer produced.
 * A refusal is worded by `failureAlertFor`, so it says why (a map that cannot capture, a plan
 * that changed under the run) rather than asking for a retry that cannot succeed. A run the
 * reader or the director cancelled is no failure, and leaves the outcome idle.
 */
const useRecordOutcome = (): { onRecord: () => void; outcome: RecordOutcome } => {
  const words = useStudioScopedStrings(SECTIONS);
  const { dispatch } = useStudioDispatch();
  const [outcome, setOutcome] = useState<RecordOutcome>(idleOutcome);

  // A plan or overlay change invalidates a finished recording (the blob would
  // not match what the wizard shows), so any terminal outcome falls back to idle (the
  // tool layer clears the stale blob on the same mutations, so a download can never
  // save it either). The refs skip the mount run, and setting the one idle identity over an
  // already-idle outcome is a no-op, so this never causes a spurious re-render.
  const plan = useUiStore(selectVideoExportPlan);
  const profile = useUiStore((state) => state.videoExport?.profile ?? null);
  const seenPlan = useRef(plan);
  const seenProfile = useRef(profile);
  useEffect(() => {
    if (seenPlan.current === plan && seenProfile.current === profile) {
      return;
    }

    seenPlan.current = plan;
    seenProfile.current = profile;
    setOutcome(idleOutcome);
  }, [plan, profile]);

  // Record is the footer's review-step action: clear the prior outcome, dispatch
  // the record through the bus (the tool resolves the plan to poses and drives the
  // wizard map's capture+encode, reporting progress through the store status the
  // RecordProgress view reads), and land the terminal outcome the run resolves to.
  const onRecord = useCallback(() => {
    setOutcome(idleOutcome);
    void dispatch("studio.video.record", {}).then((result) => {
      if (result.ok) {
        setOutcome(doneOutcome);

        return;
      }

      const refusal =
        result.code === "canceled"
          ? null
          : failureAlertFor(result, words.video.record.error, words.failure);
      setOutcome(refusal === null ? idleOutcome : { kind: "error", message: refusal.message });
    });
  }, [dispatch, words]);

  return { onRecord, outcome };
};

/** WizardSteps are where the wizard is in its steps, and the three ways a reader moves. */
interface WizardSteps {
  activeIndex: number;
  /** Opens a step by name, whichever it is: the wizard's list reaches every one of them. */
  goToStep: (step: VideoStep) => void;
  onBack: () => void;
  onNext: () => void;
}

/**
 * useWizardSteps answers the open step's place in the order and the moves from it. Each move
 * is `studio.video.step.set` through the bus, so the shell holds no step of its own.
 */
const useWizardSteps = (step: VideoStep): WizardSteps => {
  const { dispatch } = useStudioDispatch();
  const activeIndex = VIDEO_STEP_ORDER.indexOf(step);

  const goToStep = useCallback(
    (next: VideoStep) => {
      void dispatch("studio.video.step.set", { step: next });
    },
    [dispatch],
  );

  const onBack = useCallback(() => {
    const previous = VIDEO_STEP_ORDER[activeIndex - 1];
    if (previous) {
      goToStep(previous);
    }
  }, [activeIndex, goToStep]);

  const onNext = useCallback(() => {
    const next = VIDEO_STEP_ORDER[activeIndex + 1];
    if (next) {
      goToStep(next);
    }
  }, [activeIndex, goToStep]);

  return { activeIndex, goToStep, onBack, onNext };
};

/**
 * usePreviewShortcuts binds the transport's keyboard: Space toggles play and pause, the arrow
 * keys nudge the flight by a twentieth.
 *
 * They dispatch the same preview verbs the transport buttons do, and read the live status at
 * press time off the store (never as reactive state). `inert` stands them down with the
 * transport: while the director drives, while a recording runs, and while there is no route to
 * fly. They stay out of the way of typing too (the director composer must keep Space).
 */
const usePreviewShortcuts = (inert: boolean): void => {
  const { dispatch } = useStudioDispatch();
  const uiStore = useUiStoreApi();

  useWindowEvent("keydown", (event) => {
    if (inert) {
      return;
    }

    // Every interactive control keeps its own keys (a focused slider's arrows nudge the
    // slider, a focused button's Space clicks it), so the shortcuts apply only when nothing
    // interactive holds focus. The press is read along its composed path, every node from the
    // focused one up: inside a shadow root the window sees the root's host as its target.
    // instanceof Element (not HTMLElement) so a node inside an SVG is read too.
    if (
      event
        .composedPath()
        .some((node) => node instanceof Element && node.matches(INTERACTIVE_SELECTOR))
    ) {
      return;
    }

    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) {
      return;
    }

    if (event.code === "Space") {
      event.preventDefault();
      // A flight in the air is paused. At rest, idle or `parked` on a frame, Space plays, and
      // the play flies on from a parked frame.
      const playing = uiStore.getState().videoExport?.status.kind === "previewing";
      void dispatch(playing ? "studio.video.preview.pause" : "studio.video.preview.play", {});

      return;
    }

    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      // The nudge starts from where the camera is: a flight's frame, or the one a seek parked on.
      const status = uiStore.getState().videoExport?.status;
      const fraction = status && status.kind !== "idle" ? status.fraction : 0;
      const delta = event.key === "ArrowLeft" ? -SEEK_STEP_FRACTION : SEEK_STEP_FRACTION;
      void dispatch("studio.video.preview.seek", {
        fraction: Math.min(1, Math.max(0, fraction + delta)),
      });
    }
  });
};

/**
 * WizardShell is the export-as-video wizard's chrome: a fullscreen Mantine Modal whose body is a
 * full-height flex column of a header (title, itinerary name, close), the wizard's steps, and a
 * footer (Back / Next, or Record on review).
 *
 * **It is laid out as the account and organization pages are** (`WizardLayout`). A rail down
 * the leading side lists the steps, in the order the wizard walks them. The open step stands
 * beside it, under its own name and one sentence. The persistent preview stage takes the room
 * that is left. On a narrow studio the three stack: the stage on top, the steps side by side
 * under it, and the open step in the room that is left.
 *
 * **Every step is one press away.** The list opens any step, in any order: each holds a
 * working default, so nothing a later step needs waits on an earlier one, and a reader who
 * came to change the frame goes straight from Format to Review. The footer's Back and Next
 * still walk the steps in order, for a reader who would rather be led. While the director
 * drives the camera or a recording runs, the list holds every step but the open one, since a
 * move then would fight the director or walk away from the progress.
 *
 * The step panels stay mounted, the ones that are not open hidden rather than suspended, so
 * each keeps its cheap local state across a step change. The preview stage is rendered with no
 * key and no step conditional anywhere in its subtree, so its dedicated preview map mounts
 * EXACTLY ONCE per wizard open and survives every step change (the one regression this layout
 * must never reintroduce). Its only substitute is the publish panel, shown while the itinerary
 * has no publication to fly: a data state, not a step, and one that resolves forward, since
 * publishing mounts the stage, which is still that single mount. Every transition flows through
 * the bus (the list and the footer dispatch studio.video.step.set; the footer Record dispatches
 * studio.video.record), so the shell holds no authoritative step state. The shell owns the
 * wizard MapClient (handed up from the preview's MapView) so the preview seeding and the
 * transport read one client, and it owns the lifted record outcome the footer's Record drives
 * and the Review step reads. While the director drives the camera (`directing`) the footer goes
 * inert, the Camera step disables its mode cards under the scrim, and the stage's directing
 * indicator (with the single Stop) dims the preview; the director chat stays live below the
 * scrim.
 */
const WizardShell = ({
  director,
  directing,
  indicator,
  itineraryId,
  mapClient,
  scrim,
  transformRequest,
}: WizardShellProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const { dispatch } = useStudioDispatch();
  const stepsId = useId();

  // Every field is its own narrow subscription, never the whole videoExport
  // slice, whose identity changes on every preview/record progress tick. The plan
  // read is null only for the frame between a close dispatch and the modal's
  // itinerary-id gate unmounting this shell (the same store write flips both), so
  // the render guard below covers it.
  const plan = useUiStore(selectVideoExportPlan);
  // The route feeds the Format step's length suggestion; null until the itinerary
  // detail loads the route.
  const route = useUiStore(selectVideoExportRoute);
  const step = useUiStore((state) => state.videoExport?.step ?? "format");

  // Recording is read as a PRIMITIVE (not the status object) so the shell does not
  // re-render on every preview/recording progress tick: the status object changes
  // identity each frame, but this boolean only flips at the start/end of a capture.
  const recording = useUiStore((state) => selectVideoExportStatus(state)?.kind === "recording");

  // The exported itinerary's name for the header + the Review summary, off the draft
  // read the publication state shares, so this is a free cache hit.
  const itinerarySubject = useVideoItinerarySubject(itineraryId);

  // A video records the PUBLISHED itinerary. With nothing published there is nothing
  // to record, so the stage becomes the publish panel and Record stands down rather
  // than encoding an empty flight; with the draft ahead, the Review step warns before
  // the capture bakes in geometry the publisher has already replaced.
  const publication = useVideoPublication(itineraryId);
  const unpublished = publication === "unpublished";

  // The exported itinerary's owning organization, hoisted above the unpublished branch
  // because the panel that branch mounts needs it: a PERSONAL itinerary can never be
  // published, so the panel offers the rule rather than the act. Off the same detail read
  // useVideoPublication already made, so it costs no request.
  const organizationId = useVideoOrganizationId();

  // Whether the flight has a route to fly yet: loading until the itinerary detail
  // lands, empty when it flattens to no usable line. The stage overlays the state
  // and the transport disables, so a bare dark map never reads as broken.
  //
  // A publication read that FAILED ends the wait too: it is the draft twin of the
  // published read behind routeState, so a refusal there means neither will land and
  // the cover would otherwise spin for as long as the wizard stays open.
  const routeReady = useVideoRouteReady();
  const routeState = publication === "error" ? "error" : routeReady;

  // Record and the keyboard are the transport's flight by other controls, so they stand down
  // with it: with no route there is nothing to encode, and nothing a preview could show.
  const flyable = routeState === "ready";

  // The wizard map client is handed up from the preview MapView so the seeding hook
  // and the transport share one client; it lives in local state because it is the
  // wizard's own view concern, not shared studio state.
  const [client, setClient] = useState<MapClient | null>(null);

  const { onRecord, outcome } = useRecordOutcome();
  const { activeIndex, goToStep, onBack, onNext } = useWizardSteps(step);
  usePreviewShortcuts(Boolean(directing) || recording || !flyable);

  const close = useCallback(() => {
    void dispatch("studio.video.close", {});
  }, [dispatch]);

  // The steps as the rows of the wizard's list. While the director drives the camera or a
  // recording runs, every step but the open one is held: a move then would fight the director
  // or walk away from the capture's progress, and the open row stays the one stop the list has.
  const held = Boolean(directing) || recording;
  const entries = useMemo(
    () =>
      VIDEO_STEP_ORDER.map(
        (id): SectionNavEntry<VideoStep> => ({
          disabled: held && id !== step,
          glyph: stepGlyphs[id],
          id,
          label: words.video.steps[id].label,
        }),
      ),
    [held, step, words],
  );

  // Null only for the frame between a close dispatch and the modal gate
  // unmounting this shell, with nothing to render against then.
  if (!plan) {
    return null;
  }

  // What each step draws under its heading. Built here so the panels below differ by their
  // step alone.
  const stepBody: Record<VideoStep, ReactNode> = {
    camera: <MemoCameraStep directing={directing} director={director} plan={plan} scrim={scrim} />,
    format: <MemoFormatStep plan={plan} route={route} />,
    profile: <MemoProfileStep />,
    review: <MemoReviewStep outcome={outcome} plan={plan} />,
  };

  return (
    <FullscreenModal ariaLabel={words.video.title} onClose={close}>
      <WizardLayout
        className={VIDEO_WIZARD_CLASS}
        footer={
          <WizardFooter
            activeIndex={activeIndex}
            directing={directing}
            onBack={onBack}
            onNext={onNext}
            onRecord={onRecord}
            recordDisabled={unpublished || !flyable}
            recording={recording}
            stepCount={VIDEO_STEP_ORDER.length}
          />
        }
        header={
          <FullscreenHeader
            closeLabel={words.actions.close}
            onClose={close}
            subject={itinerarySubject ? <DialogSubject {...itinerarySubject} /> : undefined}
            title={words.video.title}
          />
        }
        id={stepsId}
        onChange={goToStep}
        panel={VIDEO_STEP_ORDER.map((id) => (
          // Kept mounted, and hidden while another step is open, so a step's own state
          // survives a look at another.
          <Tabs.Panel keepMounted key={id} value={id}>
            {/* The whole step goes inert while a recording runs: a mid-capture plan
                or overlay edit would desync the file being encoded from the wizard
                (and clear the recorded blob), so every in-step control is blocked
                for the capture's duration; the footer (Record's spinner) stays live. */}
            <Stack gap="lg" inert={recording} style={recording ? recordingStepStyle : undefined}>
              <SectionHead
                description={words.video.steps[id].description}
                title={words.video.steps[id].label}
              />
              <Box>{stepBody[id]}</Box>
            </Stack>
          </Tabs.Panel>
        ))}
        rail={
          <Stack gap="xxs">
            {/* The heading stands over the list where the list is a column. Where the studio
                is narrow the steps stand side by side under the stage, and say what they are
                by their place. */}
            <Text className="mtya-studio-visible-from-md" px="xxs" variant="section-label">
              {words.video.stepsHeading}
            </Text>
            <SectionNav
              ariaLabel={words.video.stepsLabel}
              entries={entries}
              id={stepsId}
              value={step}
            />
          </Stack>
        }
        sections={VIDEO_STEP_ORDER}
        stageAriaLabel={words.video.preview.label}
        value={step}
      >
        {/* The preview stage is mounted unconditionally (no key, no step
            conditional), so the preview map mounts exactly once per wizard open and
            survives every step change. The one thing that does replace it is having
            nothing published to fly: publishing from that panel mounts the real
            stage, which is still the map's single mount for this open. */}
        {unpublished ? (
          <UnpublishedStage itineraryId={itineraryId} organizationId={organizationId} />
        ) : (
          <PreviewStage
            client={client}
            directing={directing}
            indicator={indicator}
            mapClient={mapClient}
            notice={
              publication === "dirty" ? (
                <PublicationNotice
                  itineraryId={itineraryId}
                  organizationId={organizationId}
                  state="dirty"
                />
              ) : undefined
            }
            onClient={setClient}
            plan={plan}
            recording={recording}
            routeState={routeState}
            transformRequest={transformRequest}
          />
        )}
      </WizardLayout>
    </FullscreenModal>
  );
};

/**
 * DirectorRegion heads the Camera step's assistant with its name, as the styles above it are
 * headed with theirs. The hint under the styles sends the reader to "the assistant below", and
 * what stands below needs a name to be found by: unheaded, the first thing under the list was
 * the glyph of whatever stood there, with nothing saying what it belonged to.
 */
const DirectorRegion = ({ children }: { children: ReactNode }) => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <Stack gap="xs" mt="lg">
      <Text variant="section-label">{words.director.heading}</Text>
      {children}
    </Stack>
  );
};

/**
 * DirectorSlot is what the Camera step's director region shows beside a running session. It mirrors
 * the co-pilot panel's gating: a neutral loader while the itinerary detail or the access reads
 * resolve, the no-access notice for a viewer/non-member of the itinerary's organization, the setup
 * notice (with the host's link to the organization's AI settings) when the organization has no AI
 * provider, and else the live director chat. A 409 run start invalidates the same AI-config read,
 * so losing the credential mid-session flips this slot to the setup notice live.
 *
 * The two refusals are notices and not the panel's centred cards: here the assistant is one part
 * of a step, under the styles it refines, and a notice is what a wizard's section says a thing
 * is withheld in.
 */
const DirectorSlot = () => {
  // The wizard itinerary's owning organization (undefined until its detail loads, null for a
  // personal itinerary) and the same availability read the co-pilot panel gates on, so the two
  // surfaces resolve access from one source of truth.
  const organizationId = useVideoOrganizationId() ?? undefined;
  const availability = useCopilotAvailability(organizationId);
  const setupAction = useCopilotSetupAction(organizationId);

  // A personal itinerary never reaches this slot: the wizard shows no step over one
  // ({@link PersonalItineraryNotice}).
  if (organizationId === undefined || availability.loading) {
    return (
      <DirectorRegion>
        <Group justify="center">
          <Loader size="sm" />
        </Group>
      </DirectorRegion>
    );
  }

  if (!availability.writable) {
    return (
      <DirectorRegion>
        <CopilotNoAccessNotice />
      </DirectorRegion>
    );
  }

  return (
    <DirectorRegion>
      {availability.notConfigured ? <CopilotSetupNotice action={setupAction} /> : <DirectorChat />}
    </DirectorRegion>
  );
};

/**
 * DirectedShell is the wizard's shell with the director's slots threaded in while a director
 * session runs, and bare while none does: it reads the surface from the surrounding
 * DirectorChatProvider, and hands the shell the live `directing` flag, the director slot's
 * content, the stage directing indicator and the mode-cards scrim, so the chat, the indicator
 * and the scrim share the one director session the provider owns.
 *
 * The shell is one element at one place whichever way the surface reads, so a session that
 * starts or ends under an open wizard changes the shell's props and remounts nothing of it.
 */
const DirectedShell = ({
  itineraryId,
  mapClient,
  transformRequest,
}: MapSeamProps & { itineraryId: string }) => {
  const director = useDirectorChatSurface();

  return (
    <WizardShell
      directing={director?.directing}
      director={director ? <DirectorSlot /> : undefined}
      indicator={director ? <WizardDirectingIndicator /> : undefined}
      itineraryId={itineraryId}
      mapClient={mapClient}
      scrim={director ? <DirectingScrim /> : undefined}
      transformRequest={transformRequest}
    />
  );
};

/**
 * PersonalItineraryNotice is the whole wizard over a personal itinerary: its title, the sentence
 * that says no video is made of one, and the way out.
 *
 * A video belongs to an organization, and every verb that configures, previews or records one
 * refuses a personal itinerary. The menu entry stands disabled with the same sentence; this is
 * what a wizard reached anyway shows (a host that mounts it, an open that landed before the
 * itinerary's record said who owns it), so it offers no step and nothing to act on.
 */
const PersonalItineraryNotice = () => {
  const words = useStudioScopedStrings(SECTIONS);
  const { dispatch } = useStudioDispatch();

  const close = useCallback(() => {
    void dispatch("studio.video.close", {});
  }, [dispatch]);

  return (
    <FullscreenModal ariaLabel={words.video.title} onClose={close}>
      <FullscreenHeader
        closeLabel={words.actions.close}
        onClose={close}
        title={words.video.title}
      />
      <Center flex={1} p="xl">
        <Alert color="gray" maw={420}>
          {words.itineraryActions.exportAsVideoPersonalHint}
        </Alert>
      </Center>
    </FullscreenModal>
  );
};

/**
 * MapSeamProps are the two answers the wizard's preview map is drawn with.
 *
 * They are stated once and threaded, rather than read from a context, because a preview map is
 * not the studio's map: it rides a tile transform of its own, which reads the published snapshot
 * where the editor's reads the draft (see {@link PreviewSurface}), and a host mounting the wizard
 * itself may hand it a credential of its own. A seam shared with the editor would have to be
 * parameterised by which map is asking, which is a prop wearing a heavier name.
 */
interface MapSeamProps {
  /** The client the preview map reads its tiles and its data through. */
  mapClient: MountayaMapOptions["client"];
  /**
   * The host's rewrite of each tile request the preview map makes, in place of the one the
   * wizard derives.
   *
   * Omitted, the wizard derives one from `mapClient`: its browser-safe credential, its Tile API
   * origin as the only host that receives it, and its language, as a map derives its own, with
   * `surface=published` added to each request it claims, so the preview and the video recorded
   * from it draw the itinerary's published snapshot. One of your own replaces it whole, so it
   * carries the credential and asks for `surface=published` itself.
   */
  transformRequest?: TileRequestTransform | undefined;
}

/**
 * VideoExportWizardProps are what the export wizard takes: the open wizard's itinerary id, the
 * two answers its preview map is drawn with, the answer to a stale AI configuration, the host's
 * remedy for a failed director call and the words the surface says.
 *
 * The itinerary id is the ONE field of the open export the mount above reads: a new id re-keys
 * the wizard and resets its local state. Everything else (plan, step, route, profile, status) is
 * read inside through narrow per-field selectors, so a preview or record progress tick never
 * re-renders the tree.
 */
export interface VideoExportWizardProps extends MapSeamProps {
  /**
   * What to do when a director run reports that an organization's AI configuration is stale.
   *
   * Optional, because its absence is an answer rather than a gap: a host with no cache has
   * nothing to mark stale, and the configuration is re-read on the next natural fetch.
   */
  invalidateAiConfig?: ((organizationId: string) => void) | undefined;
  /** The itinerary the wizard exports: the one its plan, its route and its recording are of. */
  itineraryId: string;
  /**
   * The host's own remedy for a director call that failed, which the model reads after the
   * playbook's recovery for that tool and code.
   *
   * Optional, because its absence is an answer rather than a gap: the model then reads the
   * playbook's recovery alone. Read when a call fails, so one written inline costs nothing.
   */
  recoveryAddendum?: RecoveryAddendum | undefined;
  /**
   * Overrides the words this surface says, for this surface only.
   *
   * Folded onto whatever the provider resolved, so an override naming one key leaves the rest of
   * the section alone, and carried down to the rows and pickers this surface mounts. Scoped to
   * the sections it renders: a key it never says is a type error rather than a silent no-op.
   */
  readonly strings?: VideoExportWizardStrings | undefined;
}

/**
 * VideoExportWizard is the export-as-video wizard entry, gating the AI director on the
 * `video-organization-modes` entitlement. For a viewer granted it, the DirectorChatProvider
 * around the shell runs a director session, so the Camera step hosts the director chat + the
 * mode-cards scrim and the preview stage hosts the directing indicator, and the shell reacts
 * to the director's run; any other viewer gets the presets + preview + record shell
 * with no director session ever instantiated (mirroring the hidden AI Director mode
 * card on the Camera step). The entitlement is read reactively, so a change while the wizard
 * is open reveals or hides the director live, and the shell stays mounted across
 * it: the preview map and the wizard's own state are no part of the director. The tool
 * layer's gate on the director verbs is the real boundary; this mount gate is the matching UI
 * surface.
 *
 * A video belongs to an organization, so over a PERSONAL itinerary the wizard shows no step: only
 * the sentence that says so, and its close ({@link PersonalItineraryNotice}). While the itinerary's
 * record is loading, the wizard is drawn as for any other. Mounting useVideoRouteSync here feeds
 * the wizard its route the moment the exported itinerary's detail loads, independent of the
 * studio's active itinerary, which is what makes the preview fly and the preset radios land;
 * useVideoProfileSeed seeds the profile overlay's units + language from the viewer's preferences on
 * open; the shell's useVideoItinerarySubject reads the exported itinerary's name for the header (a
 * free hit on the route-sync cache). All run once per open since the wizard subtree is keyed by
 * itinerary id.
 *
 * **`MountayaStudio` mounts it**, while a video export is open (the itinerary menu's "Export as
 * video" opens one, through `studio.video.open`), keyed on the export's itinerary id. Its preview
 * draws through the studio map's own client, and the host's `behavior.video` and
 * `behavior.invalidateAiConfig` supply the rest, so a host of the assembled studio mounts nothing.
 * Mount it yourself in a surface of your own, under a `MountayaStudioHost` and inside the element
 * context of the map the preview mirrors: the preview resolves its base map from that map's
 * catalogue, and draws none where no map is stated.
 *
 * Its layout carries the class `mtya-video-wizard`, which a stylesheet names to style this wizard
 * and no other: the size of its fields, say, where a host's forms are denser than the studio's.
 *
 * @example
 * ```tsx
 * // A wizard mounted in a surface of your own: the preview map's client, and the rewrite that
 * // authorizes its tiles, both yours.
 * declare const mapClient: VideoExportWizardProps["mapClient"];
 * declare const transformRequest: VideoExportWizardProps["transformRequest"];
 *
 * const wizard = (
 *   <VideoExportWizard
 *     itineraryId="itinerary-id"
 *     mapClient={mapClient}
 *     transformRequest={transformRequest}
 *   />
 * );
 * ```
 */
export const VideoExportWizard = ({
  invalidateAiConfig,
  itineraryId,
  mapClient,
  recoveryAddendum,
  strings,
  transformRequest,
}: VideoExportWizardProps) => {
  // The director's session runs the camera verbs against the SHARED studio context, which is
  // the one thing here that is still host-shaped: a camera-scoped bus of its own, over this
  // application's tool context.
  const ctx = useStudioToolContext<StudioToolContext>();
  useVideoRouteSync();
  useVideoProfileSeed();
  const withOrgModes = useStudioEntitlement("video-organization-modes");
  // `null` once the record says no organization owns the itinerary; `undefined` while it loads.
  const personal = useVideoOrganizationId() === null;

  // The entitlement is the gate, and the only one. A UI kill switch beside it, hard-coded
  // false, withholds the director from every viewer the host grants it to: a temporary hide
  // that outlives whatever it was hiding and reads as a feature that simply does not work. The
  // tool layer's gate is the real boundary; this is the same boundary, said once. A personal
  // itinerary runs no session, since no organization owns it and the wizard shows no step.
  return (
    <StudioStringsScope sections={SECTIONS} strings={strings}>
      <DirectorChatProvider
        ctx={ctx}
        enabled={withOrgModes && !personal}
        invalidateAiConfig={invalidateAiConfig}
        recoveryAddendum={recoveryAddendum}
      >
        {personal ? (
          <PersonalItineraryNotice />
        ) : (
          <DirectedShell
            itineraryId={itineraryId}
            mapClient={mapClient}
            transformRequest={transformRequest}
          />
        )}
      </DirectorChatProvider>
    </StudioStringsScope>
  );
};
