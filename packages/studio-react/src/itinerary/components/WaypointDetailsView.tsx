import { Anchor, Stack, Text, VisuallyHidden } from "@mantine/core";
import { useId } from "@mantine/hooks";
import { Fragment, type ReactNode, useCallback, useState } from "react";

import { type ItineraryWaypoint, itineraryWaypoint } from "@mountaya/elements/data";
import { DEFAULT_WAYPOINT_COLOR } from "@mountaya/elements/icons";
import { useMountayaScopedStrings } from "@mountaya/elements-react";
import { useWaypointCard } from "@mountaya/elements-react/elements";
import {
  type WaypointEditorSection,
  waypointAmenitySchema,
  waypointSectionLabel,
} from "@mountaya/studio";

import { useStudioUnits } from "../../headless/hooks/useStudioUnits.js";
import { useStudioFormatters } from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { AppModal } from "../../modals/components/AppModal.js";
import { EmptyState } from "../../primitives/components/EmptyState.js";
import { iconSizes } from "../../rules/sizing.js";
import { useWaypointCardWords } from "../hooks/useWaypointCardWords.js";
import { amenityGlyphs } from "../rules/amenityGlyphs.js";
import { WAYPOINT_FALLBACK_ICON, waypointGlyphTable } from "../rules/waypointGlyphs.js";
import {
  WaypointSectionNav,
  type WaypointSectionNavEntry,
  WaypointSectionTabs,
  waypointSectionPanelId,
  waypointSectionTabId,
} from "./WaypointSectionNav.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["actions", "waypointDetails"] as const;

/** The elements section that says what kind of point a waypoint is. */
const KIND_SECTIONS = ["waypoints"] as const;

/** The glyph beside a service's name. Small enough that a dozen of them read as one row. */
const SERVICE_GLYPH_SIZE = 14;

/** The scheme a web address is written with, which the address is shown without. */
const webScheme = /^https?:\/\//i;

/**
 * shownAddress is a web address as a reader is shown it: without its scheme and without the
 * slash that ends it, which say nothing about where the link leads. The link itself keeps the
 * address whole.
 */
const shownAddress = (address: string): string => address.replace(webScheme, "").replace(/\/$/, "");

/** FactLinkProps carry where a fact leads, whether that leaves the page, and what it shows. */
interface FactLinkProps {
  readonly children: ReactNode;
  /** True for an address that leaves the page: it opens in a new tab, and says so. */
  readonly external: boolean;
  readonly href: string;
  /** The words a reader who cannot see the mark is told after the link's own. */
  readonly newTabLabel: string;
}

/**
 * FactLink is a fact a reader can act on: a number to call, an address to write to, a page to
 * open.
 *
 * A page opens in a new tab, since a reader following one is mid-route in a map and must not
 * lose it, and the link says that it does: by the mark after it, and in words for a reader who
 * does not see the mark.
 */
const FactLink = ({ children, external, href, newTabLabel }: FactLinkProps) => (
  <Anchor
    href={href}
    inherit
    {...(external ? { rel: "noopener noreferrer", target: "_blank" } : {})}
  >
    {children}
    {external ? (
      <>
        {" "}
        <Glyph aria-hidden name="external-link" size={iconSizes.xs} />
        <VisuallyHidden> ({newTabLabel})</VisuallyHidden>
      </>
    ) : null}
  </Anchor>
);

/** One fact of a list: its name, its value, and where the value leads, if anywhere. */
interface Fact {
  readonly external?: boolean | undefined;
  readonly href?: string | undefined;
  /** What tells this fact from its siblings, where two may carry one label. */
  readonly id: string;
  readonly label: string;
  readonly value: string;
}

/** FactsProps carry the facts of one section and the words a link out is told in. */
interface FactsProps {
  readonly facts: readonly Fact[];
  readonly newTabLabel: string;
}

/**
 * Facts is a section's facts as a description list: each name beside its value, every value
 * starting on the same line down the list.
 *
 * A web address is shown without its scheme, and any other value as it is written. A value with
 * nowhere to lead is text: the facts are an author's own words, and one that is no address a
 * browser may follow is never an anchor.
 */
const Facts = ({ facts, newTabLabel }: FactsProps) => (
  <dl className="mtya-wp-facts">
    {facts.map((fact) => (
      <Fragment key={fact.id}>
        <dt>{fact.label}</dt>
        <dd>
          {fact.href === undefined ? (
            fact.value
          ) : (
            <FactLink external={fact.external === true} href={fact.href} newTabLabel={newTabLabel}>
              {fact.external === true ? shownAddress(fact.value) : fact.value}
            </FactLink>
          )}
        </dd>
      </Fragment>
    ))}
  </dl>
);

/** WaypointDetailsViewProps carry the waypoint being read and the name it resolves to. */
interface WaypointDetailsViewProps {
  /**
   * The RESOLVED display name: a nameless waypoint reads its icon's word and its occurrence
   * among its siblings, which only the mount site holds.
   */
  readonly name: string;
  readonly onClose: () => void;
  readonly waypoint: ItineraryWaypoint;
}

/**
 * WaypointDetailsView is the dialog for somebody who cannot change the waypoint: what it is, and
 * everything it records.
 *
 * A separate dialog rather than the editor with every input disabled. A greyed-out form answers
 * "what may I not do"; a reader clicking a marker is asking "what is this place", and the two
 * are not the same screen.
 *
 * **The header is the waypoint.** Its name is the dialog's title, so a reader moving by name
 * meets what they clicked. The line under it is what its author wrote about it, or the sentence
 * assembled from what it records, or failing both what kind of point it is, so the header keeps
 * its second line whatever the waypoint holds. Its glyph is the waypoint's own mark in the
 * waypoint's own colour, the picture the reader pressed on the map.
 *
 * **The body is laid out as the editor is, and as the account pages are**: the sections listed
 * down one side and the open one beside them, in the editor's order and under the editor's
 * names, so a member who edits one itinerary and reads another meets one arrangement. Only the
 * sections that hold something are listed: a reader has nothing to fill in, and a row that
 * opens on nothing is a row to regret pressing. A waypoint with one section shows it with no
 * list beside it, and one that records nothing says so.
 *
 * **In a narrow dialog the list is not drawn and every section stands under the one before**,
 * each under its heading: on a phone a fact is one scroll away, with nothing to open first.
 *
 * **Every fact is `useWaypointCard`'s**, the derivation the published `<WaypointCard>` states
 * its own by, so the order, the fallbacks, the units and the rule for which address may be
 * followed are the element's and are not decided a second time here.
 *
 * It ends on its content. It offers nothing to confirm, and the close button is its one
 * dismissal, as on every dialog with nothing to do.
 */
export const WaypointDetailsView = ({ name, onClose, waypoint }: WaypointDetailsViewProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const kinds = useMountayaScopedStrings(KIND_SECTIONS);
  const units = useStudioUnits();
  const formatters = useStudioFormatters();
  const tabsId = useId();
  // The section the reader chose, or null until they choose one.
  const [chosen, setChosen] = useState<WaypointEditorSection | null>(null);

  // A wall-clock instant needs a time zone, which an element cannot know and the studio's
  // formatting seam already answers for every other instant on screen.
  const formatInstant = useCallback(
    (instant: Date) => formatters.formatDateTime(instant),
    [formatters],
  );
  // A waypoint with nowhere to be maps to no element, and then records nothing to state.
  const place = itineraryWaypoint(waypoint);
  // Each fact is named as the editor names the field that fills it.
  const strings = useWaypointCardWords();
  const card = useWaypointCard({
    formatCutoffAt: formatInstant,
    strings,
    units,
    waypoint: place ?? { details: undefined },
  });

  const copy = words.waypointDetails;
  const newTabLabel = copy.opensInNewTab;
  const Mark = waypointGlyphTable[waypoint.icon ?? WAYPOINT_FALLBACK_ICON];

  // What each section draws, in the editor's order. A section with nothing to draw is left out
  // of the list and of the body alike.
  const sections: readonly (WaypointSectionNavEntry & { readonly body: ReactNode })[] = [
    {
      body: (
        <ul className="mtya-wp-chips">
          {card.amenities.map((service) => {
            const known = waypointAmenitySchema.safeParse(service.amenity);
            const ServiceGlyph = known.success ? amenityGlyphs[known.data] : null;

            return (
              <li className="mtya-wp-chip" key={service.amenity}>
                {ServiceGlyph === null ? null : (
                  <ServiceGlyph aria-hidden size={SERVICE_GLYPH_SIZE} />
                )}
                {service.name}
              </li>
            );
          })}
        </ul>
      ),
      count: card.amenities.length,
      id: "amenities" as const,
    },
    {
      body: (
        <Facts
          facts={card.timing.map((row) => ({ ...row, id: row.label }))}
          newTabLabel={newTabLabel}
        />
      ),
      count: card.timing.length,
      id: "timing" as const,
    },
    {
      body: (
        <Facts
          facts={card.contact.map((row) => ({ ...row, id: row.label }))}
          newTabLabel={newTabLabel}
        />
      ),
      count: card.contact.length,
      id: "contact" as const,
    },
    {
      body: (
        <Stack gap="md">
          {card.photos.length === 0 ? null : (
            <div className="mtya-wp-photos">
              {card.photos.map((photo, position) => (
                // Two photos may share an address, and each is a child of its own.
                <figure className="mtya-wp-photo" key={`${position}:${photo.url}`}>
                  {/* The photo opens whole in a new tab. The caption is what the picture is
                      called, so it names the link; a photo with none is named by its place in
                      the list. It is written under the picture for a reader who sees it, and
                      hidden there from one who has just been told it. */}
                  <a href={photo.url} rel="noopener noreferrer" target="_blank">
                    <img
                      alt={photo.caption ?? copy.photoOpen(position + 1)}
                      loading="lazy"
                      src={photo.url}
                    />
                  </a>
                  {photo.caption == null ? null : (
                    <figcaption aria-hidden>{photo.caption}</figcaption>
                  )}
                </figure>
              ))}
            </div>
          )}
          {card.links.length === 0 ? null : (
            <ul className="mtya-wp-links">
              {card.links.map((link, position) => (
                // Two links may share an address, and each is a child of its own.
                <li key={`${position}:${link.url}`}>
                  {link.href === undefined ? (
                    link.label
                  ) : (
                    <FactLink external href={link.href} newTabLabel={newTabLabel}>
                      {link.label}
                    </FactLink>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Stack>
      ),
      count: card.photos.length + card.links.length,
      id: "media" as const,
    },
    {
      body: (
        <Facts
          facts={card.properties.map((property) => ({
            external: property.href !== undefined,
            href: property.href,
            id: property.key,
            label: property.label,
            value: property.value,
          }))}
          newTabLabel={newTabLabel}
        />
      ),
      count: card.properties.length,
      id: "properties" as const,
    },
  ].filter((section) => section.count > 0);

  // The open section: the reader's choice while the waypoint still holds it, and the first one
  // otherwise, so a section a collaborator emptied does not leave the dialog on nothing.
  const open = sections.find((section) => section.id === chosen)?.id ?? sections[0]?.id;
  // Whether the sections are listed beside the open one: only where there is one to choose.
  const listed = sections.length > 1;

  const panels = sections.map((section) => (
    <section
      // A panel is its tab's where the list is drawn, and named by it. One section stands
      // alone, named by the heading it opens on.
      {...(listed
        ? { "aria-labelledby": waypointSectionTabId(tabsId, section.id), role: "tabpanel" }
        : { "aria-labelledby": `${tabsId}-heading-${section.id}` })}
      className="mtya-wp-view-panel"
      data-active={section.id === open || undefined}
      id={waypointSectionPanelId(tabsId, section.id)}
      key={section.id}
      // The open panel scrolls inside the dialog and may hold nothing to focus (a list of
      // services), so it is a stop of its own: the arrow keys then scroll it.
      {...(listed && section.id === open ? { tabIndex: 0 } : {})}
    >
      <Text id={`${tabsId}-heading-${section.id}`} variant="section-label">
        {waypointSectionLabel(words, section.id)}
      </Text>
      {section.body}
    </section>
  ));

  return (
    <AppModal
      closeLabel={words.actions.close}
      // The header keeps its second line whatever the waypoint holds: its author's sentence, the
      // one assembled from what it records, or what kind of point it is.
      description={
        card.headline ??
        (waypoint.mode === "poi" ? kinds.waypoints.modePoi : kinds.waypoints.modePoint)
      }
      icon={<Mark size={iconSizes.md} />}
      iconColor={waypoint.color ?? DEFAULT_WAYPOINT_COLOR}
      onClose={onClose}
      opened
      // Wide enough for the list and a section beside it, each at a width its lines read at.
      size="xl"
      title={name}
    >
      {open === undefined ? (
        <EmptyState
          description={copy.viewEmptyDescription}
          icon={<Glyph name="pin" size={iconSizes.lg} />}
          size="inline"
          title={copy.viewEmptyTitle}
        />
      ) : (
        <div className="mtya-wp-view">
          {listed ? (
            <WaypointSectionTabs
              className="mtya-wp-view-layout mtya-wp-view-split"
              id={tabsId}
              onChange={setChosen}
              value={open}
            >
              <div className="mtya-wp-view-nav">
                <WaypointSectionNav
                  controls={(section) => waypointSectionPanelId(tabsId, section)}
                  entries={sections}
                  id={tabsId}
                  value={open}
                />
              </div>
              {panels}
            </WaypointSectionTabs>
          ) : (
            <div className="mtya-wp-view-layout">{panels}</div>
          )}
        </div>
      )}
    </AppModal>
  );
};
