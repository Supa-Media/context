import type { MutationCtx } from "../_generated/server";
/**
 * THE CONTEXT USAGE SOURCE: who was active, by an id the control plane cannot turn back into an account.
 *
 * The owner asked for daily-changing people metrics (Active humans, Weekly texters, writers and callers, Returning
 * users, New actives, Day-1 active; decided 2026-11-25, `docs/decisions/data-and-metrics/usage-source.md`). Those count people, which `usageActiveDaily` (one row per *workspace* per surface per day) cannot.
 *
 * What is kept here, and nothing else: `usagePeopleDaily`, one row per person per UTC day saying they wrote a note in
 * the app or an AI client of theirs called a tool. The person is the gateway's MAC (`apps/mcp/src/usage/person.js`),
 * 16 hex under a key the control plane never holds, so a row names no account here; the gateway marks it behind its
 * own response (`/gateway/usage`'s `people`), and the day is this deployment's, never the caller's. Texting needs no
 * row of its own: a person's own texts are already `agentTurnMarks` in their personal workspace, and their texts in a
 * group chat are marks that name them (`lib/groupTexter.ts`).
 *
 * `exportRows` is what the gateway's hourly usage run reads (`/gateway/usage/export`): those rows, the texts a
 * personal workspace's owner sent, the accounts made and the bug reports people sent, for the run to MAC and write into the one workspace the
 * gateway's config names. Ids and times only, never a word, a path or a name.
 */

import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { internalQuery } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import type { SignupChannel } from "@context/shared";
import { dayKey } from "./lib/usage";
import { exportOnboarding, type OnboardingExport } from "./texOnboarding";
import { testUserIds } from "./lib/testAccounts";
import { toolCallRowsSince, type ToolCallRow } from "./lib/adminFns/texToolCallRows";
import { staffUserIds } from "./lib/staffAccounts";
import { firstDayConnections, type FirstDayConnection } from "./lib/firstDayConnections";
import { countCalls, guestOwnChatStretch, guestOwnChatWeeks, isOwnText, type Accounts, type GuestStretch, type GuestWeek } from "./lib/guestOwnChats";

/** How long a person-day is kept: Returning users reads 8 days, a sheet reads 90. */
export const PEOPLE_RETENTION_DAYS = 90;
/** One gateway report's most people, and one export's most rows of each kind. */
export const MAX_PEOPLE_PER_REPORT = 50;
export const MAX_EXPORT_ROWS = 20_000;
/** An export reaches back at most this far: the sheets keep 90 days, and a turn's mark is kept 30. */
export const MAX_EXPORT_DAYS = 90;

const PERSON = /^[0-9a-f]{16}$/;
export const PEOPLE_KINDS = ["wrote", "called"] as const;
export type PeopleKind = (typeof PEOPLE_KINDS)[number];
const KIND_SET: ReadonlySet<string> = new Set(PEOPLE_KINDS);
const PRUNE_BATCH = 500;
const DAY_MS = 86_400_000;

/** The people marks riding on a usage report, shape-checked: a MAC and a kind, nothing else; the rest dropped. */
export function peopleMarks(raw: unknown): { person: string; kind: PeopleKind }[] {
  if (!Array.isArray(raw)) return [];
  const out: { person: string; kind: PeopleKind }[] = [];
  const seen = new Set<string>();
  for (const entry of raw.slice(0, MAX_PEOPLE_PER_REPORT)) {
    if (typeof entry !== "object" || entry === null) continue;
    const { person, kind } = entry as Record<string, unknown>;
    if (typeof person !== "string" || !PERSON.test(person) || typeof kind !== "string" || !KIND_SET.has(kind)) continue;
    const key = `${person}:${kind}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ person, kind: kind as PeopleKind });
  }
  return out;
}

/** Mark each person active today: one row per person per day, a flag set once and then left alone. */
export const mark = internalMutation({
  args: {
    people: v.array(v.object({ person: v.string(), kind: v.string() })),
    /** Test seam. Absent means now; never supplied by a remote caller. */
    at: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const now = args.at ?? Date.now();
    const day = dayKey(now);
    let applied = 0;
    for (const { person, kind } of peopleMarks(args.people)) {
      const row = await ctx.db
        .query("usagePeopleDaily")
        .withIndex("by_day_person", (q) => q.eq("day", day).eq("person", person))
        .unique();
      if (row === null) {
        await ctx.db.insert("usagePeopleDaily", { day, person, [kind]: true, at: now });
        applied += 1;
      } else if (row[kind] !== true) {
        await ctx.db.patch(row._id, { [kind]: true });
        applied += 1;
      }
    }
    return { applied };
  },
});

/** Person-days past their retention, a batch at a time (`crons.ts`). */
export const prune = internalMutation({
  args: { at: v.optional(v.number()) },
  handler: async (ctx, args) => await prunePersonDays(ctx, args.at ?? Date.now()),
});

export async function prunePersonDays(ctx: MutationCtx, now: number) {
  const cutoff = dayKey(now - PEOPLE_RETENTION_DAYS * DAY_MS);
  const old = await ctx.db
    .query("usagePeopleDaily")
    .withIndex("by_day", (q) => q.lt("day", cutoff))
    .take(PRUNE_BATCH);
  for (const row of old) await ctx.db.delete(row._id);
  return { deleted: old.length };
}

export interface UsageExport {
  activity: { day: string; person: string; wrote: boolean; called: boolean }[];
  /** A person's own texts: a turn in their personal workspace (`kind` one), its owner's account. */
  texts: { at: number; userId: string; outcome: "answered" | "exhausted" | "failed" }[];
  /** Accounts' own texts in group chats (`lib/groupTexter.ts`): who and when, never which chat. */
  groupTexts: { at: number; userId: string }[];
  /** A new account, with its sign-up channel and `ref` token when they were recorded (`signupChannels.ts`), else none. */
  signups: { at: number; userId: string; channel?: SignupChannel; ref?: string }[];
  /**
   * Reports people sent about a bug: the app's bug button, Tex by text or in a group chat, or another AI's
   * `report_problem`. Never one about content, never one still sending. Its reference (the event id the person was
   * told, and a Tex bug note's `reference:`), its channel, when and whose account, and when the person first heard
   * back (`answeredAt`, once a reply reached them): never a word of it. A report answered inside the window comes
   * again even when it was filed before it.
   */
  bugs: { at: number; userId: string; channel: "app" | "tex" | "tex-group" | "agent"; reference: string; answeredAt?: number }[];
  /**
   * Tex onboarding (`functions/texOnboarding.ts`): its events since `since`, and each recent sign-up's life rung now and
   * at each checkpoint, by account id for the gateway to MAC. Codes only.
   */
  onboarding: OnboardingExport;
  /**
   * Every test user's account id (`lib/testAccounts.ts`; Dev, 2026-12-07: "get them out of my dashboards"). Nothing
   * above names one; the run MACs these and drops every row of theirs a sheet already holds.
   */
  testPeople: string[];
  /**
   * Tex's tool calls and failures since `toolsSince`, one row each (`lib/adminFns/texToolCallRows.ts`), for the Tool
   * failures area's live reading. Only when the run asked with `toolsSince`; names and numbers, nobody's id.
   */
  toolCalls?: ToolCallRow[];
  /**
   * Group-chat guests who start their own chat, by week (`lib/guestOwnChats.ts`): a week and two counts, a small one
   * null, nobody's number or id. Only when the run asked with `guestChats`.
   */
  guestChats?: GuestWeek[];
  /** True when that count stopped at one of its limits; `cut` is the other lists' and does not say so. */
  guestChatsCut?: boolean;
  /** The same guests over the three weeks the run named with `guestStretch`: a Monday and one count, a small one null. */
  guestStretch?: GuestStretch;
  /** True when that total stopped at a limit, so there is none. */
  guestStretchCut?: true;
  /**
   * Every staff, test and synthetic account's id (`lib/staffAccounts.ts`; Sayo through Billy, 2026-12-08, SUPA-188).
   * Their rows stay: the run MACs these and marks every `activity.csv` row of theirs `staff`, so Active humans
   * (non-staff) can leave them out.
   */
  staffPeople: string[];
  /**
   * Each account made in the last month, and when it first connected an AI app if that was within 24 hours
   * (`lib/firstDayConnections.ts`, SUPA-349), whatever `since` says: an account's first day ends after the run that
   * first wrote it.
   */
  firstDay: FirstDayConnection[];
  /** True when a list stopped at `MAX_EXPORT_ROWS`: the run says so rather than writing a short week as whole. */
  cut: boolean;
}

/** Rungs are worked out for people who signed up within this many days (the sheet keeps them as long). */
export const RUNG_EXPORT_DAYS = 400;
/** Tex's tool calls are read back at most this far: their sheet keeps 8 days. */
export const MAX_TOOLS_DAYS = 8;

/** Everything since `since` (ms), each list oldest first. */
export const exportRows = internalQuery({
  args: { since: v.number(), bugsSince: v.optional(v.number()), toolsSince: v.optional(v.number()), guestChats: v.optional(v.boolean()), guestStretch: v.optional(v.string()), at: v.optional(v.number()) },
  handler: async (plain, args): Promise<UsageExport> => {
    const { ctx, made: callsMade } = countCalls(plain);
    const now = args.at ?? Date.now();
    const since = Math.max(args.since, now - MAX_EXPORT_DAYS * DAY_MS);
    // The bug sheet may be newer than the others, so its first run reaches back on its own (receipts keep 30 days).
    const bugsSince = Math.max(args.bugsSince ?? since, now - MAX_EXPORT_DAYS * DAY_MS);
    let cut = false;
    const test = await testUserIds(ctx);
    const staff = await staffUserIds(ctx);
    const isTest = (userId: string) => test.has(userId as Id<"users">);

    const people = await ctx.db
      .query("usagePeopleDaily")
      .withIndex("by_day", (q) => q.gte("day", dayKey(since)))
      .take(MAX_EXPORT_ROWS + 1);
    if (people.length > MAX_EXPORT_ROWS) cut = true;
    const activity = people.slice(0, MAX_EXPORT_ROWS).map((row) => ({ day: row.day, person: row.person, wrote: row.wrote === true, called: row.called === true }));

    const marks = await ctx.db
      .query("agentTurnMarks")
      .withIndex("by_at", (q) => q.gte("at", since))
      .take(MAX_EXPORT_ROWS + 1);
    if (marks.length > MAX_EXPORT_ROWS) cut = true;
    const owners = new Map<Id<"workspaces">, string | null>();
    const texts: UsageExport["texts"] = [];
    const groupTexts: UsageExport["groupTexts"] = [];
    const here = new Map<Id<"users">, boolean>();
    for (const turn of marks.slice(0, MAX_EXPORT_ROWS)) {
      if (turn.texter !== undefined) {
        // These marks are in the chat's workspace, so they outlive the account; a 1:1 text's go with it.
        if (!here.has(turn.texter)) here.set(turn.texter, (await ctx.db.get(turn.texter)) !== null);
        if (here.get(turn.texter) === true && !isTest(turn.texter)) groupTexts.push({ at: turn.at, userId: turn.texter });
        continue;
      }
      if (!isOwnText(turn)) continue;
      if (!owners.has(turn.workspaceId)) {
        const workspace: Doc<"workspaces"> | null = await ctx.db.get(turn.workspaceId);
        owners.set(turn.workspaceId, workspace?.kind === "personal" ? workspace.createdBy : null);
      }
      const userId = owners.get(turn.workspaceId);
      if (userId && !isTest(userId)) texts.push({ at: turn.at, userId, outcome: turn.outcome });
    }

    const made = await ctx.db
      .query("users")
      .withIndex("by_creation_time", (q) => q.gte("_creationTime", since))
      .take(MAX_EXPORT_ROWS + 1);
    if (made.length > MAX_EXPORT_ROWS) cut = true;
    // A channel row is written at or after its account, so one read from the same moment finds every one of them.
    const channelRows = await ctx.db
      .query("signupChannels")
      .withIndex("by_at", (q) => q.gte("at", since))
      .take(MAX_EXPORT_ROWS + 1);
    if (channelRows.length > MAX_EXPORT_ROWS) cut = true;
    const channels = new Map(channelRows.slice(0, MAX_EXPORT_ROWS).map((row) => [row.userId as string, row]));
    const signups = made.slice(0, MAX_EXPORT_ROWS).filter((user) => !isTest(user._id)).map((user) => {
      const row = channels.get(user._id as string);
      return {
        at: Math.round(user._creationTime),
        userId: user._id as string,
        ...(row === undefined ? {} : { channel: row.channel }),
        ...(row?.ref === undefined ? {} : { ref: row.ref }),
      };
    });

    const receipts = await ctx.db
      .query("feedbackReceipts")
      .withIndex("by_createdAt", (q) => q.gte("createdAt", bugsSince))
      .take(MAX_EXPORT_ROWS + 1);
    if (receipts.length > MAX_EXPORT_ROWS) cut = true;
    // A report filed before the window but answered inside it comes again, so its row gains its `answered`.
    const answered = await ctx.db
      .query("feedbackReceipts")
      .withIndex("by_answeredAt", (q) => q.gte("answeredAt", Math.min(since, bugsSince)))
      .take(MAX_EXPORT_ROWS + 1);
    if (answered.length > MAX_EXPORT_ROWS) cut = true;
    const seen = new Set<string>();
    const bugs: UsageExport["bugs"] = [];
    for (const receipt of [...receipts.slice(0, MAX_EXPORT_ROWS), ...answered.slice(0, MAX_EXPORT_ROWS)]) {
      // A receipt from before channels were kept can't say it was a bug rather than a report about content.
      if (receipt.state !== "sent" || receipt.channel === undefined || receipt.channel === "content") continue;
      if (seen.has(receipt._id) || isTest(receipt.userId as string)) continue;
      seen.add(receipt._id);
      bugs.push({
        at: receipt.createdAt,
        userId: receipt.userId as string,
        channel: receipt.channel,
        reference: receipt.eventId,
        ...(receipt.answeredAt === undefined ? {} : { answeredAt: receipt.answeredAt }),
      });
    }
    bugs.sort((a, b) => a.at - b.at);

    const onboarding = await exportOnboarding(ctx, since, now - RUNG_EXPORT_DAYS * DAY_MS, MAX_EXPORT_ROWS, now);
    if (onboarding.cut) cut = true;

    // Tex's tool calls: read only when the run asks (its sheet is there), from the sheet's newest row, a few hours a run.
    let toolCalls: ToolCallRow[] | undefined;
    if (args.toolsSince !== undefined) {
      const tools = await toolCallRowsSince(ctx, Math.max(args.toolsSince, now - MAX_TOOLS_DAYS * DAY_MS), now);
      toolCalls = tools.rows;
      if (tools.cut) cut = true;
    }

    const firstDay = await firstDayConnections(ctx, now, isTest);

    // Group-chat guests who start their own chat: worked out only when the run asks (its sheet is there), and last, on
    // the calls the lists above left of the ones Convex allows this query.
    const accounts: Accounts = new Map();
    const guests = args.guestChats === true ? await guestOwnChatWeeks(plain, now, staff, undefined, callsMade(), accounts) : null;
    // Their total over three weeks: after the weeks, on what those left.
    const longer = args.guestStretch === undefined ? null : await guestOwnChatStretch(plain, args.guestStretch, now, staff, guests?.rowsLeft, guests?.calls ?? callsMade(), accounts);

    return { activity, texts, groupTexts, signups, firstDay, bugs, onboarding: withoutTestPeople(onboarding, isTest), testPeople: [...test].map(String), staffPeople: [...staff].map(String), ...(toolCalls === undefined ? {} : { toolCalls }), ...(guests === null ? {} : { guestChats: guests.weeks, guestChatsCut: guests.cut }), ...(longer === null ? {} : "cut" in longer ? { guestStretchCut: true as const } : { guestStretch: longer.stretch }), cut };
  },
});

/** Tex onboarding's events and rungs, less every test user's. */
function withoutTestPeople(onboarding: OnboardingExport, isTest: (userId: string) => boolean): OnboardingExport {
  return {
    ...onboarding,
    events: onboarding.events.filter((event) => !isTest(event.userId)),
    rungs: onboarding.rungs.filter((rung) => !isTest(rung.userId)),
  };
}
