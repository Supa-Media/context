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
const markerOf = run => "/tmp/botrun/trial-" + run.countId;
export async function revokeTrial(storage, container, run) {
  await Promise.allSettled([
    (async () => {
      const state = await storage.get("checkoutTrial");
      if (state?.id === run.countId) await storage.put("checkoutTrial", {...state, blocked:true});
    })(),
    (async () => {
      const child = await container.exec(["unlink", markerOf(run)], options);
      await child.exitCode;
    })(),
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
  let proof = null;
  try {
    const line = poll.split("\n").find(value => value.startsWith("helpers "));
    if (line) proof = publicTrial(JSON.parse(line.slice(8)).trial);
    if (!line && !old.proof && !ended && now < old.until) return;
  } catch { /* Invalid evidence never authorizes a launch. */ }
  const regressed = proof && old.proof && ["launched", "registered", "concurrent", "removed", "done"]
    .some(key => proof[key] < old.proof[key]);
  const blocked = old.blocked || !proof || proof.blocked || regressed || now >= old.until ||
    (old.observedAt && now - old.observedAt > 65000) ||
    (ended && (proof.registered !== proof.removed || proof.launched !== proof.done));
  const state = {...old, observedAt: now, proof: regressed ? old.proof : proof ?? old.proof ?? null, blocked: !!blocked, finished: ended};
  await storage.put("checkoutTrial", state);
  if (ended || blocked) return revokeMarker(container, run);
  // Never recreate a marker lost after admission or modify an existing file on first use.
  const cmd = old.proof ? ["touch", "-h", markerOf(run)] :
    ["node", "-e", 'require("node:fs").writeFileSync(process.argv[1], "", {flag:"wx",mode:0o600})', markerOf(run)];
  const child = await container.exec(cmd, options);
  if (await child.exitCode !== 0) await revokeTrial(storage, container, run);
}

async function revokeMarker(container, run) {
  const child = await container.exec(["unlink", markerOf(run)], options);
  await child.exitCode;
}

export async function trialSnapshot(storage, now = Date.now()) {
  const state = await storage.get("checkoutTrial");
  if (!state?.id) return null;
  const proof = publicTrial(state.proof);
  const active = !!proof && !state.finished && !state.blocked && now < state.until && now - state.observedAt <= 65000;
  return { id:state.id, until:state.until, observedAt:state.observedAt ?? null, active,
    finished:state.finished === true, blocked:state.blocked === true, proof };
}
