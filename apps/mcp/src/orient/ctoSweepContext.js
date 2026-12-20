/**
 * The CTO sweep's Context reader (SUPA-266 item 3). Everything here is read as the CTO seat's own bot, through the
 * store a short-lived bot-run grant opened (`ctoSweepRun.js`), so the sweep sees only what that seat may open
 * (Linus, 2026-12-20 9:05 PM PT: "use the CTO seat reader principal").
 *
 *   - **Engineering bots** are the bots whose position reports, at any depth, to the sweep's seat (`pos-3`, CTO), from
 *     the live office (`workspaceStore/orgLive.js`): their open work, last activity and presence.
 *   - **Obligations** are the 24-hour obligation log's stall flags (`workspaceStore/obligationLog.js`) for those bots.
 *   - **Projects** are lifecycle sheets (`projects/<name>/lifecycle.csv`) whose `Live` step is done while the project's
 *     `about.md` status is not in the Done group (`ownedProjects.js` `isFinished`). At most `MAX_SHEETS` sheets a run.
 *   - **Owners** are positions: a bot's own seat (or its manager's, when the bot is paused or offline and a mail would
 *     not wake it), the seats holding `devops/CI-CD` (red main), `devops/Deploys` (failed deploys) and `devops/PR checks`
 *     (a green PR from no known bot), and `project-closer` for close-out. A role nobody fills falls back to the seat.
 *
 * Paths, handles, counts and times only: never a note's words beyond a project's status line.
 */

import { lifecycleSteps } from "../workspaceStore/lifecycleAsks.js";
import { isFinished } from "../workspaceStore/ownedProjects.js";
import { frontMatterFields } from "../data/sync/about.js";

/** Lifecycle sheets read in one run, at most. */
export const MAX_SHEETS = 100;
/** How long the sheet reads may take before the run goes on without the rest. */
export const SHEETS_BUDGET_MS = 15_000;
const SHEET = /^projects\/[^\s/]+(?:\/[^\s/]+)?\/lifecycle\.csv$/;
const ABOUT = /^projects\/[^\s/]+(?:\/[^\s/]+)?\/about\.md$/;

const role = (id) => (typeof id === "string" && id !== "" ? `role:${id}` : null);

/** The ids of every position under `seat` (not the seat itself), from the chart's parent links. */
export function positionsUnder(positions, seat) {
  const children = new Map();
  for (const each of positions ?? []) {
    if (!each?.id || !each.parent) continue;
    if (!children.has(each.parent)) children.set(each.parent, []);
    children.get(each.parent).push(each.id);
  }
  const under = new Set();
  const queue = [...(children.get(seat) ?? [])];
  while (queue.length > 0) {
    const id = queue.shift();
    if (under.has(id)) continue;
    under.add(id);
    queue.push(...(children.get(id) ?? []));
  }
  return under;
}

/** The first position whose areas name `area` exactly, as `role:<id>`, or null. */
export function ownerOfArea(positions, area) {
  const found = (positions ?? []).find((each) => Array.isArray(each?.areas) && each.areas.includes(area) && each.holder);
  return found ? role(found.id) : null;
}

/**
 * The bots and obligations parts of a snapshot from the live office and the obligation log, plus the owners the
 * GitHub findings route to. Pure: `office` is `orgLive()`'s answer, `log` the 24h `obligationLog()` answer.
 */
export function officeSnapshot(office, log, { seat = "pos-3" } = {}) {
  const positions = Array.isArray(office?.positions) ? office.positions : [];
  const byId = new Map(positions.map((each) => [each.id, each]));
  const under = positionsUnder(positions, seat);
  const fallback = role(seat);
  const engineering = (Array.isArray(office?.bots) ? office.bots : []).filter((bot) => (bot.positions ?? [bot.position]).some((id) => under.has(id)));
  const seatOf = (bot) => (bot.positions ?? []).find((id) => under.has(id)) ?? bot.position;
  const ownerOfBot = (bot) => {
    const own = byId.get(seatOf(bot));
    const awake = bot.status === "online" || bot.status === "idle";
    return awake ? role(own?.id) ?? fallback : role(own?.parent) ?? fallback;
  };
  const bots = engineering.map((bot) => {
    const own = byId.get(seatOf(bot));
    const owed = Number(bot.owed ?? 0) + Number(own?.obligations?.open ?? 0);
    return { bot: bot.handle, owner: ownerOfBot(bot), openWork: owed > 0, lastActiveAt: Number(bot.lastActivityAt ?? bot.lastCheckAt ?? 0) };
  });
  const handles = new Map(engineering.map((bot) => [bot.handle, bot]));
  const obligations = (Array.isArray(log?.bots) ? log.bots : [])
    .filter((row) => handles.has(row.bot))
    .map((row) => ({ bot: row.bot, owner: role(seatOf(handles.get(row.bot))) ?? fallback, flags: Array.isArray(row.flags) ? row.flags : [], oldestOpenMs: row.oldest_open_ms ?? null }));
  return {
    bots,
    obligations,
    owners: {
      seat: fallback,
      main: ownerOfArea(positions, "devops/CI-CD") ?? fallback,
      deploys: ownerOfArea(positions, "devops/Deploys") ?? fallback,
      prs: ownerOfArea(positions, "devops/PR checks") ?? fallback,
      closer: positions.some((each) => each.id === "project-closer" && each.holder) ? "role:project-closer" : fallback,
      // A branch named `<bot>/…` is that bot's work: its PRs go to its seat.
      byBot: Object.fromEntries(engineering.map((bot) => [bot.handle, role(seatOf(bot)) ?? fallback])),
    },
  };
}

/** The lifecycle sheet paths a glob answer lists (`tools/grepNotes.js` `toolGlobNotes`), in order, at most `max`. */
export function sheetPathsOf(answerText, max = MAX_SHEETS) {
  const out = [];
  for (const line of String(answerText ?? "").split("\n")) {
    const path = line.trim().replace(/\s+\(\d+ bytes\)$/, "");
    if (SHEET.test(path) && !out.includes(path)) out.push(path);
    if (out.length >= max) break;
  }
  return out;
}

/** Whether a sheet's `Live` step is done. */
export function liveDone(sheetText) {
  const live = lifecycleSteps(sheetText).find((step) => /^live\b/i.test(String(step.step ?? "").trim()));
  return live !== undefined && live.state === "done";
}

/**
 * Projects whose Live step is done and whose status is not finished. `listSheets()` and `listAbouts()` give glob
 * answers' text (lifecycle sheets, project about.md notes), `read(path)` a note's text or null. Bounded by `max` sheets and `budgetMs`.
 */
export async function verifiedLiveProjects({ listSheets, listAbouts, read, max = MAX_SHEETS, budgetMs = SHEETS_BUDGET_MS, now = Date.now }) {
  const started = now();
  const projects = [];
  let paths = [];
  let abouts = new Set();
  try {
    paths = sheetPathsOf(await listSheets(), max);
    // Only an about.md this reader was shown is read: the glob answer is already cut to its clearance.
    abouts = new Set(String(await listAbouts()).split("\n").map((line) => line.trim().replace(/\s+\(\d+ bytes\)$/, "")));
  } catch {
    return projects;
  }
  for (const path of paths) {
    if (now() - started > budgetMs) break;
    const sheet = await read(path).catch(() => null);
    if (typeof sheet !== "string" || !liveDone(sheet)) continue;
    const folder = path.slice(0, -"/lifecycle.csv".length);
    if (!abouts.has(`${folder}/about.md`)) continue;
    const about = await read(`${folder}/about.md`).catch(() => null);
    if (typeof about !== "string") continue;
    const fields = frontMatterFields(about);
    const status = String(fields.status ?? "");
    if (isFinished(status)) continue;
    const projectOwner = String(fields.owner ?? "").trim().toLowerCase();
    projects.push({ id: fields.id || folder, path: `${folder}/about.md`, status: status || "none", live: "verified", projectOwner: projectOwner || undefined });
  }
  return projects;
}

/**
 * Unfinished builder projects, from their `about.md` front matter: `builder` and `assignee` as written. Bounded like
 * `verifiedLiveProjects`. The decision core decides which of them are open to a builder (no holder).
 */
export async function queuedProjects({ listAbouts, read, max = MAX_SHEETS, budgetMs = SHEETS_BUDGET_MS, now = Date.now }) {
  const started = now();
  const out = [];
  let paths = [];
  try {
    paths = String(await listAbouts()).split("\n").map((line) => line.trim().replace(/\s+\(\d+ bytes\)$/, "")).filter((path) => ABOUT.test(path)).slice(0, max);
  } catch {
    return out;
  }
  for (const path of paths) {
    if (now() - started > budgetMs) break;
    const about = await read(path).catch(() => null);
    if (typeof about !== "string") continue;
    const fields = frontMatterFields(about);
    const builder = String(fields.builder ?? "").trim().toLowerCase();
    if (builder === "") continue;
    out.push({ id: fields.id || path.slice(0, -"/about.md".length), path, builder, assignee: String(fields.assignee ?? "").trim().toLowerCase(), status: String(fields.status ?? ""), hold: String(fields.hold ?? "").trim() });
  }
  return out;
}
