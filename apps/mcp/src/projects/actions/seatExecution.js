import { hashOf, newTicket } from "../../tools/notes/seatSubagent.js";

// Computer runs have distinct live grants. The ticket carries only an issue time and
// a pseudonym for the starter. The row digest also binds the bot, owner and step.
const managed = /^[a-f0-9]{32}([a-f0-9]{12})([a-f0-9]{24})$/;
const stamp = async (id) => (await hashOf("computer run", id)).slice(0, 24);
const retry = { error: "Cannot verify the live computer run. Retry the check when connected." };

export async function checkIdentity(store, fields, found, version, etag, at) {
  const starting = at !== undefined;
  const ticket = starting ? newTicket() : fields.ticket;
  const match = managed.exec(ticket);
  const words = [found.seat.slug, version, etag];
  // Other clients and tickets already issued before deployment keep their original contract.
  if ((starting && !store.turnTools?.execution) || (!starting && !match)) return { ticket, hash: await hashOf(ticket, ...words) };
  const run = await store.turnTools?.execution?.().catch(() => null);
  if (starting && run?.cloud) return { ticket, hash: await hashOf(ticket, ...words) };
  if (run?.cloud || !run?.runId || !run.owner || !run.bot) return retry;
  const id = await stamp(run.runId);
  const scoped = starting ? ticket + Date.parse(at).toString(16).padStart(12, "0") + id : ticket;
  const hash = await hashOf(scoped, ...words, found.path, fields.step, run.owner, run.bot);
  if (starting) return { ticket: scoped, hash, computer: true };
  if (run.resumed || run.turn || id === match[2] || !Number.isFinite(run.startedAt) || run.startedAt < parseInt(match[1], 16))
    return { error: "Give the brief to a fresh independent helper of this bot in a new thread. Do not review inline." };
  return { hash: await hashOf(hash, id), unclaimed: hash, reviewer: id, starter: match[2] };
}
