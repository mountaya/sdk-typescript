import type { ItineraryViewSource } from "@mountaya/studio";
import { useSegmentList, useSegmentRow } from "@mountaya/studio-react/headless";

// Not one import from `@mountaya/studio-react` itself, and no stylesheet anywhere in this file.
// The verbs below (rename and delete) are the same ones Mountaya's own segment list dispatches;
// what is different is every line of the markup.

const Row = ({ itineraryId, name, segmentId }: SegmentRowProps) => {
  // The type argument is the seam: `rowProps.ref` is the row element the map's hover scrolls
  // into view, and naming `HTMLLIElement` here is what lets it hang on an `<li>`. It defaults to
  // `HTMLDivElement`, which is what Mountaya's own row renders, and a headless consumer whose
  // markup is not a div says so once.
  const row = useSegmentRow<HTMLLIElement>({ itineraryId, segmentId, segmentName: name });

  return (
    <li {...row.rowProps}>
      {row.rename.editing ? (
        <input {...row.rename.inputProps} />
      ) : (
        <button onDoubleClick={row.startRename} type="button">
          {name}
        </button>
      )}
      <button onClick={() => void row.actions.remove()} type="button">
        Delete
      </button>
      {row.actions.lastFailure === null ? null : (
        <span role="alert">Couldn't {row.actions.lastFailure.verb} this segment.</span>
      )}
    </li>
  );
};

interface SegmentRowProps {
  readonly itineraryId: string;
  readonly name: string;
  readonly segmentId: string;
}

export const SegmentList = ({
  itineraryId,
  segments,
}: {
  readonly itineraryId: string;
  readonly segments: ItineraryViewSource["segments"];
}) => {
  const list = useSegmentList({ itineraryId, segments });

  // `liveSegments` rather than `segments`: an edit in flight occupies a visual position without
  // occupying a chain one, so rendering the committed chain would drop the row being drawn.
  return (
    <ul>
      {list.liveSegments.map((segment) => (
        <Row
          itineraryId={itineraryId}
          key={segment.id}
          name={segment.name ?? "Untitled"}
          segmentId={segment.id}
        />
      ))}
    </ul>
  );
};
