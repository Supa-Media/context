// A workspace's object and each person's own, all real (`src/workspaceStore.js`), joined by a namespace, with Expo faked
// at the edge. Made-up people and mail only.
import { WorkspaceStore } from "../src/workspaceStore.js";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { PHONE_ALERTS_FLAG } from "../src/workspaceStore/phoneSend.js";
import { durableSqlite } from "./durableSqlite.mjs";
import { seedSeats } from "./orgSeats.mjs";

export const NOW = Date.parse("2026-12-20T09:00:00.000Z");
export const iso = (ms) => new Date(ms).toISOString();
export const hash = (seed) => seed.repeat(64).slice(0, 64);
export const phone = (name) => `ExponentPushToken[${name.padEnd(12, "0")}]`;
export const noteOf = (lines, above = "Words.") => `# Mail\n\n${above}\n\n\`\`\`mail\n${lines.map((each) => `${each}\n`).join("")}\`\`\`\n`;
export const DIRECT = "0199c000-0000-7000-8000-0000000000a1";

export async function world(t, { on = true, flags = ["ada", "bo", "cy"], names = null } = {}) {
  const real = { now: Date.now, fetch: globalThis.fetch, log: console.log };
  const clock = { now: NOW };
  const logs = [];
  Date.now = () => clock.now;
  console.log = (...args) => logs.push(args.join(" "));
  const expo = { sent: [], answer: null, receipts: {}, before: null };
  globalThis.fetch = async (url, init) => {
    // As a Worker does, whose fetch has no such mode: every alert would fail.
    if (init.redirect === "error") throw new TypeError("Invalid redirect value");
    const body = JSON.parse(init.body);
    // The control plane's names for members; with none given it is down, as for every other call.
    if (names !== null && String(url).endsWith("/gateway/access/profiles")) {
      return Response.json({ profiles: body.people.flatMap(({ userId }) => (names[userId] === undefined ? [] : [{ userId, name: names[userId] }])) });
    }
    if (String(url).endsWith("/getReceipts")) return Response.json({ data: Object.fromEntries(body.ids.filter((id) => expo.receipts[id]).map((id) => [id, expo.receipts[id]])) });
    if (!String(url).startsWith("https://exp.host/")) return Response.json({}, { status: 503 });
    if (expo.answer !== null) return expo.answer(body);
    expo.sent.push(...body);
    return Response.json({ data: body.map((_, index) => ({ status: "ok", id: `ticket-${expo.sent.length}-${index}` })) });
  };
  t.after(() => {
    Date.now = real.now;
    globalThis.fetch = real.fetch;
    console.log = real.log;
  });

  const objects = new Map();
  const alarms = new Map();
  const env = { CONTROL_PLANE_URL: "https://control.example.test", GATEWAY_SECRET: "fake-secret", CONTEXT_MAIL_ROWS: "on", ...(on ? { CONTEXT_PHONE_ALERTS: "on" } : {}) };
  const objectOf = (name) => {
    if (!objects.has(name)) {
      const { sql, transact } = durableSqlite();
      const state = {
        id: { toString: () => name },
        storage: { sql, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async (time) => void alarms.set(name, time) },
        waitUntil: (promise) => void Promise.resolve(promise).catch(() => {}),
        getWebSockets: () => [],
        acceptWebSocket() {},
        setWebSocketAutoResponse() {},
      };
      objects.set(name, new WorkspaceStore(state, env));
    }
    return objects.get(name);
  };
  env.WORKSPACE_STORE = { idFromName: (name) => ({ name }), get: (id) => ({ fetch: (request) => objectOf(id.name).fetch(request) }) };

  const client = (workspaceId) => workspaceClient(env, workspaceId);
  /** Somebody signed in on a phone: their connection as the control plane keeps it. */
  const signIn = async (who, { seed, session, expiresAt = clock.now + 3_600_000, ends = clock.now + 30 * 86_400_000, clientId = "context_console" }) =>
    await client(`ws_${who}`).access.connections.put([{ grantId: `g_${seed}`, clientId, workspaceId: `ws_${who}`, scopes: ["context:read"], tokenHash: hash(seed), refreshHash: hash(`f${seed}`), expiresAt, status: "active", signIn: session, signInEnds: ends, at: clock.now }]);
  for (const who of ["ada", "bo", "cy"]) {
    const { access } = client(`ws_${who}`);
    await access.pin(`u_${who}`);
    await access.reach.put([
      { workspaceId: `ws_${who}`, slug: who, kind: "personal", role: "owner", groups: [], at: 1 },
      { workspaceId: "ws_team", slug: "team", kind: "shared", role: who === "ada" ? "owner" : "member", groups: [], at: 1 },
    ]);
    await access.setHome("object");
    if (flags.includes(who)) await access.flags.put({ flags: [PHONE_ALERTS_FLAG], at: 1 });
  }

  const team = objectOf("workspace:ws_team");
  const store = team.ready();
  store.rows.pinWorkspace("ws_team");
  store.rows.setHome("object");
  let version = 0;
  const rules = (notes = []) => store.rows.putRules({ etag: `m.${(version += 1)}`, accessVersion: version, folders: [{ prefix: "inbox", visibility: "team" }, { prefix: "projects", visibility: "team" }], notes });
  store.rows.put([{ id: "f1", path: "inbox", kind: "folder", at: 1 }, { id: "f2", path: "projects", kind: "folder", at: 1 }]);
  rules();
  // No note is granted to a name of anyone's: the members' rules alone decide.
  store.access.put({ version: 1, rows: [], pending: [], accounts: true, sealsChats: false, moving: 0 });
  let at = 1;
  const member = (who, role = who === "ada" ? "owner" : "member") => ({ userId: `u_${who}`, personalWorkspaceId: `ws_${who}`, role, groups: [], at: (at += 1) });
  store.members.put("members", [member("ada"), member("bo"), member("cy")]);
  store.members.setHome("object");
  for (const who of ["ada", "bo", "cy"]) store.commentPings.learn(`@${who}`, `u_${who}`);
  seedSeats(store.sql, [
    { id: "pos-1", path: "inbox/seats/one.md", title: "Lead", kind: "human", actor: "u_ada", handle: "@ada", parent: null, aliases: [] },
    { id: "pos-2", path: "inbox/seats/two.md", title: "Planner", kind: "bot", actor: "atlas", parent: "pos-1", aliases: [] },
    { id: "pos-3", path: "inbox/seats/three.md", title: "Builder", kind: "bot", actor: "bolt", parent: "pos-2", aliases: [] },
  ]);

  const write = async (id, path, text) => {
    const saved = await store.objects.put(`notes/${id}.md`, text);
    if (store.rows.byNoteId(id) === null) store.rows.put([{ id: `row-${id}`, noteId: id, path, kind: "file", storageKey: `notes/${id}.md`, etag: saved.etag, at: (at += 1) }]);
    store.onTreeChange?.({ paths: [path] });
    // Rows and comments are read once a save has landed.
    await new Promise((resolve) => setImmediate(resolve));
  };
  return {
    env, clock, expo, logs, store, client, signIn, rules, write,
    save: async (who, name, seed) => await client(`ws_${who}`).access.phones.save({ tokenHash: hash(seed), address: phone(name), platform: "ios" }),
    /** Signed in on a phone with alerts turned on. */
    async withPhone(who, name = who, seed = { ada: "a1", bo: "b1", cy: "c1" }[who], ends) {
      await signIn(who, { seed, session: `s_${name}`, ends });
      return await client(`ws_${who}`).access.phones.save({ tokenHash: hash(seed), address: phone(name), platform: "ios" });
    },
    leave: (who) => store.members.remove("members", [`u_${who}`], (at += 1)),
    /** A person's own object, and when it last asked to be woken. */
    object: (who) => objectOf(`workspace:ws_${who}`),
    alarmOf: (who) => alarms.get(`workspace:ws_${who}`) ?? null,
    personStore: (who) => objectOf(`workspace:ws_${who}`).ready(),
    /** `ms` later, whatever is due is sent, as the alarm does. */
    async later(ms = 10_000) {
      clock.now += ms;
      await store.phoneAlerts?.run();
      return expo.sent;
    },
    queued: () => store.sql.exec("SELECT * FROM ws_phone_alerts").toArray(),
  };
}
