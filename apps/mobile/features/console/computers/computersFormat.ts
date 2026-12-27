/**
 * The words the Computers panel says, as pure functions so every state is
 * checked without drawing anything. One plain sentence per computer and one
 * for each answer, never a page of settings (the owner, 2026-12-24: "super
 * simple, easy to use and not intimidating";
 * docs/decisions/app-and-console/computers.md).
 */

import type { StatusTone } from "../../design/components/StatusWords";
import { at12 } from "../../tex/page/texMachineFormat";
import type { Machine, MachineBots, MachineWhen, Pairing } from "../../tex/page/texMachineTypes";

/** The head's count: `2 computers`, `1 computer`. A zero is the empty page's sentence, never a count. */
export function computersCountLine(count: number): string {
  return `${count} computer${count === 1 ? "" : "s"}`;
}

/** A computer's one sentence under its name. */
export function computerSentence(m: Machine): string {
  switch (m.state) {
    case "offline":
      return m.since ? `Offline since ${at12(m.since)}` : "Offline";
    case "pending":
      return "Wants to connect";
    case "notReady":
      return "Sign in to Claude Code or Codex there";
    case "paused":
      return m.paused === "plan" ? "Plan limit close. Paused for now" : "Daily limit reached. Back at midnight";
    case "online": {
      if (m.running.length > 0) return `Running ${m.running.length} job${m.running.length === 1 ? "" : "s"}`;
      if (m.when === "never") return "Nothing runs here";
      const whose = m.mine === false ? "" : "Yours. ";
      return m.when === "away" ? `${whose}Helps when you're away` : `${whose}Ready any time`;
    }
  }
}

/** The status words at the end of a row: only what needs the person is `waiting`. */
export function computerStatus(m: Machine): { tone: StatusTone; words: string } {
  switch (m.state) {
    case "online":
      return { tone: "ok", words: "Online" };
    case "offline":
      return { tone: "quiet", words: "Offline" };
    case "paused":
      return { tone: "quiet", words: "Paused" };
    case "notReady":
      return { tone: "waiting", words: "Needs sign-in" };
    case "pending":
      return { tone: "waiting", words: "Needs your yes" };
  }
}

export const WHEN_QUESTION = "When can bots use this computer?";
export const BOTS_QUESTION = "Whose bots?";

export const WHEN_CHOICES: readonly { value: MachineWhen; label: string }[] = [
  { value: "never", label: "Never" },
  { value: "away", label: "When I'm away" },
  { value: "always", label: "Always" },
];

export const BOTS_CHOICES: readonly { value: MachineBots; label: string }[] = [
  { value: "none", label: "None" },
  { value: "mine", label: "Only mine" },
  { value: "workspace", label: "Every bot here" },
];

export const KEPT_QUESTION = "Kept just for bots?";
export const KEPT_CHOICES: readonly { value: boolean; label: string }[] = [
  { value: false, label: "No" },
  { value: true, label: "Yes" },
];

/** What a runner too old for an answer is told. */
export const UPDATE_LINE = "Needs an update first.";
/** The same for bots: only the runner's system service makes a computer one of these, and no update does. */
export const NOT_FOR_BOTS_LINE = "Not set up for bots yet.";
/** How to update it, for When I'm away: the Mac app carries its own runner, one on its own has the command. */
export const updateHow = (name: string): string => `To update it, update the Context app on ${name}. Without the app, run context-machine update on it.`;
/** How to set it up for bots. The command replaces an older runner; the Mac app's own never takes bots. */
export const botsHow = (name: string): string => `To set it up, press Add and run the command on ${name}. A Mac with the Context app needs this too.`;

/** The one sentence under the answer in force. */
export function whenLine(when: MachineWhen): string {
  if (when === "never") return "Nothing runs here.";
  if (when === "away") return "Nothing new starts while you are using it, or on battery.";
  return "Work can start any time, within its limits.";
}

/** `server`: each run there has a box of its own, so no bot has the computer's sign-ins. */
export function botsLine(bots: MachineBots, server = false): string {
  if (bots === "none") return "No bot runs here.";
  if (bots === "mine") return "Only bots you own run here.";
  if (server) return "Every bot in this workspace can run here.";
  return "Other people's bots use this computer and its Claude sign-in.";
}

/**
 * Two limits lift on a computer kept for its owner's bots, and it says which (computers.md, "A server only for your
 * bots"). `everyone`: a server kept for every bot of the workspace (server-boxes.md).
 */
export function keptLine(kept: boolean, everyone = false): string {
  if (kept && everyone) return "Everyone's bots here can bring their own repositories and logins, and work for up to two hours. Keep nothing personal here.";
  return kept
    ? "Your bots can bring their repositories and logins, and work for up to two hours. Keep nothing personal here."
    : "Bots that need repositories or logins stay off this computer. Say yes only for a server used for nothing else.";
}

/**
 * What is said once a computer is let in, against the list just read: only its name when it is already listed and
 * connected, and the longer sentence only when it is not there yet (or the list couldn't be read). The line never
 * says "once it is online" beside a row that says Online. A computer just set up for bots takes none yet, so it says
 * what is left to choose.
 */
export function addedLine(name: string, listed: readonly (Pick<Machine, "name" | "state"> & Partial<Pick<Machine, "bots" | "canBots" | "mine">>)[] | null): string {
  const here = listed?.filter((m) => m.name === name && m.state !== "pending") ?? [];
  if (here.length === 0) return `Added ${name}. It shows here once it is online.`;
  const toChoose = here.some((m) => m.canBots === true && m.bots === "none" && m.mine !== false);
  return toChoose ? `Added ${name}. Choose whose bots can use it.` : `Added ${name}.`;
}

/** What a waiting computer's own row asks, and its two answers (the approved mock's words). */
export const pendingQuestion = (name: string): string => `Let ${name} run your bots?`;
export const PENDING_LINE = "It asked to connect. If you did not run the command there, say no.";
export const PENDING_YES = "Let it help";
export const PENDING_NO = "No thanks";
/** A waiting computer the list carries no code for: its yes is the code typed on Add. */
export const PENDING_NO_CODE = "Type the code it printed to let it in.";

/** A pairing code as the runner prints it, tidied: `kq7-4mp ` reads `KQ7-4MP`. Null when it cannot be one. */
export function pairingCodeOf(typed: string): string | null {
  const code = typed.trim().toUpperCase();
  return /^[A-Z0-9]{3,8}-?[A-Z0-9]{0,8}$/.test(code) ? code : null;
}

/** Two codes are the same whatever their dashes and case, as the control plane reads them. */
export const sameCode = (a: string, b: string): boolean => a.toUpperCase().replace(/[^A-Z0-9]/g, "") === b.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** The found computer's facts: `Linux · asked 2:14 PM`. */
export function pairingLine(p: Pick<Pairing, "os" | "at">): string {
  return [p.os || null, p.at ? `asked ${at12(p.at)}` : null].filter(Boolean).join(" · ");
}

/** Under the head, in a shared workspace: a computer works only for the one it was added to, so the person's own aren't here. */
export const sharedLine = (name: string): string => `These work for bots in ${name}. Your own are in your personal workspace.`;
export const sharedEmptyLine = (name: string): string => `Add one so bots in ${name} can work on it. Your own are in your personal workspace.`;
/** Before the yes, in a shared workspace. */
export const addWhereLine = (name: string): string => `It will work for bots in ${name}.`;
