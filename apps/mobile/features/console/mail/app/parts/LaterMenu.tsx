/** Later on an ask: the times it can come back at, and a box to pick another. */

import { useState } from "react";
import { StyleSheet, View } from "react-native";
import type { MenuItem } from "../../../files/menuItem";
import { Button } from "../../../../design/components/Button";
import { Text } from "../../../../design/components/Text";
import { TextLink } from "../../../../design/components/TextLink";
import { space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { backWords, fieldTime, laterTimes, type LaterPick } from "../data/later";
import { useMailLook } from "./look";
import { PICKS_TIME, TimeField } from "./TimeField";

/** `custom` has the menu's own calendar icon (`design/components/menuIcons.ts`). */
export type LaterItem = LaterPick | "later:back" | "custom";

/** Read as the menu opens, so its times are from then. */
export const laterItems = (off: boolean, now: number): MenuItem<LaterItem>[] => [
  ...(off ? [{ id: "later:back" as const, label: "Bring back now" }] : []),
  ...laterTimes(now).map(({ id, label }, at) => ({ id, label, separatorBefore: off && at === 0 })),
  ...(PICKS_TIME ? [{ id: "custom" as const, label: "Pick a time" }] : []),
];

/** When a press on one of them means, from the moment of the press; null brings it back. */
export const untilOf = (pick: Exclude<LaterItem, "custom">, now: number): number | null => laterTimes(now).find((each) => each.id === pick)?.until ?? (pick === "later:back" ? null : now + 60 * 60 * 1000);

/** On a topic's box. */
export const REMIND = "Set reminder";
const WHEN = "When should it come back?";
const YEAR = 365 * 24 * 60 * 60 * 1000;

export function WhenBox({ back, lead = true, go = "Move to Later", clock, onPick, onNotNow }: { /** When it is back as it stands, for one put off already. */ back: string | null; /** Its button is the solid one; a chat has New topic for that. */ lead?: boolean; /** What its button says. A topic stays in Open, so there it is not moved. */ go?: string; clock: () => number; onPick: (until: number) => void; onNotNow: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const now = clock();
  const [value, setValue] = useState(() => fieldTime(back !== null ? Date.parse(back) : laterTimes(now).find((each) => each.id === "later:tomorrow")!.until));
  // The row over it says this one already.
  const said = back === null ? null : fieldTime(Date.parse(back));
  const until = Date.parse(value);
  const fits = Number.isFinite(until) && until > now && until < now + YEAR;
  const pick = () => fits && onPick(until);
  return (
    <View style={styles.box} {...escapes(onNotNow)}>
      <Text style={[styles.label, { fontSize: look.sub }]}>{WHEN}</Text>
      <TimeField value={value} min={fieldTime(now)} label={WHEN} onChange={setValue} onSubmit={pick} />
      {value === said ? null : <Text role="status" style={[styles.says, { fontSize: look.meta }]}>{fits ? backWords(new Date(until).toISOString(), now) : "Pick a time from now to a year on."}</Text>}
      <View style={styles.row}>
        <Button kind={lead ? "primary" : "quiet"} size={look.compact ? "lg" : "md"} label={back === null ? go : "Change time"} disabled={!fits} onPress={pick} testID="agent-mail-ask-later" />
        <TextLink label="Not now" onPress={onNotNow} testID="agent-mail-ask-not-now" />
      </View>
    </View>
  );
}

/** Escape from anywhere in the box closes it alone: the page's own leaves one that was handled (`data/useEscape.ts`). A browser key, which React Native's types don't know. */
const escapes = (close: () => void) =>
  ({
    onKeyDown: (event: { key: string; preventDefault(): void }) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      close();
    },
  }) as object;

const makeStyles = (colors: Colors) => StyleSheet.create({ box: { display: "contents" }, label: { color: colors.text, fontWeight: "600" }, says: { color: colors.muted }, row: { flexDirection: "row", alignItems: "center", gap: space.x4 } });
