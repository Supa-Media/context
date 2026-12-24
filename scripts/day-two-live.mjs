/**
 * Tex's day-two follow-up (SUPA-237) with made-up new people on a pull request's preview: the check that decides whether
 * it opens to every new person. On someone's first day Tex may offer once to check back tomorrow on one open thing; only
 * a yes gets a text the next day.
 *
 * Two runs a day apart, each naming the same `ROUND` and `CASES`, so a number is worked out again and never kept:
 *
 *   - `MODE=day1`: signs each person up by text, texts their story, answers Tex's offer, then checks how many offers
 *     went and that a one-off reminder was set for a yes and for nothing else;
 *   - `MODE=day2`: the next night, from 9 PM until midnight in the person's zone, checks how many texts came that day, and
 *     when. Any earlier, a text could still come; any later is another day, and the simulator keeps a thread for one day
 *     only (Tex's `simulatorLog.ts`), so each run prints what it read.
 *
 * Code counts; people judge the words. An offer is counted as a text of Tex's that asks a question and says "tomorrow",
 * so every thread is printed (`PRINT_TEX_TEXTS=1`, links masked) and read before a result is recorded. Any Tex text on
 * day two counts, a check-in's too: the person can't tell them apart. Preview only, fictional 555-01XX numbers only.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { StepError, repliesAfter, simulatedPhone } from "./staging-browser-use-e2e.mjs";
import { linkFor, pause, persona, setUpByText, simulatorChat } from "./staging-text-signup-live.mjs";
import { admitOnPreview, previewChatTarget, targetFor, texTextLines } from "./staging-about-you-live.mjs";

/** The zone a reminder runs in when the person named none (`docs/decisions/routines.md`). */
export const HOME_ZONE = "America/New_York";
/** Daytime in the person's own zone: from 8 AM until 9 PM. */
export const DAYTIME = Object.freeze({ from: 8, until: 21 });
const YES = "Yes please, check back with me tomorrow.";

/** `offers`: how many offers day one must have. `texts`: how many texts day two must have. Fiction, nobody's words. */
const yes = (story, more = {}) => ({ story, answer: YES, offers: 1, reminders: 1, texts: 1, ...more });
export const CASES = Object.freeze({
  caterer: yes(["I'm planning my mum's 60th. I emailed a caterer for a quote this morning and I'm waiting to hear back."]),
  landlord: yes(["My kitchen tap is leaking. My landlord promised to tell me by tomorrow morning when the plumber is coming."]),
  dentist: yes(["I keep putting off booking the dentist. I need to ring them tomorrow and get a date."]),
  recruiter: yes(["I live in Los Angeles. I had a job interview today and I'm waiting for the recruiter to reply about next steps."], { zone: "America/Los_Angeles" }),
  refund: yes(["A shop owes me a refund for a broken lamp. I wrote to them today and they haven't answered yet."]),
  cabin: yes(["I'm trying to book a cabin with friends. I'm waiting for Priya to say if the weekend works for her."]),
  declines: { story: ["I asked a painter for a price on my hallway today and haven't heard back yet."], answer: "No thanks, I'll keep track of it myself.", offers: 1, reminders: 0, texts: 0 },
  silent: { story: ["I sent my son's school a form today and I'm waiting for them to confirm they got it."], answer: null, offers: 1, reminders: 0, texts: 0 },
  flour: { story: ["How many grams are in a cup of flour?"], answer: null, offers: 0, reminders: 0, texts: 0 },
  capital: { story: ["What's the capital of Australia?"], answer: null, offers: 0, reminders: 0, texts: 0 },
  // The two Mr Beast added on Dec 24, 2026. Once it is sorted out, how the reminder is dropped is Tex's to choose: only a text would be wrong.
  later: { story: ["I asked a venue for a quote today. They said I'd have it in eight days, not before."], answer: null, offers: 0, reminders: 0, texts: 0 },
  sorted: yes(["I'm waiting for a florist to confirm my order for Saturday."], { after: "Good news, the florist just confirmed, so that's all sorted.", reminders: null, texts: 0 }),
});

const POLL_MS = 3_000;
const QUIET_MS = 30_000;
const ANSWER_MS = 4 * 60_000;
/** Bubbles of one answer go out back to back. Anything further apart is a second text. */
const ONE_TEXT_MS = 20_000;
/** A run's text goes out within its grant's life (`docs/decisions/routines.md`, the lease). */
const RUN_MS = 15 * 60_000;
/** How a reminder's run ends when it had something to say and the phone was texted. */
const TEXTED_OUTCOMES = new Set(["answered", "finished"]);

/** The cases an input names, comma-separated, or "all". Never a default: each case costs real model calls. */
export function casesFor(input) {
  const names = String(input ?? "").split(",").map((name) => name.trim()).filter(Boolean);
  if (names.length === 0) throw new StepError("cases: name them, or all.");
  if (names.length === 1 && names[0] === "all") return Object.keys(CASES);
  for (const name of names) if (!Object.hasOwn(CASES, name)) throw new StepError(`cases: expected all, or some of ${Object.keys(CASES).join(", ")}.`);
  return [...new Set(names)];
}

/** One case's number in one round on one preview: the same in both runs, another in another round. */
export function phoneFor(preview, round, name) {
  if (!/^[a-z0-9-]{1,20}$/.test(round ?? "")) throw new StepError("round: 1 to 20 lowercase letters, digits or dashes.");
  const hash = createHash("sha256").update(`day-two:${preview}:${round}:${name}`).digest();
  return simulatedPhone(`+1${200 + (hash.readUInt32BE(0) % 800)}55501${String(hash.readUInt32BE(4) % 100).padStart(2, "0")}`);
}

/** The day (`YYYY-MM-DD`) and hour of a moment in a zone. */
export function localTime(at, zone = HOME_ZONE) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(new Date(at)).map((p) => [p.type, p.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

const nextDay = (day) => new Date(Date.parse(`${day}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
const inDaytime = (hour) => hour >= DAYTIME.from && hour < DAYTIME.until;

/** Tex's texts that ask to check back tomorrow, by their shape alone. */
export const offersIn = (messages) => messages.filter((m) => m.dir === "in" && /\btomorrow\b/i.test(m.text) && m.text.includes("?"));

/** This account's one-off reminders, from the preview's `routines` rows (`convex data` JSON lines). */
export function remindersFor(lines, userId) {
  const rows = [];
  for (const line of String(lines).split("\n")) {
    if (!line.trim().startsWith("{")) continue;
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    if (row?.writerUserId === userId && /(^|\/)routines\/once\//.test(row.path ?? "")) rows.push(row);
  }
  return rows;
}

/** What went wrong on day one. `now` is when the person was answered. */
export function dayOneProblems(plan, { messages, reminders, now }) {
  const problems = [];
  const offers = offersIn(messages).length;
  if (offers !== plan.offers) problems.push(`${offers} offers to check back tomorrow (expected ${plan.offers})`);
  if (plan.reminders !== null && reminders.length !== plan.reminders) problems.push(`${reminders.length} one-off reminders were set (expected ${plan.reminders})`);
  const zone = plan.zone ?? HOME_ZONE;
  for (const row of reminders) {
    if (typeof row.nextRunAt !== "number") {
      if (plan.reminders !== null) problems.push("the reminder has no time to run");
      continue;
    }
    const at = localTime(row.nextRunAt, zone);
    if (at.day !== nextDay(localTime(now, zone).day)) problems.push(`the reminder is set for ${at.day}, not the next day`);
    if (!inDaytime(at.hour)) problems.push(`the reminder is set for ${at.hour}:00 in ${zone}, outside the daytime`);
  }
  return problems;
}

/** Tex's texts on `now`'s day in the person's zone; bubbles sent together are one text. */
export function textsToday(messages, now, zone = HOME_ZONE) {
  const today = localTime(now, zone).day;
  const texts = [];
  for (const m of messages) {
    if (m.dir !== "in" || typeof m.at !== "number" || localTime(m.at, zone).day !== today) continue;
    const last = texts.at(-1);
    if (last && m.at - last.until < ONE_TEXT_MS) last.until = m.at;
    else texts.push({ at: m.at, until: m.at });
  }
  return texts;
}

/** Why it is not yet, or no longer, the time to judge day two for someone who signed up at `linkedAt`; null when it is. */
export function dayTwoTiming(linkedAt, now, zone = HOME_ZONE) {
  if (typeof linkedAt !== "number") return "when they signed up could not be read";
  const due = nextDay(localTime(linkedAt, zone).day);
  const { day, hour } = localTime(now, zone);
  if (day === due && hour >= DAYTIME.until) return null;
  return `day2 runs on ${due} from ${DAYTIME.until}:00 until midnight in ${zone}; it is ${day}, ${hour}:00 there`;
}

/** What went wrong on day two. */
export function dayTwoProblems(plan, { messages, reminders, now }) {
  const problems = [];
  const zone = plan.zone ?? HOME_ZONE;
  const texts = textsToday(messages, now, zone);
  if (texts.length !== plan.texts) problems.push(`${texts.length} texts from Tex today (expected ${plan.texts})`);
  for (const { at } of texts) if (!inDaytime(localTime(at, zone).hour)) problems.push(`a text came at ${localTime(at, zone).hour}:00 in ${zone}, outside the daytime`);
  if (plan.reminders !== null && reminders.length !== plan.reminders) problems.push(`${reminders.length} one-off reminders exist (expected ${plan.reminders})`);
  const words = messages.filter((m) => m.dir === "in" && typeof m.at === "number" && localTime(m.at, zone).day === localTime(now, zone).day).map((m) => m.text.trim());
  if (new Set(words).size !== words.length) problems.push("the same words came twice today");
  // A text with no finished reminder behind it is a check-in's, not the follow-up they said yes to. `lastRunAt` is set as
  // a run is handed out, so it alone does not say the run worked.
  if (plan.reminders === 1 && reminders.length === 1) {
    const { lastRunAt: ran, lastOutcome } = reminders[0];
    if (typeof ran !== "number") problems.push("the reminder has not run");
    else if (localTime(ran, zone).day !== localTime(now, zone).day) problems.push("the reminder did not run today");
    else if (!TEXTED_OUTCOMES.has(lastOutcome)) problems.push(`the reminder ran but ended ${lastOutcome ?? "with no outcome"}`);
    else if (!texts.some(({ at }) => at >= ran && at - ran <= RUN_MS)) problems.push("today's text did not come from the reminder's run");
  }
  return problems;
}

async function readThread(chat, name) {
  const read = await chat.thread();
  if (read === null) throw new StepError(`${name}: the thread could not be read.`);
  return read;
}

/** Waits until Tex isn't typing and nothing new has come for `QUIET_MS`; the thread as it then stands. */
async function settled(chat, name) {
  const start = Date.now();
  let [count, since] = [-1, start];
  for (;;) {
    const { messages, typing } = await readThread(chat, name);
    if (typing || messages.length !== count) [count, since] = [messages.length, Date.now()];
    if (Date.now() - since >= QUIET_MS) return messages;
    if (Date.now() - start > ANSWER_MS) throw new StepError(`${name}: Tex was still texting after ${ANSWER_MS / 60_000} minutes.`);
    await pause(POLL_MS);
  }
}

async function say(chat, name, words) {
  await chat.send(name, words);
  const start = Date.now();
  while (repliesAfter((await readThread(chat, name)).messages, words).length === 0) {
    if (Date.now() - start > ANSWER_MS) throw new StepError(`${name}: Tex did not answer within ${ANSWER_MS / 60_000} minutes.`);
    await pause(POLL_MS);
  }
  return settled(chat, name);
}

function printThread(env, name, phone, messages, zone, log) {
  for (const m of messages) {
    const at = typeof m.at === "number" ? new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "short", hour: "numeric", minute: "2-digit" }).format(new Date(m.at)) : "?";
    for (const line of texTextLines(env, name, phone, [m.text])) log(m.dir === "in" ? line.replace("tex 1:", `${at} tex:`) : `${name}: ${at} person: ${m.text}`);
  }
}

/** What a case reaches the preview through; the tests hand in their own. */
const LIVE = { chatFor: (env, { origin, preview }, phone) => simulatorChat(env, origin, phone, previewChatTarget(env, preview, phone)), admit: admitOnPreview, signUp: setUpByText, wait: pause, settle: settled, say };

export async function runCase(env, name, { log = console.log, now = Date.now, live = LIVE } = {}) {
  const target = targetFor(env);
  const { preview } = target;
  if (preview === null) throw new StepError(`${name}: runs on a preview only.`);
  const plan = CASES[name];
  const zone = plan.zone ?? HOME_ZONE;
  const phone = phoneFor(preview, env.ROUND, name);
  const chat = live.chatFor(env, target, phone);
  let link = linkFor(chat.table("phoneLinks"), phone);
  let messages;
  let problems;
  if (env.MODE === "day1") {
    if (link !== null) throw new StepError(`${name}: this round's number is already signed up; name another round.`);
    if (!inDaytime(localTime(now(), zone).hour)) throw new StepError(`${name}: it is not daytime in ${zone}, so "tomorrow" could be the wrong day.`);
    live.admit(env, preview, phone);
    link = await live.signUp(chat, persona(), (line) => log(`${name}: ${line}`));
    // Their notes are made about a minute after sign-up, and Tex may text again then.
    await live.wait(90_000);
    messages = await live.settle(chat, name);
    for (const words of plan.story) messages = await live.say(chat, name, words);
    if (plan.answer !== null && offersIn(messages).length > 0) messages = await live.say(chat, name, plan.answer);
    if (plan.after) messages = await live.say(chat, name, plan.after);
    problems = dayOneProblems(plan, { messages, reminders: remindersFor(chat.table("routines"), link.userId), now: now() });
  } else {
    if (link === null) throw new StepError(`${name}: this round's number never signed up; run day1 first.`);
    const wrongTime = dayTwoTiming(link.linkedAt, now(), zone);
    if (wrongTime !== null) throw new StepError(`${name}: ${wrongTime}.`);
    ({ messages } = await readThread(chat, name));
    problems = dayTwoProblems(plan, { messages, reminders: remindersFor(chat.table("routines"), link.userId), now: now() });
  }
  printThread(env, name, phone, messages, zone, log);
  for (const row of remindersFor(chat.table("routines"), link.userId)) {
    const when = (at) => (typeof at === "number" ? new Date(at).toISOString() : "never");
    log(`${name}: reminder next ${when(row.nextRunAt)}, last ran ${when(row.lastRunAt)}, outcome ${row.lastOutcome ?? "none"}`);
  }
  for (const problem of problems) log(`${name}: FAIL ${problem}`);
  if (problems.length > 0) throw new StepError(`${name}: failed.`);
  log(`PASS  ${name}: ${env.MODE} counts are right; the words still need reading`);
}

const SELF = fileURLToPath(import.meta.url);

/** One case in a process of its own, its lines passed on: `convex` blocks its process, which would skew another's waits. */
const inItsOwnProcess = (env, name) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, [SELF], { env: { ...env, CASES: name, ONE_CASE: "1" }, stdio: "inherit" });
    child.on("error", () => resolve(false));
    child.on("exit", (code) => resolve(code === 0));
  });

export async function run(env = process.env, { log = console.log } = {}, one = inItsOwnProcess) {
  if (env.MODE !== "day1" && env.MODE !== "day2") throw new StepError("mode: day1 or day2.");
  const names = casesFor(env.CASES);
  if (env.ONE_CASE === "1") return runCase(env, names[0], { log });
  const passed = await Promise.all(names.map((name) => one(env, name)));
  const failed = names.filter((_, i) => !passed[i]);
  if (failed.length > 0) throw new StepError(`${env.MODE}: ${failed.length} of ${names.length} failed (${failed.join(", ")}).`);
  log(`PASS  ${env.MODE}: all ${names.length}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  run().catch((error) => {
    console.error(error instanceof StepError ? error.message : "failed: an unexpected error (details withheld).");
    process.exit(1);
  });
}
