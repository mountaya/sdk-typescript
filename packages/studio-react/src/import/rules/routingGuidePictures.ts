/**
 * ImportRoutingGuidePictures are the pictures the routing guide argues with, each as a URL the
 * host serves.
 *
 * The guide argues by comparison: a before and an after of the same ground. This package ships no
 * picture, since what a studio's map looks like is the host's own (its base map, its colours), so
 * each one is the host's to capture and to serve. A comparison is shown when both of its pictures
 * are supplied, and its section states its title and its sentence with no frame otherwise: one side
 * alone compares nothing, and a source the host did not supply is never requested.
 */
export interface ImportRoutingGuidePictures {
  /** The same stretch once matched to the trail network: a few points a reader drags. */
  readonly fewPoints?: string | undefined;
  /** A stretch as it was recorded: thousands of points, which nobody edits by hand. */
  readonly manyPoints?: string | undefined;
  /** The line once matched to the trail network, drawn on the path that exists. */
  readonly matched?: string | undefined;
  /** The line as a GPS recorded it, drifting and cutting corners across the same ground. */
  readonly recorded?: string | undefined;
}
