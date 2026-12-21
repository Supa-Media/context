/**
 * The proactive CTO sweep (SUPA-266, item 3; `projects/context-managed-cto`). Once an hour the CTO seat's checks run
 * without a Grok Bot routine: idle engineering bots, stalled or overdue obligations, red `main` and failed deploys,
 * green pull requests nobody merged, and verified-live projects not yet finished. It mails only the owner who must act,
 * by direct mail with an explicit `to`, and sends nothing when all is clear.
 *
 * This module is the decision half only: `planCtoSweep` takes a snapshot the readers built and returns the mails to
 * send. It makes no reads and no writes itself, so it runs the same in a test as in the scheduled handler. Readers
 * that gather the snapshot (the live office, the obligation log, lifecycle sheets, GitHub) are `ctoSweepContext.js`,
 * `ctoSweepGithub.js` and `ctoSweepRun.js`.
 *
 * Behind `CONTEXT_CTO_SWEEP`, on unless it says `off` (Linus, 2026-12-20 9:05 PM PT: "on for everyone by default
 * once wired"): off, `runCtoSweep` returns a skip and reads nothing. The run itself is `ctoSweepRun.js`.
 *
 * Routing (SUPA-266 item 4), behind `CONTEXT_CTO_ROUTING`, on unless it says `off`: a builder project nobody holds,
 * or one handed to the builder seat while its `builder:` still names another bot, wakes the builder seat (Forge) to
 * take it as its one holder; a project held by anyone else is never offered. A project whose Live step is done but
 * whose status is not finished wakes the closer seat (Closer) to verify and chase the project's owner, who alone
 * closes it. Holds, approvals, reviews and budgets stay with the project: the sweep only mails.
 *
 * Dedup: each finding has a stable `key`. A key already in `sent` (the keys mailed in the last 24 hours, kept by the
 * caller) is not mailed again, so an hourly run does not repeat yesterday's ask. A finding that clears drops out and
 * is not mailed as "resolved": silence is the signal.
 */

export const CTO_SWEEP_CRON = "7 * * * *";
export const CTO_SWEEP_DEDUP_MS = 24 * 3600 * 1000;
/** A bot with open work and no activity for this long counts as idle. */
export const IDLE_AFTER_MS = 60 * 60 * 1000;

/** A green PR younger than this is left alone: auto-merge usually lands it within minutes. */
export const GREEN_PR_AFTER_MS = 60 * 60 * 1000;

/** The builder seat (Forge, `context-builder-2`) woken when a builder project has no holder. */
export const BUILDER_SEAT = "role:context-builder-2";
/** The closeout seat (Closer, `project-closer`) woken to verify live evidence and chase the project owner. */
export const CLOSER_SEAT = "role:project-closer";
/** The names the builder seat answers to in a project's `assignee:` line: a project handed to it is routed to it. */
export const BUILDER_NAMES = ["forge", "context-builder-2", "role:context-builder-2"];
/** An assignee value that means nobody holds the project. */
const NO_HOLDER = new Set(["", "none", "unassigned", "nobody", "-"]);
const CLOSED = /^(finished|done|closed|cancel+ed|archived)\b/i;
const HELD = /^(hold|on hold|held|paused|blocked|parked)\b/i;

/**
 * Whether the routing half of the sweep (SUPA-266 item 4: builder queue to Forge, closeout to Closer) is on: anything
 * but `CONTEXT_CTO_ROUTING` set to off, 0 or false. It rides inside `CONTEXT_CTO_SWEEP`; off, the sweep sends no
 * queue wakes and a verified-live project goes to the closer seat with the old wording.
 */
export function ctoRoutingOn(env) {
  const value = String(env?.CONTEXT_CTO_ROUTING ?? "").trim().toLowerCase();
  return !(value === "off" || value === "0" || value === "false");
}

/**
 * Why a builder project is open to the builder seat, or null: unfinished, not held, and either held by nobody
 * ("unassigned") or handed to the builder seat by name while its `builder:` still names another bot ("handed-over",
 * work moved over from Workhorse's queue). A project another holder has is never eligible: the sweep never takes work
 * from its holder.
 */
export function queueEligible(project, names = BUILDER_NAMES) {
  if (!project?.id || !project.builder) return null;
  const status = String(project.status ?? "").trim();
  if (CLOSED.test(status) || HELD.test(status) || String(project.hold ?? "").trim() !== "") return null;
  const assignee = String(project.assignee ?? "").trim().toLowerCase();
  const builder = String(project.builder).trim().toLowerCase();
  if (NO_HOLDER.has(assignee)) return "unassigned";
  if (names.includes(assignee) && !names.includes(builder)) return "handed-over";
  return null;
}

/** Whether the sweep is on: anything but `CONTEXT_CTO_SWEEP` set to off, 0 or false. */
export function ctoSweepOn(env) {
  const value = String(env?.CONTEXT_CTO_SWEEP ?? "").trim().toLowerCase();
  return !(value === "off" || value === "0" || value === "false");
}

const text = (value, max = 200) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/**
 * Turns one snapshot into the mails owed this hour.
 *
 * @param {object} snapshot
 * @param {number} snapshot.now epoch ms
 * @param {Array<{bot, owner, openWork, lastActiveAt}>} [snapshot.bots] engineering bots and their open work
 * @param {Array<{bot, owner, flags: string[], oldestOpenMs}>} [snapshot.obligations] per-bot flags from the obligation log
 * @param {{state: 'red'|'green', sha, run}} [snapshot.main] the state of `main`
 * @param {Array<{environment, run, owner}>} [snapshot.deploys] failed deploys, newest first
 * @param {Array<{repo, number, owner, green, mergeable, title, updatedAt}>} [snapshot.prs] open pull requests; one
 *   with HOLD in its title, or updated within `GREEN_PR_AFTER_MS`, is not a finding
 * @param {Array<{id, status, live, owner, projectOwner}>} [snapshot.projects] projects whose live check is verified but
 *   status is not finished. Routing on: Closer is woken to verify and chase `projectOwner`, who alone closes it. Off:
 *   the mail goes to `owner` (the closer seat) as before.
 * @param {string} [snapshot.closerSeat] where the closer wake goes (default `CLOSER_SEAT`)
 * @param {string} [snapshot.builderSeat] where the builder-queue wake goes (default `BUILDER_SEAT`)
 * @param {Array<{id, path, builder, assignee, status, hold}>} [snapshot.queue] builder projects; one `queueEligible`
 *   passes is offered to the builder seat. A project another holder has is never offered.
 * @param {boolean} [snapshot.routing] false turns item 4 routing off (`ctoRoutingOn`)
 * @param {Set<string>} [snapshot.sent] keys already mailed within the dedup window
 * @returns {{mails: Array<{key, to, topic, text}>, skipped: number}}
 */
export function planCtoSweep(snapshot = {}) {
  const now = Number(snapshot.now ?? Date.now());
  const sent = snapshot.sent instanceof Set ? snapshot.sent : new Set();
  const findings = [];

  for (const bot of snapshot.bots ?? []) {
    if (!bot?.bot || !bot.openWork) continue;
    const idleFor = now - Number(bot.lastActiveAt ?? 0);
    if (idleFor < IDLE_AFTER_MS) continue;
    findings.push({
      key: `idle:${bot.bot}`,
      to: bot.owner || bot.bot,
      topic: `CTO sweep: ${bot.bot} idle with open work`,
      text: `${bot.bot} has open work and has been idle for ${Math.round(idleFor / 60000)} minutes. Check its queue and wake it or reassign the work.`,
    });
  }

  for (const row of snapshot.obligations ?? []) {
    const flags = (row?.flags ?? []).filter((flag) => ["stalled", "silent", "overloaded", "split"].includes(flag));
    if (!row?.bot || flags.length === 0) continue;
    findings.push({
      key: `obligations:${row.bot}:${flags.join("+")}`,
      to: row.owner || row.bot,
      topic: `CTO sweep: ${row.bot} obligations ${flags.join(", ")}`,
      text: `${row.bot} is flagged ${flags.join(", ")} in the obligation log (oldest open ${text(row.oldestOpenMs, 20)} ms). Clear or hand over the stalled items.`,
    });
  }

  if (snapshot.main?.state === "red") {
    findings.push({
      key: `main:red:${text(snapshot.main.sha, 40)}`,
      to: snapshot.main.owner || "role:pos-3",
      topic: "CTO sweep: main is red",
      text: `main is red at ${text(snapshot.main.sha, 40)} (${text(snapshot.main.run, 200)}). Fix it or revert the change that broke it.`,
    });
  }

  for (const deploy of snapshot.deploys ?? []) {
    if (!deploy?.run) continue;
    findings.push({
      key: `deploy:failed:${text(deploy.environment, 40)}:${text(deploy.run, 80)}`,
      to: deploy.owner || "role:pos-3",
      topic: `CTO sweep: ${text(deploy.environment, 40)} deploy failed`,
      text: `The ${text(deploy.environment, 40)} deploy failed (${text(deploy.run, 200)}). Look at the run and decide the next step.`,
    });
  }

  for (const pr of snapshot.prs ?? []) {
    if (!pr?.green || pr.mergeable === false || !pr.repo || !pr.number) continue;
    if (/\bHOLD\b/.test(String(pr.title ?? ""))) continue;
    if (Number.isFinite(pr.updatedAt) && now - pr.updatedAt < GREEN_PR_AFTER_MS) continue;
    findings.push({
      key: `pr:green:${text(pr.repo, 80)}#${Number(pr.number)}`,
      to: pr.owner || "role:pos-3",
      topic: `CTO sweep: ${text(pr.repo, 80)}#${Number(pr.number)} is green and unmerged`,
      text: `${text(pr.repo, 80)}#${Number(pr.number)} (${text(pr.title, 120)}) has green required checks and is still open. Merge it on green, or say what holds it.`,
    });
  }

  const routing = snapshot.routing !== false;
  for (const project of routing ? snapshot.queue ?? [] : []) {
    const why = queueEligible(project, snapshot.builderNames ?? BUILDER_NAMES);
    if (why === null) continue;
    const id = text(project.id, 60);
    const where = project.path ? ` (${text(project.path, 120)})` : "";
    findings.push({
      // One key per project, whatever made it eligible: a project is offered to one holder once a window.
      key: `queue:builder:${id}`,
      to: snapshot.builderSeat || BUILDER_SEAT,
      topic: `CTO sweep: ${id} is builder work for you`,
      text: why === "unassigned"
        ? `${id}${where}, builder ${text(project.builder, 40)}, has no holder. Take it: set its assignee and its builder-owned lifecycle steps to yourself, then build it within its approvals, reviews and budget. If you cannot, say why in the project. Never take a project another holder has.`
        : `${id}${where} was handed to you; its builder line still says ${text(project.builder, 40)}. Sync the builder line and its builder-owned lifecycle steps to yourself and build it within its approvals, reviews and budget, or say in the project why you cannot.`,
    });
  }

  for (const project of snapshot.projects ?? []) {
    if (!project?.id || project.live !== "verified" || project.status === "finished") continue;
    const id = text(project.id, 60);
    const to = snapshot.closerSeat || CLOSER_SEAT;
    if (!routing) {
      findings.push({
        key: `project:live-unfinished:${id}`,
        to: project.owner || to,
        topic: `CTO sweep: ${id} verified live, not finished`,
        text: `${id} has verified live evidence but its status is not finished. Close it out, or say what is still open.`,
      });
      continue;
    }
    // Closer verifies and chases; the project's owner closes it (Seyi's rule). One mail, to Closer, naming the owner.
    findings.push({
      key: `project:live-unfinished:${id}`,
      to,
      topic: `CTO sweep: verify ${id} live and chase its owner`,
      text: `${id} has its Live step done but its status is not finished. Verify the live read, then ask its owner (${text(project.projectOwner, 60) || "named in its about.md"}) to close it, or record what is still open. Only the owner closes it: do not set its status yourself.`,
    });
  }

  const mails = [];
  let skipped = 0;
  const seen = new Set();
  for (const finding of findings) {
    if (sent.has(finding.key) || seen.has(finding.key)) {
      skipped += 1;
      continue;
    }
    seen.add(finding.key);
    mails.push(finding);
  }
  return { mails, skipped };
}

/**
 * The sweep itself. Off: it logs a skip and reads nothing. On: `readers.snapshot()` gathers the snapshot and
 * `readers.send(mail)` delivers each mail; `ctoSweepRun.js` builds both as the seat's bot.
 */
export async function runCtoSweep({ env, readers, now = Date.now(), log = () => {} }) {
  if (!ctoSweepOn(env)) {
    log({ event: "cto_sweep_skipped", reason: "flag_off" });
    return { sent: 0, skipped: "flag_off" };
  }
  if (typeof readers?.snapshot !== "function" || typeof readers?.send !== "function") {
    log({ event: "cto_sweep_skipped", reason: "readers_not_configured" });
    return { sent: 0, skipped: "readers_not_configured" };
  }
  const snapshot = { routing: ctoRoutingOn(env), ...(await readers.snapshot(now)), now };
  const { mails, skipped } = planCtoSweep(snapshot);
  let sent = 0;
  for (const mail of mails) {
    try {
      await readers.send(mail);
      sent += 1;
    } catch (error) {
      log({ event: "cto_sweep_send_failed", key: mail.key, reason: String(error?.message ?? "").slice(0, 160) });
    }
  }
  log({ event: "cto_sweep", findings: mails.length + skipped, sent, failed: mails.length - sent, deduped: skipped, github: snapshot.github !== false });
  return { sent, findings: mails.length + skipped, deduped: skipped };
}
