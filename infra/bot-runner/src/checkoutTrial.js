import policy from "./helperWorktrees.cjs";
import { within } from "./within.js";

// A separately authorized run with a new card marker. A failure or a zero launch
// counter is never authorization. Keep the original deadline and the prior record.
const APPROVED = Date.UTC(2026, 11, 29, 19, 12);
const uuid = value => typeof value === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value);
const UNTIL = Date.UTC(2026, 11, 30, 12);
export async function claimTrial(storage, who, trial, now = Date.now(), id = crypto.randomUUID()) {
  if (!trial || !who?.workspaceId || !who.bot || !who.owner || trial.workspaceId !== who.workspaceId ||
      trial.bot !== who.bot || trial.owner !== who.owner.replace(/^@/, "").toLowerCase() ||
      trial.approval !== 2 || !uuid(id) || trial.until !== UNTIL || !Number.isSafeInteger(now) || now < APPROVED || now >= UNTIL) return null;
  try {
    return await storage.transaction(async txn => {
      const old = await txn.get("checkoutTrial");
      if (!old || !uuid(old.id) || old.id === id || old.until !== UNTIL || old.approval !== undefined ||
          old.blocked !== true || ![undefined,false].includes(old.finished) ||
          !Number.isSafeInteger(old.reservedAt) || old.reservedAt < UNTIL - 86400000 || old.reservedAt >= APPROVED ||
          await txn.get("checkoutTrialPrevious") !== undefined) return null;
      // Check the runner handoff, independently of the old helper counters. The
      // previous model must have exited before this queued batch can take over.
      const started = await txn.get("lastRunAt"), freed = await txn.get("freedAt");
      if (await txn.get("state") !== "waiting" || await txn.get("run") !== undefined ||
          !Number.isSafeInteger(started) || started < old.reservedAt ||
          !Number.isSafeInteger(freed) || freed <= started || freed > now) return null;
      await txn.put("checkoutTrialPrevious", old);
      await txn.put("checkoutTrial", { id, until: UNTIL, reservedAt: now, approval: 2 });
      return UNTIL;
    });
  } catch { return null; }
}

export function publicTrial(raw) {
  if (!raw || typeof raw.blocked !== "boolean") return null;
  const { launched, registered, concurrent, removed, done, blocked } = raw;
  if (![launched, registered, concurrent, removed, done].every(n => Number.isSafeInteger(n) && n >= 0 && n <= 1024) ||
      registered > launched || concurrent > registered || removed > registered || done > removed) return null;
  return { launched, registered, concurrent, removed, done, blocked };
}

// Only a validated sample and a successful durable write renew the short launch lease.
// Use the bot account for its own marker. Never write through a symbolic link.
const options = {user:"1000:1000", stdout:"ignore", stderr:"ignore"};
const runMarker = (container, cmd) => within(container.exec(cmd, options).then(child => child.exitCode), 5000, "trial marker");
const markerOf = run => "/tmp/botrun/trial-" + run.countId;
const workerReasons = new Set([
  "previously-blocked", "revoked", "poll-failed", "storage-failed", "identity-mismatch", "closed-changed",
  "sample-invalid", "sample-missing", "sample-malformed", "sample-identity", "sample-regressed",
  "pulse-missing", "pulse-before-start", "pulse-future", "pulse-stale", "pulse-not-advanced",
  "observation-gap", "exit-without-close", "cleanup-mismatch", "completion-mismatch",
  "lease-create-failed", "lease-renew-failed", "marker-timeout-or-error", "image-incompatible",
  "launch-failed", "open-failed", "auth-failed", "eligibility-failed", "container-stopped",
  "terminal-incomplete", "terminal-stale", "runner-exit", "terminal-setup", "runner-stopped",
  "runner-error", "model-exit", "model-result", "pool-failed", "model-limit", "inbox-failed",
  "helper-counts", "terminal-proof", "no-overlap", "terminal-identity", "terminal-pulse"
]);
const reasonOf = value => workerReasons.has(value) ? value : policy.supervisorReason(value);
function firstStop(state, reason) {
  if (state?.blocked) return state.reason ? reasonOf(state.reason) : "previously-blocked";
  const code = reasonOf(reason);
  console.log(JSON.stringify({event:"checkout_trial_blocked", reason:code}));
  return code;
}
export async function revokeTrial(storage, container, run, reason = "revoked") {
  const [saved] = await Promise.allSettled([
    (async () => {
      const state = await storage.get("checkoutTrial");
      const code = firstStop(state, reason);
      if (state?.id === run.countId) await storage.put("checkoutTrial", {...state, finished:false, blocked:true, reason:code});
    })(),
    container && revokeMarker(container, run),
  ]);
  if (saved.status === "rejected")
    console.log(JSON.stringify({event:"checkout_trial_storage_failed", reason:reasonOf(reason)}));
}

export async function recordTrial(storage, container, run, poll, ended, now = Date.now()) {
  try {
    await updateTrial(storage, container, run, poll, ended, now);
  } catch {
    console.log(JSON.stringify({event:"checkout_trial_storage_failed"}));
    await revokeTrial(storage, container, run, "storage-failed");
  }
}

async function updateTrial(storage, container, run, poll, ended, now) {
  const old = await storage.get("checkoutTrial");
  if (!old || old.id !== run.countId) return revokeTrial(storage, container, run, "identity-mismatch");
  let proof = null, pulse = null, closed = false, issue = "sample-missing";
  const lines = typeof poll === "string" ? poll.split("\n") : [];
  const marker = lines.find(row => row.startsWith("trial-write-failed "));
  const line = lines.find(value => value.startsWith("helpers "));
  try {
    if (line) {
      const sample = JSON.parse(line.slice(8));
      if (sample.trialId === run.countId) {
        proof = publicTrial(sample.trial);
        issue = !proof ? "sample-invalid" : proof.blocked ? policy.supervisorReason(sample.trialReason) : null;
      } else issue = "sample-identity";
      closed = sample.trialClosed === true;
      if (Number.isSafeInteger(sample.trialPulse)) pulse = sample.trialPulse;
    }
    if (!marker && !line && typeof poll === "string" && !old.proof && !ended && now < old.until) return;
  } catch { issue = "sample-malformed"; }
  // A failed write can leave the preceding sample truncated. Parse the independent
  // marker even in that case. An arbitrary marker can only stop the trial.
  if (marker && !proof?.blocked) {
    const code = marker.slice("trial-write-failed ".length);
    issue = policy.supervisorCodes.includes(code) ? code : "stats-write";
  }
  if (old.finished) {
    if (ended && old.closed && old.exitSeen && !issue && closed && pulse === old.pulse && sameProof(proof, old.proof)) return;
    return revokeTrial(storage, container, run, issue ?? "closed-changed");
  }
  if (old.closed) {
    if (issue) return revokeTrial(storage, container, run, issue);
    if (!closed || !proof || pulse !== old.pulse || !sameProof(proof, old.proof) || now >= old.until)
      return revokeTrial(storage, container, run, "closed-changed");
    if (ended) await storage.put("checkoutTrial", {...old, exitSeen:true});
    return;
  }
  const regressed = proof && old.proof && ["launched", "registered", "concurrent", "removed", "done"]
    .some(key => proof[key] < old.proof[key]);
  const reason = issue ?? (
    pulse === null ? "pulse-missing" : pulse < old.reservedAt ? "pulse-before-start" :
    pulse > now + 1000 ? "pulse-future" : now - pulse > (closed ? 300000 : 20000) ? "pulse-stale" :
    old.pulse != null && pulse <= old.pulse ? "pulse-not-advanced" :
    regressed ? "sample-regressed" : now >= old.until ? "expired" :
    old.observedAt && now - old.observedAt > 65000 ? "observation-gap" :
    ended && !closed ? "exit-without-close" :
    closed && proof.registered !== proof.removed ? "cleanup-mismatch" :
    closed && proof.launched !== proof.done ? "completion-mismatch" : null);
  const blocked = old.blocked || !!reason;
  const state = {...old, closed, pulse, observedAt: now, proof: regressed ? old.proof : proof ?? old.proof ?? null, blocked: !!blocked, exitSeen: ended};
  if (blocked) state.reason = firstStop(old, reason);
  try { await storage.put("checkoutTrial", state); }
  catch {
    console.log(JSON.stringify({event:"checkout_trial_storage_failed"}));
    return revokeTrial(storage, container, run, state.reason ?? "storage-failed");
  }
  if (closed || ended || blocked) return revokeMarker(container, run);
  // Never recreate a marker lost after admission or modify an existing file on first use.
  const cmd = ["node", "-e", `
    const fs = require("node:fs"), file = process.argv[1];
    if (fs.lstatSync(file + ".off", {throwIfNoEntry:false})) process.exit(1);
    if (process.argv[2] === "create") fs.writeFileSync(file, "", {flag:"wx",mode:0o600});
    else {
      if (!fs.lstatSync(file).isFile()) process.exit(1);
      const now = new Date();
      fs.lutimesSync(file,now,now);
    }
  `, markerOf(run), old.proof ? "renew" : "create"];
  try {
    if (await runMarker(container, cmd) !== 0)
      await revokeTrial(storage, container, run, old.proof ? "lease-renew-failed" : "lease-create-failed");
  } catch { await revokeTrial(storage, container, run, "marker-timeout-or-error"); }
}

async function revokeMarker(container, run) {
  // Latch even a pre-admission failure locally, independently of Durable Object storage.
  await runMarker(container, ["bash", "-c", 'mkdir -- "$1.off" 2>/dev/null; unlink -- "$1"', "trial", markerOf(run)]);
}

export async function trialSnapshot(storage, now = Date.now()) {
  const state = await storage.get("checkoutTrial");
  if (!state?.id) return null;
  const proof = publicTrial(state.proof);
  const active = !!proof && !state.closed && !state.finished && !state.blocked && now < state.until && now - state.observedAt <= 65000;
  return { id:state.id, until:state.until, ...(state.approval === 2 ? {approval:2} : {}), observedAt:state.observedAt ?? null, active,
    closed:state.closed === true, finished:state.finished === true, blocked:state.blocked === true, ...(state.blocked ? {reason:reasonOf(state.reason)} : {}), proof };
}

function sameProof(a,b) {
  return !!a && !!b && ["launched","registered","concurrent","removed","done","blocked"].every(key => a[key] === b[key]);
}

// The poll observes process exit before the runner reads the model's result. Only this
// final cross-check can publish success. A missing result or an unobserved overlap fails closed.
export async function finishTrial(storage, container, run, terminal, now = Date.now()) {
  try {
    const state = await storage.get("checkoutTrial");
    const proof = publicTrial(state?.proof);
    const { exit, preparation, stopped, lastError, result } = terminal;
    const final = result?.trialResult;
    const counts = result?.helpers;
    // A replay cannot open a lease or extend the window. Revalidate the terminal
    // evidence against the original decision time, even after the cutoff.
    const at = state?.finished === true && Number.isSafeInteger(state.finishedAt) ? state.finishedAt : now;
    const reason =
      state?.id !== run.countId ? "identity-mismatch" : state.blocked !== false ? "revoked" :
      state.closed !== true || state.exitSeen !== true ? "terminal-incomplete" :
      !(at < state.until && state.pulse >= state.reservedAt && at - state.pulse <= 300000) ? "terminal-stale" :
      !proof || proof.blocked || proof.launched !== proof.done ? "terminal-proof" :
      stopped !== false ? "runner-stopped" : preparation !== "ok" ? "terminal-setup" :
      exit !== 0 ? "runner-exit" : result?.modelExit !== 0 ? "model-exit" :
      result.limited ? "model-limit" : result.inboxStage || result.inboxCode ? "inbox-failed" :
      result.poolFailed || result.helpersAllFailed ? "pool-failed" :
      result.subtype !== "success" || result.is_error !== false ? "model-result" :
      lastError !== null ? "runner-error" : proof.concurrent < 2 ? "no-overlap" :
      !Array.isArray(counts) || counts.length !== 3 || !counts.every(Number.isSafeInteger) ||
        !(counts[0] >= proof.done && counts[1] >= proof.concurrent && counts[1] <= counts[0] && counts[2] === 0) ? "helper-counts" :
      final?.success !== true || !sameProof(proof, publicTrial(final.proof)) ? "terminal-proof" :
      final.id !== state.id ? "terminal-identity" : final.pulse !== state.pulse ? "terminal-pulse" : null;
    if (reason) return revokeTrial(storage, container, run, reason);
    if (!state.finished) await storage.put("checkoutTrial", {...state, finished:true, finishedAt:now});
  } catch { await revokeTrial(storage, container, run, "storage-failed"); }
}
