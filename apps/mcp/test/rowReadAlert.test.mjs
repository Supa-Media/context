import test from "node:test";
import assert from "node:assert/strict";
import { checkRowReadAlert } from "../src/observability/rowReadAlert.js";

test("row read alert is off unless explicitly enabled", async () => {
  let requests = 0;
  const result = await checkRowReadAlert({}, { fetch: async () => { requests += 1; } });
  assert.deepEqual(result, { status: "disabled" });
  assert.equal(requests, 0);
});

test("synthetic spike queries rows and delivers a count-only alert", async () => {
  const calls = [];
  const env = {
    ROW_READ_ALERT: "on",
    CLOUDFLARE_ACCOUNT_ID: "account-test",
    CLOUDFLARE_ANALYTICS_TOKEN: "test-token",
    ROW_READ_ALERT_WEBHOOK: "https://alerts.example.test/hook",
  };
  const result = await checkRowReadAlert(env, {
    fetch: async (url, init) => {
      calls.push({ url: String(url), init });
      if (String(url).includes("analytics_engine/sql")) {
        return new Response(JSON.stringify({ data: [{ rows_read: 101000000, max_call_rows: 51000 }] }), { status: 200 });
      }
      return new Response(null, { status: 204 });
    },
  });
  assert.deepEqual(result, { status: "alerted", rowsRead: 101000000, maxCallRows: 51000 });
  assert.equal(calls.length, 2);
  assert.match(calls[0].init.body, /SUM\(double3 \* _sample_interval\)/);
  assert.match(calls[0].init.body, /MAX\(double3\)/);
  const payload = JSON.parse(calls[1].init.body);
  assert.deepEqual(payload, { event: "row_read_spike", window: "1h", rowsRead: 101000000, maxCallRows: 51000 });
  assert.equal(calls[1].url, env.ROW_READ_ALERT_WEBHOOK);
});

test("below-threshold reads do not send an alert", async () => {
  let delivered = false;
  const env = {
    ROW_READ_ALERT: "on",
    CLOUDFLARE_ACCOUNT_ID: "account-test",
    CLOUDFLARE_ANALYTICS_TOKEN: "test-token",
    ROW_READ_ALERT_WEBHOOK: "https://alerts.example.test/hook",
  };
  const result = await checkRowReadAlert(env, {
    fetch: async (url) => String(url).includes("analytics_engine/sql")
      ? new Response(JSON.stringify({ data: [{ rows_read: 50000000, max_call_rows: 1000 }] }), { status: 200 })
      : (delivered = true, new Response(null, { status: 204 })),
  });
  assert.deepEqual(result, { status: "ok", rowsRead: 50000000, maxCallRows: 1000 });
  assert.equal(delivered, false);
});

test("missing analytics counts cannot be reported as healthy", async () => {
  const env = { ROW_READ_ALERT: "on", CLOUDFLARE_ACCOUNT_ID: "test", CLOUDFLARE_ANALYTICS_TOKEN: "test", ROW_READ_ALERT_WEBHOOK: "https://alerts.example.test/hook" };
  await assert.rejects(checkRowReadAlert(env, {
    fetch: async () => new Response(JSON.stringify({ data: [] }), { status: 200 }),
  }), /analytics_invalid_count/);
});
