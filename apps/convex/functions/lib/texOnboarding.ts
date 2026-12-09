/**
 * TEX ONBOARDING METRICS: the words an onboarding event may use, and the life rung worked out from a person's facts
 * (`docs/decisions/data-and-metrics/onboarding-funnel.md`; Sayo's approval through Billy, 2026-11-30, `@supa`
 * `projects/tex-onboarding/metrics.md`).
 *
 * Pure: no database. `functions/texOnboarding.ts` gathers the facts and keeps the events; this file only says what is
 * allowed and what the facts add up to.
 *
 * - **Events are codes from closed lists.** A step, a connect or a fact, its name and its outcome are each one of
 *   the words below, and a failure's cause is a short code. Never a word the person wrote.
 * - **A rung is derived, never a gate.** It is read from facts with times, so the same facts give the same rung at
 *   any moment (now, a day after sign-up, a week after). Nothing here is a rule for Tex.
 * - **Any number here is a metric threshold, tuned later** (Sayo, 10:21 PM ET Nov 30: no hardcoded times; give Tex
 *   signals, not timers).
 */

/** The setup steps (A2) a person can be offered, finish, decline, skip or do on their own. */
export const ONBOARDING_STEPS = ["name", "handle", "about_you", "gmail", "curated_list", "checkin"] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];
export const STEP_OUTCOMES = ["offered", "done", "declined", "skipped", "own"] as const;
export type StepOutcome = (typeof STEP_OUTCOMES)[number];

/** What a connect attempt is for: a Google product, or another provider's connector. */
export const CONNECT_PRODUCTS = ["gmail", "calendar", "chat", "connector"] as const;
export type ConnectProduct = (typeof CONNECT_PRODUCTS)[number];
/**
 * A connect attempt's moments: `started` (sent to Google's screen), `returned` (came back from it with a code),
 * `finished` (the connection was saved) and `failed` (with a cause code). Started without returned is the drop-off
 * at Google's warning.
 */
export const CONNECT_OUTCOMES = ["started", "returned", "finished", "failed"] as const;
export type ConnectOutcome = (typeof CONNECT_OUTCOMES)[number];

/**
 * Facts Tex reports as numbers, each with the time it changed: how many About me areas are filled, how many real
 * asks Tex has handled, whether the morning check-in is on (1 or 0), whether they signed in on the web, and whether
 * a login was saved (the control plane records that one itself, when a vault add link is spent).
 */
export const ONBOARDING_FACTS = ["about_me_areas", "real_asks", "checkin_on", "web_sign_in", "saved_login"] as const;
export type OnboardingFact = (typeof ONBOARDING_FACTS)[number];

export const ONBOARDING_KINDS = ["step", "connect", "fact"] as const;
export type OnboardingKind = (typeof ONBOARDING_KINDS)[number];

/** A failure's cause: a short lower-case code (`google_exchange_failed`), never a message. */
export const CAUSE = /^[a-z0-9_]{1,40}$/;
/** A fact's value is a small whole number; past this it says nothing a threshold needs. */
export const MAX_FACT_VALUE = 100;

/** Metric thresholds (tune later): About me areas for rung (c), real asks for Habit. */
export const KNOWN_AREAS = 2;
export const HABIT_ASKS = 3;
/** Metric threshold (tune later): no 1:1 text to Tex in this many days, and they have left (A6 "left"). */
export const LEFT_AFTER_DAYS = 14;

export type OnboardingEvent =
  | { kind: "step"; name: OnboardingStep; outcome: StepOutcome }
  | { kind: "connect"; name: ConnectProduct; outcome: ConnectOutcome; cause?: string }
  | { kind: "fact"; name: OnboardingFact; value: number };

const has = <T extends string>(list: readonly T[], value: unknown): value is T => typeof value === "string" && (list as readonly string[]).includes(value);

/** One event, checked against the lists, or null. Anything else on the object is dropped. */
export function onboardingEventOf(raw: unknown): OnboardingEvent | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { kind, name, outcome, cause, value } = raw as Record<string, unknown>;
  if (kind === "step" && has(ONBOARDING_STEPS, name) && has(STEP_OUTCOMES, outcome)) return { kind, name, outcome };
  if (kind === "connect" && has(CONNECT_PRODUCTS, name) && has(CONNECT_OUTCOMES, outcome)) {
    if (outcome === "failed" && typeof cause === "string" && CAUSE.test(cause)) return { kind, name, outcome, cause };
    return { kind, name, outcome };
  }
  if (kind === "fact" && has(ONBOARDING_FACTS, name) && typeof value === "number" && Number.isInteger(value) && value >= 0) {
    return { kind, name, value: Math.min(value, MAX_FACT_VALUE) };
  }
  return null;
}

/** A Google error code (`GOOGLE_EXCHANGE_FAILED`) as a cause code. */
export const causeOf = (code: string): string => {
  const cleaned = code.toLowerCase().replace(/[^a-z0-9_]/g, "_").slice(0, 40);
  return CAUSE.test(cleaned) ? cleaned : "other";
};

/** When something held: from `at`, until `until` when it stopped (a disconnect, a paused routine). */
export interface Span {
  at: number;
  until?: number;
}

/** Everything a rung is worked out from, each with its time. Ids and times only. */
export interface PersonFacts {
  /** When the account was made. */
  joined: number;
  /** When they had a handle (their personal workspace), or null. */
  handle: number | null;
  /** Each connected Gmail, each calendar, each connector besides Google, each routine in `tex/routines/`. */
  gmail: Span[];
  calendar: Span[];
  connectors: Span[];
  routines: Span[];
  /** Setup steps, oldest first. */
  steps: { at: number; name: OnboardingStep; outcome: StepOutcome }[];
  /** Reported facts, oldest first: the latest at or before a moment is its value then. */
  facts: { at: number; name: OnboardingFact; value: number }[];
  /** When they last texted Tex 1:1 (their latest texted 1:1 turn), or null when they never have. */
  lastText: number | null;
}

export const LIFE_RUNGS = ["a", "b", "c", "d"] as const;
export type LifeRung = (typeof LIFE_RUNGS)[number];

/** The capability catalog's "has it" marks (B2a), rung 4 (groups) after launch. */
export const CAPABILITIES = ["habit", "calendar", "email", "checkins", "connectors", "logins", "knows_context"] as const;
export type Capability = (typeof CAPABILITIES)[number];

const heldAt = (spans: Span[], t: number): number => spans.filter((s) => s.at <= t && (s.until === undefined || s.until > t)).length;

function factAt(facts: PersonFacts["facts"], name: OnboardingFact, t: number): number {
  let value = 0;
  for (const fact of facts) if (fact.name === name && fact.at <= t) value = fact.value;
  return value;
}

function stepAt(steps: PersonFacts["steps"], name: OnboardingStep, t: number): StepOutcome | null {
  let outcome: StepOutcome | null = null;
  for (const step of steps) if (step.name === name && step.at <= t) outcome = step.outcome;
  return outcome;
}

/** A step is behind them when they did it (offered or on their own) or said no to it; an offer alone is not. */
const settled = (outcome: StepOutcome | null): boolean => outcome !== null && outcome !== "offered";

/**
 * The life rung at `t` (B2a): the highest rung whose facts hold, in any order.
 *
 * - (d) Active: a routine (or the check-in) is on, and something besides Gmail is connected or a login is saved.
 * - (c) Known: About me has at least `KNOWN_AREAS` areas.
 * - (b) Set up: a handle, Gmail connected or its step settled, and the about-you step settled.
 * - (a) Knows nothing: an account, and none of the above.
 *
 * Null before the account was made.
 */
export function lifeRung(facts: PersonFacts, t: number): LifeRung | null {
  if (facts.joined > t) return null;
  const routine = heldAt(facts.routines, t) > 0 || factAt(facts.facts, "checkin_on", t) > 0;
  const beyondGmail = heldAt(facts.calendar, t) > 0 || heldAt(facts.connectors, t) > 0 || factAt(facts.facts, "saved_login", t) > 0;
  if (routine && beyondGmail) return "d";
  if (factAt(facts.facts, "about_me_areas", t) >= KNOWN_AREAS) return "c";
  const handle = facts.handle !== null && facts.handle <= t;
  const gmail = heldAt(facts.gmail, t) > 0 || settled(stepAt(facts.steps, "gmail", t));
  if (handle && gmail && settled(stepAt(facts.steps, "about_you", t))) return "b";
  return "a";
}

/** Which catalog entries they have at `t` (B2a "Has it when"). */
export function capabilitiesAt(facts: PersonFacts, t: number): Record<Capability, boolean> {
  return {
    habit: factAt(facts.facts, "real_asks", t) >= HABIT_ASKS,
    calendar: heldAt(facts.calendar, t) > 0,
    email: heldAt(facts.gmail, t) > 0,
    checkins: factAt(facts.facts, "checkin_on", t) > 0,
    connectors: heldAt(facts.connectors, t) > 0,
    logins: factAt(facts.facts, "saved_login", t) > 0,
    knows_context: factAt(facts.facts, "web_sign_in", t) > 0,
  };
}

/** The checkpoints the rung metric is read at, after sign-up (metric checkpoints, tune later). */
export const RUNG_CHECKPOINTS = Object.freeze({ day1: 1, day7: 7 });

const LEFT_MS = LEFT_AFTER_DAYS * 86_400_000;

/**
 * Whether they have left at `now` (A6, B2a's "left"): their account is at least `LEFT_AFTER_DAYS` old and they have
 * not texted Tex 1:1 in that long (never texting counts from sign-up). Derived, never stored, never a gate: a text
 * brings them back. Read at `now` only, since `lastText` is their latest text, not one at a past moment.
 */
export function hasLeft(facts: PersonFacts, now: number): boolean {
  if (facts.joined + LEFT_MS > now) return false;
  return (facts.lastText ?? facts.joined) + LEFT_MS <= now;
}
