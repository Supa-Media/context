import { getDesktopBridge, offlineStoreOf } from "@context/desktop-bridge";

/**
 * Deletes the desktop app's picture of the last screen.
 *
 * Called when the screen stops being one that may be pictured, and whenever
 * nobody is signed in, however that came about: the sign-out
 * button, another account, or a session ended somewhere else. Some of those
 * keep unsent edits on the device and so never reach `forgetLocalCopies`.
 */
export function forgetLastLook(): void {
  offlineStoreOf(getDesktopBridge())
    ?.forgetPicture?.()
    .catch(() => undefined);
}
