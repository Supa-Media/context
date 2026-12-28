/**
 * The sheet a stuck bot's answers are kept in, one row a question (`tools/notes/askLead.js`;
 * docs/decisions/app-and-console/ask-lead.md). Every answer is a rule the next bot reads instead of asking, and a person
 * overturns one by writing in its `overturned` cell. This is the pure half: its columns, when two questions are the same
 * one, and what an ordinary save may not do to it.
 *
 * The guard keeps a bot from writing its own answer by hand or by habit. It is not a security boundary: see
 * `projects/seatSteps.js`, which guards a seat's check the same way for the same reason.
 */
import { parseSheet } from "../sheets/csv.js";
import { cellOf, seatStepProblem } from "./seatSteps.js";

/** The organization's sheet. A project fewer people see keeps its own, `<project>/decisions.csv`. */
export const DECISIONS = "organization/decisions.csv";
export const HEADER = ["id", "at", "project", "bot", "kind", "seat", "question", "state", "answer", "rule", "reason", "decided_by", "overturned", "run"].map((name) => `${name}:text`).join(",") + "\n";

/** What only the real lead answers, and why. Everything else is a `choice`. */
export const RESERVED = Object.freeze({ access: "it gives new access", irreversible: "it can't be undone", money: "it spends money" });
export const KINDS = Object.freeze(["choice", ...Object.keys(RESERVED)]);
/** A row's `state`: with the lead, with a stand-in, handed back by a stand-in who may not answer it, or answered. */
export const STATES = Object.freeze({ LEAD: "with lead", STAND_IN: "with stand-in", REFERRED: "for the lead", ANSWERED: "answered" });

const plain = (question) => question.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** Whether two questions are the same one, whatever their letter case, spacing and punctuation. */
export const sameQuestion = (one, other) => plain(one) !== "" && plain(one) === plain(other);

const FIELDS = { ticket: /\bticket ([0-9a-f]{64})\b/, to: /\bfor ([a-z0-9][a-z0-9-]*)/, asked: /\basked (\S+)/ };
/** The `run` cell: the stand-in's hashed ticket, the mail name the answer goes to, and when the lead was asked. */
export const readRun = (cell) => Object.fromEntries(Object.entries(FIELDS).map(([name, shape]) => [name, shape.exec(cell)?.[1] ?? null]));
export const writeRun = ({ ticket, to, asked }) =>
  [["ticket", ticket], ["for", to], ["asked", asked]].flatMap(([name, value]) => (value ? [`${name} ${value}`] : [])).join(" · ");

// Any folder's decisions.csv (a custom job folder such as Work/Projects, or any case) is guarded once it holds our
// columns (isOurs): an ordinary sheet that happens to share the name has none of them.
const isDecisions = (path) => typeof path === "string" && (path === DECISIONS || /^(?:[^/]+\/){2,}decisions\.csv$/i.test(path));
/** A sheet of somebody's own that is only called decisions.csv has none of these. */
const isOurs = (sheet) => ["id", "decided_by", "overturned", "run"].every((name) => sheet.columns.some((column) => column.name === name));

/**
 * The refusal for an ordinary save that writes, changes or drops an answer, or null. `overturned` is always open, and a
 * sheet that no longer reads back whole can be put right.
 */
export function decisionRowsProblem(path, previous, next) {
  if (!isDecisions(path) || typeof next !== "string") return null;
  const before = typeof previous === "string" ? parseSheet(previous) : null;
  const after = parseSheet(next);
  if (!(before && isOurs(before)) && !isOurs(after)) return null;
  const refuse = (why) => `nothing was written: ${why}. Rows here are written by write action ask_lead alone. To overturn an answer, write what holds instead in its overturned cell, with rows { update: { match: { id }, set: { overturned } } }.`;
  if (after.tooLarge || after.errors.length) return refuse("this sheet would not read back whole");
  if (before && (before.tooLarge || before.errors.length)) return null;
  const old = new Map((before?.rows ?? []).map((row) => [cellOf(row, "id"), row]));
  const seen = new Set();
  for (const row of after.rows) {
    const id = cellOf(row, "id");
    const was = old.get(id);
    if (was === undefined || seen.has(id)) return refuse(`${id || "a row with no id"} is not an answer ask_lead recorded`);
    seen.add(id);
    const changed = Object.keys(was).find((name) => name !== "overturned" && cellOf(was, name) !== cellOf(row, name));
    if (changed !== undefined) return refuse(`${id} would have another ${changed}`);
  }
  const dropped = [...old.keys()].find((id) => !seen.has(id));
  return dropped === undefined ? null : refuse(`${dropped} would be dropped`);
}

/** What an ordinary save may not write in the sheets one action keeps, or null. The action itself says so in `options`. */
export const ownRowsProblem = (path, previous, next, { seatCheck, askLead }) =>
  (seatCheck === true ? null : seatStepProblem(path, previous, next)) ?? (askLead === true ? null : decisionRowsProblem(path, previous, next));
