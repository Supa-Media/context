// A thread's checklist (SUPA-325): `thread-steps`, the one command a helper reports with, in every harness.
//
//   thread-steps 3 set "Read the brief" "Write the fix" "Open the pull request"
//   thread-steps 3 done 1          step 1 is done; the next one starts
//   thread-steps 3 waiting         it can't go on until a person answers
//   thread-steps 3 working         it goes on
//
// It writes `thread-steps/<group>.json` in the run's folder. The pool reads that into `threads.json`, whose only writer
// it is, and into the helper's note, which the bot's panel shows.
import { chmodSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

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

/** What a thread last reported: `{ steps, state }`, checked; no steps and working when it said nothing readable. */
export function readSteps(dir, group) {
  let said = null;
  try { said = JSON.parse(readFileSync(join(dir, FOLDER, group + ".json"), "utf8")); } catch { /* nothing yet */ }
  const steps = (Array.isArray(said?.steps) ? said.steps : []).slice(0, MAX_STEPS)
    .filter((step) => typeof step?.text === "string" && line(step.text) && STATES.includes(step.state))
    .map((step) => ({ text: line(step.text), state: step.state }));
  return { steps, state: said?.state === "waiting" ? "waiting" : "working" };
}

/** The next report after one command; throws the words to print when the command is not one of the four. */
export function applySteps({ steps, state }, [action, ...words]) {
  if (action === "set" && words.length) {
    const texts = words.map(line).filter(Boolean);
    if (!texts.length || texts.length > MAX_STEPS) throw Error(`A checklist has 1 to ${MAX_STEPS} steps.`);
    // A step kept from the last list keeps its tick, so a changed plan doesn't lose what is done.
    const done = new Set(steps.filter((step) => step.state === "done").map((step) => step.text));
    return { steps: started(texts.map((text) => ({ text, state: done.has(text) ? "done" : "todo" }))), state };
  }
  if (action === "done" && words.length) {
    const numbers = words.map(Number);
    if (!numbers.every((n) => Number.isInteger(n) && n >= 1 && n <= steps.length)) throw Error(`Steps are numbered 1 to ${steps.length}.`);
    return { steps: started(steps.map((step, i) => (numbers.includes(i + 1) ? { ...step, state: "done" } : step))), state };
  }
  if ((action === "waiting" || action === "working") && !words.length) return { steps, state: action };
  throw Error(usage);
}

/** One step is under way while any is left. */
function started(steps) {
  if (steps.some((step) => step.state === "doing")) return steps;
  const next = steps.findIndex((step) => step.state === "todo");
  return steps.map((step, i) => (i === next ? { ...step, state: "doing" } : step));
}

/** What a helper is told, in its assignment. */
export function stepsPrompt(group) {
  return `\nKeep a checklist a person can follow: before you start, run thread-steps ${group} set "first step" "second step" (at most ${MAX_STEPS} short steps, no secrets or private words), and as each one ends run thread-steps ${group} done NUMBER. ` +
    `If you can't go on until a person answers, run thread-steps ${group} waiting, and thread-steps ${group} working when you go on.\n`;
}

function main([group, ...command], dir = process.env.HELPER_RUN_DIR || "/tmp/botrun") {
  if (!/^\d{1,6}$/.test(group ?? "")) throw Error(usage);
  const next = applySteps(readSteps(dir, group), command);
  const file = join(stepsFolder(dir), group + ".json");
  writeFileSync(file + ".tmp", JSON.stringify(next), { mode: 0o644 });
  renameSync(file + ".tmp", file);
  console.log(next.steps.map((step, i) => `${i + 1}. [${step.state}] ${step.text}`).join("\n") || next.state);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (error) {
    console.error(error.message);
    process.exitCode = 64;
  }
}
