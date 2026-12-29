import { within } from "./within.js";

// The reservation is durable before launch. A restart, failed start or absent evidence never
// qualifies a second run. The cutoff is absolute and precedes deployment + 24h.
const UNTIL = Date.UTC(2026, 11, 30, 12);
export async function claimTrial(storage, who, trial, now = Date.now(), id = crypto.randomUUID()) {
  if (!trial || !who?.workspaceId || !who.bot || !who.owner || trial.workspaceId !== who.workspaceId ||
      trial.bot !== who.bot || trial.owner !== who.owner.replace(/^@/, "").toLowerCase() ||
      trial.until !== UNTIL || !Number.isSafeInteger(now) || now < UNTIL - 86400000 || now >= UNTIL) return null;
  try {
    return await storage.transaction(async txn => {
      if (await txn.get("checkoutTrial") !== undefined) return null;
      await txn.put("checkoutTrial", { id, until: UNTIL, reservedAt: now });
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
export async function revokeTrial(storage, container, run) {
  await Promise.allSettled([
    (async () => {
      const state = await storage.get("checkoutTrial");
      if (state?.id === run.countId) await storage.put("checkoutTrial", {...state, blocked:true});
    })(),
    revokeMarker(container, run),
  ]);
}

export async function recordTrial(storage, container, run, poll, ended, now = Date.now()) {
  try {
    await updateTrial(storage, container, run, poll, ended, now);
  } catch {
    await revokeTrial(storage, container, run);
  }
}

async function updateTrial(storage, container, run, poll, ended, now) {
  const old = await storage.get("checkoutTrial");
  if (!old || old.id !== run.countId || old.finished) return revokeTrial(storage, container, run);
  if (old.closed) {
    if (ended) await storage.put("checkoutTrial", {...old, finished:true});
    return;
  }
  let proof = null, pulse = null, closed = false;
  try {
    const line = poll.split("\n").find(value => value.startsWith("helpers "));
    if (line) {
      const sample = JSON.parse(line.slice(8));
      proof = publicTrial(sample.trial);
      closed = sample.trialClosed === true;
      if (Number.isSafeInteger(sample.trialPulse)) pulse = sample.trialPulse;
    }
    if (!line && !old.proof && !ended && now < old.until) return;
  } catch { /* Invalid evidence never authorizes a launch. */ }
  const regressed = proof && old.proof && ["launched", "registered", "concurrent", "removed", "done"]
    .some(key => proof[key] < old.proof[key]);
  const stale = pulse === null || pulse > now + 1000 || (!closed &&
    (now - pulse > 20000 || (old.pulse != null && pulse <= old.pulse)));
  const blocked = stale || old.blocked || !proof || proof.blocked || regressed || now >= old.until ||
    (old.observedAt && now - old.observedAt > 65000) ||
    (ended && !closed) || (closed && (proof.registered !== proof.removed || proof.launched !== proof.done));
  const state = {...old, closed, pulse, observedAt: now, proof: regressed ? old.proof : proof ?? old.proof ?? null, blocked: !!blocked, finished: ended};
  await storage.put("checkoutTrial", state);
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
  if (await runMarker(container, cmd) !== 0) await revokeTrial(storage, container, run);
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
  return { id:state.id, until:state.until, observedAt:state.observedAt ?? null, active,
    closed:state.closed === true, finished:state.finished === true, blocked:state.blocked === true, proof };
}
