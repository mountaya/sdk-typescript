/**
 * changeTo answers a control's change handler: the string the control reports, read back as
 * the member of `options` it names, then handed to `apply`.
 *
 * A segmented control and a radio group report a string whatever list they were built from,
 * so the list is where the value's type is read back, and a string the list does not hold
 * applies nothing.
 *
 * @param options - The values the control was built from.
 * @param apply - What to do with the value the control reported.
 * @returns The handler to hand the control.
 */
export const changeTo =
  <TValue extends number | string>(options: readonly TValue[], apply: (value: TValue) => void) =>
  (reported: string): void => {
    const value = options.find((option) => String(option) === reported);
    if (value !== undefined) {
      apply(value);
    }
  };
