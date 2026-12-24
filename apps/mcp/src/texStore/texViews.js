/**
 * VIEWS OF A CHAT THAT TEX'S OWN CODE RENDERS: asked of Tex's Worker over the gateway's `TEXTING` binding
 * (Tex's Worker, its routine due code, `TexRoutines.pageSees`, `.recentTurns`;
 * `docs/decisions/texting-assistant/tex-service.md`).
 *
 * The rendering is Tex's code and its model wording, so it runs there, never here. What Tex is handed is one
 * function, `read(chat, options)`, passed over the binding as an RPC stub: a read of the one chat the gateway
 * already decided the caller may see (the Tex page's `page.js` checks; a report's own person), answering a read of
 * any other chat with nothing. No token, no store and no write reach Tex this way, so the check stays where it
 * was made, and a named entrypoint has no public URL, so nothing outside this account can make the call.
 *
 * Without the binding (a test that gives none, a deployment without Tex's Worker) the views are empty.
 */

import { withoutCaptures } from "./capturedPrompt.js";

/** One chat's ledger read, and only that chat's, without the prompt words a developer's turn keeps. */
export function oneChatRead(ledger, chat) {
  return async (asked, options) => {
    if (asked !== chat || typeof ledger?.read !== "function") return { entries: [] };
    const given = options && typeof options === "object" && !Array.isArray(options) ? options : {};
    return withoutCaptures(await ledger.read(chat, given));
  };
}

const texting = (env, method) => (typeof env?.TEXTING?.[method] === "function" ? env.TEXTING : null);

/** The Tex page's "What Tex sees" for `chat` of `ledger`: `{settings, text}`, or an empty view without Tex's Worker. */
export async function texSees(env, ledger, chat, { timeZone = "UTC", now = Date.now() } = {}) {
  const tex = texting(env, "pageSees");
  if (tex === null) return { settings: null, text: "" };
  return await tex.pageSees({ read: oneChatRead(ledger, chat), chat, timeZone, now });
}

/** The person's newest `turns` texts with Tex, as `{role, text}`, from their own chat's ledger; empty without one. */
export async function texRecentTurns(env, ledger, chat, turns) {
  const tex = texting(env, "recentTurns");
  if (tex === null || ledger === null || ledger === undefined) return [];
  const answer = await tex.recentTurns({ read: oneChatRead(ledger, chat), turns });
  return Array.isArray(answer?.turns) ? answer.turns.filter((turn) => typeof turn?.text === "string" && (turn.role === "user" || turn.role === "assistant")) : [];
}
