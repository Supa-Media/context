/**
 * WHICH ENGINE ANSWERS, AND WHERE IT RUNS (SUPA-367, `docs/decisions/app-and-console/one-kind-of-bot.md`): the card
 * lines a person writes, and the choice both repositories read out of them.
 *
 * The lines are the same on a bot's card (`bots/<owner>/<bot>/about.md`) and in a person's Tex about note:
 *
 *   system: runner | tex             which system runs this bot; absent, or anything else, is runner (today's)
 *   harness: claude-code | codex | antigravity | pi      pi is our own models, in Tex's Worker
 *   runs_on: cloudflare | computer | self-hosted
 *   computer: any | <computer id>    any: any computer the same person owns
 *   only_my_computers: on            no cloud box and none of our models as a backup
 *
 * Reading them changes nothing by itself. A choice is null when the lines name none or can't be read, and null means
 * today's path, never a guess. `onlyMine` is answered beside it even then, so whoever acts on a null choice still knows
 * the person asked for their own computers alone.
 *
 * Pure, with no imports. It holds no wording: `problems` names lines, and the screen or Tex says it.
 */
"use strict";

const SYSTEMS = Object.freeze(["runner", "tex"]);
const ENGINES = Object.freeze(["pi", "claude-code", "codex", "antigravity"]);
const PLACES = Object.freeze(["worker", "box", "computer"]);
const CHOICE_SOURCES = Object.freeze(["default", "person", "bot"]);
/** `computer:` with no machine named. */
const ANY_COMPUTER = "any";
/** A machine's id, as the workspace object keeps it (`apps/mcp/src/workspaceStore/machines.js`). */
const COMPUTER_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Today's front door: our own models in the Worker. */
const DEFAULT_ENGINE_CHOICE = Object.freeze({ engine: "pi", place: "worker", computer: null, onlyMine: false, source: "default" });

/** A line nobody wrote: no such key, or a key with nothing after it (front matter reads that as an empty list). */
const absent = (value) => value === undefined || value === null || (typeof value === "string" && value.trim() === "") || (Array.isArray(value) && value.length === 0);
/** A line's one lower-case word; "" for an absent line, null for a value that is no word. */
const word = (value) => (absent(value) ? "" : typeof value === "string" ? value.trim().toLowerCase() : null);

/**
 * A `computer:` line: `any` when there is none, a machine's id, or null for words that are no id. Null is no computer
 * at all, never "any": a typo must not send work to a machine its person did not name.
 */
function computerOf(value) {
  if (absent(value)) return ANY_COMPUTER;
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (raw.toLowerCase() === ANY_COMPUTER) return ANY_COMPUTER;
  return COMPUTER_ID.test(raw) ? raw : null;
}

/** Which system runs a bot. Only the exact word moves it. */
function systemOf(value) {
  return word(value) === "tex" ? "tex" : "runner";
}

/** `only_my_computers:`: true, false, or null for a value that is neither. */
function onlyMineOf(value) {
  if (value === true) return true;
  if (value === false) return false;
  const said = word(value);
  if (["on", "true", "yes"].includes(said)) return true;
  if (["", "off", "false", "no"].includes(said)) return false;
  return null;
}

/** Whether `value` is an engine choice both sides may act on: known words, in a combination that can run. */
function isEngineChoice(value) {
  if (value === null || typeof value !== "object") return false;
  if (!ENGINES.includes(value.engine) || !PLACES.includes(value.place) || !CHOICE_SOURCES.includes(value.source)) return false;
  if (typeof value.onlyMine !== "boolean") return false;
  // Our own models run in the Worker and nowhere else: their key goes to no box and no computer.
  if ((value.engine === "pi") !== (value.place === "worker")) return false;
  if (value.place !== "computer") return value.computer === null && value.onlyMine === false;
  return typeof value.computer === "string" && COMPUTER_ID.test(value.computer);
}

/**
 * The lines, read. `props` is the note's front matter; `source` is whose note it is, `person` or `bot`.
 *
 * `{ system, onlyMine, choice, problems, helperComputer }`: `choice` is an engine choice or null, and `problems` the keys
 * that could not be read or don't go together. An unreadable `only_my_computers` counts as on: somebody asked to be held
 * to something. `helperComputer` is where a bot on our own models may start its helpers: `any`, one computer's id, or
 * null. Only a `computer:` line written on its card gives one, so no bot gets a computer nobody chose.
 */
function engineLinesOf(props, source) {
  const p = props && typeof props === "object" ? props : {};
  const problems = [];
  const mine = onlyMineOf(p.only_my_computers);
  if (mine === null) problems.push("only_my_computers");
  const onlyMine = mine !== false;
  const engine = word(p.harness);
  const runsOn = word(p.runs_on);
  if (engine !== "" && !ENGINES.includes(engine)) problems.push("harness");
  if (!["", "cloudflare", "computer", "self-hosted"].includes(runsOn)) problems.push("runs_on");
  const computer = computerOf(p.computer);
  if (runsOn === "computer" && computer === null) problems.push("computer");
  if (runsOn === "computer" && engine === "pi") problems.push("runs_on");
  // Held to the person's own computers, with none of them chosen.
  if (mine === true && runsOn !== "computer") problems.push("only_my_computers");

  const place = engine === "pi" ? "worker" : { cloudflare: "box", computer: "computer" }[runsOn];
  const choice = { engine, place, computer: place === "computer" ? computer : null, onlyMine, source };
  // `self-hosted` runs itself somewhere else, so it chooses no engine here.
  const chosen = problems.length === 0 && runsOn !== "self-hosted" && isEngineChoice(choice);
  const helperComputer = chosen && source === "bot" && place === "worker" && !absent(p.computer) ? computer : null;
  return { system: systemOf(p.system), onlyMine, choice: chosen ? choice : null, problems, helperComputer };
}

module.exports = {
  SYSTEMS,
  ENGINES,
  PLACES,
  CHOICE_SOURCES,
  ANY_COMPUTER,
  DEFAULT_ENGINE_CHOICE,
  computerOf,
  systemOf,
  onlyMineOf,
  isEngineChoice,
  engineLinesOf,
};
