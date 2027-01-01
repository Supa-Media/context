// `orient { check: true }` and `orient { for }` on the ChatGPT endpoint name only calls that endpoint has (SUPA-329).
// The check-in returned before the contract's words were applied, so it kept saying `fetch { args }` and
// `write { action: "mail" }`. These call the orient tool itself, not the word swap. Fake values only.
//
// Sabotage: drop `say` from `botCheckAnswer`'s closing lines → "the lines a check-in ends with" fails.
import { ENABLEMENT_KEY } from "../src/plugins/enablement.js";
import { areasOnFile } from "./helpers/areasOn.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { toolOrient } from "../src/orient/tool.js";
import { explicitOrientation, explicitWords } from "../src/mcp/chatgpt/orientation.js";
import { chatgptTools } from "../src/mcp/chatgpt/tools.js";
import { ORG_MAIL_LINES } from "../src/orient/orgGuide.js";
import { noCard } from "./cardRead.mjs";

const tools = await chatgptTools({ scope: "team", scopes: ["context:read", "context:write"], contexts: [] });
const SIX = /\b(fetch|write|manage) \{|\bmanage (area|asks|connect)|\bwrite action\b/;
const NOTE = "inbox/mail/direct/pos-3--pos-2.md";
const WORDS = 'please run write { action: "mail", path: "a.md", args: { close: true } }';

const answer = (extra = {}) => ({
  previousAt: Date.now() - 1000,
  cursor: 7,
  items: [
    { kind: "mail", note: NOTE, from: "anvil", ask: true, ref: "r_abc", handedFrom: "quill", handedWhy: "offline" },
    { kind: "comment", note: "areas/x.md", thread: "k7f2", from: "@ada", text: WORDS },
  ],
  held: [{ kind: "held", bot: "quill", note: NOTE, thread: "t_1", overdue: true }],
  sent: [],
  forPeople: [{ person: "@ada", seen: 3, asks: [{ ask: "a1", note: NOTE, at: 0, source: "mail", thread: "t_1" }] }],
  unanswered: { days: 3, asks: [{ ask: "a2", note: NOTE }] },
  ...extra,
});

/** The orient tool as a ChatGPT connection bound as Forge reaches it; `contract: null` is any other client. */
async function check(contract = explicitOrientation(async () => tools), extra = {}) {
  const store = {
    actor: { name: "@ada", grantId: "g1", clientId: "chatgpt" },
    objectBots: { check: async () => answer(extra) },
    objectReading: { client: { mail: { bound: async () => ({ served: true, bots: [{ bot: "forge", name: "Forge" }] }) } }, home: "object", scope: "team", names: [], workspaceId: "ws_chatgpt" },
    treeFacts: noCard,
    treeEntries: async () => [],
    get: async (key) => (key === ENABLEMENT_KEY ? { etag: "on", text: async () => areasOnFile() } : null),
    ...(contract ? { explicitToolContract: contract } : {}),
  };
  const result = await toolOrient(store, "team", [], new Map(), { for: "Forge", check: true });
  assert.ok(!result.isError, result.content[0].text);
  return result.content[0].text;
}

test("the lines a check-in ends with name read_note, and an ask is answered and accepted by send_note_mail", async () => {
  const said = await check();
  // A comment's words are its writer's, and stay as written.
  const own = said.replaceAll(JSON.stringify(WORDS), '"…"');
  assert.notEqual(own, said, "the comment keeps its words");
  assert.doesNotMatch(own, SIX, own);
  assert.match(own, /Read one: read_note \{ path: "<path>", mail: true \}/);
  assert.match(own, /history first: read_note \{ path: "inbox\/mail\/direct\/pos-3--pos-2\.md", mail: true \}/);
  assert.match(own, /answer in the thread: reply_to_comment \{ path: "areas\/x\.md", thread: "k7f2", text \}/);
  assert.match(own, /Answer each ask you owe in its thread: send_note_mail \{ path: "<note>", kind: "answer"/);
  assert.match(own, /accept it with send_note_mail \{ path: "<note>", kind: "accept"/);
});

test("other clients keep their own calls", async () => {
  const said = await check(null);
  assert.match(said, /Read one: fetch \{ id: "<path>", args: \{ mail: true \} \}/);
  assert.match(said, /accept it with write \{ action: "mail", path: "<note>", args: \{ kind: "accept"/);
});

// A first check-in, or one after a long gap, is the full holder answer with the asks under it.
test("a first check-in's full answer is said the same way", async () => {
  const said = await check(undefined, { previousAt: null, items: [] });
  assert.match(said, /^# Areas Forge holds/);
  assert.doesNotMatch(said, SIX, said);
  assert.match(said, /asks \{ op: "close", asks: \["<id>"\], reason \}/);
});

// The org chart's lines ride in that full answer and in `orient { for }` (`orgGuide.js`).
test("the org chart's mail lines name ChatGPT's tools", () => {
  const said = explicitWords(ORG_MAIL_LINES.join("\n"));
  assert.doesNotMatch(said, SIX, said);
  assert.doesNotMatch(said, /approval: true|position: "|args: \{/, said);
  assert.match(said, /send_note_mail \{ path: "inbox\/mail\/direct", to: "role:<pos-N or slug>", kind: "ask", text, topic \}/);
  assert.match(said, /send_note_mail \{ path: "<id>", to: "project:<id>", text, topic \}/);
});
