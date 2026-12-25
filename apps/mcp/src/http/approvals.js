/**
 * `/approvals` — the app's side of the egress gate: what is waiting for this
 * person, and their yes or no.
 *
 * First-party only. The gate exists so that nothing a model can call widens
 * who sees something, and a route an MCP client could reach with its own
 * token would be exactly that: the model approving itself. So the caller
 * must be the console's own client (`context_console`, minted by the control
 * plane for a signed-in person and never registrable), and the record must
 * have been raised for the same person. A texted YES is the other first-party
 * surface (`agent/route.js`).
 *
 *  - `GET /approvals` → `{ approvals: [{ id, summary, detail?, tool, args, client, created_at, expires_at }] }`
 *    (`args` exactly as the client sent them: what would run, for the person
 *    to look at before saying yes)
 *    `?own=1` adds what is held in the person's own workspace, for Agent Mail's Asks (`ownPrompts` below).
 *    `?also=<workspaceId>`, once for each, adds what is held in those (`alsoHeld` below).
 *  - `POST /approvals` with `{ id, action: "approve" | "deny" }` →
 *    `{ status, result? }`, where `result` is the tool's own answer text.
 *  - A vault key's first-use ask (`kind: "vault_use"`, `vault/asks.js`) is
 *    listed with `choices`, and also takes `action: "approve_always"`. It is
 *    answered by writing the yes into the key, never by replaying a call.
 *  - A card's payment ask (`kind: "vault_pay"`, `vault/pay.js`) is the same,
 *    listed with `choices` of approve or deny only: one purchase, on one site.
 *
 * An approved call runs once, here, through the same dispatcher an AI
 * client's call goes through, under this person's own session marked
 * approved; its result is kept for an hour so the client that asked can call
 * again and be handed it (`tools/approvals.js`).
 */

import { actorFor, contextsFor } from "../context/identity.js";
import { callToolForSession } from "../tools/session.js";
import { askedByText, isGroupPayAsk, listPending, pendingById, replayAsAsked, settlePending } from "../tools/approvals.js";
import { VAULT_USE, grantUse } from "../vault/asks.js";
import { answersInApp, countAnswer } from "../vault/groupPay.js";
import { VAULT_PAY, grantPay } from "../vault/pay.js";
import { noteRefusal } from "../vault/usage.js";
import { toolError, toolText } from "../tools/results.js";
import { json } from "./responses.js";

/** The console's client (`CONSOLE_CLIENT_ID` in `apps/convex/functions/agentGrant.ts`). */
const CONSOLE_CLIENT_ID = "context_console";

/** What waits in `store` for this person's answer in the app. Tex's asks are answered in the texts, never here (`askedByText`). */
async function answeredHere(store, userId) {
  const waiting = (await listPending(store, { userId })).filter(({ record }) => !askedByText(record));
  return waiting.map(({ record }) => ({
    id: record.id,
    summary: record.summary,
    ...(typeof record.detail === "string" ? { detail: record.detail } : {}),
    tool: record.tool,
    args: record.args,
    audience: record.audience,
    client: record.actor?.client ?? null,
    created_at: record.created_at,
    expires_at: record.expires_at,
    ...(record.kind === VAULT_USE ? { kind: VAULT_USE, choices: ["approve_always", "approve", "deny"] } : {}),
    // A card's payment: once, or no; never from now on (`vault/pay.js`).
    ...(record.kind === VAULT_PAY ? { kind: VAULT_PAY, choices: ["approve", "deny"] } : {}),
  }));
}

/** How long another workspace is waited for: the shown one's prompts are not held up by it. */
export const OWN_WAIT_MS = 4_000;

/** What `read` answers, or null when it fails or is not back in `OWN_WAIT_MS`. */
async function inTime(read) {
  let timer;
  const late = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), OWN_WAIT_MS);
  });
  try {
    return await Promise.race([read().catch(() => null), late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * What waits for this person in the other workspaces they name, read on the token of the one they are looking at, so
 * the app takes one token for all of them rather than one each (2026-12-23: seven a page, against a hundred an hour).
 * `[{ workspace, approvals }]`, `approvals` null where one did not answer. Only workspaces this session reaches are
 * opened, through the same clamp a tool call's `context` goes through; any other id reads as one that did not answer.
 */
async function alsoHeld(store, session, ids) {
  const reached = new Map((session.workspaces ?? []).map((entry) => [entry.workspaceId, entry.slug]));
  return await Promise.all(
    [...new Set(ids)].filter((id) => id !== session.workspaceId).slice(0, MOST_ALSO).map(async (id) => {
      const slug = reached.get(id);
      const approvals = typeof slug !== "string" || slug === "" ? null : await inTime(async () => answeredHere((await store.openContext(`@${slug}`)).store, session.actorUserId));
      return { workspace: id, approvals };
    }),
  );
}

/** The most other workspaces one listing reads. */
const MOST_ALSO = 50;

/**
 * What is held in the person's own workspace, read on the token of whichever one they are looking at, so Agent Mail's
 * Asks holds it without a token of its own (SUPA-292; `docs/decisions/app-and-console/approvals-in-tex-chat.md`):
 * `{ here, approvals, texts }`, or null when it did not answer in time.
 *
 *  - `here`: the workspace shown is that one, so `approvals` is empty and the listing's own has them.
 *  - `texts`: what Tex asked in the person's own chat and still waits there. Only said, never answered here: its yes is
 *    given in that chat. An ask Tex made in a group chat is not in it.
 */
async function ownPrompts(store, session) {
  const entry = store.contexts.find(({ kind, role }) => kind === "personal" && role === "owner");
  if (entry === undefined) return { here: false, approvals: [], texts: [] };
  const userId = session.actorUserId;
  const read = async () => {
    const own = entry.current ? store : (await store.openContext(entry.name)).store;
    const [approvals, texts] = await Promise.all([entry.current ? [] : answeredHere(own, userId), listPending(own, { userId, texting: true, chat: null })]);
    return {
      here: entry.current,
      approvals,
      texts: texts.map(({ record }) => ({
        id: record.id,
        summary: record.summary,
        tool: record.tool,
        created_at: record.created_at,
        // A yes in the chat reaches it only this long.
        expires_at: Math.min(record.expires_at, record.texting_until ?? record.expires_at),
      })),
    };
  };
  return await inTime(read);
}

export async function handleApprovals(request, store, session) {
  if (session.actorClientId !== CONSOLE_CLIENT_ID) {
    return json({ error: "forbidden", error_description: "Only the Context app can answer approvals." }, 403);
  }
  /*
    The acting identity rides on the per-request store, as it does on `/mcp`
    and `/agent`: the replay of an approved call writes through it, and a
    write with no actor is an audit row that names nobody, a managed bucket
    that cannot find the workspace to seal under, and a move the control
    plane is told nothing about.
  */
  store.actor = actorFor(session);
  store.contexts = contextsFor(session);
  if (request.method === "GET") {
    const { searchParams } = new URL(request.url);
    const wantsOwn = searchParams.get("own") === "1";
    const ids = searchParams.getAll("also");
    const [approvals, own, also] = await Promise.all([
      answeredHere(store, session.actorUserId),
      wantsOwn ? ownPrompts(store, session) : null,
      alsoHeld(store, session, ids),
    ]);
    return json({ approvals, ...(wantsOwn ? { own } : {}), ...(ids.length > 0 ? { also } : {}) });
  }
  if (request.method !== "POST") return new Response(null, { status: 405 });
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_request", error_description: "Expected a JSON body." }, 400);
  }
  const id = typeof body?.id === "string" ? body.id : "";
  const action = ["approve", "approve_always", "deny"].includes(body?.action) ? body.action : null;
  if (!id || action === null) {
    return json({ error: "invalid_request", error_description: "Pass id and action: approve or deny." }, 400);
  }
  const asked = await pendingById(store, id, {
    userId: session.actorUserId,
    onExpired: (record) => void (record.id === id && isGroupPayAsk(record) && !askedByText(record) && countAnswer(false, "too_late")),
  });
  if (asked !== null && askedByText(asked)) return json({ error: "not_found" }, 404);
  const vaultUse = asked?.kind === VAULT_USE;
  // "From now on" is a vault ask's answer only: a held call runs once.
  if (action === "approve_always" && asked !== null && !vaultUse) {
    return json({ error: "invalid_request", error_description: "Pass id and action: approve or deny." }, 400);
  }
  const settled = await settlePending(store, id, {
    userId: session.actorUserId,
    action: action === "deny" ? "deny" : "approve",
    actorScope: session.scope,
    // A group chat's payment question counts only from the account that asked it.
    check: (record) => (isGroupPayAsk(record) && !answersInApp(record, session.actorUserId) ? { status: "not_found" } : null),
    inApp: true,
    run: async (record) => {
      if (record.kind === VAULT_PAY) {
        const granted = await grantPay(store, record, { userId: session.actorUserId });
        return granted.ok ? toolText(granted.text) : toolError(granted.text);
      }
      if (record.kind === VAULT_USE) {
        const granted = await grantUse(store, record, action === "approve_always" ? "always" : "once", {
          userId: session.actorUserId,
        });
        return granted.ok ? toolText(granted.text) : toolError(granted.text);
      }
      return replayAsAsked(store, session, record, (approver) =>
        callToolForSession({ name: record.tool, arguments: record.args }, store, approver),
      );
    },
  });
  if (settled.status === "not_found") return json({ error: "not_found" }, 404);
  if (settled.status === "denied" && settled.record?.kind === VAULT_USE) await noteRefusal(store, settled.record).catch(() => false);
  const text = settled.result?.content?.[0]?.text;
  return json({
    status: settled.status,
    summary: settled.record?.summary ?? null,
    ...(vaultUse ? { kind: VAULT_USE } : asked?.kind === VAULT_PAY ? { kind: VAULT_PAY } : {}),
    ...(settled.status === "approved"
      ? { result: typeof text === "string" ? text : "", ok: settled.result?.isError !== true }
      : {}),
  });
}
