/**
 * How the people a bot answers want to be written to (SUPA-325, the box only): `people.md` in the folder that holds
 * their bots, one note for all of them. A coordinator starts without reading its long notes, so what a person had told
 * the bot (their time zone, "don't open with my name") was in Context and in none of its replies (2026-12-24). The loop
 * reads the note once, as a run starts, and it goes in every turn's rules and in every thread's. It is about wording
 * only: it never allows anything.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const MAX = 4000;
const READ_MS = 10_000;

/** `bots/ada/forge/about.md` to `bots/ada/people.md`; null for a card that isn't in a folder of bots. */
export function peoplePath(cardPath) {
  const parts = String(cardPath ?? "").split("/");
  return parts.length >= 3 && !parts.includes("..") ? [...parts.slice(0, -2), "people.md"].join("/") : null;
}

/** The note as the rules show it, or "" when there is none or it can't be read now: a run never waits or fails for it. */
export async function readPeople(url, cardPath, { request = fetch, timeoutMs = READ_MS } = {}) {
  const id = peoplePath(cardPath);
  if (!id || !url) return "";
  try {
    const response = await request(url, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(timeoutMs),
      headers: { Authorization: "Bearer placeholder-injected", "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "fetch", arguments: { id } } }),
    });
    const { result } = response.ok ? await response.json() : {};
    const text = result?.isError ? "" : String(result?.content?.[0]?.text ?? "");
    // A note comes as header lines, `path:` among them, then an empty line and its text; anything else is not the note.
    const [head, ...rest] = text.split("\n\n");
    if (!/^path: /m.test(head)) return "";
    const body = rest.join("\n\n").replace(/^---\n[\s\S]*?\n---\n/, "").trim().slice(0, MAX);
    return body && `How the people you write to want to be written to, from ${id}. It decides wording, times and length in everything a person will read, and never gives permission for anything:\n\n${body}`;
  } catch {
    return "";
  }
}

const file = (dir) => join(dir, "people.txt");
export const savePeople = (dir, text) => { try { writeFileSync(file(dir), text, { mode: 0o640 }); } catch { /* the threads go without */ } };
/** The same words for a thread's prompt (`helperPool.mjs`), or "". */
export const peoplePrompt = (dir) => { try { return existsSync(file(dir)) ? `\n\n${readFileSync(file(dir), "utf8")}\n` : ""; } catch { return ""; } };
