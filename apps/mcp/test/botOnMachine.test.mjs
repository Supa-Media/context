/**
 * A bot whose card says `runs_on: computer`, run on a computer its people lend (`src/botRunner/machineRun.js`,
 * `machineRunGate.js`; docs/decisions/app-and-console/computers.md). The workspace object's real machine rows, sockets
 * and validator, an in-memory SQLite, a fake runner that records every frame it is sent, and a fake control plane.
 * Fake values throughout.
 *
 * Sabotage record (each applied alone, the named tests observed failing, reverted): no `needsSecrets` refusal; the
 * computer's owner named as the bot's owner; every event sent to Tex; no computer branch in `viaRunner`; `finishRun`
 * not calling `finish`; an assignment's own fields placed after the bot's. The `bots` refusal itself is held by
 * `machineBots.test.mjs`, because `ws.machine.assign` admits again.
 */
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { runAct } from "../src/botRunner/appRoute.js";
import { runLines } from "../src/botRunner/cardLines.js";
import { BOT_COMPUTER_OP, botComputers } from "../src/botRunner/machineRun.js";
import { environmentNeedsSecrets } from "../src/botRunner/machineRunGate.js";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { MACHINE_HEADER, machineSockets } from "../src/workspaceStore/machineSockets.js";
import { serveMachineCall } from "../src/workspaceStore/serveMachines.js";
import botPresence from "../../../packages/shared/src/botPresence.cjs";
import botRunner from "../../../packages/shared/src/botRunner.cjs";
import featureFlags from "../../../packages/shared/src/texShared/flags.cjs";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { durableSqlite } from "./durableSqlite.mjs";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { FACTS, fakeSocket, keyPair, protocol } from "./machineWorld.mjs";
import { withServedTree } from "./servedTree.mjs";
import { COMPUTER, ENV, MAIL_TEXT, MINUTE, NEW, SECRET, TOKEN, WS, running, world } from "./botOnMachineWorld.mjs";

test("the card's word: computer is a place of its own, never Cloudflare, and names any computer or one id", () => {
  assert.deepEqual([...botRunner.RUNS_ON], ["self-hosted", "cloudflare", "computer"]);
  assert.equal(botRunner.runsOnComputer(COMPUTER), true);
  assert.equal(botRunner.runsOnCloudflare(COMPUTER), false);
  assert.equal(botRunner.runsOnComputer({ runs_on: "cloudflare", harness: "claude-code" }), false);
  assert.equal(botRunner.runsOnComputer({}), false);
  assert.deepEqual(botRunner.fallbacksOf({ ...COMPUTER, fallback: "codex" }), []);
  assert.equal(botRunner.runSettings(COMPUTER).computer, "any");
  assert.equal(botRunner.runSettings({ ...COMPUTER, computer: "mch_7" }).computer, "mch_7");
  // A word that is no id is no computer at all, never "any".
  for (const bad of ["../mch", "mch 7", "a".repeat(65), "mch;rm", 7]) assert.equal(botRunner.runSettings({ ...COMPUTER, computer: bad }).computer, null, String(bad));
  // Presence reads it as a bot Context runs, and says where.
  assert.deepEqual(botPresence.presenceOf({ props: COMPUTER, checkedAt: 5, now: 10 }), { state: "online", missed: 0, lastAt: 5, managed: true, on: "computer" });
  assert.deepEqual(botPresence.presenceOf({ props: { runs_on: "cloudflare", harness: "claude-code" }, checkedAt: 5, now: 10 }), { state: "online", missed: 0, lastAt: 5, managed: true });
  // `manage set_area` sets which computer, and refuses words that are no id.
  assert.deepEqual(runLines({ computer: "mch_7" }).lines, [["computer", "mch_7"]]);
  assert.deepEqual(runLines({ computer: "any" }).lines, [["computer", "any"]]);
  assert.deepEqual(runLines({ computer: null }).lines, [["computer", null]]);
  assert.match(runLines({ computer: "../etc" }).error, /^invalid: bot\.computer/);
});

test("an item for a computer bot is assigned to an admitting machine as a bot's run, with the bot's grant", async () => {
  const { w, server, assign } = await running();
  assert.equal(w.assigns(server).length, 1);
  assert.equal(assign.kind, "bot");
  assert.equal(assign.folder, "@work");
  assert.equal(assign.tool, "claude");
  assert.equal(assign.computerUse, false);
  assert.equal(assign.permission, "full");
  assert.equal(assign.jobId, "bot_ledger");
  assert.deepEqual(assign.grant, { token: `${TOKEN}nora.1`, expiresAt: w.clock.at + 60 * MINUTE, mcpUrl: "https://mcp.example.invalid/mcp" });
  // Two hours at most; here the grant's own hour ends it sooner.
  assert.ok(assign.deadline <= w.clock.at + 2 * 60 * MINUTE);
  assert.equal(assign.deadline, w.clock.at + 60 * MINUTE);
  assert.match(assign.brief, /What woke you: mail in the note bots\/nora\/ledger\/mail\/nora\.md/);
  assert.match(assign.settings.systemPrompt, /You are Ledger, a bot in a Context workspace/);
  assert.equal(assign.settings.claudeModel, undefined, "no model is named unless the card names one");
  // The grant was minted for the card's owner and bound as the bot, and the row says where it runs.
  assert.deepEqual(w.calls.minted, [{ workspaceId: WS, owner: "@nora", bot: "ledger" }]);
  assert.deepEqual(w.calls.bound, [{ bot: "ledger", name: "Ledger" }]);
  assert.equal(w.calls.ended.length, 0);
  assert.equal(w.row().state, "running");
  assert.equal(w.machines.liveRuns("mch_nora")[0].chat, "bot");
  assert.deepEqual(w.computers.status("ledger").computer, { id: "mch_nora", name: "mch_nora name" });
});

test("mail text never reaches the pending row or the frame; only the item's kind and note path are kept", async () => {
  const w = world();
  await w.deliver({ type: "ask", topic: "payroll", thread: "t_abc" });
  const kept = JSON.stringify(w.sql.exec("SELECT * FROM ws_bot_computer").toArray());
  assert.equal(kept.includes(MAIL_TEXT), false);
  assert.equal(kept.includes("payroll"), false, "not even its topic");
  assert.deepEqual(Object.keys(w.row()).sort(), ["again", "asks", "bot", "cut", "due_at", "first_at", "grant_hash", "hold", "items", "kind", "last_at", "machine", "note", "owner", "owner_id", "reason", "reason_at", "run", "state", "state_at", "tries", "try_at", "urgent"]);
  assert.equal(w.row().kind, "ask");
  assert.equal(w.row().note, "bots/nora/ledger/mail/nora.md");
  // An ask waits for its batch; once that is over, the computer that connects takes it.
  w.clock.at += 16 * MINUTE;
  const machine = await w.add("mch_nora", "user_nora");
  const server = await w.connect(machine);
  assert.equal(w.assigns(server).length, 1);
  assert.equal(JSON.stringify(server.sent).includes(MAIL_TEXT), false);
  assert.equal(JSON.stringify(server.sent).includes("payroll"), false);
});

test("a bot whose environment holds a secret is refused needsSecrets: nothing is assigned and no secret reaches a frame", async () => {
  const cards = { ledger: { path: "bots/nora/ledger/about.md", slug: "ledger", ownerFolder: "nora", props: { ...COMPUTER, environment: "prod" } } };
  const vault = [{ id: "v1", meta: { createdBy: "user_nora", runnerNetwork: { environment: "prod", host: "api.example.invalid", header: "Authorization", scheme: "Bearer" }, value: SECRET } }];
  const w = world({ cards, environmentNote: "---\nnetwork: allowlist\nhosts: [api.example.invalid]\n---\n", vault });
  const machine = await w.add("mch_nora", "user_nora");
  const server = await w.connect(machine);
  await w.deliver();
  assert.equal(w.assigns(server).length, 0);
  assert.equal(w.machines.liveRuns("mch_nora").length, 0);
  assert.equal(w.row().state, "waiting");
  assert.equal(w.row().reason, "needsSecrets");
  assert.equal(JSON.stringify(server.sent).includes(SECRET), false);
  assert.equal(JSON.stringify(server.sent).includes("api.example.invalid"), false);
  // The grant minted for the check is ended, and the app is told why it waits.
  assert.equal(w.calls.ended.length, w.calls.minted.length);
  assert.equal(w.computers.status("ledger").waiting.reason, "needsSecrets");
  // No machine event lifts it: the computer reporting ready mints nothing more.
  const minted = w.calls.minted.length;
  await w.frame(server, { type: "status", ready: true, busy: 0, freeMemoryMb: 4000 });
  assert.equal(w.calls.minted.length, minted);
  assert.equal(w.assigns(server).length, 0);
});

test("what counts as needing secrets: a repository, a network secret, an environment sign-in, or a vault that can't be read", async () => {
  const plain = { name: "prod", network: "allowlist", hosts: ["example.invalid"], repos: [], setup: "echo hi", variables: { NODE_ENV: "test" } };
  const none = { list: async () => [{ id: "v9", meta: { runnerNetwork: { environment: "other" } } }, { id: "v8", meta: { type: "login" } }] };
  assert.equal(await environmentNeedsSecrets({}, null, none), false, "no environment at all");
  assert.equal(await environmentNeedsSecrets({}, plain, none), false, "an allowlist, a setup script and variables");
  assert.equal(await environmentNeedsSecrets({}, { ...plain, repos: ["acme/app"] }, none), true, "a repository's token is Context's");
  assert.equal(await environmentNeedsSecrets({}, plain, { list: async () => [{ id: "v1", meta: { runnerNetwork: { environment: "prod" } } }] }), true);
  assert.equal(await environmentNeedsSecrets({}, plain, { list: async () => [{ id: "v2", meta: { runnerEnvironment: { environment: "prod", harness: "claude-code" } } }] }), true);
  await assert.rejects(environmentNeedsSecrets({}, plain, { list: async () => { throw new Error("down"); } }));

  // Each of them holds the bot back, end to end.
  for (const [options, reason] of [
    [{ environmentNote: "---\nrepos: [acme/app]\n---\n" }, "needsSecrets"],
    [{ environmentNote: "---\nnetwork: full\n---\n", vault: [{ id: "v2", meta: { runnerEnvironment: { environment: "prod", harness: "codex" } } }] }, "needsSecrets"],
    [{ environmentNote: "---\nnetwork: full\n---\n", vaultThrows: true }, "vaultUnread"],
    [{ environmentNote: null }, "environment"],
  ]) {
    const w = world({ ...options, cards: { ledger: { path: "bots/nora/ledger/about.md", slug: "ledger", ownerFolder: "nora", props: { ...COMPUTER, environment: "prod" } } } });
    const server = await w.connect(await w.add("mch_nora", "user_nora"));
    await w.deliver();
    assert.equal(w.row().reason, reason);
    assert.equal(w.assigns(server).length, 0, reason);
  }
  // An environment with only an allowlist and variables runs.
  const ok = world({ environmentNote: "---\nnetwork: allowlist\nhosts: [example.invalid]\n---\n\n## Variables\n\n```\nNODE_ENV=test\n```\n", cards: { ledger: { path: "bots/nora/ledger/about.md", slug: "ledger", ownerFolder: "nora", props: { ...COMPUTER, environment: "prod" } } } });
  const server = await ok.connect(await ok.add("mch_nora", "user_nora"));
  await ok.deliver();
  assert.equal(ok.assigns(server).length, 1);
});

test("another person's bot is refused on a computer lent only to its owner's own", async () => {
  const cards = { digest: { path: "bots/ade/digest/about.md", slug: "digest", ownerFolder: "ade", props: { ...COMPUTER, computer: "mch_nora", belongs_to: "@ade", holder: "Digest" } } };
  const w = world({ cards });
  const machine = await w.add("mch_nora", "user_nora", { bots: "mine" });
  const server = await w.connect(machine);
  await w.deliver({ bot: "digest", note: "bots/ade/digest/mail/ade.md", from: "@ade" });
  assert.equal(w.assigns(server).length, 0);
  assert.equal(w.machines.liveRuns("mch_nora").length, 0);
  assert.equal(w.row("digest").reason, "botsNotAllowed");
  assert.equal(w.calls.ended.length, w.calls.minted.length, "the grant minted to learn whose bot it is was ended");
  // Whose bot it is is the grant's person. A caller that names the computer's owner changes nothing.
  const lied = await w.computers.place({ bot: { ownerId: "user_ade", name: "digest" }, want: { machineId: "mch_nora", tool: "claude" }, assign: { jobId: "bot_digest", part: 1, permission: "full", brief: "x", grant: { token: TOKEN, expiresAt: w.clock.at + MINUTE, mcpUrl: "https://mcp.example.invalid/mcp" }, fromOwner: true, askerId: "user_nora", chat: "chat_owner" } });
  assert.deepEqual(lied, { ok: false, code: "botsNotAllowed" });
  // And nothing in an assignment's fields can turn it into a job, another folder or the screen.
  w.machines.set("mch_nora", { bots: "workspace" });
  const placed = await w.computers.place({ bot: { ownerId: "user_ade", name: "digest" }, want: { machineId: "mch_nora", tool: "claude" }, assign: { jobId: "bot_digest", part: 1, permission: "full", brief: "x", grant: { token: TOKEN, expiresAt: w.clock.at + MINUTE, mcpUrl: "https://mcp.example.invalid/mcp" }, kind: "job", folder: "/srv/code", computerUse: true, machineId: "mch_other" } });
  assert.equal(placed.ok, true);
  const sent = w.assigns(server)[0];
  assert.deepEqual([sent.kind, sent.folder, sent.computerUse, sent.fromOwner], ["bot", "@work", false, false]);
  // Once its owner lends it to every bot of the workspace, the waiting bot is taken when the run before it ends.
  await w.frame(server, { type: "result", runId: placed.runId, outcome: "finished", answer: "", wallMs: 5 });
  assert.equal(w.assigns(server).length, 2);
  assert.equal(w.row("digest").state, "running");
});

test("any computer means any its owner owns: a colleague's, lent to every bot here, is taken only by name", async () => {
  const card = (props = {}) => ({ path: "bots/ade/digest/about.md", slug: "digest", ownerFolder: "ade", props: { ...COMPUTER, belongs_to: "@ade", holder: "Digest", ...props } });
  const message = { bot: "digest", note: "bots/ade/digest/mail/ade.md", from: "@ade" };
  // No line, an empty one and the word itself are all "any". None of them is a yes to a colleague's computer.
  for (const props of [{}, { computer: "" }, { computer: "any" }]) {
    const w = world({ cards: { digest: card(props) } });
    const server = await w.connect(await w.add("mch_nora", "user_nora", { bots: "workspace" }));
    await w.deliver(message);
    w.clock.at += 10 * MINUTE;
    await w.computers.run();
    await w.settle();
    assert.equal(w.assigns(server).length, 0, JSON.stringify(props));
    assert.equal(w.machines.liveRuns("mch_nora").length, 0);
    assert.deepEqual([w.row("digest").state, w.row("digest").reason], ["waiting", "noComputer"]);
    assert.equal(w.calls.ended.length, w.calls.minted.length, "no grant outlives the refusal");
    // Its owner's own computer connects: that one takes it, and the colleague's still gets nothing.
    const own = await w.connect(await w.add("mch_zade", "user_ade"));
    w.clock.at += 60 * MINUTE;
    await w.computers.run();
    await w.settle();
    assert.equal(w.assigns(own).length, 1, JSON.stringify(props));
    assert.equal(w.assigns(server).length, 0);
  }
  // Named, the colleague's own yes ("Every bot here") is enough.
  const w = world({ cards: { digest: card({ computer: "mch_nora" }) } });
  const server = await w.connect(await w.add("mch_nora", "user_nora", { bots: "workspace" }));
  await w.deliver(message);
  assert.equal(w.assigns(server).length, 1);
  // Unless the card also says only_my_computers: then not even by name.
  const held = world({ cards: { digest: card({ computer: "mch_nora", only_my_computers: "on" }) } });
  const theirs = await held.connect(await held.add("mch_nora", "user_nora", { bots: "workspace" }));
  await held.deliver(message);
  assert.equal(held.assigns(theirs).length, 0);
  assert.equal(held.calls.ended.length, held.calls.minted.length);
});

test("a card whose owner is not the person the control plane knows starts nothing", async () => {
  const cards = { rogue: { path: "bots/nora/rogue/about.md", slug: "rogue", ownerFolder: "nora", props: { ...COMPUTER, belongs_to: "@mallory" } } };
  const w = world({ cards });
  const server = await w.connect(await w.add("mch_nora", "user_nora", { bots: "workspace" }));
  await w.deliver({ bot: "rogue" });
  assert.equal(w.assigns(server).length, 0);
  assert.equal(w.row("rogue").reason, "noGrant");
  // A card another person's session reads as not theirs is refused by the gate's own check.
  const w2 = world();
  w2.gate.findCard = async () => ({ path: "bots/nora/ledger/about.md", props: COMPUTER, name: "Ledger", owner: "nora", mine: false });
  const server2 = await w2.connect(await w2.add("mch_nora", "user_nora"));
  await w2.deliver();
  assert.equal(w2.assigns(server2).length, 0);
  assert.equal(w2.row().reason, "notTheirBot");
  assert.equal(w2.calls.ended.length, 1);
  // The same refusal with a card its runs can't read, because it is private, says that instead.
  for (const [cardPrivate, reason] of [[true, "cardPrivate"], [false, "notTheirBot"]]) {
    const w3 = world({ deps: { cardPrivate: (card) => card.path === "bots/nora/ledger/about.md" && cardPrivate } });
    w3.gate.findCard = async () => null;
    const server3 = await w3.connect(await w3.add("mch_nora", "user_nora"));
    await w3.deliver();
    assert.equal(w3.assigns(server3).length, 0);
    assert.equal(w3.row().reason, reason);
    assert.equal(w3.calls.ended.length, 1);
  }
});

test("with no computer online the item waits, mints nothing, and is assigned when one connects", async () => {
  const w = world();
  const machine = await w.add("mch_nora", "user_nora");
  assert.deepEqual(await w.deliver(), { ok: true, status: 200 });
  assert.equal(w.row().state, "waiting");
  assert.equal(w.row().reason, "offline");
  assert.equal(w.calls.minted.length, 0, "no grant for a bot no computer could take");
  assert.equal(w.computers.status("ledger").state, "waiting");
  assert.deepEqual(w.computers.status("ledger").waiting, { since: w.clock.at, reason: "offline", reasonAt: w.clock.at, long: false });
  w.clock.at += 11 * MINUTE;
  assert.equal(w.computers.status("ledger").waiting.long, true, "after ten minutes it says it is waiting for a computer");
  const server = await w.connect(machine);
  assert.equal(w.assigns(server).length, 1);
  assert.equal(w.row().state, "running");
  assert.equal(w.computers.status("ledger").waiting, null);
});

test("never holds it, and so does a computer that takes no bots or runs a runner too old for one", async () => {
  for (const [settings, facts, reason] of [
    [{ when: "never" }, NEW, "off"],
    [{ bots: "none" }, NEW, "botsNotAllowed"],
    [{}, FACTS, "runnerTooOld"],
    [{ when: "away" }, { ...NEW, whenRule: false }, "off"],
  ]) {
    const w = world();
    const machine = await w.add("mch_nora", "user_nora", settings);
    const server = await w.connect(machine, facts);
    await w.deliver();
    // Known after the first grant, whose bot it is lets the next try refuse without one.
    w.clock.at += 31 * MINUTE;
    await w.computers.run();
    await w.settle();
    assert.equal(w.assigns(server).length, 0, reason);
    assert.equal(w.row().reason, reason);
    assert.equal(w.calls.ended.length, w.calls.minted.length, reason);
    if (settings.when === "never") {
      // Its owner says yes: the next report from the computer starts it.
      w.machines.set("mch_nora", { when: "always" });
      await w.frame(server, { type: "status", ready: true, busy: 0, freeMemoryMb: 4000 });
      assert.equal(w.assigns(server).length, 1);
    }
  }
});

test("a named computer is the only one tried, and the alarm tries again", async () => {
  const cards = { ledger: { path: "bots/nora/ledger/about.md", slug: "ledger", ownerFolder: "nora", props: { ...COMPUTER, computer: "mch_b" } } };
  const w = world({ cards });
  const a = await w.connect(await w.add("mch_a", "user_nora"));
  const b = await w.add("mch_b", "user_nora");
  await w.deliver();
  assert.equal(w.assigns(a).length, 0, "the other computer is not a stand-in");
  assert.equal(w.row().reason, "offline");
  assert.ok(w.computers.wake() > w.clock.at, "the alarm is asked for");
  const server = await w.connect(b);
  assert.equal(w.assigns(server).length, 1);
  assert.equal(w.assigns(a).length, 0);
});

test("mail batches as the card's batch_minutes says; a person's line, a routine and a wake start now", async () => {
  const w = world({ cards: { ledger: { path: "bots/nora/ledger/about.md", slug: "ledger", ownerFolder: "nora", props: { ...COMPUTER, batch_minutes: "5" } } } });
  const server = await w.connect(await w.add("mch_nora", "user_nora"));
  await w.deliver({ from: "birch", type: "ask" });
  await w.deliver({ from: "birch", type: "ask" });
  assert.equal(w.assigns(server).length, 0);
  assert.equal(w.row().items, 2, "one row a bot, however many items");
  assert.equal(w.row().due_at, w.clock.at + 5 * MINUTE);
  assert.equal(w.computers.status("ledger").waiting, null, "inside its batch window it waits on nobody");
  assert.equal(w.computers.wake(), w.clock.at + 5 * MINUTE);
  w.clock.at += 5 * MINUTE;
  await w.computers.run();
  await w.settle();
  assert.equal(w.assigns(server).length, 1);
  assert.match(w.assigns(server)[0].brief, /2 items since your last run/);

  for (const message of [{ from: "@nora" }, { type: "routine", from: "birch" }, { type: "interrupt", from: "birch" }, { urgent: true, from: "birch" }]) {
    const now = world({ cards: { ledger: { path: "bots/nora/ledger/about.md", slug: "ledger", ownerFolder: "nora", props: { ...COMPUTER, batch_minutes: "30" } } } });
    const fast = await now.connect(await now.add("mch_nora", "user_nora"));
    await now.deliver(message);
    assert.equal(now.assigns(fast).length, 1, JSON.stringify(message));
  }
});

test("the result writes the transcript beside the card and ends the grant", async () => {
  const { w, server, assign } = await running();
  await w.frame(server, { type: "accept", runId: assign.runId });
  await w.frame(server, { type: "step", runId: assign.runId, seq: 1, tool: "Read", action: "read", target: "MEMORY.md", at: w.clock.at + 1000 });
  await w.frame(server, { type: "said", runId: assign.runId, seq: 2, kind: "thinking", text: "private reasoning", at: w.clock.at + 2000 });
  await w.frame(server, { type: "said", runId: assign.runId, seq: 3, kind: "text", text: "Looking at the ledger now.", at: w.clock.at + 3000 });
  assert.equal(w.calls.saved.length, 0);
  w.clock.at += 4 * MINUTE;
  await w.frame(server, { type: "result", runId: assign.runId, outcome: "finished", answer: "Replied in the thread.", wallMs: 4 * MINUTE });
  assert.equal(w.calls.saved.length, 1);
  const [saved] = w.calls.saved;
  assert.match(saved.path, /^bots\/nora\/ledger\/sessions\/\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z\.md$/);
  assert.match(saved.content, /kind: bot-session/);
  assert.match(saved.content, /and finished\./);
  assert.match(saved.content, /- mail · note bots\/nora\/ledger\/mail\/nora\.md/);
  assert.match(saved.content, /Used `Read`: read MEMORY\.md/);
  assert.match(saved.content, /Looking at the ledger now\./);
  assert.match(saved.content, /Replied in the thread\./);
  assert.equal(saved.content.includes("private reasoning"), false, "its thinking is never kept");
  assert.equal(saved.content.includes(TOKEN), false);
  // The grant ends with the run, the row is cleared, and its status says how it went.
  // So does the one the transcript was written on. Each end names its one grant.
  assert.deepEqual([w.calls.minted.length, w.calls.ended.length, w.live.size], [2, 2, 0]);
  for (const { grants, ...ended } of w.calls.ended) {
    assert.deepEqual(ended, { workspaceId: WS, owner: "@nora", bot: "ledger" });
    assert.equal(grants.length, 1);
  }
  assert.equal(w.row(), null);
  const status = w.computers.status("ledger");
  assert.equal(status.state, "idle");
  assert.equal(status.last.outcome, "finished");
  assert.deepEqual(status.last.computer, { id: "mch_nora", name: "mch_nora name" });
});

test("items that arrive during a run start one more run after it, never two at once", async () => {
  const { w, server, assign } = await running();
  await w.deliver({ type: "ask" });
  await w.deliver();
  assert.equal(w.assigns(server).length, 1, "one run a bot");
  assert.equal(w.calls.minted.length, 1, "no grant for a run that can't start yet");
  await w.frame(server, { type: "result", runId: assign.runId, outcome: "finished", answer: "", wallMs: 1000 });
  assert.equal(w.assigns(server).length, 2);
  assert.equal(w.row().state, "running");
  assert.equal(w.row().items, 2);
  // The first run's grant is over; the second's is the one live.
  assert.equal(w.live.size, 1);
  await w.frame(server, { type: "result", runId: w.assigns(server)[1].runId, outcome: "finished", answer: "", wallMs: 1000 });
  assert.equal(w.row(), null);
});

test("Tex receives no event for a bot's run, and still receives every event of its own jobs", async () => {
  const { w, server, assign } = await running();
  const before = w.tex.length;
  await w.frame(server, { type: "accept", runId: assign.runId });
  await w.frame(server, { type: "session", runId: assign.runId, session: "sess_bot_1" });
  await w.frame(server, { type: "step", runId: assign.runId, seq: 1, tool: "Bash", at: w.clock.at });
  await w.frame(server, { type: "usage", runId: assign.runId, wallMs: 1000 });
  await w.frame(server, { type: "status", ready: true, busy: 1, freeMemoryMb: 4000 });
  await w.frame(server, { type: "result", runId: assign.runId, outcome: "finished", answer: "the bot's own answer", wallMs: 1000 });
  assert.deepEqual(w.tex.slice(before), []);
  assert.equal(JSON.stringify(w.tex).includes(assign.runId), false);
  assert.deepEqual(w.tex.map((event) => event.kind), ["online"], "a computer coming online is Tex's news as before");
  // A person's own job on the same computer is Tex's, whole.
  const job = await (await serveMachineCall({ machines: w.machines, machineSockets: w.sockets }, "ws.machine.assign", { machineId: "mch_nora", jobId: "job_1", part: 1, chat: "chat_owner", fromOwner: true, askerId: "user_nora", tool: "claude", folder: "/srv/code", permission: "edits", brief: "Fix it.", doneWhen: "", grant: { token: "run-grant-0000000000000000", expiresAt: w.clock.at + MINUTE, mcpUrl: "https://mcp.example.invalid/mcp" } })).json();
  await w.frame(server, { type: "accept", runId: job.runId });
  await w.frame(server, { type: "result", runId: job.runId, outcome: "finished", answer: "done", wallMs: 1000 });
  assert.deepEqual(w.tex.slice(1).map((event) => [event.kind, event.jobId]), [["accepted", "job_1"], ["result", "job_1"]]);
});

// Threat: "a bot's card goes back to the cloud while its computer run is still going, and one run's start or end takes
// Context away from the other". Each run has a grant of its own, and an end names it.
test("a cloud run and a computer run of one bot leave each other's alone", async () => {
  for (const ending of ["finished", "refused"]) {
    const { w, server, assign } = await running();
    const [own] = w.live;
    assert.equal(w.row().grant_hash, own);
    assert.equal(JSON.stringify(w.row()).includes(TOKEN), false, "the row names the grant and never holds it");
    // The cloud run starts: its grant is another, and the computer run's goes on.
    await w.gate.controlPlane.botRunGrant(WS, { owner: "@nora", bot: "ledger" });
    w.gate.cloudState = async () => "running";
    const cloud = [...w.live].find((each) => each !== own);
    assert.equal(w.live.size, 2);
    if (ending === "refused") await w.frame(server, { type: "refuse", runId: assign.runId, code: "inUse" });
    else await w.frame(server, { type: "result", runId: assign.runId, outcome: "finished", answer: "Done.", wallMs: 1000 });
    assert.deepEqual([...w.live], [cloud], ending);
    // Beside a live cloud run too, the transcript is kept.
    assert.equal(w.calls.saved.length, ending === "finished" ? 1 : 0);
  }
});

test("the end of a computer run whose own grant isn't known leaves a live cloud run's", async () => {
  const { w, server, assign } = await running();
  await w.gate.controlPlane.botRunGrant(WS, { owner: "@nora", bot: "ledger" });
  w.gate.cloudState = async () => "running";
  w.sql.exec("UPDATE ws_bot_computer SET grant_hash = NULL WHERE bot = 'ledger'");
  const cloud = [...w.live];
  await w.frame(server, { type: "result", runId: assign.runId, outcome: "finished", answer: "Done.", wallMs: 1000 });
  assert.deepEqual([...w.live], cloud);
  assert.equal(w.row(), null);
});

test("a person who isn't staff, with nothing set in the console, has their bot start on their computer", async () => {
  const anyone = Object.entries(featureFlags.FLAGS).filter(([, flag]) => flag.defaultOn === true).map(([id]) => id);
  for (const flags of [[], anyone]) {
    const w = world({ flags });
    const server = await w.connect(await w.add("mch_nora", "user_nora"));
    await w.deliver();
    assert.equal(w.assigns(server).length, 1);
  }
});

test("a run the computer refuses ends its grant, writes no transcript and waits; stop cancels the run on the machine", async () => {
  const { w, server, assign } = await running();
  await w.frame(server, { type: "refuse", runId: assign.runId, code: "inUse" });
  assert.equal(w.calls.saved.length, 0);
  assert.equal(w.calls.ended.length, 1);
  assert.equal(w.row().state, "waiting");
  assert.equal(w.row().reason, "inUse");
  // Tried again a minute on, when the computer reports.
  w.clock.at += 2 * MINUTE;
  await w.frame(server, { type: "status", ready: true, busy: 0, freeMemoryMb: 4000 });
  const second = w.assigns(server)[1];
  assert.ok(second);
  const stopped = await (await w.computers.serve({ action: "stop", bot: "ledger", owner: "@nora" })).json();
  assert.deepEqual(stopped, { ok: true, stopped: true, state: "running" });
  assert.deepEqual(server.sent.filter((frame) => frame.type === "cancel").map((frame) => frame.runId), [second.runId]);
  await w.frame(server, { type: "result", runId: second.runId, outcome: "cancelled", wallMs: 500 });
  assert.equal(w.row(), null);
  assert.equal(w.live.size, 0);
  assert.equal(w.computers.status("ledger").last.outcome, "cancelled");
  // Another person's ask about this bot reads as no bot at all.
  assert.deepEqual(await (await w.computers.serve({ action: "stop", bot: "ledger", owner: "@ade" })).json(), { ok: false, code: "unknown_bot" });
});

test("a run whose computer went away is settled on the alarm, and a stuck start is tried again", async () => {
  const { w, assign } = await running();
  w.machines.remove("mch_nora");
  assert.equal(w.machines.run(assign.runId).state, "ended");
  assert.equal(w.row().state, "running", "nothing told the queue");
  await w.computers.run();
  await w.settle();
  assert.equal(w.row(), null);
  assert.equal(w.live.size, 0);
  assert.equal(w.computers.status("ledger").last.outcome, "cancelled");

  const stuck = world();
  await stuck.deliver();
  stuck.sql.exec("UPDATE ws_bot_computer SET state = 'starting', state_at = ? WHERE bot = 'ledger'", stuck.clock.at);
  stuck.clock.at += 4 * MINUTE;
  await stuck.computers.run();
  assert.equal(stuck.row().state, "waiting");
});

test("a card that left computers while its item waited is told the way its card now says; a paused one waits", async () => {
  const w = world();
  await w.deliver();
  w.cards.ledger.props.runs_on = "cloudflare";
  w.clock.at += 2 * MINUTE;
  await w.computers.run();
  await w.settle();
  assert.equal(w.row(), null);
  assert.deepEqual(w.calls.retold, [{ bot: "ledger", type: "mail", note: "bots/nora/ledger/mail/nora.md" }]);

  const paused = world({ cards: { ledger: { path: "bots/nora/ledger/about.md", slug: "ledger", ownerFolder: "nora", props: { ...COMPUTER, paused: "true" } } } });
  const server = await paused.connect(await paused.add("mch_nora", "user_nora"));
  await paused.deliver();
  assert.equal(paused.assigns(server).length, 0);
  assert.equal(paused.row().reason, "paused");
  assert.equal(paused.calls.minted.length, 0);

  const other = world({ cards: { ledger: { path: "bots/nora/ledger/about.md", slug: "ledger", ownerFolder: "nora", props: { ...COMPUTER, harness: "hermes" } } } });
  const otherServer = await other.connect(await other.add("mch_nora", "user_nora"));
  await other.deliver();
  assert.equal(other.assigns(otherServer).length, 0);
  assert.equal(other.row().reason, "harness");
});

test("a Cloudflare bot and a self-hosted bot are delivered exactly as before", async () => {
  const sent = [];
  const runnerEnv = { ...ENV, CONTEXT_BOT_RUNNER: "on", BOT_RUNNER: { fetch: async (url, init) => (sent.push({ url, body: JSON.parse(init.body) }), new Response(JSON.stringify({ ok: true }))) } };
  const cloud = { runs_on: "cloudflare", harness: "claude-code", billing: "subscription", model: "claude-sonnet-5-5", belongs_to: "@nora", holder: "Cloudy" };
  const w = world({ cards: { cloudy: { path: "bots/nora/cloudy/about.md", slug: "cloudy", ownerFolder: "nora", props: cloud }, hermes: { path: "bots/nora/hermes/about.md", slug: "hermes", ownerFolder: "nora", props: { bot: "hermes" } } } });
  const server = await w.connect(await w.add("mch_nora", "user_nora", { bots: "workspace" }));
  assert.deepEqual(await w.deliver({ bot: "cloudy", note: "n.md" }, runnerEnv), { ok: true, status: 200 });
  assert.deepEqual(sent, [{ url: "https://bot-runner/deliver", body: { workspaceId: WS, bot: "cloudy", owner: "@nora", botName: "Cloudy", item: { type: "mail", note: "n.md", from: "@nora" }, urgent: true, batchMinutes: 15 } }]);
  // A self-hosted bot is the caller's to tell (its webhook), with or without the runner.
  assert.equal(await w.deliver({ bot: "hermes" }, runnerEnv), null);
  assert.equal(await w.deliver({ bot: "hermes" }), null);
  assert.equal(await w.deliver({ bot: "nobody" }, runnerEnv), null);
  // Without the cloud runner a Cloudflare bot is still not a computer's.
  assert.equal(await w.deliver({ bot: "cloudy" }), null);
  assert.equal(w.computers.rows().length, 0);
  assert.equal(w.assigns(server).length, 0);
  // And a computer bot never goes to the Cloudflare runner, nor anywhere when computers are switched off.
  await w.deliver({}, runnerEnv);
  assert.equal(sent.length, 1);
  assert.equal(w.assigns(server).length, 1);
  const off = world();
  assert.equal(await off.deliver({}, { ...runnerEnv, CONTEXT_BOT_COMPUTERS: "off" }), null);
  assert.equal(off.computers.rows().length, 0);
});

/** The app route's store: a memory store holding the bot's card, read as its person. */
async function appStore(cardText) {
  const base = createMemoryStore();
  await base.put("bots/nora/ledger/about.md", cardText);
  const store = withPrivacyAuthority(withServedTree(base), { rules: { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "bots", visibility: "team" }], notes: [] }, setAccess: async () => ({ ok: true, version: 2 }) });
  store.actor = { workspaceId: WS, workspaceKind: "shared", role: "owner", name: "@nora", userId: "user_nora" };
  const served = store.treeFacts;
  store.treeFacts = async (request) => (request.ask === "jobs" ? { served: true, jobs: { areas: "areas" }, roots: ["areas"] } : served(request));
  store.treeEntries = async () => (await base.list({})).objects;
  return store;
}

test("an idle bot's status names the computer its card chose, and has no name for any or for one that is gone", async () => {
  const chosen = async (computer) => {
    const w = world({ cards: { ledger: { path: "bots/nora/ledger/about.md", slug: "ledger", ownerFolder: "nora", props: { ...COMPUTER, computer } } } });
    await w.add("mch_nora", "user_nora");
    const ask = async (owner) => (await w.computers.serve({ action: "status", bot: "ledger", owner })).json();
    // Only for the bot's own person: anybody else is told nothing of it.
    assert.deepEqual(await ask("@mallory"), { ok: false, code: "unknown_bot" });
    const answer = await ask("@nora");
    assert.equal(answer.status.state, "idle");
    return answer.chosen;
  };
  assert.deepEqual(await chosen("mch_nora"), { id: "mch_nora", name: "mch_nora name" });
  assert.deepEqual(await chosen("any"), { id: "any", name: null });
  assert.deepEqual(await chosen("mch_gone"), { id: "mch_gone", name: null });
  // A line that can't be read chose nothing.
  assert.equal(await chosen("../mch"), null);
});

test("the app's status, wake and stop for a computer bot come from its workspace object", async () => {
  const { w, server } = await running();
  const store = await appStore('---\nholder: Ledger\nkind: agent\nbelongs_to: "@nora"\nmail_name: ledger\nruns_on: computer\nharness: claude-code\n---\n');
  const session = { workspaceId: WS, workspaceSlug: "team", scopes: ["context:read", "context:write"], actorClientId: "context_console" };
  const asked = [];
  const computers = async (_env, workspaceId, fields) => (asked.push({ workspaceId, ...fields }), await (await w.computers.serve(fields)).json());
  const act = (op, env = ENV) => runAct({ op, bot: "ledger" }, store, session, env, { consoleDoor: true, computers });
  assert.equal(BOT_COMPUTER_OP, "ws.bot.computer");

  // Running: which computer, and nothing waiting.
  let [body, code] = await act("status");
  assert.equal(code, 200);
  assert.equal(body.on, true);
  assert.equal(body.run.state, "running");
  assert.deepEqual(body.computer, { id: "mch_nora", name: "mch_nora name" });
  assert.equal(body.waiting, null);
  assert.equal(body.place.wants, "any");
  assert.deepEqual(body.chosen, { id: "any", name: null });
  assert.equal(body.current.runsOn, "computer");
  assert.deepEqual(asked[0], { workspaceId: WS, action: "status", bot: "ledger", owner: "@nora" });
  // The owner's wake from the app is one more urgent item, never a second run beside the first.
  assert.deepEqual(await act("wake"), [{ ok: true }, 200]);
  assert.equal(w.row().again, 1);
  assert.equal(w.row().kind, "wake");
  assert.equal(w.assigns(server).length, 1);
  // Stop cancels the run on the machine.
  [body] = await act("stop");
  assert.deepEqual(body, { ok: true, stopped: true, state: "running" });
  const cancelled = server.sent.find((frame) => frame.type === "cancel");
  assert.equal(cancelled.runId, w.assigns(server)[0].runId);
  // It has no limit to raise, and the route needs no Cloudflare runner at all.
  assert.equal((await act("raise"))[1], 409);
  assert.deepEqual(await act("status", {}), [{ on: false }, 200]);

  // Waiting: since when, and the last refusal.
  const waiting = world();
  await waiting.add("mch_nora", "user_nora");
  await waiting.deliver();
  waiting.clock.at += 12 * MINUTE;
  const [held] = await runAct({ op: "status", bot: "ledger" }, store, session, ENV, { consoleDoor: true, computers: async (_env, _id, fields) => await (await waiting.computers.serve(fields)).json() });
  assert.equal(held.run.state, "waiting");
  assert.equal(held.computer, null);
  assert.deepEqual(held.waiting, { since: waiting.clock.at - 12 * MINUTE, reason: "offline", long: true });

  // A bot's own connection can't wake it, and a workspace that can't be reached is said, never guessed.
  const [refusal, status] = await runAct({ op: "wake", bot: "ledger" }, store, { ...session, actorClientId: "context_bot_runner_ledger" }, ENV, { computers });
  assert.equal(status, 409);
  assert.match(refusal.message, /owner's own connection/);
  assert.equal((await runAct({ op: "status", bot: "ledger" }, store, session, ENV, { consoleDoor: true, computers: async () => null }))[1], 409);
});

test("the real workspace object's own alarm looks at a server kept for every bot, and at no other computer", async () => {
  const { sql, transact } = durableSqlite();
  const alarms = [];
  const state = {
    id: { toString: () => "object-server-watch" },
    storage: { sql, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async (at) => void alarms.push(at) },
    waitUntil: () => {},
    getWebSockets: () => [],
    acceptWebSocket: () => {},
    setWebSocketAutoResponse() {},
  };
  const object = new WorkspaceStore(state, { WORKSPACE_STORE: {} });
  const store = object.ready();
  store.rows.pinWorkspace(WS);
  const keys = await keyPair();
  store.machines.add({ id: "mch_box", name: "Server", os: "linux", ownerId: "user_nora", publicKey: keys.publicKey, service: true });
  await object.alarm();
  assert.deepEqual(store.serverWatch.days(), []);
  store.machines.seen("mch_box", { facts: { ...NEW, sizedRuns: true, environments: true } });
  store.machines.set("mch_box", { bots: "workspace", dedicated: true });
  store.due.touch("serverwatch");
  await object.alarm();
  assert.deepEqual(store.serverWatch.days().map(({ minutes, up }) => [minutes, up]), [[5, 5]]);
  assert.ok(store.due.held().serverwatch > Date.now(), "and it looks again on its own");
});

test("in the real workspace object, a bot's run is never handed to Tex, and its call answers only for a bot's own person", async () => {
  const { sql, transact } = durableSqlite();
  const sockets = [];
  const texEvents = [];
  const state = {
    id: { toString: () => "object-bot-on-machine" },
    storage: { sql, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async () => {} },
    waitUntil: () => {},
    getWebSockets: (tag) => sockets.filter((ws) => ws.readyState === 1 && (tag === undefined || ws.tags.includes(tag))),
    acceptWebSocket: (ws, tags = []) => void sockets.push(Object.assign(ws, { tags })),
    setWebSocketAutoResponse() {},
  };
  globalThis.WebSocketPair ??= class {
    constructor() {
      this[0] = fakeSocket();
      this[1] = fakeSocket();
    }
  };
  const realResponse = globalThis.Response;
  const object = new WorkspaceStore(state, { TEXTING: { machineEvent: async (event) => void texEvents.push(event) }, WORKSPACE_STORE: {} });
  const store = object.ready();
  store.rows.pinWorkspace(WS);
  assert.equal(typeof store.botComputers.deliver, "function");
  const keys = await keyPair();
  store.machines.add({ id: "mch_nora", name: "Studio", os: "linux", ownerId: "user_nora", publicKey: keys.publicKey, service: true });
  store.machines.set("mch_nora", { bots: "mine" });
  // The upgrade answer carries a socket, which Node's Response refuses: the object's own answer is not what is tested.
  globalThis.Response = class extends realResponse {
    constructor(body, init = {}) {
      const { webSocket: _socket, status, ...rest } = init ?? {};
      super(body, { ...rest, status: status === 101 ? 200 : status });
    }
  };
  try {
    object.machines.accept({ headers: new Headers({ [MACHINE_HEADER]: JSON.stringify({ machineId: "mch_nora", workspaceId: WS }) }) });
  } finally {
    globalThis.Response = realResponse;
  }
  const server = sockets[sockets.length - 1];
  const signature = await keys.sign(protocol.helloSigningText("mch_nora", server.sent[0].nonce));
  await object.webSocketMessage(server, JSON.stringify({ type: "hello", protocol: 1, machineId: "mch_nora", signature, runner: "0.2.0", facts: NEW, slots: protocol.slotCounts(NEW.memoryMb, NEW.cores), runs: [] }));
  assert.deepEqual(texEvents.map((event) => event.kind), ["online"]);
  const grant = { token: "run-grant-0000000000000000", expiresAt: Date.now() + MINUTE, mcpUrl: "https://mcp.example.invalid/mcp" };
  const placed = await store.botComputers.place({ bot: { ownerId: "user_nora", name: "ledger" }, want: { machineId: "any", tool: "claude" }, assign: { jobId: "bot_ledger", part: 1, permission: "full", brief: "Read your mail.", grant } });
  assert.equal(placed.ok, true);
  await object.webSocketMessage(server, JSON.stringify({ type: "accept", runId: placed.runId }));
  await object.webSocketMessage(server, JSON.stringify({ type: "status", ready: true, busy: 1, freeMemoryMb: 4000 }));
  await object.webSocketMessage(server, JSON.stringify({ type: "result", runId: placed.runId, outcome: "finished", answer: "the bot's answer", wallMs: 10 }));
  assert.deepEqual(texEvents.map((event) => event.kind), ["online"], "nothing of the bot's run, and no status, reached Tex");
  // A job's event still does.
  const job = await (await serveMachineCall(store, "ws.machine.assign", { machineId: "mch_nora", jobId: "job_1", part: 1, chat: "chat_owner", fromOwner: true, askerId: "user_nora", tool: "claude", folder: "@work", permission: "edits", brief: "Fix it.", doneWhen: "", grant })).json();
  await object.webSocketMessage(server, JSON.stringify({ type: "accept", runId: job.runId }));
  assert.deepEqual(texEvents.map((event) => event.kind), ["online", "accepted"]);

  // The object's call: a bot with no card here, or named with another workspace, answers nothing about any bot.
  const ask = (fields) => object.fetch(new Request("https://object/call", { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: BOT_COMPUTER_OP })) }, body: JSON.stringify(fields) }));
  assert.deepEqual(await (await ask({ workspaceId: WS, action: "status", bot: "ledger", owner: "@nora" })).json(), { ok: false, code: "unknown_bot" });
  assert.deepEqual(await (await ask({ workspaceId: "ws_other", action: "status", bot: "ledger", owner: "@nora" })).json(), { ok: false, code: "bad_call" });
});

test("a table made before runs named their grant gains the column, once", () => {
  const db = new DatabaseSync(":memory:");
  const exec = (query, ...binds) => {
    const rows = db.prepare(query).all(...binds);
    return { toArray: () => rows };
  };
  const open = () => botComputers({ exec }, { machines: {}, sockets: {} });
  open();
  exec("ALTER TABLE ws_bot_computer DROP COLUMN grant_hash");
  open();
  open();
  assert.equal(exec("SELECT name FROM pragma_table_info('ws_bot_computer') WHERE name = 'grant_hash'").toArray().length, 1);
});

test("MCP restart on a computer cancels the current run and queues a wake", async () => {
  const { w, server } = await running();
  const store = await appStore('---\nholder: Ledger\nkind: agent\nbelongs_to: "@nora"\nmail_name: ledger\nruns_on: computer\nharness: claude-code\n---\n');
  Object.assign(store.actor, { clientId: "client", grantId: "grant" });
  const session = { workspaceId: WS, workspaceSlug: "team", scopes: ["context:read", "context:write"], actorClientId: "client", actorUserId: "user_nora", grantId: "grant" };
  store.objectReading = { home: "object", scope: "private", workspaceId: WS, names: [],
    client: { mail: { bound: async () => ({ served: true, bots: [] }) } } };
  const asked = [];
  const computers = async (_env, _workspaceId, fields) => {
    asked.push(fields.action);
    return (await w.computers.serve(fields)).json();
  };
  const restart = () => runAct({ op: "restart", bot: "ledger" }, store, session, ENV, { computers });
  assert.deepEqual(await restart(), [{ ok: true }, 200]);
  assert.deepEqual(asked, ["stop", "wake"]);
  assert.ok(server.sent.some(frame => frame.type === "cancel"));
  assert.equal(w.row().kind, "wake");
  store.objectReading.client.mail.bound = async () => ({ served: false });
  assert.equal((await restart())[1], 409);
  assert.deepEqual(asked, ["stop", "wake"]);
});

test("Tex computer threads never restart via the legacy queue", async () => {
  const store = await appStore('---\nholder: Ledger\nkind: agent\nbelongs_to: "@nora"\nmail_name: ledger\nsystem: tex\nruns_on: computer\nharness: claude-code\n---\n');
  const session = { workspaceId: WS, workspaceSlug: "team", scopes: ["context:read", "context:write"] };
  const [body] = await runAct({ op: "restart", bot: "ledger" }, store, session, ENV, { computers: async () => assert.fail() });
  assert.match(body.message, /work-act/);
});
