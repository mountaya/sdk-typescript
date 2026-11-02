import { InputWrapperContext } from "@mantine/core";
import { type ReactNode, use, useMemo } from "react";

/**
 * GroupLabelledByProps carry the id of the element that names a Mantine group, and the group's
 * contents as the group's `inputContainer` hands them over.
 */
interface GroupLabelledByProps {
  children: ReactNode;
  labelledBy: string;
}

/**
 * GroupLabelledBy names a Mantine `Radio.Group` by an element outside it, such as the section
 * heading above the grid, so a reader hears the heading with each choice. A group takes it as
 * its `inputContainer`, wrapped around the children Mantine hands that function.
 *
 * Mantine gives the group's role to an element inside its wrapper and labels that element from
 * the wrapper's context, which carries a label id only while the group renders its own `label`.
 * An `aria-labelledby` handed to the group lands on the wrapper, which has no role and names
 * nothing, and `labelProps.id` reaches the role only beside a rendered label. The studio's
 * groups are headed in the studio's own section style rather than Mantine's label style, so
 * this provides the wrapper's context again around the role's element, with the heading's id as
 * its label id and every other value as the wrapper set it.
 */
export const GroupLabelledBy = ({ children, labelledBy }: GroupLabelledByProps) => {
  const wrapper = use(InputWrapperContext);
  const labelled = useMemo(() => ({ ...wrapper, labelId: labelledBy }), [wrapper, labelledBy]);

  return <InputWrapperContext value={labelled}>{children}</InputWrapperContext>;
};
