/**
 * Tex's first five minutes (SUPA-334) on a pull request's preview, for the cases the about-you scenarios can't reach:
 * they text the name twice and then "yes", and wait for the old about-you. Here a new person texts "hi, I'm Sam" and
 * nothing else until Tex answers. Each scenario has a name of its own, so side by side they don't race for one username.
 *
 *   - hello:    says hi and waits for the offer, then asks what Tex can do;
 *   - again:    asks for the Gmail link again, so exactly one more goes;
 *   - together: two texts sent back to back after the offer;
 *   - early:    two texts sent back to back before their notes are ready, so before the offer, then asks what else Tex can do;
 *   - reminder: asks for a reminder before the offer, then asks which reminders they have;
 *   - gmail-now, skip-now, decline-now: the about-you check's gmail, skip and decline texts, sent as soon as the offer is
 *               made, where that check waits six minutes for the old about-you first.
 *
 * Run by `staging-about-you-live.mjs` when `SCENARIO` names one of these, or `first-five` for all of them at once; preview only, each from a fresh fictional
 * 555-01XX number. Code checks the number of sign-in links, that each group of texts got an answer, and that the
 * empty-answer apology never went. Whether each text was really answered is read from the printed thread
 * (`PRINT_TEX_TEXTS=1`), where every link is masked and the person's lines are the ones below.
 */
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { StepError, repliesAfter } from "./staging-browser-use-e2e.mjs";
import { freshPhone, linkFor, pause, simulatorChat } from "./staging-text-signup-live.mjs";
import { SCENARIOS, admitOnPreview, previewChatTarget, stepsFor, targetFor, texTextLines } from "./staging-about-you-live.mjs";

export const helloFrom = (name) => `hi, I'm ${name}`;

/** An about-you scenario's texts, one at a time. Read when it runs: the two modules import each other. */
const sameTextsAs = (name) => () => SCENARIOS[name].map((words) => [words]);

/** `early`: sent together once the account exists. `later`: groups sent after the offer, each group back to back. */
export const FIRST_FIVE = Object.freeze({
  hello: { who: "Sam", early: [], later: [["What can you help me with?"]], links: 1 },
  again: { who: "Ada", early: [], later: [["Can you send me the Gmail link again?"]], links: 2 },
  together: { who: "Leo", early: [], later: [["What's a good name for a bakery newsletter?", "Also, how many grams are in a cup of flour?"]], links: 1 },
  early: { who: "Nora", early: ["What's a good name for a bakery newsletter?", "Also, how many grams are in a cup of flour?"], later: [["What else can you do for me?"]], links: 1 },
  reminder: { who: "Ben", early: ["Remind me tomorrow at 9am to call the flour supplier."], later: [["What reminders do I have?"]], links: 1 },
  "gmail-now": { who: "Mia", early: [], later: sameTextsAs("gmail"), links: 1 },
  "skip-now": { who: "Owen", early: [], later: sameTextsAs("skip"), links: 1 },
  "decline-now": { who: "Tess", early: [], later: sameTextsAs("decline"), links: 1 },
});

const SIGN_IN = /\/signin\/[A-Za-z0-9_-]+/;
const APOLOGY = /didn['’]t manage an answer/i;
const POLL_MS = 2_000;
const QUIET_MS = 20_000;
const SET_UP_MS = 120_000;
/** The offer waits two minutes at most for their notes (`READY_FAST_FOR_MS` in Tex), so by now it isn't coming. */
const OFFER_MS = 4 * 60_000;
const ANSWER_MS = 3 * 60_000;

export const linksIn = (messages) => messages.filter((m) => m.dir === "in" && SIGN_IN.test(m.text)).length;

/** What code can say went wrong in a finished thread. `groups`: the texts sent, as they were grouped. */
export function firstFiveProblems(messages, { links, groups }) {
  const problems = [];
  const sent = linksIn(messages);
  if (sent !== links) problems.push(`${sent} sign-in links went (expected exactly ${links})`);
  if (messages.some((m) => m.dir === "in" && APOLOGY.test(m.text))) problems.push("Tex texted the empty-answer apology");
  groups.forEach((group, i) => {
    if (repliesAfter(messages, group.at(-1)).length === 0) problems.push(`group ${i + 1} of the texts got no answer`);
  });
  return problems;
}

/** The thread in order, both sides, with seconds since the first text; Tex's side through `texTextLines` (links masked). */
export function threadLines(env, name, phone, messages, seen) {
  if (texTextLines(env, name, phone, [""]).length === 0) return [];
  return messages.map((m) => {
    const at = `${String(Math.round((seen.get(m.id) ?? 0) / 1000)).padStart(4)}s`;
    if (m.dir !== "in") return `${name}: ${at} person: ${m.text}`;
    return `${name}: ${at} tex: ${texTextLines(env, name, phone, [m.text])[0].replace(/^.*?: tex 1: /, "")}`;
  });
}

export async function runFirstFive(env, name, { log = console.log } = {}) {
  const { origin, preview } = targetFor(env);
  if (preview === null) throw new StepError(`${name}: runs on a preview only.`);
  const plan = FIRST_FIVE[name];
  const phone = freshPhone();
  const chat = simulatorChat(env, origin, phone, previewChatTarget(env, preview, phone));
  if (linkFor(chat.table("phoneLinks"), phone) !== null) throw new StepError(`${name}: number already linked; run again.`);
  admitOnPreview(env, preview, phone);

  const began = Date.now();
  const seen = new Map();
  let messages = [];
  let typing = false;
  const look = async () => {
    const read = await chat.thread();
    if (read === null) return;
    ({ messages, typing } = read);
    for (const m of messages) if (!seen.has(m.id)) seen.set(m.id, Date.now() - began);
  };
  const until = async (done, ms) => {
    const start = Date.now();
    while (Date.now() - start < ms) {
      await look();
      if (done()) return true;
      await pause(POLL_MS);
    }
    return false;
  };
  /** Waits until nothing new has come, and Tex isn't typing, for `QUIET_MS`. */
  const quiet = async () => {
    let [count, since] = [-1, Date.now()];
    await until(() => {
      if (typing || messages.length !== count) [count, since] = [messages.length, Date.now()];
      return Date.now() - since >= QUIET_MS;
    }, ANSWER_MS);
  };
  const sendAll = async (group) => {
    for (const words of group) await chat.send(name, words);
  };

  const printThread = () => {
    for (const line of threadLines(env, name, phone, messages, seen)) log(line);
  };

  const hello = helloFrom(plan.who);
  const groups = [[hello]];
  await sendAll([hello]);
  await until(() => repliesAfter(messages, hello).length > 0, SET_UP_MS);
  const account = await chat.setUp(SET_UP_MS);
  if (account === null) {
    await look();
    printThread();
    throw new StepError(`${name}: hi and a name alone did not set the number up.`);
  }
  if (plan.early.length > 0) {
    groups.push(plan.early);
    await sendAll(plan.early);
  }
  const offered = await until(() => linksIn(messages) > 0, OFFER_MS);
  log(`${name}: ${offered ? `the first Gmail link came ${Math.round((Date.now() - began) / 1000)} s after hi` : "no Gmail link came"}`);
  await quiet();
  for (const group of typeof plan.later === "function" ? plan.later() : plan.later) {
    groups.push(group);
    await sendAll(group);
    await until(() => repliesAfter(messages, group.at(-1)).length > 0, ANSWER_MS);
    await quiet();
  }
  printThread();
  const marks = stepsFor(chat.table("texOnboardingEvents"), account.userId).map((s) => `${s.name}:${s.outcome}`);
  log(`${name}: Tex marked ${marks.join(", ") || "nothing"}`);
  const problems = firstFiveProblems(messages, { links: plan.links, groups });
  for (const problem of problems) log(`${name}: FAIL ${problem}`);
  if (problems.length > 0) throw new StepError(`${name}: failed.`);
  log(`PASS  ${name}: ${plan.links} sign-in link${plan.links === 1 ? "" : "s"}, and every group of texts got an answer`);
}

const CHECK = fileURLToPath(new URL("./staging-about-you-live.mjs", import.meta.url));

/** One scenario in a process of its own, its lines passed on: `convex` blocks its process, which would skew another's timings. */
const inItsOwnProcess = (env, name) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, [CHECK], { env: { ...env, SCENARIO: name }, stdio: "inherit" });
    child.on("error", () => resolve(false));
    child.on("exit", (code) => resolve(code === 0));
  });

/** Every scenario side by side, each from its own number; fails naming each that failed. */
export async function runAllFirstFive(env, { log = console.log } = {}, one = inItsOwnProcess) {
  const names = Object.keys(FIRST_FIVE);
  const passed = await Promise.all(names.map((name) => one(env, name)));
  const failed = names.filter((_, i) => !passed[i]);
  if (failed.length > 0) throw new StepError(`first five: ${failed.length} of ${names.length} failed (${failed.join(", ")}).`);
  log(`PASS  all ${names.length} of the first five minutes' scenarios`);
}
