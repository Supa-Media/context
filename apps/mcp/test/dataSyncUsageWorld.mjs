/**
 * The Context usage source's world for its tests (`dataSyncUsage.test.mjs`, `dataSyncUsageTools.test.mjs`): Alice's
 * workspace with a usage source, its sheets owners only, and a sync object that reads a fixed export.
 */

import { dataNamespace, guestRules, NOW, noteId, RULES, world } from "./dataSyncWorld.mjs";
import { R2Store } from "../src/store/r2.js";
import { parseSheet } from "../src/sheets/csv.js";
import { deriveSearchQualityKey } from "../src/search/quality.js";
import { workspaceClient } from "../src/workspaceStore/api.js";

export const KEY = await deriveSearchQualityKey("r".repeat(64), "context-usage-person-v1");
export const DAY = 86_400_000;
export const USAGE_RULES = { ...RULES, etag: "m.u", folders: [...RULES.folders, { prefix: "data/usage", visibility: "private" }] };

export const EXPORT = {
  activity: [
    { day: "2026-11-24", person: "aaaaaaaaaaaaaaaa", wrote: true, called: false },
    { day: "2026-11-25", person: "aaaaaaaaaaaaaaaa", wrote: false, called: true },
  ],
  texts: [
    { at: NOW - 60_000, userId: "uBea", outcome: "answered" },
    { at: NOW - 30_000, userId: "uBea", outcome: "failed" },
  ],
  signups: [{ at: NOW - 2 * 3_600_000, userId: "uBea" }],
  calls: [{ at: NOW - 5000, tool: "orient", ms: 540, ok: true, client: "Claude", weight: 2 }],
  connectors: [
    { at: NOW - 4000, tool: "send", action: "email", ok: false, cause: "refused", client: "Claude", surface: "mcp", ms: 120, weight: 1 },
    { at: NOW - 3000, tool: "send", action: "calendar", ok: true, cause: "held", client: "Tex", surface: "tex", ms: 300, weight: 3 },
  ],
  replies: [{ at: NOW - 59_000, kind: "one", seconds: 4.2 }],
  bugs: [
    { at: NOW - 90_000, userId: "uBea", channel: "tex", reference: "a".repeat(32) },
    { at: NOW - 80_000, userId: "uBea", channel: "app", reference: "b".repeat(32) },
  ],
  onboarding: {
    events: [
      { at: NOW - 70_000, userId: "uBea", kind: "step", name: "about_you", outcome: "done" },
      { at: NOW - 65_000, userId: "uBea", kind: "connect", name: "gmail", outcome: "failed", cause: "google_exchange_failed" },
      { at: NOW - 64_000, userId: "uBea", kind: "fact", name: "real_asks", value: 2 },
      // Not one of the codes: never written.
      { at: NOW - 63_000, userId: "uBea", kind: "step", name: "Tell me about you", outcome: "done" },
      { at: NOW - 62_000, userId: "uBea", kind: "note", name: "about_you", outcome: "done" },
    ],
    rungs: [{ userId: "uBea", joined: NOW - 2 * 3_600_000, now: "b", day1: null, day7: null, has: ["email", "nonsense"], lastText: NOW - 3_600_000 }],
    cut: false,
  },
  vitals: [
    { at: NOW - 70_000, platform: "ios", kind: "start", ms: 1834, session: "0123456789abcdef" },
    { at: NOW - 69_000, platform: "ios", kind: "session", ms: null, session: "0123456789abcdef" },
  ],
  // Tex's tool calls (`usageToolCalls.js`): a call, a refusal taken off the allowed calls, an allowed failure, and a
  // row that is not one (a path for a tool name), never written.
  toolCalls: [
    { id: "turnA:1", at: NOW - 50_000, tool: "write", allowed: 1, failed: 0 },
    { id: "failB", at: NOW - 49_000, tool: "fetch", allowed: -1, failed: 0 },
    { id: "failC", at: NOW - 48_000, tool: "browse", allowed: 0, failed: 1 },
    { id: "turnA:2", at: NOW - 47_000, tool: "notes/secret.md", allowed: 1, failed: 0 },
  ],
  cut: false,
  timingsError: null,
};

/**
 * Alice's workspace with a usage source, its fourteen sheets owners only, and a sync object that reads `exported`.
 * `without` names sheets not made (the connector sheet is optional: a deployment that armed before it shipped).
 */
export async function usageWorld({ rules = USAGE_RULES, named = "alice", exported = EXPORT, without = [], duringExport } = {}) {
  const w = await world();
  w.env.USAGE_WORKSPACE = named;
  w.reads = [];
  w.bugReads = [];
  w.toolReads = [];
  w.guestReads = [];
  w.stretchReads = [];
  w.performanceReads = [];
  w.writeReads = [];
  w.env.DATA_SYNC = w.data = dataNamespace({ env: w.env }, {
    now: () => w.clock.now,
    personKey: KEY,
    usageExport: async (since, bugsSince, toolsSince, guestChats, guestStretch, performance, dailyWrites) => {
      w.reads.push(since);
      w.bugReads.push(bugsSince);
      w.toolReads.push(toolsSince);
      w.guestReads.push(guestChats);
      w.stretchReads.push(guestStretch);
      w.performanceReads.push(performance);
      w.writeReads.push(dailyWrites);
      await duringExport?.(w);
      return structuredClone(exported);
    },
    openStore: (answer) => new R2Store(w.buckets.get(answer.binding.workspaceId)),
  });
  const who = w.alice;
  const ids = { about: noteId(20), activity: noteId(21), signups: noteId(22), replies: noteId(23), calls: noteId(24), bugs: noteId(25), app: noteId(26), connectors: noteId(27), onboarding: noteId(28), rungs: noteId(29), toolCalls: noteId(30), toolDays: noteId(31), cohorts: noteId(32), guestChats: noteId(33), guestStretch: noteId(34), performance: noteId(35), dailyWrites: noteId(36) };
  const files = { activity: "activity.csv", signups: "sign-ups.csv", replies: "tex-replies.csv", calls: "calls.csv", bugs: "bug-reports.csv", app: "app.csv", connectors: "connector-calls.csv", onboarding: "onboarding.csv", rungs: "rungs.csv", toolCalls: "tex-tool-calls.csv", toolDays: "tex-tool-calls-daily.csv", cohorts: "cohorts.csv", guestChats: "guest-chats.csv", guestStretch: "guest-chats-3-weeks.csv", ...(exported.dailyWrites ? { dailyWrites: "daily-writes.csv" } : {}), ...(exported.performance ? { performance: "performance.csv" } : {}) };
  const made = Object.entries(files).filter(([name]) => !without.includes(name));
  who.object.store.rows.put([
    { id: "d-usage", path: "data/usage", kind: "folder", at: 1 },
    { id: "f-uabout", path: "data/usage/about.md", kind: "file", at: 2, storageKey: `notes/${ids.about}.md`, noteId: ids.about, etag: "e-ua" },
    ...made.map(([name, file], i) => ({ id: `f-u${name}`, path: `data/usage/${file}`, kind: "file", at: 3 + i, storageKey: `files/${ids[name]}.csv`, noteId: ids[name], etag: `e-u${name}` })),
  ]);
  await who.object.store.objects.put(`notes/${ids.about}.md`, "---\nsource: usage\nname: Context usage\n---\n\nContext-wide activity.\n");
  for (const [name] of made) await who.bucket.put(`files/${ids[name]}.csv`, "");
  const client = workspaceClient(w.env, who.pwid);
  await client.rules.put(rules, "member");
  await client.rules.put(guestRules(rules), "guest");
  who.object.store.rows.putRules(rules);
  w.usage = { ids, sheet: async (name) => parseSheet((await (await who.bucket.get(`files/${ids[name]}.csv`))?.text()) ?? "") };
  return w;
}

