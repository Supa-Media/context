import { expect, test } from "vitest";
import { dailyWrites } from "../functions/lib/dailyWrites";

const now = Date.parse("2026-12-30T01:49:12Z");
const env = { CLOUDFLARE_ANALYTICS_TOKEN: "fixture", CLOUDFLARE_ANALYTICS_ACCOUNT_ID: "a".repeat(32) };
const group = (date: string, rowsWritten: unknown) => ({ dimensions: { date }, sum: { rowsWritten, rowsRead: 123 } });
const good = group("2026-12-29", 1000000);
const account = (entries: unknown[]) => ({ durableObjectsPeriodicGroups: entries });
const result = (accounts: unknown[]) => ({ data: { viewer: { accounts } } });
const read = (body: unknown) => dailyWrites(env, now, async () => Response.json(body));

test("one read for complete UTC days across all namespaces with no identifiers exported", async () => {
  let body: { query: string } | undefined;
  const data = await dailyWrites(env, now, async (_, init) => {
    body = JSON.parse(String(init?.body));
    return Response.json(result([account([good, group("2026-12-27", 0)])]));
  });
  expect(body).toMatchObject({ variables: { s: "2026-12-23T00:00:00.000Z", e: "2026-12-30T00:00:00.000Z" } });
  expect(body!.query).toContain("durableObjectsPeriodicGroups");
  expect(body!.query).not.toContain("namespace");
  expect(data).toEqual({ rows: [{ day: "2026-12-27", writes: 0, reads: 123 }, { day: "2026-12-29", writes: 1000000, reads: 123 }] });
});

test("missing, incomplete, malformed or out-of-window daily reports do not manufacture a reading", async () => {
  for (const rows of [[], [good, good], [good, null], [{ ...good, sum: { rowsWritten: 1, rowsRead: -1 } }], [group("2026-12-29", -1)], [group("2026-12-29", null)], [group("2026-12-30", 10)], [group("2026-12-22", 5)]]) {
    expect(await read(result([account(rows)]))).toBeNull();
  }
  expect(await read(result([account([good]), account([good])]))).toBeNull();
  expect(await read({ ...result([account([good])]), errors: [{ message: "private" }] })).toBeNull();
  expect(await dailyWrites({}, now, async () => Response.json(result([account([good])])))).toBeNull();
  expect(await dailyWrites(env, now, async () => new Response("private", { status: 403 }))).toBeNull();
  expect(await dailyWrites(env, now, async () => { throw Error("private"); })).toBeNull();
});
