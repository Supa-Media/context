// A managed bot's "I've stopped" mail (`src/botRunner/notices.js`, SUPA-313) through the real mail tool and the real
// workspace object's chart, from the notes as production has them: nobody has joined, and the manager holds a position.
// Every notice was refused there while tests that stubbed the mail step passed. Invented bots, people and positions.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import mail from "../../../packages/shared/src/mail.cjs";
import { serveRunnerGate } from "../src/botRunner/gate.js";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { toolArgumentRefusal } from "../src/tools/advertised.js";
import { toolMailNote } from "../src/tools/notes/mail.js";
import { translateV2Params } from "../src/tools/v2/translate.js";
import { preparePositions } from "../src/workspaceStore/positionMail.js";
import { servePositionMail } from "../src/workspaceStore/positionConversations.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { seedChart } from "./orgSeats.mjs";
import { withServedTree } from "./servedTree.mjs";

const WS = "workspace1";
const TOKEN = "cat_" + "a".repeat(64);
const CLOUD = { runs_on: "cloudflare", harness: "claude-code", billing: "subscription", model: "claude-sonnet-5-5", daily_limit: "10" };
const OWN = "bots/nora/ledger/mail/nora.md";
const cardNote = (holder, handle, mailName = handle, owner = "nora") => `---\nholder: ${holder}\nkind: agent\nbot: ${handle}\nmail_name: ${mailName}\nbelongs_to: "@${owner}"\nreach: webhook\n---\n\n# ${holder}\n`;
const seat = (id, actor, parent = null) => ({ id, kind: "bot", actor, aliases: [], parent, areas: [], path: `organization/positions/${id}.md` });

function sqlite() {
  const db = new DatabaseSync(":memory:");
  return { exec: (q, ...args) => { const rows = db.prepare(q).all(...args); return { toArray: () => rows }; } };
}

/** Ledger's workspace: its card, a mail note with only its heading, and `seats` as the org chart. */
async function world({ seats = [], reportsTo = "Atlas" } = {}) {
  const base = createMemoryStore();
  await base.put("bots/nora/ledger/about.md", cardNote("Ledger", "ledger"));
  await base.put("bots/nora/atlas/about.md", cardNote("Atlas", "atlas"));
  await base.put("bots/nora/big-wren/about.md", cardNote("Big Wren", "big-wren", "scout"));
  await base.put(OWN, "# Mail with Ledger\n");
  const folders = ["inbox", "bots"].map((prefix) => ({ prefix, visibility: "team" }));
  const store = withPrivacyAuthority(withServedTree(base), {
    rules: { etag: "rows-v1", accessVersion: 1, folders, notes: [] },
    async setAccess(change) { return { ok: true, version: (change.expectedVersion ?? 1) + 1 }; },
  });
  const served = store.treeFacts;
  store.treeFacts = async (request) => (request.ask === "jobs" ? { served: true, jobs: { areas: "areas", projects: "projects" }, roots: ["areas", "projects"] } : served(request));
  store.treeEntries = async () => (await base.list({})).objects;
  store.objectReading = { client: { mail: { bound: async () => ({ served: true, bots: [{ bot: "ledger", name: "Ledger" }] }) } }, home: "object", behind: false, scope: "team", names: [], workspaceId: WS, userId: "u1" };
  const sql = sqlite();
  preparePositions(sql);
  assert.equal(seedChart(sql, { mailSeats: seats, links: [] }).ok, true);
  const bots = { cardOfMail: () => ({ props: { belongs_to: "@nora" } }), mailOf: (name) => name };
  store.objectBots = { position: async (action, fields) => servePositionMail(sql, bots, { action, audience: "member", userId: "u1", ...fields }, { sees: () => true, pathOf: () => null, routing: { hold: [] } }) };
  const rules = folders.map(({ prefix, visibility }) => ({ prefix, vis: visibility }));
  const actor = { workspaceId: WS, workspaceSlug: "team", workspaceKind: "shared", client: "Ledger · @nora", clientName: "Ledger", grantId: "grant-1", name: "@nora", role: "editor" };
  const deps = {
    controlPlane: { botRunGrant: async () => ({ grant: { accessToken: TOKEN, grantId: "g1", expiresAt: 1 } }), botRunEnd: async () => ({ status: "ended" }) },
    resolve: async () => ({ workspaceId: WS, flags: [] }),
    openStore: async () => store,
    attach: () => {},
    findCard: async () => ({ path: "bots/nora/ledger/about.md", props: { ...CLOUD, ...(reportsTo ? { reports_to: reportsTo } : {}) }, name: "Ledger", owner: "@nora", mine: true }),
    openKey: async () => null,
    bind: async () => ({ ok: true }),
    // The arguments go through the same renaming and schema check as any client's call, then the real mail step.
    callTool: async (params) => {
      const { name, arguments: args } = translateV2Params(params, store).params;
      const refusal = toolArgumentRefusal(name, args);
      if (refusal) return refusal;
      store.actor = actor;
      return toolMailNote(store, "team", rules, new PrivacyOverrides(), args);
    },
  };
  const lines = async (path) => mail.parseMail((await (await base.get(path))?.text()) ?? "").events.filter((event) => event.kind === "mail");
  /** Asks the gate and answers with what it said and what it logged. */
  const ask = async (path, body) => {
    const logged = [];
    const original = console.log;
    console.log = (line) => logged.push(String(line));
    try {
      const request = new Request(`https://gate${path}`, { method: "POST", body: JSON.stringify({ workspaceId: WS, bot: "ledger", owner: "@nora", botName: "Ledger", ...body }) });
      const answer = await (await serveRunnerGate(request, { CONTEXT_BOT_RUNNER: "on" }, deps)).json();
      return { answer, logged: logged.join("\n") };
    } finally {
      console.log = original;
    }
  };
  const pause = () => ask("/runner/start", { spentUsd: 10, raisedUsd: 0, pausedMailed: false, inject: true });
  const alert = (why) => ask("/runner/alert", { why, words: "x" });
  return { pause, alert, lines, base };
}

test("a pause reaches the person in a mail note nobody joined, and the manager as an ask to its position", async () => {
  const { pause, lines } = await world({ seats: [seat("pos-2", "atlas"), seat("pos-7", "ledger", "pos-2")] });
  const { answer, logged } = await pause();
  assert.equal(answer.skip, "limit");
  assert.doesNotMatch(logged, /pause_mail_failed/);
  assert.match(logged, /"event":"pause_mail",.*"mailed":true/);
  const [told, ...rest] = await lines(OWN);
  assert.equal(rest.length, 0);
  assert.equal(told.from, "ledger");
  assert.match(told.text, /Automatic notice, sent by Context for me: .*I've paused: I spent \$10 of my \$10 limit today\..*Raise for today/);
  const [asked, ...others] = await lines("inbox/mail/direct/pos-2--pos-7.md");
  assert.equal(others.length, 0);
  assert.deepEqual([asked.from, asked.to, asked.mailKind], ["ledger", "role:pos-2", "ask"], "a plain note would wake no bot");
  assert.match(asked.text, /I've paused.*@nora raises my limit/);
});

test("a bot with several positions writes from the one that reports to its manager", async () => {
  const { pause, lines } = await world({ seats: [seat("pos-2", "atlas"), seat("pos-6", "ledger", "pos-9"), seat("pos-7", "ledger", "pos-2"), seat("pos-9", "wren")] });
  const { logged } = await pause();
  assert.doesNotMatch(logged, /pause_mail_failed/);
  assert.equal((await lines("inbox/mail/direct/pos-2--pos-7.md")).length, 1);
});

test("a manager bot with no position is asked in the note between the two bots; a person who manages is told in theirs with the bot", async () => {
  const bot = await world();
  assert.doesNotMatch((await bot.pause()).logged, /pause_mail_failed/);
  const [asked] = await bot.lines("inbox/mail/direct/bot-atlas--bot-ledger.md");
  assert.deepEqual([asked?.to, asked?.mailKind], ["atlas", "ask"]);
  const person = await world({ reportsTo: "@omar" });
  assert.doesNotMatch((await person.pause()).logged, /pause_mail_failed/);
  assert.equal((await person.lines("bots/nora/ledger/mail/omar.md")).length, 1);
});

test("a manager named as people call it is found by its card, and asked by its mail name", async () => {
  for (const reportsTo of ["Big Wren", "big-wren", "scout"]) {
    const seated = await world({ reportsTo, seats: [seat("pos-2", "scout"), seat("pos-7", "ledger", "pos-2")] });
    assert.match((await seated.pause()).logged, /"event":"pause_mail",/, reportsTo);
    assert.equal((await seated.lines("inbox/mail/direct/pos-2--pos-7.md"))[0]?.to, "role:pos-2", reportsTo);
    const seatless = await world({ reportsTo });
    assert.match((await seatless.pause()).logged, /"event":"pause_mail",/, reportsTo);
    assert.equal((await seatless.lines("inbox/mail/direct/bot-ledger--bot-scout.md"))[0]?.to, "scout", reportsTo);
  }
  const nobody = await world({ reportsTo: "../../Some One" });
  assert.match((await nobody.pause()).logged, /pause_mail_failed.*no bot of that name has a card here/, "never a path of its own making");
  assert.equal((await nobody.lines(OWN)).length, 1, "and the person is still told");
});

test("of two people's bots that share a name, the paused bot's person's own is told", async () => {
  const twins = async (options) => {
    const made = await world({ reportsTo: "Big Wren", ...options });
    // Omar's came first, so it signs with the plain name.
    await made.base.put("bots/omar/big-wren/about.md", cardNote("Big Wren", "big-wren", "big-wren", "omar"));
    return made;
  };
  const seated = await twins({ seats: [seat("pos-2", "big-wren"), seat("pos-3", "scout"), seat("pos-7", "ledger", "pos-3")] });
  assert.match((await seated.pause()).logged, /"event":"pause_mail",/);
  assert.equal((await seated.lines("inbox/mail/direct/pos-3--pos-7.md"))[0]?.to, "role:pos-3");
  assert.equal((await seated.lines("inbox/mail/direct/pos-2--pos-7.md")).length, 0, "Omar's bot hears nothing");
  const seatless = await twins();
  assert.match((await seatless.pause()).logged, /"event":"pause_mail",/);
  assert.equal((await seatless.lines("inbox/mail/direct/bot-ledger--bot-scout.md"))[0]?.to, "scout");
});

test("a manager's exact mail name is that bot, though other people's bots are called by the same word", async () => {
  // The person's own Big Wren signs `scout`, and Omar has a bot called Scout.
  const own = async (options) => {
    const made = await world({ reportsTo: "scout", ...options });
    await made.base.put("bots/omar/scout/about.md", cardNote("Scout", "scout", "scout-omar", "omar"));
    return made;
  };
  // Nora has no Muse; Omar's signs `muse` and Pia's `muse-pia`.
  const others = async (options) => {
    const made = await world({ reportsTo: "muse", ...options });
    await made.base.put("bots/omar/muse/about.md", cardNote("Muse", "muse", "muse", "omar"));
    await made.base.put("bots/pia/muse/about.md", cardNote("Muse", "muse", "muse-pia", "pia"));
    return made;
  };
  for (const [make, mailName, other] of [[own, "scout", "scout-omar"], [others, "muse", "muse-pia"]]) {
    const seated = await make({ seats: [seat("pos-2", other), seat("pos-3", mailName), seat("pos-7", "ledger", "pos-3")] });
    assert.match((await seated.pause()).logged, /"event":"pause_mail",/, mailName);
    assert.equal((await seated.lines("inbox/mail/direct/pos-3--pos-7.md")).length, 1, mailName);
    const seatless = await make();
    assert.match((await seatless.pause()).logged, /"event":"pause_mail",/, mailName);
    assert.equal((await seatless.lines(`inbox/mail/direct/bot-ledger--bot-${mailName}.md`))[0]?.to, mailName);
  }
  const shared = await world({ reportsTo: "Big Finch" });
  await shared.base.put("bots/omar/big-finch/about.md", cardNote("Big Finch", "big-finch", "big-finch", "omar"));
  await shared.base.put("bots/pia/big-finch/about.md", cardNote("Big Finch", "big-finch", "big-finch-pia", "pia"));
  assert.match((await shared.pause()).logged, /pause_mail_failed.*two bots answer to that name/, "a shared name is never guessed");
});

test("an alert reaches the person, and a second one while its thread is open joins that thread", async () => {
  const { alert, lines } = await world();
  for (let i = 0; i < 2; i += 1) {
    const { answer, logged } = await alert("stuck");
    assert.deepEqual(answer, { ok: true }, logged);
    assert.match(logged, /"event":"alert".*"mailed":true/);
  }
  const told = await lines(OWN);
  assert.equal(told.length, 2);
  assert.match(told[0].text, /Automatic notice, sent by Context for me: .*mail waiting.*You don't need to do anything/, "says who sent it, and that nothing is needed");
  assert.equal(told[1].replyTo, told[0].at);
});

test("a refused notice says why in the log, and one refusal does not stop the other notice", async () => {
  const { alert, pause, lines, base } = await world();
  await base.delete("bots/nora/ledger/about.md");
  await base.delete(OWN);
  const failed = await alert("stuck");
  assert.deepEqual(failed.answer, { skip: "not mailed" });
  assert.match(failed.logged, /"mailed":false,"refused":".*not found/i);
  assert.match((await pause()).logged, /pause_mail_failed.*nora: .*not found/i);
  assert.equal((await lines("inbox/mail/direct/bot-atlas--bot-ledger.md")).length, 1);
});
