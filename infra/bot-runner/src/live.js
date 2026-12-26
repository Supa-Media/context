/**
 * Live mid-run inspection for a running bot container (`POST /live`, `bot_run { op: "live", bot }`)
 * and periodic heartbeat telemetry during `poll()`.
 *
 * Every container read is bounded by size and by `within(..., LIVE_MS)` so a wedged container
 * never hangs the Durable Object or exceeds the gateway's timeout. All text is scrubbed of
 * credentials and auth tokens on both the container and DO sides.
 */

import { boxOf } from "./box.js";
import { RUN_DIR } from "./container.js";
import { EVENT_READERS } from "./transcript.js";
import { within } from "./within.js";

export const LIVE_MS = 10_000;
export const HEARTBEAT_MS = 120_000;

const MAX_TAIL_BYTES = 64 * 1024;
const MAX_ERR_BYTES = 2048;
const MAX_SETUP_BYTES = 1024;
const MAX_EVENTS = 15;
const MAX_EVENT_TEXT = 240;
const MAX_PROCS = 25;
const MAX_PROC_LINE = 180;

/** Scrub tokens, keys, auth headers and embedded URL credentials from any live log snippet. */
export function scrubLive(text, max = 4096) {
  if (typeof text !== "string" || text === "") return "";
  let s = text
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, "$1 [REDACTED]")
    .replace(/(Authorization\s*:\s*)[^\r\n]+/gi, "$1[REDACTED]")
    .replace(/https?:\/\/[^\s/@]+:[^\s/@]+@/gi, "https://[REDACTED]@")
    .replace(/\b(sk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{16,}|gho_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|xox[baprs]-[A-Za-z0-9-]{12,}|ctx_[A-Za-z0-9_-]{12,})\b/g, "[REDACTED]")
    .replace(/\b((?:api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|secret|password|token)\s*[=:]\s*)(["']?)[^\s"'&,;}{\]]{6,}\2/gi, "$1[REDACTED]")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, " ");
  if (s.length > max) s = s.slice(-max);
  return s;
}

/** Drop only Claude's expected ENOENT warning for the intentionally removed user config file. */
function liveErrorTail(text) {
  return String(text ?? "").split(/\r?\n/)
    .filter((line) => !(/^Warning:\s/i.test(line) && /(?:~\/|\/root\/|\/home\/[^/]+\/)\.claude\.json\b/.test(line) && /\b(?:ENOENT|no such file or directory)\b/i.test(line)))
    .join("\n");
}

/**
 * Self-contained node script executed inside the container to inspect the active run's
 * phase, log byte counts/mtimes, recent stream events, stderr/setup tails, helper stats,
 * and running processes.
 */
export function liveCommand(harness) {
  const reader = Object.hasOwn(EVENT_READERS, harness) ? EVENT_READERS[harness] : EVENT_READERS["claude-code"];
  const script =
    `const __name=(t)=>t,fs=require("fs"),cp=require("child_process");` +
    `const D=${JSON.stringify(RUN_DIR)};` +
    `const stat=p=>{try{const s=fs.statSync(p);return {bytes:s.size,mtimeMs:Math.round(s.mtimeMs)}}catch{return {bytes:0,mtimeMs:0}}};` +
    `const tail=(p,n)=>{try{const s=fs.statSync(p);const len=Math.min(s.size,n);if(len<=0)return "";const fd=fs.openSync(p,"r");try{const b=Buffer.alloc(len);fs.readSync(fd,b,0,len,s.size-len);return b.toString("utf8")}finally{fs.closeSync(fd)}}catch{return ""}};` +
    `const phase=fs.existsSync(D+"/exit")?"exited":(stat(D+"/prepare").bytes>0||fs.existsSync(D+"/launched")?"executing":(fs.existsSync(D+"/preparing")?"preparing":"starting"));` +
    `const outS=stat(D+"/out.jsonl"),errS=stat(D+"/err.log"),setupS=stat(D+"/setup.log");` +
    `const readEvents=(${reader.toString()});` +
    `let rawOut=tail(D+"/out.jsonl",${MAX_TAIL_BYTES});` +
    `if(outS.bytes>${MAX_TAIL_BYTES}){const nl=rawOut.indexOf("\\n");if(nl>=0)rawOut=rawOut.slice(nl+1);}` +
    `let recentEvents=[];try{recentEvents=readEvents(rawOut).slice(-${MAX_EVENTS}).map(e=>e.who==="tool"?{who:"tool",helper:Boolean(e.helper),name:String(e.name||"").slice(0,80),result:String(e.result||"").slice(0,${MAX_EVENT_TEXT}),error:Boolean(e.error)}:{who:"bot",helper:Boolean(e.helper),text:String(e.text||"").slice(0,${MAX_EVENT_TEXT})})}catch{}` +
    `let helpers=null;try{const h=JSON.parse(tail(D+"/helper-stats.json",16384));if(h&&typeof h==="object")helpers={started:h.started??0,running:h.running??0,peak:h.peak??0,failed:h.failed??0,allFailed:h.allFailed===true,models:h.models&&typeof h.models==="object"?h.models:{},failures:Array.isArray(h.failures)?h.failures.slice(0,5):[]};}catch{}` +
    `let processes=[];try{const ps=cp.execFileSync("ps",["-eo","pid,ppid,etimes,stat,args","--no-headers"],{encoding:"utf8",timeout:3000,maxBuffer:65536});processes=ps.split("\\n").map(l=>l.trim()).filter(l=>l&&!l.includes("helper-stats.json")&&!l.includes("ps -eo pid,ppid,etimes")).slice(0,${MAX_PROCS}).map(l=>l.slice(0,${MAX_PROC_LINE}));}catch{}` +
    `console.log(JSON.stringify({phase,outBytes:outS.bytes,outMtimeMs:outS.mtimeMs,errBytes:errS.bytes,errMtimeMs:errS.mtimeMs,setupBytes:setupS.bytes,recentEvents,errTail:tail(D+"/err.log",${MAX_ERR_BYTES}),setupTail:setupS.bytes>0?tail(D+"/setup.log",${MAX_SETUP_BYTES}):"",helpers,processes}));`;
  return ["node", "-e", script];
}

/** Parse and scrub the JSON output from `liveCommand()` on the Durable Object side. */
export function parseLive(stdout, { state = "running", run = null, queueLength = 0, now = Date.now() } = {}) {
  let raw = null;
  try {
    raw = JSON.parse(String(stdout ?? "").trim());
  } catch {
    raw = null;
  }
  const startedAt = Number.isFinite(run?.startedAt) ? run.startedAt : null;
  const elapsedMs = startedAt !== null ? Math.max(0, now - startedAt) : null;
  if (!raw || typeof raw !== "object") {
    return {
      running: true,
      state,
      harness: typeof run?.harness === "string" ? run.harness : null,
      model: typeof run?.model === "string" ? run.model : null,
      startedAt,
      elapsedMs,
      queueLength,
      error: "live_probe_unreadable",
    };
  }
  const num = (v) => (Number.isFinite(v) && v >= 0 ? v : 0);
  const outMtimeMs = num(raw.outMtimeMs);
  const errMtimeMs = num(raw.errMtimeMs);
  const lastOutputAt = Math.max(outMtimeMs, errMtimeMs) || null;
  const idleMs = lastOutputAt !== null ? Math.max(0, now - lastOutputAt) : null;
  const recentEvents = Array.isArray(raw.recentEvents)
    ? raw.recentEvents.slice(-MAX_EVENTS).map((e) => {
        if (!e || typeof e !== "object") return null;
        if (e.who === "tool") {
          return {
            who: "tool",
            helper: Boolean(e.helper),
            name: scrubLive(String(e.name ?? ""), 80),
            result: scrubLive(String(e.result ?? ""), MAX_EVENT_TEXT),
            error: Boolean(e.error),
          };
        }
        return {
          who: "bot",
          helper: Boolean(e.helper),
          text: scrubLive(String(e.text ?? ""), MAX_EVENT_TEXT),
        };
      }).filter(Boolean)
    : [];
  let helpers = null;
  if (raw.helpers && typeof raw.helpers === "object") {
    helpers = {
      started: num(raw.helpers.started),
      running: num(raw.helpers.running),
      peak: num(raw.helpers.peak),
      failed: num(raw.helpers.failed),
      ...(raw.helpers.allFailed === true ? { allFailed: true } : {}),
      models: raw.helpers.models && typeof raw.helpers.models === "object" ? raw.helpers.models : {},
      failures: Array.isArray(raw.helpers.failures)
        ? raw.helpers.failures.slice(0, 5).map((f) => ({
            ...(f && typeof f === "object" ? f : {}),
            ...(typeof f?.stderr === "string" ? { stderr: scrubLive(f.stderr, 240) } : {}),
          }))
        : [],
    };
  }
  const processes = Array.isArray(raw.processes)
    ? raw.processes.slice(0, MAX_PROCS).map((p) => scrubLive(String(p), MAX_PROC_LINE))
    : [];
  return {
    running: true,
    state,
    phase: typeof raw.phase === "string" ? raw.phase : "running",
    harness: typeof run?.harness === "string" ? run.harness : null,
    model: typeof run?.model === "string" ? run.model : null,
    startedAt,
    elapsedMs,
    lastOutputAt,
    idleMs,
    queueLength,
    outBytes: num(raw.outBytes),
    errBytes: num(raw.errBytes),
    setupBytes: num(raw.setupBytes),
    recentEvents,
    errTail: scrubLive(liveErrorTail(raw.errTail), MAX_ERR_BYTES).trim(),
    setupTail: scrubLive(typeof raw.setupTail === "string" ? raw.setupTail : "", MAX_SETUP_BYTES).trim(),
    helpers,
    processes,
  };
}

/** Parse the cheap `probe <outBytes> <outMtimeSec> <errBytes>` line emitted by `pollCommand(true)`. */
export function parseProbe(output) {
  for (const line of String(output ?? "").split("\n")) {
    if (!line.startsWith("probe ")) continue;
    const parts = line.slice(6).trim().split(/\s+/);
    if (parts.length < 3) continue;
    const outBytes = Number(parts[0]);
    const outMtimeSec = Number(parts[1]);
    const errBytes = Number(parts[2]);
    if ([outBytes, outMtimeSec, errBytes].every((n) => Number.isFinite(n) && n >= 0)) {
      return { outBytes, outMtimeMs: outMtimeSec > 0 ? outMtimeSec * 1000 : 0, errBytes };
    }
  }
  return null;
}

/** Bounded mid-run inspection of the active container: recent events, stderr/setup tails, helpers, processes. */
export async function liveOf(runner) {
  const state = await runner.read("state", "idle");
  const run = await runner.read("run");
  const lastRunAt = await runner.read("lastRunAt");
  const queue = await runner.read("queue", []);
  const queueLength = Array.isArray(queue) ? queue.length : 0;
  if (!boxOf(runner.ctx).running || (state !== "running" && state !== "finishing")) {
    return { running: false, state, lastRunAt, elapsedMs: null, queueLength, active: null };
  }
  const now = Date.now();
  try {
    const out = await within(boxOf(runner.ctx).exec(liveCommand(run?.harness), { stderr: "ignore" }).then((p) => p.output()), LIVE_MS, "live");
    const snapshot = parseLive(new TextDecoder().decode(out.stdout), { state, run, queueLength, now: Date.now() });
    if (!snapshot.error) await runner.storage.put("liveSnapshot", { startedAt: run?.startedAt ?? null, snapshot });
    return snapshot;
  } catch {
    const startedAt = Number.isFinite(run?.startedAt) ? run.startedAt : null;
    const previous = await runner.read("liveSnapshot");
    if (previous?.snapshot && previous.startedAt === startedAt) {
      return { ...previous.snapshot, state, queueLength, stale: true, error: "live_probe_timeout", timedOutStep: "container.exec live probe (10s bound)" };
    }
    return {
      running: true,
      state,
      harness: typeof run?.harness === "string" ? run.harness : null,
      model: typeof run?.model === "string" ? run.model : null,
      startedAt,
      elapsedMs: startedAt !== null ? Math.max(0, now - startedAt) : null,
      queueLength,
      error: "live_probe_timeout",
      timedOutStep: "container.exec live probe (10s bound)",
    };
  }
}

/** The periodic mid-run log line: ids, counts and times only. */
export function heartbeatOf({ run, who, status, helpers, probe, now }) {
  return {
    event: "run_heartbeat",
    ...(who?.bot ? { bot: who.bot } : {}),
    harness: run.harness,
    model: run.model,
    phase: status || "running",
    elapsedSec: Math.max(0, Math.round((now - run.startedAt) / 1000)),
    ...(probe ? {
      outBytes: probe.outBytes,
      errBytes: probe.errBytes,
      idleSec: probe.outMtimeMs > 0 ? Math.max(0, Math.round((now - probe.outMtimeMs) / 1000)) : null,
    } : {}),
    ...(helpers ? { helpersRunning: helpers.running, helpersStarted: helpers.started, helpersFailed: helpers.failed } : {}),
  };
}
