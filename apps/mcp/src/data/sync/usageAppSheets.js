import { mergeSynced } from "./keep.js";
import { readSheet, sheetRowAt, writeOver } from "./runParts.js";

/** Owners-only app sheets on the hourly usage sync. Performance and write counts are opt-in by file presence. */
export const usageAppSheets = {
  dailyWrites: {
    file: "daily-writes.csv",
    optional: true,
    key: "day",
    date: "day",
    keepDays: 400,
    columns: [{ name: "day", type: "date" }, { name: "writes", type: "number" }],
  },
  performance: {
    file: "performance.csv",
    optional: true,
    key: "id",
    date: "hour",
    keepDays: 30,
    columns: [
      { name: "id", type: "text" },
      { name: "hour", type: "date" },
      { name: "action", type: "text" },
      { name: "platform", type: "text" },
      ...["samples", "n", "hits", "failed", "frozen", "p50", "p95"].map((name) => ({ name, type: "number" })),
    ],
  },
  // The app's own vitals (Start time, Load time, Clean sessions): one row per app session per kind, by a random
  // session id the app made at launch (`apps/convex/functions/appVitals.ts`).
  app: {
    file: "app.csv",
    key: "id",
    date: "at",
    keepDays: 30,
    columns: [
      { name: "id", type: "text" },
      { name: "at", type: "date" },
      { name: "platform", type: "text" },
      { name: "kind", type: "text" },
      { name: "ms", type: "number" },
      { name: "session", type: "text" },
    ],
  },
};

export async function requestedReports({ client, ownersOnly, reports, pathOf, rowOf, absent }) {
  // Optional reports fail independently. Check both audiences, even for a missing
  // path. Request a report only for its own existing private destination.
  const requested = new Set();
  const issues = [];
  for (const name of reports) {
    const access = await ownersOnly(client, [pathOf[name]]).catch(() => null);
    if (!access?.ok || (!absent.has(name) && !rowOf[name]?.key)) {
      const label = name === "performance" ? "Performance" : "Daily writes";
      issues.push(label + " sheet unavailable. Check its location and make it owners only.");
    } else if (!absent.has(name)) requested.add(name);
  }
  return { requested, issues };
}

// Last, after the core sheets and routing. A bad optional report cannot stop those.
export async function writeOptionalReport({ store, client, reader, workspaceId, armedBy, now, ownersOnly, path, key, name, data }) {
  const daily = name === "dailyWrites";
  const unavailable = { error: (daily ? "Daily writes" : "Performance timings") + " unavailable or incomplete. No new result was confirmed." };
  try {
    const spec = usageAppSheets[name];
    if (!key || !Array.isArray(data) || !data.every((row) => row && spec.columns.every(({ name }) => ["string", "number"].includes(typeof row[name])))) return unavailable;
    const yesterday = new Date(now - 86400000).toISOString().slice(0, 10);
    if (daily && (!data.length || data.some(({ day, writes }) => typeof day !== "string" ||
      new Date(day).toISOString().slice(0, 10) !== day || day > yesterday || !Number.isSafeInteger(writes) || writes < 0))) return unavailable;
    const { sheet, current, text, result } = await readSheet(store, key, path);
    if (result) return unavailable;
    const incoming = data.map((row) => Object.fromEntries(spec.columns.map(({ name }) => [name, String(row[name])])));
    // A late sample can invalidate a previously comparable release. Remove its signal only
    // when we have fresh measurements for that hour. No data or a failed read preserves history.
    const refreshed = new Set(incoming.map((row) => row.hour));
    const rows = daily ? sheet.rows : sheet.rows.filter((row) => row.action !== "release" || !refreshed.has(row.hour));
    const merged = mergeSynced({ path, sheet: sheet.columns.length ? { ...sheet, rows } : null, columns: spec.columns, incoming, key: spec.key, dateColumn: spec.date, now, keepDays: spec.keepDays });
    if (!merged.ok) return unavailable;
    if (merged.text !== text) {
      const latest = await sheetRowAt(client, reader, path, "Report sheet missing.");
      if (latest.row?.key !== key || !(await ownersOnly(client, [path])).ok) return unavailable;
      const wrote = await writeOver({ store, client, workspaceId, armedBy, path, key, current, next: merged.text, now, details: { rows: merged.rows, added: merged.added, changed: merged.changed, from: "context usage" } });
      if (wrote !== null) return unavailable;
    }
    if (daily && !incoming.some((row) => row.day === yesterday)) return unavailable;
    return { rows: merged.rows };
  } catch {
    return unavailable;
  }
}
