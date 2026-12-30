// Test wire bridge only. Each stub gets a fresh directory. Launching the
// binary on every fetch also exercises persistence between operations.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import wire from "../../packages/shared/src/texContract/texStoreWire.cjs";

const binary = fileURLToPath(new URL("../target/debug/context-compat", import.meta.url));
const root = mkdtempSync(join(tmpdir(), "context-parity-"));
const directories = new WeakMap();
const operations = new Set();
let calls = 0;
let broken = false;

export async function serveWorkspaceStore(store, request) {
  try {
    if (!directories.has(store)) directories.set(store, mkdtempSync(join(root, "object-")));
    const { op, ...fields } = wire.unpack(request.headers.get(wire.CALL));
    const options = { sealsChats: store.access?.sealsChats(), chatHomes: store.access?.chatHomes() };
    const raw = op === "put" || op === "get";
    const query = raw ? fields : await request.json();
    if (op === "put") query.text = await request.text();
    const answer = JSON.parse(execFileSync(binary, [directories.get(store)], {
      input: JSON.stringify({ op, query, options }),
      encoding: "utf8",
      timeout: 10000,
    }));
    calls++;
    if (answer.ok === false) {
      assert.equal(typeof answer.error, "string");
      assert.notEqual(answer.error, "internal", answer.message);
      return Response.json({ error: answer.error, message: answer.message ?? answer.error }, { status: 422 });
    }
    assert.equal(answer.ok, true);
    assert.ok(Object.hasOwn(answer, "result"));
    operations.add(op);
    const { result } = answer;
    if (!raw) return Response.json(result);
    if (result === null) return new Response(null, { headers: { [wire.META]: wire.pack(null) } });
    const { text, ...meta } = result;
    if (op === "get" && text !== undefined) meta.hasBody = true;
    return new Response(meta.hasBody ? text : null, { headers: { [wire.META]: wire.pack(meta) } });
  } catch (error) {
    // An assert.rejects case must never pass because the bridge crashed.
    broken = true;
    throw error;
  }
}

export function report(passed) {
  assert.ok(!broken, "A transport failure was mistaken for an expected rejection");
  for (const op of ["ws.rows.put", "ws.read", "ws.rows.lookup", "ws.rows.list", "get", "put"]) {
    assert.ok(operations.has(op), `Missing successful Rust call for ${op}`);
  }
  console.log(`${passed} passed, zero skipped. ${calls} Rust calls, ${operations.size} distinct successful operations.`);
}

export function cleanup() {
  rmSync(root, { recursive: true, force: true });
}
