import { getDesktopBridge, offlineStoreOf } from "@context/desktop-bridge";

/**
 * Whether the console opens from this device's copy without waiting for the
 * server to confirm the session.
 *
 * Only in the Rust desktop app, told apart by the store it hands the page. The
 * Electron app and the phone keep a copy too and could do the same; they are
 * shipped apps, and are changed on their own.
 */
export function opensFromDevice(): boolean {
  return offlineStoreOf(getDesktopBridge()) !== null;
}
