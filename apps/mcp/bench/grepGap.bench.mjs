
import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { workspaceFacts } from "../src/workspaceStore/facts.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { workspaceClient, HOMES } from "../src/workspaceStore/api.js";
import { objectFirstGrep } from "../src/store/objectLookup.js";
import { DatabaseSync } from "node:sqlite";
function durableSql() { const db = new DatabaseSync(":memory:"); return { exec(q, ...b) { const s = db.prepare(q); if (/^\s*SELECT/i.test(q)) { const rows = s.all(...b); return { toArray: () => rows, [Symbol.iterator]: () => rows[Symbol.iterator]() }; } s.run(...b); return { toArray: () => [] }; } }; }
function namespace() { const objects = new Map(); return { idFromName: (name) => ({ name }), get(id) { if (!objects.has(id.name)) { const sql = durableSql(); const kept = texObjects(sql); const store = { objects: kept, rows: workspaceRows(sql), members: workspaceMembers(sql), facts: workspaceFacts(sql, kept) }; objects.set(id.name, { fetch: (r) => serveWorkspaceStore(store, r) }); } return objects.get(id.name); } }; }
const ID = (n) => "0199a000-0000-7000-8000-" + String(n).padStart(12, "0");
const N = Number(process.env.N ?? 3000), NONNOTE = Number(process.env.NONNOTE ?? 3000), SIZE = Number(process.env.SIZE ?? 5000);
const folders = []; for (let f = 0; f < 200; f++) folders.push({ prefix: "projects/p" + f, visibility: f % 7 === 0 ? "private" : "team" });
const RULES = { etag: "m.1", accessVersion: 1, folders, notes: [] };
const env = { WORKSPACE_STORE: namespace() };
const ws = workspaceClient(env, "ws_one");
const rows = [];
const body = ("lorem ipsum dolor sit amet SUPA-" + "x".repeat(60) + "\n").repeat(Math.ceil(SIZE / 94)).slice(0, SIZE);
for (let n = 0; n < N; n++) rows.push({ id: "n" + n, noteId: ID(n), path: "projects/p" + (n % 200) + "/note" + n + ".md", kind: "file", uploaded: 1, at: 10 });
for (let n = 0; n < NONNOTE; n++) rows.push({ id: "x" + n, noteId: ID(100000 + n), path: "projects/p" + (n % 200) + "/file" + n + ".pdf", kind: "file", uploaded: 1, at: 10 });
for (let i = 0; i < rows.length; i += 500) await ws.rows.put(rows.slice(i, i + 500));
await ws.rules.put(RULES);
for (let n = 0; n < N; n++) await ws.bodies.put("notes/" + ID(n) + ".md", body);
await ws.setHome(HOMES.OBJECT);
const grep = objectFirstGrep({ client: ws, home: HOMES.OBJECT, scope: "team", names: [], workspaceId: "ws_one" });
// warm
await grep({ pattern: "zzzznomatch", limit: 500 });
let maxGap = 0, gaps = []; let running = true; let last = performance.now();
const probe = () => { const now = performance.now(); const g = now - last; gaps.push(g); if (g > maxGap) maxGap = g; last = now; if (running) setTimeout(probe, 0); };
setTimeout(probe, 0);
const t0 = performance.now();
const ans = await grep({ pattern: "zzzznomatch", limit: 500 });
const total = performance.now() - t0; running = false;
gaps.sort((a,b)=>b-a);
console.log(JSON.stringify({ N, SIZE, read: ans.read, totalMs: +total.toFixed(1), maxGapMs: +maxGap.toFixed(1), top5: gaps.slice(0,5).map(g=>+g.toFixed(1)), probes: gaps.length }));
