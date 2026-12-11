/**
 * A status group's word as status words (the UI/UX guide, sections 2 and 7, approved Dec 9, 2026: no pills, badges,
 * tinted tags or dots). Not started and No status read as quiet words; In progress is on track, a green pencil
 * underline; Done is plain grey; a word nobody has placed yet waits, an amber underline. Blue never means a status.
 *
 * Colour is never the only signal: the word is always there, and a board and a list also say the group in words
 * above it. `toneColor` stays for the group headings that are tinted with it.
 */

import type { StyleProp, ViewStyle } from "react-native";
import { StatusWords, type StatusTone as WordsTone } from "../../../design/components/StatusWords";
import type { Colors } from "../../../design/theme";
import { groupLabel } from "../listBlock/words";
import type { StatusGroup } from "./statuses";

export type StatusTone = StatusGroup | "unplaced";

/** A group onto status words' tone, the one mapping every status word on a folder page uses. */
export function groupWordsTone(tone: StatusTone): WordsTone {
  return tone === "not-started" ? "quiet" : tone === "in-progress" ? "ok" : tone === "done" ? "done" : "waiting";
}

export function StatusGroupWords({
  value,
  tone,
  style,
  testID,
}: {
  /** The status as written; `""` is No status. */
  value: string;
  tone: StatusTone;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const none = value === "";
  return (
    <StatusWords
      tone={none ? "quiet" : groupWordsTone(tone)}
      numberOfLines={1}
      {...(style === undefined ? {} : { style })}
      {...(testID === undefined ? {} : { testID })}
    >
      {none ? "No status" : groupLabel("status", value)}
    </StatusWords>
  );
}

/** What a group's heading is tinted with. */
export function toneColor(colors: Colors, tone: StatusTone): string {
  return tone === "not-started" ? colors.chromeMuted : tone === "in-progress" ? colors.ok : tone === "done" ? colors.muted : colors.statusWarn;
}
