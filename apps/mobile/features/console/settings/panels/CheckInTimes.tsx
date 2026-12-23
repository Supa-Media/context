import { useState } from "react";
import {
  DEFAULT_CHECK_IN_TIMES,
  MAX_CHECK_IN_TIMES,
  heldUntil,
  readCheckInTimes,
  sayCheckInTime,
  sayCheckInTimes,
} from "@context/shared/src/texContract/checkInTimes.cjs";
import { readQuietHours } from "@context/shared/src/texContract/quietHoursWindow.cjs";

import { TextField } from "../../../design/components/Input";
import type { TexHabits } from "../../../tex/page/texPageTypes";
import { RowButton, RowButtons, RowDetail, RowNote, RowProblem, SettingsGroup, SettingsRow } from "../rows/SettingsRow";
import { useSettingsBack } from "../settingsBack";

/**
 * When Tex checks in (SUPA-289, the design approved 2026-12-23): one to six
 * times a day, saved as they are changed. A time inside quiet hours stays and
 * says when it really goes; the last one can't be removed, since turning
 * check-ins off is how to have none.
 */

/** The times the page shows: the person's own, or the usual three before they pick any. */
export const timesOf = (habits: TexHabits): number[] => readCheckInTimes(habits.checkinTimes) ?? [...DEFAULT_CHECK_IN_TIMES];

/** Keeps a time on one line: `10:00 AM` never breaks before its AM. */
const whole = (words: string) => words.replaceAll(" ", "\u00a0");

/** The row's value: `10:00 AM · 2:00 PM · 6:00 PM`. A line that wraps ends on a time's dot, never starts with one. */
export const timesLine = (habits: TexHabits) =>
  timesOf(habits)
    .map((at) => whole(sayCheckInTime(at)))
    .join("\u00a0· ");

/** `7 AM` for the hour, `7:30 AM` for a part of one: how a sentence says a time. */
const short = (at: number) => whole(sayCheckInTime(at).replace(":00", ""));

/** The quiet hours as a sentence names them, or null when there are none. */
export function quietWords(habits: TexHabits): { hours: string; ends: string } | null {
  const window = readQuietHours(habits.quietHours);
  return window === null ? null : { hours: `${short(window.from)} to ${short(window.until)}`, ends: short(window.until) };
}

export function CheckInTimes({
  habits,
  problem,
  onTimes,
  onBack,
}: {
  habits: TexHabits;
  problem: string | null;
  /** The whole new list, as the note keeps it (`8:00 AM, 1:00 PM`). */
  onTimes: (words: string) => void;
  /** Must keep its identity between renders (`useSettingsBack`). */
  onBack: () => void;
}) {
  useSettingsBack("Voice and check-ins", onBack);
  const [typed, setTyped] = useState<string | null>(null);
  const [error, setError] = useState<string | undefined>(undefined);
  const times = timesOf(habits);
  const window = readQuietHours(habits.quietHours);
  const quiet = quietWords(habits);
  const full = times.length >= MAX_CHECK_IN_TIMES;
  const save = (next: number[]) => onTimes(sayCheckInTimes([...next].sort((a, b) => a - b)));

  const close = () => {
    setTyped(null);
    setError(undefined);
  };
  const add = () => {
    const [at, ...more] = readCheckInTimes(typed ?? "") ?? [];
    if (at === undefined || more.length > 0) return setError('Type one time, like "9:30 PM".');
    if (times.includes(at)) return setError(`${sayCheckInTime(at)} is already there.`);
    save([...times, at]);
    close();
  };

  return (
    <SettingsGroup title="Times" testID="tex-checkin-times">
      {times.map((at) => {
        const held = heldUntil(at, window);
        const name = sayCheckInTime(at);
        const only = times.length === 1 ? "Turn check-ins off to have none" : null;
        return (
          <SettingsRow
            key={at}
            icon={held === null ? "clock" : "moon"}
            iconMuted={held !== null}
            title={name}
            strong
            value={[held === null ? null : `Held until ${short(held)}`, only].filter(Boolean).join(". ")}
            wrap
            control={
              <RowButton
                tone="danger"
                label="Remove"
                accessibilityLabel={`Remove ${name}`}
                disabled={only !== null}
                onPress={() => save(times.filter((each) => each !== at))}
                testID={`tex-checkin-remove-${at}`}
              />
            }
            testID={`tex-checkin-time-${at}`}
          />
        );
      })}
      {typed === null ? (
        <SettingsRow
          icon="plus"
          title="Add a time"
          value={full ? "6 is the most in a day" : null}
          control={<RowButton label="Add" accessibilityLabel="Add a time" disabled={full} onPress={() => setTyped("")} testID="tex-checkin-add" />}
        />
      ) : (
        <RowDetail>
          <TextField
            label="New time"
            value={typed}
            onChangeText={(next) => {
              setTyped(next);
              setError(undefined);
            }}
            onSubmitEditing={add}
            autoFocus
            placeholder="9:30 PM"
            error={error}
            testID="tex-checkin-new"
          />
          <RowButtons>
            <RowButton label="Add" accessibilityLabel="Add this time" disabled={typed.trim() === ""} onPress={add} testID="tex-checkin-new-add" />
            <RowButton label="Cancel" onPress={close} testID="tex-checkin-new-cancel" />
          </RowButtons>
        </RowDetail>
      )}
      <RowDetail>
        {problem ? <RowProblem testID="tex-checkin-unsaved">{problem}</RowProblem> : null}
        <RowNote small testID="tex-checkin-note">
          {`${full ? "" : `Up to ${MAX_CHECK_IN_TIMES} times a day. `}Changes save as you go.${quiet === null ? "" : ` Quiet hours (${quiet.hours}) hold a check-in until ${quiet.ends}; they are never dropped.`}`}
        </RowNote>
      </RowDetail>
    </SettingsGroup>
  );
}
