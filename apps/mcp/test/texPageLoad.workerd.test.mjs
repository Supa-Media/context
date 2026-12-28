// What one load of the Tex page reads from its object, on the Workers runtime, where a cursor says how many rows it read
// (2026-12-25: one open page reading a long chat log three times a load put the person's object in a restart loop).
//
// The log is mostly work: tool calls with long results, and steps. Email checks and advisor asks are rare or absent, so
// a read of them with no index walks every entry the chat has.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const MCP = join(dirname(fileURLToPath(import.meta.url)), "..");
const fromWrangler = createRequire(createRequire(join(MCP, "package.json")).resolve("wrangler/package.json"));
const { build } = fromWrangler("esbuild");
const { Miniflare, convertV4MiniflareOptions } = fromWrangler("miniflare");

const TURNS = Number(process.env.TURNS ?? 5_000);
const RESULT = Number(process.env.RESULT ?? 4_000);

const WORKER = `
import { texLedger } from "./src/texStore/ledger.js";
import { pageViews } from "./src/texStore/pageViews.js";
import { sealedLedger } from "./src/texStore/sealedLedger.js";
export class Log {
  constructor(state) { this.state = state; }
  async fetch() {
    const real = this.state.storage.sql;
    let open = [];
    let chars = 0;
    const sql = { exec: (text, ...binds) => {
      const cursor = real.exec(text, ...binds);
      open.push(cursor);
      return { toArray: () => {
        const all = cursor.toArray();
        for (const row of all) if (typeof row.entry === "string") chars += row.entry.length;
        return all;
      } };
    } };
    const ledger = texLedger(sql);
    const T0 = 1_700_000_000_000;
    const result = "r".repeat(${RESULT});
    this.state.storage.transactionSync(() => {
      let n = 0;
      for (let turn = 0; turn < ${TURNS}; turn += 1) {
        const at = T0 + turn * 60_000;
        const id = "turn" + turn;
        const e = (kind, more) => ({ id: "e" + (n += 1), at, kind, turn: id, ...more });
        ledger.append("texts", [
          { id: "e" + (n += 1), at, kind: "text", eid: "p" + turn, from: { kind: "person" }, text: "ask " + turn },
          e("step", { step: "front_door" }), e("step", { step: "review" }), e("step", { step: "send" }),
          e("tool", { name: "read_note", args: { path: "a.md" }, result }), e("tool", { name: "search_web", args: {}, result }),
          e("reply", { text: "answer " + turn, ms: 5 }),
        ]);
        if (turn === 10) ledger.append("texts", [e("mail_check", { to: "jo@example.com", subject: "Friday", verdict: "unsure" })]);
      }
    });
    const views = pageViews(() => sealedLedger(ledger));
    const measure = (work) => {
      open = [];
      chars = 0;
      const answer = work();
      return { answer, rows: open.reduce((sum, cursor) => sum + cursor.rowsRead, 0), chars };
    };
    const since = T0 + ${TURNS - 5} * 60_000;
    return Response.json({
      thinking: measure(() => views.list("thinking", { chat: "texts", limit: 3, since })),
      advisor: measure(() => views.list("advisor", { chat: "texts", limit: 1, since })),
      mailcheck: measure(() => views.list("mailcheck", { chat: "texts", limit: 1, since })),
      waiting: measure(() => views.waiting("texts", { now: T0 + ${TURNS} * 60_000 })),
    });
  }
}
export default { fetch: (request, env) => env.LOG.get(env.LOG.idFromName("w")).fetch(request) };
`;

let mf;
before(async () => {
  const bundle = await build({
    stdin: { contents: WORKER, resolveDir: MCP, loader: "js" },
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    conditions: ["workerd", "worker", "browser"],
    external: ["cloudflare:*"],
    logLevel: "silent",
  });
  mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: bundle.outputFiles[0].text,
      compatibilityDate: "2026-08-01",
      compatibilityFlags: ["nodejs_compat"],
      durableObjects: { LOG: { className: "Log", useSQLite: true } },
    }),
  );
});
after(() => mf?.dispose());

test("a page load reads a bounded part of a long log, and never holds its tool results", async () => {
  const read = await (await mf.dispatchFetch("https://log.invalid/")).json();
  const cost = Object.fromEntries(Object.entries(read).map(([name, { rows, chars }]) => [name, { rows, chars }]));
  if (process.env.SHOW) console.log(cost);
  // The same answers as ever: the newest turns with their words, today's count, and the one email check, however old.
  assert.deepEqual(read.thinking.answer.items.map(({ said, reply }) => [said, reply]), [TURNS - 1, TURNS - 2, TURNS - 3].map((n) => [`ask ${n}`, `answer ${n}`]));
  assert.equal(read.thinking.answer.count, 5);
  assert.deepEqual([read.advisor.answer.items, read.advisor.answer.count], [[], 0]);
  assert.deepEqual([read.mailcheck.answer.items.map((item) => item.subject), read.mailcheck.answer.count], [["Friday"], 0]);
  // One rare kind: its own entries and no others. Before the index each of these read the whole log.
  assert.ok(cost.mailcheck.rows < 50, `mail checks read ${cost.mailcheck.rows} rows`);
  assert.ok(cost.waiting.rows < 50, `waiting read ${cost.waiting.rows} rows`);
  // The other two stop at 2,000 entries of the kinds they show.
  assert.ok(cost.thinking.rows < 6_000, `thinking read ${cost.thinking.rows} rows`);
  assert.ok(cost.advisor.rows < 8_000, `advisor read ${cost.advisor.rows} rows`);
  // 2,000 entries without what the tools answered.
  for (const [name, { chars }] of Object.entries(cost)) assert.ok(chars < 1_000_000, `${name} held ${chars} characters`);
});
