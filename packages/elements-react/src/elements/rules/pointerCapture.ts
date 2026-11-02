/** What a release reads off a pointer event: the element it was dispatched to, and the pointer. */
interface CapturedPointer {
  readonly pointerId: number;
  readonly target: EventTarget | null;
}

/**
 * releaseImplicitCapture gives up the capture a pointer took on the element it went down on.
 *
 * A touch pointer is captured by its `pointerdown` target without being asked, so every later
 * `pointermove` is dispatched to that element however far the finger travels. The chart and the
 * navigator read the column under the pointer off the event's target, which under a capture is
 * the column first touched, for the whole drag. Released on the press, the moves that follow
 * are hit-tested again, and a finger reads as a mouse does.
 *
 * A pointer that holds no capture, a mouse or a pen, is left alone.
 */
export const releaseImplicitCapture = ({ pointerId, target }: CapturedPointer): void => {
  if (target instanceof Element && target.hasPointerCapture(pointerId)) {
    target.releasePointerCapture(pointerId);
  }
};
