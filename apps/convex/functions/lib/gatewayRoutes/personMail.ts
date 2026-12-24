/**
 * `POST /gateway/email/search` and `POST /gateway/email/read`: a person's
 * mail, read live from their own Gmail, for what their synced notes do not
 * hold (`functions/personMail.ts`,
 * `docs/decisions/communications/reading-mail.md`).
 *
 * Search body `{ accessToken, expectedWorkspaceId, query, limit?, address?, outsideSync? }`
 * answers `{ ok: true, results: [{ address, id, threadId, date, from, to, subject, snippet }],
 * mailboxes: [{ address, folder }], incomplete?, unanswered?, unansweredWhy?: [{ address, why }] }`,
 * `why` a fixed code (`gmailFailureCode`, `token_<reason>`).
 * With `outsideSync`, each mailbox is searched only before it was connected
 * and after its last pass, because the gateway has already searched the
 * notes for everything in between.
 *
 * Read body `{ accessToken, expectedWorkspaceId, address, id, attachment? }` answers
 * `{ ok: true, message: { address, id, threadId, date, from, to, subject, body, attachments } }`.
 * With `attachment` (1 for the message's first), the answer also carries that
 * attachment's bytes, `attachment: { filename, contentType, data }` (base64),
 * for the gateway to read its words: Gmail's own copy, so an attachment the
 * sync never stored can still be read. Over `MAX_ATTACHMENT_BYTES` is
 * `too_large`.
 *
 * Either answers `{ ok: false, refused }`. Nothing read here is stored or
 * logged: a log line carries an outcome and a count, never an address, a
 * subject or a word of a message.
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { hashToken } from "../crypto";
import { json, stringField } from "../gatewayAuth";
import {
  GmailApiError,
  LIVE_RETRY_MS,
  getAttachmentBytes,
  getMessageHeaders,
  getMessageOrNull,
  gmailMessageToEvent,
  headerValue,
  listMessageIds,
} from "../../../../mcp/src/communications/gmailSync.js";
import { timeoutFetch } from "../filesFns/forwardSyncSupport";

export const MAX_MAIL_QUERY = 500;
export const MAX_MAIL_RESULTS = 10;

/**
 * A check-in's new mail (asked with all: true, from tex_connectors email_new only): every inbox message since the last
 * check-in, not the 10 newest (bug 52a2ae, 2026-12-23: a first-time sender's email with a deadline sat below the 10
 * newest and no check-in ever saw it). Bounded so one read stays inside the gateway's 25 s: ids are listed page by
 * page, newest first, and at most this many messages' headers are read. more: true says older ones were left.
 */
export const MAX_ALL_MAIL_RESULTS = 150;
const ALL_MAIL_LIST_PAGES = 5;
const ALL_MAIL_HEADER_BATCH = 15;
const NEW_MAIL_QUERY = /^after:\d{1,12} in:inbox$/;
/** How much of one message's body a read returns. */
export const MAX_MAIL_BODY = 20_000;
/** The overlap kept at the sync's newer edge, for a message that landed just before a pass. */
const EDGE_OVERLAP_MS = 60 * 60 * 1000;
const MESSAGE_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** The most one attachment read carries back: the gateway reads files up to 10 MB (`tools/readFile.js`). */
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const MAX_ATTACHMENT_INDEX = 100;

type EventAttachment = { filename?: string; contentType?: string; size?: number; attachmentId?: string };

function base64(bytes: Uint8Array): string {
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  }
  return btoa(binary);
}

type Mailbox = {
  connectionId: Id<"googleConnections">;
  address: string;
  folder: string;
  syncedFrom: number;
  syncedThrough?: number;
  /** Shared with a group chat: every read of it is narrowed by this search (`lib/textGroupMail.ts`). */
  filter?: string;
  shared?: true;
  /** Also watched by group chats in these workspaces (`lib/textGroupLooks.ts`). */
  watchedIn?: string[];
};

/**
 * A query narrowed by a shared mailbox's search: Gmail reads the two side by
 * side as both. The query's own brackets go, so it can't close the share's
 * group and open one of its own beside it.
 */
export function withinShare(query: string, mailbox: Pick<Mailbox, "filter">): string {
  return mailbox.filter === undefined ? query : `(${mailbox.filter}) (${query.replace(/[(){}]/g, " ").trim()})`;
}

function log(fields: Record<string, string | number | boolean>): void {
  console.log(JSON.stringify({ event: "person_mail", ...fields }));
}

async function claim(ctx: ActionCtx, accessToken: string, expectedWorkspaceId: string, address: string | null, labChat: string | undefined) {
  return await ctx.runMutation(internal.functions.personMail.claimPersonMailRead, {
    hashedAccessToken: await hashToken(accessToken),
    expectedWorkspaceId,
    address,
    ...(labChat === undefined ? {} : { labChat }),
  });
}

/** A Lab test chat's group key (`labSandbox/chatRun.js`), or undefined; anything else is no key, and reads nothing shared. */
function labChatField(body: Record<string, unknown>): string | undefined {
  return typeof body.labChat === "string" ? body.labChat : undefined;
}

async function tokenFor(ctx: ActionCtx, mailbox: Mailbox): Promise<string | null> {
  const minted = await mintFor(ctx, mailbox);
  return "accessToken" in minted ? minted.accessToken : null;
}

/** A token for the mailbox, or the fixed code saying why there is none (`mintTokens.ts`). */
async function mintFor(ctx: ActionCtx, mailbox: Mailbox): Promise<{ accessToken: string } | { why: string }> {
  const outcome = await ctx.runAction(internal.functions.googleConnect.mintGoogleAccessTokenOutcome, { role: "agent" as const,
    connectionId: mailbox.connectionId,
  });
  if (outcome.kind === "minted") return { accessToken: outcome.accessToken };
  return { why: outcome.kind === "refused" ? `token_${outcome.why ?? "refused"}` : `token_${outcome.kind}` };
}

/**
 * Why Gmail gave no answer for one mailbox, as a fixed code the gateway turns
 * into words (`tools/emailRead.js`) and a log line may carry: Gmail's status
 * and its own reason word, a timeout, or an error by its class. Never a path,
 * an address or Google's message.
 */
export function gmailFailureCode(error: unknown): string {
  if (error instanceof GmailApiError) {
    const reason = typeof error.reason === "string" && /^[A-Za-z]{1,64}$/.test(error.reason) ? `_${error.reason}` : "";
    return `gmail_${error.status}${reason}`;
  }
  const name = error instanceof Error ? error.name : "";
  if (name === "TimeoutError" || name === "AbortError") return "timeout";
  return "error";
}

function addressField(body: Record<string, unknown>): string | null | undefined {
  if (body.address === undefined || body.address === null) return null;
  if (typeof body.address !== "string" || body.address.length > 254 || !body.address.includes("@")) return undefined;
  return body.address.trim().toLowerCase();
}

/**
 * The person's query, limited to the part of the mailbox the notes do not hold.
 *
 * Gmail's `{a b}` is "a or b", and `before:`/`after:` take seconds since the
 * epoch, so this asks for mail before the connection or after its last pass.
 * A mailbox no pass has read yet holds nothing in the notes, so it is
 * searched whole.
 */
export function outsideSyncQuery(query: string, mailbox: Pick<Mailbox, "syncedFrom" | "syncedThrough">): string {
  if (mailbox.syncedThrough === undefined) return query;
  const before = Math.floor(mailbox.syncedFrom / 1000);
  const after = Math.floor((mailbox.syncedThrough - EDGE_OVERLAP_MS) / 1000);
  return `(${query}) {before:${before} after:${after}}`;
}

/** Gmail's snippet is HTML-escaped text. */
function unescapeSnippet(text: unknown): string {
  return String(text ?? "")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function dateOf(message: { internalDate?: unknown }): string {
  const at = Number(message?.internalDate);
  return Number.isFinite(at) ? new Date(at).toISOString() : "";
}

export async function gatewayPersonMailSearchHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const accessToken = stringField(body, "accessToken");
  const expected = stringField(body, "expectedWorkspaceId");
  const query = typeof body.query === "string" ? body.query.trim() : "";
  const address = addressField(body);
  const limit = Number.isInteger(body.limit) ? Math.min(Math.max(body.limit as number, 1), MAX_MAIL_RESULTS) : MAX_MAIL_RESULTS;
  const all = body.all === true && NEW_MAIL_QUERY.test(query);
  if (accessToken === null || expected === null) return json({ ok: false, refused: "not_allowed" });
  if (query === "" || query.length > MAX_MAIL_QUERY || address === undefined) return json({ ok: false, refused: "invalid" });

  const claimed = await claim(ctx, accessToken, expected, address, labChatField(body));
  if (!claimed.ok) {
    log({ route: "search", outcome: "refused", reason: claimed.refused });
    return json({
      ok: false,
      refused: claimed.refused,
      ...("mailboxes" in claimed && claimed.mailboxes ? { mailboxes: claimed.mailboxes } : {}),
      ...("reconnect" in claimed && claimed.reconnect ? { reconnect: claimed.reconnect } : {}),
      ...("aiAccess" in claimed && claimed.aiAccess ? { aiAccess: claimed.aiAccess } : {}),
    });
  }
  // Every mailbox is searched, each for its share of the results, and the
  // answers are taken in turn: filling the limit from the first mailbox left
  // a person's other Gmails unsearched (2026-10-20).
  const share = Math.ceil(limit / Math.max(claimed.mailboxes.length, 1));
  // Mailboxes at once, and a mailbox's headers at once, each with one short
  // retry: a person is waiting, and the gateway gives up on the whole search
  // at its timeout. A mailbox that fails is named, and its notes answer.
  const unanswered: string[] = [];
  // Why each of them gave nothing, so the person hears a mailbox that keeps
  // failing named as broken, not "did not answer just now" (2026-11-14: one
  // Gmail failed every search for an afternoon and Tex said it could only
  // reach another one).
  const why: Record<string, string> = {};
  const leftOut = new Set<string>();
  const perMailbox: Array<Array<Record<string, string>>> = await Promise.all(
    claimed.mailboxes.map(async (mailbox: Mailbox): Promise<Array<Record<string, string>>> => {
      const minted = await mintFor(ctx, mailbox);
      if (!("accessToken" in minted)) {
        unanswered.push(mailbox.address);
        why[mailbox.address] = minted.why;
        log({ route: "search", outcome: "no_token", reason: minted.why });
        return [];
      }
      const token = minted.accessToken;
      try {
        const own = body.outsideSync === true && mailbox.shared !== true ? outsideSyncQuery(query, mailbox) : query;
        const q = withinShare(own, mailbox);
        const live = { fetchImpl: timeoutFetch, accessToken: token, delaysMs: LIVE_RETRY_MS };
        let ids: string[];
        let left = false;
        if (all) {
          ids = [];
          let pageToken: string | undefined;
          for (let page = 0; page < ALL_MAIL_LIST_PAGES; page += 1) {
            const listed = await listMessageIds({ ...live, query: q, pageToken, maxResults: 100 });
            ids.push(...listed.ids);
            pageToken = listed.nextPageToken ?? undefined;
            if (!pageToken) break;
          }
          if (pageToken || ids.length > MAX_ALL_MAIL_RESULTS) left = true;
          ids = ids.slice(0, MAX_ALL_MAIL_RESULTS);
        } else {
          ({ ids } = await listMessageIds({ ...live, query: q, pageToken: undefined, maxResults: share }));
        }
        const messages: Array<Awaited<ReturnType<typeof getMessageHeaders>> | null> = [];
        const step = all ? ALL_MAIL_HEADER_BATCH : Math.max(ids.length, 1);
        for (let at = 0; at < ids.length; at += step) {
          const batch = ids.slice(at, at + step);
          messages.push(
            ...(await Promise.all(
              batch.map((id: string) =>
                getMessageHeaders({ ...live, id }).catch((error: unknown) => {
                  if (error instanceof GmailApiError && error.status === 404) return null;
                  throw error;
                }),
              ),
            )),
          );
        }
        if (left) leftOut.add(mailbox.address);
        return messages.flatMap((message, at) => {
          if (message === null) return [];
          const headers = message?.payload?.headers ?? [];
          return [
            {
              address: mailbox.address,
              id: String(message.id ?? ids[at]),
              threadId: String(message.threadId ?? ""),
              date: dateOf(message),
              from: headerValue(headers, "From"),
              to: headerValue(headers, "To"),
              subject: headerValue(headers, "Subject"),
              snippet: unescapeSnippet(message.snippet),
            },
          ];
        });
      } catch (error) {
        unanswered.push(mailbox.address);
        why[mailbox.address] = gmailFailureCode(error);
        log({ route: "search", outcome: "gmail_error", status: error instanceof GmailApiError ? error.status : 0, reason: why[mailbox.address]! });
        return [];
      }
    }),
  );
  const results: Array<Record<string, string>> = [];
  if (all) {
    // Every mailbox's new mail, newest first across mailboxes, at most MAX_ALL_MAIL_RESULTS in all.
    const every = perMailbox.flat().sort((a, b) => (Date.parse(b.date || "") || 0) - (Date.parse(a.date || "") || 0));
    results.push(...every.slice(0, MAX_ALL_MAIL_RESULTS));
    if (every.length > MAX_ALL_MAIL_RESULTS) leftOut.add("*");
  } else {
    for (let turn = 0; results.length < limit && perMailbox.some((found) => turn < found.length); turn += 1) {
      for (const found of perMailbox) if (turn < found.length && results.length < limit) results.push(found[turn]!);
    }
  }
  log({ route: "search", outcome: "ok", results: results.length, mailboxes: claimed.mailboxes.length, failed: unanswered.length });
  // Each mailbox's folder, where its synced day notes are: the gateway reads
  // them for a mailbox Gmail did not answer for.
  const mailboxes = claimed.mailboxes.map(({ address, folder, watchedIn }: Mailbox) => ({ address, folder, ...(watchedIn ? { watchedIn } : {}) }));
  return json({
    ok: true,
    results,
    mailboxes,
    ...(all && leftOut.size > 0 ? { more: true } : {}),
    ...(unanswered.length > 0 ? { incomplete: true, unanswered, unansweredWhy: unanswered.map((address) => ({ address, why: why[address] ?? "error" })) } : {}),
    ...(claimed.reconnect.length > 0 ? { reconnect: claimed.reconnect } : {}),
    ...("aiAccess" in claimed && claimed.aiAccess ? { aiAccess: claimed.aiAccess } : {}),
  });
}

export async function gatewayPersonMailReadHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const accessToken = stringField(body, "accessToken");
  const expected = stringField(body, "expectedWorkspaceId");
  const address = addressField(body);
  const id = typeof body.id === "string" ? body.id : "";
  const wanted = body.attachment;
  if (accessToken === null || expected === null) return json({ ok: false, refused: "not_allowed" });
  if (!address || !MESSAGE_ID.test(id)) return json({ ok: false, refused: "invalid" });
  if (wanted !== undefined && (!Number.isInteger(wanted) || (wanted as number) < 1 || (wanted as number) > MAX_ATTACHMENT_INDEX)) {
    return json({ ok: false, refused: "invalid" });
  }

  const claimed = await claim(ctx, accessToken, expected, address, labChatField(body));
  if (!claimed.ok) {
    log({ route: "read", outcome: "refused", reason: claimed.refused });
    return json({ ok: false, refused: claimed.refused });
  }
  const mailbox: Mailbox = claimed.mailboxes[0]!;
  const token = await tokenFor(ctx, mailbox);
  if (token === null) return json({ ok: false, refused: "unavailable" });
  let message;
  try {
    message = await getMessageOrNull({ fetchImpl: timeoutFetch, accessToken: token, id, delaysMs: LIVE_RETRY_MS });
  } catch (error) {
    log({ route: "read", outcome: "gmail_error", status: error instanceof GmailApiError ? error.status : 0 });
    return json({ ok: false, refused: "unavailable" });
  }
  if (message === null) return json({ ok: false, refused: "not_found" });
  // A shared mailbox opens only a message its share's search finds: asked of Gmail by the message's own id.
  if (mailbox.filter !== undefined && !(await insideShare(token, mailbox, message))) return json({ ok: false, refused: "not_found" });
  const event = gmailMessageToEvent(message, { mailboxSlug: "live" });
  const format = (entry: { name?: string; address?: string }) =>
    entry?.name ? `${entry.name} <${entry.address ?? ""}>` : (entry?.address ?? "");
  const attachments: EventAttachment[] = event.attachments ?? [];
  let attachment: { filename: string; contentType: string; data: string } | undefined;
  if (wanted !== undefined) {
    const chosen = attachments[(wanted as number) - 1];
    if (!chosen?.attachmentId) return json({ ok: false, refused: "not_found" });
    if (Number.isFinite(chosen.size) && (chosen.size as number) > MAX_ATTACHMENT_BYTES) return json({ ok: false, refused: "too_large" });
    let bytes: Uint8Array;
    try {
      bytes = await getAttachmentBytes({ fetchImpl: timeoutFetch, accessToken: token, messageId: id, attachmentId: chosen.attachmentId, delaysMs: LIVE_RETRY_MS });
    } catch (error) {
      log({ route: "attachment", outcome: "gmail_error", status: error instanceof GmailApiError ? error.status : 0 });
      return json({ ok: false, refused: error instanceof GmailApiError && error.status === 404 ? "not_found" : "unavailable" });
    }
    if (bytes.length > MAX_ATTACHMENT_BYTES) return json({ ok: false, refused: "too_large" });
    attachment = { filename: chosen.filename ?? "attachment", contentType: chosen.contentType ?? "", data: base64(bytes) };
  }
  log({ route: attachment ? "attachment" : "read", outcome: "ok" });
  return json({
    ok: true,
    ...(attachment ? { attachment } : {}),
    message: {
      address: mailbox.address,
      id: event.messageId,
      threadId: event.threadId,
      date: event.sentAt,
      from: format(event.from),
      to: (event.to ?? []).map(format).join(", "),
      subject: event.subject,
      body: String(event.body ?? "").slice(0, MAX_MAIL_BODY),
      truncated: String(event.body ?? "").length > MAX_MAIL_BODY,
      attachments: attachments.map((attachment) => ({
        filename: attachment.filename,
        contentType: attachment.contentType,
        ...(Number.isFinite(attachment.size) ? { size: attachment.size } : {}),
      })),
    },
  });
}

/** Whether a message is one its shared mailbox's search finds, by the Message-ID it carries. */
async function insideShare(token: string, mailbox: Mailbox, message: { id?: unknown; payload?: { headers?: unknown } }): Promise<boolean> {
  const headers = (message.payload?.headers ?? []) as Array<{ name?: string; value?: string }>;
  const messageId = headerValue(headers, "Message-ID").trim().replace(/^<|>$/g, "");
  if (messageId === "" || /[\s"()]/.test(messageId)) return false;
  try {
    const live = { fetchImpl: timeoutFetch, accessToken: token, delaysMs: LIVE_RETRY_MS };
    const { ids } = await listMessageIds({ ...live, query: withinShare(`rfc822msgid:${messageId}`, mailbox), pageToken: undefined, maxResults: 5 });
    return ids.includes(String(message.id));
  } catch {
    return false;
  }
}
