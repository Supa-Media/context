/**
 * `search` with `args { mail: true }`: the messages holding some words, in agent mail this reader may see, newest first
 * (SUPA-292). Each hit names its note and its thread, so the next step is that thread (`fetch <note> { mail: "t_…" }`),
 * not the note. `from:<name>` and `to:<name>` narrow it. Off the mail rows where they are on, a page at a time; else
 * off the note index the Mail page searched before (`workspaceStore/mailIndex.js`), its newest hits only.
 */

import { canSee } from "../../privacy/engine.js";
import { askMailRows } from "../../mail/rowsRead.js";
import { objectReader } from "../../store/objectLookup.js";
import { toolError, toolText } from "../results.js";

const MAX_QUERY = 200;
const SHOWN = 50;
const oneLine = (text) => String(text ?? "").replace(/\s+/g, " ").trim();

function answerOf(query, lines, next) {
  if (lines.length === 0) return toolText(`(no mail matches ${JSON.stringify(query)})`);
  return toolText(`Mail matching ${JSON.stringify(query)}, newest first. Read a thread with fetch <note> { mail: "<its id>" }:\n\n${lines.join("\n")}${next ? `\n\nmore: pass cursor: ${JSON.stringify(next)}` : ""}`);
}

export async function toolSearchMail(store, scope, rules, overrides, args) {
  const query = typeof args.query === "string" ? args.query.trim() : "";
  if (query === "" || query.length > MAX_QUERY || query.includes("\0")) return toolError(`mail search takes a query of 1 to ${MAX_QUERY} characters: words, from:<name> or to:<name>`);
  const held = store.objectReading?.names;
  const names = held === undefined || held === null || held instanceof Set ? held : new Set(held);
  const { answer, refused } = await askMailRows(store, store.actor, { ask: "search", q: query, next: args.cursor }, { scope, rules, overrides, names });
  if (answer !== undefined) {
    return answerOf(query, answer.hits.map((hit) => `- ${new Date(hit.at).toISOString()} ${hit.from} in ${hit.note} [${hit.thread.slice(hit.thread.lastIndexOf(":") + 1)}]${hit.topic ? ` ${hit.topic}` : ""}: ${hit.snippet}`), answer.next);
  }
  if (refused === "invalid" || args.cursor !== undefined) return toolError("that cursor is no longer good here: search again without it");
  if (refused !== "not_served") return toolError("mail can't be searched this second: try again in a few seconds");
  const reader = objectReader(store.objectReading ?? {});
  const found = typeof reader?.client.facts === "function" ? await reader.client.facts({ ask: "mail", q: query, ...reader.judged }).catch(() => null) : null;
  if (found?.served !== true || reader.settledBehind(found) || !Array.isArray(found.hits)) return toolError("this workspace's mail can't be searched right now: search the notes instead, without mail");
  const hits = found.hits.filter((hit) => typeof hit?.path === "string" && canSee(hit.path, scope, rules, overrides, names)).slice(0, SHOWN);
  return answerOf(query, hits.map((hit) => `- ${hit.at} ${hit.from} in ${hit.path}: ${oneLine(hit.text).slice(0, 200)}`), null);
}
