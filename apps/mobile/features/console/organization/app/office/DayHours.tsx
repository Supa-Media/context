import { useRef, useState } from "react";
import { StyleSheet, View, type GestureResponderEvent, type LayoutChangeEvent } from "react-native";
import { FocusRing } from "../../../../design/components/FocusRing";
import { Text } from "../../../../design/components/Text";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { layout, leading, pointerType, radii, space, touchType } from "../../../../design/tokens";
import { clockWords } from "../../office/officeReplay";
import { counted } from "../readingWords";
import type { Replay } from "./officeTime";

const HOUR = 3_600_000;
/** The tallest hour. */
const TALL = 24;
/** Before the day is here its hours are flat, so nothing moves when they land. */
const WAITING: readonly number[] = Array<number>(24).fill(0);

/**
 * A day's hours, each as tall as it was busy. One slider, like the map's replay track: press or drag to go to an hour,
 * and with a keyboard or a screen reader an arrow moves an hour and Home and End go to the ends.
 */
export function DayHours({ replay, phone, every }: { replay: Replay; phone: boolean; every: number }) {
  const styles = useThemedStyles(makeStyles);
  const { span, t } = replay;
  const ready = replay.state === "ready";
  const hours = ready ? replay.hours : WAITING;
  const busiest = Math.max(1, ...hours);
  const at = ready ? Math.max(0, Math.min(hours.length - 1, Math.floor((t - span.from) / HOUR))) : -1;
  const [focused, setFocused] = useState(false);
  const said = ready ? `${clockWords(t)}, ${hours[at] === 0 ? "nothing happened" : counted(hours[at]!, "event")} this hour` : "";
  /** The day's tallest bar fills the track, which on a phone is a finger tall. */
  const tall = phone ? layout.minTouchTarget - space.x1 : TALL;
  const track = useRef<View>(null);
  const box = useRef({ left: 0, width: 1 });
  const measure = () => {
    const rect = (track.current as unknown as { getBoundingClientRect?: () => { left: number; width: number } } | null)?.getBoundingClientRect?.();
    if (rect !== undefined) box.current = { left: rect.left, width: Math.max(1, rect.width) };
    else track.current?.measureInWindow((left, _top, width) => void (box.current = { left, width: Math.max(1, width) }));
  };
  const go = (hour: number) => {
    const next = Math.max(0, Math.min(hours.length - 1, hour));
    if (ready && next !== at) replay.jump(span.from + next * HOUR);
  };
  const press = (event: GestureResponderEvent) => go(Math.floor(((event.nativeEvent.pageX - box.current.left) / box.current.width) * hours.length));
  const KEYS: Record<string, number> = { ArrowLeft: at - 1, ArrowDown: at - 1, ArrowRight: at + 1, ArrowUp: at + 1, Home: 0, End: hours.length - 1 };
  return (
    <View>
      <View
        ref={track}
        style={[styles.hours, styles.track, phone && styles.touch]}
        onLayout={(_: LayoutChangeEvent) => measure()}
        focusable={ready}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="Time of day"
        // The web reads only these; a phone reads them as its own.
        aria-disabled={!ready}
        aria-valuemin={0}
        aria-valuemax={hours.length - 1}
        aria-valuenow={Math.max(0, at)}
        aria-valuetext={said}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={({ nativeEvent }) => go(at + (nativeEvent.actionName === "increment" ? 1 : -1))}
        {...({
          onKeyDown: (event: { key: string; preventDefault?: () => void }) => {
            const next = KEYS[event.key];
            if (next === undefined) return;
            event.preventDefault?.();
            go(next);
          },
        } as object)}
        onStartShouldSetResponder={() => ready}
        onMoveShouldSetResponder={() => ready}
        onResponderGrant={(event) => {
          measure();
          press(event);
        }}
        onResponderMove={press}
        testID="org-replay-hours"
      >
        {hours.map((n, hour) => (
          <View key={hour} style={[styles.hour, styles.still]}>
            <View style={[styles.fill, hour <= at && styles.past, { height: n === 0 ? 1 : Math.max(2, Math.round((n / busiest) * tall)) }]} />
          </View>
        ))}
        <FocusRing visible={focused} radius={radii.xs} />
      </View>
      {/* A name for every few hours, as wide as they are, so it never has to fit under one. */}
      <View style={styles.hours} aria-hidden>
        {hours.filter((_, hour) => hour % every === 0).map((_, group) => (
          <Text key={group} style={[styles.name, phone && styles.touchName, { flex: Math.min(every, hours.length - group * every) }]} numberOfLines={1}>{hourWords(span.from + group * every * HOUR)}</Text>
        ))}
      </View>
    </View>
  );
}

/** "3 PM". */
const hourWords = (at: number): string => new Date(at).toLocaleTimeString("en-US", { hour: "numeric" });

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    hours: { flexDirection: "row" },
    track: { height: TALL + space.x2, alignItems: "flex-end", cursor: "pointer", outlineStyle: "none" } as object,
    touch: { height: layout.minTouchTarget },
    hour: { flex: 1, minWidth: 0, justifyContent: "flex-end", paddingHorizontal: 1 },
    /** The track takes every press. */
    still: { pointerEvents: "none" },
    fill: { backgroundColor: colors.lineStrong },
    past: { backgroundColor: colors.text2 },
    name: { minWidth: 0, fontSize: pointerType.meta, lineHeight: leading(pointerType.meta, 1.4), color: colors.muted },
    touchName: { fontSize: touchType.meta, lineHeight: leading(touchType.meta, 1.4) },
  });
