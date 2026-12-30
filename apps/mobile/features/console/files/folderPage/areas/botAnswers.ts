/**
 * What answers for a bot on Tex's system and where it runs, as its Setup tab says and changes it (SUPA-367;
 * docs/decisions/app-and-console/one-kind-of-bot.md). Pure: the card's lines read for display, the choices offered,
 * what is said under them, and the card lines a choice writes. The lines themselves, and the choice both repositories
 * act on, are `engineLinesOf`'s (`texContract/engineChoice.cjs`).
 *
 * No screen says harness, engine or Worker: our own models are "Tex's models", our cloud box is "Context cloud", and
 * a coding tool on the person's plan is that plan's name.
 */

import { DEFAULT_MODEL, modelOf } from "@context/shared/src/botRunner.cjs";
import { ANY_COMPUTER, computerOf, engineLinesOf, onlyMineOf, type EngineLine } from "@context/shared/src/texContract/engineChoice.cjs";
import type { StatusTone } from "../../../../design/components/StatusWords";
import type { PropertyChanges } from "../useFolderPage";

export type Plan = "claude-code" | "codex" | "antigravity";
export type AnswersWith = "tex" | "own";
export const CLOUD = "cloud";
/** `cloud`, `any` (any computer its person owns), or one computer's id. */
export type Place = string;

export const TEX_MODELS = "Tex's models";
export const OWN_PLAN = "My own plan";
export const CLOUD_WORDS = "Context cloud";
export const ANY_WORDS = "Any of my computers";
/** The same choices on a bot that is somebody else's, which this reader only reads. */
const THEIR_PLAN = "Their own plan";
const THEIR_ANY = "Any of their computers";
export const PLANS: readonly Plan[] = ["claude-code", "codex", "antigravity"];
export const PLAN_WORDS: Readonly<Record<Plan, string>> = { "claude-code": "Claude", codex: "Codex", antigravity: "Antigravity" };

/** A computer as the workspace lists it; `mine: false` is somebody else's. */
export interface OwnComputer {
  readonly id: string;
  readonly name: string;
  readonly state: string;
  readonly mine?: boolean;
  readonly dedicated?: boolean;
  readonly os?: string;
  readonly bots?: string;
  readonly canBots?: boolean;
}

export interface Answers {
  /** Null when its card chooses nothing. */
  readonly with: AnswersWith | null;
  readonly plan: Plan | null;
  readonly place: Place | null;
  readonly onlyMine: boolean;
  /** The card's lines that can't be read or don't go together: nothing is chosen until they are fixed. */
  readonly problems: readonly EngineLine[];
}

type Props = Record<string, unknown>;
const word = (value: unknown) => (typeof value === "string" ? value.trim().toLowerCase() : "");

/** The card's lines, each read by itself, so a card with one bad line still shows the others. */
export function answersOf(props: Props | null | undefined): Answers {
  const p = props ?? {};
  const { onlyMine, problems } = engineLinesOf(p, "bot");
  const engine = word(p.harness);
  if (engine === "pi") return { with: "tex", plan: null, place: null, onlyMine, problems };
  const plan = PLANS.find((each) => each === engine) ?? null;
  const runsOn = word(p.runs_on);
  const place = runsOn === "cloudflare" ? CLOUD : runsOn === "computer" ? computerOf(p.computer) : null;
  return { with: plan === null ? null : "own", plan, place, onlyMine, problems };
}

/** The computers its person may choose: their own, and only ones that finished connecting. */
export const ownComputers = (computers: readonly OwnComputer[] | null | undefined) =>
  (computers ?? []).filter((each) => each.mine !== false && each.state !== "pending");

/** Paid computer turns require the owner's dedicated Linux service. The gateway rechecks approval and forwarding. */
export const canRunFlash = (item: OwnComputer) => item.dedicated === true && item.os === "Linux" && item.bots === "mine" && item.canBots === true;

/** Where it can run: each computer its person owns, any of them, then our cloud. */
export function placeChoices(place: Place | null, computers: readonly OwnComputer[] | null | undefined): { id: Place; label: string }[] {
  const mine = ownComputers(computers).map((each) => ({ id: each.id, label: each.name }));
  // The one its card names stays in the list while it can't be found, so opening the row never drops it.
  const missing = place !== null && place !== CLOUD && place !== ANY_COMPUTER && !mine.some((each) => each.id === place) ? [{ id: place, label: placeWords(place, computers) }] : [];
  return [...mine, ...missing, { id: ANY_COMPUTER, label: ANY_WORDS }, { id: CLOUD, label: CLOUD_WORDS }];
}

export function placeWords(place: Place | null, computers: readonly OwnComputer[] | null | undefined, mine = true): string {
  if (place === null) return "Not chosen";
  if (place === CLOUD) return CLOUD_WORDS;
  if (place === ANY_COMPUTER) return mine ? ANY_WORDS : THEIR_ANY;
  // The reader's list is of their own computers, so somebody else's is never looked for in it.
  if (!mine) return "One of their computers";
  const found = ownComputers(computers).find((each) => each.id === place);
  if (found !== undefined) return found.name;
  // Not read, or it couldn't be: nothing is claimed about it.
  return computers === null || computers === undefined ? "One computer" : "A computer you no longer have";
}

export const answersWords = (answers: Answers, mine = true) => (answers.with === null ? "Not chosen" : answers.with === "tex" ? TEX_MODELS : mine ? OWN_PLAN : THEIR_PLAN);
export const onComputer = (answers: Answers) => answers.with === "own" && answers.place !== null && answers.place !== CLOUD;

/** Context cloud runs only Claude's app so far; the words where another plan is chosen, or null where there is nothing to say. */
export const notInCloudYet = (plan: Plan | null): string | null => (plan === null || plan === "claude-code" ? null : `${PLAN_WORDS[plan]} isn't available on ${CLOUD_WORDS} yet.`);

/** What "Only run on my computers" doesn't move, said under it whenever it is on, to everyone who sees it (Seyi, 2026-12-24). A new thing the cloud does with a message joins this line. */
export const STILL_IN_CLOUD = "Context's cloud still stores your chats, takes a quick first look at each message, turns voice messages into words, looks at stickers and checks replies.";

/** What happens when it can't answer where it was asked to, under the rows; null while nothing is chosen. */
export function backupWords(answers: Answers, bot: string, computers: readonly OwnComputer[] | null | undefined): string | null {
  if (answers.with !== "own" || answers.plan === null || answers.place === null || answers.problems.length > 0) return null;
  const missing = notInCloudYet(answers.plan);
  if (answers.place === CLOUD && missing !== null) return `${missing} ${bot} uses ${TEX_MODELS} until it is.`;
  if (answers.place === CLOUD) return `If ${CLOUD_WORDS} can't answer, ${bot} uses ${TEX_MODELS}.`;
  const named = ownComputers(computers).find((each) => each.id === answers.place)?.name;
  const down = answers.place === ANY_COMPUTER ? "If all your computers are offline" : `If ${named ?? "that computer"} is offline`;
  if (answers.onlyMine) return `${down}, ${bot} waits and tells you.`;
  if (missing !== null) return `${down}, ${bot} uses ${TEX_MODELS}. ${missing}`;
  return `${down}, ${bot} uses ${CLOUD_WORDS} with your ${PLAN_WORDS[answers.plan]} sign-in, then ${TEX_MODELS}.`;
}

const LINE_WORDS: Readonly<Record<EngineLine, string>> = { harness: "Answers with", runs_on: "Computer", computer: "Computer", only_my_computers: "Only run on my computers" };
/** Which settings to choose again, for a card somebody wrote by hand; null when every line reads. */
export function problemWords(problems: readonly EngineLine[]): string | null {
  if (problems.length === 0) return null;
  const names = [...new Set(problems.map((each) => LINE_WORDS[each]))];
  return `Its card can't be read here: ${names.join(", ")}. Choose again to fix it.`;
}

export type AnswersPatch = { readonly with: AnswersWith } | { readonly plan: Plan } | { readonly place: Place } | { readonly onlyMine: boolean };

/**
 * The card lines a choice writes, only those that change. Every write leaves lines that go together: our models never
 * name a computer, and "only my computers" goes when none is chosen. Leaving a computer for our models writes
 * `runs_on: cloudflare` and never drops the line, so the bot can still be moved back to where it runs today.
 */
export function answersEdit(props: Props | null | undefined, patch: AnswersPatch): PropertyChanges {
  const p = props ?? {};
  const now = answersOf(p);
  // Opening and saving a selection without changing it never changes how a bot is billed.
  if (("plan" in patch && now.plan === patch.plan) || ("with" in patch && now.with === patch.with && now.problems.length === 0)) return [];
  const next: Record<string, string | null> = {};
  const goTo = (place: Place) => {
    next.runs_on = place === CLOUD ? "cloudflare" : "computer";
    next.computer = place === CLOUD ? null : place;
    if (place === CLOUD) next.only_my_computers = null;
  };
  const answerWith = (plan: Plan) => {
    next.harness = plan;
    next.billing = "subscription";
    // A model of another company's is not one this plan can run. Codex is started with a named model, the others with their own default.
    const provider = modelOf(typeof p.model === "string" ? p.model : "")?.provider ?? null;
    if (plan === "codex" && provider !== "openai") next.model = provider === null && /^gpt-/.test(word(p.model)) ? word(p.model) : DEFAULT_MODEL.openai;
    if (plan === "claude-code" && provider !== "anthropic") next.model = null;
    if (plan === "antigravity" && provider !== null) next.model = null;
  };
  if ("with" in patch) {
    if (patch.with === "tex") {
      next.harness = "pi";
      goTo(CLOUD);
    } else {
      answerWith(now.plan ?? "claude-code");
      goTo(now.place ?? CLOUD);
    }
  } else if ("plan" in patch) {
    answerWith(patch.plan);
  } else if ("place" in patch) {
    goTo(patch.place);
  } else {
    next.only_my_computers = patch.onlyMine ? "on" : null;
  }
  const was = (key: string) => (p[key] === undefined || p[key] === null ? null : p[key]);
  const same = (key: string, value: string | null) => was(key) === value || (key === "only_my_computers" && value !== null && onlyMineOf(was(key)) === true);
  return Object.entries(next).filter(([key, value]) => !same(key, value));
}

/** Whether a message has to wait: paused, nothing to answer it, or its person's computers only and none is there. */
export function waitsNow(answers: Answers, paused: boolean, computers: readonly OwnComputer[] | null | undefined): boolean {
  if (paused || answers.with === null || answers.problems.length > 0) return true;
  if (answers.with === "tex") return false;
  if (answers.place === null) return true;
  if (!answers.onlyMine || !onComputer(answers)) return false;
  const owned = ownComputers(computers);
  const asked = answers.place === ANY_COMPUTER ? owned : owned.filter((each) => each.id === answers.place);
  return asked.length > 0 && asked.every((each) => each.state === "offline");
}

/**
 * The line under its name: where its card has it answer, and what stops it there when that is known. It never says
 * a backup took over: only the turn knows that.
 */
export function answeringNow(answers: Answers, paused: boolean, computers: readonly OwnComputer[] | null | undefined, mine = true): { tone: StatusTone; words: string } {
  if (paused) return { tone: "waiting", words: "Paused" };
  if (!mine) {
    if (answers.with === null || answers.problems.length > 0 || (answers.with === "own" && answers.place === null)) return { tone: "waiting", words: "Its person hasn't chosen what answers" };
    return { tone: "quiet", words: `Answers on ${answers.with === "tex" ? TEX_MODELS : answers.place === CLOUD ? CLOUD_WORDS : "its person's computer"}` };
  }
  if (answers.with === null || answers.problems.length > 0) return { tone: "waiting", words: "Choose what answers it" };
  if (answers.with === "tex") return { tone: "quiet", words: `Answers on ${TEX_MODELS}` };
  if (answers.place === null) return { tone: "waiting", words: "Choose its computer" };
  if (answers.place === ANY_COMPUTER) {
    const owned = ownComputers(computers);
    if (owned.length > 0 && owned.every((each) => each.state === "offline")) return { tone: "waiting", words: "All your computers are offline" };
    return { tone: "quiet", words: "Answers on any of your computers" };
  }
  const chosen = ownComputers(computers).find((each) => each.id === answers.place);
  if (chosen?.state === "offline") return { tone: "waiting", words: `${chosen.name} is offline` };
  return { tone: "quiet", words: `Answers on ${answers.place === CLOUD ? CLOUD_WORDS : (chosen?.name ?? "one of your computers")}` };
}
