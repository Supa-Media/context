/** The bots' own chats in a whole-workspace Download as folders (`features/console/files/botStoresDownload.ts`). */

import { describe, expect, test } from "@jest/globals";
import { type BotStoresTarget, collectBotStores } from "../features/console/files/botStoresDownload";

const BOT = "0199a000-0000-7000-8000-000000000001";
const OTHER = "0199a000-0000-7000-8000-000000000002";
type Answer = [number, unknown];

/** A gateway answering by the asked body, and what it was asked with which token. */
function gateway(answer: (body: Record<string, unknown>, token: string) => Answer) {
  const asked: { url: string; token: string; body: Record<string, unknown> }[] = [];
  const mints: unknown[] = [];
  const target: BotStoresTarget = { origin: "https://mcp.example.test", slug: "team", mint: async (refresh) => (mints.push(refresh), `token-${mints.length}`) };
  const fetchImpl = (async (url: string, init: { headers: Record<string, string>; body: string }) => {
    const [body, token] = [JSON.parse(init.body), init.headers.authorization.replace("Bearer ", "")];
    asked.push({ url, token, body });
    const [status, reply] = answer(body, token);
    return { status, json: async () => reply };
  }) as unknown as typeof fetch;
  return { asked, mints, run: () => collectBotStores(target, fetchImpl) };
}

const page = (lines: string[], next: number | null = null): Answer => [200, { kind: "botLedger", manifest: '{"count":2}', lines, next }];
const good = (body: Record<string, unknown>): Answer =>
  body.bot === undefined
    ? [200, { kind: "botStores", bots: [{ bot: BOT, name: "ledger" }, { bot: OTHER, name: "helper" }] }]
    : body.chat === undefined
      ? [200, { kind: "botChats", chats: ["texts"] }]
      : body.after === undefined
        ? page(['{"seq":1}'], 1)
        : page(['{"seq":2}']);

describe("collectBotStores", () => {
  test("every bot's chat is one file under its name and id, read to the end", async () => {
    const it = gateway(good);
    const outcome = await it.run();
    expect(outcome.short).toBe(false);
    expect(outcome.entries.map((entry) => entry.path)).toEqual([`.context/bots/ledger-${BOT}/texts.json`, `.context/bots/helper-${OTHER}/texts.json`]);
    expect(JSON.parse(new TextDecoder().decode(outcome.entries[0].bytes))).toEqual({ manifest: { count: 2 }, entries: [{ seq: 1 }, { seq: 2 }] });
    expect(it.asked[0].url).toBe("https://mcp.example.test/@team/files/bot-stores");
    expect(it.mints).toEqual([false]);
  });

  test("one bot that can't be read is short, and the rest are kept", async () => {
    const outcome = await gateway((body) => (body.bot === BOT ? [503, { error: "unavailable" }] : good(body))).run();
    expect(outcome.short).toBe(true);
    expect(outcome.entries.map((entry) => entry.path)).toEqual([`.context/bots/helper-${OTHER}/texts.json`]);
  });

  test("a page that fails part way leaves that chat out and says so", async () => {
    const outcome = await gateway((body) => (body.after !== undefined ? [500, null] : good(body))).run();
    expect(outcome).toEqual({ entries: [], short: true });
  });

  test("a workspace with no bot stores is not short; any other refusal is", async () => {
    expect(await gateway(() => [409, { error: "not_object" }]).run()).toEqual({ entries: [], short: false });
    for (const answer of [[409, { error: "conflict" }], [403, { error: "forbidden" }], [200, { kind: "botStores" }], [200, null]] as Answer[]) {
      expect(await gateway(() => answer).run()).toEqual({ entries: [], short: true });
    }
    expect(await collectBotStores({ origin: null, mint: async () => "t" })).toEqual({ entries: [], short: false });
  });

  test("a grant that ran out part way is minted again once", async () => {
    const it = gateway((body, token) => (token === "token-1" && body.chat !== undefined ? [401, null] : good(body)));
    expect((await it.run()).short).toBe(false);
    expect(it.mints).toEqual([false, { rejected: "token-1" }]);
  });

  test("a name that would climb out of its folder never reaches the archive", async () => {
    for (const chat of ["../../index", ".hidden", "a/b", ""]) {
      const outcome = await gateway((body) => (body.bot !== undefined && body.chat === undefined ? [200, { chats: [chat] }] : good(body))).run();
      expect(outcome).toEqual({ entries: [], short: true });
    }
    const named = await gateway((body) => (body.bot === undefined ? [200, { bots: [{ bot: BOT, name: "../x" }] }] : good(body))).run();
    expect(named.entries.map((entry) => entry.path)).toEqual([`.context/bots/${BOT}/texts.json`]);
  });
});
