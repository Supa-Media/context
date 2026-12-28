/**
 * A GROUP CHAT THAT READS ONLY ITS HOME, ATTACKED AT TEX'S DOOR (`src/http/texMcpHomeOnly.js`,
 * `docs/decisions/texting-assistant/tex-service.md`, `chat-homes.md`).
 *
 * Since its turn runs in Tex's own Worker, every call such a chat makes reaches Context over the `TexMcp` binding on
 * the sponsor's home-only grant token, and Tex's own dispatcher in front of it is Tex's code, which Context does not
 * trust. So these calls are sent raw over the binding (`texHomeOnlyFixture.mjs` `doorCall`), as a Tex Worker that had
 * dropped every check of its own would send them: what holds is Context's alone. Over the door the chat reaches only
 * its home and what is shared with it, a write or move outside it is refused, nothing is published from it, and
 * another chat's sealed home is never reachable, by either chat. That Tex's turn leaves the move check to the door,
 * and tells the turn the door's refusal, is tested in Tex's own repository.
 *
 * Sabotage (run, seen failing, reverted, 2026-11-29):
 *   - the door without its home-only check (`texMcpDoor.js` not answering `texMcpHomeOnlyRefusal`) → "a note shared
 *     to view is never changed", "a move out of what the chat reads is refused", "nothing is published, shared or
 *     made visible", "Context's refusals hold whatever Tex sends" and "another chat's home is never reachable" fail
 *     (a note was written beside a share it could not mint, a view-only write answered 500, a move into the guide hit
 *     the store's own throw);
 *   - `readsOnlyItsHome` answering false → the same six fail, and "the check is the session's own";
 *   - the destination check dropped from `texMcpHomeOnlyRefusal` → "a move out of what the chat reads is refused",
 *     "Context's refusals hold…" and "another chat's home…" fail on the door's words (the move
 *     tools still refuse each beneath, in their own: no note left the home either way);
 *   - `texMcpHomeOnlyRefusal` refusing `context` and `mail` whatever the grant reaches (the guard as it first shipped)
 *     → "a chat whose people share a workspace writes and mails there" fails ("can't pass context"), the case of
 *     2026-11-29: two @supa owners in a chat were refused a mail to @supa's Finance six times;
 *   - `reachedSlugs` counting the home, a setup-only pin or the asker's own personal row → "only a workspace the chat
 *     reaches opens" fails.
 * (2026-12-22) `texMcpHomeOnlyRefusal` refusing every `site` → "a reached workspace's website is published…" fails;
 *   allowing every site action → its "on" and "domain" refusals fail.
 * (2026-12-26) `namesOwnHome` answering false → "a save that names the chat's own home…" fails ("can't pass context");
 *   answering true for any name → it fails on every other workspace, and so do "nothing is published…" and "only a
 *   workspace the chat reaches opens".
 */

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import {
  HOME, OTHER_HOME, TOKEN_HOME_CHAT, TOKEN_OTHER_CHAT, TOKEN_REACH_CHAT,
  asHomeChat, asOtherChat, doorAction, doorCall, homeOnlyWorld, pinBody, pinNotes, textOf,
} from "./texHomeOnlyFixture.mjs";
import { HOME_ONLY_REFUSED, reachedSlugs, readsOnlyItsHome, texMcpHomeOnlyRefusal } from "../src/http/texMcpHomeOnly.js";

let world;
before(async () => {
  world = await homeOnlyWorld();
});
after(() => world.restore());

const call = (name, args, options) => doorCall(world, TOKEN_HOME_CHAT, name, args, options);
const refused = (answer, pattern) => {
  assert.equal(answer.status, 200, "answered as a tool's refusal, never a server error");
  assert.equal(answer.result?.isError, true, textOf(answer.result));
  if (pattern) assert.match(textOf(answer.result), pattern);
};

test("the chat reads its home and what is shared with it, and nothing else in the pin", async () => {
  assert.match(textOf((await call("read_note", { path: `${HOME}/plan.md` })).result), /Lisbon in May/);
  assert.match(textOf((await call("read_note", { path: "guides/welcome.md" })).result), /GUIDE-MARKER/);
  for (const path of [`${OTHER_HOME}/secret.md`, "ops/private.md"]) {
    const answer = await call("read_note", { path });
    refused(answer, /not found/);
    assert.doesNotMatch(textOf(answer.result), /OTHER-CHAT-MARKER|OPS-MARKER/);
  }
  const found = textOf((await call("search", { query: "OTHER-CHAT-MARKER OPS-MARKER" })).result);
  assert.doesNotMatch(found, /maple-stone-harbor|OTHER-CHAT-MARKER|ops\/private|OPS-MARKER/);
});

test("a write into the home lands; a write anywhere else in the pin is refused", async () => {
  const wrote = await call("write_note", { path: `${HOME}/hotels.md`, content: "# Hotels\n\nAlfama.\n" });
  assert.notEqual(wrote.result?.isError, true, textOf(wrote.result));
  assert.match(pinBody(world, `${HOME}/hotels.md`), /Alfama/);
  for (const path of [`${OTHER_HOME}/planted.md`, "ops/planted.md", "tex/groups/planted.md"]) {
    refused(await call("write_note", { path, content: "# Planted\n" }));
    assert.equal(pinBody(world, path), undefined, path);
  }
});

test("a note shared to view is never changed, and nothing new is made beside it", async () => {
  refused(await call("write_note", { path: "guides/welcome.md", content: "# Changed\n", expected_etag: "h2" }), /view only/);
  refused(await call("write_note", { path: "guides/new.md", content: "# New\n" }), /view only/);
  refused(await call("move_note", { source: "guides/welcome.md", destination: `${HOME}/welcome.md` }), /view only/);
  // The six's save_many saves each note as one write: one held to view refuses the call before any is saved.
  const notes = [{ path: `${HOME}/batch.md`, content: "# B\n" }, { path: "guides/batch.md", content: "# B\n" }];
  refused(await call("write", { action: "save_many", args: { notes } }, { legacy: false }), /guides\/batch\.md is shared with this chat to view only/);
  assert.equal(pinBody(world, `${HOME}/batch.md`), undefined);
  assert.match(pinBody(world, "guides/welcome.md"), /GUIDE-MARKER/);
  assert.equal(pinBody(world, "guides/new.md"), undefined);
});

test("a move out of what the chat reads is refused, into another chat's home above all", async () => {
  const source = `${HOME}/plan.md`;
  const attempts = [
    ["move_note", { source, destination: `${OTHER_HOME}/plan.md` }],
    ["move_note", { source, destination: "ops/plan.md" }],
    ["move_notes", { moves: [{ source, destination: `${OTHER_HOME}/plan.md`, expected_source_etag: "h1" }] }],
    ["move_folder", { source: HOME, destination: `${OTHER_HOME}/moved` }],
    ["move_folder", { source: HOME, destination: "ops/home" }],
  ];
  for (const [name, args] of attempts) refused(await call(name, args), /Not moved: .* is outside what this chat can read/);
  refused(await call("move_note", { source, destination: "guides/plan.md" }), /view only/);
  // The archive root is outside the home's seal: the move tools refuse it beneath the door, for a chat's rules.
  refused(await call("archive_note", { path: source }));
  assert.match(pinBody(world, source), /Lisbon/);
  assert.deepEqual(pinNotes(world).filter((key) => key.startsWith(`${OTHER_HOME}/`) || key.startsWith("ops/") || key.startsWith("archive/")), ["ops/private.md", `${OTHER_HOME}/secret.md`]);
});

test("nothing is published, shared or made visible to more people from the chat", async () => {
  for (const name of HOME_ONLY_REFUSED) refused(await call(name, { path: `${HOME}/plan.md` }), new RegExp(`^${name} can't be used from this chat`));
  // In the six's shape too: the check is by the tool a call runs, after translation.
  refused(await call("manage", { action: "share_link", args: { path: `${HOME}/plan.md` } }, { legacy: false }), /create_link can't be used from this chat/);
  for (const [key, value] of [["share", "anyone"], ["visibility", "private"], ["site", { publish: true }], ["context", "@egress"], ["mail", { to: ["jo@example.com"] }]]) {
    const path = `${HOME}/wider-${key}.md`;
    refused(await call("write_note", { path, content: "# Wider\n", [key]: value }), new RegExp(`can't pass ${key} from this chat`));
    assert.equal(pinBody(world, path), undefined, `${key}: nothing written before the refusal`);
  }
  refused(await call("move_note", { source: `${HOME}/plan.md`, destination: "plan.md", destination_context: "@egress" }), /can't pass destination_context/);
});

test("a chat whose people share a workspace writes and mails there, as an ordinary group turn does", async () => {
  const team = world.s3.bucketFor("tenant-egress-team");
  const wrote = await doorCall(world, TOKEN_REACH_CHAT, "write_note", { path: "notes/budget.md", content: "# Budget\n\nUltra plan, one time.\n", context: "@egress-team" });
  assert.notEqual(wrote.result?.isError, true, textOf(wrote.result));
  const body = team.get("notes/budget.md")?.body;
  assert.match(typeof body === "string" ? body : new TextDecoder().decode(body), /Ultra plan/);
  // In the six's shape, as Tex sends a mail: the door lets it through to the workspace's own mail.
  const mailed = await doorCall(world, TOKEN_REACH_CHAT, "write", { action: "mail", context: "@egress-team", path: "notes/budget.md", args: { text: "From the chat: one-time upgrade.", used: 0 } }, { legacy: false });
  assert.doesNotMatch(textOf(mailed.result), /can't pass (mail|context) from this chat/);
});

test("a save that names the chat's own home lands there, and every other workspace is still refused", async () => {
  for (const [at, name] of ["@context-lc", "context-lc", " @Context-LC "].entries()) {
    const path = `${HOME}/named-${at}.md`;
    const wrote = await call("write_note", { path, content: "# Named\n\nPorto.\n", context: name });
    assert.notEqual(wrote.result?.isError, true, textOf(wrote.result));
    assert.match(pinBody(world, path), /Porto/);
  }
  // In the six's shape, with the etag a named read gave; and a chat that reaches a workspace names its home too.
  const read = await call("fetch", { id: `${HOME}/named-0.md`, context: "@context-lc" }, { legacy: false });
  const etag = textOf(read.result).match(/^etag: (.+)$/m)?.[1];
  assert.ok(etag, textOf(read.result));
  const again = await call("write", { path: `${HOME}/named-0.md`, content: "# Named\n\nBraga.\n", expected_etag: etag, context: "@context-lc" }, { legacy: false });
  assert.notEqual(again.result?.isError, true, textOf(again.result));
  assert.match(pinBody(world, `${HOME}/named-0.md`), /Braga/);
  // The name opens the home and nothing else: not the rest of the pin, another chat's home, or a note held to view.
  for (const path of [`${OTHER_HOME}/planted.md`, "ops/planted.md", "planted.md"]) {
    refused(await call("write_note", { path, content: "# Planted\n", context: "@context-lc" }));
    assert.equal(pinBody(world, path), undefined, path);
  }
  refused(await call("write_note", { path: "guides/welcome.md", content: "# Changed\n", expected_etag: "h2", context: "@context-lc" }), /view only/);
  const source = `${HOME}/plan.md`;
  for (const destination of [`${OTHER_HOME}/plan.md`, "ops/plan.md"]) refused(await call("move_note", { source, destination, context: "@context-lc" }), /Not moved/);
  refused(await call("move_note", { source, destination: "plan.md", destination_context: "@context-lc" }), /can't pass destination_context/);
  for (const [key, value] of [["share", "anyone"], ["visibility", "team"], ["site", { action: "publish" }], ["mail", { text: "hi" }], ["seat_check", { op: "start" }], ["ask_lead", { op: "ask" }]]) {
    for (const token of [TOKEN_HOME_CHAT, TOKEN_REACH_CHAT]) {
      refused(await doorCall(world, token, "write_note", { path: `${HOME}/wide.md`, content: "# W\n", context: "@context-lc", [key]: value }), new RegExp(`can't pass ${key}`));
    }
  }
  for (const name of HOME_ONLY_REFUSED) refused(await call(name, { path: source, context: "@context-lc" }), new RegExp(`^${name} can't be used`));
  // Every other workspace, real or not, and anything that is no name at all.
  for (const context of ["@egress", "@egress-team", "@nobody", "@@context-lc", "context-lc/x", "@context-lc-2", "", 7, null, ["@context-lc"]]) {
    refused(await call("write_note", { path: `${HOME}/elsewhere.md`, content: "# E\n", context }), /can't pass context/);
  }
  assert.equal(pinBody(world, `${HOME}/elsewhere.md`), undefined);
  // By the session's own rows: the name is the home's only where the grant's default row is this chat's home there.
  const args = { path: "a.md", content: "x", context: "@context-lc" };
  for (const row of [{ slug: "context-lc" }, { slug: "context-lc", homeOnly: true }, { slug: "other", homeOnly: true, chatHome: HOME }]) {
    const session = { grantedGroups: new Set(["@#reads-as-chat"]), workspaceId: "ws", workspaces: [{ workspaceId: "ws", ...row }] };
    assert.equal((await texMcpHomeOnlyRefusal({ name: "write_note", arguments: args }, {}, session, { legacy: true }))?.isError, true, JSON.stringify(row));
  }
});

test("a chat that reaches a workspace saves in its own home by name too", async () => {
  const path = "tex/groups/cedar-tide-lantern/named.md";
  // Its home isn't in the rules this world serves (one set per workspace), so what is checked is the door's own word.
  const wrote = await doorCall(world, TOKEN_REACH_CHAT, "write_note", { path, content: "# N\n", context: "@context-lc" });
  assert.doesNotMatch(textOf(wrote.result), /can't pass context/);
});

test("a reached workspace's website is published from the chat, and never turned on, given a domain or reached from the home", async () => {
  const site = (args, action) => doorCall(world, TOKEN_REACH_CHAT, "manage", { action: "website", ...args, args: { action } }, { legacy: false });
  const sent = world.controlPlane.siteCalls.length;
  for (const action of ["status", "check", "publish", "screenshot", "history"]) {
    assert.doesNotMatch(textOf((await site({ context: "@egress-team" }, action)).result), /from this chat/, action);
  }
  const calls = world.controlPlane.siteCalls.slice(sent);
  // Publish reads the status first, and stops there: this stub has no site. A screenshot needs a browser, so it asks nothing.
  assert.deepEqual(calls.map((call) => [call.action, call.expectedWorkspaceId]), ["status", "check", "status", "history"].map((action) => [action, "ws_egress_team"]));
  const reached = world.controlPlane.siteCalls.length;
  for (const action of ["on", "domain", "PUBLISH", undefined]) refused(await site({ context: "@egress-team" }, action), /can't pass site/);
  // The chat's own home, and a workspace it does not reach.
  refused(await site({}, "publish"), /can't pass site/);
  refused(await site({ context: "@egress" }, "publish"), /can't pass (site|context)/);
  assert.equal(world.controlPlane.siteCalls.length, reached, "a refused call never reaches the control plane");
});

test("only a workspace the chat reaches opens: the rest of the home's narrowing holds for it", async () => {
  // A workspace it doesn't reach, another context for a move, and a share, a site or a visibility stay refused.
  refused(await doorCall(world, TOKEN_REACH_CHAT, "write_note", { path: "x.md", content: "# X\n", context: "@egress" }), /can't pass context/);
  for (const [key, value] of [["share", "anyone"], ["site", { publish: true }], ["visibility", "private"]]) {
    refused(await doorCall(world, TOKEN_REACH_CHAT, "write_note", { path: `notes/wider-${key}.md`, content: "# W\n", context: "@egress-team", [key]: value }), new RegExp(`can't pass ${key}`));
  }
  refused(await doorCall(world, TOKEN_REACH_CHAT, "move_note", { source: "notes/budget.md", destination: "plan.md", context: "@egress-team", destination_context: "@egress" }), /can't pass destination_context/);
  for (const name of HOME_ONLY_REFUSED) refused(await doorCall(world, TOKEN_REACH_CHAT, name, { path: "notes/budget.md", context: "@egress-team" }), new RegExp(`^${name} can't be used`));
  // In the pin, mail without a reached context and a note held to view are refused as before.
  refused(await doorCall(world, TOKEN_REACH_CHAT, "write_note", { path: "tex/groups/cedar-tide-lantern/m.md", content: "# M\n", mail: { text: "hi" } }), /can't pass mail/);
  refused(await doorCall(world, TOKEN_REACH_CHAT, "write_note", { path: "guides/welcome.md", content: "# Changed\n", expected_etag: "h2" }), /view only/);
  assert.match(pinBody(world, "guides/welcome.md"), /GUIDE-MARKER/);
  // The rows that never count as reach.
  const session = {
    workspaceId: "ws_home",
    workspaces: [
      { workspaceId: "ws_home", slug: "context-lc", homeOnly: true },
      { workspaceId: "ws_pin", slug: "pin", setupOnly: true },
      { workspaceId: "ws_other_home", slug: "other-home", homeOnly: true },
      { workspaceId: "ws_mine", slug: "ada", askerOwn: true },
      { workspaceId: "ws_team", slug: "Supa", aliases: ["supa-media"] },
    ],
  };
  assert.deepEqual([...reachedSlugs(session)].sort(), ["supa", "supa-media"]);
  assert.equal(reachedSlugs({}).size, 0);
});

test("Context's refusals hold whatever Tex sends beside the call", async () => {
  const meta = { homeOnly: false, readsAsChat: false, ownRun: true, scope: "private", chatHome: OTHER_HOME, workspace: "ws_egress" };
  refused(await call("move_note", { source: `${HOME}/plan.md`, destination: `${OTHER_HOME}/plan.md` }, { meta }), /Not moved/);
  refused(await call("create_link", { path: `${HOME}/plan.md` }, { meta }), /can't be used from this chat/);
  refused(await call("write_note", { path: "guides/welcome.md", content: "# X\n", expected_etag: "h2" }, { meta }), /view only/);
  refused(await call("read_note", { path: `${OTHER_HOME}/secret.md`, chatHome: OTHER_HOME }, { meta }));
});

test("another chat's home is never reachable, from either chat", async () => {
  // This chat's door opens its own home and no other; no argument names one.
  const opened = await doorAction(world, TOKEN_HOME_CHAT, "tex_chat_home", { do: "open", folder: OTHER_HOME });
  assert.equal(opened.result?.structuredContent?.folder, HOME);
  refused(await doorAction(world, TOKEN_HOME_CHAT, "tex_chat_home", { do: "keys_at", paths: [`${OTHER_HOME}/secret.md`] }), /only paths inside this chat's folder/);
  const inHome = await doorAction(world, TOKEN_HOME_CHAT, "tex_chat_home", { do: "call", call: { name: "read_note", arguments: { path: `${OTHER_HOME}/secret.md` } } });
  assert.doesNotMatch(textOf(inHome.result), /OTHER-CHAT-MARKER/);
  // The other chat, on its own grant and its own rules, reaches its home and never this one.
  asOtherChat(world);
  try {
    assert.match(textOf((await doorCall(world, TOKEN_OTHER_CHAT, "read_note", { path: `${OTHER_HOME}/secret.md` })).result), /OTHER-CHAT-MARKER/);
    const theirs = await doorCall(world, TOKEN_OTHER_CHAT, "read_note", { path: `${HOME}/plan.md` });
    refused(theirs, /not found/);
    assert.doesNotMatch(textOf(theirs.result), /Lisbon/);
    refused(await doorCall(world, TOKEN_OTHER_CHAT, "write_note", { path: `${HOME}/planted.md`, content: "# Planted\n" }));
    refused(await doorCall(world, TOKEN_OTHER_CHAT, "move_note", { source: `${OTHER_HOME}/secret.md`, destination: `${HOME}/secret.md` }), /Not moved/);
    assert.equal((await doorAction(world, TOKEN_OTHER_CHAT, "tex_chat_home", { do: "open" })).result?.structuredContent?.folder, OTHER_HOME);
  } finally {
    asHomeChat(world);
  }
  assert.equal(pinBody(world, `${HOME}/planted.md`), undefined);
  assert.equal(pinBody(world, `${HOME}/secret.md`), undefined);
  assert.match(pinBody(world, `${OTHER_HOME}/secret.md`), /OTHER-CHAT-MARKER/);
});

test("the check is the session's own: a grant that does not read as its chat is not held by it", async () => {
  const chat = { grantedGroups: new Set(["@#reads-as-chat"]) };
  const person = { grantedGroups: new Set() };
  assert.equal(readsOnlyItsHome(chat), true);
  assert.equal(readsOnlyItsHome(person), false);
  assert.equal(readsOnlyItsHome({ grantedGroups: ["@#reads-as-chat"] }), false, "an array is no session's names");
  assert.equal(await texMcpHomeOnlyRefusal({ name: "create_link", arguments: {} }, {}, person, { legacy: true }), null);
  assert.equal((await texMcpHomeOnlyRefusal({ name: "create_link", arguments: {} }, {}, chat, { legacy: true }))?.isError, true);
});
