import { VisuallyHidden } from "@mantine/core";

/**
 * DisabledReasonProps carry the sentence explaining why a control is unavailable: the same
 * string its Tooltip shows a pointer user.
 */
interface DisabledReasonProps {
  children: string;
}

/**
 * DisabledReason attaches a disabled control's reason to its accessible name.
 *
 * The studio explains a refused action by showing the control disabled with a Tooltip
 * naming the rule, rather than hiding it or letting it fail. That reads well with a
 * pointer and not at all without one: a disabled control is dropped from the tab order,
 * and a Tooltip only exists once something hovers it, so a keyboard or screen-reader
 * user meets a dimmed row that never says why. Rendering the reason inside the control
 * closes that: a disabled button stays in the accessibility tree even though it is
 * unfocusable, so a reader browsing the menu hears the verb and the reason together.
 *
 * The reason follows the control's own words in parentheses, "Split segment (Finish or cancel
 * your current edit first.)": opening on a space, it reads the same whether a name computation
 * spaces the hidden text from the words before it or not.
 *
 * It renders text only, and changes neither the disabled state nor the tab order: the
 * control refuses exactly as a disabled control does, only not silently.
 *
 * Use it beside the Tooltip, not instead of it: the two carry the same sentence to two
 * different audiences, which is why both take the same locale key.
 */
export function DisabledReason({ children }: DisabledReasonProps) {
  return <VisuallyHidden>{` (${children})`}</VisuallyHidden>;
}
