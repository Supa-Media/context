// A connection takes a bot binding off itself (`tools/notes/botUnbind.js`; Dev2, 2026-12-16: "you shouldnt be bound
// as any of those bots, you are not a bot"). Invented bots and grants only.
import { test } from "node:test";
import assert from "node:assert/strict";

import { mailBots } from "../src/workspaceStore/mailBots.js";
import { HOMES, workspaceClient } from "../src/workspaceStore/api.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { texObjects } from "../src/texStore/objects.js";
import { boundBotsOf } from "../src/mail/boundBot.js";
import { toolUnbindBot, unbindRefusal } from "../src/tools/notes/botUnbind.js";
import { helperRefusal } from "../src/tools/notes/botHelpers.js";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

function sqlOf() {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query, ...binds) {
      const statement = db.prepare(query);
      if (/^\s*SELECT/i.test(query)) {
        const all = statement.all(...binds);
        return { toArray: () => all };
      }
      statement.run(...binds);
      return { toArray: () => [] };
    },
  };
}

const textOf = (result) => result.content.map((part) => part.text).join("\n");

test("the table drops one bot or every bot of one connection, and nobody else's", { skip }, () => {
  const bots = mailBots(sqlOf());
  bots.bind("g1", { bot: "steve-jobs", name: "Steve Jobs" });
  bots.bind("g1", { bot: "bug-basher", name: "Bug Basher" });
  bots.bind("g2", { bot: "steve-jobs", name: "Steve Jobs" });
  assert.deepEqual(bots.unbind("g1", { bots: ["bug-basher"] }), { ok: true, dropped: ["bug-basher"] });
  assert.deepEqual(bots.of("g1").map((b) => b.bot), ["steve-jobs"]);
  assert.deepEqual(bots.unbind("g1"), { ok: true, dropped: ["steve-jobs"] });
  assert.deepEqual(bots.of("g1"), []);
  assert.deepEqual(bots.of("g2").map((b) => b.bot), ["steve-jobs"]);
  assert.deepEqual(bots.unbind("g1"), { ok: true, dropped: [] });
  assert.ok(bots.unbind("g1", { bots: ["Not A Bot"] }).error);
  assert.ok(bots.unbind("", {}).error);
});

function world(actor) {
  const sql = sqlOf();
  const store = { sql, objects: texObjects(sql), rows: workspaceRows(sql), members: workspaceMembers(sql) };
  const env = { WORKSPACE_STORE: { idFromName: (name) => ({ name }), get: () => ({ fetch: (request) => serveWorkspaceStore(store, request) }) } };
  const client = workspaceClient(env, "ws_unbind");
  const make = (grantId, extra = {}) => ({
    actor: { workspaceId: "ws_unbind", userId: "u1", grantId, clientId: "claude", role: "owner", ...actor, ...extra },
    objectReading: { client, home: HOMES.OBJECT, scope: "team", workspaceId: "ws_unbind", userId: "u1" },
  });
  return { client, make };
}

test("a connection unbinds itself through the object's own dispatch and is its person again", { skip }, async () => {
  const { client, make } = world({});
  await client.setHome(HOMES.OBJECT);
  await client.mail.bind({ grantId: "g1", bot: "steve-jobs", name: "Steve Jobs" });
  await client.mail.bind({ grantId: "g1", bot: "bug-basher", name: "Bug Basher" });
  await client.mail.bind({ grantId: "g2", bot: "grok-bot", name: "Grok Bot" });

  assert.match(textOf(await toolUnbindBot(make("g1"), "grok-bot")), /not "grok-bot"/);
  const one = await toolUnbindBot(make("g1"), "bug-basher");
  assert.match(textOf(one), /no longer bug-basher/);
  assert.match(textOf(one), /still bound as: steve-jobs/);
  const all = await toolUnbindBot(make("g1"), true);
  assert.match(textOf(all), /own person on this connection again/);
  assert.deepEqual(await boundBotsOf(make("g1")), []);
  // Another connection's binding stays.
  assert.deepEqual((await boundBotsOf(make("g2"))).map((b) => b.bot), ["grok-bot"]);
  assert.match(textOf(await toolUnbindBot(make("g1"), true)), /bound as no bot/);
  assert.equal((await toolUnbindBot(make("g1"), 3)).isError, true);
});

test("a binding that is not the connection's own choice can't be taken off", { skip }, async () => {
  const { client, make } = world({});
  await client.setHome(HOMES.OBJECT);
  await client.mail.bind({ grantId: "run", bot: "workhorse", name: "Workhorse" });
  for (const extra of [{ clientId: "context_bot_runner_workhorse" }, { clientId: "context_tex_machine_run" }, { groupChat: "c1" }, { helper: { name: "Claude" } }]) {
    const answer = await toolUnbindBot(make("run", extra), true);
    assert.equal(answer.isError, true);
    assert.match(textOf(answer), /refused/);
  }
  assert.deepEqual((await boundBotsOf(make("run"))).map((b) => b.bot), ["workhorse"]);
  assert.equal(unbindRefusal({ clientId: "claude" }), null);
  // The helper refusal in manage area names it too.
  assert.match(textOf(helperRefusal({ actor: { helper: { name: "Claude", botName: "Pip" } } }, { unbind_bot: true })), /unbind_bot/);
});
