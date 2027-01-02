import { watchPerformance, watchPageRoot } from "./timing/pagePerformance";
import { useEffect, useState, type ReactNode } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { usePathname } from "expo-router";
import { whenIdle } from "../app/whenIdle";
import { startActiveTime } from "./activeTime";
import { TOUCH_EVENT, VISIT_EVENT } from "@context/shared";
import { initObservability, trackActive, trackEvent, trackScreen } from "./client";
import { MCP_ENDPOINT } from "../console/placeholderData";
import { watchHidden } from "./timing/queue";
import { watchStalls } from "./timing/stalls";
import { timeRequests } from "./timing/requests";
import { pageOpened, TOUCHES, watchPresses } from "./timing/screens";
import { onFirstTouch, visitSource } from "./visit";
import { launchMs, noteLaunch } from "./vitals";

/** The longest the SDKs wait for an idle moment before starting anyway. */
export const OBSERVABILITY_IDLE_TIMEOUT_MS = 4000;

/**
 * When the telemetry SDKs start. With `EXPO_PUBLIC_CODE_SPLIT` off (the
 * default, and always on native) that is right away, as before. With it on
 * (SUPA-224, S4), Sentry and PostHog are fetched once the browser is idle
 * after the first screen (`../app/whenIdle`), so their downloads do not
 * compete with the chunks that draw it. Nothing is
 * lost meanwhile: errors, screens and events queue in `./client` until the
 * SDKs are ready. Answers the cancel.
 */
export function scheduleObservabilityStart(
  start: () => void,
  codeSplit: boolean = Platform.OS === "web" && process.env.EXPO_PUBLIC_CODE_SPLIT === "1",
): () => void {
  if (!codeSplit) {
    start();
    return () => {};
  }
  return whenIdle(start, OBSERVABILITY_IDLE_TIMEOUT_MS);
}

/** Starts both pipelines, records sanitized Expo Router screen names, counts time in use, and says where a web visit came from. */
export function Observability({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  // Before the first screen draws, so its first calls are timed too (docs/decisions/observability/app-timings.md).
  useState(() => {
    watchHidden();
    timeRequests(MCP_ENDPOINT);
    return null;
  });

  useEffect(() => {
    const cancelStart = scheduleObservabilityStart(() => void initObservability());
    // After the first frame, so the time is the time to something on screen.
    const frame = requestAnimationFrame(() => noteLaunch(launchMs()));
    const stop = startActiveTime(trackActive);
    const source = visitSource();
    if (source !== null) trackEvent(VISIT_EVENT, { source });
    const stopPresses = watchPresses();
    const stopPerformance = watchPerformance();
    const stopStalls = Platform.OS === "web" ? undefined : watchStalls();
    const stopTouch = onFirstTouch(() => trackEvent(TOUCH_EVENT));
    return () => {
      cancelStart();
      cancelAnimationFrame(frame);
      stop();
      stopTouch();
      stopPresses();
      stopPerformance();
      stopStalls?.();
    };
  }, []);

  useEffect(() => {
    trackScreen(pathname);
    pageOpened(pathname);
    if (Platform.OS === "web") return watchPageRoot(pathname);
    return undefined;
  }, [pathname]);

  if (Platform.OS === "web") return children;
  // There is no page to listen on in the phone apps, so presses are heard here (`timing/screens.ts`).
  return (
    <View style={styles.app} collapsable={false} {...TOUCHES}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({ app: { flex: 1 } });
