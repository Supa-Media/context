// The gateway's decision state lives in the workspace's own SQL, outside its file keys.
export const DECISION_OPS = Object.freeze({
  CREATE: "ws.decisions.create",
  PENDING: "ws.decisions.pending",
  READ: "ws.decisions.read",
  REPLACE: "ws.decisions.replace",
});

const CHART_AT_VERSION = "(? IS NULL OR EXISTS (SELECT 1 FROM ws_decisions WHERE id = 'chart' AND version = ?))";
const DUE_AT = "json_extract(record, '$.nextAttemptAt')";
const SCHEDULED = "id <> 'chart' AND json_type(record, '$.nextAttemptAt') IN ('real', 'integer')";
const SCHEMA = "CREATE TABLE IF NOT EXISTS ws_decisions (id TEXT PRIMARY KEY NOT NULL, version INTEGER NOT NULL, record TEXT NOT NULL)";

const found = (row) => ({ ok: true, decision: { version: row.version, record: JSON.parse(row.record) } });
const refused = (reason) => ({ ok: false, reason });

export function workspaceDecisionLedger(sql) {
  sql.exec(SCHEMA);
  sql.exec(`CREATE INDEX IF NOT EXISTS ws_decisions_pending ON ws_decisions (${DUE_AT}, id) WHERE ${SCHEDULED}`);
  const read = (id) => sql.exec("SELECT version, record FROM ws_decisions WHERE id = ?", id).toArray()[0];
  return {
    pending(now, limit) {
      return sql.exec(
        `SELECT id AS decisionId FROM ws_decisions WHERE ${SCHEDULED} AND ${DUE_AT} <= ? ORDER BY ${DUE_AT}, id LIMIT ?`,
        now, limit,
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

export function serveDecisionCall(ledger, op, { decisionId, expectedVersion, record, expectedChartVersion = null, limit = 20 }) {
  if (ledger === undefined) return Response.json({ error: "unavailable" }, { status: 503 });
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
  if (op === DECISION_OPS.READ) return Response.json(ledger.read(decisionId));
  if (op === DECISION_OPS.CREATE) return Response.json(ledger.create(decisionId, record, expectedChartVersion));
  return Response.json(ledger.replace(decisionId, expectedVersion, record, expectedChartVersion));
}
