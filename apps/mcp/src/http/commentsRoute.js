/**
 * `POST /files/comments`: the app's mail page asking for the comments for its person (projects/doc-collaboration,
 * part 1), read in the workspace object at this session's own clearance (`store/objectComments.js`), with the same
 * items and counts an agent gets from `fetch { id: "comments:" }` (`tools/commentsList.js`). Under `/files/`, a first
 * segment no workspace can be called; the app addresses it as `/@<slug>/files/comments`.
 *
 * Body: `{workspaceId, filter?, follow?, read?, email?}`.
 * - `filter`: `all` (default) | `comments` (the same: every comment item) | `subscribed` (subscribed and following
 *   items) | `mail` (no comment items, only the counts, for the page's mail tab).
 * - `follow: {path, mode, thread?}`: Subscribe (`subscribe`), Unsubscribe (`unsubscribe`), Mute (`mute`, with
 *   `thread`) or clear (`clear`) first, as `write { action: "comment", args: { action: "subscribe" | ... } }` does.
 * - `read: {path, thread?}`: the person opened these comments (one thread, or the note's); the comment email never
 *   mails what was read (`workspaceStore/commentEmail.js`). The app sends it when a thread is shown.
 * - `email: {enabled?, timeZone?}`: the person's own comment email in this workspace, turned on or off (`enabled`),
 *   with the device's IANA zone for the quiet hours; with neither, read back. Answered as `email: {enabled, timeZone}`.
 *
 * - `check: {path, names}` instead (no `follow`): who of `names` can't be mentioned in the note, as the app's @ list
 *   and Send say before a comment is written: `{served, found, cantOpen, unknown}` (`mentionCheck` below).
 *
 * Answer: `{served: true, items, counts: {total, unread, overdue}, subscriptions, followed?}`, or `{served: false}`
 * where the workspace's notes are not in their object yet, plus `read` (items marked) and `email` when asked. `subscriptions`: the paths of the notes the caller
 * subscribed to, for the note's bell. Each item: `{noteId, path, thread, quote, text, from, at, reason, unread,
 * overdue, via, textChanged, resolved, bot?}` (`workspaceStore/commentInbox.js`).
 *
 * - **The Context app only** (`context_console`): an agent reads the same through `fetch { id: "comments:" }`.
 * - **The session's own workspace only**, checked before anything is asked of an object.
 * - Who reads is the session's person, never a name in the body.
 */

import { json } from "./responses.js";
import { actorFor } from "../context/identity.js";
import { readerOf } from "../store/objectComments.js";
import commentTagsModule from "../../../../packages/shared/src/commentTags.cjs";

export const COMMENTS_PATH = "/files/comments";

/** The console's client (`CONSOLE_CLIENT_ID` in `apps/convex/functions/agentGrant.ts`). */
const CONSOLE_CLIENT_ID = "context_console";
const MAX_BODY_BYTES = 2048;
const FILTERS = { all: "all", comments: "all", subscribed: "subscribed", mail: "all" };
const MODES = new Set(["subscribe", "unsubscribe", "mute", "clear"]);
const { MAX_TAGS } = commentTagsModule;
const NAME = /^@?[a-z0-9][a-z0-9_.-]{0,39}$/i;

async function readBody(request) {
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > MAX_BODY_BYTES) return null;
  try {
    const body = JSON.parse(new TextDecoder().decode(bytes));
    if (body === null || typeof body !== "object" || Array.isArray(body)) return null;
    if (Object.keys(body).some((key) => !["workspaceId", "filter", "follow", "check", "read", "email"].includes(key))) return null;
    if (body.check !== undefined) {
      const { path, names } = body.check ?? {};
      if (body.follow !== undefined || typeof path !== "string" || path === "" || path.length > 1024) return null;
      if (!Array.isArray(names) || names.length === 0 || names.length > MAX_TAGS || !names.every((name) => typeof name === "string" && NAME.test(name))) return null;
    }
    if (body.filter !== undefined && !Object.hasOwn(FILTERS, body.filter)) return null;
    if (body.follow !== undefined) {
      const { path, mode, thread } = body.follow ?? {};
      if (typeof path !== "string" || path === "" || path.length > 1024 || !MODES.has(mode)) return null;
      if (thread !== undefined && !(typeof thread === "string" && /^[a-z0-9]{4,12}$/.test(thread))) return null;
    }
    if (body.read !== undefined) {
      const { path, thread } = body.read ?? {};
      if (typeof path !== "string" || path === "" || path.length > 1024) return null;
      if (thread !== undefined && !(typeof thread === "string" && /^[a-z0-9]{4,12}$/.test(thread))) return null;
    }
    if (body.email !== undefined) {
      if (body.email === null || typeof body.email !== "object" || Object.keys(body.email).some((key) => key !== "enabled" && key !== "timeZone")) return null;
      const { enabled, timeZone } = body.email;
      if (enabled !== undefined && typeof enabled !== "boolean") return null;
      if (timeZone !== undefined && !(typeof timeZone === "string" && timeZone.length <= 64)) return null;
    }
    return typeof body.workspaceId === "string" && body.workspaceId !== "" && body.workspaceId.length <= 128 ? body : null;
  } catch {
    return null;
  }
}

/** `(request, store, session, path, env)`, an app route (`appRoutes.js`). */
export async function handleComments(request, store, session) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (session?.actorClientId !== CONSOLE_CLIENT_ID) return json({ error: "forbidden", error_description: 'Only the Context app asks this; an agent reads the same with fetch { id: "comments:" }.' }, 403);
  const body = await readBody(request);
  if (body === null) return json({ error: "invalid_request" }, 400);
  // Checked before anything is read: a call filed under one workspace never reaches another's object.
  if (body.workspaceId !== session.workspaceId) return json({ error: "wrong_workspace" }, 409);
  if (typeof store?.objectComments?.inbox !== "function") return json({ served: false });
  if (body.check !== undefined) return json(await mentionCheck(store, body.check.path, body.check.names));
  const reader = readerOf(actorFor(session));
  if (reader.handle === undefined) return json({ served: true, items: [], counts: { total: 0, unread: 0, overdue: 0 } });
  let followed;
  if (body.follow !== undefined) {
    const answer = await store.objectComments.follow(reader, body.follow.path, body.follow.mode, body.follow.thread ?? "");
    if (answer === null) return json({ served: false });
    followed = answer.found === true && answer.ok === true;
  }
  let read;
  if (body.read !== undefined) {
    const answer = await store.objectComments.read(reader, body.read.path, body.read.thread ?? null);
    if (answer === null) return json({ served: false });
    read = answer.found === true ? Number(answer.read ?? 0) : 0;
  }
  let email;
  if (body.email !== undefined) {
    const answer = await store.objectComments.email(reader, body.email);
    if (answer === null) return json({ served: false });
    email = answer.ok === true ? { enabled: answer.enabled === true, timeZone: answer.timeZone ?? null } : { error: "not_changed" };
  }
  const filter = body.filter ?? "all";
  const answer = await store.objectComments.inbox(reader, FILTERS[filter]);
  if (answer === null) return json({ served: false });
  return json({ served: true, items: filter === "mail" ? [] : answer.items, counts: answer.counts, subscriptions: answer.subscriptions ?? [], ...(followed === undefined ? {} : { followed }), ...(read === undefined ? {} : { read }), ...(email === undefined ? {} : { email }) });
}

/**
 * Who of `names` can't be mentioned in the note at `path`, judged as `write { action: "comment" }` judges a mention
 * (`tools/notes/commentPeople.js` `refusedMention`): `cantOpen` may not open it, `unknown` nobody this workspace can
 * confirm may, and the app refuses both. Asked at the session's own clearance, so a note the caller can't open answers
 * as one that is not there (`found: false`), with nobody named.
 */
async function mentionCheck(store, path, names) {
  if (typeof store.objectComments.check !== "function") return { served: false };
  const answer = await store.objectComments.check(path, names);
  if (answer === null) return { served: false };
  if (answer.found !== true) return { served: true, found: false, cantOpen: [], unknown: [] };
  const people = (Array.isArray(answer.names) ? answer.names : []).filter((each) => each?.kind === "person" && each.ok !== true);
  return {
    served: true,
    found: true,
    cantOpen: people.filter((each) => each.unknown !== true).map((each) => each.name),
    unknown: people.filter((each) => each.unknown === true).map((each) => each.name),
  };
}
