/** Types for `settingHabits.cjs`; see that file. */

type Call = (name: string, args: Record<string, unknown>) => Promise<any>;
type Done = { ok: true } | { ok: false; error: string };
type Setter = (call: Call, value: unknown) => Promise<Done> | Done | null;

export type SettingKey = "checkins" | "checkin_times" | "quiet_hours" | "pings" | "overnight" | "tidy";
export interface Habits {
  checkins: boolean | null;
  /** The times as the note keeps them, `10:00 AM, 2:00 PM, 6:00 PM`; the default when none were chosen. */
  checkinTimes: string | null;
  quietHours: string | null;
  pings: string | null;
  overnight: boolean | null;
  tidy: boolean | null;
}
export declare const SETTING_SETTERS: Readonly<Record<SettingKey, Setter>>;
export declare function onOff(value: unknown): boolean | null;
export declare function quietOff(value: unknown): boolean;
export declare function readFront(dispatch: Call, path: string): Promise<string | null>;
export declare function readHabits(call: Call): Promise<Habits>;
export declare function settingSet(call: Call, key: unknown, value: unknown): Promise<Done>;
