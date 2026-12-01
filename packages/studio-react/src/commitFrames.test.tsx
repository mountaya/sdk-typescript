// @vitest-environment happy-dom

import { act, cleanup, render } from "@testing-library/react";
import { type ReactNode, useEffect, useState } from "react";
import { afterEach, expect, it } from "vite-plus/test";

import { recordCommits } from "../test/commitFrames.js";

/**
 * The probe the suites of the engine bindings read a commit through.
 *
 * What it promises is a place in React's order: after the commit's DOM is written, before the
 * commit's passive effects. A binding configures its engine in a passive effect, so a probe
 * that read a frame any later would see the engine's answer for the new props and never the
 * commit that carried them. The cases hold that place, and the rule that makes the frames the
 * caller's renders alone.
 */

afterEach(cleanup);

/** What a passive effect of the subject writes, standing for an engine's configure. */
const configured: { label: string | null } = { label: null };

/**
 * The binding of the subject: it hands the prop to its "engine" in a passive effect and answers
 * for it. It is mounted ahead of the probe, so its effect runs before any effect of the probe's
 * own: a probe that read its frame in a passive effect would read the engine already configured.
 */
const SubjectBinding = ({
  label,
  onAnswer,
}: {
  label: string;
  onAnswer: (answer: string) => void;
}) => {
  useEffect(() => {
    configured.label = label;
    onAnswer(label);
  }, [label, onAnswer]);

  return null;
};

/**
 * A subject shaped as a bound surface is: it renders its prop, and renders again when its
 * binding answers.
 */
const BoundSubject = ({ children, label }: { children: ReactNode; label: string }) => {
  const [answer, setAnswer] = useState<string | null>(null);

  return (
    <p data-answer={answer ?? ""} data-label={label}>
      <SubjectBinding label={label} onAnswer={setAnswer} />
      {children}
    </p>
  );
};

/** One commit of the subject: the prop its DOM carries, the answer it shows, and what was configured. */
interface SubjectFrame {
  readonly answer: string | null;
  readonly configured: string | null;
  readonly label: string | null;
  readonly tag: string;
}

const subjectFrame = ({ tag }: { tag: string }): SubjectFrame => {
  const subject = document.querySelector("p");

  return {
    answer: subject?.getAttribute("data-answer") ?? null,
    configured: configured.label,
    label: subject?.getAttribute("data-label") ?? null,
    tag,
  };
};

it("reads a frame once the commit's DOM is written and before its passive effects run", () => {
  configured.label = null;
  const commits = recordCommits(subjectFrame);
  const tree = (label: string): ReactNode => (
    <BoundSubject label={label}>
      <commits.Probe tag={label} />
    </BoundSubject>
  );

  const view = render(tree("first"));
  commits.frames.length = 0;
  view.rerender(tree("second"));

  // The commit carries the new prop over the answer held for the previous one, and the engine
  // is not configured for it yet. No query after the render sees this: by then the effect ran.
  expect(commits.frames).toEqual([
    { answer: "first", configured: "first", label: "second", tag: "second" },
  ]);
  expect(document.querySelector("p")?.getAttribute("data-answer")).toBe("second");
});

it("records nothing for a render the subject causes itself", () => {
  // The probe is an element the caller built, so the subject's own render hands React the same
  // element and React skips it: the two commits of a mount (the render, then the answer) are
  // one frame.
  configured.label = null;
  const commits = recordCommits(subjectFrame);

  render(
    <BoundSubject label="only">
      <commits.Probe tag="only" />
    </BoundSubject>,
  );

  expect(commits.frames).toEqual([{ answer: "", configured: null, label: "only", tag: "only" }]);
  expect(document.querySelector("p")?.getAttribute("data-answer")).toBe("only");
});

it("keeps the frames of several renders in commit order, and hands each the probe's own props", () => {
  const commits = recordCommits(({ tag }: { tag: string }) => tag);
  const tree = (label: string): ReactNode => (
    <BoundSubject label={label}>
      <commits.Probe tag={label} />
    </BoundSubject>
  );

  const view = render(tree("a"));
  view.rerender(tree("b"));
  act(() => view.rerender(tree("c")));

  expect(commits.frames).toEqual(["a", "b", "c"]);
});

it("keeps two recorders apart", () => {
  const first = recordCommits(() => "first");
  const second = recordCommits(() => "second");

  render(
    <>
      <first.Probe />
      <second.Probe />
    </>,
  );

  expect(first.frames).toEqual(["first"]);
  expect(second.frames).toEqual(["second"]);
});
