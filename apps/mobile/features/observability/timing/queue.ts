import { AppState, Platform } from "react-native";
import { preferences } from "../preferences";
import { vitalPlatform } from "../vitals";

/**
 * How long people wait in the app, held until `useSendTimings` hands them to the gateway
 * (docs/decisions/observability/app-timings.md).
 *
 * A timing is a kind, a fixed name, how it ended and milliseconds: never an address, a title, a workspace or an
 * account. Governed by the Crash reports switch, as the app's vitals are: off, nothing is kept.
 */
export type TimingKind = "launch" | "open" | "wait" | "call" | "convex";
/** `stopped`: the app gave up waiting. `left`: the person went elsewhere first. */
export type TimingEnd = "ok" | "failed" | "stopped" | "left";

export interface Timing {
  kind: TimingKind;
  name: string;
  end: TimingEnd;
  ms: number;
  /** A page only: from its first part arriving to its last. */
  gap?: number;
}

/** What one device holds while nothing can be sent; past it, new timings are dropped. */
export const MAX_HELD = 400;
const MAX_MS = 600_000;

const queue: Timing[] = [];
let hiddenAt = -1;
let watching = false;

/** Milliseconds on a clock that never jumps. In a browser, 0 is when the page was asked for. */
export function now(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now();
}

function isHidden(): boolean {
  if (Platform.OS === "web") return typeof document !== "undefined" && document.visibilityState === "hidden";
  return AppState.currentState !== "active";
}

/** Remembers when the app was last out of sight: a clock run in the background measures the pocket, not the app. */
export function watchHidden(): void {
  if (watching) return;
  watching = true;
  const note = () => {
    hiddenAt = now();
  };
  if (Platform.OS === "web") {
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", note);
  } else {
    // iOS can call the app active just after its code starts: that is the launch, not a return to it.
    let away = AppState.currentState === "background";
    AppState.addEventListener("change", (state) => {
      if (state === "active" && !away) return;
      away = state !== "active";
      note();
    });
  }
}

/** Notes one wait that began at `startedAt`, unless the app was out of sight during it. */
export function noteTiming(timing: Omit<Timing, "ms">, startedAt: number, endedAt = now()): void {
  const ms = endedAt - startedAt;
  if (!preferences().crashReports || queue.length >= MAX_HELD || !Number.isFinite(ms) || ms < 0) return;
  if (hiddenAt >= startedAt || isHidden()) return;
  queue.push({ ...timing, ms: Math.min(Math.round(ms), MAX_MS), ...(timing.gap === undefined ? {} : { gap: Math.min(Math.round(timing.gap), MAX_MS) }) });
}

/** The oldest `limit` timings, removed from the queue. None once Crash reports are off, the held ones included. */
export function takeTimings(limit: number): Timing[] {
  if (!preferences().crashReports) queue.length = 0;
  return queue.splice(0, limit);
}

/** Put back what did not send, ahead of anything newer. */
export function returnTimings(items: Timing[]): void {
  queue.unshift(...items.slice(0, Math.max(0, MAX_HELD - queue.length)));
}

/** Where it ran, a browser on a phone told apart from one on a computer. */
export function timingPlatform(): string {
  const platform = vitalPlatform();
  return platform === "web" && typeof window !== "undefined" && window.innerWidth < 768 ? "web-phone" : platform;
}

/** Tests only. */
export function resetTimingsForTests(): void {
  queue.length = 0;
  hiddenAt = -1;
}
