import { useEffect, useId, useMemo, useRef, useState } from "react";

import { formatDate } from "@mountaya/elements/i18n";
import {
  type TimeSliderReadout,
  timeSliderReadout,
  timeSliderRelease,
  timeSliderTicks,
  timeSliderWindow,
} from "@mountaya/elements/layers";

import { useLatestRef } from "../../headless/hooks/useLatestRef.js";
import {
  useMountayaClock,
  useMountayaLocale,
} from "../../headless/providers/MountayaElementsProvider.js";
import { useMountayaLayers } from "../../hooks/useMountayaLayers.js";
import {
  type ScopedElementStrings,
  useMountayaScopedStrings,
} from "../../hooks/useMountayaScopedStrings.js";
import { elementStyle } from "../../rules/elementStyle.js";

/** The sections these words come from. */
const SECTIONS = ["layers"] as const;

/**
 * The parts of the moment the readout states: the reader's weekday, day, month, hour and minute,
 * in the device's time zone, on one line.
 */
const readoutParts: Intl.DateTimeFormatOptions = {
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  month: "short",
  weekday: "short",
};

/** The props of {@link LayersPanelTime}: the panel's override of its words. */
interface LayersPanelTimeProps {
  /** The override of the panel's words, which the panel hands on. */
  readonly strings?: ScopedElementStrings<(typeof SECTIONS)[number]> | undefined;
}

/**
 * LayersPanelTime is the time section of the layers panel: the slider that pins the instant the
 * map draws its time-aware overlays for, as the map studio's does.
 *
 * The track is `timeSliderWindow` of `@mountaya/elements/layers`, laid out around the provider's
 * clock at one stop an hour, from three days back to six days ahead. A tick stands at every whole
 * day either side of the clock's reading, and the ones `timeSliderTicks` names carry their word.
 * The fill runs from the clock's reading to the thumb, so the reader sees how far ahead or behind
 * the time sits.
 *
 * A release commits what `timeSliderRelease` answers: the instant of the stop let go on, pinned
 * through the layers selection, or no pin on the stop of the clock's reading, so the map follows
 * the clock again rather than holding the moment it read at the release. The thumb follows the
 * pointer while it is dragged and the pinned instant otherwise, so a pin set by another surface
 * over the same map moves it.
 *
 * The readout above the track states the moment the thumb stands at and its offset from now, as
 * `timeSliderReadout` words it, and it is the slider's value text for a reader who hears it. A
 * clock that reads no instant gives a track with none: the slider is then held on now, and the
 * sentence below it says why.
 */
export const LayersPanelTime = ({ strings }: LayersPanelTimeProps) => {
  const { layers } = useMountayaScopedStrings(SECTIONS, strings);
  const locale = useMountayaLocale();
  const clock = useMountayaClock();
  const { instant, setInstant } = useMountayaLayers();
  const sliderId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  // Where the thumb is while the pointer drags it, and null otherwise, so the thumb follows the
  // pinned instant whenever nobody holds it.
  const [dragValue, setDragValue] = useState<number | null>(null);

  // Laid out at each render around the clock's reading, as the studio's is: a host that pins or
  // replays time moves the track with its clock.
  const timeWindow = timeSliderWindow(clock.now());
  const held = timeWindow.startMs === null;
  const shown = dragValue ?? timeWindow.valueAt(instant);
  // The ticks are the same for every reading: the track's stops are hours and its length is no
  // clock's, and those are all `timeSliderTicks` reads.
  const { maxValue, nowValue } = timeWindow;
  const ticks = useMemo(() => timeSliderTicks({ maxValue, nowValue }), [maxValue, nowValue]);

  // Each word a tick carries, by the word `timeSliderTicks` names.
  const tickWords = {
    timeMinus2d: layers.timeMinus2d,
    timeNow: layers.timeNow,
    timePlus2d: layers.timePlus2d,
    timePlus5d: layers.timePlus5d,
  };
  // Each counted word a readout carries, by the word `timeSliderReadout` names.
  const offsetWords = {
    timeDaysAgo: layers.timeDaysAgo,
    timeDaysAhead: layers.timeDaysAhead,
    timeHoursAgo: layers.timeHoursAgo,
    timeHoursAhead: layers.timeHoursAhead,
  };
  const said = (readout: TimeSliderReadout): string =>
    readout.word === "timeNow" ? layers.timeNow : offsetWords[readout.word](readout.count);
  const readout = timeSliderReadout(timeWindow, shown);
  // A stop of a track of no instant has no moment to state, and reads its offset alone. The
  // moment is null otherwise only for a time zone the platform does not hold, which these parts
  // never name.
  const moment =
    readout.instant === null ? null : formatDate(locale, readout.instant, readoutParts);
  const readoutText = moment === null ? said(readout) : `${moment} · ${said(readout)}`;

  // A release is the range's own `change`, which a browser fires once the pointer lets go and at
  // each step of the keyboard, while `input` fires at every move of a drag; React folds both into
  // `onChange`, so the release is listened to on the element. Read through a ref, so the listener
  // is attached once and commits against the track of the latest render.
  const latest = useLatestRef({ setInstant, timeWindow });
  useEffect(() => {
    const input = inputRef.current;
    if (input === null) {
      return;
    }

    const release = (): void => {
      setDragValue(null);
      const released = timeSliderRelease(latest.current.timeWindow, Number(input.value));
      if (released !== null) {
        latest.current.setInstant(released.pin);
      }
    };
    input.addEventListener("change", release);

    return () => input.removeEventListener("change", release);
  }, [latest]);

  // Fractions of the track, which the stylesheet turns into positions under the thumb's centre.
  const fraction = (value: number): string => String(value / maxValue);

  return (
    <div className="mtya-panel-section">
      <label className="mtya-panel-heading" htmlFor={sliderId}>
        {layers.time}
      </label>
      <p className="mtya-time-caption">
        {layers.timeHint} {layers.timeKeyboard} {layers.timeNote}
      </p>
      <div className="mtya-time">
        <output className="mtya-time-readout" htmlFor={sliderId}>
          {readoutText}
        </output>
        <input
          aria-valuetext={readoutText}
          className="mtya-time-slider"
          disabled={held}
          id={sliderId}
          max={maxValue}
          min={0}
          onChange={(event) => setDragValue(Number(event.currentTarget.value))}
          ref={inputRef}
          step={1}
          style={elementStyle({
            "--mtya-time-from": fraction(Math.min(nowValue, shown)),
            "--mtya-time-to": fraction(Math.max(nowValue, shown)),
          })}
          type="range"
          value={shown}
        />
        {/* The ticks restate the track for the eye; the readout is what a reader hears. */}
        <div aria-hidden="true" className="mtya-time-ticks">
          {ticks.map((tick) => (
            <span
              className="mtya-time-tick"
              data-labelled={tick.word !== null}
              key={tick.value}
              style={elementStyle({ "--mtya-time-at": fraction(tick.value) })}
            >
              {tick.word === null ? null : tickWords[tick.word]}
            </span>
          ))}
        </div>
      </div>
      {held ? <p className="mtya-panel-note">{layers.timeUnavailable}</p> : null}
    </div>
  );
};
