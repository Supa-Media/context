/**
 * The pure parts of `staging-signup-channels-live.mjs`, tested in `staging-signup-channels.test.mjs`.
 */
import { channelFor } from "./staging-text-signup-live.mjs";

/**
 * Whether a new address still waits for staff after `waitlist:enter`. Staging's sign-up may be open, when every
 * address is `admitted` at once (the case Waitlist Live missed, #572), or invite-only, when a new one is `joined`.
 */
export function needsAdmission(entered) {
  return entered?.status !== "admitted";
}

/**
 * Each door's channel in the `signupChannels` rows (`convex data` JSON lines) and in the usage export's `signups`:
 * a log line per door, and the roles where either one is not the expected channel. A missing row is wrong.
 */
export function readDoors(table, exported, doors) {
  const lines = [];
  const wrong = [];
  for (const door of doors) {
    const row = channelFor(table, door.userId);
    const signup = (exported?.signups ?? []).find((s) => s?.userId === door.userId);
    lines.push(`${door.role}: table ${row?.channel ?? "none"}, export ${signup?.channel ?? "none"} (expected ${door.expected})`);
    if (row?.channel !== door.expected || signup?.channel !== door.expected) wrong.push(door.role);
  }
  return { lines, wrong };
}

/** Whether `referrals.send` sent a referral. `already` means the address needs none (open sign-up), so none was sent. */
export function referralSent(answer) {
  return answer?.status === "sent";
}
