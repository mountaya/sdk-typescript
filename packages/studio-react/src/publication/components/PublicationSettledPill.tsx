import { Button } from "@mantine/core";

import type { UiGlyph } from "@mountaya/elements/icons";

import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";

/**
 * PUBLISHED_GLYPH is the settled state's role. It is named here rather than added to
 * menuActions because that registry pairs contextual-menu ACTIONS with glyphs and every entry
 * has to sit in one of its bands, and a state has no band. The publication bands are the only
 * surfaces that render it.
 */
const PUBLISHED_GLYPH: UiGlyph = "success";

/** PublicationSettledPillProps carry the word the pill says. */
interface PublicationSettledPillProps {
  readonly label: string;
}

/**
 * PublicationSettledPill is what a publication band shows in place of its act once there is
 * nothing left to publish: a lime, checked pill, the studio's locked-status treatment for a state
 * that is settled. A DISABLED button is the wrong shape for it: gray and dimmed reads as a primary
 * action the panel has broken, when the truth is that the work is done.
 *
 * It answers nothing. `component="div"` keeps it out of the tab order, since a Button that
 * answers nothing is a dead stop for a keyboard user, and the stylesheet's
 * `.mtya-subheader-settled` finishes the job for the pointer. It is shared by the itinerary's band
 * and the zone's, so a settled publication reads the same on both.
 */
export const PublicationSettledPill = ({ label }: PublicationSettledPillProps) => (
  <Button
    className="mtya-subheader-settled"
    color="lime"
    component="div"
    leftSection={<Glyph name={PUBLISHED_GLYPH} size={iconSizes.sm} />}
    size="compact-xs"
    variant="light"
  >
    {label}
  </Button>
);
