/**
 * The control plane's door to a chat's conversations backfill: `POST /internal/threads/backfill`, run from
 * `apps/convex/functions/texThreadsBackfill.ts` (`docs/decisions/texting-assistant/tex-service.md`, "The conversations
 * backfill").
 *
 * Context's side: who may ask, and which one chat's ledger Tex is handed. The replay itself (the classifier, its
 * model rounds, the verdicts) is Tex's code and runs in Tex's Worker, over the `TEXTING` binding
 * (`TexRoutines.threadsBackfill`, Tex's `gateway/agent/threadsBackfillWorker.js`).
 *
 * Two proofs, as for the Tex store's door (`texStore/door.js`):
 *
 * 1. `Authorization: Bearer <GATEWAY_SECRET>`;
 * 2. a ticket the control plane minted a few minutes ago, naming the owner (`person:<workspaceId>` or
 *    `chat:<groupKey>`) whose chat is replayed.
 *
 * The body is `{owner, dryRun}`. Tex is handed no token and no store: one ledger, passed over the binding as an RPC
 * stub (`oneChatBackfillLedger`), that reads only that chat and its threads index and appends only to the index, so the
 * chat's words never leave this account and a call naming any other chat is refused. The answer is counts only.
 */

import { TICKET_MAX_LENGTH } from "../texStore/signedTicket.js";
import { createControlPlane } from "../controlPlane.js";
import { carriesGatewaySecret } from "../moves/mover.js";
import { withoutCaptures } from "../texStore/capturedPrompt.js";
import { ledgerFor } from "../texStore/wire.js";
import { ONE_TO_ONE_CHAT } from "../../../../packages/shared/src/texContract/texStoreNames.cjs";
import { threadsChat } from "../../../../packages/shared/src/texContract/threadsFold.cjs";
import { json } from "./responses.js";

export const THREADS_BACKFILL_PATH = "/internal/threads/backfill";
const OWNER = /^(?:person:([A-Za-z0-9_-]{1,64})|chat:([0-9a-f]{64}))$/;

/** Tex's answers that are a refusal, and the status each is answered with. */
const REFUSALS = Object.freeze({ model_unavailable: 503, backfill_failed: 500 });

/**
 * The one ledger Tex's replay may use: reads of `chat` and its threads index, appends to the index alone. Anything
 * else throws, so a replay can neither read another chat nor write into the chat's own texts.
 */
export function oneChatBackfillLedger(ledger, chat) {
  const index = threadsChat(chat);
  const optionsOf = (options) => (options && typeof options === "object" && !Array.isArray(options) ? options : {});
  return {
    read: async (asked, options) => {
      if (asked !== chat && asked !== index) throw new TypeError("the backfill reads only its own chat");
      return withoutCaptures(await ledger.read(asked, optionsOf(options)));
    },
    append: async (asked, entries) => {
      if (asked !== index || !Array.isArray(entries)) throw new TypeError("the backfill writes only its chat's threads");
      return await ledger.append(index, entries);
    },
  };
}

/** Tex's Worker over the gateway's `TEXTING` binding, when it answers the backfill; null without it. */
function backfillWorker(env) {
  return typeof env?.TEXTING?.threadsBackfill === "function" ? env.TEXTING : null;
}

/**
 * @param {Request} request
 * @param {object} env
 * @param {{controlPlane?: object|null, ledger?: object|null}} [deps]
 */
export async function handleThreadsBackfill(request, env, deps = {}) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!(await carriesGatewaySecret(request, env))) return json({ error: "unauthorized" }, 401);
  const ticket = request.headers.get("x-tex-ticket") ?? "";
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "bad_request" }, 400);
  }
  const owner = typeof body?.owner === "string" ? body.owner : "";
  const named = OWNER.exec(owner);
  if (ticket === "" || ticket.length > TICKET_MAX_LENGTH || named === null) return json({ error: "bad_request" }, 400);
  let opened;
  try {
    opened = await (deps.controlPlane ?? createControlPlane(env)).openTexStoreTicket(ticket);
  } catch {
    return json({ error: "control_plane_unavailable" }, 503);
  }
  if (opened === null || !opened.owners.includes(owner)) return json({ error: "forbidden" }, 403);
  const place = named[1] ? { owner: { person: named[1] }, chat: ONE_TO_ONE_CHAT } : { owner: { chat: named[2] }, chat: named[2] };
  const ledger = deps.ledger ?? ledgerFor(env, place.owner);
  if (ledger === null) return json({ error: "tex_store_unavailable" }, 503);
  const tex = backfillWorker(env);
  if (tex === null) return json({ error: "tex_unavailable" }, 503);
  let answer;
  try {
    answer = await tex.threadsBackfill({ ledger: oneChatBackfillLedger(ledger, place.chat), chat: place.chat, workspaceId: String(opened.workspaceId), dryRun: body?.dryRun === true });
  } catch {
    return json({ error: "backfill_failed" }, 500);
  }
  const refused = typeof answer?.error === "string" && Object.hasOwn(REFUSALS, answer.error) ? answer.error : null;
  if (refused !== null) return json({ error: refused }, REFUSALS[refused]);
  const counts = answer?.counts;
  if (counts === null || typeof counts !== "object") return json({ error: "backfill_failed" }, 500);
  // Counts only, never a word: each a whole number, or the state's own word.
  const out = { state: typeof counts.state === "string" ? counts.state.slice(0, 20) : "unknown" };
  for (const key of ["turns", "written", "failed", "left"]) out[key] = Number.isSafeInteger(counts[key]) ? counts[key] : 0;
  return json(out);
}
