// Messages between the threads of one bot (SUPA-325): `thread-message`, a command a helper runs when its work depends
// on another thread's.
//
//   thread-message 3                 the bot's other threads: id, state, name
//   thread-message 3 t-5 "text"      a message to thread 5, from thread 3
//
// A running Claude Code thread is handed it at its next tool call (`helperMessages.mjs`). Every message is also kept in
// `thread-messages/`, and the coordinator's next wake shows it. One that no thread can read (its thread ended, or its
// harness has no such hook) wakes the coordinator instead, as a question from the sender, so none is ever dropped.
//
// A sender's messages are the files `<sender>-1.json` to `<sender>-5.json`, each made once, so two sent at the same
// moment never pass the limit. Nothing here leaves the box.
import { existsSync, linkSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** How many messages one thread may send in a run, so two threads can't spend a bot's day talking to each other. */
export const MAX_MESSAGES = 5;
export const MAX_MESSAGE_TEXT = 500;
const FOLDER = "thread-messages";
const usage = 'Use: thread-message YOUR_ID | thread-message YOUR_ID t-NUMBER "text"';

/** Threads message each other only where a coordinator reads the copies; the runner Worker's THREAD_MESSAGES at "0" stops it. */
export const threadMessagesOn = (env = process.env) => env.COORDINATOR === "1" && env.THREAD_MESSAGES !== "0";

const readJson = (file) => { try { return JSON.parse(readFileSync(file, "utf8")); } catch { return null; } };
function publish(file, value) {
  writeFileSync(file + ".tmp", JSON.stringify(value), { mode: 0o600 });
  renameSync(file + ".tmp", file);
}

/** The run's threads as the pool lists them (`threads.mjs`). */
const threadsOf = (dir) => readJson(join(dir, "threads.json"))?.threads ?? [];
const ended = (dir, thread) => thread.endedAt !== null || existsSync(join(dir, `helper-${thread.id.slice(2)}.json`));

/** The bot's other threads, one line each. */
export function otherThreads(dir, from) {
  return threadsOf(dir).filter((thread) => thread.id !== from).map((thread) => `${thread.id} (${ended(dir, thread) ? "ended" : thread.state}): ${thread.name}`).join("\n") || "There are no other threads.";
}

/** Sends one message; answers what became of it, or throws the words to print. A refused one doesn't count. */
export function sendMessage(dir, from, to, words, now = Date.now()) {
  const text = String(words ?? "").trim();
  if (!text) throw Error(usage);
  if (text.length > MAX_MESSAGE_TEXT) throw Error(`Not sent: a message has at most ${MAX_MESSAGE_TEXT} characters, and this one has ${text.length}. Shorten it, or say where to read the rest.`);
  const thread = to === from ? undefined : threadsOf(dir).find((each) => each.id === to);
  if (!thread) throw Error(`Not sent: ${to === from ? "that is you" : "there is no such thread"}. The others:\n${otherThreads(dir, from)}`);

  const folder = join(dir, FOLDER);
  mkdirSync(folder, { recursive: true });
  const at = new Date(now).toISOString();
  const name = threadsOf(dir).find((each) => each.id === from)?.name;
  const live = existsSync(join(dir, "helper-settings.json")); // made for a harness with the message hook (`messageEnv`)
  const draft = join(folder, `${from}.${process.pid}.tmp`);
  let number = 1;
  try {
    for (; ; number += 1) {
      if (number > MAX_MESSAGES) throw Error(`Not sent: you have sent all ${MAX_MESSAGES} of your messages. Carry on with your own work, and put what is left in your report.`);
      const nudge = live ? join("thread-nudges", to.slice(2), `${now}-${from}-${number}.json`) : null;
      writeFileSync(draft, JSON.stringify({ at, from, to, text, nudge }), { mode: 0o600 });
      try {
        linkSync(draft, join(folder, `${from}-${number}.json`));
      } catch (error) {
        if (error?.code === "EEXIST") continue;
        throw error;
      }
      if (nudge) {
        mkdirSync(join(dir, "thread-nudges", to.slice(2)), { recursive: true });
        publish(join(dir, nudge), { at, from, name, text });
      }
      break;
    }
  } finally {
    rmSync(draft, { force: true });
  }
  const left = `You have ${MAX_MESSAGES - number} left.`;
  // Looked at after the message is in place: a thread that ends from here on wakes the coordinator by itself.
  if (live && !ended(dir, thread)) return `Sent. ${to} reads it at its next step. ${left}`;
  mkdirSync(join(dir, "signals"), { recursive: true });
  publish(join(dir, "signals", `${now}-${from}-${number}.json`), { type: "signal", signal: "question", thread: from, at, unified: "1" });
  return `${to} can't read it${live ? ", because it has ended" : ""}. Your coordinator has it instead. ${left}`;
}

/**
 * Every message of this run, oldest first, for the coordinator's snapshot: `unread` says its thread never read it and
 * can't any more. `id` changes when that happens, so a message already shown is shown once more as unread.
 */
export function messagesOf(dir) {
  let names;
  try { names = readdirSync(join(dir, FOLDER)).filter((name) => name.endsWith(".json")); } catch { return []; }
  const threads = new Map(threadsOf(dir).map((thread) => [thread.id, thread]));
  return names.map((name) => {
    const { at, from, to, text, nudge } = readJson(join(dir, FOLDER, name)) ?? {};
    const thread = threads.get(to);
    const unread = !nudge || (existsSync(join(dir, nudge)) && (!thread || ended(dir, thread)));
    return { id: name.slice(0, -".json".length) + (unread ? "-unread" : ""), at, from, to, text, ...(unread ? { unread } : {}) };
  }).filter((message) => typeof message.text === "string").sort((a, b) => a.at.localeCompare(b.at));
}

/** What a helper is told, in its assignment; nothing where threads can't message each other. */
export function messagesPrompt(group, env = process.env) {
  if (!threadMessagesOn(env)) return "";
  return `\nOther threads of your bot may be working beside you. Only when your work depends on one of theirs, or theirs on yours (the same files, a result you need, a change that breaks theirs), message it: thread-message ${group} lists them, and thread-message ${group} t-NUMBER "text" sends (at most ${MAX_MESSAGES} messages in all, ${MAX_MESSAGE_TEXT} characters each, no secrets). ` +
    ((env.HELPER_HARNESS || "claude-code") === "claude-code" ? "It reads the message at its next step, and an answer reaches you the same way, so carry on meanwhile."
      : "Your coordinator gets the message, not the thread itself, and no answer reaches you while you work, so say what should happen and carry on.") + " Don't send thanks, progress or anything your report will say.\n";
}

function main([group, to, ...words], env = process.env) {
  if (!/^\d{1,6}$/.test(group ?? "") || words.length > 1) throw Error(usage);
  if (!threadMessagesOn(env)) throw Error("This bot's threads don't message each other. Put it in your report.");
  if (env.HELPER_GROUP && env.HELPER_GROUP !== group) throw Error(`Not sent: you are thread ${env.HELPER_GROUP}. ${usage}`);
  const dir = env.HELPER_RUN_DIR || "/tmp/botrun";
  console.log(to === undefined ? otherThreads(dir, "t-" + group) : sendMessage(dir, "t-" + group, to, words[0]));
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (error) {
    console.error(error.message);
    process.exitCode = 64;
  }
}
