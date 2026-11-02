/**
 * MAX_TIMER_MS is the longest delay a timer honours, in milliseconds: the largest signed 32-bit
 * integer. A runtime handed a longer delay fires the timer at once.
 *
 * Every engine of this package that takes a delay from its caller refuses one past it, so the
 * delay holds back what it reads as holding back. It is declared here alone: an engine imports
 * it and never states the number.
 */
export const MAX_TIMER_MS = 2 ** 31 - 1;
