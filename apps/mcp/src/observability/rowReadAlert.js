const ROWS_PER_HOUR_LIMIT = 100_000_000;
const ROWS_PER_CALL_LIMIT = 50_000;
const QUERY_URL = (accountId) => `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/analytics_engine/sql`;

/** Read only aggregate row counts and send a count-only alert. Off unless ROW_READ_ALERT is explicitly `on`. */
export async function checkRowReadAlert(env, { fetch: fetchImpl = fetch } = {}) {
  if (env?.ROW_READ_ALERT !== "on") return { status: "disabled" };
  const accountId = env?.CLOUDFLARE_ACCOUNT_ID;
  const token = env?.CLOUDFLARE_ANALYTICS_TOKEN;
  const webhook = env?.ROW_READ_ALERT_WEBHOOK;
  if (![accountId, token, webhook].every((value) => typeof value === "string" && value.trim() !== "")) {
    throw new Error("row_read_alert_not_configured");
  }
  let webhookUrl;
  try {
    webhookUrl = new URL(webhook);
  } catch {
    throw new Error("row_read_alert_not_configured");
  }
  if (webhookUrl.protocol !== "https:") throw new Error("row_read_alert_not_configured");

  const response = await fetchImpl(QUERY_URL(accountId), {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "text/plain" },
    body: "SELECT SUM(double3 * _sample_interval) AS rows_read, MAX(double3) AS max_call_rows FROM context_calls WHERE blob1 = 'cost' AND timestamp >= NOW() - INTERVAL '1' HOUR",
  });
  if (!response.ok) throw new Error(`analytics_query_${response.status}`);
  const result = await response.json();
  const row = Array.isArray(result?.data) ? result.data[0] : null;
  const rowsRead = nonnegative(row?.rows_read);
  const maxCallRows = nonnegative(row?.max_call_rows);
  if (rowsRead <= ROWS_PER_HOUR_LIMIT && maxCallRows <= ROWS_PER_CALL_LIMIT) {
    return { status: "ok", rowsRead, maxCallRows };
  }

  const delivery = await fetchImpl(webhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ event: "row_read_spike", window: "1h", rowsRead, maxCallRows }),
  });
  if (!delivery.ok) throw new Error(`alert_delivery_${delivery.status}`);
  return { status: "alerted", rowsRead, maxCallRows };
}

function nonnegative(value) {
  if (value === null || value === undefined || value === "") throw new Error("analytics_invalid_count");
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number) || number < 0) throw new Error("analytics_invalid_count");
  return Math.floor(number);
}
