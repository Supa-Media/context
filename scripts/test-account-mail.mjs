#!/usr/bin/env node
/**
 * Waits for the test account's mail check to land in its AgentMail inbox
 * (`apps/convex/functions/mailCanary.ts`, `.github/workflows/test-account-mail.yml`).
 *
 * Reads AGENTMAIL_API_KEY and CANARY_MARK. The address is never handed over
 * (a job output in env: is printed in the public log), so it looks in every
 * inbox the key reaches. Exits 0 when a mail whose subject carries the mark
 * arrives within the wait, 1 when it does not or AgentMail refuses. It never
 * prints an address, a message body or AgentMail's error body.
 */

const AGENTMAIL = "https://api.agentmail.to/v0";
export const SUBJECT_PREFIX = "Context mail check";

/** The message carrying `token`, if one is in `messages`. */
export function findCanary(messages, token) {
  if (!/^[a-z]{12}$/.test(token)) throw new Error("CANARY_TOKEN is not a mail check token");
  return (messages ?? []).find((message) => String(message?.subject ?? "").trim() === `${SUBJECT_PREFIX} ${token}`) ?? null;
}

/** The newest arrival in `messages`, as an ISO time, or null. Says how long the inbox has been quiet. */
export function newestArrival(messages) {
  const times = (messages ?? [])
    .map((message) => Date.parse(message?.timestamp ?? message?.created_at ?? ""))
    .filter((time) => Number.isFinite(time));
  return times.length === 0 ? null : new Date(Math.max(...times)).toISOString();
}

async function listJson(fetchImpl, key, path) {
  const response = await fetchImpl(`${AGENTMAIL}${path}`, { headers: { Authorization: `Bearer ${key}` } });
  return response.ok ? { ok: true, body: await response.json() } : { ok: false, status: response.status };
}

/** The inbox ids the key reaches. */
async function inboxIds(fetchImpl, key) {
  const listed = await listJson(fetchImpl, key, "/inboxes?limit=100");
  if (!listed.ok) return listed;
  const ids = (listed.body?.inboxes ?? []).map((inbox) => inbox?.inbox_id ?? inbox?.id).filter((id) => typeof id === "string");
  return { ok: true, ids };
}

export async function waitForCanary({ key, token, timeoutMs, intervalMs = 10_000, fetchImpl = fetch, now = Date.now, sleep }) {
  const pause = sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const deadline = now() + timeoutMs;
  const inboxes = await inboxIds(fetchImpl, key);
  if (!inboxes.ok) return { arrived: false, refused: inboxes.status, newest: null };
  if (inboxes.ids.length === 0) return { arrived: false, noInbox: true, newest: null };
  let newest = null;
  for (;;) {
    for (const id of inboxes.ids) {
      const listed = await listJson(fetchImpl, key, `/inboxes/${encodeURIComponent(id)}/messages?limit=50`);
      if (!listed.ok) return { arrived: false, refused: listed.status, newest };
      const arrival = newestArrival(listed.body?.messages);
      if (arrival !== null && (newest === null || arrival > newest)) newest = arrival;
      if (findCanary(listed.body?.messages, token) !== null) return { arrived: true, newest };
    }
    if (now() >= deadline) return { arrived: false, newest };
    await pause(intervalMs);
  }
}

async function main() {
  const key = process.env.AGENTMAIL_API_KEY ?? "";
  const token = process.env.CANARY_MARK ?? "";
  if (key === "") {
    console.log("::error::AGENTMAIL_API_KEY is not set on the staging environment; the inbox cannot be read.");
    process.exit(1);
  }
  const timeoutMs = Number(process.env.WAIT_SECONDS ?? 300) * 1000;
  const result = await waitForCanary({ key, token, timeoutMs });
  if (result.refused !== undefined) {
    console.log(`::error::AgentMail refused to list the inboxes (HTTP ${result.refused}).`);
    process.exit(1);
  }
  if (result.noInbox) {
    console.log("::error::The AgentMail key reaches no inbox.");
    process.exit(1);
  }
  if (!result.arrived) {
    console.log(
      `::error::The mail check did not reach the test inbox in ${timeoutMs / 1000}s. Newest mail in the inboxes the key reaches: ${result.newest ?? "none listed"}.`,
    );
    process.exit(1);
  }
  console.log(`The mail check reached the test inbox.`);
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
