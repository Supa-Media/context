/**
 * The five bars that say a meeting is being heard. Flat and grey when nothing is listening, low and coloured in a quiet
 * room, moving with a voice; its fixed shape where nothing here can measure. The levels arrive ten times a second, so
 * this is the only thing that listens to them.
 */
import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { radii, useColors } from "@context/sdk/screens";
import type { MeetingsApp } from "../src/contract";
import { useMeetings } from "./useMeetingsApp";

/** How loud the microphone and the call are, from 0 to 1. Null is "nothing measures it", which is not a quiet room. */
export interface SoundLevel {
  readonly you: number | null;
  readonly call: number | null;
}
/** Hears each reading until the answer is called. `null` when nothing is listening. */
export type HearSound = (listener: (level: SoundLevel | null) => void) => () => void;

const SHAPE = [0.375, 0.8125, 0.5625, 1, 0.4375] as const;
const TALL = 16;
const OFF = 0.12;
const QUIET = 0.3;

const heightOf = (part: number, size: number, live: boolean, level: number | null) =>
  Math.max(2, Math.round(size * (!live ? OFF : level === null ? part : QUIET + (1 - QUIET) * Math.min(1, Math.max(0, level)) * part)));

export function SoundMeter({ app, hear, live, size = TALL, testID }: { app: MeetingsApp; hear: HearSound; live: boolean; /** The tallest bar. */ size?: number; testID?: string }) {
  const colors = useColors();
  // Where the call is not being recorded, a sound from it says nothing about this recording.
  const callHeard = useMeetings(app.state, (state) => state.notices().callAudio === null && state.notices().callAudioNote === null);
  const [level, setLevel] = useState<number | null>(null);
  useEffect(() => {
    if (!live) return setLevel(null);
    return hear((heard) => {
      const both = [heard?.you ?? null, callHeard ? (heard?.call ?? null) : null].filter((each) => each !== null);
      setLevel(both.length === 0 ? null : Math.max(...both));
    });
  }, [hear, live, callHeard]);
  const color = live ? colors.accent : colors.muted;
  return (
    <View style={[styles.bars, { height: size }]} aria-hidden testID={testID}>
      {SHAPE.map((part, at) => <View key={at} style={[styles.bar, { height: heightOf(part, size, live, level), backgroundColor: color, opacity: 1 }]} />)}
    </View>
  );
}

const styles = StyleSheet.create({
  bars: { flexDirection: "row", alignItems: "center", gap: 2.5 },
  bar: { width: 2.5, borderRadius: radii.pill },
});
