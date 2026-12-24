import type { PillTone } from "../../../design/components/Pill";
import { relativeTime } from "../../format";
import type { ConsoleStorage } from "../../types";

/**
 * The words on Settings › Storage: is it working, and what kind of storage it is.
 *
 * Every line is a claim about somebody's own bucket, so each one comes from
 * something that looked (#25): reachability from the binding's status, which
 * the verify probe sets by listing and writing; safe saving from the
 * connect-time capability probe; versioning from the provider's own setting.
 * Anything nobody measured is absent, never a placeholder and never a green row.
 */

/**
 * The one word at the top. "Healthy" only when both checks are green: a bucket
 * that works but cannot stop two saves colliding is working, with a limit, and
 * saying "Healthy" over an amber line is the disagreement #25 was about.
 */
export function storageVerdict(
  storage: Pick<ConsoleStorage, "connected" | "conditionalWrite">,
  failed: boolean,
): { title: string; pill: string; tone: PillTone } {
  if (failed) return { title: "Not working", pill: "Needs attention", tone: "crit" };
  if (!storage.connected) return { title: "Not checked yet", pill: "Unchecked", tone: "warn" };
  if (!storage.conditionalWrite) {
    return { title: "Working, with one limit", pill: "Working", tone: "warn" };
  }
  return { title: "Healthy", pill: "Healthy", tone: "ok" };
}

/**
 * Whose console somebody goes to for this storage, by name where we know it:
 * "Cloudflare" for R2, and otherwise "your provider". An S3-compatible
 * endpoint could be anybody's, so it is never guessed at.
 */
export function storageCompany(storage: Pick<ConsoleStorage, "provider">): string | null {
  if (/r2/i.test(storage.provider)) return "Cloudflare";
  return null;
}

/** What the row is called: whose storage it is, by name where we know it. */
export function storageName(storage: Pick<ConsoleStorage, "provider" | "managed">): string {
  if (storage.managed === true) return "Context storage";
  const company = storageCompany(storage);
  return company === null ? "Your own storage" : `${company} storage`;
}

/** The row's value: is it working, and how many files the last check found. */
export function storageLine(storage: ConsoleStorage, failed: boolean): string {
  const files =
    storage.objectCount === undefined
      ? null
      : `${storage.objectCount} ${storage.objectCount === "1" ? "file" : "files"}`;
  return [storageVerdict(storage, failed).title, files].filter((part) => part !== null).join(" · ");
}

/** When somebody last looked, or `null` for a row that was never verified. */
export function storageChecked(storage: Pick<ConsoleStorage, "lastVerifiedAt">, now: number): string | null {
  // A zero is a row that was never verified, not a check in 1970.
  if (storage.lastVerifiedAt === undefined || storage.lastVerifiedAt <= 0) return null;
  return relativeTime(storage.lastVerifiedAt, now);
}
