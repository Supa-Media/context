/**
 * A request's binding from its workspace's object, in one call, instead of the control plane's `/gateway/binding`
 * (decided by the owner, 2026-11-02; `docs/decisions/storage-and-credentials/credential-basics.md`, "A binding kept
 * in its workspace's object is sealed to it").
 *
 * `/gateway/binding` was about 260 ms of every tool call (production, 2026-11-02). The object already decides who is
 * a member and holds the rules the store judges by; with the binding kept there sealed (`workspaceStore/bindingRows.js`),
 * one call to it answers everything the store is built from.
 *
 * **Taken only when every one of these holds**, and the control plane is asked as before otherwise:
 * - the request names who is reading, and reads as a member, as a guest or a Tex guest chat (by that audience's own
 *   rules there, `workspaceStore/bindingRows.js`), or as Tex's setup read; a group chat's turn (`texChatId`) too, by the
 *   rules its names read (2026-11-20, Dev2: no note read or save needs Convex);
 * - the object holds the notes and decides access (`home` and `accessHome` both `object`), and knows whether the
 *   workspace holds a data key (`encryption` `none` or `keyed`, never unknown);
 * - the reader is a live member there, and its member rules are held;
 * - the sealed binding opens with this gateway's secret, for this workspace, was read under `FRESH_MS` ago (or under
 *   `SERVE_STALE_MS` on the bucket's own key, refreshed behind the response once a day), and names this workspace; and it carries
 *   a data key exactly when the object says the workspace is keyed.
 *
 * A keyed workspace's data key is kept in the same seal (decided 2026-11-02, the owner's "keys in the box"): 35 of 38
 * object workspaces in production hold one, so without it almost no request is served here. Never kept: a rotation
 * under way, or managed encryption moving in or out (`migrating`, `decrypting`); every write to the key rows, a
 * rotation or managed encryption clears the copy (`apps/convex/functions/lib/rowWatch/watch.ts` `BINDING_TABLES`).
 *
 * On a miss that only lacked a fresh binding, the control plane's answer is sealed and kept for the next request
 * (`keepBinding`), under the epoch read before the control plane was asked, so a change made in between is never
 * kept past the clear it causes.
 */

import { bindingAnswerOf } from "../controlPlane/session.js";
import { BindingSealRefused, openBinding, sealBinding } from "../workspaceStore/bindingSeal.js";
import { workspaceClient } from "../workspaceStore/api.js";
import { roomAsked, takeHeldNames, takeOpenToAll, takeRoom } from "./heldNames.js";
import { audienceOf } from "./objectLookup.js";
import { takeOpened } from "./openedHere.js";
import { holdReadAhead, readPathOf } from "./readAhead.js";
import { TEX_SETUP_CLIENTS } from "../session.js";
import { PINNED_CONTEXT_NAME } from "../orient/globalNote.js";
import { isObjectRestart } from "../workspaceStore/restartRetry.js";
import { TexObjectRefused } from "../../../../packages/shared/src/texContract/texStoreWire.cjs";

/**
 * How long a kept binding with a temporary credential is used. Under the five minutes before such a credential
 * expires that the control plane stops handing it out (`credentialOpening.ts` `TEMPORARY_CREDENTIAL_MARGIN_MS`), so a kept one is
 * never used past its credential.
 */
export const FRESH_MS = 4 * 60 * 1000;
/**
 * How long a kept binding on the bucket's own key is served before the control plane is asked again, behind the
 * response. Every change to what the answer is made of clears the kept copy (`BINDING_TABLES`, the plan and the search
 * switch among them since 2027-01-01), so asking sooner only brought back what was already held. Once a day still
 * picks up what no row says, such as a deployment's own settings.
 */
export const REFRESH_MS = 24 * 60 * 60 * 1000;
/**
 * How long a kept binding may be served at all (decided 2026-11-03, Dev's "every read and write under 0.1 s"). Only a
 * binding on the bucket's own key: one carrying a temporary credential (`sessionToken`) is never served past
 * `FRESH_MS`, since that credential may expire. Who may read is decided by the object on every request.
 */
export const SERVE_STALE_MS = 7 * 24 * 60 * 60 * 1000;
/** A kept binding stamped this far ahead of the gateway's clock is not trusted. */
const CLOCK_SKEW_MS = 60 * 1000;

const fail = (reason, extra = {}) => ({ opened: null, reason, ...extra });

function secretOf(env) {
  return typeof env?.GATEWAY_SECRET === "string" && env.GATEWAY_SECRET.length >= 16 ? env.GATEWAY_SECRET : null;
}

/** Whether this request may be served from the object at all; a reason when it may not. */
function ineligible(session, env) {
  if (env?.BINDING_FROM_OBJECT === "off") return "switched_off";
  // Tex's setup read (`session.js` `sessionForSetup`): its own question of the pin's object, judged there by the setup's
  // narrowed rules and not by membership (`workspaceStore/setupRules.js`). `SETUP_FROM_OBJECT=off` asks the control plane.
  if (session?.setupRead === true) {
    if (env?.SETUP_FROM_OBJECT === "off") return "setup_read";
    if (!TEX_SETUP_CLIENTS.has(session.actorClientId)) return "setup_read_client";
    // Only ever the pinned workspace, as the control plane checks for its own answer (`isPinnedWorkspace`).
    if (`@${session.workspaceSlug}` !== PINNED_CONTEXT_NAME) return "setup_read_not_pin";
    if (typeof session.actorUserId !== "string" || session.actorUserId === "") return "no_reader";
    if (session.scope !== "team" || session.role !== "member") return "setup_read_shape";
    if (secretOf(env) === null) return "no_secret";
    return null;
  }
  if (typeof session?.actorUserId !== "string" || session.actorUserId === "") return "no_reader";
  if (session.scope !== "private" && session.scope !== "team") return "no_scope";
  // A guest or a Tex guest chat reads by its own rules there (2026-11-20, Dev2: no note read or save needs Convex); a
  // chat whose names are not known is asked of the control plane. `GUEST_FROM_OBJECT=off` asks it for both again.
  const audience = audienceOf(session.grantedGroups);
  if (audience !== "member" && env?.GUEST_FROM_OBJECT === "off") return "not_member_audience";
  if (audience === "chat" && !Array.isArray(session.chatNames)) return "chat_names_unknown";
  if (secretOf(env) === null) return "no_secret";
  return null;
}

/**
 * Why the object's `ws.open` failed, as one fixed word for the log line (`sessionStore.js` `openBinding`), never the
 * error's own text: a refusal (`TexObjectRefused`, the object's 422), an overloaded object, one restarted under the
 * call, another status, an answer that was not JSON, a runtime limit, or `other` (SUPA-93: bursts of
 * `object_unavailable` on one workspace on 2026-12-24, about 300 ms each, with nothing saying why).
 */
export function failureOf(error) {
  if (error instanceof TexObjectRefused) return "refused";
  const message = typeof error?.message === "string" ? error.message : "";
  if (error?.overloaded === true || /overloaded/i.test(message)) return "overloaded";
  if (isObjectRestart(error)) return "restarted";
  const status = /failed \((\d{3})\)/.exec(message);
  if (status) return `status_${status[1]}`;
  if (error instanceof SyntaxError) return "not_json";
  if (/exceeded|cpu time|memory limit/i.test(message)) return "limit";
  return "other";
}

const ENCRYPTION_KNOWN = new Set(["none", "keyed"]);

/** A data key as the control plane answers one: the current generation and every generation's key. */
function isDataKey(key) {
  if (!key || typeof key !== "object" || typeof key.current !== "string" || !key.keys || typeof key.keys !== "object") return false;
  return typeof key.keys[key.current] === "string";
}

/**
 * A binding answer the object may keep: nothing in it that a kept copy must not carry, and a data key exactly when
 * the object says the workspace holds one. The control plane answers "no key" and "a key that would not open" alike,
 * so a keyed workspace answered with none is never kept, nor is an answer with a part it could not read (`unsure`).
 */
function keepable(answer, workspaceId, encryption) {
  const binding = answer?.binding;
  if (!binding || typeof binding !== "object" || binding.status !== "active" || binding.workspaceId !== workspaceId) return false;
  if (answer.unsure === true) return false;
  if (binding.notesHome !== "object") return false;
  if (answer.rotation !== null) return false;
  if (answer.managedEncryption !== null && answer.managedEncryption?.mode !== "encrypted") return false;
  if (encryption === "keyed") return isDataKey(answer.encryptionKey);
  return encryption === "none" && answer.encryptionKey === null;
}

/**
 * `{opened, source: "object"}`, or `{opened: null, reason, keep?}` where `keep` is how to keep the control plane's
 * answer for the next request. Never throws: anything unexpected is a reason to ask the control plane.
 *
 * @param {{workspaceId: string, actorUserId?: string, scope?: string, grantedGroups?: string[], setupRead?: boolean, texChatId?: string}} session
 * @param {object} env
 * @param {{now?: () => number, client?: ReturnType<typeof workspaceClient>}} [deps]
 */
export async function openedFromObject(session, env, { now = Date.now, client = null } = {}) {
  const why = ineligible(session, env);
  if (why !== null) return fail(why);
  const object = client ?? workspaceClient(env, session.workspaceId, session.workspaceSlug);
  if (object === null) return fail("no_object");
  let held;
  const setupRead = session.setupRead === true;
  const audience = setupRead ? "member" : audienceOf(session.grantedGroups);
  // Answered beside the session already, for this workspace and this person (`openedHere.js`): no second trip. Only a
  // member's: that answer carries the member rules, which a setup read, a guest or a chat never reads by.
  const opened = setupRead || audience !== "member" ? null : takeOpened(session);
  // A member's fetch, read beside this open where no open came beside the session (`readAhead.js`).
  const readPath = setupRead || audience !== "member" ? null : readPathOf(session);
  const readBeside = opened === null && readPath !== null;
  // A group chat reads by what each of its people holds here now, so the open asks about all of them.
  const room = setupRead || audience !== "member" ? null : roomAsked(session);
  const asked = setupRead ? { setupRead: true } : audience === "member" ? { ...(readBeside ? { readPath } : {}), ...(room === null ? {} : { room }) } : { audience, ...(audience === "chat" ? { chatNames: session.chatNames } : {}) };
  try {
    // One object call.
    held = await (opened ?? object.open(session.actorUserId, asked));
  } catch (error) {
    return fail("object_unavailable", { failure: failureOf(error) });
  }
  if (!held || typeof held !== "object") return fail("object_unavailable", { failure: "empty_answer" });
  // Held whatever the open decides next: a read may have handed back writes the store copies (`workspaceRouting.js`).
  if (readBeside && held.read && typeof held.read === "object") holdReadAhead(session, readPath, held.read);
  // How the object answered: woken for this call, and how long it waited for a mark's push (`serve.js`), for the log.
  const wake = { cold: held.cold === true, waitedMs: Number.isFinite(held.waitedMs) ? held.waitedMs : null };
  if (held.home !== "object") return fail("notes_not_in_object");
  if (held.accessHome !== "object") return fail("access_not_in_object");
  if (!ENCRYPTION_KNOWN.has(held.encryption)) return fail("encryption_unknown");
  if (setupRead) {
    if (held.setupRead !== true) return fail("setup_read_refused");
  } else if (audience === "member") {
    if (held.member !== true) return fail("not_a_member");
  } else if (held.reader !== audience) {
    // The object answered for some other reader than the one asked (or holds no rules for it): never served.
    return fail("reader_refused");
  }
  if (!held.rules || typeof held.rules !== "object") return fail("no_rules");
  if (room !== null) {
    // An object that runs older code (a Mac's) answers no room, and the session keeps what it brought.
    if (held.room !== undefined && !takeRoom(session, held.room)) return fail("room_changed");
  } else if (audience === "member") takeHeldNames(session, held.names, held.namesWhole === true, Array.isArray(held.namesUnsure) ? held.namesUnsure : []);
  else if (!setupRead) takeOpenToAll(session, held.everyAccount);
  const secret = secretOf(env);
  const keep = keeper(object, session.workspaceId, secret, held.epoch, held.encryption, now);
  const kept = held.binding;
  if (!kept || typeof kept.sealed !== "string" || !Number.isFinite(kept.at)) return fail("none_kept", { keep, rules: held.rules });
  const age = now() - kept.at;
  if (age > SERVE_STALE_MS || age < -CLOCK_SKEW_MS) return fail("stale", { keep, rules: held.rules });
  let value;
  try {
    value = await openBinding(kept.sealed, { secret, workspaceId: session.workspaceId });
  } catch (error) {
    if (error instanceof BindingSealRefused) return fail("seal_refused", { keep, rules: held.rules });
    throw error;
  }
  if (!value || typeof value !== "object" || !("binding" in value)) return fail("seal_refused", { keep, rules: held.rules });
  const answer = bindingAnswerOf({ ...value, privacy: held.rules }, (parsed, key) => parsed[key]);
  if (!keepable(answer, session.workspaceId, held.encryption)) return fail("kept_not_usable", { keep, rules: held.rules });
  // Past fresh: served only on the bucket's own key.
  if (age > FRESH_MS && typeof answer.binding.sessionToken === "string" && answer.binding.sessionToken !== "") return fail("stale", { keep, rules: held.rules });
  if (age > REFRESH_MS) {
    // The control plane is asked behind the response.
    return { opened: { ...answer, keyed: true }, source: "object", reason: "stale_served", refresh: keep, wake };
  }
  return { opened: { ...answer, keyed: true }, source: "object", reason: null, wake };
}

/**
 * The binding of a workspace whose published page shows a picture, for a visitor nobody knows (`http/sitePicture.js`):
 * `{opened, reason}`, `opened` null whenever the kept copy cannot be used. Nothing is asked of the control plane for it:
 * the caller reads that one picture through the control plane instead.
 *
 * Only the caller's check makes this safe to call: the control plane said, as a stranger sees it, that the page shows that
 * very picture. So it is never handed to a session or a tool, and the object answers it no rules to read a note by.
 */
export async function openedForPublishedPicture(workspaceId, env, { now = Date.now, client = null } = {}) {
  if (env?.BINDING_FROM_OBJECT === "off") return fail("switched_off");
  const secret = secretOf(env);
  if (secret === null) return fail("no_secret");
  const object = client ?? workspaceClient(env, workspaceId);
  if (object === null) return fail("no_object");
  let held;
  try {
    held = await object.openForPicture();
  } catch (error) {
    return fail("object_unavailable", { failure: failureOf(error) });
  }
  if (held?.reader !== "picture") return fail("reader_refused");
  if (held.home !== "object") return fail("notes_not_in_object");
  if (!ENCRYPTION_KNOWN.has(held.encryption)) return fail("encryption_unknown");
  const kept = held.binding;
  if (!kept || typeof kept.sealed !== "string" || !Number.isFinite(kept.at)) return fail("none_kept");
  const age = now() - kept.at;
  if (age > SERVE_STALE_MS || age < -CLOCK_SKEW_MS) return fail("stale");
  let value;
  try {
    value = await openBinding(kept.sealed, { secret, workspaceId });
  } catch (error) {
    if (error instanceof BindingSealRefused) return fail("seal_refused");
    throw error;
  }
  if (!value || typeof value !== "object" || !("binding" in value)) return fail("seal_refused");
  const answer = bindingAnswerOf({ ...value, privacy: null }, (parsed, key) => parsed[key]);
  if (!keepable(answer, workspaceId, held.encryption)) return fail("kept_not_usable");
  // A temporary credential may have expired past fresh, as for a member (`openedFromObject`).
  if (age > FRESH_MS && typeof answer.binding.sessionToken === "string" && answer.binding.sessionToken !== "") return fail("stale");
  return { opened: { ...answer, keyed: true }, reason: null };
}

/**
 * Keep the control plane's answer `opened` in the object, sealed, under `epoch`. Never throws, and keeps nothing a
 * kept copy must not carry. Asked after the control plane answered, which was asked after `epoch` was read.
 */
function keeper(object, workspaceId, secret, epoch, encryption, now) {
  if (!Number.isInteger(epoch) || epoch < 0) return null;
  return async (opened) => {
    if (!keepable(opened, workspaceId, encryption)) return { kept: false, reason: "not_keepable" };
    try {
      const sealed = await sealBinding(
        {
          binding: opened.binding,
          meaningOn: opened.meaningOn,
          encryptionKey: opened.encryptionKey,
          managedEncryption: opened.managedEncryption,
          noteCap: opened.noteCap,
          idLayout: opened.idLayout,
          // Cleared with the copy when the owner's zone changes (`apps/convex/functions/lib/rowWatch/watch.ts`).
          ownerTimeZone: opened.ownerTimeZone,
        },
        { secret, workspaceId },
      );
      const answer = await object.binding.put({ sealed, at: now(), epoch });
      return { kept: answer?.kept === true, reason: answer?.kept === true ? null : "epoch_moved" };
    } catch {
      return { kept: false, reason: "put_failed" };
    }
  };
}
