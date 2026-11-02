import { Alert, Box, Center, Loader, Select, Stack, Text } from "@mantine/core";
import { type ReactNode, useCallback, useMemo, useState } from "react";

import { useCollection, useCollections } from "@mountaya/client-react";
import {
  clampConfigToFieldDependencies,
  clampConfigToSafetyRules,
  type EmbedConfig,
  type EmbedSafetyRules,
  type PublishableKeySeam,
  resolveOrgEmbedDefaults,
  type ShareLinkTarget,
  type StoredEmbedDefaults,
} from "@mountaya/studio";
import {
  failureAlertFor,
  type PublicationState,
  publicationStateOf,
} from "@mountaya/studio/strings";

import { useEveryPage } from "../../collections/hooks/useEveryPage.js";
import { FullscreenHeader } from "../../fullscreen/components/FullscreenHeader.js";
import { FullscreenModal } from "../../fullscreen/components/FullscreenModal.js";
import { WizardLayout } from "../../fullscreen/components/WizardLayout.js";
import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioNotify } from "../../headless/providers/notify.js";
import {
  type ScopedStudioStrings,
  StudioStringsScope,
  useStudioScopedStrings,
} from "../../headless/providers/studioStrings.js";
import { useEmbeddedStudio } from "../../host/hooks/useEmbeddedStudio.js";
import { useItineraryEditable } from "../../itinerary/hooks/useItineraryEditable.js";
import {
  type ItinerarySubject,
  useItinerarySubjectById,
} from "../../itinerary/hooks/useItinerarySubject.js";
import { useStudioItinerary } from "../../itinerary/hooks/useStudioItinerary.js";
import { ConfirmModal } from "../../modals/components/ConfirmModal.js";
import { DialogSubject } from "../../primitives/components/DialogSubject.js";
import { PrivacyControl } from "../../primitives/components/PrivacyControl.js";
import { usePublishableScope } from "../../publication/hooks/usePublishableScope.js";
import { CONFIRM_MODAL_Z_INDEX } from "../../theme/rules/zIndex.js";
import { useEmbedLayerOptions } from "../hooks/useEmbedLayerOptions.js";
import { useEmbedPreviewCamera } from "../hooks/useEmbedPreviewCamera.js";
import { type DefaultView, emptyDefaultView } from "./DefaultViewControl.js";
import { EmbedConfigForm } from "./EmbedConfigForm.js";
import type { EmbedConfigPatch } from "./EmbedFieldControl.js";
import { EmbedKeyPanel } from "./EmbedKeyPanel.js";
import { EmbedStage } from "./EmbedStage.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["actions", "controls", "embed", "preferences", "privacy", "publish"] as const;

/** The section a refusal's reason is read from, apart from the words a host overrides here. */
const FAILURE_SECTIONS = ["failure"] as const;

/** An override of the words CollectionSelect says. */
type CollectionSelectStrings = ScopedStudioStrings<(typeof SECTIONS)[number]>;

/** An override of the words {@link EmbedWizard} says. */
export type EmbedWizardStrings = ScopedStudioStrings<(typeof SECTIONS)[number]>;

/**
 * CollectionSelectProps drive the embed collection picker: the itinerary the embed
 * renders (whose memberships the picker offers), the currently scoped collection id
 * (null when the embed is a standalone itinerary), and the change callback the wizard
 * stores the choice through.
 */
interface CollectionSelectProps {
  itineraryId: string;
  onChange: (collectionId: string | null) => void;
  value: string | null;
  /**
   * Overrides the words this surface says, for this surface only.
   *
   * Folded onto whatever the provider resolved, so an override naming one key leaves the rest of
   * the section alone, and carried down to the rows and pickers this surface mounts. Scoped to
   * the sections it renders: a key it never says is a type error rather than a silent no-op.
   */
  readonly strings?: CollectionSelectStrings | undefined;
}

/**
 * CollectionSelect lets the publisher scope the embed to a collection the itinerary
 * belongs to, so the embed can layer that collection's other itineraries/zones (the
 * with_collection_* toggles below it). It lists the collections holding the itinerary
 * (`useCollections` filtered by `itinerary_id`), every page of them, since those are the only
 * ones whose collection_id the embed can meaningfully render. Clearable: clearing it returns
 * the embed to the standalone itinerary (and disables the content toggles upstream).
 */
const CollectionSelect = ({ itineraryId, onChange, strings, value }: CollectionSelectProps) => {
  const words = useStudioScopedStrings(SECTIONS, strings);

  const holding = useCollections({ itinerary_id: itineraryId }, { enabled: itineraryId !== "" });
  useEveryPage(holding);
  const { data, isLoading } = holding;

  const options = useMemo(
    () => (data ?? []).map((collection) => ({ label: collection.name, value: collection.id })),
    [data],
  );

  return (
    <StudioStringsScope sections={SECTIONS} strings={strings}>
      <Select
        clearable
        data={options}
        description={words.embed.collection.pickerDescription}
        disabled={isLoading}
        label={words.embed.collection.pickerLabel}
        nothingFoundMessage={words.embed.collection.pickerEmpty}
        onChange={onChange}
        placeholder={words.embed.collection.pickerPlaceholder}
        searchable
        value={value}
      />
    </StudioStringsScope>
  );
};

/**
 * inertEmbedOrganization is the answer with no organization seam: found, settled, nothing saved
 * and nothing locked off. Hoisted so the wizard's memo over it does not rebuild every render.
 */
const inertEmbedOrganization: StudioEmbedOrganization = { found: true, pending: false };

/**
 * inertEmbedKeys is the empty key list, which is what makes the panel render its "provide a key"
 * note.
 */
const inertEmbedKeys: PublishableKeySeam = { keys: [] };

/**
 * StudioEmbedOrganization is what a host can say about the organization an embeddable resource
 * belongs to.
 *
 * Its members are one read on the host's side and are stated separately because the wizard
 * branches on each: `pending` holds the loader, `found` decides between the configuration
 * surface and the not-embeddable refusal, `defaults` seeds the form, and `safetyRules` clamps
 * what the publisher may then turn on.
 *
 * None of it is in the public contract (an organization's stored embed preferences and its
 * safety rules live in whatever account model the host runs), which is exactly why this is a
 * seam and not a fetch.
 */
export interface StudioEmbedOrganization {
  /** The organization's saved starting point for a new embed, where it keeps one. */
  readonly defaults?: StoredEmbedDefaults | undefined;
  /**
   * Whether the host resolved the organization at all.
   *
   * False is a refusal rather than an error: a resource whose owner this host cannot see is a
   * resource it cannot mint an embeddable key for, so the wizard says so instead of rendering a
   * form that could never produce a working snippet.
   */
  readonly found: boolean;
  /** True while the host is still resolving; the wizard shows a loader rather than a form. */
  readonly pending: boolean;
  /** The rules every embed of this organization is clamped to. */
  readonly safetyRules?: EmbedSafetyRules | undefined;
}

/**
 * StudioEmbedOrganizationSeam is a hook that resolves {@link StudioEmbedOrganization} for one
 * organization.
 *
 * A hook over the id rather than a resolved value, because which organization is in play is
 * discovered by the wizard's own read of the resource: it is not known at the mount site.
 *
 * The wizard calls it as a hook, so a host implements it with their own query hooks: on every
 * render of the one component that asks, which mounts once the resource has loaded and
 * `usePublishableScope` has admitted its owner. The id is always that of a real organization
 * that can publish. It is never called while the resource is loading, for a personal resource,
 * or with an empty id.
 *
 * Absent, the wizard treats every organization as found with no stored defaults and no rules:
 * the publisher starts from the shipped defaults and nothing is locked off. That is the right
 * answer for a host with no such notion, and it is why this is optional rather than required.
 */
export type StudioEmbedOrganizationSeam = (organizationId: string) => StudioEmbedOrganization;

/**
 * StudioEmbedKeysSeam is a hook that resolves the publishable keys an embed of this organization
 * may carry.
 *
 * A hook over the id for the same reason as {@link StudioEmbedOrganizationSeam}, called on the
 * same terms and with the same ids, and a separate one because the two are separate reads: a host
 * may know its keys and keep no embed preferences at all. What makes a key EMBEDDABLE reads scope
 * and revocation fields key management owns, so the host applies that rule and hands back what
 * survives.
 *
 * Absent, the key panel renders its "provide a key" note: a wizard that cannot list keys can
 * still produce a snippet the publisher pastes one into.
 */
export type StudioEmbedKeysSeam = (organizationId: string) => PublishableKeySeam;

/**
 * EmbedWizardProps carry the resource the wizard embeds: an itinerary or a
 * collection. The wizard keys its own body on that resource and on the organization that
 * owns it, so another target starts from its own defaults with no key from the host.
 */
export interface EmbedWizardProps {
  /**
   * The hook that answers the publishable keys an embed of the resolved organization may carry.
   *
   * The wizard calls it as a hook, on every render, so it keeps one identity for the wizard's
   * life: a hook declared at module scope, as {@link EmbedWizard}'s example hands one. Handing
   * another hook, or none, to an open wizard changes the hooks it calls.
   */
  useKeys?: StudioEmbedKeysSeam | undefined;
  /**
   * The hook that answers what the host can say about the organization the resource belongs
   * to. It keeps one identity for the wizard's life, as {@link EmbedWizardProps.useKeys} does.
   */
  useOrganization?: StudioEmbedOrganizationSeam | undefined;
  /**
   * The itinerary or the collection the snippet is authored for, as `{ kind, id }`: the target
   * `studio.embed.open` takes and the embed slot holds.
   */
  target: ShareLinkTarget;
  /**
   * Overrides the words this surface says, for this surface only.
   *
   * Folded onto whatever the provider resolved, so an override naming one key leaves the rest of
   * the section alone, and carried down to the rows and pickers this surface mounts. Scoped to
   * the sections it renders: a key it never says is a type error rather than a silent no-op.
   */
  readonly strings?: EmbedWizardStrings | undefined;
}

/**
 * EmbedVisibilityProps are the itinerary whose visibility the rail flips, what it is now, and the
 * organization that owns it.
 */
interface EmbedVisibilityProps {
  isPrivate: boolean;
  itineraryId: string;
  organizationId: string;
}

/**
 * EmbedVisibility is the wizard's one mutating affordance: the itinerary's visibility, flipped
 * behind an acknowledgement.
 *
 * The control is read off the persisted `isPrivate`, and a change is staged, not sent: flipping
 * public↔private changes who can embed the itinerary across organizations, so the reader
 * acknowledges the consequence first and the control stays where it is until the write lands.
 *
 * A refused flip leaves the control where it was, behind a dialog that has closed, and the
 * reader who ticked an acknowledgement would take the itinerary for flipped. So the reason is
 * said, through the host's toasts: the wizard fills the screen, and an alert on the map would
 * sit behind it. It is the reason alone, by the rule every refused dispatch is worded by, which
 * also says what is no failure at all.
 *
 * The flip writes the itinerary, so it is offered only to a reader who may edit it: for anyone
 * else, a member whose role reads only among them, the control states the visibility and is
 * disabled.
 */
const EmbedVisibility = ({ isPrivate, itineraryId, organizationId }: EmbedVisibilityProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  // An embed is an organization's, so the organization's arm of the grant answers.
  const editable = useItineraryEditable({ createdById: undefined, organizationId });
  const { failure } = useStudioScopedStrings(FAILURE_SECTIONS);
  const notify = useStudioNotify();
  const { dispatch } = useStudioDispatch();

  // The flip the reader asked for, held until they acknowledge it. Null while none is pending,
  // which is the dialog closed.
  const [pendingPrivate, setPendingPrivate] = useState<boolean | null>(null);

  // The direction of the pending flip selects the acknowledge dialog's wording. Reading the
  // "to public" side while nothing is pending is harmless: the dialog is closed, so nothing is
  // shown, and the alternative is four conditionals down in the markup.
  const visibilityCopy =
    pendingPrivate === true ? words.privacy.confirm.toPrivate : words.privacy.confirm.toPublic;

  // Acknowledged: flip the visibility through the bus like every other mutation (an
  // edit in flight is not tracked here: the bus serializes), then close the dialog.
  // The persisted isPrivate updates on the write-through refetch, which is what moves
  // the privacy control to its new state.
  const onConfirmVisibility = () => {
    if (pendingPrivate !== null) {
      void dispatch("studio.itinerary.update", {
        isPrivate: pendingPrivate,
        itineraryId,
      }).then((result) => {
        const refusal = failureAlertFor(result, "", failure);
        if (refusal !== null) {
          notify.error(refusal.message.trim());
        }
      });
    }

    setPendingPrivate(null);
  };

  return (
    <>
      <PrivacyControl
        caption={words.privacy.embedScope}
        disabled={!editable}
        onChange={setPendingPrivate}
        resource="itinerary"
        value={isPrivate}
      />

      {/* The privacy acknowledge gate: flipping public↔private changes which
          organizations can embed the itinerary, so the confirm spells out the
          consequence and demands an explicit acknowledgement before the bus write. The
          direction (going private vs public) selects the words. */}
      <ConfirmModal
        acknowledgeLabel={visibilityCopy.acknowledge}
        body={visibilityCopy.body}
        cancelLabel={words.actions.cancel}
        closeLabel={words.actions.close}
        confirmLabel={visibilityCopy.confirm}
        onCancel={() => setPendingPrivate(null)}
        onConfirm={onConfirmVisibility}
        opened={pendingPrivate !== null}
        title={visibilityCopy.title}
        tone="cautionary"
        zIndex={CONFIRM_MODAL_Z_INDEX}
      />
    </>
  );
};

/**
 * EmbedWizardBodyProps thread the loaded, embeddable context down to the body: the target and its
 * name, its private flag, its publication state, the owning organization id, whether the
 * organization requires a session token, the keys the host resolved, and the organization's embed
 * defaults and safety rules the config seeds from and each section's reset returns to. The body is
 * split out so it mounts only once the resource and organization have loaded and the embeddability
 * gate has passed: it never renders against a missing organization.
 *
 * `itinerarySubject` and `publication` are ITINERARY answers. A collection has no
 * publication, so its publication is always "published" (the state that asks the
 * stage for nothing special), and it carries no measured subject line, so the header
 * falls back to naming it. That keeps the branch where the value is COMPUTED rather
 * than spreading a "does this resource have a publication" question through the body.
 */
interface EmbedWizardBodyProps {
  defaults: EmbedConfig;
  isPrivate: boolean;
  /** The keys the snippet may carry, resolved by the host for this organization. */
  keys: PublishableKeySeam;
  itinerarySubject: ItinerarySubject | null;
  name: string;
  organizationId: string;
  /**
   * publication is what the preview can honestly show: the stage swaps the iframe for
   * the unpublished panel when nothing is live, and states above the preview when the
   * editor has moved past the publication it renders.
   */
  publication: PublicationState;
  requireSessionToken: boolean;
  safetyRules: EmbedSafetyRules | undefined;
  target: ShareLinkTarget;
}

/**
 * EmbedWizardBody is the wizard's interactive surface once the data has loaded: the
 * header (title, the target's name, close), the left configuration rail (visibility,
 * publishable key, collection scope, the grouped config sections), and the right stage
 * (live preview and copy-paste snippet). It owns the single local EmbedConfig (the config
 * form is local state, not a mutation: only the visibility flip and the modal close go
 * through the bus), plus the selected key and the captured default view. Each config
 * section carries its own reset to the organization defaults, leaving the key and visibility alone.
 * The body mounts only once the organization has resolved (the wizard gates on it), so the config
 * seeds directly from the organization's own defaults; a later background refetch never clobbers
 * an in-progress edit. The live preview map always renders (a member sees any itinerary
 * they own); only the copyable snippet is gated, while no key is selected, since a
 * snippet is served to an anonymous visitor through a publishable key.
 *
 * The preview shows the PUBLISHED itinerary, so the publication state drives two more
 * branches: nothing published yet swaps the whole stage for the unpublished panel
 * (there would be no map and no usable snippet), and a draft ahead of the publication
 * raises the publication notice above the preview, so the gap between the editor and the
 * preview is stated rather than mistaken for a bug.
 */
const EmbedWizardBody = ({
  defaults,
  isPrivate,
  keys,
  itinerarySubject,
  name,
  organizationId,
  publication,
  requireSessionToken,
  safetyRules,
  target,
}: EmbedWizardBodyProps) => {
  // The wizard's one MUTATING affordance, the visibility flip, is itinerary-only.
  // A collection's privacy is not flipped from here: the collection update is a full
  // metadata replace (name, description and privacy), so a wizard holding a stale name
  // would clobber a colleague's concurrent rename to move one boolean. The collection's
  // own edit dialog owns that choice, where the full explanation and the narrower
  // author-or-owner/admin authorization already live; here the rail only STATES the
  // privacy so a publisher learns why their embed renders blank.
  const itineraryId = target.kind === "itinerary" ? target.id : undefined;
  const words = useStudioScopedStrings(SECTIONS);
  const { dispatch } = useStudioDispatch();

  // The organization defaults a publisher edits from and resets to are first clamped to the
  // organization's safety rules, so a capability the organization locked off for embeds (e.g.
  // profile analysis) starts off and stays off: default_props and safety_rules are independent, and
  // the server strips a restricted capability for visitors, so the wizard's baseline mirrors that
  // rather than offering a value the embed would never honor. The live config seeds from this
  // clamped baseline.
  //
  // The dependency clamp rides along, so an organization whose stored default_props say
  // "analysis on, chart off" opens the wizard on a state it could actually publish. A
  // baseline the form would immediately have to correct is a baseline the Reset button
  // would keep restoring.
  const clampedDefaults = useMemo(
    () => clampConfigToFieldDependencies(clampConfigToSafetyRules(defaults, safetyRules)),
    [defaults, safetyRules],
  );

  const [config, setConfig] = useState<EmbedConfig>(clampedDefaults);
  const [publishableKey, setPublishableKey] = useState<string | null>(null);
  // The collection the publisher scoped the embed to (null = standalone itinerary). It
  // rides the snippet as collection_id, which frames the embed on this itinerary inside
  // its collection rather than showing the route alone.
  const [collectionId, setCollectionId] = useState<string | null>(null);
  // The per-embed default camera the publisher captured from the preview (all-null =
  // no default, so the embed opens at the plain fit-to-route). It rides the snippet and
  // the preview as the `#view` hash: a presentation choice held here rather than a
  // config mutation.
  const [defaultView, setDefaultView] = useState<DefaultView>(emptyDefaultView);

  // The seam to the preview iframe's live camera: registerPreviewWindow is handed to
  // the stage (it assigns the iframe's contentWindow), and requestCamera drives the
  // "Set current view as default" round-trip over postMessage. The wizard owns it so
  // the capture button (in the rail) and the iframe (in the stage) share one transport.
  const previewCamera = useEmbedPreviewCamera();

  // Capture reads the live preview camera and writes it into the default view (mapping
  // each missing channel to null); a null reply (preview not ready / reply timed out)
  // leaves the view unchanged. The control awaits this and shows progress meanwhile.
  const captureDefaultView = useCallback(async (): Promise<void> => {
    const view = await previewCamera.requestCamera();
    if (view) {
      setDefaultView({
        bearing: view.bearing ?? null,
        center: view.center ?? null,
        pitch: view.pitch ?? null,
        zoom: view.zoom ?? null,
      });
    }
  }, [previewCamera]);

  const layerOptions = useEmbedLayerOptions(config, safetyRules, organizationId);

  // One callback for the life of the rules it clamps by: each field's control is rendered
  // again when what it reads changes, and a callback built per render would change for all of
  // them at every keystroke of the wizard.
  const patchConfig = useCallback(
    (patch: EmbedConfigPatch) =>
      // Re-clamp on every patch so a safety-restricted boolean can never be
      // turned on. The control is disabled, and this is the backstop behind it: a
      // section reset patch carries the clamped defaults already, and any other
      // source of a patch stays bounded by the rules.
      //
      // The dependency clamp runs AFTER the safety one, and the order is the
      // only one that works: a safety rule can force the elevation chart off,
      // and the fields that need the chart have to fall with it. Clamping
      // dependencies first would leave them standing whenever the ORGANIZATION was what
      // turned the chart off.
      setConfig((current) =>
        clampConfigToFieldDependencies(
          clampConfigToSafetyRules({ ...current, ...patch }, safetyRules),
        ),
      ),
    [safetyRules],
  );

  const onClose = () => {
    void dispatch("studio.embed.close", {});
  };

  // Gate the snippet only on a missing key: a snippet needs a publishable key to
  // authenticate at all. Visibility is NOT gated: a private itinerary still gets its
  // correct snippet; it simply renders blank for an anonymous visitor until the
  // publisher makes the itinerary public, which the publisher accepts. The preview
  // iframe is owner-truthful and always renders the publisher's own itinerary
  // regardless of privacy.
  const gated = !publishableKey
    ? { description: words.embed.gated.noKey.description, title: words.embed.gated.noKey.title }
    : null;

  return (
    <WizardLayout
      header={
        <FullscreenHeader
          closeLabel={words.actions.close}
          onClose={onClose}
          subject={
            itinerarySubject ? (
              <DialogSubject {...itinerarySubject} />
            ) : (
              <DialogSubject name={name} />
            )
          }
          title={words.embed.title}
        />
      }
      rail={
        <Stack gap="lg">
          {itineraryId === undefined ? (
            // A collection's privacy is stated, not flipped (see the note on itineraryId
            // above). A public collection needs no line at all: the embed will render, which
            // is the unremarkable case.
            isPrivate ? (
              <Text c="dimmed" size="xs">
                {words.embed.collection.privateNotice}
              </Text>
            ) : null
          ) : (
            <EmbedVisibility
              isPrivate={isPrivate}
              itineraryId={itineraryId}
              organizationId={organizationId}
            />
          )}

          <EmbedKeyPanel
            keys={keys}
            onChange={setPublishableKey}
            requireSessionToken={requireSessionToken}
            value={publishableKey}
          />

          {/* The collection scope is a CONTENT choice, not a display setting, so it
                rides the rail beside the visibility and key panels rather than inside
                the display-config accordion. Choosing one frames the embed on this
                itinerary inside its collection; what that collection may expose of its
                contents is the organization's own clamp, applied server-side. A
                COLLECTION target already IS the scope, so it offers no picker. */}
          {itineraryId === undefined ? null : (
            <CollectionSelect
              itineraryId={itineraryId}
              onChange={setCollectionId}
              value={collectionId}
            />
          )}

          <EmbedConfigForm
            config={config}
            defaults={clampedDefaults}
            defaultView={defaultView}
            layerOptions={layerOptions}
            onCaptureCamera={captureDefaultView}
            onDefaultViewReset={() => setDefaultView(emptyDefaultView)}
            onPatch={patchConfig}
            safetyRules={safetyRules}
          />
        </Stack>
      }
    >
      {/* Trim the stage's top inset (pt) so the preview sits closer under the header
            divider, matching the rail, while keeping the side and bottom room at md. */}
      <Box className="mtya-fullscreen-stage" flex={1} pb="md" pt="sm" px="md">
        <EmbedStage
          collectionId={target.kind === "collection" ? target.id : collectionId}
          config={config}
          defaults={clampedDefaults}
          defaultView={defaultView}
          dirty={publication === "dirty"}
          gated={gated}
          itineraryId={itineraryId ?? null}
          name={name}
          onPreviewWindow={previewCamera.registerPreviewWindow}
          organizationId={organizationId}
          publishableKey={publishableKey}
          requireSessionToken={requireSessionToken}
          unpublished={publication === "unpublished"}
        />
      </Box>
    </WizardLayout>
  );
};

/**
 * EmbedWizardStatus is what the wizard draws in place of its form: the header with its title and
 * close, over one centred state. The wizard is a fullscreen dialog, and on touch there is no
 * overlay to tap and no key to press, so every state that shows no form keeps the way out.
 */
const EmbedWizardStatus = ({ children }: { children: ReactNode }) => {
  const words = useStudioScopedStrings(SECTIONS);
  const { dispatch } = useStudioDispatch();

  const onClose = () => {
    void dispatch("studio.embed.close", {});
  };

  return (
    <>
      <FullscreenHeader
        closeLabel={words.actions.close}
        onClose={onClose}
        title={words.embed.title}
      />
      <Center flex={1} p="xl">
        {children}
      </Center>
    </>
  );
};

/**
 * EmbedWizardLoader is what the wizard shows while an answer it needs is in flight: the resource,
 * or what the host says about the organization that owns it.
 */
const EmbedWizardLoader = () => (
  <EmbedWizardStatus>
    <Loader />
  </EmbedWizardStatus>
);

/**
 * EmbedWizardRefusal says that the target cannot be embedded, and names the resource the wizard
 * was opened for. Both kinds are refused for the same reason (no organization that can publish
 * owns it, so no publishable key can exist to carry the embed), but a reader told their
 * collection is an itinerary stops trusting the sentence.
 */
const EmbedWizardRefusal = ({ target }: { target: ShareLinkTarget }) => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <EmbedWizardStatus>
      <Alert color="gray" maw={420}>
        {target.kind === "collection"
          ? words.embed.notEmbeddableCollection
          : words.embed.notEmbeddable}
      </Alert>
    </EmbedWizardStatus>
  );
};

/**
 * EmbedWizardNotOffered says that this studio builds no embed: an Embedded Studio, whose page
 * holds none of the session the wizard's live preview and camera capture read over, so neither
 * would ever answer. It names where an embed is built rather than refusing the target.
 */
const EmbedWizardNotOffered = () => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <EmbedWizardStatus>
      <Alert color="gray" maw={420}>
        {words.embed.notOffered}
      </Alert>
    </EmbedWizardStatus>
  );
};

/**
 * EmbedWizardLoadFailure says that the target could not be read, which is no refusal to embed
 * it: nothing says who owns the target, so nothing says it cannot be embedded.
 */
const EmbedWizardLoadFailure = () => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <EmbedWizardStatus>
      <Alert color="red" maw={420}>
        {words.embed.targetLoadFailed}
      </Alert>
    </EmbedWizardStatus>
  );
};

/**
 * EmbedWizardOwnerProps hand {@link EmbedWizardOwner} a resource that has loaded and whose owner
 * can publish: what the body needs of the resource, the id of the organization that owns it,
 * and the two host seams that answer for that organization.
 */
interface EmbedWizardOwnerProps {
  isPrivate: boolean;
  itinerarySubject: ItinerarySubject | null;
  name: string;
  /** The owning organization's id: always a real organization that can publish, never empty. */
  organizationId: string;
  publication: PublicationState;
  target: ShareLinkTarget;
  useKeys: StudioEmbedKeysSeam | undefined;
  useOrganization: StudioEmbedOrganizationSeam | undefined;
}

/**
 * EmbedWizardOwner asks the host about the organization an embeddable resource belongs to, and
 * renders what the answer allows: the loader while the host is resolving it, the refusal for an
 * organization the host cannot resolve, and the configuration surface otherwise.
 *
 * It is a component of its own because both seams are hooks: a host implements each with its own
 * query hooks, so each has to be called on every render of whichever component calls it. This one
 * mounts only for a loaded resource whose owner `usePublishableScope` admits, which is what lets it
 * call both unconditionally and still never ask about an organization that is not one: the empty id
 * a loading record would leave in its place, or a personal scope.
 *
 * The organization read is the membership boundary as well. An organization the viewer cannot
 * read fails to load on the host's side, the seam answers `found: false`, and the wizard refuses
 * rather than rendering a form that could never produce a working snippet.
 */
const EmbedWizardOwner = ({
  isPrivate,
  itinerarySubject,
  name,
  organizationId,
  publication,
  target,
  useKeys,
  useOrganization,
}: EmbedWizardOwnerProps) => {
  // The host's answer for this organization: its saved starting point, the rules it clamps
  // every embed to, and whether it could be resolved at all. With no seam at all it answers a
  // found organization with nothing saved and nothing locked, which is a wizard that works from
  // the shipped defaults.
  const org = useOrganization?.(organizationId) ?? inertEmbedOrganization;

  // Resolved here rather than beside the body below, and that placement is the rule for both
  // seams: a host implements one with their own query hooks, so calling it inside the loaded
  // branch of a ternary would call those hooks on some renders and not others.
  const embedKeys = useKeys?.(organizationId) ?? inertEmbedKeys;

  const defaults = useMemo(() => resolveOrgEmbedDefaults(org.defaults), [org.defaults]);

  if (org.pending) {
    return <EmbedWizardLoader />;
  }

  if (!org.found) {
    return <EmbedWizardRefusal target={target} />;
  }

  return (
    <EmbedWizardBody
      defaults={defaults}
      isPrivate={isPrivate}
      itinerarySubject={itinerarySubject}
      keys={embedKeys}
      name={name}
      organizationId={organizationId}
      publication={publication}
      requireSessionToken={Boolean(org.safetyRules?.require_session_token)}
      safetyRules={org.safetyRules}
      target={target}
    />
  );
};

/**
 * ResolvedTarget is the loaded target, itinerary or collection, as the one shape the wizard
 * reads.
 */
interface ResolvedTarget {
  isPrivate: boolean;
  name: string;
  /** The owning organization, or null for a personal resource, which belongs to none. */
  organizationId: string | null;
  publication: PublicationState;
}

/**
 * EmbedWizard is the embed-in-website wizard entry: it loads the target (an itinerary or a
 * collection), reads the organization that owns it, and gates on embeddability before rendering
 * the configuration surface.
 *
 * Embeddability is `usePublishableScope`'s answer for the owning organization, the one rule
 * every output of an organization is gated on, so the action menus and the wizard agree by
 * construction. A resource owned by no organization, by a personal scope or by one the host
 * cannot resolve shows the not-embeddable state rather than a broken form, which is also why a
 * PERSONAL collection is never embeddable: its scope can mint no publishable key to scope one to. A
 * target whose read failed is none of those: the wizard says it could not be loaded
 * (`embed.targetLoadFailed`) and refuses nothing.
 *
 * It is offered in Mountaya's web application alone. In an Embedded Studio, whose client carries
 * a publishable key, it reads nothing and says that embeds are configured in that application:
 * its live preview and its camera capture read over the application's own session, which an
 * integrator's page does not hold.
 *
 * While the resource loads it shows a loader and asks the host nothing. Once the resource has
 * loaded and its owner can publish, {@link EmbedWizardOwner} asks the host about that
 * organization and hands the resolved context to the body, which owns the local config and
 * renders the rail and the stage. The wizard mounts in a fullscreen Modal whose body is a
 * full-height column; the modal close dispatches studio.embed.close through the bus.
 *
 * @example
 * ```tsx
 * // The host's own hooks, declared at module scope so each keeps one identity.
 * declare const useEmbedKeys: StudioEmbedKeysSeam;
 * declare const useEmbedOrganization: StudioEmbedOrganizationSeam;
 * declare const target: EmbedWizardProps["target"];
 *
 * const embed = (
 *   <EmbedWizard target={target} useKeys={useEmbedKeys} useOrganization={useEmbedOrganization} />
 * );
 * ```
 */
export const EmbedWizard = ({ strings, target, useKeys, useOrganization }: EmbedWizardProps) => {
  const words = useStudioScopedStrings(SECTIONS, strings);
  const { dispatch } = useStudioDispatch();
  // An Embedded Studio builds no embed, so it reads nothing for one: with no id, both reads
  // below are disabled.
  const embeddedStudio = useEmbeddedStudio();
  const itineraryId = !embeddedStudio && target.kind === "itinerary" ? target.id : undefined;
  const collectionId = !embeddedStudio && target.kind === "collection" ? target.id : undefined;

  // Exactly one of these reads fires: the other's id is undefined, which disables its
  // query. Both hooks are bound unconditionally because React hooks cannot be called
  // conditionally, and a disabled query issues no request.
  //
  // The itinerary read is the DRAFT, deliberately: it supplies the name, the privacy
  // flag, the owning organization and the publication state, which only the draft can report
  // (a publication snapshot always reads as published and never as behind). The preview
  // iframe reads the publication instead; these two answer different questions.
  const {
    data: itinerary,
    isError: itineraryFailed,
    isLoading: itineraryLoading,
  } = useStudioItinerary(itineraryId);
  const {
    data: collection,
    isError: collectionFailed,
    isLoading: collectionLoading,
  } = useCollection(collectionId);

  // The wizard configures the DRAFT, so the header names the draft: the same record
  // the read above already holds, so this rides its cache entry rather than a second
  // request. A collection has no measured subject line, so the header names it instead.
  //
  // The id is passed through undefined rather than coerced to "": the itinerary query
  // is disabled on `itineraryId === undefined`, so an empty string is an ENABLED query
  // for `/v1/itineraries/` with no id. That would spend a failing request per
  // collection open and, worse, leave the hook reporting its loading subject, so the
  // header would read the localized "loading" string where the collection's name
  // belongs.
  const itinerarySubject = useItinerarySubjectById(itineraryId);

  // The resolved target: whichever read answered, projected onto the one shape the body
  // needs. A collection has no publication, so it reports "published" (the state that
  // asks the stage for nothing special), computed here rather than branched on below.
  const resolved: ResolvedTarget | null = collection
    ? {
        isPrivate: collection.is_private,
        name: collection.name,
        organizationId: collection.organization_id,
        publication: "published",
      }
    : itinerary
      ? {
          isPrivate: itinerary.is_private,
          name: itinerary.name,
          organizationId: itinerary.organization_id,
          publication: publicationStateOf(itinerary),
        }
      : null;

  // The owner comes from the loaded resource, and whether an embed of it can exist is the
  // publishable-scope rule's answer: the same one the action menus read, so the menu and the
  // wizard agree, and no host seam is asked about a target that is not embeddable.
  //
  // One rule for both resources, deliberately not a branch on which one is loaded: it is a
  // property of the ORGANIZATION, not of the resource, and `collection` is undefined while its
  // read is in flight, so a branch would evaluate a collection target on the itinerary arm.
  //
  // The id is handed over as the read reports it. A PERSONAL resource belongs to no
  // organization, which the read reports as `null`, and a record still loading has none to
  // report: the rule answers false for both, and for the empty string, which names nothing.
  const publishable = usePublishableScope(resolved?.organizationId);
  // The rule answers true for a named organization alone, so the id is a non-empty string
  // wherever `publishable` holds. Read here so the branch below hands the owner half a string.
  const ownerId = publishable && resolved?.organizationId ? resolved.organizationId : null;

  const loading = itineraryLoading || collectionLoading;
  // A read that failed with no record to show. One that failed over a record it already holds
  // keeps the record, and the wizard with it.
  const loadFailed = resolved === null && (itineraryFailed || collectionFailed);

  const onClose = () => {
    void dispatch("studio.embed.close", {});
  };

  return (
    <StudioStringsScope sections={SECTIONS} strings={strings}>
      <FullscreenModal ariaLabel={words.embed.title} onClose={onClose}>
        {embeddedStudio ? (
          <EmbedWizardNotOffered />
        ) : loading ? (
          <EmbedWizardLoader />
        ) : loadFailed ? (
          <EmbedWizardLoadFailure />
        ) : !resolved || ownerId === null ? (
          <EmbedWizardRefusal target={target} />
        ) : (
          <EmbedWizardOwner
            isPrivate={resolved.isPrivate}
            itinerarySubject={itinerarySubject}
            // What the publisher sets (the configuration, the key, the collection, the framed
            // view) is one target's, under one organization's defaults and keys. Keyed on
            // both, so a wizard handed another target starts that target's from its own.
            key={`${target.kind}:${target.id}:${ownerId}`}
            name={resolved.name}
            organizationId={ownerId}
            publication={resolved.publication}
            target={target}
            useKeys={useKeys}
            useOrganization={useOrganization}
          />
        )}
      </FullscreenModal>
    </StudioStringsScope>
  );
};
