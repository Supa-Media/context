/**
 * A bot run's transcript note (`packages/shared/src/botTranscript.cjs`, written by `src/botRunner/gate.js`; SUPA-208):
 * secrets and phone numbers never reach the note, thinking never does, the path comes from the bot's own card, and
 * only the bot's own person's grant writes it. Every value here is fake.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import botTranscript from "../../../packages/shared/src/botTranscript.cjs";
import { serveRunnerGate } from "../src/botRunner/gate.js";

const { scrubSecrets, sessionPathOf, stampOf, transcriptMarkdown, MAX_TRANSCRIPT_CHARS } = botTranscript;

const SECRETS = {
  anthropic: "sk-ant-oat01-" + "Zx9".repeat(15),
  openai: "sk-proj-" + "Ab3".repeat(10),
  github: "ghp_" + "a1B2".repeat(9),
  pat: "github_pat_" + "11AB".repeat(8),
  slack: "xoxb-1234-5678-" + "abcd".repeat(4),
  aws: "AKIA" + "ABCDEFGH12345678",
  google: "AIza" + "Sy1".repeat(12),
  contextGrant: "cat_" + "f".repeat(64),
  jwt: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmYWtlIn0.c2lnbmF0dXJlLWZha2U",
  stripe: "whsec_" + "abc123".repeat(4),
  opaque: "Q7".repeat(30),
};

test("scrub: every key and token shape is replaced", () => {
  for (const [name, secret] of Object.entries(SECRETS)) {
    const out = scrubSecrets(`before ${secret} after`);
    assert.equal(out.includes(secret), false, `${name} survived`);
    assert.match(out, /before .*\[redacted\].* after/, name);
  }
  const named = scrubSecrets(`api_key=hunter2abc "password": "s3cret-pw" CLIENT_SECRET: abcdefgh token = zzzz9999`);
  for (const value of ["hunter2abc", "s3cret-pw", "abcdefgh", "zzzz9999"]) assert.equal(named.includes(value), false, value);
  assert.match(named, /api_key=\[redacted\]/);
  assert.equal(scrubSecrets("Authorization: Bearer abc.def-ghi_jkl123").includes("abc.def-ghi_jkl123"), false);
  const pem = scrubSecrets(["-----BEGIN RSA PRIVATE", "KEY-----\nMIIfake\nlines\n-----END RSA PRIVATE", "KEY----- done"].join(" "));
  assert.equal(pem.includes("MIIfake"), false);
  assert.match(pem, /done$/);
});

test("scrub: phone numbers in any common shape are replaced", () => {
  for (const phone of ["+1 212 555 0142", "+44 20 7946 0958", "(212) 555-0142", "212-555-0142", "212.555.0142", "2125550142", "+12125550142"]) {
    const out = scrubSecrets(`call ${phone} now`);
    assert.equal(out.includes(phone), false, phone);
    assert.match(out, /\[phone\]/, phone);
  }
});

test("scrub: ordinary words, dates, times, money and note paths stay", () => {
  const text = "On 2026-12-12 at 10:30 AM I spent $4.20 on 3 asks in bots/nora/ledger/mail/nora.md, author: Nora, 12 tokens.";
  assert.equal(scrubSecrets(text), text);
});

test("path: a session note sits beside the bot's card, named by its UTC start", () => {
  const at = Date.UTC(2026, 11, 12, 0, 16, 34);
  assert.equal(stampOf(at), "2026-12-12T00-16-34Z");
  assert.equal(sessionPathOf("bots/nora/ledger/about.md", at), "bots/nora/ledger/sessions/2026-12-12T00-16-34Z.md");
  assert.equal(sessionPathOf("projects/x/about.md", at), null);
  assert.equal(sessionPathOf("bots/nora/ledger/notes/about.md", at), null);
  assert.equal(sessionPathOf("bots/../ledger/about.md", at), null);
  assert.equal(sessionPathOf("bots/nora/../about.md", at), null);
});

const RUN = {
  botName: "Ledger",
  harness: "claude-code",
  model: "claude-sonnet-5-5",
  startedAt: Date.UTC(2026, 11, 12, 0, 0, 0),
  endedAt: Date.UTC(2026, 11, 12, 0, 7, 0),
  exit: 0,
  asks: [{ type: "mail", from: "@nora", note: "bots/nora/ledger/mail/nora.md", topic: "Invoices" }],
  events: [
    { who: "thinking", text: "PRIVATE REASONING" },
    { who: "bot", text: `On it. My key is ${SECRETS.anthropic}, call me at (212) 555-0142.` },
    { who: "tool", name: "mcp__context__fetch", result: `token=${"9".repeat(8)}abcd`, error: false },
    { who: "tool", name: "Bash", helper: true, result: "refused", error: true },
  ],
};

test("note: asks, words and tools in order; no thinking, no secret, no phone", () => {
  const md = transcriptMarkdown(RUN);
  assert.match(md, /^---\nkind: bot-session\nbot: "Ledger"\nharness: claude-code\nmodel: claude-sonnet-5-5\nstarted: 2026-12-12T00:00:00.000Z/);
  assert.match(md, /## Asked\n\n- mail · from @nora · note bots\/nora\/ledger\/mail\/nora\.md · topic Invoices/);
  assert.match(md, /Ran 7 min on claude-sonnet-5-5 and finished\./);
  assert.match(md, /\*\*Ledger:\*\*\n\n> On it\./);
  assert.match(md, /- Used `mcp__context__fetch`: token=\[redacted\]/);
  assert.match(md, /- Helper used `Bash` \(failed\): refused/);
  for (const leak of ["PRIVATE REASONING", SECRETS.anthropic, "555-0142", "99999999abcd"]) assert.equal(md.includes(leak), false, leak);
});

test("note: a run with too much output is cut to the size limit and says so", () => {
  const events = Array.from({ length: 400 }, (_, i) => ({ who: "bot", text: `reply ${i} ${"lorem ".repeat(600)}` }));
  const md = transcriptMarkdown({ ...RUN, events });
  assert.ok(md.length <= MAX_TRANSCRIPT_CHARS + 200);
  assert.match(md, /left out: the transcript reached its size limit/);
});

// ── The gateway's door ──

const WS = "workspace1";
const TOKEN = "cat_" + "a".repeat(64);
const CLOUD = { runs_on: "cloudflare", harness: "claude-code", billing: "subscription", model: "claude-sonnet-5-5", daily_limit: "10" };

function gate({ card = { path: "bots/nora/ledger/about.md", props: CLOUD, name: "Ledger", owner: "@nora", mine: true }, bound = { ok: true } } = {}) {
  const calls = { ended: 0, minted: 0, writes: [], bound: [] };
  const deps = {
    controlPlane: {
      botRunGrant: async () => {
        calls.minted += 1;
        return { grant: { accessToken: TOKEN, grantId: "g1", expiresAt: 1 } };
      },
      botRunEnd: async () => {
        calls.ended += 1;
        return { status: "ended" };
      },
    },
    resolve: async () => ({ workspaceId: WS, flags: [] }),
    openStore: async () => ({}),
    attach: () => {},
    findCard: async () => card,
    openKey: async () => {
      throw new Error("a transcript never opens a key");
    },
    bind: async (_store, what) => {
      calls.bound.push(what);
      return bound;
    },
    callTool: async (params) => {
      calls.writes.push(params);
      return { content: [] };
    },
  };
  return { calls, deps };
}

const env = { CONTEXT_BOT_RUNNER: "on" };
const send = (extra = {}) =>
  new Request("https://gate/runner/transcript", {
    method: "POST",
    body: JSON.stringify({ workspaceId: WS, bot: "ledger", owner: "@nora", botName: "Ledger", harness: "claude-code", model: RUN.model, startedAt: RUN.startedAt, endedAt: RUN.endedAt, exit: 0, asks: RUN.asks, events: RUN.events, ...extra }),
  });

test("door: a transcript is saved as the bot at the card's sessions path, scrubbed, and its grant ends", async () => {
  const { calls, deps } = gate();
  const answer = await (await serveRunnerGate(send({ path: "areas/elsewhere.md" }), env, deps)).json();
  assert.deepEqual(answer, { ok: true, path: "bots/nora/ledger/sessions/2026-12-12T00-00-00Z.md" });
  assert.deepEqual(calls.bound, [{ bot: "ledger", name: "Ledger" }]);
  assert.equal(calls.writes.length, 1);
  const { name, arguments: args } = calls.writes[0];
  assert.equal(name, "write");
  assert.equal(args.action, "save");
  assert.equal(args.args.path, "bots/nora/ledger/sessions/2026-12-12T00-00-00Z.md", "the runner never names the path");
  for (const leak of ["PRIVATE REASONING", SECRETS.anthropic, "555-0142"]) assert.equal(args.args.content.includes(leak), false, leak);
  assert.equal(calls.ended, 1);
});

test("door: the gateway scrubs again, whatever the runner sent", async () => {
  const { calls, deps } = gate();
  await serveRunnerGate(send({ events: [{ who: "bot", text: `raw ${SECRETS.github} +1 212 555 0142` }] }), env, deps);
  const content = calls.writes[0].arguments.args.content;
  assert.equal(content.includes(SECRETS.github), false);
  assert.equal(content.includes("555 0142"), false);
});

test("door: another person's bot, an unbound bot, or the runner off writes nothing", async () => {
  const theirs = gate({ card: { path: "bots/kim/money/about.md", props: CLOUD, name: "Money", owner: "@kim", mine: false } });
  assert.equal((await (await serveRunnerGate(send(), env, theirs.deps)).json()).skip, "not their bot");
  assert.equal(theirs.calls.writes.length, 0);
  assert.equal(theirs.calls.ended, 1);

  const unbound = gate({ bound: { error: "unbound" } });
  assert.equal((await (await serveRunnerGate(send(), env, unbound.deps)).json()).skip, "not saved");
  assert.equal(unbound.calls.writes.length, 0);
  assert.equal(unbound.calls.ended, 1);

  const off = gate();
  assert.equal((await (await serveRunnerGate(send(), {}, off.deps)).json()).skip, "off");
  assert.equal(off.calls.minted, 0);

  const notAFolder = gate({ card: { path: "areas/ledger.md", props: CLOUD, name: "Ledger", owner: "@nora", mine: true } });
  assert.equal((await (await serveRunnerGate(send(), env, notAFolder.deps)).json()).skip, "no folder");
  assert.equal(notAFolder.calls.writes.length, 0);
});

test("door: a transcript over the size limit is refused before anything is minted; a start keeps its small limit", async () => {
  const big = gate();
  const response = await serveRunnerGate(send({ events: [{ who: "bot", text: "x".repeat(210000) }] }), env, big.deps);
  assert.equal(response.status, 400);
  assert.equal(big.calls.minted, 0);
  const start = gate();
  const padded = new Request("https://gate/runner/start", { method: "POST", body: JSON.stringify({ workspaceId: WS, bot: "ledger", owner: "@nora", pad: "x".repeat(5000) }) });
  assert.equal((await serveRunnerGate(padded, env, start.deps)).status, 400);
});

test("session note keeps model failure and final check failure above a long transcript", async () => {
  const { calls, deps } = gate();
  const diagnostics = { modelExit: 1, codexFailure: "compact-429", inboxStage: "end", inboxCode: "http-503", raw: "private details" };
  await serveRunnerGate(send({ harness: "codex", exit: 75, diagnostics }), env, deps);
  const note = calls.writes[0].arguments.args.content;
  assert.match(note, /## Errors\n\n- Codex \(exit 1\).*compaction.*HTTP 429/);
  assert.match(note, /Final inbox refresh.*HTTP 503/);
  assert.ok(note.indexOf("## Errors") < note.indexOf("## Asked"));
  assert.doesNotMatch(note, /private details/);
});

test("session errors never echo untrusted diagnostics or invent a model failure", () => {
  const diagnostics = { modelExit: 0, inboxStage: "start", inboxCode: "private details" };
  const note = transcriptMarkdown({ ...RUN, exit: 75, diagnostics });
  assert.match(note, /Initial inbox check/);
  assert.doesNotMatch(note, /private details|model run failed/);
  const bad = transcriptMarkdown({ ...RUN, exit: 1, diagnostics: { codexFailure: "private details", modelExit: "user@example.org" } });
  assert.doesNotMatch(bad, /private details|user@example/);
  assert.doesNotMatch(transcriptMarkdown({ ...RUN, exit: 0 }), /## Errors/);
  assert.match(transcriptMarkdown({ ...RUN, exit: null }), /before it could record an exit code/);
  assert.match(transcriptMarkdown({ ...RUN, exit: 124 }), /timed out/);
});
