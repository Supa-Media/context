/**
 * A BOT'S WORK LIST (SUPA-367, `docs/decisions/app-and-console/one-kind-of-bot.md`): the threads its orchestrator
 * started, as the bot's page, an agent and Tex read them.
 *
 * It takes the place of the box's `threads.json`, so the ids, states and limits are that file's
 * (`infra/bot-runner/src/threads.mjs`, `threadSteps.mjs`), and `engine`, `place`, `computer` and `session` say where
 * a thread runs and how it is resumed there. `apps/mcp/test/oneKindOfBot.test.mjs` holds the two equal.
 *
 * Pure, with no imports.
 */
"use strict";

/** waiting: on a person. review: ended with a pull request it opened. */
const THREAD_STATES = Object.freeze(["working", "waiting", "review", "done", "failed"]);
const STEP_STATES = Object.freeze(["todo", "doing", "done"]);
const MAX_STEPS = 12;
const MAX_STEP_TEXT = 80;
const MAX_THREAD_NAME = 80;
/** What a thread says to a person: the question it waits with, or what a finished one made; and the answers it offers. */
const MAX_SAY = 1000;
const MAX_OPTIONS = 4;
const MAX_OPTION = 80;
/** `t-<number>`, one thread for good: numbers go on across runs. */
const THREAD_ID = /^t-\d{1,6}$/;
const PULL = /^[\w.-]{1,100}\/[\w.-]{1,100}#\d{1,9}$/;

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const textOr = (value, otherwise) => (typeof value === "string" && value !== "" ? value : otherwise);
const timeOr = (value, otherwise) => (Number.isFinite(value) && value >= 0 ? value : otherwise);
// eslint-disable-next-line no-control-regex
const line = (value, most) => (typeof value === "string" ? value.replace(/[\x00-\x1f\x7f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, most).trim() : "");

/**
 * `say` and `options`, each left out when there is none. An answer that is too long is left out rather than cut: a tap
 * sends its words back, and cut words are an answer nobody offered.
 */
function askOf(value) {
  const say = line(value.say, MAX_SAY);
  const offered = (Array.isArray(value.options) ? value.options : []).map((each) => line(each, MAX_OPTION + 1)).filter((each) => each !== "" && each.length <= MAX_OPTION);
  const options = [...new Set(offered)].slice(0, MAX_OPTIONS);
  return { ...(say === "" ? {} : { say }), ...(value.state !== "waiting" || options.length === 0 ? {} : { options }) };
}

/** One thread as data, or null without an id and a state. */
function threadOf(value) {
  if (!isObject(value) || typeof value.id !== "string" || !THREAD_ID.test(value.id) || !THREAD_STATES.includes(value.state)) return null;
  const startedAt = timeOr(value.startedAt, 0);
  return {
    id: value.id,
    name: line(value.name, MAX_THREAD_NAME),
    task: textOr(value.task, null),
    state: value.state,
    engine: textOr(value.engine, ""),
    model: textOr(value.model, null),
    place: textOr(value.place, ""),
    computer: textOr(value.computer, null),
    session: textOr(value.session, ""),
    startedAt,
    lastProgressAt: timeOr(value.lastProgressAt, startedAt),
    endedAt: timeOr(value.endedAt, null),
    pr: typeof value.pr === "string" && PULL.test(value.pr) ? value.pr : null,
    reason: textOr(value.reason, null),
    ...askOf(value),
    steps: (Array.isArray(value.steps) ? value.steps : [])
      .filter((step) => isObject(step) && STEP_STATES.includes(step.state) && line(step.text, MAX_STEP_TEXT) !== "")
      .slice(0, MAX_STEPS)
      .map((step) => ({ text: line(step.text, MAX_STEP_TEXT), state: step.state })),
  };
}

/** The list as data: threads that can't be read, and a second one under the same id, are left out. */
function workListOf(value) {
  const seen = new Set();
  const threads = [];
  for (const each of Array.isArray(value?.threads) ? value.threads : []) {
    const thread = threadOf(each);
    if (thread === null || seen.has(thread.id)) continue;
    seen.add(thread.id);
    threads.push(thread);
  }
  return { threads };
}

module.exports = { THREAD_STATES, STEP_STATES, MAX_STEPS, MAX_STEP_TEXT, MAX_THREAD_NAME, MAX_SAY, MAX_OPTIONS, MAX_OPTION, THREAD_ID, threadOf, workListOf };
