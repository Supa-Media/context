/**
 * `orient { about: "obligations" }`: each bot's obligations over the last 24 hours and 7 days, read from the workspace
 * object's obligation log at this reader's clearance (`workspaceStore/obligationLog.js`, SUPA-255). The agent's half of
 * the console bots page's table: opened, fulfilled, cleared, reassigned, stale, still open, the oldest open one's age,
 * median and p95 time to fulfil, and the stall flags. Counts, names and times only.
 */

/** Minutes, hours or days, short. */
export function ageWords(ms) {
  if (!Number.isFinite(ms) || ms === null) return "-";
  const minutes = Math.round(ms / 60000);
  if (minutes < 60) return `${minutes}m`;
  const hours = ms / 3600000;
  if (hours < 48) return `${Math.round(hours * 10) / 10}h`;
  return `${Math.round((hours / 24) * 10) / 10}d`;
}

const csv = (value) => (/[",\n]/.test(String(value)) ? `"${String(value).replace(/"/g, '""')}"` : String(value));

/** One window's read as CSV lines, the header first. */
export function obligationRows(read) {
  const header = "bot,positions,opened,fulfilled,cleared,reassigned,stale,open,oldest_open,median,p95,flags";
  const rows = (read?.bots ?? []).map((each) =>
    [each.bot, (each.positions ?? []).join(" "), each.opened, each.fulfilled, each.cleared, each.reassigned, each.stale, each.open_backlog, ageWords(each.oldest_open_ms), ageWords(each.median_ms), ageWords(each.p95_ms), (each.flags ?? []).join(" ")].map(csv).join(","),
  );
  return [header, ...rows];
}

/** The answer's text, or a line saying why there is none. `objectBots` is the store's (`store/objectBots.js`). */
export async function obligationsAnswer(objectBots) {
  if (typeof objectBots?.obligationLog !== "function") return "The obligation log isn't available in this workspace yet.";
  const [day, week] = await Promise.all([objectBots.obligationLog({ window: "24h" }), objectBots.obligationLog({ window: "7d" })]);
  if (day === null && week === null) return "The obligation log isn't available in this workspace (its notes are not in their object yet, or the log is off).";
  const part = (title, read) => (read === null ? [`## ${title}`, "", "Not available."] : [`## ${title}`, "", "```csv", ...obligationRows(read), "```"]);
  return [
    "# Obligations per bot",
    "",
    "Opened, fulfilled (answered by whoever owed it), cleared (closed, resolved or withdrawn), reassigned, stale (dropped unanswered), still open, the oldest open one's age, and median and p95 time to fulfil. Flags: stalled (one open over 24h), silent (open work, nothing fulfilled), overloaded (backlog over twice the bots' median, or median time over an hour and over twice theirs), split (overloaded 7 days running while still fulfilling). Hints, never reassignments. Only notes you may open are counted.",
    "",
    ...part("Last 24 hours", day),
    "",
    ...part("Last 7 days", week),
  ].join("\n");
}
