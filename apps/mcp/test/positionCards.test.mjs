import test from "node:test";
import assert from "node:assert/strict";
import { authorityAction } from "../src/approvals/authorityAction.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { authorityNoteFolders, authorityPositionNotes } from "./authorityPositionNotes.mjs";

// The seat settings panel (Supa HQ) asks `chart` with `seats: true`: the positions held on today's route
// (CONTEXT_ORG_CORE_HOLD) and where each bot position's card is. Fake names only.
const session = {
  workspaceId: "w",
  workspaceSlug: "team",
  workspaceKind: "shared",
  actorUserId: "alice",
  actorClientId: "context_console",
  grantId: "g",
  role: "owner",
  scope: "team",
  scopes: ["context:read", "context:write"],
};
const positions = [
  { id: "chief", parent: null, actor: "alice", kind: "human", areas: [] },
  { id: "aide", parent: "chief", actor: "pip", kind: "bot", areas: [] },
  { id: "twin", parent: "chief", actor: "echo", kind: "bot", areas: [] },
  { id: "spare", parent: "chief", actor: "ghost", kind: "bot", areas: [] },
];
const cards = ["bots/alice/pip/about.md", "bots/alice/echo/about.md", "bots/bob/echo/about.md", "bots/alice/pip/mail/bob.md", "bots/alice/other/about.md"];

function run(args, { env = {}, as = {}, bots = [], treeFacts, asked = [] } = {}) {
  const notes = authorityPositionNotes(positions);
  const text = "---\nholder: x\n---\n";
  const extra = new Map(cards.map((key) => [key, { etag: "card", size: text.length, text: async () => text }]));
  const get = (key) => notes.get(key) ?? extra.get(key) ?? null;
  const client = {
    mail: { bound: async () => ({ served: true, bots }) },
    readDecision: async () => ({ ok: false, reason: "missing" }),
  };
  const store = withPrivacyAuthority(
    {
      actor: { workspaceId: "w", userId: "alice", grantId: "g", clientId: as.actorClientId ?? "context_console" },
      env: { CONTEXT_AUTHORITY_PREVIEW: "on", ...env },
      objectReading: { home: "object", scope: "team", workspaceId: "w", userId: "alice", client },
      async list(options) {
        const own = await notes.list(options);
        const more = [...extra].filter(([key]) => key.startsWith(options?.prefix ?? "")).map(([key, { etag, size }]) => ({ key, etag, size }));
        return { objects: [...own.objects, ...more], truncated: false };
      },
      async treeManifest(options = {}) {
        asked.push(options);
        const own = await notes.treeManifest(options);
        const folder = options.folder ?? "";
        const more = [...extra.keys()].filter((path) => folder === "" || path.startsWith(folder + "/")).map((path) => ({ path }));
        return { ...own, entries: [...own.entries, ...more] };
      },
      ...(treeFacts ? { treeFacts } : {}),
      head: async (key) => get(key),
      get: async (key) => get(key),
    },
    { rules: { etag: "acl", accessVersion: 1, folders: [...authorityNoteFolders, { prefix: "bots", visibility: "team" }], notes: [] } },
  );
  return authorityAction({ session: { ...session, ...as }, store, args });
}

test("chart with seats names each bot position's one visible card and the held positions", async () => {
  const asked = [];
  const view = await run(
    { action: "chart", seats: true },
    { asked, env: { CONTEXT_ORG_CORE: "@team", CONTEXT_ORG_CORE_HOLD: "chief, other" } },
  );
  // The bots' cards alone, never the mail and routines beside them (SUPA-476).
  assert.deepEqual(asked.filter(({ folder }) => folder === "bots"), [{ folder: "bots", only: "abouts" }]);
  // pip has one card; echo has two owners' cards of one name, so none is guessed; ghost has none.
  assert.deepEqual(view.cards, { pip: "bots/alice/pip/about.md" });
  assert.deepEqual(view.held, ["chief", "other"]);
});

test("chart without seats, or with org core off, says nothing extra", async () => {
  const plain = await run({ action: "chart" }, { env: { CONTEXT_ORG_CORE: "@team", CONTEXT_ORG_CORE_HOLD: "chief" } });
  assert.equal(plain.cards, undefined);
  assert.equal(plain.held, undefined);
  const off = await run({ action: "chart", seats: true }, { env: { CONTEXT_ORG_CORE_HOLD: "chief" } });
  assert.deepEqual(off.held, []);
});

test("a read-only observer gets no card paths", async () => {
  const view = await run({ action: "chart", seats: true }, { as: { scopes: ["context:read"], actorClientId: "claude" } });
  assert.equal(view.cards, undefined);
});

test("chart with seats says where the Areas folder is, a read-only one included", async () => {
  const treeFacts = async (ask) => (ask.ask === "jobs" ? { served: true, jobs: { areas: "organization/areas" }, roots: [] } : null);
  assert.equal((await run({ action: "chart", seats: true }, { treeFacts })).areasRoot, "organization/areas");
  assert.equal((await run({ action: "chart" }, { treeFacts })).areasRoot, undefined);
  assert.equal((await run({ action: "chart", seats: true }, { treeFacts, as: { scopes: ["context:read"], actorClientId: "claude" } })).areasRoot, "organization/areas");
  // An Areas folder this reader can't see, or facts that can't answer, name nothing.
  assert.equal((await run({ action: "chart", seats: true }, { treeFacts: async () => ({ served: true, jobs: { areas: null }, roots: [] }) })).areasRoot, undefined);
  assert.equal((await run({ action: "chart", seats: true })).areasRoot, undefined);
});
