// One Durable Object per box. Only numeric windows and opaque, run-local scope identifiers persist.
// A changed launch replaces the whole set, so a late answer cannot stop its replacement.
import { nextWindow } from "../../../packages/shared/src/cacheWindow.cjs";
import { within } from "./within.js";
import { counting, workOf, WORK_HEADER } from "./answerCount.js";

const KEY = "boxCache";
const PREFIX = KEY + ":";
const enabled = count => !!count?.agentCacheFloor;

export async function openCache(storage, count) {
  try {
    await within(resetCache(storage, count), 3000);
  } catch {
    console.log(JSON.stringify({ event: "box_cache_unavailable", bot: count?.bot }));
  }
}

async function resetCache(storage, count) {
  const previous = await storage.get(KEY);
  if (previous?.run === count?.run || (!previous && !enabled(count))) return;
  // Publish the generation fence before retiring old per-agent rows. Opening is serialized by the runner.
  if (enabled(count)) await storage.put(KEY, { run: count.run, floor: count.agentCacheFloor });
  else await storage.delete(KEY);
  if (previous) {
    const prefix = PREFIX + previous.run + ":";
    for (;;) {
      const keys = [...(await storage.list({ prefix, limit: 100 })).keys()];
      if (keys.length) await storage.delete(keys);
      if (keys.length < 100) break;
    }
  }
}

export function cacheStep(storage, { run, scope, tokens }) {
  return storage.transaction(async txn => {
    const state = await txn.get(KEY);
    if (state?.run !== run) return null;
    const key = PREFIX + run + ":" + scope;
    const previous = await txn.get(key);
    if (previous?.cacheStop || !tokens) return previous?.cacheStop ?? null;
    const patch = nextWindow(previous?.cacheWindow, tokens, state.floor);
    if (!patch) return null;
    await txn.put(key, patch);
    return patch.cacheStop ?? null;
  });
}

// Codex sends its own conversation identifier, not Claude's work header. Never persist the raw value.
async function scopeOf(request, count, codex) {
  if (!codex) {
    const header = request.headers.get(WORK_HEADER);
    const work = workOf(header, count);
    // A standalone coordinator has no header. Unidentified helpers must not stop one another.
    if (work.run === count.run && (header !== null || count.part === "helper")) return null;
    return work.run;
  }
  const id = ["thread-id", "session_id", "session-id", "conversation_id"].map(k => request.headers.get(k)).find(Boolean);
  if (!id) return null;
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(count.run + ":" + id));
  return "codex-" + [...new Uint8Array(hash).slice(0, 16)].map(n => n.toString(16).padStart(2, "0")).join("");
}

export async function guarded(request, { count, codexAccount }, box, send, reporting) {
  if (!count) return send();
  const header = request.headers.get(WORK_HEADER);
  const cacheOnly = !!codexAccount;
  let observe;
  if (enabled(count) && request.method === "POST") {
    const scope = await scopeOf(request, count, cacheOnly);
    if (!scope) return cacheOnly ? send() : counting(await send(), { ...reporting, count, header });
    const name = (count.part === "helper" ? "tex:" : "") + count.workspaceId + ":" + count.bot;
    const step = async tokens => within(box(name).cacheStep({ run: count.run, scope, tokens }), 3000);
    const stop = await step().catch(() => {
      reporting.log?.({ event: "box_cache_unavailable", bot: count.bot });
      return null;
    });
    if (stop) return Response.json({ type: "error", error: { type: "permission_error",
      message: "box_cache_stop: Low prompt cache use. This agent stopped after " + stop.calls + " calls (" + stop.percent + "% cached in the last ten). Resume saved work in a smaller context." } }, { status: 403 });
    observe = async tokens => {
      const stopped = await step(tokens);
      if (stopped) reporting.log?.({ event: "box_cache_stop", bot: count.bot, part: workOf(header, count).part, ...stopped });
    };
  }
  if (cacheOnly && !observe) return send();
  return counting(await send(), { ...reporting, count, header, observe, cacheOnly });
}
