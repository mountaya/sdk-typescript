import { Alert } from "@mantine/core";

import type { UiGlyph } from "@mountaya/elements/icons";
import type { DraftEditorFlow } from "@mountaya/studio/strings";

import {
  type ScopedStudioStrings,
  StudioStringsScope,
  useStudioScopedStrings,
} from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["draftProvenance"] as const;

/** An override of the words DraftProvenanceBanner says. */
export type DraftProvenanceBannerStrings = ScopedStudioStrings<(typeof SECTIONS)[number]>;

/**
 * draftFlowGlyph maps each staging flow to its role: the generated-content mark of the
 * suggestion surface, the import mark of the file surface. Held as a record so the
 * banner resolves the glyph by the discriminant without a per-flow branch, and a new
 * flow added here is a one-line entry rather than another conditional.
 */
const draftFlowGlyph: Record<DraftEditorFlow, UiGlyph> = {
  import: "import",
  suggest: "suggest",
};

/**
 * DraftProvenanceBannerProps carry which staging flow seeded the draft, selecting
 * the banner's icon and words.
 */
export interface DraftProvenanceBannerProps {
  /**
   * The staging flow that seeded the unsaved draft: a suggested route or an imported file. It is
   * the flow the panel is in, as the studio's `DraftEditorFlow` names it.
   */
  draftFlow: DraftEditorFlow;
  /**
   * Overrides the words this surface says, for this surface only.
   *
   * Folded onto whatever the provider resolved, so an override naming one key leaves the rest of
   * the section alone, and carried down to the rows and pickers this surface mounts. Scoped to
   * the sections it renders: a key it never says is a type error rather than a silent no-op.
   */
  readonly strings?: DraftProvenanceBannerStrings | undefined;
}

/**
 * DraftProvenanceBanner is the informational callout shown above the staging form
 * while an import or suggestion draft is being reviewed. It tells the user the
 * itinerary is an unsaved draft and that they must create it before they can add
 * segments and waypoints. It only communicates, since adding is already structurally
 * impossible during staging (the AddSegment/AddWaypoint buttons live in the
 * persisted lists, which do not render until the itinerary exists). The flow selects
 * the glyph and the copy: the suggestion variant reads as a generated route, the
 * import variant as an imported file. It stays mounted through the geometry edit
 * (only the footer swaps), so its placement above the form keeps the guidance
 * visible the whole time. Built on the light, informational Alert so it nudges
 * without alarming.
 */
export const DraftProvenanceBanner = ({ draftFlow, strings }: DraftProvenanceBannerProps) => {
  const words = useStudioScopedStrings(SECTIONS, strings);
  const glyph = draftFlowGlyph[draftFlow];

  return (
    <StudioStringsScope sections={SECTIONS} strings={strings}>
      <Alert
        color="blue"
        icon={<Glyph name={glyph} size={iconSizes.md} />}
        title={words.draftProvenance[draftFlow].title}
      >
        {words.draftProvenance[draftFlow].description}
      </Alert>
    </StudioStringsScope>
  );
};
