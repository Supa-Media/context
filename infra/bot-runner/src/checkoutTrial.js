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
export async function recordTrial(storage, container, run, poll, ended, now = Date.now()) {
  const old = await storage.get("checkoutTrial");
  if (!old || old.id !== run.countId || old.finished || old.blocked) return;
  let proof = null;
  try {
    const line = poll.split("\n").find(value => value.startsWith("helpers "));
    if (line) proof = publicTrial(JSON.parse(line.slice(8)).trial);
    if (!line && !old.proof && !ended && now < old.until) return;
  } catch { /* Invalid evidence never authorizes a launch. */ }
  const regressed = proof && old.proof && ["launched", "registered", "concurrent", "removed", "done"]
    .some(key => proof[key] < old.proof[key]);
  const blocked = !proof || proof.blocked || regressed || now >= old.until ||
    (old.observedAt && now - old.observedAt > 65000) ||
    (ended && (proof.registered !== proof.removed || proof.launched !== proof.done));
  const state = {...old, observedAt: now, proof: proof ?? old.proof ?? null, blocked: !!blocked, finished: ended};
  await storage.put("checkoutTrial", state);
  if (ended) return;
  const marker = "/tmp/botrun/trial-" + run.countId;
  const cmd = blocked ? ["unlink", marker] : ["touch", "-h", marker];
  const child = await container.exec(cmd, {user:"1000:1000", stdout:"ignore", stderr:"ignore"});
  if (await child.exitCode !== 0) await storage.put("checkoutTrial", {...state, blocked:true});
}

export async function trialSnapshot(storage, now = Date.now()) {
  const state = await storage.get("checkoutTrial");
  if (!state?.id) return null;
  const proof = publicTrial(state.proof);
  const active = !!proof && !state.finished && !state.blocked && now < state.until && now - state.observedAt <= 65000;
  return { id:state.id, until:state.until, observedAt:state.observedAt ?? null, active,
    finished:state.finished === true, blocked:state.blocked === true, proof };
}
