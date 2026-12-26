/**
 * Admission policy for a DO-first workspace while its managed backup catches up.
 * This is deliberately not wired into writes until journaling, recovery and
 * parity verification are in place. `backupCurrent` means the final replay and
 * parity transition committed, not merely that a bucket exists.
 */
export const PENDING_BACKUP_WRITE_WINDOW_MS = 24 * 60 * 60 * 1000;

export type PendingBackupAdmission =
  | { accept: true; reason: "disabled" | "backup-current" | "within-window" }
  | { accept: false; reason: "backup-pending" | "invalid-clock"; retryable: true };

export function pendingBackupAdmission(input: {
  enabled: boolean;
  createdAt: number;
  now: number;
  backupCurrent: boolean;
}): PendingBackupAdmission {
  if (!input.enabled) return { accept: true, reason: "disabled" };
  if (input.backupCurrent) return { accept: true, reason: "backup-current" };
  // An unusable or future creation time must not extend the write window.
  if (!Number.isSafeInteger(input.createdAt) || !Number.isSafeInteger(input.now) ||
      input.createdAt < 0 || input.now < input.createdAt) {
    return { accept: false, reason: "invalid-clock", retryable: true };
  }
  if (input.now - input.createdAt < PENDING_BACKUP_WRITE_WINDOW_MS) {
    return { accept: true, reason: "within-window" };
  }
  return { accept: false, reason: "backup-pending", retryable: true };
}
