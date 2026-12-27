/**
 * What a runner's bots record as blocked, one `work_block` log line each (SUPA-473): which of the five choices it waits on,
 * its name, and what became of it. Before this only the readable session notes said so, and counting them was by hand.
 *
 * The box sends only the name (`infra/bot-runner/src/work.mjs`). Its list gives each choice a form of its own
 * (`infra/bot-runner/src/blockers.mjs` `FORMS`), so the choice is read back from that form and the call keeps its shape:
 * an older gateway refuses an argument it doesn't know, and the block with it. A handle, a bot's mail name, a date, a pull
 * request or a run is an identifier; anything else is logged as `other`, without its words.
 */
const REPO = "[A-Za-z0-9_.-]{1,100}/[A-Za-z0-9_.-]{1,100}";
// In this order: a date also has the form of a bot's name.
const FORMS = [
  ["person", /^@[a-z0-9][a-z0-9._-]{0,63}$/i],
  ["date", /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z)?$/],
  ["pull_request", new RegExp(`^${REPO}#[1-9]\\d{0,8}$`)],
  ["check", new RegExp(`^https://github\\.com/${REPO}/actions/runs/\\d{1,20}(?=[/?#]|$)`)],
  ["bot", /^[a-z0-9][a-z0-9 '._-]{0,63}$/i],
];

/** `{ waitsOn, name }` for what a block names; a run's link is kept only up to its number. */
export function blockNames(on) {
  for (const [waitsOn, form] of FORMS) {
    const match = form.exec(String(on ?? ""));
    if (match) return { waitsOn, name: match[0] };
  }
  return { waitsOn: "other", name: null };
}

/** Logs one block. `result`: `kept`, `handed_over` (refused: the project goes to whoever it names) or `not_kept`. */
export function logBlock({ bot, task, row, on, until, result }) {
  const at = Number(until);
  console.log(JSON.stringify({ event: "work_block", bot, task, row: row ?? null, ...blockNames(on), until: Number.isFinite(at) ? at : null, result }));
}
