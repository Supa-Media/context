/** Two projects with lifecycle sheets and the bots and people they name, for `stepsKept` and `stepsAnswered`. Fake values only. */
import { projectsOnHere } from "./helpers/projectsOn.mjs";
import { cardText, objectOf } from "./texBotsWorld.mjs";

const bot = (name) => cardText({ holder: name, mail_name: name.toLowerCase(), bot: name.toLowerCase(), system: null });
const NOTES = {
  "bots/nora/aide/about.md": bot("Aide"),
  "bots/nora/keeper/about.md": bot("Keeper"),
  "areas/people/nora.md": "---\nkind: person\nname: Nora Quill\ndelegate: Aide\n---\n",
  "areas/people/ben.md": "---\nkind: person\ndelegate: Tex\n---\n",
  "organization/positions/pos-3/about.md": "---\nid: pos-3\nkind: bot\nholder: Keeper\nactor: keeper\n---\n",
  "projects/a/about.md": "---\nstatus: in progress\n---\n",
  "projects/b/about.md": "---\nstatus: in progress\nassignee: Aide\n---\n",
};
export const A = "projects/a/lifecycle.csv";
export const B = "projects/b/lifecycle.csv";
export const OWNERS = "id,step,type,owner,approvers,approved,state,due,done when,prompt,at\nbrief,Write it,blocking,Keeper,,,done,,,,2026-12-06T15:00:00Z\nqa,\"Check, twice\",verification,Nora Quill,Keeper; Nobody Here,,active,2026-12-08T15:00:00Z,It holds,Try it,\nlook,Look,verification,@ben,,,active,,,Look at it,\n";
export const GRAPH = "id,step,type,assignee,depends_on,state,instructions,done_when,evidence\nbuild,Build it,manual,position:pos-3,,pending,Build,It runs,\nreview,Review it,review,subagent:qa,,pending,Check it,Sound,\nship,Ship it,manual,Nora Quill,build,pending,Ship,Live,\n";

/** An object with two projects, `env` its settings. */
export async function world(t, env = {}) {
  const lines = [];
  t.mock.method(console, "log", (line) => void lines.push(line));
  t.mock.method(globalThis, "fetch", async () => Response.json({ ok: true }));
  const w = await objectOf("ws_fake", { lines: { system: null }, env: { CONTEXT_POSITION_ACTOR_LINKS: "on", ...env } });
  projectsOnHere(w.store.sql);
  w.store.members.setMeta("identity", { kind: "personal", slug: "nora" });
  const folders = new Set(Object.keys(NOTES).flatMap((path) => path.split("/").slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join("/"))));
  w.store.rows.put([...folders].map((path, i) => ({ id: `g-${i}`, path, kind: "folder", at: 1 })));
  let n = 10;
  for (const [path, text] of Object.entries(NOTES)) await w.put(n++, path, text);
  await w.settle();
  const save = async (path, text, etag) => {
    const id = path === A ? 41 : path === B ? 42 : 43;
    w.store.rows.put([{ id: `row-${id}`, noteId: `0199a000-0000-7000-8000-0000000000${id}`, path, kind: "file", etag, size: text.length, at: Date.now() }]);
    await w.call("ws.form.saved", { path, text, etag });
    await w.settle();
  };
  const { lifecycleAsks } = w.store.apps.of("projects").app;
  /** What was logged under `event` while `work` ran, without the note's ID. */
  const said = async (event, work) => {
    lines.length = 0;
    await work();
    return lines.map((line) => JSON.parse(line)).filter((line) => line.event === event).map(({ event: _event, noteId: _noteId, ...rest }) => rest);
  };
  /** The same workspace asleep and awake again: another object over its database, once `change` ran there. */
  const wake = async (...changes) => {
    for (const change of changes) w.store.sql.exec(change);
    const next = new w.object.constructor(w.object.state, { CONTROL_PLANE_URL: "https://control.example.test", GATEWAY_SECRET: "fake-secret", CONTEXT_POSITION_ACTOR_LINKS: "on", ...env });
    return { object: next, store: next.ready() };
  };
  return { ...w, wake, lifecycleAsks, save, said, some: () => lifecycleAsks.checkSome(), change: (statement) => w.store.sql.exec(statement), kept: (table) => w.store.sql.exec(`SELECT * FROM ${table}`).toArray() };
}
