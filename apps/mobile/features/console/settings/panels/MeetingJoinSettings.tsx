import { useEffect, useState } from "react";
import { useConvex, useMutation, useQuery } from "convex/react";
import { api } from "@context/convex/_generated/api";

import { Switch } from "../../../design/components/Switch";
import type { GoogleConnection } from "../../google/GoogleConnectionsCard";
import { ASK_BEFORE_OPTIONS, askBeforeKey, askBeforeMs, type AskBefore } from "../../../meetings/joinPreferences";
import { refreshScheduledMeetings } from "../../../meetings/scheduled";
import { setShellAskBefore } from "../../../meetings/shellCalendar";
import { RowProblem, SettingsGroup, SettingsRow } from "../rows/SettingsRow";
import { PickMenu } from "./PickMenu";

/**
 * Settings › Meetings, Joining from the calendar (boards j1-j3, 2026-10-27):
 * which connected calendars offer "Join and take notes", and how long before
 * a meeting the Mac app asks. Kept on the account, so the phone and the Mac
 * agree. A switch shows at once and saves behind it.
 */
export function MeetingJoinSettings({ connections }: { connections: readonly GoogleConnection[] }) {
  // Nothing to read or save without a client: the demo and the render tests.
  return useConvex() === undefined ? null : <MeetingJoinSettingsLive connections={connections} />;
}

/** What is kept on the account, and how it is changed: at once here and on this Mac, and saved behind it. */
export function useMeetingJoinChoices() {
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

function MeetingJoinSettingsLive({ connections }: { connections: readonly GoogleConnection[] }) {
  const { off, ask, problem, store } = useMeetingJoinChoices();
  return (
    <MeetingJoinSettingsView
      calendars={calendarsOf(connections)}
      off={off}
      ask={ask}
      problem={problem}
      onToggle={(address, next) => store(next ? off.filter((entry) => entry !== address) : [...off, address], ask)}
      onAsk={(key) => store(off, key)}
    />
  );
}

/** What the card draws, with no client behind it: the live card and the screenshot fixture. */
export function MeetingJoinSettingsView({
  calendars,
  off,
  ask,
  problem,
  onToggle,
  onAsk,
}: {
  calendars: readonly string[];
  off: readonly string[];
  ask: AskBefore;
  problem: boolean;
  onToggle: (address: string, on: boolean) => void;
  onAsk: (key: AskBefore) => void;
}) {
  return (
    <SettingsGroup title="Offer to join from">
      {calendars.length === 0 ? <SettingsRow logo="google" title="No calendar connected" value="Connect Google in Connected apps" /> : null}
      {calendars.map((email, index) => {
        const address = email.toLowerCase();
        return (
          <SettingsRow
            key={address}
            logo="google"
            title={email}
            value="Calendar"
            control={
              <Switch
                value={!off.includes(address)}
                onValueChange={(next) => onToggle(address, next)}
                label={`Join meetings from ${email}`}
                testID={`meeting-join-calendar-${index}`}
              />
            }
          />
        );
      })}
      <SettingsRow
        icon="bell"
        title="Ask on the Mac"
        value={ASK_BEFORE_OPTIONS.find((option) => option.key === ask)?.label ?? "1 minute before"}
        control={
          <PickMenu
            label="Change"
            options={ASK_BEFORE_OPTIONS}
            selected={ask}
            onPick={onAsk}
            accessibilityLabel="When the Mac app asks before a meeting"
            testID="meeting-join-ask"
          />
        }
      />
      {problem ? <RowProblem testID="meeting-join-unsaved">Couldn't save that. Check your connection and try again.</RowProblem> : null}
    </SettingsGroup>
  );
}
