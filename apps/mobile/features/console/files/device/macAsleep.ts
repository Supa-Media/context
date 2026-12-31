/** The code every console failure carries when the Mac that keeps a workspace is asleep or offline. */
export const MAC_ASLEEP = "MAC_ASLEEP";

export interface MacAsleep {
  /** What the Mac calls itself, when it has said. */
  mac: string | null;
  /** False when no Mac has connected for this account yet: an older Mac app, or one that is signed out. */
  seen: boolean;
}

export function macAsleepWords({ mac, seen }: MacAsleep, owner = true): string {
  if (!owner) return "This workspace is on its owner's computer, which is asleep or offline. It opens again when that computer is on.";
  return seen
    ? `This workspace is on your computer${mac === null ? "" : ` (${mac})`}, which is asleep or offline. Open the computer to reach it.`
    : "This workspace is on your computer, which hasn't connected yet. Open the newest Context app on that computer.";
}
