// One Durable Object per box. Only numeric windows and opaque, run-local scope identifiers persist.
// A changed launch replaces the whole set, so a late answer cannot stop its replacement.
import { nextWindow } from "../../../packages/shared/src/cacheWindow.cjs";
import { counting, workOf, WORK_HEADER } from "./answerCount.js";

const KEY = "boxCache";
const enabled = count => !!count?.agentCacheFloor;

export async function openCache(storage, count) {
  if (enabled(count)) await storage.put(KEY, { run: count.run, floor: count.agentCacheFloor, scopes: {} });
}

export function cacheStep(storage, { run, scope, tokens }) {
  return storage.transaction(async txn => {
    const state = await txn.get(KEY);
    if (state?.run !== run) return null;
    const previous = state.scopes[scope];
    if (previous?.cacheStop || !tokens) return previous?.cacheStop ?? null;
    const patch = nextWindow(previous?.cacheWindow, tokens, state.floor);
    if (!patch) return null;
    // Bound the per-box row even for malformed clients sending a different thread on every call.
    if (!previous && Object.keys(state.scopes).length >= 192) return null;
    state.scopes[scope] = patch;
    await txn.put(KEY, state);
    return patch.cacheStop ?? null;
  });
}

// Codex sends its own conversation identifier, not Claude's work header. Never persist the raw value.
async function scopeOf(request, count, codex) {
  if (!codex) return workOf(request.headers.get(WORK_HEADER), count).run;
  const id = ["thread-id", "session_id", "session-id", "conversation_id"].map(k => request.headers.get(k)).find(Boolean);
  if (!id) return count.run;
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(count.run + ":" + id));
  return "codex-" + [...new Uint8Array(hash).slice(0, 16)].map(n => n.toString(16).padStart(2, "0")).join("");
}

export async function guarded(request, { count, codexAccount }, box, send, reporting) {
  if (!count) return send();
  const header = request.headers.get(WORK_HEADER);
  const cacheOnly = !!codexAccount;
  let observe;
  if (enabled(count) && request.method === "POST") {
    const runner = box((count.part === "helper" ? "tex:" : "") + count.workspaceId + ":" + count.bot);
    const scope = await scopeOf(request, count, cacheOnly);
    const step = tokens => runner.cacheStep({ run: count.run, scope, tokens });
    const stop = await step();
    if (stop) return Response.json({ type: "error", error: { type: "permission_error",
      message: "Low prompt cache use. This agent stopped after " + stop.calls + " calls (" + stop.percent + "% cached in the last ten). Resume saved work in a smaller context." } }, { status: 403 });
    observe = async tokens => {
      const stopped = await step(tokens);
      if (stopped) reporting.log?.({ event: "box_cache_stop", bot: count.bot, part: workOf(header, count).part, ...stopped });
    };
  }
  if (cacheOnly && !observe) return send();
  return counting(await send(), { ...reporting, count, header, observe, cacheOnly });
}
