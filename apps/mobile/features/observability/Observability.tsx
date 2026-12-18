import { useEffect, type ReactNode } from "react";
import { Platform } from "react-native";
import { usePathname } from "expo-router";
import { startActiveTime } from "./activeTime";
import { initObservability, trackActive, trackScreen } from "./client";
import { launchMs, noteLaunch } from "./vitals";

/** The longest the SDKs wait for an idle moment before starting anyway. */
export const OBSERVABILITY_IDLE_TIMEOUT_MS = 4000;

/**
 * When the telemetry SDKs start. With `EXPO_PUBLIC_CODE_SPLIT` off (the
 * default, and always on native) that is right away, as before. With it on (SUPA-224, S4), Sentry
 * and PostHog are fetched once the browser is idle after the first screen, so
 * their downloads do not compete with the chunks that draw it. Nothing is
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
  if (typeof requestIdleCallback === "function") {
    const handle = requestIdleCallback(start, { timeout: OBSERVABILITY_IDLE_TIMEOUT_MS });
    return () => cancelIdleCallback(handle);
  }
  // Safari has no requestIdleCallback: wait for a frame, then a macrotask.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const frame = requestAnimationFrame(() => {
    timer = setTimeout(start, 0);
  });
  return () => {
    cancelAnimationFrame(frame);
    if (timer !== undefined) clearTimeout(timer);
  };
}

/** Starts both pipelines, records sanitized Expo Router screen names, and counts time in use. */
export function Observability({ children }: { children: ReactNode }) {
  const pathname = usePathname();

  useEffect(() => {
    const cancelStart = scheduleObservabilityStart(() => void initObservability());
    // After the first frame, so the time is the time to something on screen.
    const frame = requestAnimationFrame(() => noteLaunch(launchMs()));
    const stop = startActiveTime(trackActive);
    return () => {
      cancelStart();
      cancelAnimationFrame(frame);
      stop();
    };
  }, []);

  useEffect(() => {
    trackScreen(pathname);
  }, [pathname]);

  return children;
}
