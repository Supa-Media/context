/**
 * Mail delivered at once to the background jobs that joined a note's mail
 * (owner, 2026-11-04: "agents Tex started message each other instantly";
 * `docs/decisions/note-mail.md`).
 *
 * The line is written into the note first, through the ordinary write path,
 * and stays there: the note is the record, and delivery is only a nudge. Then
 * the gateway asks the control plane which mailboxes on that note were
 * joined from a job's turn (`noteMailboxes.jobId`), and hands each recipient
 * job the line through the texting Worker's named entrypoint
 * (`TexRoutines.mailDeliver`, Tex's Worker, its job mail code), which steers it
 * into the part running now or keeps it for the next one.
 *
 * A mailbox joined from a session on one of the person's machines (a cloud
 * VM's Claude Code, `device` on join) gets the line through that machine's
 * workspace object instead: it goes down the runner's socket, and the runner
 * holds it until the session has been shown it (`ws.machine.mail`).
 *
 * A line to a person's own Tex (its mailbox joined from their texts, `texChat`) wakes their Tex in mail: the control
 * plane checks the sender and keeps the run (`askTexMail`), and the person's Tex store is woken at once, whose alarm
 * hands the run to the texting Worker (`TexRoutines.texMailDue`), which runs it through the gateway's `/tex/mail-run`
 * (`apps/mcp/src/http/mailRunDoor.js`, its run in Tex's Worker, Tex's note run worker). Tex's own lines never wake it.
 *
 * A line to a group chat's Tex (its mailbox on the note, `chat`: kept when the chat's Tex sent, `tex-group-chats`)
 * never reaches the chat itself. The control plane marks the chat and brings its check-in forward with the note named
 * (`askChat`); the check-in decides whether the chat hears (`apps/convex/functions/lib/textGroupLooks.ts`), so nothing is posted from here.
 *
 * Who receives is decided here, from the line: the name it is addressed to,
 * or everyone who joined but the sender. The sender never gets its own line.
 * Delivery never fails the send: a job that cannot be reached reads the line
 * in the note as any other agent would.
 */

import { deliveredKind } from "./kinds.js";
import { callTexStore, ownerName, texStoreStub, texTimers } from "../texStore/wire.js";
import { workspaceStub } from "../workspaceStore/api.js";

/**
 * The agents on every job note besides its jobs (`agent/jobNote.js`): a line addressed to one is handed to the job
 * that sent it, whose own object tells the chat (Tex) or asks the advisor (Tex's Worker, its job note code). Only a
 * sender's own job mailbox counts, so a line from anybody else reaches neither.
 */
const ROSTER_AGENTS = new Set(["tex", "advisor"]);

/** Recipients handed one line at most; a note's mail is a small team, not a broadcast list. */
export const MAX_DELIVERIES = 20;

/** The alarm id a waiting Tex-in-mail run is woken under in its owner's Tex store: one per mailbox. */
export const TEX_MAIL_ALARM = "mail:";

/**
 * Wakes the person's own Tex whose mailbox on this note the line is to (`texChat`), unless the line is Tex's own.
 * Only a line to "tex" itself: a line to everyone or to another name is not Tex's to answer (Dev, 2026-11-29).
 * The control plane decides whether it may (`mail.askTex`); the alarm carries the owner and the mailbox, never the mail.
 */
async function wakeTex(env, mail, boxes, line) {
  if (typeof mail?.askTex !== "function" || line.from === "tex" || line.to !== "tex") return [];
  const box = boxes.find((each) => each?.texChat === true && each.name === "tex" && each.own !== true && typeof each.mailboxId === "string");
  if (!box) return [];
  try {
    const owner = await mail.askTex(line.path, box.mailboxId, line.key);
    if (typeof owner !== "string") return [];
    const stub = texStoreStub(env, { person: owner });
    if (stub === null) return [];
    await texTimers(stub).schedule({ id: `${TEX_MAIL_ALARM}${box.mailboxId}`, at: Date.now(), payload: { owner: ownerName({ person: owner }), mail: box.mailboxId } });
    return ["tex"];
  } catch {
    return [];
  }
}

/**
 * Wakes each group chat whose Tex this line is to (`chat`, not the line's own sender, never `own`): the control plane
 * checks the chat and brings its check-in forward (`mail.askChat`). Returns the names it woke, once each.
 */
async function wakeChats(mail, boxes, line) {
  if (typeof mail?.askChat !== "function") return [];
  const candidates = boxes
    .filter((box) => box?.chat === true && typeof box.mailboxId === "string" && box.own !== true && box.name !== line.from)
    .filter((box) => line.to === box.name || line.to === "everyone")
    .slice(0, 10);
  const woke = await Promise.all(
    candidates.map(async (box) => {
      try {
        return (await mail.askChat(line.path, box.mailboxId)) === true ? box.name : null;
      } catch {
        return null;
      }
    }),
  );
  return [...new Set(woke.filter(Boolean))];
}

/** A mail id for the runner's inbox: one per line and machine, never a credential. */
function messageIdOf(line, mailboxId) {
  return `ml_${mailboxId.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32)}_${Date.parse(line.at) || Date.now()}`;
}

/**
 * Hands one line to a machine whose session joined the note's mail (`device` on join): its workspace object sends
 * it on the runner's socket, and the runner keeps it until that session has been shown it (`ws.machine.mail`).
 */
async function toMachine(env, workspaceId, box, line) {
  const stub = workspaceStub(env, workspaceId);
  if (stub === null) return false;
  // Every call to a workspace object names its workspace, and the object refuses one that does not (`rows.pinWorkspace`).
  const mail = {
    messageId: messageIdOf(line, box.mailboxId),
    // An interrupt is Tex's to its own job; to a machine it is an ask that needs reading now.
    kind: deliveredKind(line.mailKind),
    from: String(line.from).slice(0, 100),
    to: String(line.to).slice(0, 40),
    text: String(line.text).slice(0, 4000),
    ...(line.app ? { app: String(line.app).slice(0, 40) } : {}),
    path: line.path,
    at: Date.parse(line.at) || Date.now(),
  };
  const response = await callTexStore(stub, "ws.machine.mail", {}, new TextEncoder().encode(JSON.stringify({ workspaceId, id: box.machineId, mail })));
  return (await response.json())?.sent === true;
}

/**
 * @param {{ TEXTING?: { mailDeliver?: (call: object) => Promise<{ taken?: boolean }> }, WORKSPACE_STORE?: object }} env
 * @param {{ jobMailboxes: (path: string) => Promise<Array<{ mailboxId: string, name: string, jobId?: string, machineId?: string, machineWorkspaceId?: string, texChat?: true, chat?: true, own?: boolean }>>, askTex?: (path: string, mailboxId: string, key?: string) => Promise<string | null>, askChat?: (path: string, mailboxId: string) => Promise<boolean> }} mail
 * @param {{ path: string, at: string, from: string, app: string | null, to: string, mailKind: "note" | "ask" | "interrupt", text: string, key?: string }} line
 * @returns {Promise<string[]>} the names of the jobs and machines that took the line
 */
export async function deliverMail(env, mail, line) {
  if (typeof mail?.jobMailboxes !== "function") return [];
  let boxes;
  try {
    boxes = await mail.jobMailboxes(line.path);
  } catch {
    return [];
  }
  const texting = env?.TEXTING;
  const woke = await wakeTex(env, mail, Array.isArray(boxes) ? boxes : [], line);
  const chats = await wakeChats(mail, Array.isArray(boxes) ? boxes : [], line);
  if (woke.length > 0 && line.to === "tex") return [...woke, ...chats];
  if (ROSTER_AGENTS.has(line.to)) {
    const sender = (Array.isArray(boxes) ? boxes : []).find((box) => box?.name === line.from && typeof box.jobId === "string" && typeof box.mailboxId === "string" && box.own === true);
    if (!sender || typeof texting?.mailDeliver !== "function") return chats;
    try {
      const answer = await texting.mailDeliver({
        jobId: sender.jobId,
        mailboxId: sender.mailboxId,
        to: line.to,
        mail: { path: line.path, at: line.at, from: line.from, app: line.app, kind: line.mailKind, text: line.text },
      });
      return [...chats, ...(answer?.taken === true ? [line.to] : [])];
    } catch {
      return chats;
    }
  }
  const addressed = (Array.isArray(boxes) ? boxes : [])
    .filter((box) => typeof box?.mailboxId === "string" && box.name !== line.from && !ROSTER_AGENTS.has(box.name))
    .filter((box) => line.to === "everyone" || box.name === line.to)
    .slice(0, MAX_DELIVERIES);
  // A session on a machine (a cloud VM's Claude Code): through its workspace object, never an interrupt from another agent.
  // The machine lives in its own workspace's object, which need not be the note's (`machineWorkspaceId`).
  const machines = addressed.filter((box) => typeof box.machineId === "string" && typeof box.machineWorkspaceId === "string" && (line.mailKind !== "interrupt" || box.own === true));
  const toMachines = machines.map(async (box) => ((await toMachine(env, box.machineWorkspaceId, box, line).catch(() => false)) ? box.name : null));
  const jobs = typeof texting?.mailDeliver === "function" ? addressed.filter((box) => typeof box.jobId === "string") : [];
  const to = jobs
    // An interrupt reaches only a job its sender's own grant joined as: one person's Tex never stops another person's job.
    .filter((box) => line.mailKind !== "interrupt" || box.own === true)
    .slice(0, MAX_DELIVERIES);
  const taken = await Promise.all(
    to.map(async (box) => {
      try {
        const answer = await texting.mailDeliver({
          jobId: box.jobId,
          mailboxId: box.mailboxId,
          to: box.name,
          mail: { path: line.path, at: line.at, from: line.from, app: line.app, kind: line.mailKind, text: line.text },
        });
        return answer?.taken === true ? box.name : null;
      } catch {
        return null;
      }
    }),
  );
  return [...woke, ...chats, ...taken, ...(await Promise.all(toMachines))].filter(Boolean);
}
