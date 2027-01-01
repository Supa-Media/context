import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@context/convex/_generated/api";

import type { GoogleConnection } from "../../google/GoogleConnectionsCard";
import { askBeforeKey, askBeforeMs, type AskBefore } from "../../../meetings/joinPreferences";
import { refreshScheduledMeetings } from "../../../meetings/scheduled";
import { setShellAskBefore } from "../../../meetings/shellCalendar";

/**
 * Joining from the calendar (boards j1-j3, 2026-10-27): which connected calendars offer "Join and take notes", and how
 * long before a meeting the Mac app asks. Kept on the account, so the phone and the Mac agree. This is what is kept; its rows
 * are Meetings' own (`packages/meetings/screens/MeetingSettings.tsx`).
 */

/** What is kept on the account, and how it is changed: at once here and on this Mac, and saved behind it. */
export function useJoinChoices() {
  const saved = useQuery(api.functions.meetingPreferences.myMeetingPreferences, {});
  const save = useMutation(api.functions.meetingPreferences.setMyMeetingPreferences);
  const [off, setOff] = useState<readonly string[]>([]);
  const [ask, setAsk] = useState<AskBefore>("1");
  const [problem, setProblem] = useState(false);

  useEffect(() => {
    if (saved === undefined) return;
    setOff(saved?.calendarsOff ?? []);
    setAsk(askBeforeKey(saved === null ? 60_000 : saved.askBeforeMs));
  }, [saved]);

  function store(nextOff: readonly string[], nextAsk: AskBefore) {
    setOff(nextOff);
    setAsk(nextAsk);
    setShellAskBefore(askBeforeMs(nextAsk));
    setProblem(false);
    save({ calendarsOff: [...nextOff], askBeforeMs: askBeforeMs(nextAsk) })
      .then(() => refreshScheduledMeetings())
      .catch(() => setProblem(true));
  }

  return { off, ask, problem, store };
}

/** The connected accounts that share a calendar, by address. */
export const calendarsOf = (connections: readonly GoogleConnection[]) =>
  connections.filter((connection) => connection.syncServices.calendar).map((connection) => connection.email);
