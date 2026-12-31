/**
 * Rollback and failure paths of the team-readable usage aggregates (`src/data/sync/usageCounts.js`). Every person here
 * is made up.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { arm, dataObject, NOW, skip, status } from "./dataSyncWorld.mjs";
import { parseSheet } from "../src/sheets/csv.js";
import { mondayOf } from "../src/data/sync/usageCohorts.js";
import { DAY, EXPORT, USAGE_RULES, usageWorld } from "./dataSyncUsageWorld.mjs";

const COUNT_SHEETS = { active: "active.csv", daily: "daily.csv", refs: "signup-refs.csv", sources: "signup-sources.csv", cohorts: "cohorts.csv", returning: "returning.csv", guest: "guest-conversions.csv" };

async function aggregateWorld(exported = structuredClone(EXPORT), { rules = USAGE_RULES, sheets = COUNT_SHEETS } = {}) {
  const w = await usageWorld({ exported, rules });
  const rows = w.alice.object.store.rows;
  rows.put([{ id: "d-counts", path: "data/usage-counts", kind: "folder", at: 40 }]);
  w.countFiles = {};
  let n = 100;
  for (const [name, file] of Object.entries(sheets)) {
    const id = `01900000-0000-7000-8000-${String(++n).padStart(12, "0")}`;
    const key = `files/${id}.csv`;
    rows.put([{ id: `f-count-${name}`, path: `data/usage-counts/${file}`, kind: "file", at: 41 + n, storageKey: key, noteId: id, etag: `e-${name}` }]);
    await w.alice.bucket.put(key, "");
    w.countFiles[name] = key;
  }
  w.countSheet = async (name) => parseSheet((await (await w.alice.bucket.get(w.countFiles[name]))?.text()) ?? "");
  return w;
}

function aggregateExport() {
  const at = mondayOf(NOW) - 35 * DAY + 3_600_000;
  const people = Array.from({ length: 6 }, (_, i) => `uMade${i}`);
  return {
    ...structuredClone(EXPORT),
    activity: [...EXPORT.activity, { day: new Date(at).toISOString().slice(0, 10), person: "b".repeat(16), wrote: true, called: false }],
    signups: [
      ...people.map((userId, i) => ({ at, userId, channel: i === 0 ? "search" : "tex", ref: i === 0 ? "reddit" : i < 3 ? "reddit-community" : i < 5 ? "x-post" : "" })),
      { at: NOW - 3_600_000, userId: "uNew", channel: "direct", ref: "reddit" },
    ],
    texts: people.map((userId) => ({ at: at + 9 * DAY, userId, outcome: "answered" })),
  };
}

function staleExport() {
  const at = NOW - 2 * 3_600_000;
  return {
    ...structuredClone(EXPORT),
    signups: [
      ...Array.from({ length: 6 }, (_, i) => ({ at: at - i * 1000, userId: `uReddit${i}`, channel: "tex", ref: "reddit" })),
      ...Array.from({ length: 2 }, (_, i) => ({ at: at - 20_000 - i * 1000, userId: `uCommunity${i}`, channel: "tex", ref: "reddit-community" })),
    ],
  };
}

async function addCountSheet(w, name, file, seq) {
  const id = `01900000-0000-7000-8000-${String(500 + seq).padStart(12, "0")}`;
  const key = `files/${id}.csv`;
  w.alice.object.store.rows.put([{
    id: `f-count-${name}-${seq}`, path: `data/usage-counts/${file}`, kind: "file", at: 600 + seq,
    storageKey: key, noteId: id, etag: `e-${name}-${seq}`,
  }]);
  await w.alice.bucket.put(key, "");
  w.countFiles[name] = key;
  return key;
}

test("a failed grouped-sheet write rolls back the daily.csv and earlier grouped sheets written first", { skip }, async () => {
  const w = await aggregateWorld(staleExport(), { sheets: { daily: "daily.csv" } });
  assert.equal((await arm(w, w.alice, "data/usage/about.md")).body.last.outcome, "ok");
  const dailyText = await (await w.alice.bucket.get(w.countFiles.daily)).text();
  const refsKey = await addCountSheet(w, "refs", "signup-refs.csv", 1);
  const sourcesKey = await addCountSheet(w, "sources", "signup-sources.csv", 2);
  const put = w.alice.bucket.put.bind(w.alice.bucket);
  let failSources = true;
  w.alice.bucket.put = async (key, value, options) => {
    if (failSources && key === sourcesKey) throw new Error("bucket down");
    return put(key, value, options);
  };
  w.clock.now = NOW + 3_600_000;
  await dataObject(w, "pAlice").instance.alarm();
  const failedRun = (await status(w, w.alice, ["data/usage/about.md"])).body.sources[0].last;
  assert.equal(failedRun.outcome, "failed");
  assert.match(failedRun.said, /signup-sources\.csv/);
  assert.match(failedRun.said, /put back as they were/);
  assert.equal(await (await w.alice.bucket.get(w.countFiles.daily)).text(), dailyText);
  assert.equal(await (await w.alice.bucket.get(refsKey)).text(), "");
  assert.equal(await (await w.alice.bucket.get(sourcesKey)).text(), "");

  // A daily write failure happens before any grouped write, so nothing else changes.
  failSources = false;
  let failDaily = true;
  w.alice.bucket.put = async (key, value, options) => {
    if (failDaily && key === w.countFiles.daily) throw new Error("daily down");
    return put(key, value, options);
  };
  w.clock.now = NOW + 2 * 3_600_000;
  await dataObject(w, "pAlice").instance.alarm();
  const dailyFailed = (await status(w, w.alice, ["data/usage/about.md"])).body.sources[0].last;
  assert.equal(dailyFailed.outcome, "failed");
  assert.match(dailyFailed.said, /daily\.csv/);
  assert.equal(await (await w.alice.bucket.get(w.countFiles.daily)).text(), dailyText);
  assert.equal(await (await w.alice.bucket.get(refsKey)).text(), "");
  assert.equal(await (await w.alice.bucket.get(sourcesKey)).text(), "");
});

test("a daily.csv that cannot be merged refuses the grouped sign-up sheets too", { skip }, async () => {
  const w = await aggregateWorld(staleExport(), { sheets: { daily: "daily.csv", refs: "signup-refs.csv", sources: "signup-sources.csv" } });
  await w.alice.bucket.put(w.countFiles.daily, "day,read_at\n2026-11-25,2026-11-25T12:00:00Z\n");
  const armed = await arm(w, w.alice, "data/usage/about.md");
  assert.equal(armed.body.last.outcome, "failed");
  assert.match(armed.body.last.said, /daily\.csv is missing the column/);
  assert.match(armed.body.last.said, /signup-refs\.csv was not written because .*daily\.csv was refused/);
  assert.equal((await w.countSheet("refs")).rows.length, 0);
  assert.equal((await w.countSheet("sources")).rows.length, 0);
});

test("daily.csv drops a row older than its 30-day window on a later run", { skip }, async () => {
  const w = await aggregateWorld(aggregateExport(), { sheets: { daily: "daily.csv" } });
  assert.equal((await arm(w, w.alice, "data/usage/about.md")).body.last.outcome, "ok");
  const oldest = new Date(NOW - 29 * DAY).toISOString().slice(0, 10);
  const newest = new Date(NOW + DAY).toISOString().slice(0, 10);
  assert.ok((await w.countSheet("daily")).rows.some((r) => r.day === oldest));
  w.clock.now = NOW + DAY;
  await dataObject(w, "pAlice").instance.alarm();
  const rows = (await w.countSheet("daily")).rows;
  assert.equal(rows.length, 30);
  assert.equal(rows.some((r) => r.day === oldest), false);
  assert.equal(rows.at(-1).day, newest);
});

test("with only signup-sources.csv published, <5 stays visible and daily sign-ups are blank", { skip }, async () => {
  const exported = {
    ...structuredClone(EXPORT),
    signups: [
      ...Array.from({ length: 6 }, (_, i) => ({ at: NOW - 2 * 3_600_000 - i * 1000, userId: `uAi${i}`, channel: "ai", ref: "" })),
      ...Array.from({ length: 2 }, (_, i) => ({ at: NOW - 3_600_000 - i * 1000, userId: `uSearch${i}`, channel: "search", ref: "" })),
    ],
  };
  const w = await aggregateWorld(exported, { sheets: { daily: "daily.csv", sources: "signup-sources.csv" } });
  assert.equal((await arm(w, w.alice, "data/usage/about.md")).body.last.outcome, "ok");
  const sources = Object.fromEntries((await w.countSheet("sources")).rows.map((r) => [r.id, r]));
  assert.deepEqual([sources["context:ai"].sign_ups, sources["context:search"].sign_ups], ["6", "<5"]);
  assert.equal(sources["context:ai"].sign_ups_non_staff, "6");
  const daily = await w.countSheet("daily");
  for (const r of daily.rows) assert.deepEqual([r.sign_ups, r.sign_ups_non_staff], ["", ""]);
});

test("a made cohorts.csv that cannot be refreshed when activity.csv is held back blocks grouped writes", { skip }, async () => {
  const w = await aggregateWorld(staleExport(), { sheets: { cohorts: "cohorts.csv" } });
  assert.equal((await arm(w, w.alice, "data/usage/about.md")).body.last.outcome, "ok");
  const cohortsText = await (await w.alice.bucket.get(w.countFiles.cohorts)).text();
  assert.ok(cohortsText.length > 0);

  const refsKey = await addCountSheet(w, "refs", "signup-refs.csv", 1);
  const sourcesKey = await addCountSheet(w, "sources", "signup-sources.csv", 2);
  const activityKey = `files/${w.usage.ids.activity}.csv`;
  const activityText = await (await w.alice.bucket.get(activityKey)).text();
  await w.alice.bucket.put(activityKey, "wrong\n1\n");
  w.clock.now = NOW + 3_600_000;
  await dataObject(w, "pAlice").instance.alarm();
  const held = (await status(w, w.alice, ["data/usage/about.md"])).body.sources[0].last;
  assert.equal(held.outcome, "failed");
  assert.match(held.said, /cohorts\.csv was not refreshed because .*activity\.csv was held back, so the team sign-up sheets were not written/);
  assert.match(held.said, /signup-refs\.csv was not written because .*cohorts\.csv was not refreshed/);
  assert.equal(await (await w.alice.bucket.get(refsKey)).text(), "");
  assert.equal(await (await w.alice.bucket.get(sourcesKey)).text(), "");
  assert.equal(await (await w.alice.bucket.get(w.countFiles.cohorts)).text(), cohortsText);

  // The next good run refreshes cohorts.csv and the new grouped sheets together.
  await w.alice.bucket.put(activityKey, activityText);
  w.clock.now = NOW + 2 * 3_600_000;
  await dataObject(w, "pAlice").instance.alarm();
  const fixed = (await status(w, w.alice, ["data/usage/about.md"])).body.sources[0].last;
  assert.equal(fixed.outcome, "ok");
  assert.ok((await (await w.alice.bucket.get(w.countFiles.cohorts)).text()).length > 0);
  assert.notEqual(await (await w.alice.bucket.get(refsKey)).text(), "");
  assert.notEqual(await (await w.alice.bucket.get(sourcesKey)).text(), "");
});

test("rollback only restores over the version this run wrote, leaving a newer edit to daily.csv", { skip }, async () => {
  const w = await aggregateWorld(staleExport(), { sheets: { daily: "daily.csv" } });
  assert.equal((await arm(w, w.alice, "data/usage/about.md")).body.last.outcome, "ok");
  const refsKey = await addCountSheet(w, "refs", "signup-refs.csv", 1);
  const sourcesKey = await addCountSheet(w, "sources", "signup-sources.csv", 2);
  const dailyKey = w.countFiles.daily;
  const put = w.alice.bucket.put.bind(w.alice.bucket);
  const concurrent = "day,read_at,sign_ups,sign_ups_non_staff,active,active_non_staff\n2099-01-01,2099-01-01T00:00:00Z,9,9,9,9\n";
  let edited = false;
  w.alice.bucket.put = async (key, value, options) => {
    if (key === sourcesKey) throw new Error("bucket down");
    const written = await put(key, value, options);
    if (!edited && key === refsKey) {
      edited = true;
      // Someone saves daily.csv after this run wrote it and before the later grouped write fails.
      await put(dailyKey, concurrent);
    }
    return written;
  };
  w.clock.now = NOW + 3_600_000;
  await dataObject(w, "pAlice").instance.alarm();
  const failedRun = (await status(w, w.alice, ["data/usage/about.md"])).body.sources[0].last;
  assert.equal(failedRun.outcome, "failed");
  assert.match(failedRun.said, /signup-sources\.csv/);
  assert.match(failedRun.said, /Could not put back .*daily\.csv/);
  assert.match(failedRun.said, /daily\.csv was left as it now stands/);
  assert.equal(await (await w.alice.bucket.get(dailyKey)).text(), concurrent);
  assert.equal(await (await w.alice.bucket.get(refsKey)).text(), "");
});

test("a grouped put that landed but answered with an error is rolled back too, and daily stays blank if not confirmable", { skip }, async () => {
  const w = await aggregateWorld(staleExport(), { sheets: { daily: "daily.csv" } });
  assert.equal((await arm(w, w.alice, "data/usage/about.md")).body.last.outcome, "ok");
  const dailyText = await (await w.alice.bucket.get(w.countFiles.daily)).text();
  const refsKey = await addCountSheet(w, "refs", "signup-refs.csv", 1);
  const sourcesKey = await addCountSheet(w, "sources", "signup-sources.csv", 2);
  const put = w.alice.bucket.put.bind(w.alice.bucket);

  // Case 1: the sources put commits, then the client sees an error; re-read finds it landed and rolls it back.
  let failLanding = true;
  w.alice.bucket.put = async (key, value, options) => {
    const written = await put(key, value, options);
    if (failLanding && key === sourcesKey) {
      failLanding = false;
      throw new Error("response lost after commit");
    }
    return written;
  };
  w.clock.now = NOW + 3_600_000;
  await dataObject(w, "pAlice").instance.alarm();
  const landed = (await status(w, w.alice, ["data/usage/about.md"])).body.sources[0].last;
  assert.equal(landed.outcome, "failed");
  assert.match(landed.said, /signup-sources\.csv/);
  assert.match(landed.said, /put back as they were/);
  assert.equal(await (await w.alice.bucket.get(refsKey)).text(), "");
  assert.equal(await (await w.alice.bucket.get(sourcesKey)).text(), "");
  assert.equal(await (await w.alice.bucket.get(w.countFiles.daily)).text(), dailyText);

  // Case 2: the failed sources write landed but the sheet on disk is a newer unknown version (cannot be confirmed
  // as this run's or the old one); daily.csv must stay blank, never restored to numeric sign-up counts.
  let unconfirmed = true;
  w.alice.bucket.put = async (key, value, options) => {
    if (unconfirmed && key === sourcesKey) {
      await put(key, value, options);
      await put(key, "someone else edited this sheet\n");
      throw new Error("response lost after commit");
    }
    return put(key, value, options);
  };
  w.clock.now = NOW + 2 * 3_600_000;
  await dataObject(w, "pAlice").instance.alarm();
  const left = (await status(w, w.alice, ["data/usage/about.md"])).body.sources[0].last;
  assert.equal(left.outcome, "failed");
  assert.match(left.said, /signup-sources\.csv/);
  assert.match(left.said, /daily\.csv was left as written/);
  const dailyAfter = await w.countSheet("daily");
  for (const r of dailyAfter.rows) assert.deepEqual([r.sign_ups, r.sign_ups_non_staff], ["", ""]);
  assert.equal(await (await w.alice.bucket.get(refsKey)).text(), "");
});
