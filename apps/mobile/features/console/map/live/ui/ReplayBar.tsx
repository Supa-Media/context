import { useRef, useState } from "react";
import { Pressable, StyleSheet, View, type GestureResponderEvent } from "react-native";
import { isolateForDisplay } from "@context/shared/src/displayText.cjs";
import { Text } from "../../../../design/components/Text";
import { fonts, space, pointerType } from "../../../../design/tokens";
import { useColors, useScheme, useThemedStyles, type Colors } from "../../../../design/theme";
import { darkMapColors, lightMapColors } from "../../../../design/tokens/colors";
import type { MapPageState } from "../hooks/useMapPage";
import { REPLAY_LENGTHS, clockText, dayText, fractionOf, lengthLabel, lengthSpoken, placeMoments, replayTicks, type ReplayState } from "../replayClock";
import { RoundButton } from "./controls";
import { radii } from "../../../../design/tokens/radii";

/** How far apart two moment labels in one row sit, as a share of the bar: about one label's width. */
const MOMENT_GAP = 0.3;

/**
 * The replay bar: play and pause, how long the whole replay takes, the clock,
 * and the stretch as a track — taller bars where more happened, the marked
 * moments above it, the hours (or days, or dates) below, and a playhead to
 * drag. The track is a slider to a keyboard and a screen reader: arrows step,
 * Shift steps further, Home and End go to the ends.
 */
export function ReplayBar({ page, compact = false, docked = false }: { page: MapPageState; compact?: boolean; docked?: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const replay = page.replay;
  if (replay === null) {
    return (
      <View style={[styles.bar, compact && styles.barCompact, docked && styles.barDocked]} testID="map-replay-bar">
        <Text variant="meta">{page.historyLoading ? "Gathering what happened…" : ""}</Text>
      </View>
    );
  }
  // A phone stacks it: the controls and the clock in one row, the track the full width under them.
  return (
    <View style={[styles.bar, compact && styles.barCompact, docked && styles.barDocked]} testID="map-replay-bar">
      <View style={compact ? styles.headRow : styles.headColumn}>
      <View style={[styles.controls, compact && styles.controlsRow]}>
        <RoundButton
          icon={replay.playing ? "pause" : "play"}
          label={replay.playing ? "Pause the replay" : "Play the replay"}
          filled
          size={compact ? 34 : 38}
          onPress={() => page.dispatch({ type: "toggle" })}
          testID="map-replay-play"
        />
        <View style={styles.takes}>
          <Text style={styles.takesLabel}>{compact ? "Takes" : "Replay takes"}</Text>
          <View style={styles.speeds} accessibilityRole="radiogroup" accessibilityLabel="Replay takes">
            {REPLAY_LENGTHS.map((length) => (
              <Pressable
                key={length}
                onPress={() => page.dispatch({ type: "length", length })}
                accessibilityRole="radio"
                accessibilityState={{ checked: replay.length === length }}
                aria-checked={replay.length === length}
                accessibilityLabel={`Replay takes ${lengthSpoken(length)}`}
                style={[styles.speed, replay.length === length && styles.speedOn]}
                testID={`map-replay-length-${length}`}
              >
                <Text style={[styles.speedText, replay.length === length && styles.speedTextOn]}>{lengthLabel(length)}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      </View>
      <View style={[styles.time, compact && styles.timeCompact]}>
        <Text style={[styles.clock, compact && styles.clockCompact]} testID="map-replay-clock">
          {clockText(replay.at)}
        </Text>
        <Text style={styles.day} numberOfLines={1}>
          {dayText(replay.at, replay.to)}
        </Text>
      </View>
      </View>
      <Track page={page} replay={replay} compact={compact} />
    </View>
  );
}

function Track({ page, replay, compact }: { page: MapPageState; replay: ReplayState; compact: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const map = useScheme() === "dark" ? darkMapColors : lightMapColors;
  const ref = useRef<View>(null);
  const max = Math.max(1, ...page.bars);
  const box = useRef({ x: 0, width: 1 });
  // A moment's label is no wider than the room `placeMoments` leaves it, or it runs into the next.
  const [trackWidth, setTrackWidth] = useState(0);
  const labelWidth = trackWidth > 0 ? Math.max(40, Math.min(170, trackWidth * MOMENT_GAP - 12)) : 170;
  const head = fractionOf(replay.at, replay.from, replay.to);
  // A phone's narrow bar names every other tick.
  const ticks = replayTicks(replay.from, replay.to).filter((_, i) => !compact || i % 2 === 0);

  const measure = () => {
    const node = ref.current as unknown as { getBoundingClientRect?: () => { left: number; width: number } } | null;
    const rect = node?.getBoundingClientRect?.();
    if (rect) box.current = { x: rect.left, width: Math.max(1, rect.width) };
  };
  const seekTo = (event: GestureResponderEvent) => {
    const x = event.nativeEvent.pageX - box.current.x;
    const frac = Math.max(0, Math.min(1, x / box.current.width));
    page.dispatch({ type: "scrub", at: replay.from + frac * (replay.to - replay.from) });
  };

  return (
    <View
      ref={ref}
      style={[styles.track, compact && styles.trackCompact]}
      onLayout={(e) => {
        box.current = { x: box.current.x, width: Math.max(1, e.nativeEvent.layout.width) };
        setTrackWidth(e.nativeEvent.layout.width);
        measure();
      }}
      focusable
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel="Replay position"
      accessibilityValue={{ min: 0, max: 100, now: Math.round(head * 100), text: `${clockText(replay.at)}, ${dayText(replay.at, replay.to)}` }}
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={(e) => page.dispatch({ type: "key", key: e.nativeEvent.actionName === "increment" ? "ArrowRight" : "ArrowLeft" })}
      {...({
        onKeyDown: (e: { key: string; shiftKey?: boolean; preventDefault?: () => void }) => {
          if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) {
            e.preventDefault?.();
            page.dispatch({ type: "key", key: e.key, shift: !!e.shiftKey });
          } else if (e.key === " " || e.key === "Enter") {
            e.preventDefault?.();
            page.dispatch({ type: "toggle" });
          }
        },
      } as object)}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderGrant={(e) => {
        measure();
        seekTo(e);
      }}
      onResponderMove={seekTo}
      testID="map-replay-track"
    >
      {compact ? null : (
        <View style={styles.moments} pointerEvents="box-none">
          {placeMoments(page.moments, replay.from, replay.to, MOMENT_GAP).map((m, i) => (
            <Pressable
              key={`${m.at}-${i}`}
              onPress={() => page.dispatch({ type: "scrub", at: m.at })}
              accessibilityRole="button"
              accessibilityLabel={`Jump to ${m.label}, ${clockText(m.at)}`}
              style={[
                styles.moment,
                m.frac > 1 - MOMENT_GAP
                  ? { right: `${(1 - m.frac) * 100}%`, flexDirection: "row-reverse", transform: [{ translateX: 4 }] }
                  : { left: `${m.frac * 100}%` },
                { top: m.row === 1 ? 15 : 0 },
              ]}
              testID="map-replay-moment"
            >
              <View style={[styles.momentDot, { backgroundColor: map.ink }]} />
              <Text style={[styles.momentText, { maxWidth: labelWidth }]} numberOfLines={1}>
                {isolateForDisplay(m.label)}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
      <View style={[styles.bars, compact && styles.barsCompact]} pointerEvents="none">
        {page.bars.map((count, i) => {
          const past = (i + 0.5) / page.bars.length <= head;
          return (
            <View
              key={i}
              style={[
                styles.histBar,
                { height: `${Math.max(6, (count / max) * 100)}%`, backgroundColor: past ? colors.text2 : colors.muted, opacity: past ? 1 : 0.45 },
              ]}
            />
          );
        })}
      </View>
      <View style={[styles.head, compact && styles.headCompact, { left: `${head * 100}%` }]} pointerEvents="none" testID="map-replay-head">
        <View style={styles.knob} />
      </View>
      <View style={styles.ticks} pointerEvents="none">
        {ticks.map((tick) => (
          <Text key={tick.at} style={[styles.tick, { left: `${tick.frac * 100}%` }]}>
            {tick.label}
          </Text>
        ))}
      </View>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    bar: {
      height: 104,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.lineStrong,
      flexDirection: "row",
      alignItems: "center",
      gap: 18,
      paddingHorizontal: 20,
      backgroundColor: colors.pageSurface,
    },
    // Inside the desktop map's dock (`MapDock`), which draws the edge and the ground.
    barDocked: { height: 96, borderTopWidth: 0, paddingHorizontal: space.x3, backgroundColor: "transparent" },
    barCompact: {
      height: undefined,
      flexDirection: "column",
      alignItems: "stretch",
      gap: space.x2,
      paddingHorizontal: 0,
      borderTopWidth: 0,
      backgroundColor: "transparent",
    },
    headColumn: { flexDirection: "row", alignItems: "center", gap: 18 },
    headRow: { flexDirection: "row", alignItems: "center", gap: space.x3 },
    controlsRow: { flexDirection: "row" },
    controls: { alignItems: "center", gap: space.x2 },
    takes: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    takesLabel: { fontFamily: fonts.body, fontSize: pointerType.label, color: colors.chromeMuted },
    speeds: { flexDirection: "row", borderWidth: StyleSheet.hairlineWidth, borderColor: colors.lineStrong, borderRadius: radii.sm, overflow: "hidden" },
    speed: { paddingHorizontal: 7, paddingVertical: 3 },
    speedOn: { backgroundColor: colors.text },
    speedText: { fontFamily: fonts.body, fontSize: pointerType.label, fontWeight: "600", color: colors.text2 },
    speedTextOn: { color: colors.pageSurface },
    time: { width: 112 },
    timeCompact: { width: undefined, flex: 1 },
    clock: { fontFamily: fonts.body, fontSize: pointerType.h2, fontWeight: "600", color: colors.text, fontVariant: ["tabular-nums"] },
    clockCompact: { fontSize: pointerType.h3 },
    day: { fontFamily: fonts.body, fontSize: pointerType.label, color: colors.chromeMuted },
    track: { flex: 1, height: 92, position: "relative", cursor: "pointer" } as object,
    // Not `flex: 0`: in the stacked column that is a zero basis, and the track collapsed under its ticks.
    trackCompact: { flexGrow: 0, flexShrink: 0, flexBasis: "auto", height: 56 },
    moments: { position: "absolute", left: 0, right: 0, top: 0, height: 30 },
    moment: { position: "absolute", flexDirection: "row", alignItems: "center", gap: 4, transform: [{ translateX: -4 }] },
    momentDot: { width: 6, height: 6, borderRadius: 3 },
    momentText: { maxWidth: 170, fontFamily: fonts.body, fontSize: pointerType.label, fontWeight: "600", color: colors.text2 },
    bars: { position: "absolute", left: 0, right: 0, top: 34, height: 38, flexDirection: "row", alignItems: "flex-end", gap: 2 },
    barsCompact: { top: 8, height: 32 },
    histBar: { flex: 1, borderTopLeftRadius: 2, borderTopRightRadius: 2 },
    head: { position: "absolute", top: 28, height: 44, width: 2, marginLeft: -1, backgroundColor: colors.text, borderRadius: 1 },
    headCompact: { top: 2, height: 40 },
    knob: {
      position: "absolute",
      left: -5,
      top: -6,
      width: 12,
      height: 12,
      borderRadius: radii.sm,
      backgroundColor: colors.text,
      borderWidth: 3,
      borderColor: colors.pageSurface,
    },
    ticks: { position: "absolute", left: 0, right: 0, bottom: 0, height: 14 },
    tick: { position: "absolute", fontFamily: fonts.body, fontSize: pointerType.label, color: colors.chromeMuted, transform: [{ translateX: -10 }] },
  });
