import type { StudioStrings } from "./en.js";

/**
 * DraftEditorFlow names which flow's draft a draft surface edits: `import` or
 * `suggest`. It is the ONE axis the two flows differ on: it selects the per-flow
 * tool names the name/organization/privacy/collections fields and the commit
 * button dispatch through, while every read goes through the neutral active-draft
 * session selector. So a draft form renders identically for both flows and only
 * the dispatch targets differ.
 */
export type DraftEditorFlow = "import" | "suggest";

/**
 * DraftEditorToolNames is the per-flow bundle of mutation tool names a draft
 * surface dispatches: the name/organization/privacy/collections setters that
 * write the draft session's commit-time fields, and the commit verb that persists
 * the draft. It also carries the studio-namespace i18n key for the commit button's
 * label so the per-flow copy stays centralized here rather than branching at the
 * footer. Resolved from the flow once during render so a draft surface never
 * branches on the flow past that one resolution. The values are tool-NAME string
 * literals (and one i18n key) only, with no import of a tool contract, so this
 * module stays a leaf the bus boundary still validates each name against when a
 * field dispatches it.
 */
export interface DraftEditorToolNames {
  /**
   * setActivity re-scopes the draft's routing profile. Only the import flow's
   * chooser is live in staging (it re-previews from the retained source), but both
   * namespaces carry the verb, so the bundle names it for either.
   */
  setActivity: "studio.itinerary.import.setActivity" | "studio.itinerary.suggest.setActivity";
  commit: "studio.itinerary.import.confirm" | "studio.itinerary.suggest.commit";
  /**
   * commitLabel names the Create button's wording on the copy bundle's itinerary
   * form group: `createDraft` for the import flow and `createFromSuggestion` for the
   * suggest flow, a key each, so a host words the two apart. A property name rather than
   * a sentence, so the two flows stay one line apart here and the wording stays where
   * every other word lives.
   */
  commitLabel: Extract<
    keyof StudioStrings["itineraryForm"],
    "createDraft" | "createFromSuggestion"
  >;
  setCollections:
    | "studio.itinerary.import.setCollections"
    | "studio.itinerary.suggest.setCollections";
  setName: "studio.itinerary.import.setName" | "studio.itinerary.suggest.setName";
  setOrganization:
    | "studio.itinerary.import.setOrganization"
    | "studio.itinerary.suggest.setOrganization";
  setPrivate: "studio.itinerary.import.setPrivate" | "studio.itinerary.suggest.setPrivate";
}

/**
 * EMPTY_STRINGS is the one empty list a draft-session selector answers for the collections and
 * the warnings of a session, or of a preview, that carries none.
 *
 * One reference for every reader: a fresh `[]` per call is a new value each time, which defeats a
 * shallow equality and spins a store snapshot into a render loop. Frozen and typed `readonly`
 * because it is shared: a write throws a `TypeError` and does not compile, where a push that
 * landed would be read by every other selector as an entry nobody stated. A caller that needs a
 * list it can write to copies it (`[...EMPTY_STRINGS]`).
 */
export const EMPTY_STRINGS: readonly string[] = Object.freeze([]);

/**
 * toolNamesFor resolves the per-flow tool names a draft surface dispatches. The
 * two flows expose the same setter + commit verbs under their own namespaces, so
 * a draft surface reads the active draft session generically and only the
 * dispatch targets switch on the flow.
 *
 * @param flow The flow whose draft the surface edits.
 * @returns The flow's setter and commit verbs, and its commit button's key.
 */
export const toolNamesFor = (flow: DraftEditorFlow): DraftEditorToolNames =>
  flow === "import"
    ? {
        commit: "studio.itinerary.import.confirm",
        commitLabel: "createDraft",
        setActivity: "studio.itinerary.import.setActivity",
        setCollections: "studio.itinerary.import.setCollections",
        setName: "studio.itinerary.import.setName",
        setOrganization: "studio.itinerary.import.setOrganization",
        setPrivate: "studio.itinerary.import.setPrivate",
      }
    : {
        commit: "studio.itinerary.suggest.commit",
        commitLabel: "createFromSuggestion",
        setActivity: "studio.itinerary.suggest.setActivity",
        setCollections: "studio.itinerary.suggest.setCollections",
        setName: "studio.itinerary.suggest.setName",
        setOrganization: "studio.itinerary.suggest.setOrganization",
        setPrivate: "studio.itinerary.suggest.setPrivate",
      };
