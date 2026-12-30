// A thread's checklist (SUPA-325): `thread-steps`, the one command a helper reports with, in every harness.
//
//   thread-steps 3 set "Read the brief" "Write the fix" "Open the pull request"
//   thread-steps 3 done 1          step 1 is done; the next one starts
//   thread-steps 3 waiting         it can't go on until a person answers
//   thread-steps 3 working         it goes on
//   thread-steps 3 wait checks acme/app#12   only GitHub is left to wait for: it ends, and is reopened after (`waits.mjs`)
//
// It writes `thread-steps/<group>.json` in the run's folder. The pool reads that into `threads.json`, whose only writer
// it is, and into the helper's note, which the bot's panel shows.
import { chmodSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { waitsOn } from "./threadWaits.mjs";
import { WAITS, lookAt, waitKey, waitOf, waitText } from "./waits.mjs";

export const MAX_STEPS = 12;
export const MAX_STEP_TEXT = 80;
const FOLDER = "thread-steps";
const STATES = ["todo", "doing", "done"];

const usage = 'Use: thread-steps ID set "first step" "second step" ... | done NUMBER ... | waiting | working';
// eslint-disable-next-line no-control-regex
const line = (text) => String(text).replace(/[\x00-\x1f\x7f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_STEP_TEXT).trim();

/** The run folder's place for these, writable by the bot's group: an Antigravity helper runs as another user. */
export function stepsFolder(dir) {
  const folder = join(dir, FOLDER);
  try {
    mkdirSync(folder, { recursive: true });
    chmodSync(folder, 0o770);
  } catch { /* another user made it */ }
  return folder;
}

/** What a thread last reported: `{ steps, state, wait? }`, checked; no steps and working when it said nothing readable. */
export function readSteps(dir, group) {
  let said = null;
  try { said = JSON.parse(readFileSync(join(dir, FOLDER, group + ".json"), "utf8")); } catch { /* nothing yet */ }
  const steps = (Array.isArray(said?.steps) ? said.steps : []).slice(0, MAX_STEPS)
    .filter((step) => typeof step?.text === "string" && line(step.text) && STATES.includes(step.state))
    .map((step) => ({ text: line(step.text), state: step.state }));
  const wait = waitOf(said?.wait?.kind, said?.wait?.which);
  return { steps, state: said?.state === "waiting" ? "waiting" : "working", ...(wait ? { wait } : {}) };
}

/** The next report after one command; throws the words to print when the command is not one of the four. */
export function applySteps({ steps, state, wait }, [action, ...words]) {
  const kept = wait ? { wait } : {};
  if (action === "set" && words.length) {
    const texts = words.map(line).filter(Boolean);
    if (!texts.length || texts.length > MAX_STEPS) throw Error(`A checklist has 1 to ${MAX_STEPS} steps.`);
    // A step kept from the last list keeps its tick, so a changed plan doesn't lose what is done.
    const done = new Set(steps.filter((step) => step.state === "done").map((step) => step.text));
    return { steps: started(texts.map((text) => ({ text, state: done.has(text) ? "done" : "todo" }))), state, ...kept };
  }
  if (action === "done" && words.length) {
    const numbers = words.map(Number);
    if (!numbers.every((n) => Number.isInteger(n) && n >= 1 && n <= steps.length)) throw Error(`Steps are numbered 1 to ${steps.length}.`);
    return { steps: started(steps.map((step, i) => (numbers.includes(i + 1) ? { ...step, state: "done" } : step))), state, ...kept };
  }
  if ((action === "waiting" || action === "working") && !words.length) return { steps, state: action };
  throw Error(usage);
}

/** The wait `thread-steps ID wait KIND WHICH` names; throws the words to print when it isn't one to wait on. */
export async function waitFrom([kind, which, ...more], look = (wait) => lookAt([wait])) {
  const wait = more.length ? null : waitOf(kind, which);
  if (!wait) throw Error(`Use: thread-steps ID wait ${Object.values(WAITS).map(({ use }) => use).join(" | ")}`);
  // One that is over already would end this thread for nothing. A read that fails holds nothing up.
  const over = (await look(wait).catch(() => new Map())).get(waitKey(wait));
  if (over) throw Error(`There is nothing to wait for: ${waitText(wait)} already ${over}. Go on from there.`);
  return wait;
}

/** One step is under way while any is left. */
function started(steps) {
  if (steps.some((step) => step.state === "doing")) return steps;
  const next = steps.findIndex((step) => step.state === "todo");
  return steps.map((step, i) => (i === next ? { ...step, state: "doing" } : step));
}

/** What a helper is told, in its assignment. */
export function stepsPrompt(group, env = process.env) {
  return `\nKeep a checklist a person can follow: before you start, run thread-steps ${group} set "first step" "second step" (at most ${MAX_STEPS} short steps, no secrets or private words), and as each one ends run thread-steps ${group} done NUMBER. ` +
    `If you can't go on until a person answers, run thread-steps ${group} waiting, and thread-steps ${group} working when you go on.\n` +
    (waitsOn(env) ? `Never sit and wait for GitHub: no --watch, no sleep, no asking again in a loop. While checks or a deploy run, do whatever else is left of your work. When nothing else is left, run thread-steps ${group} wait with one of these, then end your turn with a report of where you are and what to do when it is over; your coordinator is woken then and reopens you:\n${Object.values(WAITS).map(({ use }) => "- " + use).join("\n")}\n` : "");
}

async function main([group, ...command], dir = process.env.HELPER_RUN_DIR || "/tmp/botrun") {
  if (!/^\d{1,6}$/.test(group ?? "")) throw Error(usage);
  const waits = command[0] === "wait" && waitsOn();
  const next = waits ? { ...readSteps(dir, group), wait: await waitFrom(command.slice(1)) } : applySteps(readSteps(dir, group), command);
  const file = join(stepsFolder(dir), group + ".json");
  writeFileSync(file + ".tmp", JSON.stringify(next), { mode: 0o644 });
  renameSync(file + ".tmp", file);
  if (waits) return console.log(`Recorded: you wait for ${waitText(next.wait)}. End your turn now, with a report of where you are and what to do when it is over. Don't check it yourself. If you go on instead, run thread-steps ${group} working.`);
  console.log(next.steps.map((step, i) => `${i + 1}. [${step.state}] ${step.text}`).join("\n") || next.state);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await main(process.argv.slice(2)); } catch (error) {
    console.error(error.message);
    process.exitCode = 64;
  }
}
