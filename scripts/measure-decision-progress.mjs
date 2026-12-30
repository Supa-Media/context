import { readFileSync } from "node:fs";
import { routingMetrics } from "../apps/mcp/src/approvals/routingMetrics.js";

const HELP = `Usage: node scripts/measure-decision-progress.mjs < observations.json

Input is a JSON object with "now" and an "observations" array. A routing
rehearsal input with "history" in place of "observations" also works.
Each observation describes one lifecycle row at the observation time:
  id         Optional row label.
  actor      Named next actor. Omit or use null when unknown.
  askedAt    When the actor was asked. Omit or use null when undated.
  dueAt      Deadline, if any. An uncleared row is overdue after its deadline.
  clearedAt  When all waits cleared, if observed.
  resumedAt  When the owner actually resumed work, if observed.

All times are integer Unix milliseconds. For example:
{"now":2000,"observations":[{"id":"review","actor":"Ops","askedAt":1000,"dueAt":1500,"clearedAt":1900}]}
A queued, dispatched, or acknowledged wake is delivery evidence only.
Set resumedAt only from evidence of work actually resuming.
The report is JSON, and row numbers are 1-based input positions.`;

const timestamp = (value) => Number.isSafeInteger(value) && value >= 0;

function measure(input) {
  const rows = input?.observations ?? input?.history;
  const now = input?.now;
  if (!timestamp(now) || !Array.isArray(rows)) {
    throw new Error("Expected now in Unix milliseconds and an observations array");
  }
  const missingNextAsk = [];
  const clearedUnresumed = [];
  const observations = rows.map((row, index) => {
    const number = index + 1;
    if (!row || typeof row !== "object" || Array.isArray(row)) throw new Error(`Expected an object for row ${number}`);
    if ((row.id != null && typeof row.id !== "string") || (row.actor != null && typeof row.actor !== "string")) {
      throw new Error(`Expected text for id and actor in row ${number}`);
    }
    for (const field of ["askedAt", "dueAt", "clearedAt", "resumedAt"]) {
      const value = row[field];
      if (value != null && (!timestamp(value) || (field !== "dueAt" && value > now))) {
        throw new Error(`Invalid ${field} for row ${number}`);
      }
    }
    const { askedAt, dueAt, clearedAt, resumedAt } = row;
    if (resumedAt != null && (clearedAt == null || resumedAt < clearedAt)) {
      throw new Error(`resumedAt needs a preceding clearance for row ${number}`);
    }
    const actor = row.actor?.trim() || null;
    const location = { row: number, ...(row.id ? { id: row.id } : {}) };
    const missing = [];
    if (actor === null) missing.push("actor");
    if (askedAt == null) missing.push("askedAt");
    if (missing.length) missingNextAsk.push({ ...location, missing });
    if (clearedAt != null && resumedAt == null) clearedUnresumed.push({ ...location, ageMs: now - clearedAt });
    return { actor, askedAt, dueAt, clearedAt, resumedAt };
  });

  return { ...routingMetrics(observations, now), missingNextAsk, clearedUnresumed };
}

if (process.argv.includes("--help")) {
  console.log(HELP);
} else {
  try {
    console.log(JSON.stringify(measure(JSON.parse(readFileSync(0, "utf8"))), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
