"use strict";

/**
 * What Agent Mail shows of a bot beside its name (SUPA-292, mock v2 sections 6 and 7; approved by Seyi, 2026-12-24):
 * nothing while it is well, one dot and one word when it is paused, stopped or offline, and the model it runs on.
 *
 * `botSign` puts it together from three things: the bot's card (its pause, its daily limit, its models), what its
 * runner last said (`infra/bot-runner/src/botState.js`), and, for a bot that runs outside Context, when it last checked
 * in. Everything the runner says carries its own end, so a sign nobody renews goes by itself.
 *
 * Everyone who may see the bot gets the word. Why it is so (`why`) is for the workspace's members: the caller says who is told.
 * Codes and numbers only: never an error's text, a dollar amount or a sign-in's name.
 *
 * `readBotSign` is how the app takes one from an answer or a frame, so both sides agree on the shape.
 */

const { botRuntime, isPaused, presenceOf } = require("./botPresence.cjs");
const { fallbacksOf, modelOf, runSettings, runsOnCloudflare, runsOnComputer } = require("./botRunner.cjs");
const { texPlaceOf, texTurnModelOf } = require("./turnModel.cjs");

/** Amber for the first, red for the others. */
const SIGN_WORDS = Object.freeze(["paused", "stopped", "offline"]);
const WHY_KINDS = Object.freeze(["card", "budget", "limit", "stopped", "sign-in", "access", "failing", "stuck", "checks"]);
/** What a runner may say is wrong, and the word it is shown as. */
const PROBLEMS = Object.freeze({ limit: "paused", stopped: "stopped", "sign-in": "offline", access: "offline", failing: "offline", stuck: "offline" });
const MAX_WORK = 20;
const MAX_STEP = 80;
/** How a bot is on a thread (`infra/bot-runner/src/workSignal.js`). */
const WORK_HOW = Object.freeze(["quick", "run", "main", "stopped", "waiting"]);

const time = (value) => (Number.isSafeInteger(value) && value > 0 ? value : null);
const words = (value, max) => (typeof value === "string" && value.trim() !== "" && value.length <= max ? value.trim() : null);
const object = (value) => (value !== null && typeof value === "object" && !Array.isArray(value) ? value : null);

/** A model's short name: "Opus 5.6", "Terra 6.1". An id nobody listed is spelled out, and none is null. */
function shortModel(id) {
  const said = words(id, 80);
  if (said === null) return null;
  const label = modelOf(said)?.label ?? said;
  const gpt = /^GPT-(\d+(?:\.\d+)?) ([A-Z][a-z]+)$/.exec(label);
  if (gpt !== null) return `${gpt[2]} ${gpt[1]}`;
  if (label !== said || /[\sA-Z]/.test(said)) return label.replace(/^Claude /, "");
  return said.split("-").map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
}

/** Whether a card says its bot checks in by itself: only then is a missed check-in a problem. */
function checksIn(props) {
  const said = ["runtime", "reach", "checks_every"].some((key) => props?.[key] !== undefined && props[key] !== null && props[key] !== "");
  return said && botRuntime(props, typeof props.reach === "string" ? props.reach : "") !== "webhook";
}

/**
 * @param {{props: object|null, health?: object|null, checkedAt?: number|null, tellWhy?: boolean, now: number}} bot
 *   `health` is what the runner last sent, as `readHealth` has it
 */
function botSign({ props, health = null, checkedAt = null, tellWhy = false, now }) {
  const managed = runsOnCloudflare(props);
  // Of a bot on a computer, or on Tex, only its run is known; whether it is offline is its check-ins', as for any bot run elsewhere.
  const said = managed ? health : runsOnComputer(props) || texPlaceOf(props) !== null ? { running: health?.running } : null;
  const live = (part) => (part && part.until > now ? part : null);
  const run = live(said?.running);
  const wrong = () => {
    if (isPaused(props)) return { word: "paused", why: { kind: "card" } };
    // A bot at work is not stopped or offline, whatever its last runs came to.
    if (run !== null) return null;
    if (managed) {
      const spend = live(said?.spend);
      // Against the card as it is now, so a limit raised there counts at once.
      if (spend !== null && spend.usd >= runSettings(props).dailyLimit + spend.raised) return { word: "paused", why: { kind: "budget", until: spend.until }, until: spend.until };
      const problem = live(said?.problem);
      return problem === null ? null : { word: PROBLEMS[problem.kind], why: { kind: problem.kind, since: problem.since, ...(problem.count ? { count: problem.count } : {}), ...(problem.next ? { until: problem.next } : {}) }, until: problem.until };
    }
    if (!checksIn(props)) return null;
    const presence = presenceOf({ props, checkedAt, now });
    return presence.state === "offline" ? { word: "offline", why: { kind: "checks", since: presence.lastAt } } : null;
  };
  const found = wrong();
  const until = found === null ? (run?.until ?? null) : (found.until ?? null);
  return {
    here: managed,
    running: run !== null,
    ...(found === null ? {} : { word: found.word, ...(tellWhy ? { why: found.why } : {}) }),
    ...(until === null ? {} : { until }),
    ...modelsOf(props, managed, run, live(said?.backup)),
  };
}

/** The model in use while it runs; between runs the one its card names, or its backup while the first choice rests. */
function modelsOf(props, managed, run, resting) {
  if (!managed) {
    // On Tex a turn may run on another model than `model:` names, and that one is who answers.
    const model = shortModel(texTurnModelOf(props) ?? props?.model);
    return model === null ? {} : { model };
  }
  const first = shortModel(runSettings(props).model);
  const backup = shortModel(fallbacksOf(props)[0]?.model);
  const model = shortModel(run?.model) ?? (resting !== null ? (shortModel(resting.model) ?? backup) : null) ?? first;
  if (model === null) return {};
  const onBackup = first !== null && model !== first && (run === null || run.backup === true);
  return { model, backup: onBackup ? null : backup, ...(onBackup ? { first, ...(resting === null ? {} : { retryAt: resting.until }) } : {}) };
}

/** What a runner sent about its bot, with nothing in it but what is named here; null for something else. */
function readHealth(value) {
  const raw = object(value);
  if (raw === null) return null;
  const part = (each, read) => {
    const held = object(each);
    const until = time(held?.until);
    const said = until === null ? null : read(held);
    return said === null ? null : { ...said, until };
  };
  const amount = (each) => (Number.isFinite(each) && each >= 0 ? each : 0);
  return {
    running: part(raw.running, (run) => ({ model: words(run.model, 80), backup: run.backup === true })),
    problem: part(raw.problem, (problem) => (Object.hasOwn(PROBLEMS, problem.kind) && time(problem.since) !== null ? { kind: problem.kind, since: problem.since, ...(time(problem.count) === null ? {} : { count: problem.count }), ...(time(problem.next) === null ? {} : { next: problem.next }) } : null)),
    backup: part(raw.backup, (backup) => ({ model: words(backup.model, 80) })),
    spend: part(raw.spend, (spend) => ({ usd: amount(spend.usd), raised: amount(spend.raised) })),
  };
}

/** What a bot is on now, as its runner sent it: a note's path and the thread in it. Null for something else. */
function readWork(value) {
  if (!Array.isArray(value)) return null;
  return value.slice(0, MAX_WORK).flatMap((each) => {
    const raw = object(each);
    const [note, thread, since, until] = [words(raw?.note, 1024), words(raw?.thread, 64), time(raw?.since), time(raw?.until)];
    if (note === null || thread === null || since === null || until === null || !WORK_HOW.includes(raw.how)) return [];
    const step = words(raw.step, MAX_STEP);
    return [{ note, thread, how: raw.how, since, until, ...(step === null ? {} : { step }) }];
  });
}

/** A sign as an answer or a frame carries it, or null: nothing is said of this bot. */
function readBotSign(value) {
  const raw = object(value);
  if (raw === null) return null;
  const why = object(raw.why);
  const names = ["model", "first", "backup"].flatMap((key) => (words(raw[key], 80) === null ? [] : [[key, raw[key]]]));
  const times = (from, keys) => Object.fromEntries(keys.flatMap((key) => (time(from[key]) === null ? [] : [[key, from[key]]])));
  const work = (Array.isArray(raw.work) ? raw.work : []).slice(0, MAX_WORK).flatMap((each) => {
    const one = object(each);
    const thread = words(one?.thread, 300);
    if (thread === null || !WORK_HOW.includes(one.how) || time(one.until) === null || time(one.since) === null) return [];
    const step = words(one.step, MAX_STEP);
    return [{ thread, how: one.how, since: one.since, until: one.until, ...(step === null ? {} : { step }) }];
  });
  return {
    here: raw.here === true,
    running: raw.running === true,
    ...(SIGN_WORDS.includes(raw.word) ? { word: raw.word, ...(why !== null && WHY_KINDS.includes(why.kind) ? { why: { kind: why.kind, ...times(why, ["since", "until", "count"]) } } : {}) } : {}),
    ...Object.fromEntries(names),
    ...(raw.backup === null ? { backup: null } : {}),
    ...times(raw, ["until", "retryAt"]),
    ...(work.length === 0 ? {} : { work }),
  };
}

module.exports = { MAX_WORK, SIGN_WORDS, WHY_KINDS, WORK_HOW, botSign, readBotSign, readHealth, readWork, shortModel };
