import { CheckIcon, Combobox, Group, Pill, PillsInput, useCombobox } from "@mantine/core";
import { useMemo, useRef, useState } from "react";

import { useCollections } from "@mountaya/client-react";
import { useLatestRef } from "@mountaya/elements-react/headless";
import {
  type CollectionsTarget,
  canEditCollection,
  collectionCreateScope,
  DISPLAY_NAME_MAX_LENGTH,
  DISPLAY_NAME_MIN_LENGTH,
  type EntityCollection,
} from "@mountaya/studio";
import { mapToolError } from "@mountaya/studio/strings";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioNotify } from "../../headless/providers/notify.js";
import { useStudioOrganizations } from "../../headless/providers/organizations.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { useEntityCollections } from "../hooks/useEntityCollections.js";
import { useEveryPage } from "../hooks/useEveryPage.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["formError", "itineraryForm"] as const;

/**
 * CREATE_SENTINEL is the option value the "create a new collection" row submits.
 * It can never collide with a real collection id (which are UUIDs), so the submit
 * handler branches on it to dispatch the create tool rather than a membership
 * toggle.
 */
const CREATE_SENTINEL = "$create";

/**
 * MAX_DISPLAYED_PILLS caps how many selected collections render as their own pill
 * before the rest collapse into a single "+N more" pill, keeping the field at one
 * line regardless of how many collections the entity belongs to.
 */
const MAX_DISPLAYED_PILLS = 1;

// DISPLAY_NAME_MIN_LENGTH / DISPLAY_NAME_MAX_LENGTH bound a creatable collection name: they are
// the bounds of displayNameSchema, the rule collectionFormSchema holds a name to.
// The "Create" row appears only while the trimmed search sits within them, so the
// affordance never offers a name the create tool would reject.

/**
 * CollectionMultiSelectProps select the picker's data source. The default `live` mode edits a
 * CREATED entity's membership server-side: selection is the query's membership flag, a toggle
 * dispatches the add/remove pair of the `entity`'s family. The `controlled` mode drives a
 * NOT-yet-created entity: selection is the supplied value, a toggle calls onChange only and the
 * create attaches the chosen collections on save. The union keeps the two modes' required props
 * mutually exclusive: a live picker carries the entity it edits, a controlled one a value, an
 * onChange and the organization its form has chosen. Only the controlled mode takes that
 * organization: a live picker reads the scope off the entity it already edits, while a
 * not-yet-created entity has no record to read it from.
 */
export type CollectionMultiSelectProps = {
  /** Whether the picker takes no input. */
  readonly disabled?: boolean | undefined;
} & (
  | {
      /** Edits a created entity's membership as it is toggled. */
      readonly mode?: "live" | undefined;
      /** The family of the entity, which names the membership verbs a toggle dispatches. */
      readonly entity: CollectionsTarget["entity"];
      /** The id of the entity whose membership the picker edits. */
      readonly entityId: string;
    }
  | {
      /** Collects the chosen collections for an entity not created yet. */
      readonly mode: "controlled";
      /** The ids of the collections chosen. */
      readonly value: readonly string[];
      /** Reports the ids chosen once a collection is toggled, or created and chosen. */
      readonly onChange: (ids: string[]) => void;
      /** The organization the entity is to be created in, or null for the personal scope. */
      readonly organizationId: string | null;
    }
);

/**
 * CollectionOption is the picker's normalized row: a collection's id + name and
 * whether it is currently selected. Both modes project their source (the live
 * membership query, or the controlled value over the user's collections list) onto
 * this shape so the presentational combobox renders identically for either.
 */
interface CollectionOption {
  id: string;
  name: string;
  selected: boolean;
}

/** CollectionOptionListProps carry what the picker's dropdown lists. */
interface CollectionOptionListProps {
  /** Whether a name with no match may be created: the caller holds a create to run. */
  readonly creatable: boolean;
  /** Every collection the picker offers, selected or not. */
  readonly options: CollectionOption[];
  /** The text in the field, which filters the rows and names the collection to create. */
  readonly search: string;
}

/**
 * CollectionOptionList is the picker's dropdown body: the options the search matches, the
 * "Create" row while the search is a name that can be created, and the empty state.
 */
const CollectionOptionList = ({ creatable, options, search }: CollectionOptionListProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  const trimmed = search.trim();
  const lowerSearch = trimmed.toLowerCase();
  const hasExactMatch = options.some((option) => option.name.toLowerCase() === lowerSearch);

  // The create row appears only where creation is offered at all, and then only while
  // the trimmed search is itself a creatable name (within the same length bounds
  // studio.collection.create enforces) and matches no existing option, so the
  // affordance never offers a name the bus would reject (a single-character search
  // shows no dead "Create" row).
  const canCreate =
    creatable &&
    trimmed.length >= DISPLAY_NAME_MIN_LENGTH &&
    trimmed.length <= DISPLAY_NAME_MAX_LENGTH &&
    !hasExactMatch;

  const filtered = options.filter((option) => option.name.toLowerCase().includes(lowerSearch));

  // Each option mirrors the studio's Select: the collection name, the `selected`
  // state (Mantine's highlight, driven by the prop, not a hand-rolled `active`),
  // and, for a member, the check on the RIGHT (the theme's Select
  // checkIconPosition, pushed there by the outer space-between). The check renders
  // at 0.8em to match Mantine's native combobox check exactly (the same size its
  // internal CSS uses, as a prop rather than an inline style), so it reads
  // identically to the segment selector.
  // `.mtya-collection-option` carries the off-screen skipping (see styles.css). It is on the
  // option and not on the dropdown, because the whole point is that each option stays in the
  // DOM: Mantine's combobox navigates by querying option NODES, and this list is a listbox
  // whose active row is named by `aria-activedescendant`. A windowing hook would be the usual
  // answer to a long list and is the wrong one here: it removes the nodes both mechanisms
  // resolve through, so arrowing past the window would stop moving and the announced option
  // would go missing.
  const optionRows = filtered.map((option) => (
    <Combobox.Option
      className="mtya-collection-option"
      key={option.id}
      selected={option.selected}
      value={option.id}
    >
      <Group justify="space-between">
        <span>{option.name}</span>
        {option.selected ? <CheckIcon size="0.8em" /> : null}
      </Group>
    </Combobox.Option>
  ));

  return (
    <Combobox.Options>
      {optionRows}
      {canCreate ? (
        <Combobox.Option value={CREATE_SENTINEL}>
          {words.itineraryForm.collectionsSelect.create(trimmed)}
        </Combobox.Option>
      ) : null}
      {optionRows.length === 0 && trimmed.length === 0 ? (
        <Combobox.Empty>{words.itineraryForm.collectionsSelect.nothingFound}</Combobox.Empty>
      ) : null}
    </Combobox.Options>
  );
};

/**
 * CollectionCombobox is the presentational picker shared by both modes: a
 * searchable, creatable multiselect built on Combobox + PillsInput (the high-level
 * MultiSelect supports neither a creatable option nor a capped pill display).
 * Selecting an option toggles it; removing a pill deselects it; typing a name with
 * no match offers a "Create" row. At most MAX_DISPLAYED_PILLS selected collections
 * show as pills, with the rest collapsed into a "+N more" pill so the field stays
 * one line. It owns no data source: the mode wrappers compute the options and the
 * toggle/create handlers and pass them in, so the two modes share one rendering and
 * one UX.
 *
 * `onCreate` is OPTIONAL, and its absence is how a caller withholds creation: the
 * "Create" row is simply not offered. That is a handler the caller does not have
 * rather than a boolean mode the picker has to interpret, so a scope that cannot yet
 * be named (the target's organization has not resolved) never renders an affordance
 * whose dispatch would land in the wrong place.
 */
const CollectionCombobox = ({
  disabled,
  onCreate,
  onToggle,
  options,
}: {
  disabled?: boolean | undefined;
  onCreate?: ((name: string) => void) | undefined;
  onToggle: (id: string) => void;
  options: CollectionOption[];
}) => {
  const words = useStudioScopedStrings(SECTIONS);

  const combobox = useCombobox({
    onDropdownClose: () => combobox.resetSelectedOption(),
    onDropdownOpen: () => combobox.updateSelectedOptionIndex("active"),
  });

  const [search, setSearch] = useState("");

  const selected = useMemo(() => options.filter((option) => option.selected), [options]);

  const onOptionSubmit = (value: string) => {
    if (value === CREATE_SENTINEL) {
      onCreate?.(search.trim());
      setSearch("");
      combobox.closeDropdown();

      return;
    }

    onToggle(value);
  };

  // The first MAX_DISPLAYED_PILLS selected collections render as pills, removable
  // only while editable; any beyond that collapse into one "+N more" pill so the
  // field stays one line. A read-only picker keeps the pills as plain labels (no
  // remove affordance) so a viewer sees the membership but cannot change it.
  const visiblePills = selected.slice(0, MAX_DISPLAYED_PILLS).map((option) =>
    disabled ? (
      <Pill key={option.id}>{option.name}</Pill>
    ) : (
      <Pill key={option.id} onRemove={() => onToggle(option.id)} withRemoveButton>
        {option.name}
      </Pill>
    ),
  );
  const overflowCount = selected.length - MAX_DISPLAYED_PILLS;

  return (
    // size="xs" threads the compact tier to the dropdown options too: the dropdown
    // portals out of the studio form's compact theme provider, so without an
    // explicit size its options render at the default `sm` while the field reads
    // `xs`. With it the option font, padding, and hover/selected highlight match a
    // classic xs Select exactly.
    <Combobox onOptionSubmit={onOptionSubmit} size="xs" store={combobox}>
      <Combobox.DropdownTarget>
        <PillsInput
          disabled={disabled}
          label={words.itineraryForm.collectionsSelect.label}
          onClick={() => {
            if (!disabled) {
              combobox.openDropdown();
            }
          }}
          size="xs"
        >
          <Pill.Group>
            {visiblePills}
            {overflowCount > 0 ? (
              <Pill>{words.itineraryForm.collectionsSelect.more(overflowCount)}</Pill>
            ) : null}

            <Combobox.EventsTarget>
              <PillsInput.Field
                disabled={disabled}
                onBlur={() => combobox.closeDropdown()}
                onChange={(event) => {
                  combobox.updateSelectedOptionIndex();
                  setSearch(event.currentTarget.value);
                }}
                onFocus={() => combobox.openDropdown()}
                placeholder={words.itineraryForm.collectionsSelect.placeholder}
                value={search}
              />
            </Combobox.EventsTarget>
          </Pill.Group>
        </PillsInput>
      </Combobox.DropdownTarget>

      <Combobox.Dropdown>
        <CollectionOptionList
          creatable={onCreate !== undefined}
          options={options}
          search={search}
        />
      </Combobox.Dropdown>
    </Combobox>
  );
};

/**
 * LiveCollectionMultiSelect edits a CREATED entity's collection membership: the
 * options are the collections the user can write to (with a membership flag), and
 * selection is server-driven: a collection is selected when its membership flag
 * says it contains the entity, refreshed through the tools' cache invalidation
 * rather than tracked locally. Selecting an unselected option adds the entity to
 * that collection; selecting a selected one (or removing its pill) removes it. The
 * toggle dispatches the family's add/remove pair, keyed by the `entity`; a Create
 * row creates a private collection IN THE ENTITY'S OWN ORGANIZATION and drops the
 * entity into it, atomically through the create tool's itineraryId path for an
 * itinerary, or a create then addZone chain for a zone (the create tool's atomic add
 * is itinerary-only). The scope is what makes either add legal: a collection only
 * ever holds resources from its own organization, so the Create row is withheld
 * entirely until that scope has resolved. The field is likewise disabled while the
 * listing is loading or failed, so "no collections yet" is never how a missing answer
 * reads. Every mutation flows through the bus (the one mutation surface the agent
 * shares), and every one of them is awaited and its result read.
 */
const LiveCollectionMultiSelect = ({
  disabled,
  entity,
  entityId,
}: {
  disabled?: boolean | undefined;
  entity: CollectionsTarget["entity"];
  entityId: string;
}) => {
  const notify = useStudioNotify();
  const { dispatch } = useStudioDispatch();

  // mapToolError names its own namespace on every lookup, so this only has to be a
  // bound `copy`: the studio namespace is the one this surface already reads.
  const words = useStudioScopedStrings(SECTIONS);

  const { data, isError, isPending, organizationId } = useEntityCollections({ entity, entityId });
  const { isPersonalScope } = useStudioOrganizations();

  // A membership listing that is still loading, or that failed, must not render as "no
  // collections" with a Create row: the two are indistinguishable to the user, and the
  // second invites them to create a duplicate of a collection that exists but could not
  // be fetched. Disabled until the answer is known, the same guard the controlled
  // sibling applies to its own listing.
  const listingUnavailable = isPending || isError;

  // Only collections the user may add to or remove from are options: a read-only
  // collection's membership cannot change, so it never appears.
  const editable = useMemo<EntityCollection[]>(
    () => (data ?? []).filter((collection) => canEditCollection(collection.role)),
    [data],
  );

  const options = useMemo<CollectionOption[]>(
    () =>
      editable.map((collection) => ({
        id: collection.id,
        name: collection.name,
        selected: collection.has,
      })),
    [editable],
  );

  // The collections with a membership write out. Selection is the membership query's flag,
  // which moves only once the cache reads it again, so a second press before then would send
  // the same add (or remove) again and report its refusal over a write that landed.
  const writing = useRef(new Set<string>());

  const onToggle = async (id: string) => {
    const collection = editable.find((entry) => entry.id === id);
    if (!collection || writing.current.has(id)) {
      return;
    }

    // Branch the tool by entity family: a zone toggles studio.collection.addZone /
    // removeZone, an itinerary the addItinerary / removeItinerary pair. Both take
    // the same { collectionId, <entity>Id } shape, keyed by the entity's id.
    //
    // The dispatch is AWAITED and its result read, exactly as the create below is.
    // Selection here is server-driven (the pill and the check come from the membership flag),
    // so a refusal reverts them on the next refetch and the user sees the box bounce back with
    // nothing said. A 403, a conflict and a limit of the agreement all look identical in that
    // silence, so each one gets its sentence.
    writing.current.add(id);
    try {
      const result =
        entity === "zone"
          ? await dispatch(
              collection.has ? "studio.collection.removeZone" : "studio.collection.addZone",
              { collectionId: id, zoneId: entityId },
            )
          : await dispatch(
              collection.has
                ? "studio.collection.removeItinerary"
                : "studio.collection.addItinerary",
              { collectionId: id, itineraryId: entityId },
            );

      if (!result.ok) {
        notify.error(mapToolError(result, { copy: words.formError, resource: "collection" }));
      }
    } finally {
      writing.current.delete(id);
    }
  };

  const onCreate = async (name: string, scopeId: string | null) => {
    // An itinerary creates + adds atomically (the create tool's itineraryId path);
    // a zone creates the bare collection (no itineraryId) and is added in the
    // follow-up dispatch, mirroring the manage modal's create form. Both file the
    // new collection in the entity's own organization so the add is never a
    // cross-organization one.
    //
    // Every dispatch here is AWAITED and its result read. This surface has no inline
    // alert slot (it is a combobox row, not a form), so a refusal (a duplicate name,
    // a lost write role) surfaces as a notification. Firing and forgetting would leave the
    // typed name sitting in the field looking accepted while nothing has been created.
    //
    // The personal scope has one spelling on a create, the absent key, whichever way the
    // record names it: `null`, or an id the host reads as the reader's own scope.
    const result = await dispatch("studio.collection.create", {
      description: "",
      isPrivate: true,
      itineraryId: entity === "itinerary" ? entityId : undefined,
      name,
      organizationId: collectionCreateScope(scopeId, isPersonalScope),
    });

    if (!result.ok) {
      notify.error(mapToolError(result, { copy: words.formError, resource: "collection" }));

      return;
    }

    if (entity !== "zone") {
      return;
    }

    // The zone's add is a second call against a collection that now exists, so a
    // failure here is not "the create failed": it leaves a real, empty collection
    // the zone is not in. Say so rather than reporting success.
    //
    // An answer naming no collection is that same outcome reached another way: the
    // collection exists, the zone is not in it, and no id is left to retry the add
    // with, so it lands on the same notification. The id is the typed answer's own
    // member, read with no parsing reader.
    const { collectionId } = result.data;
    if (collectionId === "") {
      notify.error(words.itineraryForm.collectionsSelect.createIncomplete);

      return;
    }

    const added = await dispatch("studio.collection.addZone", {
      collectionId,
      zoneId: entityId,
    });

    if (!added.ok) {
      notify.error(mapToolError(added, { copy: words.formError, resource: "collection" }));
    }
  };

  return (
    <CollectionCombobox
      disabled={disabled || listingUnavailable}
      // Creation is withheld until the target's OWN organization has resolved. It is
      // read off the entity's record, which lands after the membership listing, and
      // dispatching with it still absent omits the field: the API then falls back
      // to the caller's auth organization (the personal scope for a viewer signed in as
      // themselves), so an organization-owned entity silently gets a personal collection it can
      // never be added to. The manage-collections dialog gates its own Create on exactly
      // this. A personal entity's record has resolved and names no organization (`null`),
      // so its Create is offered.
      onCreate={
        organizationId === undefined ? undefined : (name) => void onCreate(name, organizationId)
      }
      onToggle={(id) => void onToggle(id)}
      options={options}
    />
  );
};

/**
 * ControlledCollectionMultiSelect drives a NOT-yet-created entity's collection
 * choices: the options are the collections of the organization the form has chosen
 * (the entity is about to be created there, and a collection only ever holds
 * resources from its own organization, so any other organization's collections would be
 * choices the create could not honour), filtered to the editable roles (the same
 * canEditCollection filter the live mode applies to its membership rows). Selection
 * is the supplied `value`, and toggling calls `onChange` only, with no membership
 * dispatch, because the entity does not exist yet, so the create flow attaches the
 * chosen collections on save. A Create row creates a private collection in that same
 * organization and WITHOUT an entity id, then appends the new id to the value (the
 * create tool returns the new id in its data) so it shows immediately selected, and
 * the entity create attaches it like the rest. Every collection creation flows
 * through the bus, the one mutation surface the agent shares.
 */
const ControlledCollectionMultiSelect = ({
  disabled,
  onChange,
  organizationId,
  value,
}: {
  disabled?: boolean | undefined;
  onChange: (ids: string[]) => void;
  organizationId: string | null;
  value: readonly string[];
}) => {
  const notify = useStudioNotify();
  const { dispatch } = useStudioDispatch();
  // mapToolError names its own namespace on every lookup, so this only has to be a
  // bound `copy`.
  const words = useStudioScopedStrings(SECTIONS);

  // A real organization names itself to the listing; the personal scope names none, and the
  // listing is then the credential's own. Every page is read, since a picker offers every
  // collection the reader may file into.
  const { isPersonalScope } = useStudioOrganizations();
  const organizationScoped = !isPersonalScope(organizationId);

  const activeQuery = useCollections(
    organizationScoped && organizationId !== null ? { organization_id: organizationId } : undefined,
  );
  useEveryPage(activeQuery);
  const data = activeQuery.data;

  // A listing that is still loading, or that failed, must not render as "no
  // collections" with a Create row: the two are indistinguishable to the user, and
  // the second invites them to create a duplicate of a collection that exists but
  // could not be fetched. The combobox is disabled until the answer is known.
  const listingUnavailable = activeQuery.isPending || activeQuery.isError;

  // Only collections the user may write to are options (the same role filter the
  // live mode applies), so the picker never offers a read-only collection the
  // create-flow attach could not write the entity into.
  const editable = useMemo(
    () => (data ?? []).filter((collection) => canEditCollection(collection.role)),
    [data],
  );

  const selectedIds = useMemo(() => new Set(value), [value]);
  // The value as it stands when a create lands, which a tick made while it was out has moved.
  const valueRef = useLatestRef(value);

  const options = useMemo<CollectionOption[]>(
    () =>
      editable.map((collection) => ({
        id: collection.id,
        name: collection.name,
        selected: selectedIds.has(collection.id),
      })),
    [editable, selectedIds],
  );

  const onToggle = (id: string) => {
    // No membership dispatch: the entity does not exist yet. Flip the id in the
    // controlled value and let the create flow attach the chosen collections.
    onChange(selectedIds.has(id) ? value.filter((entry) => entry !== id) : [...value, id]);
  };

  const onCreate = async (name: string) => {
    // Create the collection WITHOUT an entity id (there is none yet) but IN the
    // organization the form has chosen, then append its returned id to the value so
    // it shows selected immediately; the entity create attaches it on save with the
    // rest, into the organization it is itself created in.
    //
    // The personal scope has one spelling on a create, the absent key, as the manage dialog
    // and the live picker spell it: the listing above reads the same predicate.
    const result = await dispatch("studio.collection.create", {
      description: "",
      isPrivate: true,
      name,
      organizationId: collectionCreateScope(organizationId, isPersonalScope),
    });

    if (!result.ok) {
      notify.error(mapToolError(result, { copy: words.formError, resource: "collection" }));

      return;
    }

    // The id is the typed answer's own member. An answer naming no collection selects none.
    // It joins the value as it stands now, so a collection ticked while the create was out
    // stays ticked.
    const { collectionId } = result.data;
    if (collectionId !== "") {
      onChange([...valueRef.current, collectionId]);
    }
  };

  return (
    <CollectionCombobox
      disabled={disabled || listingUnavailable}
      onCreate={(name) => void onCreate(name)}
      onToggle={onToggle}
      options={options}
    />
  );
};

/**
 * CollectionMultiSelect is the in-form collection picker shared across the
 * itinerary and zone families and across the created (live) and not-yet-created
 * (controlled) cases. Live mode edits a real entity's membership server-side
 * through the family's add/remove tools; controlled mode collects the chosen
 * collection ids for an entity the create flow has not persisted yet and forwards
 * them through onChange, with the create attaching them on save. Both list and
 * create in ONE organization (the live mode reads it off the entity, the controlled
 * mode takes it from the form), because a collection only ever holds resources from
 * its own organization. The UX (search, creatable row, capped pills, right-aligned
 * check) is identical for both: only the data source and the toggle semantics
 * differ. Every mutation flows through the bus, the one mutation surface the agent
 * shares.
 *
 * @example
 * ```tsx
 * declare const itineraryId: string;
 * declare const chosen: readonly string[];
 * declare const choose: (ids: string[]) => void;
 *
 * // The membership of an itinerary that exists, edited as it is toggled.
 * const live = <CollectionMultiSelect entity="itinerary" entityId={itineraryId} />;
 *
 * // The collections an itinerary not created yet is to be filed in.
 * const controlled = (
 *   <CollectionMultiSelect
 *     mode="controlled"
 *     onChange={choose}
 *     organizationId={null}
 *     value={chosen}
 *   />
 * );
 * ```
 */
export const CollectionMultiSelect = (props: CollectionMultiSelectProps) => {
  if (props.mode === "controlled") {
    return (
      <ControlledCollectionMultiSelect
        disabled={props.disabled}
        onChange={props.onChange}
        organizationId={props.organizationId}
        value={props.value}
      />
    );
  }

  return (
    <LiveCollectionMultiSelect
      disabled={props.disabled}
      entity={props.entity}
      entityId={props.entityId}
    />
  );
};
