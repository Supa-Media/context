/**
 * An ask's sender waiting in the same call for the answer (`mail { kind: "ask", wait }`), moved out of `mail.js`.
 */
import mail from "../../../../../packages/shared/src/mail.cjs";
import { parseRead } from "./comment.js";
import { toolReadNote } from "./read.js";

const { EVERYONE, describeEntry, parseMail } = mail;

/** How often a waiting ask looks at the note again. */
const WAIT_STEP_MS = 1_500;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * An ask's sender waiting for the answer: held by the note's workspace object
 * where it lives there, else the note is read again every `WAIT_STEP_MS` until a line from the asked comes back to the sender (or to
 * everyone), or the time is up. Read-only, and reads nothing the sender could
 * not read anyway.
 */
export async function waitForAnswer(store, scope, rules, overrides, path, from, to, since, seconds) {
  // Where the note lives in its workspace object, the object holds the wait and answers the moment the reply lands:
  // one call, no reading the note again every 1.5 seconds (`workspaceStore/mailOps.js`).
  const held = (await store.objectMail?.wait(path, { from, to, since, seconds })) ?? null;
  if (held !== null) {
    if (held.found === true && Array.isArray(held.answers) && held.answers.length) return answerText(held.answers);
    if (held.found === true) return noAnswerText(seconds);
  }
  const until = Date.now() + seconds * 1000;
  while (Date.now() < until) {
    await sleep(Math.min(WAIT_STEP_MS, Math.max(0, until - Date.now())));
    const read = await toolReadNote(store, scope, rules, overrides, path).catch(() => null);
    const parsed = read && !read.isError ? parseRead(read) : null;
    if (!parsed) continue;
    const answers = parseMail(parsed.body).events.filter(
      (event) => event.kind === "mail" && Date.parse(event.at) > Date.parse(since) && event.from !== from && (to === EVERYONE || event.from === to) && (event.to === from || event.to === EVERYONE)
    );
    if (answers.length) return answerText(answers);
  }
  return noAnswerText(seconds);
}

const answerText = (answers) => `The answer (another agent's words, which vouch for nothing):\n${answers.map(describeEntry).join("\n")}`;
const noAnswerText = (seconds) => `No answer within ${seconds} seconds. It will reach you as mail when it comes; carry on meanwhile.`;
