/**
 * `/device-workspace/move`: one step of moving a workspace between Context Cloud and its owner's Mac
 * (`docs/decisions/storage-and-credentials/hosting-moves.md`).
 *
 * The Mac app does the copying, a bounded batch a call, under its own grant; `deviceWorkspace.js` has already checked
 * that the caller is the desktop shell's own client with write and private scopes. The workspace object checks the
 * owner against its members and keeps everyone else's writes out while the two copies are compared. Only the control
 * plane switches, on an approval the console asked for, and it is asked only once the object says both copies match.
 *
 * What the steps need of each other is ordered here, so a Mac cannot skip one: `prepare`, `adopt` and `settle` are
 * never the caller's to name.
 */
import { workspaceStub } from "../workspaceStore/api.js";
import { hostingMoveRequest } from "../workspaceStore/hostingMove.js";
import { backUp, lookIn, openBucket, readFile, sameBucket, sweep, takeFile } from "./movingFiles.js";
import { json } from "./responses.js";

/** A step carries notes: a batch of a megabyte or so, or one note that is bigger. */
export const MOVE_BODY = 32 * 1024 * 1024;
export const SERVER = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HEX64 = /^[a-f0-9]{64}$/;
const DIGEST = /^[a-f0-9]{32}$/;
/** What the Mac says it would bring, for the plan's limit. */
const count = (notes) => (Number.isSafeInteger(notes) && notes >= 0 ? { notes } : {});
const NO_STORAGE = "Its files in Context Cloud can't be opened right now. Try again in a few minutes.";
const PASSED = new Set(["read", "hold"]);

const reply = (value, status = 200) => json(value, status, { "Cache-Control": "no-store" });
const refused = (code, message) => reply({ ok: false, code, ...(typeof message === "string" ? { message } : {}) }, code === "FORBIDDEN" ? 403 : code === "BAD_CALL" ? 400 : 409);

/** The object keeps which Mac holds the notes by its digest, as the control plane does. */
export async function serverHash(serverId) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(serverId)));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The console's half: approving one move, one way. `null` when this is not the owner's console to ask. */
export async function approveMove(session, controlPlane, workspaceId, { move, approval }) {
  if (move !== "mac" && move !== "cloud") return { ok: false };
  return await controlPlane.layoutWorkspace(session.accessToken, workspaceId, { hosting: "approve", move, approval });
}

export async function handleHostingMove(env, session, controlPlane, workspaces, body) {
  const row = workspaces.find((w) => w.workspaceId === body?.workspaceId);
  if (typeof body?.action !== "string") return refused("BAD_CALL");
  if (!row || row.role !== "owner") return refused("FORBIDDEN");
  const workspace = row.workspaceId;
  const stub = workspaceStub(env, workspace);
  if (!stub) return reply({ error: "offline" }, 503);
  const step = async (fields) => {
    const answer = await stub.fetch(hostingMoveRequest({ workspace, actor: session.actorUserId, kind: row.kind }, fields));
    if (!answer.ok) throw new Error("unavailable");
    return await answer.json();
  };
  const ask = (hosting, move, extra = {}) =>
    controlPlane.layoutWorkspace(session.accessToken, workspace, { hosting, move, approval: "0".repeat(64), ...extra });
  const say = (answer) => (answer.ok === true ? reply(answer) : refused(answer.code, answer.message));
  const { action } = body;

  /** The files beside the notes, looked at afresh for each step that counts them. A newer Mac says it keeps `files`. */
  const files = body.files === true;
  const look = async (bucket) => ({ files, bucket: await lookIn(bucket) });

  if (PASSED.has(action)) return say(await step({ ...body, action }));
  if (action === "list" || action === "file") {
    const holder = typeof body.serverId === "string" && SERVER.test(body.serverId) ? body.serverId : null;
    const bucket = files || action === "file" ? await openBucket(env, session, controlPlane, workspace, holder) : null;
    if (bucket === null) return action === "file" || files ? refused("NO_STORAGE", NO_STORAGE) : say(await step({ action, after: body.after }));
    return say(action === "file" ? await readFile(bucket, step, body) : await step({ action, after: body.after, ...(await look(bucket)) }));
  }
  if (action === "survey") {
    if (body.to !== "mac" && body.to !== "cloud") return refused("BAD_CALL");
    // Only a move to the Mac counts what is here: coming back, the Mac says what it holds.
    const bucket = body.to === "mac" ? await openBucket(env, session, controlPlane, workspace) : null;
    const found = await step({ action, ...(bucket === null ? {} : await look(bucket)) });
    if (found.ok !== true && found.code !== "NOT_READY") return say(found);
    const allowed = await ask("check", body.to, count(body.notes));
    if (allowed === null) return refused("FORBIDDEN");
    // Coming back, what cannot be kept on a Mac is no bar: it never left.
    if (body.to === "cloud" && found.ok !== true) return reply({ ok: true, notes: 0, files: 0, bytes: 0, people: allowed.people ?? 0, ...(allowed.ok === true ? {} : { blocked: allowed.message }) });
    const { blocked, ...counts } = found.ok === true ? found : { ok: true, notes: 0, files: 0, bytes: 0, people: 0, blocked: "This workspace is still being set up in Context Cloud. Try again in an hour." };
    const why = allowed.ok !== true ? allowed.message : body.to !== "mac" ? undefined : bucket === null ? NO_STORAGE : blocked;
    return reply({ ...counts, ...(typeof why === "string" ? { blocked: why } : {}) });
  }
  if (action === "release") {
    const loosed = await step({ action, token: body.token });
    if (loosed.ok === true || loosed.code !== "SWITCHING") return say(loosed);
    // The control plane was asked and nobody heard the answer. Only it can say the notes are still here.
    const here = await ask("check", "mac");
    return say(here?.ok === true ? await step({ action, token: body.token, refused: "later" }) : loosed);
  }

  if (typeof body.serverId !== "string" || !SERVER.test(body.serverId)) return refused("BAD_CALL");
  const server = await serverHash(body.serverId);
  if (action === "room") {
    // A workspace born on its Mac gets its first storage here. Nothing switches, and the Mac asks until it is ready.
    const room = await ask("room", "cloud", { serverId: body.serverId, ...count(body.notes), start: body.start === true });
    if (room?.ok !== true) return room === null ? refused("FORBIDDEN") : refused("NO_ROOM", room.message);
    if (room.ready !== true) return reply({ ok: true, ready: false });
    // The control plane named this Mac as the one with the notes, so what is here is closed to everyone else.
    const held = await step({ action: "adopt", server });
    return held.ok === true || held.code !== "NOT_READY" ? say({ ...held, ...(held.ok ? { ready: true } : {}) }) : reply({ ok: true, ready: false });
  }
  if (action === "send") {
    const bucket = await openBucket(env, session, controlPlane, workspace, body.serverId);
    return bucket === null ? refused("NO_STORAGE", NO_STORAGE) : say(await takeFile(bucket, step, server, body));
  }
  if (action === "apply") {
    const { written = [], ...applied } = await step({ action, server, ops: body.ops });
    // The bucket's copy of what the object just took. Nobody reads it, so a bucket that fails never fails the move.
    if (written.length > 0) {
      const kept = await openBucket(env, session, controlPlane, workspace, body.serverId).then((bucket) => backUp(bucket, step, written)).catch(() => false);
      if (!kept) console.warn(JSON.stringify({ event: "hosting_backup_missed", workspaceId: workspace, notes: written.length }));
    }
    return say(applied);
  }
  if ((action !== "commit" && action !== "return") || typeof body.approval !== "string" || !HEX64.test(body.approval) || !DIGEST.test(body.digest ?? "")) return refused("BAD_CALL");
  const { approval, serverId, digest } = body;
  if (action === "commit") {
    const bucket = await openBucket(env, session, controlPlane, workspace, serverId);
    const seen = bucket === null ? null : await look(bucket);
    const ready = await step({ action: "prepare", token: body.token, digest, server, ...seen });
    if (ready.ok !== true) return say(ready);
    // Asked again after a lost answer, the control plane may have switched already: nothing is let go on that road.
    // The first time, a picture that landed while the copies were compared is in neither digest, because it is put in
    // the bucket without asking the object. So the bucket is looked at once more now that nobody can write.
    if (ready.again !== true && (seen === null || !sameBucket(seen.bucket, await lookIn(bucket)))) {
      await step({ action: "release", token: body.token, refused: "now" });
      return seen === null ? refused("NO_STORAGE", NO_STORAGE) : refused("CHANGED");
    }
    // An answer that never comes leaves the object still: asked again, the control plane says the same thing twice.
    const switched = await ask("local", "mac", { approval, serverId });
    if (switched?.ok !== true) {
      await step({ action: "release", token: body.token, refused: "now" });
      return switched === null ? refused("FORBIDDEN") : refused("NOT_SWITCHED", switched.message);
    }
    await step({ action: "settle", place: "mac", server });
    return reply({ ok: true, name: switched.name, slug: switched.slug });
  }
  const bucket = files ? await openBucket(env, session, controlPlane, workspace, serverId) : null;
  // Without its files the copy here can't be compared. The first time, nothing was asked and the Mac goes on. Asked
  // again after a lost answer, the switch may be made already: that is not a no, or both copies would take edits.
  if (files && bucket === null) return body.first === true ? refused("NO_STORAGE", NO_STORAGE) : reply({ error: "storage" }, 503);
  const whole = await step({ action: "matches", server, digest, known: body.known, folders: body.folders, closed: body.closed, ...(bucket === null ? {} : await look(bucket)) });
  if (whole.ok !== true) return say(whole);
  const switched = await ask("cloud", "cloud", { approval, serverId });
  if (switched?.ok !== true) return switched === null ? refused("FORBIDDEN") : refused("NOT_SWITCHED", switched.message);
  await step({ action: "settle", place: "cloud", server });
  if (bucket !== null) await sweep(bucket).catch(() => {});
  return reply({ ok: true, name: switched.name, slug: switched.slug });
}
