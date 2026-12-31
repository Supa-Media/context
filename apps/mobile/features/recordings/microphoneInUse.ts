import { useSyncExternalStore } from "react";

/**
 * Who has this device's one microphone.
 *
 * Whatever records says so here, and dictation reads it here, so neither has to know the other exists. It is a
 * courtesy between parts of one app: what stops two recorders in two tabs is `recordingLease.ts`.
 */
const users = new Set<string>();
const listeners = new Set<() => void>();

/** `by` has the microphone, or has given it back. Saying the same thing twice is one say. */
export function setMicrophoneInUse(by: string, inUse: boolean): void {
  if (users.has(by) === inUse) return;
  if (inUse) users.add(by);
  else users.delete(by);
  for (const listener of [...listeners]) listener();
}

export function microphoneInUse(): boolean {
  return users.size > 0;
}

export function onMicrophoneInUse(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function useMicrophoneInUse(): boolean {
  return useSyncExternalStore(onMicrophoneInUse, microphoneInUse, microphoneInUse);
}
