/**
 * The steps of setting somebody up by text (`functions/textSetup.ts`): the
 * name, then a username offered from it, as the Tex onboarding project orders
 * it (Sayo, 2026-11-30, decision 1).
 *
 * ## Tex reads the text (Dev, 2026-12-21)
 *
 * A new person said "Yes that is good" to the username on offer, then "YES I DO", and was asked again each time: a
 * yes was a fixed word list. Then "Bye", one word, became her username. Dev: "We should fully just rely on the
 * model/harness". So Tex's onboarding turn reads what they meant and calls a tool, which sends exactly one of: the
 * name they gave (`said.name`), the username they chose or accepted (`said.word`), or the texted code. No word list
 * judges what it sends. Code decides the rest: who may be set up, the username's format, the reserved list and
 * whether it is taken, the rate limit, and over SMS the code texted to the number.
 *
 * ## SMS
 *
 * Anyone can send an SMS that shows somebody else's number, so a green text's
 * words alone never make an account. Over SMS the handle a person picks is
 * held as `pending`, and Tex texts the number a six-digit code; texting that
 * code back sets it up. The code goes to the number itself, never to whoever
 * faked it, so this is the proof phone sign-in takes (a code texted to the
 * number), and no more. Only its keyed hash is kept (`lib/oneTimeCodes.ts`,
 * purpose `text-setup`), it is bound to the one pending handle, a new pick
 * replaces it, and five wrong tries drop it.
 */

import type { Id } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";
import { checkAvailability, type NameAvailability } from "../nameClaims";
import { NAME_MAX_LENGTH, NAME_MIN_LENGTH } from "../names";
import { isIsolatedPreview } from "../previewDeployment";

export const NAME_FIRST_ENV_VAR = "TEX_NAME_FIRST_SETUP";

type Environment = Record<string, string | undefined>;

/**
 * Whether `/agent-texts/ready` answers `next: "about_you"` (`agentTexts.ts`): staging and previews, and wherever
 * `TEX_NAME_FIRST_SETUP` is on. Setup itself no longer reads it.
 */
export function nameFirstSetupOn(env: Environment = process.env): boolean {
  const said = env[NAME_FIRST_ENV_VAR]?.trim().toLowerCase();
  if (said === "on") return true;
  if (said === "off") return false;
  return env.APP_ENV === "staging" || isIsolatedPreview(env);
}

/** The one thing Tex's onboarding turn read out of a text, never the text itself (`agentTexts.ts` holds each to its shape). */
export type Said = {
  /** The username they chose or accepted. */
  word?: string;
  /** The name they gave. */
  name?: string;
  /** The keyed hash of a six-digit code, worked out by the route. */
  codeHash?: string;
};

/** How long a name may be kept; longer is cut. */
export const MAX_NAME = 60;
/** Wrong codes allowed against one pending SMS pick. */
export const MAX_CODE_TRIES = 5;
/** How long the code texted for an SMS pick checks, from when it was texted: as a sign-in code (Pass 19 F-8). */
export const SETUP_CODE_TTL_MS = 10 * 60 * 1000;
/** Handles tried for one suggestion, each one an index read. */
const MAX_SUGGESTION_CHECKS = 10;

/**
 * Words around a name that are not the name: a greeting, "call me", "I'm", "my name is", "here". Staging, Sayo,
 * 2026-12-01: "call me Sayo" was kept whole and Tex offered @call-sayo. Only whole words at the start or the end
 * go, and a name left with no word keeps what it had.
 */
const LEADING_FILLER = [
  "hi", "hii", "hey", "heyy", "hello", "hiya", "heya", "howdy", "hola", "yo", "sup", "tex", "there", "ok", "okay",
  "you can call me", "u can call me", "you can just call me", "just call me", "call me", "people call me", "i go by",
  "my name is", "my name's", "my names", "the name's", "the names", "name's", "names", "name is",
  "i'm", "im", "i am", "it's", "its", "it is", "this is",
];
const TRAILING_FILLER = ["here", "lol", "haha", "thanks", "thx", "please", "pls", "tex"];
/** What is left when a text was only filler ("hi again", "hey there", "lol"): no name in it, so Tex asks again. */
const NOT_A_NAME = new Set([...[...LEADING_FILLER, ...TRAILING_FILLER].filter((word) => !word.includes(" ") && word !== "tex"), "again", "back", "stop", "start", "yes", "no", "yeah", "nope", "sure"]);

function withoutFiller(name: string): string {
  let words = name.split(" ");
  const lower = () => words.map((word) => word.toLowerCase().replace(/’/g, "'").replace(/[.]+$/, ""));
  for (let cut = true; cut;) {
    cut = false;
    for (const phrase of LEADING_FILLER) {
      const parts = phrase.split(" ");
      if (words.length > parts.length && parts.every((part, at) => lower()[at] === part)) {
        words = words.slice(parts.length);
        cut = true;
      }
    }
    for (const word of TRAILING_FILLER) {
      if (words.length > 1 && lower()[words.length - 1] === word) {
        words = words.slice(0, -1);
        cut = true;
      }
    }
  }
  return words.join(" ");
}

/** The name an account already has, as offered from: letters and marks, spaces, apostrophes, hyphens and full stops, one short line, no filler. */
export function cleanName(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const name = withoutFiller(raw
    .replace(/[^\p{L}\p{M}\s'’.-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim())
    .slice(0, MAX_NAME)
    .trim();
  const onlyFiller = name.split(" ").every((word) => NOT_A_NAME.has(word.toLowerCase().replace(/’/g, "'").replace(/[.]+$/, "")));
  return /\p{L}/u.test(name) && !onlyFiller ? name : undefined;
}

/**
 * The handles worth trying for `name`, best first: the first name, first and
 * last with a hyphen, run together, the first name and last initial. Accents
 * are dropped; a name with no Latin letters gives none, and Tex asks for one.
 */
export function handleSeeds(name: string): string[] {
  const words = name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter((word) => word.length > 0);
  if (words.length === 0) return [];
  const first = words[0]!;
  const last = words.length > 1 ? words[words.length - 1]! : undefined;
  const seeds = last === undefined ? [first] : [first, `${first}-${last}`, `${first}${last}`, `${first}${last[0]}`];
  const base = last === undefined ? first : `${first}-${last}`;
  for (let n = 2; n <= 9; n++) seeds.push(`${base}${n}`);
  const fits = (seed: string) => seed.length >= NAME_MIN_LENGTH && seed.length <= NAME_MAX_LENGTH;
  return [...new Set(seeds.map((seed) => seed.slice(0, NAME_MAX_LENGTH).replace(/-+$/, "")).filter(fits))];
}

/** The first free handle for `name`, or undefined when none of its seeds is. */
export async function suggestHandle(ctx: MutationCtx, name: string): Promise<string | undefined> {
  for (const seed of handleSeeds(name).slice(0, MAX_SUGGESTION_CHECKS)) {
    const availability = await checkAvailability(ctx, seed);
    if (availability.available) return availability.normalized;
  }
  return undefined;
}

/** What one step answers, before the route adds a link or a code. */
export type SetupStepAnswer =
  | { status: "ask_name" }
  | { status: "suggest"; name: string; suggested?: string }
  | { status: "confirm"; handle: string }
  | { status: "rejected"; reason: string; handle?: string; suggested?: string }
  | { status: "not_eligible" }
  | { status: "set_up_with"; handle: string; name?: string };

type Row = {
  _id: Id<"textSetups">;
  step?: "name" | "handle";
  name?: string;
  suggested?: string;
  pending?: string;
  codeHash?: string;
  codeTries?: number;
  codeExpiresAt?: number;
  at: number;
};

/** A pick past its code's ten minutes is dropped, as five wrong tries drop it. */
async function withLiveCode(ctx: MutationCtx, row: Row, now: number): Promise<Row> {
  // A pick made before codes kept their own expiry lasts ten minutes from the row's last change.
  if (row.pending === undefined || (row.codeExpiresAt ?? row.at + SETUP_CODE_TTL_MS) > now) return row;
  await ctx.db.patch(row._id, { pending: undefined, codeHash: undefined, codeTries: undefined, codeExpiresAt: undefined, at: now });
  return { ...row, pending: undefined, codeHash: undefined, codeTries: undefined, codeExpiresAt: undefined };
}

/** The code texted for a pending SMS pick: the right one sets it up, five wrong ones drop it. */
async function checkCode(ctx: MutationCtx, row: Row, pending: string, codeHash: string, now: number): Promise<SetupStepAnswer> {
  if (codeHash === row.codeHash) return { status: "set_up_with", handle: pending, name: row.name };
  const tries = (row.codeTries ?? 0) + 1;
  await ctx.db.patch(row._id, tries >= MAX_CODE_TRIES
    ? { pending: undefined, codeHash: undefined, codeTries: undefined, codeExpiresAt: undefined, at: now }
    : { codeTries: tries, at: now });
  return { status: "rejected", reason: "wrong_code", handle: pending };
}

/** A username that passed or failed the app's checks: refused beside a fresh offer, set up over iMessage, or held for a code over SMS. */
async function claim(
  ctx: MutationCtx,
  row: Row,
  availability: NameAvailability,
  over: { sms: boolean; newCodeHash?: string },
  now: number,
): Promise<SetupStepAnswer> {
  if (!availability.available) {
    // Their own pick, or a suggestion taken since: offer a fresh one beside the refusal.
    const suggested = row.name === undefined ? undefined : await suggestHandle(ctx, row.name);
    await ctx.db.patch(row._id, { suggested, at: now });
    return {
      status: "rejected",
      reason: availability.reason,
      handle: availability.normalized.slice(0, 40),
      ...(suggested === undefined ? {} : { suggested }),
    };
  }
  if (!over.sms) return { status: "set_up_with", handle: availability.normalized, name: row.name };
  if (over.newCodeHash === undefined) return { status: "not_eligible" };
  await ctx.db.patch(row._id, { pending: availability.normalized, codeHash: over.newCodeHash, codeTries: 0, codeExpiresAt: now + SETUP_CODE_TTL_MS, at: now });
  return { status: "confirm", handle: availability.normalized };
}

/** A name the onboarding turn read out of their text: only its characters are held to a name's shape. */
export function plainName(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const name = raw.replace(/[^\p{L}\p{M}\s'’.-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, MAX_NAME).trim();
  return /\p{L}/u.test(name) ? name : undefined;
}

/** Where a live row stands, without acting or counting against the hour: the onboarding turn's signal. */
export function whereItStands(row: Row, now = Date.now()): SetupStepAnswer {
  if (row.step !== "handle" || row.name === undefined) return { status: "ask_name" };
  const pendingLive = row.pending !== undefined && (row.codeExpiresAt ?? row.at + SETUP_CODE_TTL_MS) > now;
  if (pendingLive) return { status: "confirm", handle: row.pending! };
  return { status: "suggest", name: row.name, ...(row.suggested === undefined ? {} : { suggested: row.suggested }) };
}

/** One step the onboarding turn asked for: a name kept and a username offered, a username claimed, or a code checked. */
export async function modelStep(
  ctx: MutationCtx,
  row: Row,
  said: Said,
  over: { sms: boolean; newCodeHash?: string },
): Promise<SetupStepAnswer> {
  const now = Date.now();
  row = await withLiveCode(ctx, row, now);
  if (over.sms && said.codeHash !== undefined && row.pending !== undefined) return await checkCode(ctx, row, row.pending, said.codeHash, now);
  if (said.name !== undefined) {
    const name = plainName(said.name);
    return name === undefined ? { status: "rejected", reason: "not_a_name" } : await offer(ctx, row._id, name, now);
  }
  if (said.word === undefined) return whereItStands(row, now);
  return await claim(ctx, row, await checkAvailability(ctx, said.word.slice(0, 64)), over, now);
}

/** Keep `name` on the row and offer a handle made from it. */
export async function offer(
  ctx: MutationCtx,
  rowId: Id<"textSetups">,
  name: string,
  now: number,
): Promise<{ status: "suggest"; name: string; suggested?: string }> {
  const suggested = await suggestHandle(ctx, name);
  await ctx.db.patch(rowId, { step: "handle", name, suggested, pending: undefined, codeHash: undefined, codeTries: undefined, codeExpiresAt: undefined, at: now });
  return { status: "suggest", name, ...(suggested === undefined ? {} : { suggested }) };
}
