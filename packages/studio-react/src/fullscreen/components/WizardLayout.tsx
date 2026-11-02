import { Box, Flex, rem } from "@mantine/core";
import type { ReactNode } from "react";

import { STUDIO_NAVBAR_WIDTH } from "../../rules/sizing.js";

/**
 * WizardLayoutProps carry the full-screen wizard's loaded-body slots: the `header`
 * (the top bar), the `rail` (the settings/configuration column), the `children` (the
 * stage that takes the row's slack beside the rail), and an optional `footer` (the
 * bottom bar). `railAriaLabel`, when given, names the rail as a landmark region; a
 * wizard whose rail needs no landmark (its sections already carry their own labels)
 * omits it and the rail renders without a role.
 */
interface WizardLayoutProps {
  readonly children: ReactNode;
  readonly footer?: ReactNode;
  readonly header: ReactNode;
  readonly rail: ReactNode;
  readonly railAriaLabel?: string | undefined;
}

/**
 * railVars publishes the rail's width from the medium breakpoint up as a custom property, so the
 * stylesheet's container query applies the one width `STUDIO_NAVBAR_WIDTH` states. Hoisted so
 * the object is a stable reference across renders.
 */
const railVars = { "--mtya-wizard-rail-width": rem(STUDIO_NAVBAR_WIDTH) };

/**
 * WizardLayout is the loaded-body skeleton shared by the full-screen studio wizards:
 * a header, then a responsive main row pairing the settings rail with the stage, then
 * an optional footer. The rail sits on the left in a studio of the medium breakpoint's
 * width and up, at the studio sidenav width (so the wizard rail lines up with the app's
 * sidenav), and never shrinks; the stage (children) takes the remaining width. In a
 * narrower studio the row stacks as a reversed column so the stage sits on top of the
 * rail. The breakpoint reads the studio's width rather than the window's
 * (`.mtya-wizard-row` and `.mtya-wizard-rail` in the stylesheet), since a studio embedded
 * in a page is narrower than the window. The layout holds no state (every slot is passed
 * in), so a wizard supplies its own header, rail content, stage, and footer.
 */
export const WizardLayout = ({
  children,
  footer,
  header,
  rail,
  railAriaLabel,
}: WizardLayoutProps) => (
  <>
    {header}

    <Flex className={"mtya-wizard-row"} flex={1} mih={0}>
      <Box
        __vars={railVars}
        aria-label={railAriaLabel}
        className={"mtya-fullscreen-rail mtya-wizard-rail"}
        // Trim the top inset (pt) so the rail content sits closer under the header
        // divider, while keeping the side and bottom breathing room at md.
        pb="md"
        pt="sm"
        px="md"
        role={railAriaLabel ? "region" : undefined}
      >
        {rail}
      </Box>

      {children}
    </Flex>

    {footer}
  </>
);
