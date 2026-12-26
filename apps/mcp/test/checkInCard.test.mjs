// A bot's check-in is settled by the bot's card (flag `mcp.orient-card-answer`, SUPA-365; `src/orient/judgeBotCard.js`),
// the same on every way in: several trips, one trip, and `orient { for }`. Fake values only.
//
// Sabotage: have `boundAs` answer `{bot}` for any `{refused}` → the refusals fail; drop
// `matching.flatMap` from `names` in `judgeBotCard.js` → "whichever name it asks by" fails; judge own cards after others'
// → "their own card decides first" fails; give `botCardsOf` every entry at once in `botCardFacts.js` → "a card below an
// owner's own card" fails; skip the own signers for another owner's folder → "the three words" fails; count an oversized
// card as `unread` → "a card too large" fails.
import test from "node:test";
import assert from "node:assert/strict";
import { boundBotsOf } from "../src/mail/boundBot.js";
import { botCheckAnswer, recordCheckInSince } from "../src/orient/botCheck.js";
import { objectFirstBots } from "../src/store/objectBots.js";
import { objectFirstFacts } from "../src/store/objectLookup.js";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { orient as runnerOrient, inboxCode } from "../../../infra/bot-runner/src/work.mjs";

let durableSqlite = null;
try {
  await import("node:sqlite");
  ({ durableSqlite } = await import("./durableSqlite.mjs"));
} catch {
  durableSqlite = null;
}
const skip = durableSqlite === null ? "node:sqlite is not in this Node" : false;

const card = (holder, { owner = "@ada", ...lines } = {}) =>
  `---\nholder: ${holder}\nkind: agent\nbot: grok\nbelongs_to: "${owner}"\n${Object.entries(lines).map(([key, value]) => `${key}: ${value}\n`).join("")}---\n# ${holder}\n`;
const RUNNER = { runs_on: "cloudflare", direct_mail_since: "2026-12-01" };
const SEALED = "---\ncontext_encryption: v1\n---\nciphertext\n";
/** Front matter with no closing line: nothing in it can be read. */
const BROKEN = "---\nholder: Forge\nkind: agent\nbot: grok\n";
/** Text the object does not hold. */
const LEFT_OUT = null;
const HOME = "bots/ada/forge/about.md";
const ELSEWHERE = "bots/ada/smithy/about.md";

const UNREAD = /^Couldn't read this bot's card, so it isn't checked in\. Try again in a minute\.$/;
const UNSEEN = /^This connection can't see this bot's card, so it isn't checked in\. Ask the bot's owner for access\.$/;
const UNFIT = /^This bot's card is encrypted or has a mistake in it, so it isn't checked in\. Ask the bot's owner to fix the card\.$/;
const EXCLUSIVE = /managed runner/;
const STALE = /^not checked in: this connection is bound as/;
const IN = /^(Nothing|FULL)/;
const WAYS = ["trips", "one trip", "for"];

let worlds = 0;
/** Ada's workspace: `cards` by path, `hidden` paths she can't see, her connection bound as `bound`. */
async function world({ cards = {}, hidden = [], bound = [["forge", "Forge"]] } = {}) {
  const WS = `ws_check_in_card_${(worlds += 1)}`;
  const { sql, transact } = durableSqlite();
  const state = {
    id: { toString: () => WS },
    storage: { sql, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async () => {} },
    waitUntil: (promise) => promise?.catch?.(() => {}),
    getWebSockets: () => [],
    acceptWebSocket() {},
    setWebSocketAutoResponse() {},
  };
  const object = new WorkspaceStore(state, {});
  const raw = object.ready();
  raw.rows.pinWorkspace(WS);
  raw.rows.setHome("object");
  raw.rows.markBackfilled(1);
  raw.rows.putRules({ etag: "m.1", accessVersion: 1, folders: ["areas", "bots"].map((prefix) => ({ prefix, visibility: "team" })), notes: hidden.map((path) => ({ path, visibility: "private" })) }, "member");
  raw.rows.put(["areas", "bots"].map((path) => ({ id: `folder-${path}`, path, kind: "folder", at: 1 })));
  let count = 0;
  for (const [path, body] of Object.entries(cards)) {
    const noteId = `0199a000-0000-7000-8000-${String((count += 1)).padStart(12, "0")}`;
    const storageKey = `notes/${noteId}.md`;
    const etag = body === LEFT_OUT ? "elsewhere" : (await raw.objects.put(storageKey, body)).etag;
    raw.rows.put([{ id: `row-${noteId}`, path, noteId, storageKey, etag, kind: "file", at: 2 }]);
  }
  // A notice shown once: a check-in that is refused must leave it.
  raw.sql.exec("INSERT INTO ws_bot_handovers (sender, from_bot, to_bot, note, note_key, thread, why, at) VALUES ('forge', 'anvil', 'quill', 'areas/x.md', 'areas/x.md', 't_paint', 'offline', ?)", Date.now());
  const notices = () => JSON.stringify(raw.sql.exec("SELECT * FROM ws_bot_handovers").toArray());
  const ops = [];
  const client = workspaceClient({ WORKSPACE_STORE: { idFromName: (name) => name, get: () => ({ fetch: async (request) => (ops.push(JSON.parse(decodeURIComponent(request.headers.get("x-tex-call"))).op), await object.fetch(request)) }) } }, WS);
  for (const [bot, name] of bound) await client.mail.bind({ grantId: "g1", bot, name });
  const reading = { client, home: "object", scope: "team", names: [], workspaceId: WS, log: () => {} };
  const facts = objectFirstFacts(reading);
  const untouched = notices();
  /** How the card reads go: each of `faults` in turn, then as they are. "failed" throws, "unserved" is not answered. */
  const faulty = (faults) => {
    const left = [...faults];
    const real = raw.facts.botCard;
    raw.facts.botCard = (...args) => {
      const fault = left.length > 0 ? left.shift() : null;
      if (fault === "failed") throw new Error("overloaded");
      return fault === "unserved" ? { served: false } : real(...args);
    };
  };
  async function checkIn(way, { asked = "Forge", clientId = "claude", off = false, hold = {} } = {}) {
    ops.length = 0;
    const store = {
      ...(way === "one trip" ? { orientOneTripCheck: true } : {}),
      ...(off ? { orientCardAnswerOff: true } : {}),
      actor: { name: "@ada", workspaceId: WS, grantId: "g1", clientId },
      objectReading: reading,
      objectBots: objectFirstBots(reading),
      treeFacts: async (request) => (await facts(request)) ?? { served: false },
    };
    if (way === "for") {
      const answer = await recordCheckInSince(store, asked, boundBotsOf);
      return { text: answer.refused ?? "", recorded: answer.recorded, ops: [...ops] };
    }
    const full = async () => ({ content: [{ type: "text", text: "FULL ORIENT" }] });
    const result = await botCheckAnswer(store, asked, full, Date.now(), undefined, hold);
    return { text: result.content[0].text, isError: result.isError === true, ops: [...ops] };
  }
  const checks = () => raw.areaRoutines.inbox.checks().map((each) => each.bot);
  return { raw, faulty, checkIn, checks, unused: () => notices() === untouched };
}

/** Every way in is refused with `says`, and records nothing. `orient { for }` adds a line only for a card's own refusals. */
async function refuses(label, options, says, { faults = [], ...request } = {}) {
  for (const way of WAYS) {
    const w = await world(options);
    if (faults.length > 0) w.faulty(faults);
    const answer = await w.checkIn(way, request);
    const quiet = way === "for" && (says === EXCLUSIVE || says === STALE);
    if (quiet) assert.equal(answer.text, "", `${label}, ${way}`);
    else assert.match(answer.text, says, `${label}, ${way}`);
    if (way !== "for") assert.equal(answer.isError, true, `${label}, ${way}`);
    assert.deepEqual(w.checks(), [], `${label}, ${way}: no check-in time`);
    assert.equal(w.unused(), true, `${label}, ${way}: no notice used`);
    assert.ok(!answer.ops.includes("ws.bots.check"), `${label}, ${way}`);
    // Nor a work list, nor a blocker or comment settled through one.
    if (way === "for") continue;
    const again = await world(options);
    if (faults.length > 0) again.faulty(faults);
    const worked = await again.checkIn(way, { ...request, hold: { work: true, block: { id: "x", version: "y", done: true } } });
    assert.equal(worked.isError, true, `${label}, ${way}, work`);
    assert.deepEqual(again.checks(), [], `${label}, ${way}, work`);
  }
}

async function admits(label, options, bot = "forge", { faults = [], ...request } = {}) {
  for (const way of WAYS) {
    const w = await world(options);
    if (faults.length > 0) w.faulty(faults);
    const answer = await w.checkIn(way, request);
    if (way === "for") assert.equal(answer.recorded, true, label);
    else assert.match(answer.text, IN, `${label}, ${way}`);
    assert.deepEqual(w.checks(), [bot], `${label}, ${way}`);
  }
}

const TWICE = [
  ["a card its managed runner holds", card("Forge", RUNNER), EXCLUSIVE],
  ["a card that signs a new mail name", card("Forge", { mail_name: "forge-ada" }), STALE],
];
const ALWAYS = (fault) => Array(8).fill(fault);

test("a card that could not be read", { skip }, async () => {
  for (const [label, text] of TWICE) {
    await refuses(`${label}, failed`, { cards: { [HOME]: text } }, UNREAD, { faults: ALWAYS("failed") });
    await refuses(`${label}, unserved`, { cards: { [HOME]: text } }, UNREAD, { faults: ALWAYS("unserved") });
  }
  await refuses("left out", { cards: { [HOME]: LEFT_OUT } }, UNREAD);
});

test("a card in a folder of another name", { skip }, async () => {
  await refuses("held by its runner", { cards: { [ELSEWHERE]: card("Smith", { mail_name: "forge", ...RUNNER }) } }, EXCLUSIVE);
  await refuses("held by its runner, another owner's", { cards: { "bots/bob/smithy/about.md": card("Smith", { owner: "@bob", mail_name: "forge", ...RUNNER }) } }, EXCLUSIVE);
  await refuses("signs a new name", { cards: { [ELSEWHERE]: card("Forge", { mail_name: "forge-ada" }) } }, STALE);
});

test("a card this connection can't see is said so, and nothing in it", { skip }, async () => {
  for (const [label, text] of [...TWICE, ["sealed", SEALED], ["broken", BROKEN]]) {
    for (const asked of ["Forge", "bots/ada/forge"]) await refuses(`${label}, ${asked}`, { cards: { [HOME]: text }, hidden: [HOME] }, UNSEEN, { asked });
    if (text !== SEALED && text !== BROKEN) await refuses(`${label}, elsewhere`, { cards: { [ELSEWHERE]: text }, hidden: [ELSEWHERE] }, UNSEEN);
  }
  // A connection that is no such bot is not told the card is there.
  const w = await world({ cards: { [HOME]: card("Forge") }, hidden: [HOME], bound: [["other", "Other"]] });
  for (const asked of ["Forge", "bots/ada/forge"]) assert.match((await w.checkIn("trips", { asked })).text, /^FULL/);
  assert.equal((await w.checkIn("for")).text, "");
  assert.deepEqual(w.checks(), []);
});

test("a bot with no card checks in, though another owner's bot shares its name", { skip }, async () => {
  await admits("no card", {});
  await admits("beside another owner's", { cards: { "bots/bob/forge/about.md": card("Forge", { owner: "@bob", mail_name: "forge-bob", ...RUNNER }) } });
  await admits("beside an owner's folder note", { cards: { "bots/ada/about.md": "# Ada's bots\n", "bots/ada/anvil/about.md": card("Anvil") } });
});

test("the rightful bot checks in with the answer it had", { skip }, async () => {
  const good = { cards: { [HOME]: card("Forge") } };
  await admits("by name", good);
  await admits("by folder", good, "forge", { asked: "bots/ada/forge" });
  await admits("its own runner", { cards: { [HOME]: card("Forge", RUNNER) } }, "forge", { clientId: "context_bot_runner_forge" });
  await admits("a new name it is bound as", { cards: { [HOME]: card("Forge", { mail_name: "forge-ada" }) }, bound: [["forge-ada", "Forge"]] }, "forge-ada");
  await admits("in an older folder", { cards: { "bots/forge/about.md": card("Forge") } });
  await admits("a person's card beside it", { cards: { ...good.cards, "areas/people/forge.md": "---\nkind: person\n---\n# Forge\n" } });
  const strip = (text) => text.replace(/cursor: "\d+"/, "cursor");
  for (const way of ["trips", "one trip"]) {
    const told = [];
    for (const off of [true, false]) {
      const w = await world(good);
      await w.checkIn(way, { off });
      told.push(strip((await w.checkIn(way, { off })).text));
    }
    assert.equal(told[1], told[0], way);
  }
});

test("a read that fails once is tried again, and the bot checks in once", { skip }, async () => {
  for (const fault of ["failed", "unserved"]) {
    await admits(fault, { cards: { [HOME]: card("Forge") } }, "forge", { faults: [fault] });
    const w = await world({ cards: { [HOME]: card("Forge") } });
    w.faulty([fault]);
    assert.equal((await w.checkIn("trips")).ops.filter((op) => op === "ws.bots.check").length, 1);
  }
});

test("with the flag off the earlier lookup answers", { skip }, async () => {
  for (const way of ["trips", "one trip"]) {
    for (const [text, says] of [[card("Forge"), IN], [card("Forge", RUNNER), EXCLUSIVE], [card("Forge", { mail_name: "forge-ada" }), STALE]]) {
      const w = await world({ cards: { [HOME]: text } });
      const answer = await w.checkIn(way, { off: true });
      assert.match(answer.text, says);
      assert.deepEqual(w.checks(), says === IN ? ["forge"] : []);
    }
  }
});

test("a card that is encrypted or has a mistake gets its own answer, never try again", { skip }, async () => {
  const links = Array.from({ length: 2_100 }, (_, index) => `[[note-${index}]]`).join("\n");
  for (const [label, text] of [
    ["sealed", SEALED],
    ["broken", BROKEN],
    ["a list for a name", card("Forge", { mail_name: "[forge, anvil]" })],
    ["too many links", `${card("Forge", RUNNER)}${links}\n`],
    ["too long", card("Forge", { note: "x".repeat(33_000), mail_name: "forge-ada" })],
  ]) await refuses(label, { cards: { [HOME]: text } }, UNFIT);
  await refuses("sealed, an older folder", { cards: { "bots/forge/about.md": SEALED } }, UNFIT);
  await refuses("too long, a folder of another name", { cards: { [ELSEWHERE]: card("Forge", { note: "x".repeat(33_000) }) } }, UNFIT);
});

test("a card too large to keep doesn't hold up a bot it isn't", { skip }, async () => {
  const big = { note: "x".repeat(33_000) };
  await admits("own", { cards: { "bots/ada/anvil/about.md": card("Anvil", big) } });
  await admits("another owner's", { cards: { "bots/bob/anvil/about.md": card("Anvil", { owner: "@bob", ...big }) } });
});

test("their own card decides first", { skip }, async () => {
  const bobs = { "bots/bob/smithy/about.md": card("Smithy", { owner: "@bob", mail_name: "forge" }) };
  const own = card("Forge", { mail_name: "forge-ada" });
  await refuses("failed", { cards: { ...bobs, [HOME]: own } }, UNREAD, { faults: ALWAYS("failed") });
  await refuses("left out", { cards: { ...bobs, [HOME]: LEFT_OUT } }, UNREAD);
  await refuses("hidden", { cards: { ...bobs, [HOME]: own }, hidden: [HOME] }, UNSEEN);
  await refuses("sealed", { cards: { ...bobs, [HOME]: SEALED } }, UNFIT);
  await refuses("readable", { cards: { ...bobs, [HOME]: own } }, STALE);
});

test("of two own cards sharing a short name, the one the connection is bound as", { skip }, async () => {
  const cards = { "bots/ada/forge-tex/about.md": card("Forge · Tex", { mail_name: "forge-tex" }), "bots/ada/forge-web/about.md": card("Forge · Web", { mail_name: "forge-web" }) };
  for (const bot of ["forge-tex", "forge-web"]) for (const asked of ["Forge", bot]) await admits(`${bot} as ${asked}`, { cards, bound: [[bot, "Forge"]] }, bot, { asked });
});

test("a left-out card nothing can match", { skip }, async () => {
  const bobs = { "bots/bob/smithy/about.md": card("Smithy", { owner: "@bob", mail_name: "forge" }) };
  await refuses("own", { cards: { [ELSEWHERE]: LEFT_OUT } }, UNREAD);
  await refuses("own, beside another owner's that signs the name", { cards: { ...bobs, [ELSEWHERE]: LEFT_OUT } }, UNREAD);
  await refuses("another owner's", { cards: { "bots/bob/anvil/about.md": LEFT_OUT } }, UNREAD);
  // Before a sibling's name is given as the right one.
  await refuses("own, beside a sibling", { cards: { [ELSEWHERE]: LEFT_OUT, "bots/ada/forge-web/about.md": card("Forge · Web", { mail_name: "forge-web" }) } }, UNREAD);
});

test("two readable cards that sign one name: either may give it to the managed runner", { skip }, async () => {
  for (const [first, second] of [[{}, RUNNER], [RUNNER, {}]]) {
    await refuses("own", { cards: { [HOME]: card("Forge", first), [ELSEWHERE]: card("Smith", { mail_name: "forge", ...second }) } }, EXCLUSIVE);
  }
});

test("a bot is judged the same whichever name it asks by", { skip }, async () => {
  const path = "bots/ada/muse/about.md";
  const bound = [["muse-ada", "Muse"]];
  const text = card("Muse", { mail_name: "muse-2" });
  for (const asked of ["Muse", "muse-ada", "MUSE-ADA"]) {
    await refuses(`readable, ${asked}`, { cards: { [path]: text }, bound }, STALE, { asked });
    await refuses(`hidden, ${asked}`, { cards: { [path]: text }, hidden: [path], bound }, UNSEEN, { asked });
    // And a card found by the bound name when the saved one is asked.
    await refuses(`by the bound name, ${asked}`, { cards: { "bots/ada/muse-ada/about.md": card("Poet", { mail_name: "poet" }) }, bound }, STALE, { asked });
    await admits(`its card signs it, ${asked}`, { cards: { [path]: card("Muse", { mail_name: "muse-ada" }) }, bound }, "muse-ada", { asked });
  }
});

test("the managed runner takes the new answer as one to try again", { skip }, async () => {
  const w = await world({ cards: { [HOME]: card("Forge") } });
  w.faulty(ALWAYS("failed"));
  const { text, isError } = await w.checkIn("trips", { hold: { work: true } });
  const reply = async () => Response.json({ result: { isError, content: [{ type: "text", text }] } });
  await assert.rejects(runnerOrient("https://gateway.invalid/mcp", "Forge", {}, reply), (error) => inboxCode(error) === "unavailable" && UNREAD.test(error.detail));
});

test("each refusal is counted with its reason, and names no bot or note", { skip }, async (t) => {
  const lines = [];
  t.mock.method(console, "log", (line) => lines.push(line));
  for (const [options, faults] of [[{ cards: {} }, ALWAYS("failed")], [{ cards: {} }, ALWAYS("unserved")], [{ cards: { [HOME]: LEFT_OUT } }, []], [{ cards: { [HOME]: SEALED } }, []], [{ cards: { [HOME]: SEALED }, hidden: [HOME] }, []]]) {
    const w = await world(options);
    if (faults.length > 0) w.faulty(faults);
    await w.checkIn("trips");
  }
  const counted = lines.filter((line) => String(line).includes("bot_check_in_refused")).map((line) => JSON.parse(line));
  assert.deepEqual(counted.map((each) => each.reason), ["failed", "unserved", "left_out", "encrypted_or_mistaken", "not_visible"]);
  for (const each of counted) assert.deepEqual(Object.keys(each).sort(), ["event", "reason", "workspaceId"]);
});

const BOBS = "bots/bob/forge/about.md";
const OLDER = "bots/forge/about.md";
const NEW_NAME = { mail_name: "forge-ada" };
const bob = (lines = {}) => card("Forge", { owner: "@bob", mail_name: "forge", ...lines });
const TOO_LONG = { note: "x".repeat(33_000) };

test("a card below an owner's own card is judged like any other", { skip }, async () => {
  const owners = { "bots/ada/about.md": card("Ada's desk", { mail_name: "desk" }) };
  for (const asked of ["Forge", "bots/ada/forge", "bots/forge"]) {
    for (const [label, text, says] of TWICE) {
      await refuses(`${label}, ${asked}`, { cards: { ...owners, [HOME]: text } }, says, { asked });
      await refuses(`${label}, hidden, ${asked}`, { cards: { ...owners, [HOME]: text }, hidden: [HOME] }, UNSEEN, { asked });
    }
    await refuses(`left out, ${asked}`, { cards: { ...owners, [HOME]: LEFT_OUT } }, UNREAD, { asked });
    await admits(`its rightful bot, ${asked}`, { cards: { ...owners, [HOME]: card("Forge") } }, "forge", { asked });
  }
});

test("a folder that names no owner follows the same order as a name", { skip }, async () => {
  for (const path of [HOME, OLDER]) {
    for (const asked of ["Forge", "bots/forge"]) {
      const beside = (text) => ({ cards: { [BOBS]: bob(), [path]: text } });
      const at = `${path}, ${asked}`;
      await refuses(`hidden, ${at}`, { ...beside(card("Forge", NEW_NAME)), hidden: [path] }, UNSEEN, { asked });
      await refuses(`encrypted, ${at}`, beside(SEALED), UNFIT, { asked });
      await refuses(`left out, ${at}`, beside(LEFT_OUT), UNREAD, { asked });
      await refuses(`readable, ${at}`, beside(card("Forge", NEW_NAME)), STALE, { asked });
      await refuses(`its runner's, ${at}`, beside(card("Forge", RUNNER)), EXCLUSIVE, { asked });
    }
  }
  await admits("no card of their own", { cards: { [BOBS]: bob() } }, "forge", { asked: "bots/forge" });
  // The one call that fixes it names the bot, not its folder.
  for (const asked of ["bots/forge", "bots/ada/forge", "bots/ada/forge/about.md"]) {
    const w = await world({ cards: { [HOME]: card("Forge", NEW_NAME) } });
    assert.match((await w.checkIn("trips", { asked })).text, /setup_bot: "forge" }/, asked);
  }
});

test("the three words a bot can ask by, beside another owner's card that signs the name", { skip }, async () => {
  const ASKED = ["Forge", "bots/forge", "bots/bob/forge"];
  const beside = (text, { bobs = {}, path = HOME, more = {}, hide = false } = {}) => ({ cards: { [BOBS]: bob(bobs), ...(text === undefined ? {} : { [path]: text }), ...more }, hidden: hide ? [path] : [] });
  const seenAs = [["readable", {}, false], ["hidden", {}, true], ["too long", TOO_LONG, false]];
  const says = (label, readable) => (label === "hidden" ? UNSEEN : label === "too long" ? UNFIT : readable);
  for (const asked of ASKED) {
    for (const [label, lines, hide] of seenAs) {
      const fresh = card("Forge", { ...NEW_NAME, ...lines });
      const at = `${label}, ${asked}`;
      // The one case where the word asked makes a difference: another person's bot is asked for by its folder.
      if (asked === "bots/bob/forge") {
        await admits(`a new name, ${at}`, beside(fresh, { hide }), "forge", { asked });
        await refuses(`a new name, bob's is its runner's, ${at}`, beside(fresh, { hide, bobs: RUNNER }), EXCLUSIVE, { asked });
      } else {
        for (const bobs of [{}, RUNNER]) await refuses(`a new name, ${at}`, beside(fresh, { hide, bobs }), says(label, STALE), { asked });
      }
      await refuses(`its runner's, ${at}`, beside(card("Forge", { ...RUNNER, ...lines }), { hide }), says(label, EXCLUSIVE), { asked });
    }
    await admits(`its own card decides over bob's, ${asked}`, beside(card("Forge"), { bobs: RUNNER }), "forge", { asked });
    for (const path of [HOME, ELSEWHERE, OLDER, "bots/smithy/about.md"]) await refuses(`left out at ${path}, ${asked}`, beside(LEFT_OUT, { path }), UNREAD, { asked });
    await refuses(`encrypted, ${asked}`, beside(SEALED), UNFIT, { asked });
    await refuses(`a list for a name, ${asked}`, beside(card("Forge", { mail_name: "[forge, anvil]" }), { path: ELSEWHERE }), UNFIT, { asked });
    await refuses(`a new name, a second left out, ${asked}`, beside(card("Forge", NEW_NAME), { more: { [ELSEWHERE]: LEFT_OUT } }), UNREAD, { asked });
    const desk = { "bots/ada/about.md": card("Ada's desk", { mail_name: "desk" }) };
    await refuses(`its runner's, below an owner's card, ${asked}`, beside(card("Forge", RUNNER), { more: desk }), EXCLUSIVE, { asked });
    await refuses(`left out, below an owner's card, ${asked}`, beside(LEFT_OUT, { more: desk }), UNREAD, { asked });
    // Encrypted at the saved name's path, which is not the word asked.
    await refuses(`encrypted at the saved name, ${asked}`, { ...beside(SEALED, { path: "bots/ada/smith/about.md" }), bound: [["forge", "Smith"]] }, UNFIT, { asked: asked === "Forge" ? "forge" : asked });
  }
  await admits("no card of their own", beside(undefined), "forge", { asked: "bots/bob/forge" });
});

test("a folder that names its owner stands for no one else's card", { skip }, async () => {
  const asked = "bots/bob/forge";
  await refuses("bob's is its runner's", { cards: { [BOBS]: bob(RUNNER) } }, EXCLUSIVE, { asked });
  // Their own folder never stands for another owner's card.
  for (const way of WAYS) {
    const w = await world({ cards: { [BOBS]: bob() } });
    await w.checkIn(way, { asked: "bots/ada/forge" });
    assert.deepEqual(w.checks(), [], way);
    // Nor another owner's for theirs.
    const own = await world({ cards: { [HOME]: card("Forge") } });
    await own.checkIn(way, { asked: "bots/bob/forge" });
    assert.deepEqual(own.checks(), [], way);
  }
});

test("another owner's folder says nothing of a card there that is not this bot's", { skip }, async () => {
  const asked = "bots/bob/forge";
  for (const way of WAYS) {
    const told = [];
    for (const options of [{}, ...[bob({ mail_name: "forge-bob" }), SEALED, BROKEN].map((text) => ({ cards: { [BOBS]: text }, hidden: [BOBS] }))]) {
      const w = await world(options);
      told.push((await w.checkIn(way, { asked })).text);
      assert.deepEqual(w.checks(), [], way);
    }
    assert.equal(new Set(told).size, 1, way);
    assert.doesNotMatch(told[0], UNSEEN, way);
  }
  await refuses("it signs the bound name", { cards: { [BOBS]: bob() }, hidden: [BOBS] }, UNSEEN, { asked });
});

test("several of another owner's cards that sign one name", { skip }, async () => {
  const other = "bots/bob/smithy/about.md";
  for (const asked of ["Forge", "bots/forge", "bots/bob/forge"]) {
    const pair = (lines) => ({ cards: { [BOBS]: bob(), [other]: card("Smith", { owner: "@bob", mail_name: "forge", ...lines }) } });
    await refuses(`hidden, ${asked}`, { ...pair(RUNNER), hidden: [other] }, UNSEEN, { asked });
    await refuses(`too long, ${asked}`, pair({ ...RUNNER, ...TOO_LONG }), UNFIT, { asked });
    await refuses(`too long and hidden, ${asked}`, { ...pair({ ...RUNNER, ...TOO_LONG }), hidden: [other] }, UNSEEN, { asked });
    await refuses(`readable, ${asked}`, pair(RUNNER), EXCLUSIVE, { asked });
    // What an encrypted or left-out card signs can't be known, so the readable one decides.
    for (const text of [SEALED, LEFT_OUT]) await admits(`unknown, ${asked}`, { cards: { [BOBS]: bob(), [other]: text } }, "forge", { asked });
  }
});

test("two of a person's own cards: the readable one that signs the bound name decides, by name or by folder", { skip }, async () => {
  const readable = { [ELSEWHERE]: card("Forge", { mail_name: "forge" }) };
  for (const asked of ["Forge", "bots/forge", "bots/ada/forge"]) {
    await admits(`hidden, ${asked}`, { cards: { ...readable, [HOME]: card("Forge", RUNNER) }, hidden: [HOME] }, "forge", { asked });
    await admits(`encrypted, ${asked}`, { cards: { ...readable, [HOME]: SEALED } }, "forge", { asked });
    await refuses(`none signs it, ${asked}`, { cards: { [ELSEWHERE]: card("Forge", NEW_NAME), [HOME]: SEALED } }, UNFIT, { asked });
  }
});

test("a list for where it runs, and a card with its bot lines gone, are mistakes", { skip }, async () => {
  await refuses("a list", { cards: { [HOME]: card("Forge", { ...RUNNER, runs_on: "[cloudflare]" }) } }, UNFIT);
  await refuses("lines gone, a card below it", { cards: { [OLDER]: "# Forge\n", "bots/forge/anvil/about.md": card("Anvil") } }, UNFIT);
  await admits("an owner's note", { cards: { [OLDER]: "# Forge's bots\n", "bots/forge/anvil/about.md": card("Anvil", { owner: "@forge" }) } });
});
