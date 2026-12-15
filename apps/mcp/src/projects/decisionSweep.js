import { hasScope, SCOPE_READ, SCOPE_WRITE } from "../session.js";
import { objectReader } from "../store/objectLookup.js";
import { authorityPreviewEnabled, runProjectAuthority } from "../tools/projectAuthority.js";

const LIMIT = 4;
const scheduled = new WeakSet();

// Bound mail comes from the authoritative binding check in botCheck.
function runnerReader(store, session, bot) {
  if (!authorityPreviewEnabled(store)) return null;
  if (typeof bot !== "string" || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(bot) ||
      session?.actorClientId !== `context_bot_runner_${bot}` ||
      session.helper || session.texChatId || !hasScope(session, SCOPE_READ) || !hasScope(session, SCOPE_WRITE)) return null;

  const { workspaceId, actorUserId, actorClientId, grantId } = session;
  const actor = store.actor;
  if (!workspaceId || !actorUserId || !grantId ||
      actor?.workspaceId !== workspaceId || actor.userId !== actorUserId ||
      actor.clientId !== actorClientId || actor.grantId !== grantId ||
      store.objectReading?.workspaceId !== workspaceId) return null;

  const reader = objectReader(store.objectReading);
  return reader?.judged.userId === actorUserId && !reader.judged.setupRead ? reader : null;
}

export async function decisionReviews({ store, session, bot, read = runProjectAuthority }) {
  if (!runnerReader(store, session, bot)) return [];
  try {
    const answer = await read(session, store, { action: "chart" });
    return Array.isArray(answer?.reviews) ? answer.reviews : [];
  } catch {
    return [];
  }
}

/** The check-in supplies the authenticated, bound runner's own clearance. */
export function scheduleDecisionSweep({ store, session, bot, retry = runProjectAuthority }) {
  if (typeof store?.defer !== "function" || scheduled.has(store)) return;
  const reader = runnerReader(store, session, bot);
  if (typeof reader?.client.pendingDecisions !== "function") return;

  scheduled.add(store);
  store.defer(async () => {
    try {
      const pending = await reader.client.pendingDecisions({ limit: LIMIT });
      if (!Array.isArray(pending)) return;
      for (const entry of pending.slice(0, LIMIT)) {
        if (typeof entry?.decisionId !== "string" || !entry.decisionId.trim()) continue;
        try {
          // Retry reauthorizes against the decision's live scope and owns the
          // write and delivery checks. Its result never joins the inbox answer.
          await retry(session, store, { action: "retry", id: entry.decisionId });
        } catch {
          // A denied or interrupted decision must not prevent the others.
        }
      }
    } catch {
      // A failed internal listing has no bearing on this check-in.
    }
  });
}
