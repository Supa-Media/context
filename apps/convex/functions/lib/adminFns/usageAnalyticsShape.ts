/**
 * THE USAGE TAB'S SHAPE: what `usageAnalytics.report` returns, in one place so
 * the action and the screen agree. Hosts, days, cleaned routes, fixed button
 * names and counts; never a person or an address. See `./usageAnalytics.ts`.
 */

import { v, type Infer } from "convex/values";

const day = v.object({ day: v.string(), count: v.number() });

const site = v.object({
  host: v.string(),
  /** Sessions on the host in the window. */
  visits: v.number(),
  /** People (PostHog's merged persons) on the host in the window. */
  visitors: v.number(),
  priorVisits: v.number(),
  priorVisitors: v.number(),
  /** Sessions per day, oldest first, every day of the window. */
  daily: v.array(day),
});

const time = v.object({
  sessions: v.number(),
  people: v.number(),
  medianSeconds: v.number(),
  averageSeconds: v.number(),
  totalSeconds: v.number(),
});

const page = v.object({ route: v.string(), views: v.number(), people: v.number() });
const button = v.object({ button: v.string(), clicks: v.number(), people: v.number() });

const funnel = v.object({
  id: v.string(),
  steps: v.array(v.object({ key: v.string(), people: v.number() })),
});
const outcome = v.object({ event: v.string(), result: v.string(), attempts: v.number(), people: v.number() });

/** Sessions and the people behind them (PostHog's merged persons). */
const reach = v.object({ visits: v.number(), unique: v.number() });

const audienceSite = v.object({
  /** A host, or `both`: somebody on both is one person there once they signed in. */
  site: v.string(),
  /** Not signed in when they came, and somebody scrolled, tapped or typed. */
  people: reach,
  signedIn: reach,
  /** Left without doing anything the page could see. */
  unclear: reach,
  /** Crawlers and automated browsers the SDK recognized; in no other figure. */
  bots: v.number(),
  /** Visits by `people` that started in each hour of the week, Monday 12 AM first, Eastern Time: 168 of them. */
  hours: v.array(v.number()),
  /** Visits by `people` from each source in `VISIT_SOURCES`, most first. */
  sources: v.array(v.object({ source: v.string(), visits: v.number() })),
});

const audience = v.object({
  /** What was counted, in ms: whole days (UTC) as the tiles count them, or the last 24 clock hours. */
  from: v.number(),
  until: v.number(),
  /** The first visit whose source was recorded, in ms; `null` before there is one. */
  since: v.union(v.number(), v.null()),
  sites: v.array(audienceSite),
});

export type UsageAudience = Infer<typeof audience>;
export type UsageAudienceSite = Infer<typeof audienceSite>;
export type UsageFunnel = Infer<typeof funnel>;
export type UsageOutcome = Infer<typeof outcome>;

/** Hosted sites by visits, most first, counted by the router (`websites/siteVisits.ts`); `null` when nobody can say. */
const hosted = v.optional(v.union(v.array(v.object({ site: v.string(), visits: v.number(), topPage: v.string() })), v.null()));

export const usageAnalyticsValidator = v.union(
  /** No PostHog key on this deployment. */
  v.object({ connected: v.literal(false), hosted }),
  /** PostHog could not be asked; the words are ours, never PostHog's body. */
  v.object({ connected: v.literal(true), error: v.string(), hosted }),
  v.object({
    connected: v.literal(true),
    error: v.null(),
    days: v.number(),
    sites: v.array(site),
    /** `null` when no session was counted in that window. */
    time: v.union(time, v.null()),
    priorTime: v.union(time, v.null()),
    /** The most viewed cleaned routes, most first. */
    pages: v.array(page),
    /** The most pressed named buttons, most first. */
    buttons: v.array(button),
    // Optional for a frontend receiving the new bundle before its backend.
    funnels: v.optional(v.array(funnel)),
    outcomes: v.optional(v.array(outcome)),
    /** `null` when PostHog could not count it; the rest of the page still stands. */
    audience: v.optional(v.union(audience, v.null())),
    hosted,
  }),
);

export type UsageAnalytics = Infer<typeof usageAnalyticsValidator>;
export type UsageSite = Infer<typeof site>;
export type UsageTime = Infer<typeof time>;
export type UsagePageRow = Infer<typeof page>;
export type UsageButtonRow = Infer<typeof button>;
