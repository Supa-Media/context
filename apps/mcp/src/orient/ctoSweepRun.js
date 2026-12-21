/**
 * The CTO sweep's hourly run (SUPA-266 item 3), from the gateway's cron (`CTO_SWEEP_CRON`, `index.js` `scheduled`).
 *
 * The seat: `CONTEXT_CTO_SWEEP_SEAT` is `<workspace slug or id> <@owner> <bot> [<position>]`, the workspace, the person whose bot
 * holds the sweep's seat, that bot's mail name, and the seat (default `pos-3`). It is a plain `[vars]` line of names (the slug
 * is resolved to the workspace's id by the control plane when it mints the grant), not a secret (Linus, 2026-12-20). Unset, the run skips: staging and previews,
 * which inherit the cron, read nothing. The bot only opens the door: the run reads the live chart and, when another bot
 * holds the seat, ends that grant and opens one as the holder (the same owner's bot), so handing the seat over (Linus to
 * Torvalds, 2026-12-20) needs no change to the value. A seat nobody holds, or a person holds, skips the run.
 *
 * A run, as that bot, through the same short-lived bot-run grant a runner alert uses (`botRunner/gate.js`
 * `openForBot`: the card must be the named person's own, and the grant ends when the run does):
 *   1. reads the live office, the 24h obligation log and the lifecycle sheets at the seat's clearance
 *      (`ctoSweepContext.js`), and GitHub with a read-only App token (`ctoSweepGithub.js`);
 *   2. plans (`ctoSweep.js` `planCtoSweep`), with the keys mailed in the last 24 hours from the bot's own ledger note,
 *      `<card folder>/cto-sweep-sent.md`;
 *   3. mails each finding to its owner, position to position (`inbox/mail/direct`, `to: role:<id>`, kind ask), as the
 *      seat, and saves the ledger. Nothing is sent, and nothing is written, when all is clear.
 *
 * It never throws into the cron: a failure is one log line with a reason and no words.
 */

import { createControlPlane } from "../controlPlane.js";
import { attachLinkCalls } from "../http/routing.js";
import { bindBot } from "../mail/boundBot.js";
import { resolveSession, storeForSession } from "../session.js";
import { callToolForSession } from "../tools/session.js";
import { runnerCard } from "../botRunner/cards.js";
import { openForBot } from "../botRunner/gate.js";
import { CTO_SWEEP_DEDUP_MS, ctoSweepOn, runCtoSweep } from "./ctoSweep.js";
import { officeSnapshot, queuedProjects, verifiedLiveProjects } from "./ctoSweepContext.js";
import { readGithubSnapshot } from "./ctoSweepGithub.js";

const SEAT = /^([A-Za-z0-9_-]{1,64})\s+@?([a-z0-9][a-z0-9-]{0,39})\s+([a-z0-9][a-z0-9-]{0,39})(?:\s+([a-z0-9][a-z0-9-]{0,63}))?$/i;
export const LEDGER_NAME = "cto-sweep-sent.md";

/** `CONTEXT_CTO_SWEEP_SEAT` read, or null when unset or malformed. */
export function sweepSeatOf(env) {
  const match = SEAT.exec(String(env?.CONTEXT_CTO_SWEEP_SEAT ?? "").trim());
  return match ? { workspaceId: match[1], owner: match[2].toLowerCase(), bot: match[3].toLowerCase(), seat: match[4] ?? "pos-3" } : null;
}

/** The ledger's keys still inside the dedup window, from its JSON block; an unreadable ledger is empty. */
export function ledgerKeys(text, now, windowMs = CTO_SWEEP_DEDUP_MS) {
  const block = /```json\n([\s\S]*?)\n```/.exec(String(text ?? ""));
  if (!block) return {};
  try {
    const parsed = JSON.parse(block[1]);
    const kept = {};
    for (const [key, at] of Object.entries(parsed ?? {})) if (Number.isFinite(at) && now - at < windowMs) kept[key] = at;
    return kept;
  } catch {
    return {};
  }
}

export function ledgerNote(keys, now) {
  return [
    "# CTO sweep: mailed in the last 24 hours",
    "",
    `The hourly CTO sweep (SUPA-266) keeps here the findings it mailed, so it does not ask the same owner twice in a day. Written by the sweep; last run ${new Date(now).toISOString()}.`,
    "",
    "```json",
    JSON.stringify(keys, null, 1),
    "```",
    "",
  ].join("\n");
}

const textOf = (answer) => (Array.isArray(answer?.content) ? answer.content.map((part) => part?.text ?? "").join("\n") : "");

/** A green PR's owner: the seat of the bot its branch is named for (`workhorse/…`), else the PR checks seat. */
export function routePrs(prs, owners) {
  return (prs ?? []).map((pr) => {
    const prefix = String(pr.branch ?? "").split("/")[0].toLowerCase();
    return { ...pr, owner: owners.byBot?.[prefix] ?? owners.prs ?? owners.seat };
  });
}

/** The handle of the bot the live office seats in `seat`, or null when nobody, or a person, holds it. */
export function seatHolder(office, seat) {
  const found = (Array.isArray(office?.positions) ? office.positions : []).find((each) => each?.id === seat || (Array.isArray(each?.aliases) && each.aliases.includes(seat)));
  if (!found || found.kind === "human" || found.holder?.kind === "human") return null;
  const handle = found.holder?.handle ?? found.actor;
  return typeof handle === "string" && handle !== "" ? handle.toLowerCase() : null;
}

/** A bot-run grant for `bot`, one of the seat owner's own bots, or `{ skipped }`. */
async function openSeat(seat, bot, env, gate) {
  const body = { workspaceId: seat.workspaceId, bot, owner: seat.owner, botName: bot };
  try {
    return await openForBot(body, seat.owner, { owner: `@${seat.owner}`, bot }, env, gate);
  } catch {
    return { skipped: true };
  }
}

/** The cron's entry. `deps` are injectable for tests. */
export async function scheduledCtoSweep(env, deps = {}) {
  const { controlPlane = createControlPlane(env), openStore = storeForSession, resolve = resolveSession, findCard = runnerCard, attach = attachLinkCalls, callTool = callToolForSession, bind = bindBot, github = readGithubSnapshot, now = Date.now(), log = defaultLog } = deps;
  if (!ctoSweepOn(env)) return log({ event: "cto_sweep_skipped", reason: "flag_off" }) ?? { skipped: "flag_off" };
  const seat = sweepSeatOf(env);
  if (seat === null) return log({ event: "cto_sweep_skipped", reason: "no_seat" }) ?? { skipped: "no_seat" };
  const gate = { controlPlane, openStore, resolve, findCard, attach };
  let where = { owner: `@${seat.owner}`, bot: seat.bot };
  let opened = await openSeat(seat, seat.bot, env, gate);
  if (opened.skipped) return log({ event: "cto_sweep_skipped", reason: "no_grant" }) ?? { skipped: "no_grant" };
  // Run as whichever bot the live chart seats in the position, not the configured one.
  const office = await Promise.resolve(opened.store?.objectBots?.orgLive?.()).catch(() => null);
  const holder = seatHolder(office, seat.seat);
  if (holder === null) {
    await controlPlane.botRunEnd(seat.workspaceId, where).catch(() => null);
    return log({ event: "cto_sweep_skipped", reason: "seat_unheld" }) ?? { skipped: "seat_unheld" };
  }
  if (holder !== seat.bot) {
    await controlPlane.botRunEnd(seat.workspaceId, where).catch(() => null);
    where = { owner: `@${seat.owner}`, bot: holder };
    opened = await openSeat(seat, holder, env, gate);
    if (opened.skipped) return log({ event: "cto_sweep_skipped", reason: "holder_no_grant" }) ?? { skipped: "holder_no_grant" };
  }
  const { store, session, card } = opened;
  const folder = card.path.endsWith("/about.md") ? card.path.slice(0, -"/about.md".length) : null;
  const ledgerPath = folder ? `${folder}/${LEDGER_NAME}` : null;
  const read = async (path) => {
    const found = await store.get(path);
    return found && typeof found.text === "function" ? await found.text() : null;
  };
  const glob = async (query) => textOf(await callTool({ name: "search", arguments: { query, args: { glob: true, limit: 1000 } } }, store, session));
  let result = { skipped: "failed" };
  try {
    const ledger = ledgerPath ? ledgerKeys(await read(ledgerPath).catch(() => null), now) : {};
    const readers = {
      snapshot: async () => {
        const bots = store.objectBots;
        const [office, log24] = await Promise.all([bots?.orgLive?.() ?? null, bots?.obligationLog?.({ window: "24h" }) ?? null]);
        const part = officeSnapshot(office, log24, { seat: seat.seat });
        const [gh, projects, queue] = await Promise.all([
          github(env, { nowMs: now }),
          verifiedLiveProjects({ listSheets: () => glob("projects/**/lifecycle.csv"), listAbouts: () => glob("projects/**/about.md"), read }),
          queuedProjects({ listAbouts: () => glob("projects/**/about.md"), read }),
        ]);
        const routed = gh === null ? {} : {
          main: gh.main ? { ...gh.main, owner: part.owners.main } : undefined,
          deploys: (gh.deploys ?? []).map((deploy) => ({ ...deploy, owner: part.owners.deploys })),
          prs: routePrs(gh.prs, part.owners),
        };
        return { bots: part.bots, obligations: part.obligations, projects: projects.map((project) => ({ ...project, owner: part.owners.closer })), queue, closerSeat: part.owners.closer, ...routed, sent: new Set(Object.keys(ledger)), github: gh !== null };
      },
      send: async (mail) => {
        const answer = await callTool({ name: "write", arguments: { action: "mail", path: "inbox/mail/direct", args: { to: mail.to, kind: "ask", topic: mail.topic, text: mail.text, position: seat.seat } } }, store, session);
        // The refusal's own words (a tool error names a rule, never a note's content) so a failing send says why.
        if (answer?.isError === true) throw new Error(textOf(answer).slice(0, 160) || "not_sent");
        ledger[mail.key] = now;
      },
    };
    // Bound as the bot whose grant this is: the holder once the seat moved. Binding the configured bot instead made
    // every send go out as a bot that no longer holds the seat, and position mail refused all of them (Dec 20-21).
    await bind(store, { bot: where.bot, name: card.name }).catch(() => null);
    result = await runCtoSweep({ env, readers, now, log });
    if (result.sent > 0 && ledgerPath) await callTool({ name: "write", arguments: { path: ledgerPath, content: ledgerNote(ledger, now) } }, store, session).catch(() => null);
  } catch (error) {
    log({ event: "cto_sweep_failed", reason: String(error?.name ?? "Error").slice(0, 64) });
  } finally {
    await controlPlane.botRunEnd(seat.workspaceId, where).catch(() => null);
  }
  return result;
}

function defaultLog(fields) {
  try {
    console.log(JSON.stringify(fields));
  } catch {
    // Logging never breaks the run.
  }
}
