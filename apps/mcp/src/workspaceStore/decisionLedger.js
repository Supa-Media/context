// The gateway's decision state lives in the workspace's own SQL, outside its file keys.
import { REVIEW_OP, serveReviewCall } from "./positionReviews.js";
import { OWED_OP } from "./owedList.js";
import { orgChartAsWritten, orgIsOn } from "./orgChart.js";

export const DECISION_OPS = Object.freeze({
  REVIEW: REVIEW_OP,
  INBOX: "ws.decisions.inbox",
  // The unified inbox (`owedList.js`): what the reader and the positions under theirs owe, and "On it".
  OWED: OWED_OP,
  CREATE: "ws.decisions.create",
  HAS_REVIEW: "ws.decisions.hasReview",
  // The rules of the reviews `HAS_REVIEW` finds (flag `mcp.review-candidates-only`, SUPA-274).
  REVIEW_CANDIDATES: "ws.decisions.reviewCandidates",
  PENDING: "ws.decisions.pending",
  READ: "ws.decisions.read",
  REPLACE: "ws.decisions.replace",
});

const CHART_AT_VERSION = "(? IS NULL OR EXISTS (SELECT 1 FROM ws_decisions WHERE id = 'chart' AND version = ?))";
const DUE_AT = "json_extract(record, '$.nextAttemptAt')";
const SCHEDULED = "id <> 'chart' AND json_type(record, '$.nextAttemptAt') IN ('real', 'integer')";
const DUE_ORDER = `ORDER BY ${DUE_AT}, id LIMIT ?`;
const REVIEW_CHART = "json_extract(record, '$.proposal.chartRevision')";
const LIVE_CHART = "(SELECT printf('%d', version) FROM ws_decisions WHERE id = 'chart')";
// A decision opened under an earlier chart is refused on every retry, and a chart's version only goes up, so it can
// never become current again: it is not due. One whose chart is not known either way is still tried (SUPA-203).
const DUE_SCAN = `SELECT id, ${DUE_AT} AS due FROM ws_decisions WHERE ${SCHEDULED} AND ${DUE_AT} <= ?
  AND COALESCE(${REVIEW_CHART} = ${LIVE_CHART}, 1)`;
const REVIEW_DEADLINE = "json_extract(record, '$.deadline')";
const PENDING_REVIEW = "id <> 'chart' AND json_extract(record, '$.route.status') = 'pending'";
/** Most decisions one `decisions_left_behind` line names; its `count` is always the whole number. */
const LEFT_BEHIND_SHOWN = 20;
/** Most rules `reviewCandidates` names; past it the runner reads every rule, as before. */
export const REVIEW_CANDIDATES_SHOWN = 50;
const SCHEMA = "CREATE TABLE IF NOT EXISTS ws_decisions (id TEXT PRIMARY KEY NOT NULL, version INTEGER NOT NULL, record TEXT NOT NULL)";

const found = (row) => ({ ok: true, decision: { version: row.version, record: JSON.parse(row.record) } });
const refused = (reason) => ({ ok: false, reason });

export function workspaceDecisionLedger(sql) {
  sql.exec(SCHEMA);
  sql.exec(`CREATE INDEX IF NOT EXISTS ws_decisions_pending ON ws_decisions (${DUE_AT}, id) WHERE ${SCHEDULED}`);
  sql.exec(`CREATE INDEX IF NOT EXISTS ws_decisions_review ON ws_decisions (${REVIEW_CHART}, ${REVIEW_DEADLINE}) WHERE ${PENDING_REVIEW}`);
  sql.exec("CREATE TABLE IF NOT EXISTS ws_decision_scan (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), due REAL NOT NULL, id TEXT NOT NULL)");
  const read = (id) => sql.exec("SELECT version, record FROM ws_decisions WHERE id = ?", id).toArray()[0];
  return {
    hasReview(actors, grantId, now) {
      // printf returns the stored revision's string form without introducing
      // text affinity, so SQLite can seek on both expressions in the index.
      const [result] = sql.exec(
        `SELECT EXISTS (
          SELECT 1 FROM ws_decisions WHERE ${PENDING_REVIEW}
          AND ${REVIEW_CHART} = ${LIVE_CHART}
          AND ${REVIEW_DEADLINE} > ?
          AND EXISTS (
            SELECT 1 FROM json_each(record, '$.route.eligible') AS eligible
            JOIN json_each(?) AS actor ON actor.value = eligible.value
            WHERE NOT EXISTS (
              SELECT 1 FROM json_each(record, '$.ballots') AS ballot
              WHERE json_extract(ballot.value, '$.actor') = actor.value
                 OR json_extract(ballot.value, '$.grantId') = ?
            )
          )
        ) AS found`,
        now, JSON.stringify(actors), grantId,
      ).toArray();
      return result.found === 1;
    },
    /**
     * The distinct rules (project, step, area, decision) of the reviews `hasReview` finds, so a runner's review pass
     * reads only those projects' lifecycle sheets (SUPA-274). `{rules, more}`: `more` says the list was cut at
     * `REVIEW_CANDIDATES_SHOWN`, and the caller then reads every rule, as before.
     */
    reviewCandidates(actors, grantId, now) {
      const rows = sql.exec(
        `SELECT DISTINCT json_extract(record, '$.proposal.project') AS project, json_extract(record, '$.proposal.step') AS step,
          json_extract(record, '$.proposal.area') AS area, json_extract(record, '$.proposal.decision') AS decision
          FROM ws_decisions WHERE ${PENDING_REVIEW}
          AND ${REVIEW_CHART} = ${LIVE_CHART}
          AND ${REVIEW_DEADLINE} > ?
          AND EXISTS (
            SELECT 1 FROM json_each(record, '$.route.eligible') AS eligible
            JOIN json_each(?) AS actor ON actor.value = eligible.value
            WHERE NOT EXISTS (
              SELECT 1 FROM json_each(record, '$.ballots') AS ballot
              WHERE json_extract(ballot.value, '$.actor') = actor.value
                 OR json_extract(ballot.value, '$.grantId') = ?
            )
          )
          LIMIT ?`,
        now, JSON.stringify(actors), grantId, REVIEW_CANDIDATES_SHOWN + 1,
      ).toArray();
      const rules = rows.slice(0, REVIEW_CANDIDATES_SHOWN).map(({ project, step, area, decision }) => ({ project, step, area, decision }));
      return { rules, more: rows.length > REVIEW_CANDIDATES_SHOWN };
    },
    pending(now, limit) {
      // A record can remain due after a denied or failed attempt. Advance the
      // scan independently of the decision so it cannot hide later records.
      const cursor = sql.exec("SELECT due, id FROM ws_decision_scan WHERE singleton = 1").toArray()[0];
      const batch = cursor === undefined
        ? sql.exec(`${DUE_SCAN} ${DUE_ORDER}`, now, limit).toArray()
        : sql.exec(`${DUE_SCAN} AND ${DUE_AT} >= ? AND (${DUE_AT}, id) > (?, ?) ${DUE_ORDER}`, now, cursor.due, cursor.due, cursor.id, limit).toArray();
      if (cursor !== undefined && batch.length < limit) {
        batch.push(...sql.exec(
          `${DUE_SCAN} AND ${DUE_AT} <= ? AND (${DUE_AT}, id) <= (?, ?) ${DUE_ORDER}`,
          now, cursor.due, cursor.due, cursor.id, limit - batch.length,
        ).toArray());
      }
      const last = batch.at(-1);
      if (last !== undefined) {
        sql.exec(
          "INSERT INTO ws_decision_scan (singleton, due, id) VALUES (1, ?, ?) ON CONFLICT(singleton) DO UPDATE SET due = excluded.due, id = excluded.id",
          last.due, last.id,
        );
      }
      return batch.map(({ id }) => ({ decisionId: id }));
    },
    /**
     * The approved decisions opened under chart `chartVersion` whose approval never finished reaching its owner. Once
     * the next chart is published they are never due again (`DUE_SCAN`), so that publish is when to say so.
     */
    undelivered(chartVersion) {
      return sql.exec(
        `SELECT id, json_extract(record, '$.delivery') AS delivery FROM ws_decisions WHERE ${SCHEDULED}
          AND ${REVIEW_CHART} = ? AND json_extract(record, '$.route.status') = 'approved'
          AND json_extract(record, '$.delivery') IN ('pending', 'queued') ORDER BY ${DUE_AT}, id`,
        String(chartVersion),
      ).toArray();
    },
    read(id) {
      const row = read(id);
      return row === undefined ? refused("missing") : found(row);
    },
    create(id, record, chartVersion = null) {
      const rows = sql.exec(
        `INSERT INTO ws_decisions (id, version, record) SELECT ?, 1, ? WHERE ${CHART_AT_VERSION} ON CONFLICT(id) DO NOTHING RETURNING version, record`,
        id, JSON.stringify(record), chartVersion, chartVersion,
      ).toArray();
      return rows.length === 0 ? refused("conflict") : found(rows[0]);
    },
    replace(id, expectedVersion, record, chartVersion = null) {
      // The version and every part of the transition are committed by the same statement.
      const rows = sql.exec(
        `UPDATE ws_decisions SET version = version + 1, record = ? WHERE id = ? AND version = ? AND ${CHART_AT_VERSION} RETURNING version, record`,
        JSON.stringify(record), id, expectedVersion, chartVersion, chartVersion,
      ).toArray();
      if (rows.length > 0) return found(rows[0]);
      return refused(read(id) === undefined ? "missing" : "conflict");
    },
  };
}

/**
 * One warning when a new chart leaves approved decisions undelivered (SUPA-203): the only one, since the sweep no longer
 * retries them. In codes only: how many, and the start of each id, which is a hash. It changes no decision.
 */
function reportLeftBehind(ledger, chartVersion) {
  try {
    const left = ledger.undelivered(chartVersion);
    if (left.length === 0) return;
    console.warn(JSON.stringify({
      event: "decisions_left_behind", chartVersion, count: left.length,
      decisions: left.slice(0, LEFT_BEHIND_SHOWN).map(({ id, delivery }) => ({ decision: id.slice(0, 14), delivery })),
    }));
  } catch {
    // The chart is already saved: a report that fails never turns that into an error.
    console.warn(JSON.stringify({ event: "decisions_left_behind_unread", chartVersion }));
  }
}

/** A chart record with no seats in it: seats live in the position notes. */
function grantsOnly(record) {
  const { mailSeats: _seats, ...grants } = record;
  return grants;
}

/**
 * The chart as every reader sees it: the stored grants with the seats the position notes describe now. With no grants
 * stored yet, the notes' seats alone at version 0, so a workspace's chart exists as soon as its notes do.
 */
function withLiveSeats(answer, store) {
  if (!store?.sql) return answer;
  // With no chart app on here the positions are unknown, not none: a question for a lead is refused, never given to a
  // stand-in because nobody seems to hold the seat (`tools/notes/askLead.js`).
  if (!orgIsOn(store.sql)) return answer?.ok ? { ...answer, decision: { ...answer.decision, record: { ...answer.decision.record, mailSeats: null } } } : answer;
  const { seats } = orgChartAsWritten(store.sql);
  if (answer?.ok) return { ...answer, decision: { ...answer.decision, record: { ...answer.decision.record, mailSeats: seats } } };
  if (answer?.reason === "missing" && seats.length) return { ok: true, decision: { version: 0, record: { mailSeats: seats, links: [], rules: [], authorizedHumans: {} } } };
  return answer;
}

export function serveDecisionCall(ledger, op, fields, store = null) {
  // Position reviews (SUPA-236): read against the org chart in the same object turn as the write.
  if (op === DECISION_OPS.REVIEW) {
    if (!store?.sql) return Response.json({ error: "unavailable" }, { status: 503 });
    return Response.json(serveReviewCall(store.sql, fields, { hold: store.orgHold?.() ?? [] }));
  }
  const { decisionId, expectedVersion, record, expectedChartVersion = null, limit = 20, actors, grantId, now } = fields;
  if (ledger === undefined) return Response.json({ error: "unavailable" }, { status: 503 });
  if (op === DECISION_OPS.HAS_REVIEW || op === DECISION_OPS.REVIEW_CANDIDATES) {
    if (!Array.isArray(actors) || !actors.length || actors.some((actor) => typeof actor !== "string" || !actor.trim()) ||
        typeof grantId !== "string" || !grantId || !Number.isSafeInteger(now) || now < 0) {
      return Response.json({ error: "bad_call" }, { status: 400 });
    }
    return Response.json(op === DECISION_OPS.HAS_REVIEW ? ledger.hasReview(actors, grantId, now) : ledger.reviewCandidates(actors, grantId, now));
  }
  if (op === DECISION_OPS.PENDING) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
      return Response.json({ error: "bad_call" }, { status: 400 });
    }
    return Response.json(ledger.pending(Date.now(), limit));
  }
  const validId = typeof decisionId === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(decisionId);
  const validRecord = record !== null && typeof record === "object" && !Array.isArray(record);
  const validVersion = Number.isSafeInteger(expectedVersion) && expectedVersion > 0 && expectedVersion < Number.MAX_SAFE_INTEGER;
  const validChart = expectedChartVersion === null || (decisionId !== "chart" && Number.isSafeInteger(expectedChartVersion) && expectedChartVersion > 0);
  if (!validChart || !validId || (op !== DECISION_OPS.READ && !validRecord) || (op === DECISION_OPS.REPLACE && !validVersion)) {
    return Response.json({ error: "bad_call" }, { status: 400 });
  }
  // The chart row keeps only the decision grants an owner sets; its seats are the position notes, read now
  // (`orgChart.js`), and never stored (Dev, 2026-12-20: "we should not be duplicating state").
  if (op === DECISION_OPS.READ) {
    const answer = ledger.read(decisionId);
    return Response.json(decisionId === "chart" ? withLiveSeats(answer, store) : answer);
  }
  const kept = decisionId === "chart" ? grantsOnly(record) : record;
  if (op === DECISION_OPS.CREATE) return Response.json(ledger.create(decisionId, kept, expectedChartVersion));
  const answer = ledger.replace(decisionId, expectedVersion, kept, expectedChartVersion);
  if (decisionId === "chart" && answer.ok) reportLeftBehind(ledger, expectedVersion);
  return Response.json(answer);
}
