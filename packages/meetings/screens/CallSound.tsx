/**
 * The other side of the call is not being recorded, said where it cannot be missed, with the press that fixes it. People
 * recorded whole calls that held only their own voice and found out from the note.
 */
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { StatusWords, Text, TextLink, useThemedStyles, type Colors } from "@context/sdk/screens";
import type { MeetingsApp } from "../src/contract";
import { useMeetings } from "./useMeetingsApp";

/** The browser this is drawn in, on a computer. */
export interface ComputerBrowser {
  /** `Chrome`, `Arc`; null where it does not say. */
  readonly name: string | null;
  /** On a Mac, where the system has a permission of its own for recording a call. */
  readonly mac: boolean;
}

export interface CallSoundProps {
  readonly app: MeetingsApp;
  /** Null in the Mac app, on a phone and on a tablet. */
  readonly browser: ComputerBrowser | null;
  readonly onMacApp: () => void;
  readonly testID: string;
}

export function CallSound({ app, browser, onMacApp, testID }: CallSoundProps) {
  const styles = useThemedStyles(makeStyles);
  const live = useMeetings(app.state, (state) => state.live() !== null);
  const { callAudio, callAudioNote } = useMeetings(app.state, (state) => state.notices());
  const { capture } = useMeetings(app.state, (state) => state.device());
  const [asking, setAsking] = useState(false);
  if (!live) return null;

  // The browser's own prompt opens only from inside the press, so nothing is waited for before it.
  const share = () => {
    setAsking(true);
    void app.actions.shareCallAudio().finally(() => setAsking(false));
  };
  const shareLink = (label: string) => <TextLink label={asking ? "Waiting for the browser…" : label} onPress={share} disabled={asking} testID={`${testID}-share`} />;
  const macApp = <TextLink label="Mac app" onPress={onMacApp} testID={`${testID}-mac-app`} />;

  if (callAudio !== null) {
    return (
      <View style={styles.band} testID={testID}>
        <StatusWords tone="waiting">{callAudio}</StatusWords>
        {!capture.systemAudioNeedsPicker ? null : <Text variant="rowSub" style={styles.fix}>{shareLink("Share call audio")}{asking ? null : ", with system audio on."}</Text>}
        {!capture.systemAudioNeedsPicker || browser?.mac !== true ? null : browser.name === "Chrome" ? (
          <Text variant="rowSub" style={styles.fix} testID={`${testID}-mac`}>
            {"Already on? Allow Chrome in System Settings › Privacy & Security › Screen & System Audio Recording, or use the "}{macApp}.
          </Text>
        ) : (
          <Text variant="rowSub" style={styles.fix} testID={`${testID}-mac`}>
            {`Already on? Quit and reopen ${browser.name ?? "your browser"}, or record in Chrome or the `}{macApp}.
          </Text>
        )}
      </View>
    );
  }
  if (callAudioNote !== null) {
    return (
      <View style={styles.band} testID={`${testID}-note`}>
        <Text variant="rowSub" style={styles.fix}>{`${callAudioNote.message} `}{shareLink(callAudioNote.kind === "room" ? "Add call audio" : "Try again")}</Text>
      </View>
    );
  }
  // A browser that records a voice and can never be asked for a call's sound: Safari, or Firefox.
  if (browser === null || !capture.audio || capture.systemAudio) return null;
  return (
    <View style={styles.band} testID={`${testID}-cannot`}>
      <StatusWords tone="waiting">{`${browser.name ?? "This browser"} can't hear the call, only your voice.`}</StatusWords>
      <Text variant="rowSub" style={styles.fix}>{"Record calls in Chrome or the "}{macApp}.</Text>
    </View>
  );
}

const makeStyles = (colors: Colors) => StyleSheet.create({ band: { gap: 2 }, fix: { color: colors.muted } });
