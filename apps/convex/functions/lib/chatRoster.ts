/**
 * A group chat's roster: who the messaging app last said is in it, and when that list was read
 * (`docs/decisions/texting-assistant/chat-homes.md`, "The newest list names the chat's people").
 *
 * The app's member list reaches Context two ways: with a turn (`functions/textGroups.ts`, `listed` and `readAt`), and on
 * its own whenever Tex reads it (`roster` on the same door). Lists can arrive out of order, so each carries the time its
 * read began and the newest one stands:
 *
 *  - **A list takes off, a turn puts on.** `applyList` only ever narrows the home's names and the kept numbers to the
 *    list; it needs no sponsor, mints nothing and has no size limit. A turn names people (`namesOnTurn`), and only those
 *    the newest list holds: a turn's own participants say nothing of who is listed.
 *  - **When no list can be read**, the app's own report of who went is applied at the report's time (`applyGone`). A
 *    list read after that time decides instead.
 *  - **Someone is here** when the list holds any of their account's numbers (texting paused or not), a confirmed email,
 *    or the address a turn last saw them under; or when it holds a number of another account of theirs that is here.
 *  - **An entry with no number or email may be anybody** (WhatsApp lists some members by a private id). While a list
 *    holds one, whoever is not found on it stays and the answer is `unsure`, unless both were on the last list.
 *
 * The same goes for the older folder and group of a chat that still has them (`lib/textGroupGuestSync.ts`).
 *
 * Kept on the chat's row as keyed hashes (`lib/guestPhones.ts`), never as numbers, and never logged.
 */

import { normalizeEmail } from "@context/shared";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { flagMode } from "./featureFlags";
import { guestPhoneHash } from "./guestPhones";
import { accountForPhone } from "./identities";
import { confirmedEmailsOf } from "./signInEmails";
import { chatPeopleOf, narrowChatPeople } from "./textGroupGuestSync";
import { narrowChatHome } from "./textGroupHome";
import { isPhoneNumber } from "../textLinks";

/** The rollback switch (`packages/shared/src/texShared/flags.cjs`): on for everyone unless its console row says off. */
export const ROSTER_FLAG = "tex.group-roster";
/** Most addresses one list may hold: WhatsApp's largest group is 1,024. */
export const MAX_ROSTER = 1_100;
/** Most reported departures kept beside a list, and most seen-as rows. */
const MAX_NOTES = 128;
/** Numbers read for one account, and kept numbers read for one chat. */
const MAX_NUMBERS = 10;
const MAX_ROWS = 256;

export type Gone = { address: string; at: number };
export type RosterOutcome = { outcome: "applied" | "unsure" | "older" | "off" | "none"; people: number; numbers: number };
type Roster = NonNullable<Doc<"textGroups">["roster"]>;

const EMPTY: Roster = { gone: [], seen: [] };

/** An address as the roster keeps it: a number, or an email in lower case, as half of its keyed hash. */
async function markOf(address: string): Promise<string> {
  const said = address.trim();
  const hash = await guestPhoneHash(isPhoneNumber(said) ? said : normalizeEmail(said));
  if (hash === null) throw new Error("chat_roster_no_key");
  return hash.slice(0, 32);
}

/** Whether the roster decides who a home names on this deployment. */
export async function rosterOn(ctx: Pick<QueryCtx, "db">): Promise<boolean> {
  return (await flagMode(ctx, ROSTER_FLAG)) !== "off";
}

type Addresses = { numbers: Set<string>; all: Set<string> };

/** Every address that is this account's own: each linked number, a confirmed sign-in number, each confirmed email. */
async function addressesOf(ctx: QueryCtx, userId: Id<"users">): Promise<Addresses> {
  const links = await ctx.db.query("phoneLinks").withIndex("by_user", (q) => q.eq("userId", userId)).take(MAX_NUMBERS);
  const phones = links.map((row) => row.phone);
  const user = await ctx.db.get(userId);
  if (user?.phone !== undefined && user.phoneVerificationTime !== undefined) phones.push(user.phone);
  const numbers = new Set<string>();
  for (const phone of phones) numbers.add(await markOf(phone));
  const all = new Set(numbers);
  for (const email of await confirmedEmailsOf(ctx, userId)) all.add(await markOf(email));
  return { numbers, all };
}

const meets = (a: Iterable<string>, b: ReadonlySet<string>): boolean => {
  for (const entry of a) if (b.has(entry)) return true;
  return false;
};

/** The people of `named` that a list holds. `here` is the list by mark, each with the address it was given as. */
async function peopleHere(ctx: QueryCtx, named: readonly Id<"users">[], seen: Roster["seen"], here: ReadonlyMap<string, string>): Promise<Set<Id<"users">>> {
  const marks = new Set(here.keys());
  const own = new Map<Id<"users">, Addresses>();
  const kept = new Set<Id<"users">>();
  for (const userId of named) {
    const addresses = await addressesOf(ctx, userId);
    own.set(userId, addresses);
    if (meets(addresses.all, marks)) kept.add(userId);
    else {
      for (const row of seen) {
        const address = row.userId === userId ? here.get(row.mark) : undefined;
        if (address === undefined) continue;
        // A number that is another account's now says that account is here, not this one.
        const holder = isPhoneNumber(address) ? await accountForPhone(ctx, address) : null;
        if (holder === null || holder === userId) kept.add(userId);
      }
    }
  }
  // Another account of somebody here, by a number both hold (`withSameNumber` named it).
  const theirs = new Set([...kept].flatMap((userId) => [...own.get(userId)!.numbers]));
  for (const userId of named) if (meets(own.get(userId)!.numbers, theirs)) kept.add(userId);
  return kept;
}

/** Everyone the chat names: on its home, and on the older folder and group of a chat that still has them. */
async function everyoneNamed(ctx: QueryCtx, chat: Doc<"textGroups">): Promise<Id<"users">[]> {
  return [...new Set([...(chat.homeUsers ?? []), ...(await chatPeopleOf(ctx, chat))])];
}

/** The chat naming only `staying` of the people it names now, wherever it names them. False when its older folder refused. */
async function narrowTo(ctx: MutationCtx, chat: Doc<"textGroups">, staying: ReadonlySet<Id<"users">>): Promise<boolean> {
  const home = chat.homeUsers ?? [];
  if (!home.every((userId) => staying.has(userId))) await narrowChatHome(ctx, chat, home.filter((userId) => staying.has(userId)));
  return await narrowChatPeople(ctx, chat, staying);
}

async function keptNumbers(ctx: QueryCtx, chatId: Id<"textGroups">) {
  return await ctx.db.query("chatGuestPhones").withIndex("by_chat", (q) => q.eq("chatId", chatId)).take(MAX_ROWS);
}

/**
 * The app's whole list, read at `readAt`: the home's names and the kept numbers not on it come off, and nothing is put
 * on. `look` answers the same counts and writes nothing.
 */
export async function applyList(ctx: MutationCtx, chat: Doc<"textGroups">, listed: readonly string[], readAt: number, look = false): Promise<RosterOutcome> {
  if (!look && !(await rosterOn(ctx))) return { outcome: "off", people: 0, numbers: 0 };
  const at = Math.min(readAt, Date.now());
  const roster = chat.roster ?? EMPTY;
  if (!look && roster.at !== undefined && at < roster.at) return { outcome: "older", people: 0, numbers: 0 };
  // Somebody reported gone after this list was read is not on it any more.
  const since = new Set(roster.gone.filter((row) => row.at >= at).map((row) => row.mark));
  const here = new Map<string, string>();
  for (const address of listed) {
    const mark = await markOf(address);
    if (!since.has(mark)) here.set(mark, address.trim());
  }
  const named = await everyoneNamed(ctx, chat);
  const kept = await peopleHere(ctx, named, roster.seen, here);
  // An entry with no number or email may be anybody not found on the list, unless both it and they were on the last
  // list: then it is somebody else. "?" is one the app gave no id at all, so two of them are never the same.
  const before = new Set(roster.present ?? []);
  const unknown = [...here].filter(([, address]) => !isPhoneNumber(address) && !address.includes("@"));
  const known = unknown.every(([mark, address]) => address !== "?" && before.has(mark));
  let unsure = false;
  for (const userId of unknown.length > 0 ? named : []) {
    if (kept.has(userId) || (known && meets((await addressesOf(ctx, userId)).all, before))) continue;
    kept.add(userId);
    unsure = true;
  }
  const off: Id<"chatGuestPhones">[] = [];
  const stray: Id<"chatGuestPhones">[] = [];
  for (const row of await keptNumbers(ctx, chat._id)) {
    const mark = row.phoneHash.slice(0, 32);
    const address = here.get(mark);
    if (address !== undefined) {
      if (!isPhoneNumber(address)) stray.push(row._id); // kept before only numbers were
      continue;
    }
    if (unknown.length === 0 || (known && before.has(mark))) off.push(row._id);
    else unsure = true;
  }
  const counts = { outcome: unsure ? ("unsure" as const) : ("applied" as const), people: named.length - kept.size, numbers: off.length };
  if (look) return counts;
  const narrowed = kept.size === named.length || (await narrowTo(ctx, chat, kept));
  for (const id of [...off, ...stray]) await ctx.db.delete(id);
  await ctx.db.patch(chat._id, {
    roster: { at, present: [...here.keys()], gone: roster.gone.filter((row) => row.at >= at), seen: roster.seen.filter((row) => here.has(row.mark)) },
  });
  return narrowed ? counts : { ...counts, outcome: "unsure" };
}

/** Who the app said went, each at the report's own time, for when no list could be read. One a newer list covers is passed over. */
export async function applyGone(ctx: MutationCtx, chat: Doc<"textGroups">, reports: readonly Gone[]): Promise<RosterOutcome> {
  if (!(await rosterOn(ctx))) return { outcome: "off", people: 0, numbers: 0 };
  const roster = chat.roster ?? EMPTY;
  const now = Date.now();
  const news = new Map<string, number>();
  for (const report of reports) {
    const at = Math.min(report.at, now);
    if (roster.at !== undefined && at < roster.at) continue;
    const mark = await markOf(report.address);
    news.set(mark, Math.max(at, news.get(mark) ?? 0));
  }
  if (news.size === 0) return { outcome: "older", people: 0, numbers: 0 };
  const went = new Set(news.keys());
  const present = roster.present?.filter((mark) => !went.has(mark));
  const seen = roster.seen.filter((row) => !went.has(row.mark));
  const named = await everyoneNamed(ctx, chat);
  const own = new Map<Id<"users">, Addresses>();
  for (const userId of named) own.set(userId, await addressesOf(ctx, userId));
  // Still here under another of their addresses, as the last list or the last turn had them.
  const still = new Set(present ?? []);
  const stays = (userId: Id<"users">) => meets(own.get(userId)!.all, still) || seen.some((row) => row.userId === userId);
  const off = new Set(named.filter((userId) => (meets(own.get(userId)!.all, went) || roster.seen.some((row) => row.userId === userId && went.has(row.mark))) && !stays(userId)));
  const theirs = new Set([...off].flatMap((userId) => [...own.get(userId)!.numbers]));
  for (const userId of named) if (meets(own.get(userId)!.numbers, theirs) && !stays(userId)) off.add(userId);
  const narrowed = off.size === 0 || (await narrowTo(ctx, chat, new Set(named.filter((userId) => !off.has(userId)))));
  const rows = (await keptNumbers(ctx, chat._id)).filter((row) => went.has(row.phoneHash.slice(0, 32)));
  for (const row of rows) await ctx.db.delete(row._id);
  const gone = [...roster.gone.filter((row) => !went.has(row.mark)), ...[...news].map(([mark, at]) => ({ mark, at: Math.max(at, roster.gone.find((row) => row.mark === mark)?.at ?? 0) }))];
  await ctx.db.patch(chat._id, {
    roster: { ...roster, ...(present === undefined ? {} : { present }), gone: gone.sort((a, b) => b.at - a.at).slice(0, MAX_NOTES), seen },
  });
  return { outcome: narrowed ? "applied" : "unsure", people: off.size, numbers: rows.length };
}

/** One person a turn found in the chat: their account and the address it was found by. */
export type Found = { userId: Id<"users">; phone: string };

/**
 * Who a turn names on the chat's home: the people it found that the newest list holds, beside the ones already named
 * (`applyList` took off whoever went). With no list known yet, or the switch off, everyone it found. The address each
 * was found by is kept, for telling them on a later list.
 */
export async function namesOnTurn(ctx: MutationCtx, chatId: Id<"textGroups">, found: readonly Found[]): Promise<Id<"users">[]> {
  const everyone = [...new Set(found.map((person) => person.userId))];
  const chat = await ctx.db.get(chatId);
  const roster = chat?.roster;
  if (chat === null || roster === undefined || !(await rosterOn(ctx))) return everyone;
  const stands = standing(roster);
  const present = roster.present === undefined ? null : new Set(roster.present);
  const names = new Set(chat.homeUsers ?? []);
  const seen = [...roster.seen];
  for (const { userId, phone } of found) {
    const mark = await markOf(phone);
    // On the list by this address, or by another of the account's own.
    if (!stands(mark) && (present === null || !meets((await addressesOf(ctx, userId)).all, present))) continue;
    names.add(userId);
    if (!seen.some((row) => row.userId === userId && row.mark === mark)) seen.push({ userId, mark });
  }
  if (seen.length !== roster.seen.length) await ctx.db.patch(chatId, { roster: { ...roster, seen: seen.slice(-MAX_NOTES) } });
  return [...names];
}

/** The accounts of `userIds` the newest list holds; every one with no list known yet, or the switch off. */
export async function listedOf(ctx: QueryCtx, chat: Doc<"textGroups">, userIds: readonly Id<"users">[]): Promise<Id<"users">[]> {
  const roster = chat.roster;
  if (roster === undefined || !(await rosterOn(ctx))) return [...userIds];
  const present = roster.present === undefined ? null : new Set(roster.present);
  const gone = new Set(roster.gone.map((row) => row.mark));
  const listed: Id<"users">[] = [];
  for (const userId of userIds) {
    const own = (await addressesOf(ctx, userId)).all;
    if (present === null ? !meets(own, gone) : meets(own, present)) listed.push(userId);
  }
  return listed;
}

/** Whether a kept number's hash stands in the chat: on the newest list, or always when there is none (or the switch is off). */
export async function numberStands(ctx: QueryCtx, chat: Doc<"textGroups">): Promise<((phoneHash: string) => boolean) | null> {
  if (chat.roster === undefined || !(await rosterOn(ctx))) return null;
  const stands = standing(chat.roster);
  return (phoneHash) => stands(phoneHash.slice(0, 32));
}

function standing(roster: Roster): (mark: string) => boolean {
  const present = roster.present === undefined ? null : new Set(roster.present);
  const gone = new Set(roster.gone.map((row) => row.mark));
  // With a list, the list has it already; with reports alone, everyone but the reported.
  return (mark) => (present === null ? !gone.has(mark) : present.has(mark));
}
