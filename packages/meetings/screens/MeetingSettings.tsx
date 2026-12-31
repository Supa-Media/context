/**
 * Meetings in Settings: where notes go, what a recording hears, and which calendars offer to join. The rows about this
 * computer, about sending sound to be written out and about dictation are Context's, for more than one app uses them, so
 * the host hands them in.
 */
import { useState, type ReactNode } from "react";
import { PickMenu, RowButton, RowDetail, RowNote, RowProblem, SettingsGroup, SettingsRow, Switch } from "@context/sdk/screens";
import type { MeetingsApp } from "../src/contract";
import { useMeetings } from "./useMeetingsApp";

/** Kept on the person's account, so a phone and a Mac agree. */
export interface JoinChoices {
  /** The calendars that don't offer Join, by address, in lower case. */
  readonly off: readonly string[];
  /** How long before a meeting the Mac app asks. Null never asks. */
  readonly askBeforeMs: number | null;
}

interface JoiningProps {
  /** The addresses of the connected calendars, as they were given. */
  readonly calendars: readonly string[];
  readonly choices: JoinChoices;
  /** The last change was not kept. */
  readonly problem: boolean;
  readonly onChange: (next: JoinChoices) => void;
}

interface CallAudioProps {
  /** This browser stopped being asked to share a call's sound, after this many shares in a row without any. */
  readonly givenUp: { readonly browser: string | null; readonly meetings: number } | null;
  readonly onAskAgain: () => void;
  readonly onMacApp: () => void;
}

export interface MeetingSettingsProps {
  readonly app: MeetingsApp;
  /** The open workspace is the person's own, which is where their meetings go. */
  readonly personal: boolean;
  readonly thisComputer: ReactNode;
  readonly soundToWords: ReactNode;
  readonly callAudio: CallAudioProps;
  /** Null in a shared workspace, and where there is no account to keep it on. */
  readonly joining: JoiningProps | null;
}

export function MeetingSettings({ app, personal, thisComputer, soundToWords, callAudio, joining }: MeetingSettingsProps) {
  return (
    <>
      <SettingsGroup>
        {thisComputer}
        <SettingsRow icon="folder" title="Save to" value={personal ? "meetings / YYYY-MM" : "In your personal workspace"} />
        {soundToWords}
        <CallAudio app={app} {...callAudio} />
      </SettingsGroup>
      {joining === null ? null : <Joining {...joining} />}
    </>
  );
}

/** What a browser asks matches its own words, "Entire screen" and "Also share system audio": that is the screen being read. */
const HOW_IN_A_BROWSER =
  "With your permission, AI transcribes audio in short pieces. Pending audio stays on this device until transcribed. Both sides of a call are recorded: in a browser, choose Entire screen and Also share system audio when asked.";
const YOUR_SIDE_ONLY =
  "With your permission, AI transcribes audio in short pieces. Pending audio stays on this device until transcribed. On headphones, the far side of a call is not recorded.";

function CallAudio({ app, givenUp, onAskAgain, onMacApp }: CallAudioProps & { readonly app: MeetingsApp }) {
  const { systemAudio: both, systemAudioNeedsPicker: asks } = useMeetings(app.state, (state) => state.device()).capture;
  const [reading, setReading] = useState(false);
  const how = !both ? YOUR_SIDE_ONLY : asks ? HOW_IN_A_BROWSER : null;
  return (
    <>
      <SettingsRow
        icon="device"
        title="Call audio"
        value={both ? "Both sides · never kept" : "Your side only · never kept"}
        control={
          how === null ? null : (
            <RowButton
              label={reading ? "Close" : "How"}
              expanded={reading}
              accessibilityLabel={reading ? "Close how to record both sides" : "How to record both sides"}
              onPress={() => setReading(!reading)}
              testID="meetings-audio-how"
            />
          )
        }
      />
      {reading && how !== null ? (
        <RowDetail>
          <RowNote testID={both ? "meetings-call-audio" : "meetings-mic-only"}>{how}</RowNote>
        </RowDetail>
      ) : null}
      {both && asks && givenUp !== null ? (
        <>
          <SettingsRow
            icon="bug"
            title={`Call audio isn't working in ${givenUp.browser ?? "this browser"}`}
            value={`The last ${givenUp.meetings === 2 ? "two" : givenUp.meetings} meetings recorded only your voice`}
            wrap
            testID="meetings-call-audio-given-up"
            control={<RowButton label="Try again" onPress={onAskAgain} testID="meetings-call-audio-try-again" />}
          />
          <SettingsRow
            icon="device"
            title="Mac app"
            value="Records both sides, no prompt"
            control={<RowButton label="Get" accessibilityLabel="Get the Mac app" onPress={onMacApp} testID="meetings-call-audio-mac-app" />}
          />
        </>
      ) : null}
    </>
  );
}

const ASK_BEFORE = [
  { key: "1", label: "1 minute before", ms: 60_000 },
  { key: "5", label: "5 minutes before", ms: 300_000 },
  { key: "never", label: "Don't ask", ms: null },
] as const;

function Joining({ calendars, choices, problem, onChange }: JoiningProps) {
  const ask = ASK_BEFORE.find(({ ms }) => ms === choices.askBeforeMs) ?? ASK_BEFORE[0];
  return (
    <SettingsGroup title="Offer to join from">
      {calendars.length === 0 ? <SettingsRow logo="google" title="No calendar connected" value="Connect Google in Connected apps" /> : null}
      {calendars.map((email, at) => {
        const address = email.toLowerCase();
        const others = choices.off.filter((each) => each !== address);
        return (
          <SettingsRow
            key={address}
            logo="google"
            title={email}
            value="Calendar"
            control={
              <Switch
                value={!choices.off.includes(address)}
                onValueChange={(on) => onChange({ ...choices, off: on ? others : [...others, address] })}
                label={`Join meetings from ${email}`}
                testID={`meeting-join-calendar-${at}`}
              />
            }
          />
        );
      })}
      <SettingsRow
        icon="bell"
        title="Ask on the Mac"
        value={ask.label}
        control={
          <PickMenu
            label="Change"
            options={ASK_BEFORE}
            selected={ask.key}
            onPick={(key) => onChange({ ...choices, askBeforeMs: ASK_BEFORE.find((each) => each.key === key)!.ms })}
            accessibilityLabel="When the Mac app asks before a meeting"
            testID="meeting-join-ask"
          />
        }
      />
      {problem ? <RowProblem testID="meeting-join-unsaved">Couldn't save that. Check your connection and try again.</RowProblem> : null}
    </SettingsGroup>
  );
}
