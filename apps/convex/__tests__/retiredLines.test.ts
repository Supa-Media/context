/**
 * The retired old-line rows (`functions/retiredLines.ts`): Tex's copy reads each through `/agent-texts/lab-export` with
 * every phone number as an HMAC under the one key derived for it, only behind the Worker's secret and only for the two
 * retired tables; the counts say what is left, and clearing empties both.
 */
import { describe, expect, test } from "vitest";
import { internal } from "../_generated/api";
import { createUser } from "./fixtures.helpers";
import { twoConnectedTenants } from "./controlPlane/fixtures.helpers";
import { hashedPhone, retiredLineKey } from "../functions/lib/gatewayRoutes/retiredLines";

const AGENT_SECRET = "test-agent-worker-secret-not-a-real-one";
const PHONE = "+15555550142";
const NEW_NUMBER = "+15555550199";

type T = Awaited<ReturnType<typeof twoConnectedTenants>>["t"];

async function post(t: T, body: unknown, secret = AGENT_SECRET) {
  const response = await t.fetch("/agent-texts/lab-export", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` }, body: JSON.stringify(body) });
  return { status: response.status, body: response.status === 200 ? ((await response.json()) as Record<string, unknown>) : null };
}

async function world() {
  const { t } = await twoConnectedTenants();
  const staff = await createUser(t, "staff@example.invalid");
  await t.run(async (ctx) => {
    await ctx.db.insert("texOldLine", { mode: "redirect", number: NEW_NUMBER, archiveOn: "2026-12-31", updatedAt: 1, updatedBy: staff });
    await ctx.db.insert("texChatMoves", { kind: "person", key: PHONE, status: "told", askedAt: 1, askedBy: staff, updatedAt: 2 });
    await ctx.db.insert("texChatMoves", { kind: "group", key: "f".repeat(64), status: "asked", askedAt: 1, askedBy: staff, updatedAt: 1 });
  });
  return t;
}

describe("the retired old-line rows, copied to Tex before they are cleared", () => {
  test("serves both tables whole, every phone number as its HMAC, and nothing else", async () => {
    const t = await world();
    const key = await retiredLineKey(AGENT_SECRET);
    const line = await post(t, { table: "texOldLine", cursor: null });
    expect(line.body).toMatchObject({ status: "ok", done: true });
    const [setting] = line.body?.rows as Array<Record<string, unknown>>;
    expect(setting).toMatchObject({ mode: "redirect", archiveOn: "2026-12-31", number: await hashedPhone(key, NEW_NUMBER) });
    expect(setting).toHaveProperty("_id");

    const moves = (await post(t, { table: "texChatMoves", cursor: null })).body?.rows as Array<Record<string, unknown>>;
    expect(moves).toHaveLength(2);
    expect(moves.find((m) => m.kind === "person")?.key).toBe(await hashedPhone(key, PHONE));
    expect(moves.find((m) => m.kind === "group")?.key).toBe("f".repeat(64));
    expect(JSON.stringify([setting, ...moves])).not.toMatch(/\+1555/);
    expect(String(moves[0]?.key ?? "")).toMatch(/^(hmac:[0-9a-f]{64}|f{64})$/);
  });

  test("the HMAC is keyed: another secret gives another hash, and it is not a bare SHA-256", async () => {
    const mine = await hashedPhone(await retiredLineKey(AGENT_SECRET), PHONE);
    expect(await hashedPhone(await retiredLineKey("some-other-secret-0000000000"), PHONE)).not.toBe(mine);
    const bare = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(PHONE)));
    expect(mine).not.toBe(`hmac:${[...bare].map((b) => b.toString(16).padStart(2, "0")).join("")}`);
  });

  test("refuses any other table, a bad cursor, and a caller without the Worker's secret", async () => {
    const t = await world();
    for (const body of [{ table: "users", cursor: null }, { table: "phoneLinks", cursor: null }, { table: "texReviewScores", cursor: null }, { table: "texOldLine", cursor: 5 }]) {
      expect((await post(t, body)).body).toEqual({ status: "bad_request" });
    }
    expect((await post(t, { table: "texOldLine", cursor: null }, "not-the-secret")).status).toBe(401);
  });

  test("counts what is left, and clearing empties both a step at a time", async () => {
    const t = await world();
    expect(await t.query(internal.functions.retiredLines.retiredLineCounts, {})).toEqual({ texOldLine: 1, texChatMoves: 2 });
    for (const table of ["texOldLine", "texChatMoves"] as const) {
      expect(await t.mutation(internal.functions.retiredLines.clearRetiredLineRows, { table })).toMatchObject({ more: false });
    }
    expect(await t.query(internal.functions.retiredLines.retiredLineCounts, {})).toEqual({ texOldLine: 0, texChatMoves: 0 });
  });
});
