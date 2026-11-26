import {
  Alert,
  Box,
  Button,
  Center,
  CopyButton,
  Group,
  Loader,
  Tabs,
  Text,
  Tooltip,
} from "@mantine/core";
import { useId } from "@mantine/hooks";
import { type ReactNode, useCallback, useMemo, useState } from "react";

import { useCollection } from "@mountaya/client-react";
import type { UiGlyph } from "@mountaya/elements/icons";
import {
  clampConfigToFieldDependencies,
  clampConfigToSafetyRules,
  defaultEmbedTableOptions,
  type EmbedConfig,
  type EmbedElement,
  type EmbedElementSection,
  type EmbedSafetyRules,
  type EmbedTableOptions,
  embedElementSections,
  embedSectionChanges,
  embedTableChanges,
  isEmbedTableElement,
  isLoopbackDomain,
  type PublishableKeySeam,
  resolveOrgEmbedDefaults,
  type ShareLinkTarget,
  type StoredEmbedDefaults,
} from "@mountaya/studio";
import { type PublicationState, publicationStateOf } from "@mountaya/studio/strings";

import { FullscreenHeader } from "../../fullscreen/components/FullscreenHeader.js";
import { FullscreenModal } from "../../fullscreen/components/FullscreenModal.js";
import { WizardLayout } from "../../fullscreen/components/WizardLayout.js";
import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import {
  type ScopedStudioStrings,
  StudioStringsScope,
  useStudioScopedStrings,
} from "../../headless/providers/studioStrings.js";
import { useEmbeddedStudio } from "../../host/hooks/useEmbeddedStudio.js";
import { Glyph } from "../../internal/components/Glyph.js";
import {
  type ItinerarySubject,
  useItinerarySubjectById,
} from "../../itinerary/hooks/useItinerarySubject.js";
import { useStudioItinerary } from "../../itinerary/hooks/useStudioItinerary.js";
import { DialogSubject } from "../../primitives/components/DialogSubject.js";
import { usePublishableScope } from "../../publication/hooks/usePublishableScope.js";
import { iconSizes } from "../../rules/sizing.js";
import { SectionNav, type SectionNavEntry } from "../../sections/components/SectionTabs.js";
import { useEmbedCode } from "../hooks/useEmbedCode.js";
import { useEmbedCollectionItineraries } from "../hooks/useEmbedCollectionItineraries.js";
import { useEmbedLayerOptions } from "../hooks/useEmbedLayerOptions.js";
import { useEmbedPreviewCamera } from "../hooks/useEmbedPreviewCamera.js";
import { type DefaultView, emptyDefaultView } from "./DefaultViewControl.js";
import { EmbedCodeSection } from "./EmbedCodeSection.js";
import { EmbedColumnsSection } from "./EmbedColumnsSection.js";
import { EmbedConfigForm, EmbedDefaultViewSection } from "./EmbedConfigForm.js";
import { EmbedElementSwitcher } from "./EmbedElementSwitcher.js";
import type { EmbedConfigPatch } from "./EmbedFieldControl.js";
import { EmbedGeneralSection } from "./EmbedGeneralSection.js";
import { EmbedStage } from "./EmbedStage.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["actions", "controls", "embed", "preferences", "privacy", "publish"] as const;

/** An override of the words {@link EmbedWizard} says. */
export type EmbedWizardStrings = ScopedStudioStrings<(typeof SECTIONS)[number]>;

/**
 * sectionGlyphs pairs each section of the wizard with its glyph ROLE, so the rows of its list
 * read with the icon-beside-name rhythm of a settings rail. Hoisted as a module constant since
 * the mapping never changes.
 */
const sectionGlyphs: Record<EmbedElementSection, UiGlyph> = {
  appearance: "appearance",
  code: "action-copy",
  columns: "menu",
  controls: "controls",
  defaultView: "default-view",
  general: "info",
  layers: "layers",
  profile: "profile",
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
   * publication is what the preview can honestly show: the stage swaps the preview for
   * the unpublished panel when nothing is live, and states above the preview when the
   * editor has moved past the publication it renders.
   */
  publication: PublicationState;
  requireSessionToken: boolean;
  safetyRules: EmbedSafetyRules | undefined;
  target: ShareLinkTarget;
}

/**
 * EmbedWizardBody is the wizard's interactive surface once the data has loaded.
 *
 * **It is laid out as the account and organization pages are** (`WizardLayout`). The rail
 * opens on the ELEMENT being embedded, the hosted map or one of the itinerary's tables, on a
 * line that leads to the others, and lists the sections that element is configured in under it.
 * The open section stands beside the rail. The stage shows the element live, as a visitor meets
 * it. The footer holds the wizard's one outcome, the code, beside what stands between the
 * reader and it.
 *
 * **An element shows only what it supports.** The hosted map is configured by the embed's own
 * parameters: its default view, appearance, controls, profile panel and layers. A table is a
 * component a developer renders, so it has columns, and of the appearance only a language and
 * distance units. What is common to both is held once, so French chosen for the map is French
 * for the tables.
 *
 * **The last section is the code**, read as the steps a developer follows: the key, the
 * packages where the element is a component, the snippet, and the sites allowed to show it. It
 * is a page of its own, at a page's width, so the stage is not drawn beside it.
 *
 * It owns the single local EmbedConfig (the config form is local state, not a mutation: only
 * the visibility flip and the modal close go through the bus), the tables' options, the
 * selected key, and the captured default view. The body mounts only once the organization has
 * resolved (the wizard gates on it), so the config seeds directly from the organization's own
 * defaults; a later background refetch never clobbers an in-progress edit. The live preview
 * always renders (a member sees any itinerary they own); only the copyable code is gated, while
 * no key is selected, since code is served to an anonymous visitor through a publishable key.
 *
 * The preview shows the PUBLISHED itinerary, so the publication state drives two more
 * branches: nothing published yet swaps the stage for the unpublished panel and withholds the
 * code (there would be nothing to show and no usable snippet), and a draft ahead of the
 * publication raises the publication notice above the preview, so the gap between the editor
 * and the preview is stated rather than mistaken for a bug.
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
  // The wizard's one MUTATING affordance, the visibility flip, is itinerary-only, and so is the
  // choice of a collection to frame the map's itinerary in. A COLLECTION target already IS the
  // scope, and offers the itinerary a table lists in their place.
  const itineraryId = target.kind === "itinerary" ? target.id : undefined;
  const words = useStudioScopedStrings(SECTIONS);
  const { dispatch } = useStudioDispatch();
  const sectionsId = useId();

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
  // What the publisher set for the tables. Held for both at once, beside the configuration the
  // tables share with the map, so each element is found as it was left.
  const [tables, setTables] = useState<EmbedTableOptions>(defaultEmbedTableOptions);
  // The element the wizard is open on, and the section the reader chose of it. A section the
  // open element does not hold falls back to the element's first, so a switch of element never
  // lands on nothing.
  const [element, setElement] = useState<EmbedElement>("map");
  const [chosenSection, setChosenSection] = useState<EmbedElementSection | null>(null);
  const [chosenKey, setChosenKey] = useState<string | null>(null);
  // The collection the publisher scoped the embed to (null = standalone itinerary). It
  // rides the snippet as collection_id, which frames the embed on this itinerary inside
  // its collection rather than showing the route alone.
  const [collectionId, setCollectionId] = useState<string | null>(null);
  // The itinerary of the target collection a table lists, as the publisher chose it. Null
  // until they choose, which reads as the collection's first.
  const [chosenItineraryId, setChosenItineraryId] = useState<string | null>(null);
  // The per-embed default camera the publisher captured from the preview (all-null =
  // no default, so the embed opens at the plain fit-to-route). It rides the snippet and
  // the preview as the `#view` hash: a presentation choice held here rather than a
  // config mutation.
  const [defaultView, setDefaultView] = useState<DefaultView>(emptyDefaultView);

  // The key the code carries: the one the publisher chose while the host still offers it, and
  // the first one offered otherwise. Derived rather than seeded, so a publisher with a key
  // reads the code at once, whichever section the wizard is open on, and a key revoked under an
  // open wizard is not what the code goes on carrying.
  const publishableKey =
    keys.keys.find((key) => key.key === chosenKey)?.key ?? keys.keys[0]?.key ?? null;

  // The seam to the preview iframe's live camera: registerPreviewWindow is handed to
  // the stage (it assigns the iframe's contentWindow), and requestCamera drives the
  // "Set current view as default" round-trip over postMessage. The wizard owns it so
  // the capture button (in the open section) and the iframe (in the stage) share one transport.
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

  // A table lists ONE itinerary. Over an itinerary target it is that itinerary. Over a
  // collection it is the one the publisher chose of the collection's own, and the first of them
  // until they choose: the listing is asked only for a collection, and holds every itinerary
  // filed in it, drafts included, since the reader's session reads it.
  const collection = useEmbedCollectionItineraries(
    itineraryId === undefined ? target.id : undefined,
  );
  const tableItineraryId =
    itineraryId ??
    (
      collection.itineraries.find((itinerary) => itinerary.id === chosenItineraryId) ??
      collection.itineraries[0]
    )?.id ??
    null;

  const table = isEmbedTableElement(element);

  // Where the publication of the table's itinerary stands. Over an itinerary target it is the
  // target's own. Over a collection it is read off the chosen itinerary's DRAFT, the only record
  // that says the editor has moved past what is live, and asked only while a table is shown.
  const chosenDraft = useStudioItinerary(
    itineraryId === undefined && table ? (tableItineraryId ?? undefined) : undefined,
  );
  // While the collection's listing is on its way there is no telling which itinerary a table
  // lists: that is a wait, and never the empty collection it would otherwise read as.
  const listingPending = itineraryId === undefined && table && collection.pending;
  const tablePublication: PublicationState =
    itineraryId !== undefined
      ? publication
      : listingPending
        ? "loading"
        : tableItineraryId === null
          ? "published"
          : publicationStateOf(chosenDraft.data, chosenDraft.isError);

  // The general section holds an itinerary's visibility, and the itinerary of a collection a
  // table lists. The hosted map of a whole collection has neither, and is shown no such section.
  const sections = useMemo(
    () => embedElementSections(element, itineraryId !== undefined || table),
    [element, itineraryId, table],
  );
  const section =
    sections.find((candidate) => candidate === chosenSection) ?? sections[0] ?? "code";

  const code = useEmbedCode({
    collectionId: target.kind === "collection" ? target.id : collectionId,
    config,
    defaultView,
    defaults: clampedDefaults,
    element,
    itineraryId: itineraryId ?? null,
    name,
    publishableKey,
    requireSessionToken,
    tableItineraryId,
    tables,
  });

  // Nothing published means nothing to show and nothing worth copying, whichever element reads
  // the itinerary: the code is withheld with the preview.
  const unpublished = (table ? tablePublication : publication) === "unpublished";
  const copyable = unpublished ? null : code;

  // The organization's allowed domains, where the host says anything about them. A hosted embed
  // is framed by a listed site alone, and the API accepts the publishable key a table calls it
  // with from a listed site alone, so a list that names none stops every element from working
  // on the publisher's sites, and so does a list of local addresses alone (isLoopbackDomain),
  // which works on the developer's machine and on no live site. The wizard says so beside the
  // code and on the section's row, in the element's own words.
  const domains = safetyRules?.domains;
  const localOnly =
    domains !== undefined &&
    domains.length > 0 &&
    domains.every((entry) => isLoopbackDomain(entry));
  const noSite = domains !== undefined && (domains.length === 0 || localOnly);
  const noSiteWords = localOnly
    ? table
      ? {
          status: words.embed.status.tableNoLiveSite,
          title: words.embed.domains.tableLocalOnly.title,
        }
      : { status: words.embed.status.noLiveSite, title: words.embed.domains.embedLocalOnly.title }
    : table
      ? { status: words.embed.status.tableNoSite, title: words.embed.domains.tableNone.title }
      : { status: words.embed.status.noSite, title: words.embed.domains.embedNone.title };

  // What stands between the reader and the code, or what the code is: one line, beside the one
  // action. The reason the code is withheld comes first, then what would stop it from showing.
  const withheld = unpublished
    ? words.embed.status.unpublished
    : publishableKey === null
      ? words.embed.gated.noKey.description
      : copyable === null
        ? listingPending
          ? words.publish.loading
          : words.embed.itinerary.pickerEmpty
        : null;
  const standing =
    withheld ??
    (noSite ? noSiteWords.status : table ? words.embed.status.table : words.embed.status.map);

  // What each row of the list ends on. A configuration section counts the fields that stand
  // apart from the organization's defaults, the default view its captured camera and the
  // columns what the table states of its own, so a reader sees where the snippet says
  // something. The code wears a warning while it is withheld, described by the sentence the
  // footer says, or while no site may load the element, described by the warning the section
  // itself raises.
  const changesIn = (id: EmbedElementSection): number => {
    switch (id) {
      case "appearance":
      case "controls":
      case "layers":
      case "profile":
        return embedSectionChanges(element, id, config, clampedDefaults);
      case "columns":
        return table ? embedTableChanges(element, tables) : 0;
      case "defaultView":
        return defaultView.center === null && defaultView.zoom === null ? 0 : 1;
      default:
        return 0;
    }
  };

  const entries = sections.map((id): SectionNavEntry<EmbedElementSection> => {
    const changes = changesIn(id);
    // A wait is nothing to attend to: the row wears no warning while the listing is on its way.
    const attention =
      id === "code" && !listingPending ? (withheld ?? (noSite ? noSiteWords.title : null)) : null;

    return {
      glyph: sectionGlyphs[id],
      id,
      label: words.embed.sections[id],
      status:
        attention !== null
          ? { description: attention, kind: "attention" }
          : changes > 0
            ? { count: changes, description: words.embed.sectionChanges(changes), kind: "count" }
            : undefined,
    };
  });

  // The open section's body. Only the open one is mounted, so a section costs nothing until a
  // reader opens it.
  const panelOf = (id: EmbedElementSection): ReactNode => {
    switch (id) {
      case "general":
        return (
          <EmbedGeneralSection
            collectionId={collectionId}
            element={element}
            isPrivate={isPrivate}
            itineraries={collection.itineraries}
            itinerariesPending={collection.pending}
            itineraryId={itineraryId}
            onCollectionIdChange={setCollectionId}
            onTableItineraryIdChange={setChosenItineraryId}
            organizationId={organizationId}
            tableItineraryId={tableItineraryId}
          />
        );
      case "defaultView":
        return (
          <EmbedDefaultViewSection
            defaultView={defaultView}
            onCaptureCamera={captureDefaultView}
            onDefaultViewReset={() => setDefaultView(emptyDefaultView)}
          />
        );
      case "columns":
        return table ? (
          <EmbedColumnsSection element={element} onChange={setTables} options={tables} />
        ) : null;
      case "code":
        return (
          <EmbedCodeSection
            code={copyable}
            domains={domains}
            element={element}
            keys={keys}
            onPublishableKeyChange={setChosenKey}
            publishableKey={publishableKey}
            requireSessionToken={requireSessionToken}
            withheld={withheld}
          />
        );
      default:
        return (
          <EmbedConfigForm
            config={config}
            defaults={clampedDefaults}
            element={element}
            layerOptions={layerOptions}
            onPatch={patchConfig}
            safetyRules={safetyRules}
            section={id}
          />
        );
    }
  };

  return (
    <WizardLayout
      footer={
        // The bar every full-screen surface of the studio ends on (the shell's own divider and
        // a primary), holding the wizard's one outcome. What withholds it is said beside the
        // button as well as on it: the sentence stands in the bar, where a reader on a touch
        // screen meets it, and the tooltip repeats it under a pointer, pointed UP because the
        // bar sits at the bottom edge of the studio the dialog fills. The span shim is there
        // because a disabled Button dispatches no pointer events to its Tooltip parent.
        <Box className="mtya-fullscreen-footer" px="md" py="sm">
          <Group gap="sm" justify="space-between" wrap="nowrap">
            <Group flex={1} gap="xs" miw={0} wrap="nowrap">
              {withheld === null && noSite ? (
                <Box c="orange" className="mtya-embed-status-mark">
                  <Glyph name="warning" size={iconSizes.sm} />
                </Box>
              ) : null}
              {/* It stands for as long as the bar does: a live region is announced when its
                  content changes, and the line changes as the code comes within reach. */}
              <Text aria-live="polite" c="dimmed" flex={1} lineClamp={3} miw={0} size="xs">
                {standing}
              </Text>
            </Group>

            {copyable === null ? (
              <Tooltip label={withheld} position="top" withinPortal>
                <span>
                  <Button disabled leftSection={<Glyph name="action-copy" size={iconSizes.sm} />}>
                    {words.embed.code.copy}
                  </Button>
                </span>
              </Tooltip>
            ) : (
              <CopyButton value={copyable.code}>
                {({ copied, copy }) => (
                  <Button
                    color={copied ? "teal" : undefined}
                    leftSection={
                      copied ? (
                        <Glyph name="check" size={iconSizes.sm} />
                      ) : (
                        <Glyph name="action-copy" size={iconSizes.sm} />
                      )
                    }
                    onClick={copy}
                  >
                    {copied ? words.embed.code.copied : words.embed.code.copy}
                  </Button>
                )}
              </CopyButton>
            )}
          </Group>
        </Box>
      }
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
      id={sectionsId}
      onChange={setChosenSection}
      panel={sections.map((id) => (
        <Tabs.Panel key={id} value={id}>
          {panelOf(id)}
        </Tabs.Panel>
      ))}
      rail={
        <>
          <EmbedElementSwitcher onChange={setElement} value={element} />
          <SectionNav
            ariaLabel={words.embed.sectionsLabel}
            entries={entries}
            id={sectionsId}
            value={section}
          />
        </>
      }
      sectionLayout={section === "code" ? "page" : "split"}
      sections={sections}
      stageAriaLabel={words.embed.stageLabel}
      value={section}
    >
      <EmbedStage
        collectionId={target.kind === "collection" ? target.id : collectionId}
        config={config}
        defaults={clampedDefaults}
        defaultView={defaultView}
        dirty={publication === "dirty"}
        element={element}
        itineraryId={itineraryId ?? null}
        name={name}
        onPreviewWindow={previewCamera.registerPreviewWindow}
        organizationId={organizationId}
        publishableKey={publishableKey}
        tableItineraryId={tableItineraryId}
        tablePublication={tablePublication}
        tables={tables}
        unpublished={publication === "unpublished"}
      />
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
