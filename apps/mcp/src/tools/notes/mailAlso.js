/**
 * One ask owed by several positions (SUPA-234, `@supa projects/organization-and-authority/position-messaging/brief.md`,
 * "Group and inbox behavior": Engineering and QA each owe an answer to one line).
 *
 *     write { action: "mail", path: "projects/launch/mail.md", args: { to: "role:engineering", also: ["role:qa"], kind: "ask", topic, text } }
 *
 * The line is stored once, to its first position, and names the others after its topic (`[also: role:pos-5]`,
 * `mail.cjs` `alsoOf`). The workspace opens an entry, a reference and an obligation for each position and wakes each
 * one's handler (`workspaceStore/positionMail.js` `indexPositionLine`), so each answers, and settles, its own ask only.
 *
 * Every name is read from the live chart as `to` is (`mailRoleTo.js`), under the sender's own grant. A position
 * conversation (`inbox/mail/direct/pos-A--pos-B.md`) is between its two positions only, so it takes no `also`.
 */
import mail from "../../../../../packages/shared/src/mail.cjs";
import { roleRecipient } from "./mailRoleTo.js";

const { MAX_ALSO, mailName } = mail;
const DIRECT = /^(?:inbox\/mail\/direct|mail\/direct)(?:\/|$)/;
const REF = /^r_[a-z2-7]{20}$/;

/** `{args}` with `mail.also` as a list of `role:` addresses (or left out), or `{error}` with the fix. */
export function alsoOfRequest(args) {
  const request = args?.mail;
  if (!request || typeof request !== "object" || Array.isArray(request) || request.also === undefined || request.also === null) return { args };
  const given = typeof request.also === "string" ? [request.also] : request.also;
  if (!Array.isArray(given) || given.some((each) => typeof each !== "string" || !/^\s*role\s*:\s*\S/i.test(each))) {
    return { error: 'mail.also lists the other positions that owe this line, each "role:<pos-N or slug>"' };
  }
  const also = [...new Set(given.map((each) => `role:${each.trim().replace(/^role\s*:\s*/i, "").toLowerCase()}`))];
  if (also.length === 0) return { args: { ...args, mail: { ...request, also: undefined } } };
  if (also.length > MAX_ALSO) return { error: `mail.also names at most ${MAX_ALSO} positions besides to` };
  if (request.join !== undefined || typeof request.text !== "string") return { error: "mail.also goes with text, on a line you send" };
  if (typeof request.reply_to === "string" && REF.test(request.reply_to)) {
    return { error: "mail.also opens asks for more positions; a reply by reference answers one ask. Send the reply without also, or start a new line" };
  }
  if (typeof args.path === "string" && DIRECT.test(args.path.trim())) {
    return { error: "a position conversation (inbox/mail/direct) is between two positions: to ask several, write in the project's mail.md (to: \"project:<id>\" or its path) with to and also" };
  }
  return { args: { ...args, mail: { ...request, also } } };
}

/**
 * The other positions as the line stores them (`role:pos-N`, not `to` itself, no repeat), each resolved from the live
 * chart; `{also: []}` when none are named, `{error}` when one is no position this sender may reach.
 */
export async function resolveAlso(store, also, { to, names = [], folder = false, silent = false } = {}) {
  if (!Array.isArray(also) || also.length === 0) return { also: [] };
  if (silent) return { error: "mail.also goes with a note, an ask or an interrupt" };
  if (typeof to !== "string" || !to.startsWith("role:")) return { error: 'mail.also goes with a line to a position: pass to: "role:<position>" as well' };
  const out = [];
  for (const raw of also) {
    const resolved = await roleRecipient(store, raw, mailName(raw.slice(5)), names, folder);
    if (resolved?.error) return { error: `${raw}: ${resolved.error}` };
    if (!resolved?.position || typeof resolved.mail !== "string" || !resolved.mail.startsWith("role:")) {
      return { error: `refused: ${raw} is no position in the org chart; mail.also names positions only` };
    }
    if (resolved.mail !== to && !out.includes(resolved.mail)) out.push(resolved.mail);
  }
  return { also: out };
}
