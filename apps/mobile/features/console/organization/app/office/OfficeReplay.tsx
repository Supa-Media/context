import { StyleSheet, View } from "react-native";
import { Button } from "../../../../design/components/Button";
import { Loading } from "../../../../design/components/Loading";
import { Text } from "../../../../design/components/Text";
import { ViewSwitch } from "../../../../design/components/ViewSwitch";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { layout, leading, pointerType, space, touchType } from "../../../../design/tokens";
import { clockWords } from "../../office/officeReplay";
import { DayHours } from "./DayHours";
import type { Replay } from "./officeTime";

/** With less room than this the hours go on a line of their own. */
const ONE_LINE = 760;

/**
 * Under the floor: whether the office is live or a day played again, and for a day, which one, Play, and its hours.
 * `flying` is whether envelopes are drawn here: not on a phone, nor for somebody who asked for less motion.
 */
export function OfficeReplay({ replay, phone, foot, wide, flying }: { replay: Replay; phone: boolean; /** What floats over its foot. */ foot: number; wide: number; flying: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const { on, state } = replay;
  const narrow = phone || wide < ONE_LINE;
  const size = phone ? "md" : "sm";
  const touch = phone ? { minOptionHeight: layout.minTouchTarget, labelSize: touchType.ui } : {};
  const words = [styles.words, phone && styles.touchWords];
  const play = (
    <View key="play" style={[styles.group, !narrow && styles.play]}>
      {state === "failed" ? (
        <Button label="Try again" size={size} onPress={replay.again} testID="org-replay-again" />
      ) : (
        <Button label={replay.playing ? "Pause" : replay.ended ? "Play again" : "Play"} size={size} onPress={replay.toggle} disabled={state !== "ready"} testID="org-replay-play" />
      )}
      {state === "loading" ? (
        <Loading words="Loading the day" wordless style={[styles.clockBox, styles.waits]} testID="org-replay-loading" />
      ) : (
        <Text style={[styles.clock, styles.clockBox, phone && styles.touchClock]} testID="org-replay-clock">{state === "ready" ? clockWords(replay.t) : ""}</Text>
      )}
    </View>
  );
  const day = (
    <View key="day" style={styles.group}>
      <Button label="Earlier" size={size} onPress={() => replay.earlier?.()} disabled={replay.earlier === null} testID="org-replay-earlier" />
      <Text style={[styles.day, phone && styles.touchClock]} testID="org-replay-day">{replay.said}</Text>
      <Button label="Later" size={size} onPress={() => replay.later?.()} disabled={replay.later === null} testID="org-replay-later" />
    </View>
  );
  return (
    <View style={[styles.bar, phone && styles.phone, foot > 0 && { paddingBottom: foot }]} testID="org-office-time">
      <View style={[styles.row, narrow && styles.wraps]}>
        <ViewSwitch
          options={[{ value: "live", label: "Live" }, { value: "replay", label: "Replay" }]}
          value={on ? "replay" : "live"}
          onChange={(value) => replay.setOn(value === "replay")}
          label="Show the office"
          testID="org-office-mode"
          optionTestID={(value) => `org-office-${value}`}
          {...touch}
        />
        {on ? (
          <>
            {phone ? [play, day] : [day, play]}
            <View style={[styles.time, narrow && styles.wide]}>
              <DayHours replay={replay} phone={phone} every={narrow ? 6 : 3} />
            </View>
          </>
        ) : flying ? (
          <Text style={words} numberOfLines={1}>Each envelope is a message, shown a minute after it was sent.</Text>
        ) : null}
      </View>
      {on ? <Text style={words} role={state === "failed" ? "alert" : undefined} testID="org-replay-said">{saidOf(replay)}</Text> : null}
    </View>
  );
}

/** What the desks show, since the list, the panel and the numbers around them stay today's. */
function saidOf({ state, truncated }: Replay): string {
  if (state === "failed") return "Couldn’t load this. Desks are live.";
  if (state === "loading") return "Desks are live until it loads.";
  return truncated ? "Too much happened to play it all, so the end is missing." : "Desks show this time. Everything else is live.";
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    bar: { minHeight: 56, justifyContent: "center", gap: space.x1, paddingHorizontal: space.x5, paddingVertical: space.x2, borderTopWidth: 1, borderTopColor: colors.line },
    phone: { paddingHorizontal: space.x4 },
    row: { flexDirection: "row", alignItems: "center", gap: space.x5 },
    wraps: { flexWrap: "wrap", rowGap: space.x2 },
    words: { flexShrink: 1, fontSize: pointerType.meta, lineHeight: leading(pointerType.meta, 1.5), color: colors.muted },
    touchWords: { fontSize: touchType.meta, lineHeight: leading(touchType.meta, 1.5) },
    group: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    /** As wide with one button as with another, so the hours keep their place. */
    play: { minWidth: 164 },
    day: { minWidth: 96, textAlign: "center", fontSize: pointerType.ui, lineHeight: leading(pointerType.ui, 1.4), fontWeight: "600", color: colors.text },
    clockBox: { minWidth: 72 },
    waits: { minHeight: 0, padding: 0, paddingVertical: 0, height: 20, justifyContent: "center" },
    clock: { fontSize: pointerType.ui, lineHeight: leading(pointerType.ui, 1.4), color: colors.text2, fontVariant: ["tabular-nums"] },
    touchClock: { fontSize: touchType.ui, lineHeight: leading(touchType.ui, 1.4) },
    time: { flex: 1, minWidth: 0 },
    wide: { flexBasis: "100%" },
  });
