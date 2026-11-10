import { createContext, type ReactNode, use, useMemo, useSyncExternalStore } from "react";

import {
  inertStudioUrlSeam,
  type OrganizationRole,
  type StudioScopeSeam,
  type StudioWriteRefusal,
  type StudioWriteResource,
} from "@mountaya/studio";

import { useStudioUrl } from "../hooks/useStudioUrl.js";

/**
 * OrganizationScopeOption is one selectable scope in the sidenav's collections switcher: the
 * organization id the listing is read for (null for the caller's personal scope), the human
 * label the option renders, and the role the user holds there (also null for the personal
 * scope, which is nobody's organization and so has no role). Derived rather than a wire type
 * (the personal option carries a localized label rather than an organization name), so it is
 * a plain hand-written interface.
 */
export interface OrganizationScopeOption {
  /** The organization the listing is read for, or null for the personal scope. */
  id: string | null;
  /** What the option says. */
  label: string;
  /** The viewer's role in the organization, or null for the personal scope. */
  role: OrganizationRole | null;
  /**
   * Why the scope offers its folders and nothing more, in the reader's words, such as an
   * organization whose agreement does not include Map Studio. A switcher still offers the scope,
   * so a reader can look at what is kept there, and shows the reason beside it. Absent for a
   * scope that takes the studio's writes.
   */
  unavailableReason?: string | undefined;
}

/**
 * WritableOrganizationOption is one selectable organization in the OrganizationSelect: its id
 * (the wire `organization_id` a create forwards), the human label the option renders, and the
 * role the user holds there, null for the personal space, which is nobody's organization and
 * so has no role. That null is the single spelling of "this is the personal space": it drives
 * both the option's glyph and its caption. Derived rather than a wire type (the personal
 * option carries a localized label in place of the root organization's own name), so it is a
 * plain hand-written interface.
 */
export interface WritableOrganizationOption {
  /** The organization a create forwards as `organization_id`. */
  id: string;
  /** What the option says. */
  label: string;
  /** The viewer's role in the organization, or null for the personal space. */
  role: OrganizationRole | null;
}

/**
 * StudioOrganizations is the roster a studio's pickers and permission gates read.
 *
 * DATA rather than a hook, and already filtered rather than raw, for the reason
 * `PublishableKeySeam` is: which organizations a viewer may write to is the host's rule, read off
 * the role each membership `getMyOrganizations` answers carries. So the host applies the rule and
 * hands back what survives, exactly as it hands back the keys an embed may use.
 *
 * Two halves because they answer different questions. `readable` is "whose folders may I look
 * at" (the sidenav's scope switcher), and a viewer-role member belongs in it. `writable` is
 * "where may I create things", and the same member does not.
 */
export interface StudioOrganizations extends StudioScopeSeam {
  /**
   * isPersonalScope answers whether an organization id means "the viewer's own", rather than a
   * real organization.
   *
   * Restated here rather than only inherited from {@link StudioScopeSeam}: this is where the
   * roster's readers meet it, and the extends clause is what lets the SAME object satisfy the
   * handlers' scope seam so a host wires one thing and both layers ask one question.
   *
   * A PREDICATE rather than the root organization's id, because that is the only question its
   * callers ask, and because personal scope has more than one spelling. The API says `null`,
   * since a personal resource belongs to no organization; a form that has not picked one holds
   * `undefined`; and a host whose own data names a shared root organization spells it with that
   * UUID. Each is what some layer sends for the same thing, all three compile wherever one is
   * expected, and picking the wrong one produces a listing scoped to nothing rather than an
   * error. One predicate collapses them.
   *
   * A host with no notion of a shared root (every consumer's case) answers false for a real id
   * and true for an absent one, which is the reading a personal-content model already has.
   */
  isPersonalScope(organizationId: string | null | undefined): boolean;
  /**
   * writeRefusal answers why the scope `organizationId` names refuses a write of `resource`, or
   * null where it takes it: `personal` where the viewer's own space holds no such resource, and
   * `agreement` where the organization's agreement does not include what the write needs.
   *
   * Restated from {@link StudioScopeSeam} for the reason {@link isPersonalScope} is: the handlers
   * refuse the write by it, and every picker that offers a scope for a write reads it through
   * {@link useStudioWritableOrganizations}, so a reader is never offered a scope the write is
   * refused in. Left out, every scope takes every write.
   */
  writeRefusal?:
    | ((
        resource: StudioWriteResource,
        organizationId: string | null | undefined,
      ) => StudioWriteRefusal | null)
    | undefined;
  /** The scopes whose folders the viewer may look at, viewer-role memberships included. */
  readonly readable: {
    /** Whether the roster is still loading, which is not the same as holding no option. */
    readonly isPending: boolean;
    /** The scopes, as the switcher offers them. */
    readonly options: readonly OrganizationScopeOption[];
  };
  /**
   * The organizations the viewer may create in, and the write roles that decide who edits an
   * itinerary or a zone: `writableOrgIds` is the set the editor's edits and the editing verbs
   * read (`StudioScopeSeam.writable` of `@mountaya/studio`).
   */
  readonly writable: {
    /** The organization a create preselects, or null for the personal space. */
    readonly defaultOrganizationId: string | null;
    /** The organizations a create may target, as the picker offers them. */
    readonly options: readonly WritableOrganizationOption[];
    /**
     * Every organization id the viewer may write to: those in which they hold a write role (an
     * owner, an admin or a contributor). A member whose role there reads only is not offered
     * the edits of that organization's itineraries and zones.
     *
     * Never a shared root organization, where a host has one: it is shared by every user, so
     * including it would grant an edit affordance to anyone rather than to a real membership. A
     * consumer with no such organization has nothing to exclude.
     */
    readonly writableOrgIds: ReadonlySet<string>;
  };
}

/**
 * The roster a studio mounted without a host binding reads.
 *
 * Empty and settled, which is the correct defined absence: a consumer whose product has no
 * organizations at all gets a studio with no scope switcher and no organization picker, and
 * every permission gate answers by its personal arm alone: a resource owned by no organization
 * is its creator's to edit, and an organization's resource is no one's here. The itinerary's
 * edit gate is the one exception: it asks no role of a host that states no roster
 * ({@link useStudioOrganizationsStated}).
 */
const inertOrganizations: StudioOrganizations = {
  // The defined absence: with no roster and no root organization, only an ABSENT id is personal.
  // A studio mounted this way scopes every write to the organization it was handed, which is the
  // right reading for a consumer whose model has no shared root at all.
  isPersonalScope: (organizationId) => organizationId === null || organizationId === undefined,
  readable: { isPending: false, options: [] },
  writable: { defaultOrganizationId: null, options: [], writableOrgIds: new Set<string>() },
};

/**
 * The roster the host states, or null where it states none. Null and the inert roster read the
 * same to every reader but one: an itinerary's edit gate asks no role of a reader whose host
 * states no roster (see {@link useStudioOrganizationsStated}).
 */
const StudioOrganizationsContext = createContext<StudioOrganizations | null>(null);

/** The props of {@link StudioOrganizationsProvider}. */
export interface StudioOrganizationsProviderProps {
  /** The surfaces that read the roster. */
  readonly children: ReactNode;
  /** The host's roster: the organizations the viewer reads and writes. */
  readonly organizations: StudioOrganizations;
}

/** StudioOrganizationsProvider supplies the host's roster to every surface beneath it. */
export const StudioOrganizationsProvider = ({
  children,
  organizations,
}: StudioOrganizationsProviderProps) => (
  <StudioOrganizationsContext value={organizations}>{children}</StudioOrganizationsContext>
);

/** useStudioOrganizations reads the roster the host supplied, or the inert one where it states none. */
export const useStudioOrganizations = (): StudioOrganizations =>
  use(StudioOrganizationsContext) ?? inertOrganizations;

/**
 * useStudioOrganizationsStated answers whether the host states a roster at all.
 *
 * The inert roster's empty writable set says the reader holds no write role anywhere, which is
 * what the zone panel reads it as. An itinerary's edit gate reads an unstated roster as roles it
 * was not told instead, and asks none, as the handlers do with a scope that states no `writable`:
 * the API decides. A host that states its roster gets the gate.
 */
export const useStudioOrganizationsStated = (): boolean => use(StudioOrganizationsContext) !== null;

/**
 * StudioWritableOrganizations is what {@link useStudioWritableOrganizations} resolves for one
 * resource: the organizations a write of it may target, the one a form preselects, and whether
 * it has any target at all.
 */
export interface StudioWritableOrganizations {
  /**
   * Whether a write of the resource has anywhere to go: an organization to target, or the
   * viewer's own space where it takes the resource. False where every scope refuses it, which is
   * the reader's cue to say why rather than offer a form.
   */
  readonly available: boolean;
  /**
   * The organization a create preselects, or null for the viewer's own space: the scope the
   * reader is browsing where the resource can be created there, then the roster's own default
   * where it takes the resource, and otherwise the first option that does.
   */
  readonly defaultOrganizationId: string | null;
  /** The organizations a write of the resource may target, as a picker offers them. */
  readonly options: readonly WritableOrganizationOption[];
}

/**
 * useStudioWritableOrganizations resolves the writable roster for one resource: the options a
 * write of `resource` may target, each one the host's {@link StudioOrganizations.writeRefusal}
 * takes it in, and the default a form preselects among them.
 *
 * The default is the scope the reader is browsing, as the studio's URL names it
 * (`organization_id`, the personal space where it names none), wherever the picker offers it:
 * a reader who switched to an organization creates there unless they pick another, as a
 * collection created from the sidenav lands in the scope it lists. A scope the picker does not
 * offer (one the reader only reads in, or the personal space for a resource it does not keep),
 * and a studio whose host mirrors no URL, preselect the roster's own default.
 *
 * A roster whose host states no `writeRefusal` answers its writable half as it stands, and the
 * viewer's own space as a target, which is the reading for a consumer whose every scope writes.
 *
 * @param resource - The resource the write creates.
 * @returns The targets, the default and whether there is any.
 */
export const useStudioWritableOrganizations = (
  resource: StudioWriteResource,
): StudioWritableOrganizations => {
  const { isPersonalScope, writable, writeRefusal } = useStudioOrganizations();

  // The scope alone is read from the URL, so the camera mirrored beside it renders nothing here.
  // An inert seam is a host that mirrors no URL: it names no scope, which is not the reader
  // choosing the personal space.
  const url = useStudioUrl();
  const readScope = (): string | null | undefined =>
    url === inertStudioUrlSeam ? null : (url.read().organization_id ?? undefined);
  const scope = useSyncExternalStore(url.subscribe, readScope, readScope);

  return useMemo(() => {
    const takes = (organizationId: string | null): boolean =>
      (writeRefusal?.(resource, organizationId) ?? null) === null;
    const options = writable.options.filter((option) => takes(option.id));
    const stated = writable.defaultOrganizationId;
    // No option at all is the viewer's own space as the target, which a picker shows as no
    // picker: the write names no organization.
    const available = options.length > 0 || takes(null);
    // The scope browsed, as the option the picker offers for it. The personal space is offered
    // under whichever id the roster spells it with, so it is found by the roster's own rule.
    const browsed =
      scope === null
        ? undefined
        : options.find((option) =>
            isPersonalScope(scope) ? isPersonalScope(option.id) : option.id === scope,
          );
    // The roster's own default stands wherever it takes the resource, a null default (the
    // viewer's own space) included: a personal default the resource is kept in is honoured
    // rather than traded for the first organization.
    const defaultOrganizationId =
      browsed?.id ?? (takes(stated) ? stated : (options[0]?.id ?? null));

    return { available, defaultOrganizationId, options };
  }, [isPersonalScope, resource, scope, writable, writeRefusal]);
};
