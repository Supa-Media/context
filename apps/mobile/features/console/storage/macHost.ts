import { timeOfDay } from "../../meetings/format";
import type { FileBrowser } from "../files/browser/contract";
import type { ConsoleContext } from "../types";

/**
 * The Mac a workspace lives on, as anybody away from it knows it (SUPA-544).
 *
 * The gateway answers this for a workspace hosted on a Mac: whether that Mac is connected now, what it is called, and
 * when it last was. The console draws it on the phone's header, in the account menu and in Settings, Hosting.
 */
export interface MacHost {
  /** `absent`: no Mac has connected for this account yet, so nothing is known of it but where the notes are.
   *  `unreachable`: the way to it failed, which says nothing of the Mac. */
  state: "checking" | "awake" | "asleep" | "absent" | "unreachable";
  /** "Dana's MacBook Pro". Absent where nobody was told it. */
  name?: string;
  /** Epoch milliseconds, when it is asleep. */
  lastSeenAt?: number;
  /** Asks again, for the page that says it is asleep. */
  retry?: () => void;
}

/** What the owner decides about a workspace on this Mac. Each part is drawn only where something answers it. */
export interface MacHosting {
  /** Who reaches it while the Mac is awake, one switch each. */
  reach?: readonly { id: "devices" | "people" | "apps"; on: boolean; detail?: string; set: (on: boolean) => void }[];
  /** Keep the Mac awake while it is plugged in. */
  stayAwake?: { on: boolean; set: (on: boolean) => void };
  /** The copy the cloud keeps after a move: read-only, until the owner deletes it. */
  backup?: { at: number; now?: () => void; busy?: boolean };
}

/** "Dana's MacBook Pro", or the plainest true words for a Mac nobody named. */
export const macName = (host: MacHost | undefined, owner: boolean): string => host?.name ?? (owner ? "your computer" : "its owner’s computer");

/**
 * Where a workspace lives, in a few words: under its name at the phone's foot, and said by its icon in the account menu.
 * `here`: this window reads it from the computer it is on. "Computer", never "Mac": it could be a Linux one (Dev2, 2026-12-31).
 */
export function placeLine(context: Pick<ConsoleContext, "hosting" | "role">, here: boolean, host?: MacHost): string {
  if (context.hosting !== "local") return "Context Cloud";
  if (here) return "On this computer";
  const where = `On ${host?.name ?? (context.role === "owner" ? "your computer" : "its owner’s computer")}`;
  return host?.state !== "awake" && host?.state !== "asleep" ? where : `${where}, ${host.state}`;
}

/** Whether this person has anything to tell apart: with every workspace in the cloud, where each one lives is noise. */
export const tellsPlaces = (contexts: readonly Pick<ConsoleContext, "hosting">[]): boolean => contexts.some((context) => context.hosting === "local");

/** "Last online today, 9:40 PM", with the day in words where it is today or yesterday. */
export function lastOnline(at: number, now: number, locale?: string): string {
  const day = (time: number) => new Date(time).toDateString();
  const time = timeOfDay(new Date(at).toISOString(), locale);
  if (day(at) === day(now)) return `Last online today, ${time}`;
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (day(at) === yesterday.toDateString()) return `Last online yesterday, ${time}`;
  return `Last online ${new Date(at).toLocaleDateString(locale ?? "en-US", { month: "short", day: "numeric" })}, ${time}`;
}

/** What the file browser learned of that Mac by asking it for the notes; nothing for the Mac's own window. */
export function macHostOf(files: Pick<FileBrowser, "onAMac" | "onThisMac" | "macAsleep" | "macReach" | "ensureListing">): MacHost | undefined {
  if (files.onAMac !== true || files.onThisMac === true) return undefined;
  const { macAsleep: asleep } = files;
  const retry = () => files.ensureListing("", true);
  if (asleep !== undefined) return { state: asleep.seen ? "asleep" : "absent", ...(asleep.mac === null ? {} : { name: asleep.mac }), retry };
  if (files.macReach === "unreachable") return { state: "unreachable", retry };
  return { state: files.macReach === "awake" ? "awake" : "checking" };
}

/** Whether the Mac that holds these notes can't be read now, so nothing on its way is still loading. */
export const macOutOfReach = (files: Pick<FileBrowser, "macAsleep" | "macReach">): boolean =>
  files.macAsleep !== undefined || files.macReach === "unreachable";

/**
 * Whether this window has none of a local workspace's notes to draw, so its page says where they are: nothing here
 * can read them, their Mac is asleep, or the way to it failed before anything was read. What the control plane keeps
 * as the workspace's storage says nothing of it: a workspace that moved to a Mac still has its bucket there.
 */
export function notesAreAway(files: Pick<FileBrowser, "onAMac" | "macAsleep" | "macReach" | "listings">): boolean {
  return files.onAMac !== true || files.macAsleep !== undefined || (files.macReach === "unreachable" && files.listings[""] === undefined);
}

/** What to say instead of a workspace's notes, where this window can't read them from the Mac that keeps them. */
export interface AwayWords { headline: string; detail: string }

export function awayWords({ owner, host, macApp, now }: {
  owner: boolean;
  host?: MacHost;
  /** This window is the Mac app, from before it could open these notes. */
  macApp: boolean;
  now: number;
}): AwayWords {
  if (host?.state === "asleep") {
    const seen = host.lastSeenAt === undefined ? "" : `${lastOnline(host.lastSeenAt, now)}. `;
    return owner
      ? { headline: host.name === undefined ? "Your computer is asleep" : `${host.name} is asleep`, detail: `${seen}Your notes are safe on it. Wake it to open them.` }
      : { headline: host.name === undefined ? "Its computer is asleep" : `${host.name} is asleep`, detail: `${seen}The notes are safe on ${macName(host, false)}. They open again when it wakes.` };
  }
  if (host?.state === "unreachable") {
    return { headline: `Can’t reach ${macName(host, owner)}`, detail: "Check this device’s connection, then try again. The notes are safe on that computer." };
  }
  if (owner && macApp && host?.state !== "checking") {
    return { headline: "Update the Context app to open this here", detail: "This workspace lives on a computer. If it’s this one, the latest Context app opens its notes in this window." };
  }
  if (owner && host?.state === "absent") {
    return { headline: "Open the Context app on your computer", detail: "This workspace lives there. The latest Context app brings its notes here while the computer is awake." };
  }
  if (!owner) {
    return { headline: "Kept on its owner’s computer", detail: "You can open what is shared with you while that computer is awake." };
  }
  return { headline: "This workspace lives on your computer", detail: "Open the Context app on that computer to read and write its notes." };
}
