/**
 * `tex_chat_home` `do: "mail"`: A GROUP CHAT'S OWN MAIL, NEWEST FIRST (the owner, 2026-11-08: each chat has its own
 * address, `group-<words>@`, and its mail is filed as notes in its home, `<home>/email/`;
 * `apps/convex/functions/lib/groupMailIngest.ts`, `infra/email-worker/src/note.ts`).
 *
 * A check-in or a turn asked "anything new in our mail?" used to search notes for the chat's address, or Gmail syntax,
 * and find nothing: a filed email's note names its sender and subject only in its front matter, and a listing gives
 * paths alone (`projects/tex-quality/context-tools-audit-2026-11-29.md`, cause 4). This answers the chat's mail as
 * mail: each email's path, sender, subject and when it was sent, newest first, optionally only since a time.
 *
 * What holds it: it runs only on the home `texChatHome.js` opens from the grant's own door, and every listing and read
 * is a tool call on the home's session (`callTool`), so the seal and the home's rules decide each one exactly as a
 * model's own `list_notes` and `read_note` there would. It reads only paths under the home's own `email/` folder.
 */

import { toolError } from "./results.js";

/** Emails answered by default, and at most. */
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 25;
/** The most emails whose front matter one call reads, and how many at once. */
const MAX_READS = 60;
const BATCH = 8;
/** A filed email's front matter fits in its first lines (`note.ts` writes about twenty). */
const FRONT_LINES = "1-30";

const textOf = (result) => (Array.isArray(result?.content) ? result.content.filter((part) => part?.type === "text").map((part) => part.text).join("\n") : "");
const ok = (data) => ({ content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data });

/** `since` as epoch ms: an ISO time or a date; null for none, NaN for one that isn't a time. */
function sinceOf(value) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") return Number.NaN;
  return Date.parse(value);
}

/** One front-matter field `note.ts` wrote as a JSON string (`yamlString`), or "". */
function field(text, name) {
  const match = new RegExp(`^${name}:\\s*(.+)$`, "m").exec(text);
  if (!match) return "";
  try {
    const value = JSON.parse(match[1].trim());
    return typeof value === "string" ? value.slice(0, 300) : "";
  } catch {
    return match[1].trim().replace(/^["']|["']$/g, "").slice(0, 300);
  }
}

/** The note paths a `list_notes` answer names (`path (N bytes)` a line), inside `folder` only. */
function listedPaths(text, folder) {
  return text
    .split("\n")
    .map((line) => /^(.+?\.md) \(\d+ bytes\)$/.exec(line.trim())?.[1])
    .filter((path) => typeof path === "string" && path.startsWith(folder) && !path.slice(folder.length).includes("/"));
}

/** When the email was sent, from its front matter, as ms; else when it was filed. */
function sentAt(front, uploaded) {
  const sent = Date.parse(field(front, "source-created-at"));
  if (Number.isFinite(sent)) return sent;
  const filed = Date.parse(field(front, "captured-at") || field(front, "created"));
  return Number.isFinite(filed) ? filed : Number.isFinite(uploaded) ? uploaded : null;
}

/**
 * The chat's mail in `home`: `{ folder, total, shown, mail: [{ path, from, subject, sent_at }] }`, newest first.
 * `args.since` keeps only mail sent after it; `args.limit` how many (at most 25).
 */
export async function chatMail(home, args, callTool) {
  const since = sinceOf(args?.since);
  if (Number.isNaN(since)) return toolError("tex_chat_home mail: since must be a time, like 2026-11-29T14:00:00Z.");
  const limit = Number.isSafeInteger(args?.limit) && args.limit > 0 ? Math.min(args.limit, MAX_LIMIT) : DEFAULT_LIMIT;
  const folder = `${home.folder.replace(/\/+$/, "")}/email/`;
  const listed = await callTool({ name: "list_notes", arguments: { prefix: folder } }, home.store, home.session);
  if (listed?.isError === true) return listed;
  const paths = listedPaths(textOf(listed), folder);
  // Newest filed first where the store says when, so the reads below go to the mail a check-in wants.
  const uploadedAt = new Map();
  if (typeof home.store.list === "function") {
    try {
      const page = await home.store.list({ prefix: folder, limit: 1000 });
      for (const object of page?.objects ?? []) {
        const at = object?.uploaded instanceof Date ? object.uploaded.getTime() : Date.parse(object?.uploaded ?? "");
        if (Number.isFinite(at)) uploadedAt.set(object.key, at);
      }
    } catch {
      // No times: every email is read below, up to the cap.
    }
  }
  const candidates = [...paths].sort((a, b) => (uploadedAt.get(b) ?? 0) - (uploadedAt.get(a) ?? 0)).slice(0, MAX_READS);
  const read = [];
  for (let start = 0; start < candidates.length; start += BATCH) {
    const batch = candidates.slice(start, start + BATCH);
    read.push(
      ...(await Promise.all(
        batch.map(async (path) => {
          const answer = await callTool({ name: "read_note", arguments: { path, lines: FRONT_LINES } }, home.store, home.session);
          if (answer?.isError === true) return null;
          const front = textOf(answer);
          const at = sentAt(front, uploadedAt.get(path));
          return { path, from: field(front, "sender"), subject: field(front, "subject"), at };
        }),
      )),
    );
  }
  const kept = read.filter((entry) => entry !== null && (since === null || (entry.at !== null && entry.at > since)));
  kept.sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  const mail = kept.slice(0, limit).map(({ path, from, subject, at }) => ({ path, from, subject, sent_at: at === null ? null : new Date(at).toISOString() }));
  return ok({ folder, total: kept.length, shown: mail.length, ...(paths.length > MAX_READS ? { looked_at: MAX_READS, filed: paths.length } : {}), mail });
}
