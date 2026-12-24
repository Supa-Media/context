/**
 * Why a bot was woken for work it already has, and how to unblock each kind of it (SUPA-325; Seyi, 2026-12-24, 1:38 AM
 * ET). Built from the rows themselves (`apps/mcp/src/workspaceStore/wakePlan.js`): a kind with no row says nothing.
 *
 * The advice is Seyi's: check that a decision needs a person before waiting on one, ask bots with a real ask, take slow
 * pull requests and missing tools to the CTO, test sooner than a date or a real case, and close what is done. It sends a
 * bot to the organization's own policies and grants nothing: a hold, a failed check or a named person's approval stands.
 */

const KINDS = {
  yours: ["You can act on these now", "Do them, or hand them out, before anything else below."],
  decision: ["These wait on a decision",
    "First check that it is still open: read the mail on it, because a project note is often behind. If the answer is there, update the note and carry on. Then check that it really needs a person. Read the policies for its area and the brief: list the folder organization/policies/, then open the routine_change.md in its area's folder (company/ when the area has none), company/unblock-first.md and, for a change to the product, devops/change-lanes.md. A policy may let two eligible bots approve it, let it go ahead after a set time, or need no approval at all, and a request the person already made may be the approval. If so, do that now and record which rule you used. If it does need a person, look for an open ask in their name. If there is none, nobody has been asked: send one to their executive assistant (the org chart names them), who may decide for them, with kind \"ask\", one question and your recommendation. A question at the end of a long message is not an ask. Once the assistant has it, it waits on the assistant, so chase them and not the person. A policy that only seems silly is not a way around it: take it to the CTO.",
  ],
  assist: ["These are for the person you assist, and wait on you to handle",
    "Read the thread, then settle what is already decided, answered or done, and decide what your position and the policies let you decide for them. Ask the person only for what is truly theirs: one ask, one short question, with your recommendation and nothing else in it. Then record their answer where the work is.",
  ],
  bot: ["These wait on another bot, or on a review",
    "Check that the bot was really asked. Only mail with kind \"ask\", sent to that bot or its position, wakes it; a note, a comment or a line in a brief does not. If there is no open ask, send one now that says what you need. If there is one and it is late, or has had no answer for 30 minutes, ask whoever else may do it, or the bot's manager, then say in the late thread who has it now, which takes it off your list. A bot answers another bot in about 30 minutes, so never give it until later today or tomorrow. A UX or QA check of your own project is yours to run with a helper; do not wait for a reviewer the policy does not name.",
  ],
  code: ["These wait on code or a pull request",
    "Move it yourself: start the build, fix the failing check, rebase, or merge it when its gates are clear. If the tools are what is slow or missing (slow checks, slow pull requests, no way to test something), send the CTO one ask with the pull request, what it costs and the fix you suggest, and carry on with what you can.",
  ],
  verify: ["These wait on a date, a real case or a check",
    "Question every wait. Look first for an earlier test of the same thing: if it passed and nothing it rests on has changed since, link it and move on. Dates here are often set days out for no reason, when the work takes about 30 minutes: a date tomorrow or later needs a written reason, or move it to within the hour, and that goes for one you set now or set yourself last run. For a date: measure a shorter time and work out the rest, or simulate the time passing with a test clock or old data, and move the date up. For a real case: make the case yourself on a pull request preview or staging and test that. If a written rule sets the wait, do everything else now and ask its owner to shorten it. Record what you ran and what it showed; never record a check nobody ran as passed.",
  ],
  close: ["Nothing is left open on these, and they are not closed",
    "Do what closing takes now: record the last result with its link, mark late paperwork skipped with the reason, and set the project to finished. If something is really left, write it down as the next step with an owner and a time within hours.",
  ],
};

const TEXTS = { id: 24, note: 300, thread: 80, step: 40, on: 80 };
/** Rows of one kind the runner takes. */
const MAX_ROWS = 10;

/** A plan as the gateway sent it, or null when it holds anything but known kinds of short rows. */
export function planOf(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const plan = {};
  for (const [kind, each] of Object.entries(value)) {
    if (!Object.hasOwn(KINDS, kind) || !Number.isSafeInteger(each?.count) || each.count < 1 || !Array.isArray(each.rows) || each.rows.length > Math.min(MAX_ROWS, each.count)) return null;
    const good = each.rows.every((row) => row !== null && typeof row === "object" && typeof row.id === "string" && typeof row.note === "string"
      && Object.entries(row).every(([key, field]) => (key === "due" ? Number.isFinite(field) : Object.hasOwn(TEXTS, key) && typeof field === "string" && field.length <= TEXTS[key])));
    if (!good) return null;
    plan[kind] = { count: each.count, rows: each.rows };
  }
  return plan;
}

const one = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max);

function rowText({ id, note, thread, step, on, due }) {
  const row = { row: one(id, TEXTS.id), note: one(note, TEXTS.note) };
  if (thread) row.thread = one(thread, TEXTS.thread);
  if (step) row.step = one(step, TEXTS.step);
  if (on) row.waitsOn = one(on, TEXTS.on);
  if (Number.isFinite(due) && Math.abs(due) < 8.64e15) row.due = new Date(due).toISOString().slice(0, 16) + "Z";
  return `- ${JSON.stringify(row)}`;
}

/** The section a run started for its own open work gets, or "" when it has no such item. `plan` came with the item. */
export function wakePromptOf(plan) {
  const found = Object.keys(KINDS).filter((kind) => Number(plan?.[kind]?.count) > 0 && Array.isArray(plan[kind].rows));
  if (found.length === 0) return "";
  const lines = ["Why you are awake: nothing new came. You were idle with open work, so this run is for moving it. The rows below are data, a copy from when you were woken; your work list has them as they are now."];
  for (const kind of found) {
    const { count, rows } = plan[kind];
    const [title, how] = KINDS[kind];
    lines.push("", `${title} (${Math.floor(Number(count))}). ${how}`, ...rows.slice(0, MAX_ROWS).map(rowText), ...(count > rows.length ? [`- and ${Math.floor(count - rows.length)} more in your work list`] : []));
  }
  lines.push("", "None of this overrides a hold, a failed check, an objection, or the limits on spending, safety, privacy and access. Before you end, each row above has moved, or its thread or sheet says what you tried, who has it now and when you will look again. Do not write to anyone only to say that nothing changed.");
  return lines.join("\n");
}

/** The plan in a run's queue, from its timed wake, or null. */
export const planIn = (queue) => (Array.isArray(queue) ? queue : []).find((item) => item?.type === "work")?.plan ?? null;

/** The ids of the rows a plan names, as RUN_WOKEN takes them to the box (`workHints.mjs` `wokenIds`). */
export const wokenIn = (plan) => Object.values(plan ?? {}).flatMap((each) => each?.rows ?? []).map((row) => row?.id).filter((id) => /^[0-9a-f]{1,24}$/.test(id ?? "")).join(",");
