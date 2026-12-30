/**
 * TEX ONBOARDING METRICS, the control plane's half (`docs/decisions/data-and-metrics/onboarding-funnel.md`; approved
 * to build by Sayo through Billy, 2026-11-30, `@supa` `projects/tex-onboarding/metrics.md`).
 *
 * - **Events.** `recordOnboarding` keeps one row per setup step outcome, connect moment and reported fact
 *   (`texOnboardingEvents`). The control plane records what it sees itself: a Google connect sent to Google, back from
 *   it, saved or failed, and a login saved from a vault link. Tex's Worker records the rest by phone
 *   (`POST /agent-texts/onboarding`): each setup step, and the facts only Tex knows (About me areas, real asks, the
 *   check-in). The door is not an event here: it is the sign-up channel and `ref`, already one per account
 *   (`signupChannels.ts`).
 * - **Rungs.** `factsOf` gathers one person's facts with their times, from those events and from rows the control
 *   plane already keeps (their handle, Google connections, other connectors, routines), and `lib/texOnboarding.ts`
 *   derives the life rung from them, now and at each checkpoint after sign-up.
 * - **Counts only, until Billy's privacy call.** `funnel` answers the Lab's onboarding map with counts per door,
 *   step, connect and rung, for a developer, and nothing about any one person. The usage source's sheets
 *   (`exportOnboarding`) are keyed by the person MAC like every sheet there: nobody can tell who a row is.
 */

import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internalQuery } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { personalWorkspaceOf } from "./lib/faces/people";
import {
  CAPABILITIES,
  CONNECT_OUTCOMES,
  CONNECT_PRODUCTS,
  lifeRung,
  capabilitiesAt,
  hasLeft,
  LIFE_RUNGS,
  MAX_FACT_VALUE,
  ONBOARDING_STEPS,
  onboardingEventOf,
  RUNG_CHECKPOINTS,
  STEP_OUTCOMES,
  type Capability,
  type LifeRung,
  type OnboardingEvent,
  type OnboardingFact,
  type OnboardingStep,
  type PersonFacts,
  type Span,
  type StepOutcome,
} from "./lib/texOnboarding";
import { SIGNUP_CHANNELS } from "@context/shared";
import { aiAppConnected } from "./lib/aiAppConnected";
import { clearOwner } from "./lib/mailHealth/read";

const DAY_MS = 86_400_000;
/** The most events one Worker call may carry. */
export const MAX_EVENTS_PER_CALL = 10;
/** The most people one count or export works out rungs for, newest first; past it the answer says `cut`. */
export const MAX_RUNG_PEOPLE = 300;
/** The Lab reads back at most this far. */
export const MAX_FUNNEL_DAYS = 90;
/** The most events one person keeps of each step, connect product or fact; a fact only changes so often. */
const MAX_PER_NAME = 200;

/**
 * Keep one event for `userId`. A step whose latest outcome is already this one, and a fact already at this value,
 * add nothing: a repeat says nothing new. Every connect moment is kept: each attempt counts.
 */
export async function recordOnboarding(ctx: MutationCtx, userId: Id<"users">, raw: OnboardingEvent | unknown, now = Date.now()): Promise<boolean> {
  const event = onboardingEventOf(raw);
  if (event === null) return false;
  const latest = await ctx.db
    .query("texOnboardingEvents")
    .withIndex("by_user_kind_name", (q) => q.eq("userId", userId).eq("kind", event.kind).eq("name", event.name))
    .order("desc")
    .first();
  if (event.kind === "step" && latest?.outcome === event.outcome) return false;
  if (event.kind === "fact" && (latest?.value ?? 0) === event.value) return false;
  const kept = await ctx.db
    .query("texOnboardingEvents")
    .withIndex("by_user_kind_name", (q) => q.eq("userId", userId).eq("kind", event.kind).eq("name", event.name))
    .take(MAX_PER_NAME);
  if (kept.length >= MAX_PER_NAME) return false;
  await ctx.db.insert("texOnboardingEvents", {
    userId,
    kind: event.kind,
    name: event.name,
    ...(event.kind === "fact" ? { value: event.value } : { outcome: event.outcome }),
    ...(event.kind === "connect" && event.cause !== undefined ? { cause: event.cause } : {}),
    at: now,
  });
  return true;
}

/** The same, for a personal workspace's owner: a connect the control plane only knows by its workspace. */
export async function recordOnboardingForWorkspace(ctx: MutationCtx, workspaceId: Id<"workspaces">, event: OnboardingEvent): Promise<boolean> {
  const workspace = await ctx.db.get(workspaceId);
  if (workspace === null || workspace.kind !== "personal") return false;
  return await recordOnboarding(ctx, workspace.createdBy, event);
}

/**
 * One more real ask for a personal workspace's owner (B2a's Habit fact): a 1:1 text Tex answered and did something
 * for, using at least one tool that worked. A greeting with nothing done is not one. Counted up to `MAX_FACT_VALUE`.
 */
export async function countRealAsk(ctx: MutationCtx, turn: { workspaceId: Id<"workspaces">; client: string; kind?: string; outcome: string; trace: readonly unknown[] }): Promise<boolean> {
  if (turn.client !== "texts" || turn.kind !== "one" || turn.outcome !== "answered") return false;
  if (!turn.trace.some((step) => (step as { kind?: unknown }).kind === "tool" && (step as { ok?: unknown }).ok === true)) return false;
  const workspace = await ctx.db.get(turn.workspaceId);
  if (workspace === null || workspace.kind !== "personal") return false;
  const latest = await ctx.db
    .query("texOnboardingEvents")
    .withIndex("by_user_kind_name", (q) => q.eq("userId", workspace.createdBy).eq("kind", "fact").eq("name", "real_asks"))
    .order("desc")
    .first();
  const value = (latest?.value ?? 0) + 1;
  if (value > MAX_FACT_VALUE) return false;
  return await recordOnboarding(ctx, workspace.createdBy, { kind: "fact", name: "real_asks", value });
}

/** Tex's Worker reporting a texter's events by their phone. Unknown phones and unlisted words are dropped. */
export const recordForPhone = internalMutation({
  args: { phone: v.string(), events: v.array(v.any()) },
  returns: v.object({ status: v.union(v.literal("ok"), v.literal("gone")), kept: v.number() }),
  handler: async (ctx, { phone, events }) => {
    const link = await ctx.db
      .query("phoneLinks")
      .withIndex("by_phone", (q) => q.eq("phone", phone))
      .first();
    if (link === null) return { status: "gone" as const, kept: 0 };
    let kept = 0;
    for (const event of events.slice(0, MAX_EVENTS_PER_CALL)) if (await recordOnboarding(ctx, link.userId, event)) kept += 1;
    return { status: "ok" as const, kept };
  },
});

/** The most of one person's events a count reads: far past what a setup and its facts make. */
const MAX_PERSON_EVENTS = 1000;

/** All of one person's events, in one read. */
async function eventsOf(ctx: QueryCtx, userId: Id<"users">): Promise<Doc<"texOnboardingEvents">[]> {
  return await ctx.db
    .query("texOnboardingEvents")
    .withIndex("by_user_kind_name", (q) => q.eq("userId", userId))
    .take(MAX_PERSON_EVENTS);
}

const isRoutinePath = (path: string): boolean => path.startsWith("tex/routines/") || path.startsWith("routines/");

/** The most recent turns read for their last 1:1 text: app turns in between are skipped, past this it reads as none. */
const MAX_TURNS_FOR_LAST_TEXT = 50;

/** When they last texted Tex 1:1 in their personal workspace (`agentTurns`, client texts, kind one), or null. */
async function lastTextOf(ctx: QueryCtx, workspaceId: Id<"workspaces">): Promise<number | null> {
  const turns = await ctx.db
    .query("agentTurns")
    .withIndex("by_workspace_at", (q) => q.eq("workspaceId", workspaceId))
    .order("desc")
    .take(MAX_TURNS_FOR_LAST_TEXT);
  return turns.find((turn) => turn.client === "texts" && turn.kind === "one")?.at ?? null;
}

/** One person's facts, with their times. Null for an account that is gone. */
export async function factsOf(ctx: QueryCtx, userId: Id<"users">): Promise<PersonFacts | null> {
  const user = await ctx.db.get(userId);
  if (user === null) return null;
  const workspace = await personalWorkspaceOf(ctx, userId);
  const facts: PersonFacts = { joined: Math.round(user._creationTime), handle: workspace === null ? null : Math.round(workspace._creationTime), gmail: [], calendar: [], connectors: [], routines: [], steps: [], facts: [], lastText: null };
  if (workspace !== null) {
    facts.lastText = await lastTextOf(ctx, workspace._id);
    const google = await ctx.db
      .query("googleConnections")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspace._id))
      .take(50);
    for (const row of google) {
      const span: Span = row.disconnectedAt === undefined ? { at: row.createdAt } : { at: row.createdAt, until: row.disconnectedAt };
      if (row.gmail !== undefined) facts.gmail.push(span);
      if (row.calendar !== undefined) facts.calendar.push(span);
    }
    const others = await ctx.db
      .query("providerConnections")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspace._id))
      .take(50);
    for (const row of others) facts.connectors.push({ at: row.connectedAt });
    const routines = await ctx.db
      .query("routines")
      .withIndex("by_workspace_path", (q) => q.eq("workspaceId", workspace._id))
      .take(100);
    for (const row of routines) {
      if (!isRoutinePath(row.path)) continue;
      facts.routines.push(row.paused ? { at: Math.round(row._creationTime), until: row.updatedAt } : { at: Math.round(row._creationTime) });
    }
  }
  for (const row of await eventsOf(ctx, userId)) {
    if (row.kind === "step" && row.outcome !== undefined) facts.steps.push({ at: row.at, name: row.name as OnboardingStep, outcome: row.outcome as StepOutcome });
    if (row.kind === "fact" && row.value !== undefined) facts.facts.push({ at: row.at, name: row.name as OnboardingFact, value: row.value });
  }
  facts.steps.sort((a, b) => a.at - b.at);
  facts.facts.sort((a, b) => a.at - b.at);
  return facts;
}

/** A person's rung now and at each checkpoint after sign-up that has passed (else null), and their catalog marks. */
export function rungsOf(facts: PersonFacts, now: number): { now: LifeRung | null; day1: LifeRung | null; day7: LifeRung | null; has: Record<Capability, boolean>; left: boolean } {
  const at = (days: number) => (facts.joined + days * DAY_MS <= now ? lifeRung(facts, facts.joined + days * DAY_MS) : null);
  return { now: lifeRung(facts, now), day1: at(RUNG_CHECKPOINTS.day1), day7: at(RUNG_CHECKPOINTS.day7), has: capabilitiesAt(facts, now), left: hasLeft(facts, now) };
}

/** Accounts made since `since`, newest first, at most `MAX_RUNG_PEOPLE`, and whether there were more. */
async function peopleSince(ctx: QueryCtx, since: number): Promise<{ users: Doc<"users">[]; cut: boolean }> {
  const users = await ctx.db
    .query("users")
    .withIndex("by_creation_time", (q) => q.gte("_creationTime", since))
    .order("desc")
    .take(MAX_RUNG_PEOPLE + 1);
  return { users: users.slice(0, MAX_RUNG_PEOPLE), cut: users.length > MAX_RUNG_PEOPLE };
}

type Counts = Record<string, number>;
const zeros = (names: readonly string[]): Counts => Object.fromEntries(names.map((name) => [name, 0]));

export interface Funnel {
  days: number;
  /** People who signed up in the window (at most `MAX_RUNG_PEOPLE`), and whether more were left out. */
  people: number;
  cut: boolean;
  /** People per door (sign-up channel); `unknown` for an account with none. */
  doors: Counts;
  /** People per step per latest outcome. */
  steps: Record<string, Counts>;
  /** Connect moments per product per outcome, and failures per cause. */
  connects: Record<string, Counts>;
  causes: Counts;
  /** People per life rung now, and at each checkpoint that has passed for them. */
  rungs: { now: Counts; day1: Counts; day7: Counts };
  /** People who have each catalog entry. */
  has: Counts;
  /** People with a second Gmail. */
  secondGmail: number;
  /** People who have left: no 1:1 text to Tex in `LEFT_AFTER_DAYS` days (`hasLeft`). */
  left: number;
}

/**
 * The Lab's onboarding map, as counts over the people who signed up in the last `days` days: never a person. A
 * developer's question (checked by the caller, `lib/gatewayRoutes/texOnboarding.ts`).
 */
export const funnel = internalQuery({
  args: { days: v.optional(v.number()), at: v.optional(v.number()) },
  handler: async (ctx, args): Promise<Funnel> => {
    const now = args.at ?? Date.now();
    const days = Math.min(MAX_FUNNEL_DAYS, Math.max(1, Math.round(typeof args.days === "number" && Number.isFinite(args.days) ? args.days : 30)));
    const { users, cut } = await peopleSince(ctx, now - days * DAY_MS);
    const out: Funnel = {
      days,
      people: users.length,
      cut,
      doors: zeros([...SIGNUP_CHANNELS, "unknown"]),
      steps: Object.fromEntries(ONBOARDING_STEPS.map((step) => [step, zeros(STEP_OUTCOMES)])),
      connects: Object.fromEntries(CONNECT_PRODUCTS.map((product) => [product, zeros(CONNECT_OUTCOMES)])),
      causes: {},
      rungs: { now: zeros(LIFE_RUNGS), day1: zeros(LIFE_RUNGS), day7: zeros(LIFE_RUNGS) },
      has: zeros(CAPABILITIES),
      secondGmail: 0,
      left: 0,
    };
    for (const user of users) {
      const channel = await ctx.db.query("signupChannels").withIndex("by_user", (q) => q.eq("userId", user._id)).first();
      out.doors[channel?.channel ?? "unknown"] += 1;
      const facts = await factsOf(ctx, user._id);
      if (facts === null) continue;
      const latest = new Map<string, string>();
      for (const step of facts.steps) latest.set(step.name, step.outcome);
      for (const [step, outcome] of latest) out.steps[step][outcome] += 1;
      if (facts.gmail.filter((span) => span.at <= now && (span.until === undefined || span.until > now)).length >= 2) out.secondGmail += 1;
      for (const row of await eventsOf(ctx, user._id)) {
        if (row.kind !== "connect" || row.outcome === undefined || out.connects[row.name]?.[row.outcome] === undefined) continue;
        out.connects[row.name][row.outcome] += 1;
        if (row.outcome === "failed") out.causes[row.cause ?? "other"] = (out.causes[row.cause ?? "other"] ?? 0) + 1;
      }
      const rungs = rungsOf(facts, now);
      if (rungs.now !== null) out.rungs.now[rungs.now] += 1;
      if (rungs.day1 !== null) out.rungs.day1[rungs.day1] += 1;
      if (rungs.day7 !== null) out.rungs.day7[rungs.day7] += 1;
      for (const name of CAPABILITIES) if (rungs.has[name]) out.has[name] += 1;
      if (rungs.left) out.left += 1;
    }
    return out;
  },
});

export interface OnboardingExport {
  /** Events since `since`, oldest first: whose account (MAC'd by the gateway before anything is written) and codes. */
  events: { at: number; userId: string; kind: string; name: string; outcome?: string; cause?: string; value?: number }[];
  /** One per person who signed up in the last `rungDays`: their rung now, at each passed checkpoint, and what they have. */
  rungs: { userId: string; joined: number; now: LifeRung; day1: LifeRung | null; day7: LifeRung | null; has: Capability[]; lastText: number | null }[];
  cut: boolean;
}

/** What the usage source writes into `onboarding.csv` and `rungs.csv` (`usagePeople.exportRows`). */
export async function exportOnboarding(ctx: QueryCtx, since: number, rungSince: number, maxRows: number, now: number): Promise<OnboardingExport> {
  const rows = await ctx.db
    .query("texOnboardingEvents")
    .withIndex("by_at", (q) => q.gte("at", since))
    .take(maxRows + 1);
  let cut = rows.length > maxRows;
  const events = rows.slice(0, maxRows).map((row) => ({
    at: row.at,
    userId: row.userId as string,
    kind: row.kind,
    name: row.name,
    ...(row.outcome === undefined ? {} : { outcome: row.outcome }),
    ...(row.cause === undefined ? {} : { cause: row.cause }),
    ...(row.value === undefined ? {} : { value: row.value }),
  }));
  const people = await peopleSince(ctx, rungSince);
  if (people.cut) cut = true;
  const rungs: OnboardingExport["rungs"] = [];
  for (const user of people.users) {
    const facts = await factsOf(ctx, user._id);
    if (facts === null) continue;
    const found = rungsOf(facts, now);
    if (found.now === null) continue;
    rungs.push({ userId: user._id as string, joined: facts.joined, now: found.now, day1: found.day1, day7: found.day7, has: CAPABILITIES.filter((name) => found.has[name]), lastText: facts.lastText });
  }
  return { events, rungs, cut };
}

/**
 * The person's own onboarding state, for their own Tex's Nudge (its tagged offer list,
 * capability-ladder design B2a: "Tex is given each person's state each turn, as information"): their life rung now and
 * the catalog marks they have, and whether an AI app of their own is connected (`aiApp`, null when it couldn't tell).
 * That one is beside the marks, not one of them: the marks also make the rungs and the funnel. Only the owner of their personal workspace, off the token's own grant (`clearOwner`,
 * the mail-health rule); null for anyone else. Codes and booleans only, never a word or another person.
 */
export const stateForOwner = internalQuery({
  args: { hashedAccessToken: v.string(), expectedWorkspaceId: v.string() },
  returns: v.union(v.null(), v.object({ rung: v.union(v.null(), v.string()), has: v.record(v.string(), v.boolean()), aiApp: v.union(v.null(), v.boolean()) })),
  handler: async (ctx, args) => {
    const cleared = await clearOwner(ctx, args.hashedAccessToken, args.expectedWorkspaceId);
    if (cleared === null) return null;
    const facts = await factsOf(ctx, cleared.userId);
    if (facts === null) return null;
    const now = Date.now();
    return { rung: lifeRung(facts, now), has: capabilitiesAt(facts, now), aiApp: await aiAppConnected(ctx, cleared.userId) };
  },
});
