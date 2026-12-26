import { test, expect } from "vitest";
import { pendingBackupAdmission, PENDING_BACKUP_WRITE_WINDOW_MS as windowMs } from "../../functions/lib/workspaceObjects/pendingBackupPolicy";

const createdAt = 1_800_000_000_000;
const check = (now: number, overrides: Partial<Parameters<typeof pendingBackupAdmission>[0]> = {}) =>
  pendingBackupAdmission({ enabled: true, createdAt, now, backupCurrent: false, ...overrides });

test("allows a pending backup before but not at the 24-hour boundary", () => {
  expect(check(createdAt + windowMs - 1)).toEqual({ accept: true, reason: "within-window" });
  expect(check(createdAt + windowMs)).toEqual({ accept: false, reason: "backup-pending", retryable: true });
  expect(check(createdAt + windowMs + 1)).toEqual({ accept: false, reason: "backup-pending", retryable: true });
});

test("recovery permits writes after the backup-current transition", () => {
  expect(check(createdAt + windowMs + 1).accept).toBe(false);
  expect(check(createdAt + windowMs + 1, { backupCurrent: true })).toEqual({ accept: true, reason: "backup-current" });
});

test("disabled policy leaves existing workspaces alone", () => {
  expect(check(createdAt + windowMs, { enabled: false })).toEqual({ accept: true, reason: "disabled" });
});

test("invalid or future creation timestamps fail closed while pending", () => {
  for (const time of [NaN, Infinity, -1, 1.5, createdAt + 1]) {
    expect(check(createdAt, { createdAt: time })).toEqual({ accept: false, reason: "invalid-clock", retryable: true });
  }
  expect(check(NaN).accept).toBe(false);
});
