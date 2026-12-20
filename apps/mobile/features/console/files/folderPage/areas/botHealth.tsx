/**
 * A bot's health, one word and one line why, from what every workspace member can already read: its webhook row
 * (`apps/convex/functions/botHooks.ts` `botHookList`: last call, its HTTP reply), when it last checked in
 * (`orient { check: true }`, the state's `checks`) and the last run of each routine sent to it (`areaRoutines.ts`:
 * outcome, answeredAt). A bot reaches Context one of two ways: a webhook Context calls, or checking in every 15 minutes
 * for what is new (Dev, 2026-11-27: "as long as the agent is pinging every 5 minutes it can be in good standing";
 * Dev2, 2026-12-08: the check-in SLO is 15 minutes, to spare the bots' usage).
 *
 * A bot with a webhook row:
 *   last call failed or didn't reach                 → Webhook failing  (crit)
 *   a routine sent >1 h ago this week, no answer yet → Not answering    (warn)
 *   never called                                     → Not tried yet    (grey)
 *   a routine answered this week, or a check-in now  → Answering        (ok)
 *   otherwise: calls land, nothing answered yet      → Reachable        (ok)
 * A delivered call is not an answer (Dev, 2026-11-27: "fix these PLEASE"): a Grok bot's webhook took every routine
 * while the bot answered none until its person wrote in its chat, and the card said Answering.
 * A bot with none whose card says `reach: mail`, or that has checked in:
 *   never checked in                                 → Not checking yet (grey, hollow)
 *   three of its checks missed                       → Offline          (crit)
 *   a routine sent >1 h ago this week, no answer yet → Not answering    (warn)
 *   otherwise                                        → Online           (ok)
 * A bot Context runs (`runs_on: cloudflare`), whatever its webhook row (Dev, 2026-12-13):
 *   mail unread past its batch window and a run      → Offline          (crit)
 *   a routine sent >1 h ago this week, no answer yet → Not answering    (warn)
 *   otherwise                                        → Online           (ok)
 * Any other bot                                      → Not set up       (grey, hollow)
 * A bot whose card says `paused: true`               → Paused           (grey), never offline, whatever else is true
 *
 * Presence is agent mail v2's change 7 (Seyi, 2026-12-05): every check is a heartbeat, three missed checks of the
 * bot's own cadence (its card's `checks_every:`, 15 min with none) is offline, and a paused bot is paused
 * (`@context/shared/src/botPresence.cjs`, which the gateway's roster reads too).
 */

import { createContext, useContext, type ReactNode } from "react";
import { mailJoinName } from "@context/shared/src/areaBots.cjs";
import { cadenceWords, DEFAULT_CHECK_MINUTES, offlineAfterMs, presenceOf } from "@context/shared/src/botPresence.cjs";
import { View } from "react-native";
import { Text } from "../../../../design/components/Text";
import { StatusWords, type StatusTone as WordsTone } from "../../../../design/components/StatusWords";
import { useColors } from "../../../../design/theme";
import { radii } from "../../../../design/tokens";
import { clockAt, type RoutineStateNow } from "./areaRoutines";
import type { BotFeedback, BotScorecard } from "./botScorecard";
import type { ObligationWindows } from "./botObligations";
import { cardSlug } from "./seat";
import type { HookRow } from "./PanelBotHook";

export type HealthState = "not set up" | "webhook failing" | "not answering" | "not tried" | "reachable" | "answering" | "not checking" | "stopped checking" | "checking" | "paused";
export type HealthTone = "ok" | "warn" | "crit" | "quiet";

export interface RunFacts {
  readonly lastAt: number | null;
  readonly outcome: "sent" | "held" | "no_bot" | "failed" | null;
  readonly answeredAt: number | null;
}

export interface BotHealth {
  readonly state: HealthState;
  readonly tone: HealthTone;
  /** "Answering", "Webhook failing". */
  readonly word: string;
  /** One line why: "Last call answered (200) · today 9:04 am". */
  readonly why: string;
  /** "3 of 4 routines answered this week", or null with none sent this week. */
  readonly routines: string | null;
  /** The bad states, which the list sorts first within a group. */
  readonly bad: boolean;
  /** How Context reaches it: its webhook, its check-ins, or nothing yet. */
  readonly via: "webhook" | "check" | null;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** Three missed check-ins at the default 15 minutes: a bot that hasn't checked in 45 minutes is offline. */
export const CHECK_STALE_MS = offlineAfterMs(DEFAULT_CHECK_MINUTES);
const WEEK = 7 * 24 * HOUR;

/** How the bot reaches Context: its card's `reach` and when it last checked in, if ever. */
export interface ReachFacts {
  readonly reach?: string | null;
  readonly checkedAt?: number | null;
  /** Minutes between its checks, its card's `checks_every:`; 15 with none. */
  readonly minutes?: number;
  /** Its card says it is paused. */
  readonly paused?: boolean;
  /** Context runs it (`runs_on: cloudflare`): its mail batch window in minutes. */
  readonly managedBatch?: number;
  /** When the oldest mail it hasn't read arrived, if any. */
  readonly unreadSince?: number | null;
}

/** What the card adds to its health: its cadence and whether it is paused. */
export type CardPresence = Pick<ReachFacts, "minutes" | "paused" | "managedBatch">;

/** A card's cadence and pause, as its health reads them. */
export function cardPresence(card: { readonly checksEvery?: number; readonly paused?: boolean; readonly managedBatch?: number } | null | undefined): CardPresence {
  return {
    ...(card?.checksEvery === undefined ? {} : { minutes: card.checksEvery }),
    ...(card?.paused === true ? { paused: true } : {}),
    ...(card?.managedBatch === undefined ? {} : { managedBatch: card.managedBatch }),
  };
}

const ago = (at: number, now: number) => {
  const minutes = Math.max(0, Math.round((now - at) / MINUTE));
  return minutes === 0 ? "just now" : `${minutes} min ago`;
};

/**
 * When a managed bot last ran, relative within a day and then a clock time (UI guide 8-copy, numbers and times): "5 min
 * ago", "3 hr ago", "yesterday 3:10 am". A managed bot stays Online however long it is quiet, so minutes alone would
 * read "600 min ago" overnight (Urkel's review of #759).
 */
const since = (at: number, now: number) => {
  if (now - at < HOUR) return ago(at, now);
  if (now - at < 24 * HOUR) return `${Math.floor((now - at) / HOUR)} hr ago`;
  return clockAt(at, now);
};

export function botHealth(row: HookRow | null, runs: readonly RunFacts[], now: number, reach: ReachFacts = {}): BotHealth {
  const week = runs.filter((run) => run.lastAt !== null && now - run.lastAt < WEEK && (run.outcome === "sent" || run.outcome === "failed"));
  const answered = week.filter((run) => run.answeredAt !== null).length;
  const missed = week.filter((run) => run.answeredAt === null && run.lastAt !== null && now - run.lastAt > HOUR).length;
  const routines = week.length === 0 ? null : `${answered} of ${week.length} routine${week.length === 1 ? "" : "s"} answered this week`;
  const when = row?.lastCallAt == null ? "" : ` · ${clockAt(row.lastCallAt, now)}`;
  const checkedAt = reach.checkedAt ?? null;
  const minutes = reach.minutes ?? DEFAULT_CHECK_MINUTES;
  const via: BotHealth["via"] = row !== null ? "webhook" : reach.reach === "mail" || checkedAt !== null ? "check" : null;
  // Paused on its card: not expected to check in, so never offline and never a bad state (agent mail v2, change 7).
  if (reach.paused === true) return { state: "paused", tone: "quiet", word: "Paused", why: checkedAt === null ? "Paused. It isn't expected to check in." : `Paused · last check ${clockAt(checkedAt, now)}`, routines, bad: false, via };
  // Context runs it (Dev, 2026-12-13: "it should just be that it didnt miss its schedule"): no check-in cadence, and
  // whatever webhook its card once had is not how it is reached. Offline only when mail waited unread past its batch
  // window and a run.
  if (reach.managedBatch !== undefined) {
    const presence = presenceOf({ props: null, checkedAt, now, managedBatch: reach.managedBatch, unreadSince: reach.unreadSince ?? null });
    if (presence.state === "offline") return { state: "stopped checking", tone: "crit", word: "Offline", why: `Missed a run · mail waiting since ${clockAt(presence.overdueSince ?? now, now)}`, routines, bad: true, via: "check" };
    if (missed > 0) return { state: "not answering", tone: "warn", word: "Not answering", why: `It runs, but ${missed === 1 ? "a routine has" : `${missed} routines have`} no answer.`, routines, bad: true, via: "check" };
    return { state: "checking", tone: "ok", word: "Online", why: checkedAt === null ? "Runs when mail arrives." : `Runs when mail arrives · last run ${since(checkedAt, now)}`, routines, bad: false, via: "check" };
  }
  if (row === null && (reach.reach === "mail" || checkedAt !== null)) {
    if (checkedAt === null) return { state: "not checking", tone: "quiet", word: "Not checking yet", why: "It hasn't checked in yet.", routines, bad: true, via: "check" };
    const presence = presenceOf({ props: null, checkedAt, now, minutes });
    if (presence.state === "offline") return { state: "stopped checking", tone: "crit", word: "Offline", why: `Missed ${presence.missed} checks · last check ${clockAt(checkedAt, now)}`, routines, bad: true, via: "check" };
    if (missed > 0) return { state: "not answering", tone: "warn", word: "Not answering", why: `It checks in, but ${missed === 1 ? "a routine has" : `${missed} routines have`} no answer.`, routines, bad: true, via: "check" };
    return { state: "checking", tone: "ok", word: "Online", why: `Last check ${ago(checkedAt, now)}`, routines, bad: false, via: "check" };
  }
  if (row === null) return { state: "not set up", tone: "quiet", word: "Not set up", why: "No webhook, and it hasn't checked in, so nothing reaches it yet.", routines: null, bad: true, via: null };
  if (row.lastCallAt !== null && row.lastCallOk === false) {
    const why = row.lastCallStatus === 0 || row.lastCallStatus === null ? `Last call didn't reach it${when}` : `Last call failed (${row.lastCallStatus})${when}`;
    return { state: "webhook failing", tone: "crit", word: "Webhook failing", why, routines, bad: true, via: "webhook" };
  }
  if (missed > 0) {
    return { state: "not answering", tone: "warn", word: "Not answering", why: `Its webhook takes calls, but ${missed === 1 ? "a routine has" : `${missed} routines have`} no answer.`, routines, bad: true, via: "webhook" };
  }
  if (row.lastCallAt === null) return { state: "not tried", tone: "quiet", word: "Not tried yet", why: "Webhook saved. Nothing has called it yet.", routines, bad: false, via: "webhook" };
  // Answering is the bot's own answer, or its own check-in: its webhook taking a call says only that the call landed.
  const lastAnswer = Math.max(...week.map((run) => run.answeredAt ?? 0));
  if (answered > 0) return { state: "answering", tone: "ok", word: "Answering", why: `Last routine answered ${clockAt(lastAnswer, now)}`, routines, bad: false, via: "webhook" };
  if (checkedAt !== null && now - checkedAt < offlineAfterMs(minutes)) return { state: "answering", tone: "ok", word: "Answering", why: `Checks every ${cadenceWords(minutes)} · last check ${ago(checkedAt, now)}`, routines, bad: false, via: "webhook" };
  const waiting = week.length > 0 ? " No answer yet." : " No routines this week.";
  return { state: "reachable", tone: "ok", word: "Reachable", why: `Webhook took the last call (${row.lastCallStatus})${when}.${waiting}`, routines, bad: false, via: "webhook" };
}

/** A bot's mail waiting in notes this reader may read: unreplied, and of those not read by it (-1: not known). */
export interface BotMail {
  readonly unreplied: number;
  readonly unread: number;
}

/**
 * "2 unread · 5 unreplied", "5 unreplied", or null for none (projects/legible-messaging-state, Seyi 2026-12-01: "being
 * able to see in the chart and the bot page how many unread or unreplied things"). Unread is never more than unreplied.
 */
export function mailWords(mail: BotMail | undefined): string | null {
  if (mail === undefined || mail.unreplied <= 0) return null;
  return mail.unread > 0 ? `${mail.unread} unread · ${mail.unreplied} unreplied` : `${mail.unreplied} unreplied`;
}

/** What a page knows of every bot: its webhook row (null for none, undefined while asking) and its health. */
export interface BotLookups {
  readonly hookRowOf: (bot: string) => HookRow | null | undefined;
  /** Its mail waiting here; undefined while asking, or where the gateway doesn't count it. */
  readonly mailOf?: (bot: string) => BotMail | undefined;
  /** Its scorecard; undefined while asking, where the gateway doesn't count it, or for a bot with no mail logged. */
  readonly scorecardOf?: (bot: string) => BotScorecard | undefined;
  /** The kudos and critiques it was given; undefined for a reader the gateway sends none to. */
  readonly feedbackOf?: (bot: string) => readonly BotFeedback[] | undefined;
  /** Every bot's obligations and a test for this bot's name, for its own rows; undefined where the gateway logs none. */
  readonly obligationsOf?: (bot: string) => { windows: ObligationWindows; same: (name: string) => boolean } | undefined;
  /** Its health; `reach` is its card's, where the caller has the card. */
  readonly healthOf: (bot: string, reach?: string | null, card?: CardPresence) => BotHealth | undefined;
}

const NOTHING: BotLookups = { hookRowOf: () => undefined, healthOf: () => undefined };

/**
 * The lookups from the workspace's webhook list (`botHookList`, which every member reads; undefined while asking)
 * and its routine state (`useAreaRoutineState`). A routine counts for the bot it was sent to; the state names it by
 * its mail name, as the webhook list does.
 */
export function botLookups(rows: readonly HookRow[] | undefined, state: RoutineStateNow, now: number): BotLookups {
  if (rows === undefined) return NOTHING;
  const key = (name: string) => cardSlug(mailJoinName(name));
  const hookRowOf = (bot: string) => rows.find((row) => key(row.bot) === key(bot)) ?? null;
  const runs = state === null || state === "loading" ? [] : state.routines;
  const checks = state === null || state === "loading" ? [] : (state.checks ?? []);
  const inbox = state === null || state === "loading" ? undefined : state.inbox;
  return {
    hookRowOf,
    mailOf: (bot) => {
      if (inbox === undefined) return undefined;
      const found = inbox.find((each) => key(each.bot) === key(bot));
      return found === undefined ? { unreplied: 0, unread: 0 } : { unreplied: found.count, unread: found.unread };
    },
    feedbackOf: (bot) => (state === null || state === "loading" || state.feedback === undefined ? undefined : state.feedback.filter((each) => key(each.recipient) === key(bot))),
    scorecardOf: (bot) => (state === null || state === "loading" ? undefined : state.scorecards?.find((each) => key(each.bot) === key(bot))),
    obligationsOf: (bot) => (state === null || state === "loading" || state.obligations === undefined ? undefined : { windows: state.obligations, same: (name) => key(name) === key(bot) }),
    healthOf: (bot, reach, card) =>
      botHealth(hookRowOf(bot), runs.filter((run) => run.bot !== null && key(run.bot) === key(bot)), now, {
        ...card,
        reach: reach ?? null,
        checkedAt: checks.find((check) => key(check.bot) === key(bot))?.at ?? null,
        unreadSince: inbox?.find((each) => key(each.bot) === key(bot))?.unreadSince ?? null,
      }),
  };
}

const BotLookupsContext = createContext<BotLookups>(NOTHING);

/** Gives everything under it the page's lookups; absent ones leave health unknown, drawn as nothing. */
export function BotLookupsScope({ lookups, children }: { lookups: BotLookups | undefined; children: ReactNode }) {
  return lookups === undefined ? <>{children}</> : <BotLookupsContext.Provider value={lookups}>{children}</BotLookupsContext.Provider>;
}

export const useBotHealth = (bot: string | null, reach?: string | null, card?: CardPresence): BotHealth | undefined => {
  const { healthOf } = useContext(BotLookupsContext);
  return bot === null ? undefined : healthOf(bot, reach, card);
};

/** The states where nothing reaches the bot yet, so Context has nothing to send it to. */
export const unreachable = (health: BotHealth | undefined) => health?.state === "not set up" || health?.state === "not checking";

export const useBotScorecard = (bot: string | null): BotScorecard | undefined => {
  const { scorecardOf } = useContext(BotLookupsContext);
  return bot === null || scorecardOf === undefined ? undefined : scorecardOf(bot);
};

export const useBotObligations = (bot: string | null) => {
  const { obligationsOf } = useContext(BotLookupsContext);
  return bot === null || obligationsOf === undefined ? undefined : obligationsOf(bot);
};

export const useBotFeedback = (bot: string | null): readonly BotFeedback[] | undefined => {
  const { feedbackOf } = useContext(BotLookupsContext);
  return bot === null || feedbackOf === undefined ? undefined : feedbackOf(bot);
};

export const useBotMail = (bot: string | null): BotMail | undefined => {
  const { mailOf } = useContext(BotLookupsContext);
  return bot === null || mailOf === undefined ? undefined : mailOf(bot);
};

/**
 * The chat list's unread mark (chat-ui-spec section 1): a count dot, with the mail words as its accessible label.
 * Nothing when no mail is unread.
 */
export function UnreadDot({ mail, testID }: { mail: BotMail | undefined; testID?: string }) {
  const colors = useColors();
  const words = mailWords(mail);
  if (words === null || mail === undefined || mail.unread <= 0) return null;
  return (
    <View
      testID={testID}
      accessibilityLabel={words}
      style={{ minWidth: 18, height: 18, borderRadius: radii.pill, paddingHorizontal: 5, alignItems: "center", justifyContent: "center", backgroundColor: colors.accent }}
    >
      <Text variant="treeMeta" style={{ color: colors.ground }}>{String(mail.unread)}</Text>
    </View>
  );
}

/** "2 unread · 5 unreplied" in muted meta text, the unread part in the warning ink; nothing when no mail waits. */
export function MailCounts({ mail, testID }: { mail: BotMail | undefined; testID?: string }) {
  const colors = useColors();
  const words = mailWords(mail);
  if (words === null || mail === undefined) return null;
  const [first, rest] = mail.unread > 0 ? [`${mail.unread} unread`, ` · ${mail.unreplied} unreplied`] : ["", words];
  return (
    <Text variant="treeMeta" numberOfLines={1} style={{ color: colors.muted }} testID={testID} accessibilityLabel={words}>
      {first === "" ? null : <Text variant="treeMeta" style={{ color: colors.warnText }}>{first}</Text>}
      {rest}
    </Text>
  );
}

export const useBotHookRow = (bot: string): HookRow | null | undefined => useContext(BotLookupsContext).hookRowOf(bot);

/** A health tone as `StatusWords` tone: warn waiting, crit blocked, ok on track, the rest quiet words. */
export function healthWordsTone(tone: HealthTone): WordsTone {
  return tone === "warn" ? "waiting" : tone === "crit" ? "blocked" : tone === "ok" ? "ok" : "quiet";
}

/** The health word as status words, one line: "Answering". */
export function HealthWord({ health, strong = false, testID }: { health: BotHealth; strong?: boolean; testID?: string }) {
  return (
    <StatusWords tone={healthWordsTone(health.tone)} variant={strong ? "tree" : "treeMeta"} testID={testID} accessibilityLabel={health.word}>
      {health.word}
    </StatusWords>
  );
}
