import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Id } from "@context/convex/_generated/dataModel";

import { ChoiceGroup, TextField } from "../../../design/components/Input";
import { Switch } from "../../../design/components/Switch";
import { useConsoleGrant } from "../../../agent/useConsoleGrant";
import { MCP_ENDPOINT } from "../../placeholderData";
import { gatewaySource, type TexPageSource } from "../../../tex/page/texPageSource";
import type { HabitKey, PingLevel, TexHabits as Habits } from "../../../tex/page/texPageTypes";
import { RowButton, RowButtons, RowDetail, RowNote, RowProblem, SettingsGroup, SettingsRow } from "../rows/SettingsRow";
import type { SettingsIconName } from "../rows/settingsDrawings";
import { CheckInTimes, quietWords, timesLine } from "./CheckInTimes";

/**
 * Check-ins, when they come, quiet hours and the overnight jobs, on Tex's page (Dev2, 2026-11-13: the settings
 * Tex changes by text get switches in the app too). Each row writes the same
 * note a text does, through the Tex page's `setting.set`
 * (Tex's `gateway/agent/settingsTools.js` `settingSet`), so the app and the
 * chat can't disagree. Personal only: these are the person's own Tex.
 */

export const PING_OPTIONS: ReadonlyArray<{ value: PingLevel; label: string; detail: string }> = [
  { value: "emergencies", label: "Emergencies only", detail: "Only what can't wait" },
  { value: "strict", label: "Important only", detail: "Emergencies and what you asked to hear" },
  { value: "relaxed", label: "Anything useful", detail: "Whatever they think you'd want" },
  { value: "off", label: "Off", detail: "None" },
];

const pingLabel = (level: PingLevel | null) => PING_OPTIONS.find((option) => option.value === level)?.label ?? "Unknown";

type Field = keyof Habits;
/** Every `setting` switch the gateway has, and the field it reads back as; a test holds the keys to `TEX_SETTINGS`. */
export const FIELD_OF: Record<HabitKey, Field> = { checkins: "checkins", checkin_times: "checkinTimes", quiet_hours: "quietHours", pings: "pings", overnight: "overnight", tidy: "tidy" };

/** Stands in for the gateway in `/e2e-fixture?screen=settings`, so the page can be drawn with nothing behind it. */
export const TexSourceOverride = createContext<TexPageSource | null>(null);

/** The signed-in person's own Tex, read and written through the gateway. */
function useTexSource(workspaceId: string, handle: string): TexPageSource {
  const stand = useContext(TexSourceOverride);
  const mint = useConsoleGrant();
  const minting = useRef(mint);
  minting.current = mint;
  const gateway = useMemo(() => {
    const token = async (refresh: boolean | { rejected: string }) => (await minting.current({ workspaceId: workspaceId as Id<"workspaces"> }, refresh)).accessToken;
    return gatewaySource({ endpoint: MCP_ENDPOINT, handle, token });
  }, [handle, workspaceId]);
  return stand ?? gateway;
}

/** The Check-in times page, which Tex's page opens and closes (`TexPanel`): both keep their identity between renders. */
export interface TimesPage {
  onTimes: boolean;
  openTimes: () => void;
  closeTimes: () => void;
}

export function TexHabitsLive({ workspaceId, handle, ...page }: { workspaceId: string; handle: string } & TimesPage) {
  return <TexHabitsFrom source={useTexSource(workspaceId, handle)} {...page} />;
}

/** Reads only the quiet hours, for Tex's row on the settings home. Draws nothing; an unread value stays unsaid. */
export function QuietHoursSource({
  workspaceId,
  handle,
  onQuietHours,
}: {
  workspaceId: string;
  handle: string;
  onQuietHours: (hours: string | null) => void;
}) {
  const source = useTexSource(workspaceId, handle);
  useEffect(() => {
    let gone = false;
    void source.list("me", "settings").then(
      (read) => {
        if (!gone && read.kind === "ok") onQuietHours(read.value.habits?.quietHours ?? null);
      },
      () => {},
    );
    return () => {
      gone = true;
    };
  }, [source, onQuietHours]);
  return null;
}

/** Reads the person's own chat's settings from `source` and sends each change back; a refused change is put back. */
export function TexHabitsFrom({ source, ...page }: { source: TexPageSource } & TimesPage) {
  // One change at a time, in the order they were made: each rewrites the same note, and two at once could leave the older.
  const sending = useRef<Promise<unknown>>(Promise.resolve());
  const [habits, setHabits] = useState<Habits | null | "failed">(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let gone = false;
    void source.list("me", "settings").then((read) => {
      if (gone) return;
      setHabits(read.kind === "ok" && read.value.habits ? read.value.habits : "failed");
    });
    return () => {
      gone = true;
    };
  }, [source]);

  if (habits === null || habits === "failed") {
    return (
      <SettingsGroup title="When Tex texts you">
        <SettingsRow
          icon="sun"
          title="Check-ins and quiet hours"
          value={habits === null ? "Loading" : "Couldn't read these. Try again in a minute."}
          wrap
          testID={habits === null ? "tex-habits-loading" : "tex-habits-failed"}
        />
      </SettingsGroup>
    );
  }

  const set = async (key: HabitKey, value: boolean | string) => {
    const field = FIELD_OF[key];
    const before = habits[field];
    setProblem(null);
    setHabits({ ...habits, [field]: key === "quiet_hours" && value === "off" ? "" : value } as Habits);
    const turn = sending.current.then(() => source.act("me", { type: "setting.set", key, value }));
    sending.current = turn.catch(() => undefined);
    const answer = await turn;
    if (answer.ok) return;
    setHabits((now) => (now && now !== "failed" ? ({ ...now, [field]: before } as Habits) : now));
    setProblem(key === "quiet_hours" && answer.error === "invalid" ? 'Tex couldn\'t read that time. Try "11 pm to 7 am".' : "Not saved. Try again.");
  };
  return <TexHabitsView habits={habits} problem={problem} onSet={(key, value) => void set(key, value)} {...page} />;
}

/** What the page draws, with no client behind it. */
export function TexHabitsView({
  habits,
  problem,
  onSet,
  onTimes,
  openTimes,
  closeTimes,
}: {
  habits: Habits;
  problem: string | null;
  onSet: (key: HabitKey, value: boolean | string) => void;
} & TimesPage) {
  const [open, setOpen] = useState<"quiet" | "pings" | null>(null);
  const [quiet, setQuiet] = useState(habits.quietHours ?? "");
  const toggle = (which: "quiet" | "pings") => setOpen((now) => (now === which ? null : which));
  if (onTimes) return <CheckInTimes habits={habits} problem={problem} onTimes={(words) => onSet("checkin_times", words)} onBack={closeTimes} />;

  const hours = quietWords(habits);
  const off = habits.checkins === false;
  const timesValue = habits.checkinTimes === null ? "Couldn't read this one" : off ? "Kept, not used while check-ins are off" : timesLine(habits);
  return (
    <>
      <SettingsGroup title="When Tex texts you" testID="tex-habits">
        <SwitchRow icon="sun" title="Check-ins" value={habits.checkins} onChange={(on) => onSet("checkins", on)} id="checkins" />
        <SettingsRow
          icon="clock"
          title="Check-in times"
          value={timesValue}
          wrap
          idle={off}
          valueTestID="tex-habit-times-value"
          control={<RowButton label="Change" accessibilityLabel="Change check-in times" disabled={off || habits.checkinTimes === null} onPress={openTimes} testID="tex-habit-times-change" />}
        />
        {hours === null ? null : (
          <RowDetail attached>
            <RowNote small testID="tex-habit-times-held">{`Quiet hours are ${hours.hours}. A check-in that falls inside them is held and sent at ${hours.ends}.`}</RowNote>
          </RowDetail>
        )}
        <SettingsRow
          icon="moon"
          title="Quiet hours"
          value={habits.quietHours ? (hours?.hours ?? habits.quietHours) : habits.quietHours === null ? "Unknown" : "None"}
          valueTestID="tex-habit-quiet-value"
          control={<RowButton label={open === "quiet" ? "Close" : "Change"} accessibilityLabel="Change quiet hours" expanded={open === "quiet"} onPress={() => toggle("quiet")} testID="tex-habit-quiet-change" />}
        />
        {open === "quiet" ? (
          <RowDetail>
            <TextField label="Quiet from" value={quiet} onChangeText={setQuiet} placeholder="11 pm to 7 am" testID="tex-habit-quiet-field" />
            <RowButtons>
              <RowButton
                label="Save"
                disabled={quiet.trim() === ""}
                onPress={() => {
                  onSet("quiet_hours", quiet.trim());
                  setOpen(null);
                }}
                testID="tex-habit-quiet-save"
              />
              {habits.quietHours ? (
                <RowButton
                  label="Turn off"
                  onPress={() => {
                    onSet("quiet_hours", "off");
                    setQuiet("");
                    setOpen(null);
                  }}
                  testID="tex-habit-quiet-off"
                />
              ) : null}
            </RowButtons>
          </RowDetail>
        ) : null}
        <SettingsRow
          icon="bell"
          title="Texts from your other AIs"
          value={pingLabel(habits.pings)}
          valueTestID="tex-habit-pings-value"
          control={<RowButton label={open === "pings" ? "Close" : "Change"} accessibilityLabel="Change texts from your other AIs" expanded={open === "pings"} onPress={() => toggle("pings")} testID="tex-habit-pings-change" />}
        />
        {open === "pings" ? (
          <RowDetail>
            <ChoiceGroup
              label="Let them text you"
              options={PING_OPTIONS}
              value={habits.pings}
              onChange={(level) => {
                onSet("pings", level);
                setOpen(null);
              }}
              testID="tex-habit-pings"
            />
          </RowDetail>
        ) : null}
      </SettingsGroup>
      <SettingsGroup title="Overnight">
        <SwitchRow icon="person" title="Update About me" line="From what you texted" value={habits.overnight} onChange={(on) => onSet("overnight", on)} id="overnight" />
        <SwitchRow icon="folder" title="Tidy my notes" line="Once a day, can be undone" value={habits.tidy} onChange={(on) => onSet("tidy", on)} id="tidy" />
        {problem ? <RowProblem testID="tex-habits-unsaved">{problem}</RowProblem> : null}
      </SettingsGroup>
    </>
  );
}

function SwitchRow({
  icon,
  title,
  line,
  value,
  onChange,
  id,
}: {
  icon: SettingsIconName;
  title: string;
  /** What the switch does now, where its name isn't enough. */
  line?: string;
  value: boolean | null;
  onChange: (on: boolean) => void;
  id: string;
}) {
  return (
    <SettingsRow
      icon={icon}
      title={title}
      value={value === null ? "Couldn't read this one" : line}
      control={value === null ? null : <Switch value={value} label={title} onValueChange={onChange} testID={`tex-habit-${id}`} />}
    />
  );
}
