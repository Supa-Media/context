import { hasScope, SCOPE_READ, SCOPE_WRITE } from "../session.js";
import { objectReader } from "../store/objectLookup.js";
import { authorityPreviewEnabled, runProjectAuthority } from "../tools/projectAuthority.js";
import { MARKDOWN_READS_FLAG } from "../notes/markdownRead.js";
import { flagOn } from "../flags.js";
import { phase } from "../mcp/phase.js";
import { NO_PROJECTS_APP } from "./noProjects.js";

const LIMIT = 4;
const scheduled = new WeakSet();

function reportFailure(operation, facts = {}) {
  console.warn(JSON.stringify({ event: "authority_runner_failed", operation, ...facts }));
}

/** The refusals a retry throws, each as a fixed code. Any other error is `other`: its message is never logged. */
const REFUSALS = new Map([
  ["Decision unavailable or stale", "unavailable_or_stale"],
  ["Lifecycle decision access refused", "access_refused"],
  ["Lifecycle decision sheet unavailable", "sheet_unavailable"],
  ["Lifecycle sheet etag mismatch", "sheet_changed"],
  ["Lifecycle decision write conflict", "write_conflict"],
  ["Lifecycle decision write refused", "write_refused"],
  ["Missing explicit active lifecycle gate", "gate_missing"],
  ["Failed verification requires repair", "verification_failed"],
  ["Policy unavailable", "policy_unavailable"],
  ["Policy revision is stale", "policy_changed"],
  [NO_PROJECTS_APP, "projects_missing"],
]);

const codeOf = (value) => (typeof value === "string" && /^[a-z_]{1,30}$/.test(value) ? value : "unknown");

/**
 * Why a retry failed and what it left waiting (SB-098), in codes only: the refusal, the decision's status and
 * delivery, whether the published chart moved on since it was opened (a retry is then refused every time), when it was
 * opened, and the start of its id, which is a hash. Never a project, a person or an error's own words.
 */
async function retryFacts(client, decisionId, error) {
  const facts = { reason: REFUSALS.get(error?.message) ?? "other", decision: decisionId.slice(0, 14) };
  try {
    const [saved, chart] = await Promise.all([client.readDecision({ decisionId }), client.readDecision({ decisionId: "chart" })]);
    const record = saved?.decision?.record;
    const opened = record?.proposal?.chartRevision;
    const live = chart?.decision?.version;
    return {
      ...facts,
      state: codeOf(record?.route?.status),
      delivery: codeOf(record?.delivery),
      chart: opened === undefined || live === undefined ? "unknown" : opened === String(live) ? "current" : "changed",
      ...(Number.isFinite(record?.proposal?.openedAt) ? { openedAt: record.proposal.openedAt } : {}),
    };
  } catch {
    return facts;
  }
}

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
    const answer = await read(session, store, { action: "runner_reviews", bot }, { markdownReads: flagOn(session, MARKDOWN_READS_FLAG) });
    return Array.isArray(answer?.reviews) ? answer.reviews : [];
  } catch {
    reportFailure("read_reviews");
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
      if (!Array.isArray(pending)) {
        reportFailure("list_pending");
        return;
      }
      for (const entry of pending.slice(0, LIMIT)) {
        if (typeof entry?.decisionId !== "string" || !entry.decisionId.trim()) continue;
        try {
          // Retry reauthorizes against the decision's live scope and owns the
          // write and delivery checks. Its result never joins the inbox answer.
          await phase(store, "decision_retry", () => retry(session, store, { action: "retry", id: entry.decisionId }));
        } catch (error) {
          reportFailure("retry_decision", await retryFacts(reader.client, entry.decisionId, error));
        }
      }
    } catch {
      reportFailure("list_pending");
    }
  });
}
