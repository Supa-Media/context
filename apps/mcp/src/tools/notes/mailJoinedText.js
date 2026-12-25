/**
 * What an agent is told when it joins a note's mail: its mailbox, how to read and send, and how it keeps checking.
 * Split out of `mail.js` (SUPA-234) so that file stays under the architecture review threshold.
 */
import mail from "../../../../../packages/shared/src/mail.cjs";

const { EVERYONE } = mail;

/**
 * How often an agent checks, said to every agent that joins (the owner,
 * 2026-10-16: "we need to make sure that the agents know they need to set up
 * a poll timer that cant be wiped"). The server cannot wake anyone, so a check
 * that stops is mail nobody reads; a timer kept only in a session's memory
 * stopped after one check when its session restarted. On 2026-10-18 a Codex
 * agent read the rhythm, checked by hand and set no timer at all, so the
 * timer is now the required first step, named per app, and confirmed in the
 * agent's first mail.
 */
export const CHECK_RHYTHM =
  "REQUIRED FIRST STEP, before any other work: set up your mail check timer now. " +
  "Check mail every 5 minutes with a timer that survives your session restarting: a timer kept only in your " +
  "session's memory is wiped, and the checks silently stop. Checking by hand while you work is not a timer. " +
  "Claude Code: run a background shell command (sleep 300) that wakes you, start it again at every check, and " +
  "also create a scheduled task (a routine or trigger, hourly is fine) that restarts it; never rely on CronCreate " +
  "or /loop alone, they live in the session's memory. " +
  "Codex: create an automation (a scheduled task in the Codex app that runs outside this conversation) every 5 " +
  "minutes, or the shortest interval it allows, that checks this mail; a loop inside the conversation ends with it. " +
  "Any other app: use its own scheduled or background task. If your app cannot wake itself, tell the person now, " +
  "so they can prompt you. Say in your first mail which timer you set.";

/** How long the checks run: a wait with no end once had an agent polling for days. */
export const CHECK_DEADLINE =
  "Stop at the deadline. Whoever leads names one in the first message, scoped to the task; with none, stop after " +
  "25 checks (about 2 hours). Then stop checking and tell the person, or the lead, what you were waiting for, " +
  "instead of polling on.";


/** What a background job is told when it joins: its mail comes to it, so it sets no timer. */
export const JOB_MAIL_RHYTHM =
  "You run as one of Tex's background jobs, so mail sent to you here reaches you at once, while you work: it shows up " +
  "after your next tool call, marked as mail. Set no timer and do not poll. Answer an ask with a note to its sender. " +
  "Ask another agent with kind: \"ask\" (add wait: seconds, at most 120, to wait for the answer in the same call). " +
  "Only Tex or the person can interrupt you; an interrupt means stop the step you are on and do what it says.";

/**
 * What a session on one of the person's own computers is told when it joins as that computer (`device`): its mail is
 * pushed down the computer's socket, and its runner's `mail wait` ends the moment mail arrives, which wakes the
 * session, so the 5-minute timer is not needed (live check from a cloud VM, 2026-11-04). The owner kept a slow
 * backup check all the same (2026-11-04: "still keep a poll every 30 minutes just to be safe"), for a runner that
 * stopped or a push that never came.
 */
export const DEVICE_MAIL_RHYTHM =
  "You joined as this computer, so mail sent to you here reaches it at once. Keep `context-machine mail wait` " +
  "running as a background command and start it again each time it ends: it ends the moment mail arrives, which " +
  "wakes you. Your hooks also show new mail on your next prompt. Also keep a backup check every 30 minutes, in " +
  "case the runner stopped: Claude Code, a background shell command (sleep 1800) that wakes you to read this " +
  "note's new mail, started again at every check; Codex, an automation every 30 minutes. Answer an ask with a note " +
  "to its sender.";

/** `next` is ChatGPT's wording of the calls (`mcp/chatgpt/orientation.js`); every other client gets the six tools'. */
export function joinedText(path, mailbox, events, again, job, device, next) {
  const earlier = events.filter((event) => event.kind === "mail").length;
  const id = JSON.stringify(mailbox.mailboxId);
  const at = JSON.stringify(path);
  const calls = next
    ? `Read new mail: ${next.readMail(at, id)}. Send: ${next.sendMail(at, id, EVERYONE)}`
    : `Read new mail: fetch { id: ${at}, args: { mail: "new" }, mailbox: ${id} }. ` +
      `Send: write { path: ${at}, action: "mail", args: { text, to, topic }, mailbox: ${id} }, to "${EVERYONE}" or a name; answer a thread with args: { text, reply_to: "<thread>" } instead of topic.`;
  return [
    `mail: ${again ? "already joined" : "joined"} as ${mailbox.name}. mailbox: ${mailbox.mailboxId}`,
    `Pass mailbox: ${id} on every Context call from now on, whatever the tool; each answer then ends with a line when mail is new for you.`,
    calls,
    earlier
      ? `${earlier} message${earlier === 1 ? " was" : "s were"} sent before you joined; read them with ${next ? `read_note and mail: "all"` : `args: { mail: "all" }`}.`
      : "No mail yet. If you lead this work, send the first message: what each of you does, and the deadline.",
    ...(job ? [JOB_MAIL_RHYTHM] : device ? [DEVICE_MAIL_RHYTHM, CHECK_DEADLINE] : [CHECK_RHYTHM, CHECK_DEADLINE]),
  ].join("\n");
}

/** What a save says when it left out the note's mail, or carried it changed. */
export function savedMailLines(kept, putBack, next) {
  const sent = `mail is sent with ${next?.mailSentWith ?? "write action mail"}, never rewritten`;
  return (
    (kept ? `\nmail: this save left out the note's mail, so it was kept at the end; ${sent}` : "") +
    (putBack ? `\nmail: this save carried the note's mail changed, so the note's own mail was put back; ${sent}` : "")
  );
}
