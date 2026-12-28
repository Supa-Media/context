import type { ImessageStatus } from "@context/desktop-bridge";

// On its own, not in `view.ts`: the app shell draws the first-run card, so what
// it imports is in the web app's first load. The settings page's sentences are not.

/**
 * Whether the first-run card is up: the backup, or reading live, is on (it is by default) and
 * macOS has not been given Full Disk Access, which no app can ask for.
 * Granting it or turning the backup off answers the card for good.
 */
export function waitingForFullDiskAccess(status: ImessageStatus | null): boolean {
  return status !== null && status.enabled && (status.live ?? status.backup)?.phase === "needs_permission";
}
